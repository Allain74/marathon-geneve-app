import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { createRun, finishRun, Goal, pushLive } from './api';
import { loadConfig, isConfigured } from './config';
import { step } from './geo';
import { emptyRun, getRun, RunState, setRun, triggerDistanceM } from './runState';
import { addTrainingPlayed, configureAudio, enqueue, getLocalVoices, getTrainingPlayed, Target, voicesFor } from './voices';

/**
 * Tâche GPS en arrière-plan. Elle doit être définie au chargement de l'appli
 * (import dans index.ts), car iOS peut relancer l'appli en arrière-plan pour la réveiller.
 */
export const LOCATION_TASK = 'vers-geneve-gps';
const LIVE_PUSH_EVERY_MS = 20_000;

let pushing = false;

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  await handleLocations(data.locations);
});

// Les lots de positions sont traités un par un pour ne pas perdre de distance.
let chain: Promise<void> = Promise.resolve();

export function handleLocations(locations: Location.LocationObject[]): Promise<void> {
  chain = chain.then(() => processLocations(locations)).catch(() => undefined);
  return chain;
}

async function processLocations(locations: Location.LocationObject[]): Promise<void> {
  let s = await getRun();
  if (!s.active) return;
  for (const loc of locations) {
    const fix = {
      lat: loc.coords.latitude,
      lng: loc.coords.longitude,
      t: loc.timestamp,
      accuracy: loc.coords.accuracy,
    };
    const { addM, accept } = step(s.last, fix);
    if (accept) s = { ...s, last: fix, distanceM: s.distanceM + addM };
  }
  s = await triggerVoices(s);
  await setRun(s);
  void pushLiveIfDue();
}

async function triggerVoices(s: RunState): Promise<RunState> {
  const reached = triggerDistanceM(s);
  const voices = await getLocalVoices();
  const due = voices.filter((v) => s.voiceIds.includes(v.id) && !s.playedIds.includes(v.id) && v.km * 1000 <= reached);
  if (!due.length) return s;
  enqueue(due);
  if (s.target === 'training') await addTrainingPlayed(due.map((v) => v.id));
  return { ...s, playedIds: [...s.playedIds, ...due.map((v) => v.id)] };
}

async function pushLiveIfDue(force = false): Promise<void> {
  if (pushing) return;
  const s = await getRun();
  if (!s.active || !s.last) return;
  if (!force && Date.now() - s.lastPushAt < LIVE_PUSH_EVERY_MS) return;
  const c = await loadConfig();
  if (!isConfigured(c)) return;
  pushing = true;
  try {
    let runId = s.runId;
    if (!runId) runId = await createRun(c, s.title, s.goal ?? undefined);
    await pushLive(c, runId, { t: s.last.t, lat: s.last.lat, lng: s.last.lng, distanceM: s.distanceM });
    const latest = await getRun();
    await setRun({ ...latest, runId, lastPushAt: Date.now() });
  } catch {
    // Pas de réseau : on réessaiera au prochain point. Les vocaux, eux, sont déjà sur le téléphone.
  } finally {
    pushing = false;
  }
}

export type StartResult = { ok: true } | { ok: false; reason: string };

export async function startRun(title: string, testMultiplier: number, target: Target, goal: Goal | null): Promise<StartResult> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return { ok: false, reason: 'Localisation refusée. Autorise-la dans Réglages > Vers Genève.' };
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') {
    return {
      ok: false,
      reason: 'Il faut la localisation « Toujours » pour suivre la course écran verrouillé : Réglages > Vers Genève > Position > Toujours.',
    };
  }
  await configureAudio();

  const c = await loadConfig();
  let runId: string | null = null;
  if (isConfigured(c)) {
    try {
      runId = await createRun(c, title, goal ?? undefined);
    } catch {
      runId = null; // hors ligne : la course démarre quand même, le direct se créera plus tard
    }
  }
  const planned = voicesFor(await getLocalVoices(), target, await getTrainingPlayed());
  await setRun({
    ...emptyRun,
    active: true,
    runId,
    title,
    startedAt: Date.now(),
    testMultiplier,
    target,
    voiceIds: planned.map((v) => v.id),
    goal,
  });

  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.BestForNavigation,
    activityType: Location.ActivityType.Fitness,
    distanceInterval: 0,
    timeInterval: 1000,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
  });
  return { ok: true };
}

export async function stopRun(): Promise<RunState> {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  }
  await pushLiveIfDue(true);
  const s = await getRun();
  const c = await loadConfig();
  if (s.runId && isConfigured(c)) {
    try {
      await finishRun(c, s.runId, s.distanceM);
    } catch {
      // tant pis, la course restera « en direct » côté site
    }
  }
  const ended = { ...s, active: false };
  await setRun(ended);
  return ended;
}
