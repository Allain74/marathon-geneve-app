import AsyncStorage from '@react-native-async-storage/async-storage';
import { Fix } from './geo';

/**
 * État de la course en cours, sauvegardé à chaque mise à jour :
 * iOS peut relancer l'appli en arrière-plan et la mémoire JS repart alors de zéro.
 */
export type RunState = {
  active: boolean;
  runId: string | null; // ligne `runs` dans Supabase (null si hors ligne au départ)
  title: string;
  startedAt: number;
  distanceM: number; // distance GPS réelle
  last: Fix | null;
  lastPushAt: number;
  playedIds: string[];
  /** Mode test : la distance comptée pour les vocaux est multipliée (10 → 1 km = 100 m). */
  testMultiplier: number;
  /** Course du jour J (messages « marathon ») ou entraînement (messages « prochaine sortie »). */
  target: 'marathon' | 'training';
  /** Messages d'entraînement retenus au départ de la sortie. */
  voiceIds: string[];
  goal: { km: number | null; paceS: number | null; note: string } | null;
};

const KEY = 'run.v1';

export const emptyRun: RunState = {
  active: false,
  runId: null,
  title: '',
  startedAt: 0,
  distanceM: 0,
  last: null,
  lastPushAt: 0,
  playedIds: [],
  testMultiplier: 1,
  target: 'training',
  voiceIds: [],
  goal: null,
};

let cache: RunState | null = null;
const listeners = new Set<(s: RunState) => void>();

export async function getRun(): Promise<RunState> {
  if (cache) return cache;
  const raw = await AsyncStorage.getItem(KEY);
  cache = raw ? { ...emptyRun, ...(JSON.parse(raw) as RunState) } : emptyRun;
  return cache;
}

export async function setRun(next: RunState): Promise<void> {
  cache = next;
  listeners.forEach((l) => l(next));
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
}

export function subscribeRun(l: (s: RunState) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Distance utilisée pour déclencher les vocaux (tient compte du mode test). */
export function triggerDistanceM(s: RunState): number {
  return s.distanceM * (s.testMultiplier || 1);
}
