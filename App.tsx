import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Config, defaultConfig, isConfigured, loadConfig, saveConfig } from './src/config';
import { formatDuration, formatPace } from './src/geo';
import { startRun, stopRun } from './src/locationTask';
import { getRun, RunState, emptyRun, subscribeRun, triggerDistanceM } from './src/runState';
import { enqueue, getLocalVoices, getOtherAudio, OtherAudio, setOtherAudio, getTrainingPlayed, LocalVoice, resetTrainingPlayed, subscribeVoices, syncVoices, voicesFor } from './src/voices';

type Tab = 'course' | 'messages' | 'reglages';

const C = {
  bg: '#0f1720',
  card: '#18232f',
  text: '#f3f5f7',
  muted: '#93a1b0',
  accent: '#ff6b35',
  ok: '#3ecf8e',
  danger: '#e5484d',
};

export default function App() {
  const [tab, setTab] = useState<Tab>('course');
  const [config, setConfig] = useState<Config>(defaultConfig);
  const [run, setRunState] = useState<RunState>(emptyRun);
  const [voices, setVoices] = useState<LocalVoice[]>([]);

  useEffect(() => {
    void loadConfig().then((c) => {
      setConfig(c);
      // Récupération automatique à l'ouverture de l'appli.
      if (isConfigured(c)) void syncVoices(c).catch(() => undefined);
    });
    void getRun().then(setRunState);
    void getLocalVoices().then(setVoices);
    const offVoices = subscribeVoices(setVoices);
    const offRun = subscribeRun(setRunState);
    return () => {
      offVoices();
      offRun();
    };
  }, []);

  return (
    <SafeAreaProvider>
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Text style={styles.title}>Vers Genève</Text>
        <Text style={styles.subtitle}>Marathon de Genève · 9 mai 2027</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {tab === 'course' && <RunScreen run={run} voices={voices} configured={isConfigured(config)} />}
        {tab === 'messages' && <MessagesScreen config={config} voices={voices} onVoices={setVoices} run={run} />}
        {tab === 'reglages' && <SettingsScreen config={config} onSave={setConfig} />}
      </ScrollView>
      <View style={styles.tabs}>
        <TabButton label="Course" active={tab === 'course'} onPress={() => setTab('course')} />
        <TabButton label={`Messages (${voices.length})`} active={tab === 'messages'} onPress={() => setTab('messages')} />
        <TabButton label="Réglages" active={tab === 'reglages'} onPress={() => setTab('reglages')} />
      </View>
    </SafeAreaView>
    </SafeAreaProvider>
  );
}

function TabButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.tab}>
      <Text style={[styles.tabText, active && { color: C.accent }]}>{label}</Text>
    </Pressable>
  );
}

