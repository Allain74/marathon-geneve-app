import AsyncStorage from '@react-native-async-storage/async-storage';
import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Directory, File, Paths } from 'expo-file-system';
import { audioPublicUrl, fetchMessages, VoiceMessage } from './api';
import { Config } from './config';

/** Messages téléchargés sur le téléphone : la course n'a pas besoin de réseau pour les jouer. */
export type LocalVoice = { id: string; author: string; km: number; note: string | null; uri: string };

const KEY = 'voices.v1';

function voicesDir(): Directory {
  const dir = new Directory(Paths.document, 'voices');
  dir.create({ idempotent: true, intermediates: true });
  return dir;
}

export async function getLocalVoices(): Promise<LocalVoice[]> {
  const raw = await AsyncStorage.getItem(KEY);
  return raw ? (JSON.parse(raw) as LocalVoice[]) : [];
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
      out.push({ id: m.id, author: m.author, km: Number(m.km), note: m.note, uri: file.uri });
    } catch {
      failed += 1;
    }
  }
  out.sort((a, b) => a.km - b.km);
  await AsyncStorage.setItem(KEY, JSON.stringify(out));
  return { voices: out, failed };
}

/**
 * Mode audio : lecture même écran verrouillé et en mode silencieux,
 * en baissant (et non en coupant) la musique des autres applis.
 * La session audio est relâchée à la fin de chaque message, ce qui remonte la musique.
 */
export async function configureAudio(): Promise<void> {
  await setAudioModeAsync({
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    interruptionMode: 'duckOthers',
    allowsRecording: false,
  });
}

const queue: LocalVoice[] = [];
let current: AudioPlayer | null = null;
const GAP_MS = 1500;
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
