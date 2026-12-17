import AsyncStorage from '@react-native-async-storage/async-storage';
import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';
import { audioPublicUrl, fetchMessages, VoiceMessage } from './api';
import { Config } from './config';

/** Messages téléchargés sur le téléphone : la course n'a pas besoin de réseau pour les jouer. */
export type Target = 'marathon' | 'training';
export type LocalVoice = { id: string; author: string; km: number; note: string | null; uri: string; target: Target; raceDate?: string | null };

const KEY = 'voices.v1';

const voiceListeners = new Set<(v: LocalVoice[]) => void>();
export function subscribeVoices(l: (v: LocalVoice[]) => void): () => void {
  voiceListeners.add(l);
  return () => voiceListeners.delete(l);
}

function voicesDir(): Directory {
  const dir = new Directory(Paths.document, 'voices');
  dir.create({ idempotent: true, intermediates: true });
  return dir;
}

export async function getLocalVoices(): Promise<LocalVoice[]> {
  const raw = await AsyncStorage.getItem(KEY);
  const list = raw ? (JSON.parse(raw) as LocalVoice[]) : [];
  return list.map((v) => ({ ...v, target: v.target ?? 'marathon' }));
}

/** Messages d'entraînement déjà joués lors d'une sortie précédente : ils ne repassent pas. */
const DONE_KEY = 'training-played.v1';

export async function getTrainingPlayed(): Promise<string[]> {
  const raw = await AsyncStorage.getItem(DONE_KEY);
  return raw ? (JSON.parse(raw) as string[]) : [];
}

export async function addTrainingPlayed(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const done = new Set(await getTrainingPlayed());
  ids.forEach((id) => done.add(id));
  await AsyncStorage.setItem(DONE_KEY, JSON.stringify([...done]));
}

/** Messages déjà entendus en course : leur auteur est dévoilé (jamais effacé, même si on rejoue les messages). */
const REVEALED_KEY = 'voices.revealed.v1';
export async function getRevealed(): Promise<string[]> {
  const raw = await AsyncStorage.getItem(REVEALED_KEY);
  return raw ? (JSON.parse(raw) as string[]) : [];
}
export async function addRevealed(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const all = new Set(await getRevealed());
  ids.forEach((id) => all.add(id));
  await AsyncStorage.setItem(REVEALED_KEY, JSON.stringify([...all]));
}

export async function resetTrainingPlayed(): Promise<void> {
  await AsyncStorage.removeItem(DONE_KEY);
}

/** Messages prévus pour une course : le marathon, ou les messages d'entraînement pas encore joués. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Course : seulement les messages pour la course du jour (sans date = marathon). Entraînement : ceux pas encore joués. */
export function voicesFor(voices: LocalVoice[], target: Target, trainingPlayed: string[]): LocalVoice[] {
  if (target === 'marathon') {
    const day = today();
    return voices.filter((v) => v.target === 'marathon' && (v.raceDate ?? '2027-05-09') === day);
  }
  return voices.filter((v) => v.target === target && !trainingPlayed.includes(v.id));
}

/** Récupère la liste des messages et télécharge les nouveaux fichiers audio. */
export async function syncVoices(c: Config): Promise<{ voices: LocalVoice[]; failed: number }> {
  const remote: VoiceMessage[] = await fetchMessages(c);
  const dir = voicesDir();
  const out: LocalVoice[] = [];
  let failed = 0;
  for (const m of remote) {
    const ext = (m.audio_path.split('.').pop() || 'audio').toLowerCase();
    const file = new File(dir, `${m.id}.${ext}`);
    try {
      if (!file.exists) {
        await File.downloadFileAsync(audioPublicUrl(c, m.audio_path), file, { idempotent: true });
      }
      out.push({ id: m.id, author: m.author, km: Number(m.km), note: m.note, uri: file.uri, target: m.target ?? 'marathon', raceDate: m.race_date ?? null });
    } catch {
      failed += 1;
    }
  }
  out.sort((a, b) => a.km - b.km);
  await AsyncStorage.setItem(KEY, JSON.stringify(out));
  voiceListeners.forEach((l) => l(out));
  return { voices: out, failed };
}

/**
 * Mode audio : lecture même écran verrouillé et en mode silencieux.
 * La session audio est relâchée à la fin de chaque message, ce qui relance ou remonte la musique.
 */
export type OtherAudio = 'pause' | 'duck';
const OTHER_AUDIO_KEY = 'other-audio.v1';

/** Que faire de la musique ou du podcast pendant un message : pause (par défaut) ou volume baissé. */
export async function getOtherAudio(): Promise<OtherAudio> {
  return (await AsyncStorage.getItem(OTHER_AUDIO_KEY)) === 'duck' ? 'duck' : 'pause';
}

export async function setOtherAudio(mode: OtherAudio): Promise<void> {
  await AsyncStorage.setItem(OTHER_AUDIO_KEY, mode);
}

export async function configureAudio(): Promise<void> {
  // 'doNotMix' interrompt l'autre appli ; à la fin du message la session est relâchée
  // en prévenant les autres applis, qui reprennent la lecture.
  const mode = await getOtherAudio();
  await setAudioModeAsync({
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    interruptionMode: mode === 'duck' ? 'duckOthers' : 'doNotMix',
    allowsRecording: false,
  });
}

const queue: LocalVoice[] = [];
let current: AudioPlayer | null = null;
const GAP_MS = 800;
const MAX_MESSAGE_MS = 4 * 60 * 1000;

export function enqueue(voices: LocalVoice[]): void {
  queue.push(...voices);
  if (!current) void playNext();
}

export function isPlaying(): boolean {
  return current !== null;
}

async function playNext(): Promise<void> {
  const next = queue.shift();
  if (!next) return;
  try {
    await configureAudio();
    const player = createAudioPlayer({ uri: next.uri });
    current = player;
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      sub.remove();
      player.remove();
      current = null;
      setTimeout(() => void playNext(), GAP_MS);
    };
    const sub = player.addListener('playbackStatusUpdate', (s) => {
      if (s.didJustFinish) done();
    });
    // Filet de sécurité : un fichier illisible ne doit pas bloquer les messages suivants.
    const watchdog = setTimeout(done, MAX_MESSAGE_MS);
    player.play();
  } catch {
    current = null;
    setTimeout(() => void playNext(), GAP_MS);
  }
}