function Button({ label, onPress, color = C.accent, disabled }: { label: string; onPress: () => void; color?: string; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.button, { backgroundColor: color, opacity: disabled ? 0.5 : 1 }]}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function RunScreen({ run, voices, configured }: { run: RunState; voices: LocalVoice[]; configured: boolean }) {
  const now = useNow(run.active);
  const [testMode, setTestMode] = useState(false);
  const [raceDay, setRaceDay] = useState(false);
  const [trainingPlayed, setTrainingPlayed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [goalKm, setGoalKm] = useState('');
  const [goalPace, setGoalPace] = useState('');
  const [goalNote, setGoalNote] = useState('');
  useEffect(() => {
    void getTrainingPlayed().then(setTrainingPlayed);
  }, [run.active, voices]);
  const elapsed = run.startedAt ? (run.active ? now : run.last?.t ?? now) - run.startedAt : 0;
  const reached = triggerDistanceM(run);
  const planned = run.active
    ? voices.filter((v) => run.voiceIds.includes(v.id))
    : voicesFor(voices, raceDay ? 'marathon' : 'training', trainingPlayed);
  const next = planned.find((v) => !run.playedIds.includes(v.id) && v.km * 1000 > reached);

  const onStart = async () => {
    setBusy(true);
    const title = raceDay ? 'Marathon de Genève' : `Sortie du ${new Date().toLocaleDateString('fr-CH')}`;
    const km = parseFloat(goalKm.replace(',', '.'));
    const pm = goalPace.match(/^(\d{1,2})[:'.h ]?(\d{2})$/);
    const goal = {
      km: Number.isFinite(km) && km > 0 ? km : raceDay ? 42.2 : null,
      paceS: pm ? Number(pm[1]) * 60 + Number(pm[2]) : null,
      note: goalNote.trim(),
    };
    const hasGoal = goal.km != null || goal.paceS != null || goal.note !== '';
    const res = await startRun(title, testMode ? 10 : 1, raceDay ? 'marathon' : 'training', hasGoal ? goal : null);
    setBusy(false);
    if (!res.ok) Alert.alert('Impossible de démarrer', res.reason);
  };

  const onStop = () =>
    Alert.alert('Terminer la course ?', undefined, [
      { text: 'Continuer', style: 'cancel' },
      {
        text: 'Terminer',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          await stopRun();
          setBusy(false);
        },
      },
    ]);

  return (
    <View>
      <View style={styles.card}>
        <Text style={styles.big}>{(run.distanceM / 1000).toFixed(2)} km</Text>
        <View style={styles.row}>
          <Stat label="Temps" value={formatDuration(elapsed)} />
          <Stat label="Allure moy." value={formatPace(elapsed, run.distanceM)} />
        </View>
        {run.goal && (run.goal.km || run.goal.paceS || run.goal.note) ? (
          <Text style={styles.muted}>
            Objectif : {[run.goal.km ? `${run.goal.km} km` : '', run.goal.paceS ? `${Math.floor(run.goal.paceS / 60)}:${String(run.goal.paceS % 60).padStart(2, '0')} /km` : '', run.goal.note].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
        {run.testMultiplier > 1 && run.active && (
          <Text style={styles.warn}>Mode test : chaque 100 m réels comptent comme 1 km pour les messages.</Text>
        )}
        <Text style={styles.muted}>
          {next
            ? `${planned.length} message(s) prévu(s). Prochain : km ${next.km} (${next.author})`
            : planned.length
              ? 'Tous les messages ont été joués.'
              : 'Aucun message prévu pour cette course (onglet Messages pour télécharger).'}
        </Text>
        <Text style={styles.muted}>
          Direct : {!configured ? 'non configuré' : run.runId ? (run.lastPushAt ? `envoyé à ${new Date(run.lastPushAt).toLocaleTimeString('fr-CH')}` : 'en attente du GPS') : run.active ? 'pas encore de réseau' : '–'}
        </Text>
      </View>

      {busy ? (
        <ActivityIndicator color={C.accent} style={{ marginTop: 24 }} />
      ) : run.active ? (
        <Button label="Terminer la course" color={C.danger} onPress={onStop} />
      ) : (
        <>
          <View style={[styles.card, styles.row]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>Jour du marathon</Text>
              <Text style={styles.muted}>Joue les messages « marathon ». Sinon, ceux de la prochaine sortie.</Text>
            </View>
            <Switch value={raceDay} onValueChange={setRaceDay} />
          </View>
          <View style={[styles.card, styles.row]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>Mode test</Text>
              <Text style={styles.muted}>1 km = 100 m réels, pour essayer autour de chez toi.</Text>
            </View>
            <Switch value={testMode} onValueChange={setTestMode} />
          </View>
          <View style={styles.card}>
            <Text style={styles.text}>Objectif de la séance (affiché aux proches)</Text>
            <View style={[styles.row, { marginTop: 8 }]}>
              <TextInput value={goalKm} onChangeText={setGoalKm} placeholder="Distance (km)" keyboardType="decimal-pad" style={[styles.input, { flex: 1 }]} placeholderTextColor={C.muted} />
              <TextInput value={goalPace} onChangeText={setGoalPace} placeholder="Allure (5:45)" keyboardType="numbers-and-punctuation" style={[styles.input, { flex: 1 }]} placeholderTextColor={C.muted} />
            </View>
            <TextInput value={goalNote} onChangeText={setGoalNote} placeholder="Séance (ex. footing Z2 + 6 lignes droites)" maxLength={200} style={styles.input} placeholderTextColor={C.muted} />
          </View>
          <Button label="Démarrer la course" onPress={onStart} />
          <Text style={styles.hint}>
            Lance ta musique, démarre ici, puis verrouille l'écran. Ne ferme pas l'appli depuis le sélecteur d'applis
            pendant la course.
          </Text>
        </>
      )}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.stat}>{value}</Text>
    </View>
  );
}

function MessagesScreen({
  config,
  voices,
  onVoices,
  run,
}: {
  config: Config;
  voices: LocalVoice[];
  onVoices: (v: LocalVoice[]) => void;
  run: RunState;
}) {
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState('');

  const sync = useCallback(async () => {
    if (!isConfigured(config)) {
      setStatus('Renseigne d’abord les réglages Supabase.');
      return;
    }
    setSyncing(true);
    setStatus('');
    try {
      const { voices: v, failed } = await syncVoices(config);
      onVoices(v);
      setStatus(failed ? `${v.length} prêts, ${failed} en échec (réessaie).` : `${v.length} messages prêts, hors ligne.`);
    } catch (e) {
      setStatus(`Erreur : ${(e as Error).message}`);
    } finally {
      setSyncing(false);
    }
  }, [config, onVoices]);

  return (
    <View>
      <Button label={syncing ? 'Téléchargement…' : 'Télécharger les messages'} onPress={sync} disabled={syncing} />
      {!!status && <Text style={styles.hint}>{status}</Text>}
      <Text style={styles.hint}>
        Automatique à l'ouverture, au départ et toutes les 2 min pendant la course. Un message arrivé pendant la course
        pour un km déjà passé est joué tout de suite.
      </Text>
      <Pressable
        onPress={async () => {
          await resetTrainingPlayed();
          setStatus('Les messages d’entraînement déjà joués repasseront à la prochaine sortie.');
        }}
      >
        <Text style={[styles.hint, { color: C.accent }]}>Rejouer les messages d'entraînement déjà passés</Text>
      </Pressable>
      {voices.map((v) => (
        <View key={v.id} style={[styles.card, styles.row]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.text}>
              km {v.km} · {v.author}
            </Text>
            <Text style={styles.muted}>{v.target === 'marathon' ? 'Marathon' : 'Prochaine sortie'}</Text>
            {!!v.note && <Text style={styles.muted}>{v.note}</Text>}
            {run.playedIds.includes(v.id) && <Text style={[styles.muted, { color: C.ok }]}>Joué pendant cette course</Text>}
          </View>
          <Pressable onPress={() => enqueue([v])} style={styles.smallButton}>
            <Text style={styles.buttonText}>▶︎</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

function SettingsScreen({ config, onSave }: { config: Config; onSave: (c: Config) => void }) {
  const [draft, setDraft] = useState(config);
  const [other, setOther] = useState<OtherAudio>('pause');
  useEffect(() => {
    void getOtherAudio().then(setOther);
  }, []);
  const toggleOther = async (pause: boolean) => {
    const m: OtherAudio = pause ? 'pause' : 'duck';
    setOther(m);
    await setOtherAudio(m);
  };
  useEffect(() => setDraft(config), [config]);
  const save = async () => {
    const clean = {
      supabaseUrl: draft.supabaseUrl.trim(),
      supabaseKey: draft.supabaseKey.trim(),
      ownerKey: draft.ownerKey.trim(),
    };
    await saveConfig(clean);
    onSave(clean);
    Alert.alert('Enregistré');
  };
  return (
    <View>
      <View style={[styles.card, styles.row]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.text}>Mettre en pause pendant un message</Text>
          <Text style={styles.muted}>
            {other === 'pause'
              ? 'Podcast ou musique en pause, puis relancé à la fin du message.'
              : 'Musique continue, volume baissé pendant le message.'}
          </Text>
        </View>
        <Switch value={other === 'pause'} onValueChange={toggleOther} />
      </View>
      <Field label="URL Supabase" value={draft.supabaseUrl} onChange={(supabaseUrl) => setDraft({ ...draft, supabaseUrl })} />
      <Field label="Clé publique Supabase" value={draft.supabaseKey} onChange={(supabaseKey) => setDraft({ ...draft, supabaseKey })} />
      <Field label="Clé coureur" value={draft.ownerKey} onChange={(ownerKey) => setDraft({ ...draft, ownerKey })} secure />
      <Button label="Enregistrer" onPress={save} />
      <Text style={styles.hint}>Ces valeurs sont normalement déjà remplies à l'installation.</Text>
    </View>
  );
}

function Field({ label, value, onChange, secure }: { label: string; value: string; onChange: (v: string) => void; secure?: boolean }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.muted}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry={secure}
        style={styles.input}
        placeholderTextColor={C.muted}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  title: { color: C.text, fontSize: 28, fontWeight: '800' },
  subtitle: { color: C.muted, fontSize: 14 },
  content: { padding: 20, paddingBottom: 40 },
  card: { backgroundColor: C.card, borderRadius: 14, padding: 16, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  big: { color: C.text, fontSize: 56, fontWeight: '800', fontVariant: ['tabular-nums'] },
  stat: { color: C.text, fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  text: { color: C.text, fontSize: 16, fontWeight: '600' },
  muted: { color: C.muted, fontSize: 14, marginTop: 4 },
  warn: { color: C.accent, fontSize: 14, marginTop: 8 },
  hint: { color: C.muted, fontSize: 13, marginTop: 10, marginBottom: 12, lineHeight: 18 },
  button: { borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginTop: 8 },
  smallButton: { backgroundColor: C.accent, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14 },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  input: { backgroundColor: C.card, color: C.text, borderRadius: 10, padding: 12, marginTop: 4, fontSize: 15 },
  tabs: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#2a3846', paddingBottom: 6 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 14 },
  tabText: { color: C.muted, fontSize: 14, fontWeight: '600' },
});
