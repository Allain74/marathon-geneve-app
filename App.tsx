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
import { fetchReactions, RunReactions } from './src/api';
import { StoryButton } from './src/Story';
import { connectStrava, disconnectStrava, getStrava, isStravaConnected, StravaState, syncAfterRun, syncFromStrava } from './src/strava';
import { emptyRun, getRun, RunState, setRun, subscribeRun, triggerDistanceM } from './src/runState';
import { enqueue, getLocalVoices, getOtherAudio, OtherAudio, setOtherAudio, getTrainingPlayed, LocalVoice, resetTrainingPlayed, getRevealed, subscribeVoices, syncVoices, voicesFor } from './src/voices';

type Tab = 'course' | 'messages' | 'reglages';

/** Couleurs de Genève (jaune et rouge du drapeau) sur fond nuit, comme la page des proches. */
const C = {
  bg: '#141012',
  card: '#211a1d',
  card2: '#2c2327',
  line: '#3a2e32',
  text: '#f6f1ec',
  muted: '#b9aca6',
  yellow: '#f6c400',
  red: '#d0202f',
  ok: '#6fdc9c',
  bad: '#ff8a80',
};

const RACE = new Date(2027, 4, 9, 9, 0, 0);

export default function App() {
  const [tab, setTab] = useState<Tab>('course');
  const [config, setConfig] = useState<Config>(defaultConfig);
  const [run, setRunState] = useState<RunState>(emptyRun);
  const [voices, setVoices] = useState<LocalVoice[]>([]);

  useEffect(() => {
    void loadConfig().then((c) => {
      setConfig(c);
      // Récupération automatique à l'ouverture de l'appli.
      if (isConfigured(c)) {
        void syncVoices(c).catch(() => undefined);
        // Chiffres de la montre et sorties faites sans l'appli.
        void syncFromStrava(c).catch(() => undefined);
      }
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

  const days = Math.max(0, Math.ceil((RACE.getTime() - Date.now()) / 86400000));

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <StatusBar style="light" />
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Objectif Marathon</Text>
            <Text style={styles.subtitle}>Marathon · dimanche 9 mai 2027</Text>
          </View>
          <View style={styles.countdown}>
            <Text style={styles.countdownNum}>{days > 0 ? `J-${days}` : 'Jour J'}</Text>
          </View>
        </View>
        <View style={styles.flag}>
          <View style={{ flex: 1, backgroundColor: C.yellow }} />
          <View style={{ flex: 1, backgroundColor: C.red }} />
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {tab === 'course' && <RunScreen run={run} voices={voices} configured={isConfigured(config)} config={config} />}
          {tab === 'course' && !run.active && isConfigured(config) && <ReactionsCard config={config} />}
          {tab === 'messages' && <MessagesScreen config={config} voices={voices} onVoices={setVoices} run={run} />}
          {tab === 'reglages' && <SettingsScreen config={config} onSave={setConfig} />}
        </ScrollView>
        <SafeAreaView edges={['bottom']} style={styles.tabBar}>
          <TabButton label="Course" active={tab === 'course'} onPress={() => setTab('course')} dot={run.active} />
          <TabButton label="Messages" badge={voices.length} active={tab === 'messages'} onPress={() => setTab('messages')} />
          <TabButton label="Réglages" active={tab === 'reglages'} onPress={() => setTab('reglages')} />
        </SafeAreaView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** Compteur des 👏 / 🔥 laissés par les proches sur la page, sortie par sortie. */
function ReactionsCard({ config }: { config: Config }) {
  const [rows, setRows] = useState<RunReactions[] | null>(null);
  useEffect(() => {
    void fetchReactions(config).then(setRows).catch(() => setRows(null));
  }, [config]);
  if (!rows || !rows.length) return null;
  return (
    <View style={styles.card}>
      <Text style={styles.cardLabel}>Réactions de tes proches</Text>
      {rows.map((r) => (
        <View key={r.id} style={[styles.row, { marginTop: 10 }]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.text} numberOfLines={1}>{r.title || 'Sortie'}</Text>
            <Text style={styles.muted}>
              {new Date(r.started_at).toLocaleDateString('fr-CH', { weekday: 'short', day: 'numeric', month: 'short' })} · {(r.distance_m / 1000).toFixed(1)} km
            </Text>
          </View>
          <Text style={[styles.text, { fontSize: 17 }]}>👏 {r.clap}   🔥 {r.fire}</Text>
        </View>
      ))}
    </View>
  );
}

function TabButton({ label, active, onPress, badge, dot }: { label: string; active: boolean; onPress: () => void; badge?: number; dot?: boolean }) {
  return (
    <Pressable onPress={onPress} style={[styles.tab, active && styles.tabActive]} accessibilityRole="tab" accessibilityState={{ selected: active }}>
      {dot ? <View style={styles.liveDot} /> : null}
      <Text style={[styles.tabText, active && { color: C.bg }]}>{label}</Text>
      {badge ? (
        <View style={[styles.badge, active && { backgroundColor: C.bg }]}>
          <Text style={[styles.badgeText, active && { color: C.yellow }]}>{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function Button({ label, onPress, kind = 'primary', disabled }: { label: string; onPress: () => void; kind?: 'primary' | 'ghost' | 'danger'; disabled?: boolean }) {
  const bg = kind === 'primary' ? C.yellow : kind === 'danger' ? C.red : 'transparent';
  const fg = kind === 'primary' ? C.bg : C.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
        kind === 'ghost' && { borderWidth: 1, borderColor: C.line },
      ]}
    >
      <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <View style={styles.segment}>
      {options.map((o) => (
        <Pressable key={o.value} onPress={() => onChange(o.value)} style={[styles.segmentItem, value === o.value && styles.segmentActive]}>
          <Text style={[styles.segmentText, value === o.value && { color: C.bg }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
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

const fmtPaceS = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60) % 60).padStart(2, '0')}`;

function RunScreen({ run, voices, configured, config }: { run: RunState; voices: LocalVoice[]; configured: boolean; config: Config }) {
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
          // Remplace les chiffres de l'appli par ceux de la montre dès que Strava les a.
          void loadConfig().then((c) => (isConfigured(c) ? syncAfterRun(c) : undefined)).catch(() => undefined);
        },
      },
    ]);

  const km = run.distanceM / 1000;
  const goal = run.goal;
  const pct = goal?.km ? Math.min(1, km / goal.km) : null;
  const avgPace = run.distanceM > 50 ? elapsed / 1000 / km : null;
  const paceDiff = avgPace != null && goal?.paceS ? Math.round(avgPace - goal.paceS) : null;
  const liveText = !configured
    ? 'Suivi non configuré'
    : run.lastPushAt
      ? `Proches à jour · ${new Date(run.lastPushAt).toLocaleTimeString('fr-CH', { hour: '2-digit', minute: '2-digit' })}`
      : 'En attente du réseau';

  if (busy) return <ActivityIndicator color={C.yellow} size="large" style={{ marginTop: 80 }} />;

  if (run.active || run.startedAt) {
    return (
      <View>
        <View style={styles.hero}>
          <View style={styles.row}>
            <Text style={styles.kicker}>{run.active ? run.title || 'Course' : 'Dernière course'}</Text>
            {run.active && (
              <View style={styles.livePill}>
                <View style={[styles.liveDot, { marginRight: 6 }]} />
                <Text style={styles.livePillText}>EN COURS</Text>
              </View>
            )}
          </View>
          <View style={[styles.row, { alignItems: 'flex-end', gap: 8 }]}>
            <Text style={styles.big}>{km.toFixed(2)}</Text>
            <Text style={styles.bigUnit}>km</Text>
          </View>
          {pct != null && (
            <View style={{ marginTop: 8 }}>
              <View style={styles.bar}>
                <View style={[styles.barFill, { width: `${pct * 100}%` }]} />
              </View>
              <Text style={styles.small}>
                {Math.round(pct * 100)} % de {goal!.km} km
              </Text>
            </View>
          )}
          <View style={styles.statsGrid}>
            <Stat label="Temps" value={formatDuration(elapsed)} />
            <Stat label="Allure moy." value={formatPace(elapsed, run.distanceM).replace(' /km', '')} />
            {goal?.paceS ? (
              <Stat
                label={`Objectif ${fmtPaceS(goal.paceS)}`}
                value={paceDiff == null ? '–' : paceDiff === 0 ? 'Pile' : `${paceDiff > 0 ? '+' : '−'}${Math.abs(paceDiff)} s`}
                color={paceDiff == null ? C.text : paceDiff <= 0 ? C.ok : C.bad}
              />
            ) : null}
          </View>
          {goal?.note ? <Text style={styles.small}>{goal.note}</Text> : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardLabel}>Prochain message</Text>
          {next ? (
            <View style={[styles.row, { marginTop: 8 }]}>
              <Avatar name={null} />
              <View style={{ flex: 1 }}>
                <Text style={styles.text}>{SURPRISE}</Text>
                <Text style={styles.muted}>au km {next.km}</Text>
              </View>
              <View style={styles.kmChip}>
                <Text style={styles.kmChipText}>{Math.max(0, next.km - reached / 1000).toFixed(1)} km</Text>
              </View>
            </View>
          ) : (
            <Text style={[styles.muted, { marginTop: 6 }]}>{planned.length ? 'Tous les messages ont été joués.' : 'Aucun message pour cette course.'}</Text>
          )}
          <Text style={[styles.small, { marginTop: 12 }]}>
            {run.playedIds.length}/{planned.length} joués · {liveText}
          </Text>
          {run.testMultiplier > 1 && run.active && <Text style={[styles.small, { color: C.yellow }]}>Mode test : 100 m = 1 km pour les messages</Text>}
        </View>

        {run.active ? (
          <Button label="Terminer la course" kind="danger" onPress={onStop} />
        ) : (
          <>
            {run.target === 'marathon' && (
              <StoryButton
                config={config}
                data={{ title: run.title || 'Course', date: run.startedAt, distanceM: run.distanceM, elapsedMs: elapsed, messages: run.playedIds.length, runId: run.runId }}
              />
            )}
            <Button label="Nouvelle course" onPress={() => void setRun(emptyRun)} />
          </>
        )}
      </View>
    );
  }

  return (
    <View>
      <Segmented
        value={raceDay ? 'marathon' : 'training'}
        onChange={(v) => setRaceDay(v === 'marathon')}
        options={[
          { value: 'training', label: 'Entraînement' },
          { value: 'marathon', label: 'Jour du marathon' },
        ]}
      />

      <View style={styles.card}>
        <Text style={styles.cardLabel}>Objectif de la séance</Text>
        <View style={[styles.row, { marginTop: 10 }]}>
          <LabeledInput label="Distance" suffix="km" value={goalKm} onChange={setGoalKm} placeholder={raceDay ? '42,2' : '6'} keyboardType="decimal-pad" />
          <LabeledInput label="Allure" suffix="/km" value={goalPace} onChange={setGoalPace} placeholder="5:45" keyboardType="numbers-and-punctuation" />
        </View>
        <TextInput
          value={goalNote}
          onChangeText={setGoalNote}
          placeholder="Séance, ex. footing Z2 + 6 lignes droites"
          maxLength={200}
          style={[styles.input, { marginTop: 10 }]}
          placeholderTextColor={C.muted}
        />
        <Text style={styles.small}>Affiché à tes proches, face au réel.</Text>
      </View>

      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={[styles.cardLabel, { flex: 1 }]}>Messages prévus</Text>
          <Text style={styles.cardValue}>{planned.length}</Text>
        </View>
        {planned.slice(0, 4).map((v) => (
          <View key={v.id} style={[styles.row, { marginTop: 10 }]}>
            <Avatar name={null} small />
            <Text style={[styles.text, { flex: 1 }]}>{SURPRISE}</Text>
            <Text style={styles.muted}>km {v.km}</Text>
          </View>
        ))}
        {planned.length > 4 && <Text style={styles.small}>et {planned.length - 4} autres</Text>}
        <View style={[styles.row, styles.divider]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.text}>Mode test</Text>
            <Text style={styles.small}>100 m réels = 1 km, pour essayer près de chez toi</Text>
          </View>
          <Switch value={testMode} onValueChange={setTestMode} trackColor={{ true: C.yellow, false: C.line }} thumbColor="#fff" />
        </View>
      </View>

      <Pressable onPress={onStart} style={({ pressed }) => [styles.startBtn, pressed && { transform: [{ scale: 0.97 }] }]}>
        <Text style={styles.startText}>Démarrer</Text>
      </Pressable>
      <Text style={styles.hint}>Lance ta musique, démarre, puis verrouille l'écran. Ne ferme pas l'appli pendant la course.</Text>
    </View>
  );
}

function LabeledInput({
  label,
  suffix,
  value,
  onChange,
  placeholder,
  keyboardType,
}: {
  label: string;
  suffix: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  keyboardType: 'decimal-pad' | 'numbers-and-punctuation';
}) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.small}>{label}</Text>
      <View style={[styles.input, styles.row, { gap: 6, marginTop: 4 }]}>
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          keyboardType={keyboardType}
          style={{ flex: 1, color: C.text, fontSize: 20, fontWeight: '700', padding: 0 }}
          placeholderTextColor="#6e6064"
        />
        <Text style={styles.muted}>{suffix}</Text>
      </View>
    </View>
  );
}

function Stat({ label, value, color = C.text }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.small}>{label}</Text>
      <Text style={[styles.stat, { color }]}>{value}</Text>
    </View>
  );
}

const SURPRISE = 'Message surprise';
/** Avatar ; sans nom (message pas encore joué), un « ? » pour garder la surprise. */
function Avatar({ name, small }: { name: string | null; small?: boolean }) {
  const palette = [C.yellow, C.red, '#4fb3ff', '#6fdc9c', '#c58bff'];
  if (name == null) name = '?';
  const color = name === '?' ? C.card2 : palette[[...name].reduce((n, ch) => n + ch.charCodeAt(0), 0) % palette.length];
  const size = small ? 28 : 40;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: name === '?' ? C.yellow : C.bg, fontWeight: '800', fontSize: small ? 13 : 17 }}>{name.trim().charAt(0).toUpperCase()}</Text>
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
  const [trainingPlayed, setTrainingPlayed] = useState<string[]>([]);
  const [revealed, setRevealed] = useState<string[]>([]);
  useEffect(() => {
    void getTrainingPlayed().then(setTrainingPlayed);
    void getRevealed().then(setRevealed);
  }, [voices, run.playedIds.length]);

  const sync = useCallback(async () => {
    if (!isConfigured(config)) {
      setStatus('Renseigne d’abord les réglages.');
      return;
    }
    setSyncing(true);
    setStatus('');
    try {
      const { voices: v, failed } = await syncVoices(config);
      onVoices(v);
      setStatus(failed ? `${failed} message(s) en échec, réessaie.` : 'À jour.');
    } catch (e) {
      setStatus(`Erreur : ${(e as Error).message}`);
    } finally {
      setSyncing(false);
    }
  }, [config, onVoices]);

  const groups: { title: string; items: LocalVoice[] }[] = [
    { title: 'Prochaine sortie', items: voices.filter((v) => v.target === 'training') },
    { title: 'Marathon', items: voices.filter((v) => v.target === 'marathon') },
  ];

  return (
    <View>
      <View style={[styles.row, { marginBottom: 12 }]}>
        <Text style={[styles.h2, { flex: 1 }]}>{voices.length} message{voices.length > 1 ? 's' : ''}</Text>
        <Pressable onPress={sync} disabled={syncing} style={styles.pill}>
          <Text style={styles.pillText}>{syncing ? 'Mise à jour…' : 'Actualiser'}</Text>
        </Pressable>
      </View>
      {!!status && <Text style={[styles.small, { marginBottom: 10 }]}>{status}</Text>}
      {groups.map((g) => (
        <View key={g.title} style={{ marginBottom: 8 }}>
          <Text style={styles.section}>{g.title}</Text>
          {g.items.length === 0 ? (
            <Text style={[styles.small, { marginBottom: 12 }]}>Aucun pour l'instant.</Text>
          ) : (
            g.items.map((v) => {
              const played = run.playedIds.includes(v.id) || revealed.includes(v.id) || trainingPlayed.includes(v.id);
              return (
                // Nom et écoute seulement une fois le message joué en course : la surprise d'abord.
                <View key={v.id} style={[styles.card, styles.row, !played && { opacity: 0.85 }]}>
                  <Avatar name={played ? v.author : null} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.text}>{played ? v.author : SURPRISE}</Text>
                    {played && !!v.note && <Text style={styles.muted} numberOfLines={2}>{v.note}</Text>}
                    <Text style={[styles.small, played && { color: C.ok }]}>{played ? 'Joué pendant ta sortie' : `Tu le découvriras au km ${v.km}`}</Text>
                  </View>
                  <View style={styles.kmChip}>
                    <Text style={styles.kmChipText}>km {v.km}</Text>
                  </View>
                  {played && (
                    <Pressable onPress={() => enqueue([v])} style={styles.play} accessibilityLabel={`Réécouter le message de ${v.author}`}>
                      <Text style={styles.playText}>▶</Text>
                    </Pressable>
                  )}
                </View>
              );
            })
          )}
        </View>
      ))}
      <Text style={styles.hint}>
        Mis à jour tout seul à l'ouverture, au départ et à chaque km en course. Qui t'a écrit reste une surprise jusqu'à ce que le message soit joué. Un message reçu pour un km déjà passé est joué aussitôt.
      </Text>
      <Pressable
        onPress={async () => {
          await resetTrainingPlayed();
          setTrainingPlayed([]);
          setStatus('Les messages d’entraînement déjà joués repasseront à la prochaine sortie.');
        }}
      >
        <Text style={[styles.hint, { color: C.yellow, marginTop: 0 }]}>Rejouer les messages d'entraînement déjà passés</Text>
      </Pressable>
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
      <Text style={styles.section}>Pendant un message</Text>
      <View style={[styles.card, styles.row]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.text}>Mettre en pause</Text>
          <Text style={styles.small}>
            {other === 'pause' ? 'Podcast ou musique en pause, puis relancé à la fin.' : 'Musique continue, volume baissé.'}
          </Text>
        </View>
        <Switch value={other === 'pause'} onValueChange={toggleOther} trackColor={{ true: C.yellow, false: C.line }} thumbColor="#fff" />
      </View>
      <StravaCard config={config} />
      <Text style={styles.section}>Connexion</Text>
      <View style={styles.card}>
        <Field label="URL Supabase" value={draft.supabaseUrl} onChange={(supabaseUrl) => setDraft({ ...draft, supabaseUrl })} />
        <Field label="Clé publique" value={draft.supabaseKey} onChange={(supabaseKey) => setDraft({ ...draft, supabaseKey })} />
        <Field label="Clé coureur" value={draft.ownerKey} onChange={(ownerKey) => setDraft({ ...draft, ownerKey })} secure />
        <Button label="Enregistrer" onPress={save} />
      </View>
    </View>
  );
}

function StravaCard({ config }: { config: Config }) {
  const [st, setSt] = useState<StravaState>({ clientId: '', clientSecret: '' });
  const [id, setId] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void getStrava().then((s) => {
      setSt(s);
      setId(s.clientId);
      setSecret(s.clientSecret);
    });
  }, []);
  const connected = isStravaConnected(st);
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      const msg = await fn();
      if (msg) Alert.alert('Strava', msg);
    } catch (e) {
      Alert.alert('Strava', e instanceof Error ? e.message : String(e));
    }
    setSt(await getStrava());
    setBusy(false);
  };
  const connect = () =>
    run(async () => {
      await connectStrava(id, secret);
      if (!isConfigured(config)) return 'Connecté.';
      const r = await syncFromStrava(config, 30);
      return `Connecté. ${r.updated} sortie(s) mise(s) à jour, ${r.added} ajoutée(s).`;
    });
  const syncNow = () =>
    run(async () => {
      const r = await syncFromStrava(config, 30);
      return r.updated || r.added ? `${r.updated} sortie(s) mise(s) à jour, ${r.added} ajoutée(s).` : 'Tout est déjà à jour.';
    });
  return (
    <>
      <Text style={styles.section}>Strava</Text>
      <View style={styles.card}>
        {connected ? (
          <>
            <Text style={styles.text}>Connecté{st.athlete ? ` · ${st.athlete}` : ''}</Text>
            <Text style={styles.small}>
              Après « Terminer », les chiffres de ta montre (temps en mouvement, FC, dénivelé, km par km) remplacent ceux de l'appli. Les sorties faites sans l'appli s'ajoutent à l'historique.
              {st.lastSyncAt ? ` Dernière mise à jour : ${new Date(st.lastSyncAt).toLocaleString('fr-CH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.` : ''}
            </Text>
            {busy ? <ActivityIndicator color={C.yellow} style={{ marginTop: 12 }} /> : (
              <View style={[styles.row, { marginTop: 12 }]}>
                <Pressable style={styles.pill} onPress={syncNow}><Text style={styles.pillText}>Mettre à jour</Text></Pressable>
                <Pressable style={styles.pill} onPress={() => run(async () => { await disconnectStrava(); return ''; })}><Text style={styles.pillText}>Déconnecter</Text></Pressable>
              </View>
            )}
          </>
        ) : (
          <>
            <Text style={styles.small}>
              Sur strava.com/settings/api, crée une application (domaine de rappel : localhost), puis colle ici son identifiant et son secret.
            </Text>
            <View style={{ height: 10 }} />
            <Field label="Identifiant client (Client ID)" value={id} onChange={setId} />
            <Field label="Secret client" value={secret} onChange={setSecret} secure />
            {busy ? <ActivityIndicator color={C.yellow} /> : <Button label="Connecter Strava" onPress={connect} />}
          </>
        )}
      </View>
    </>
  );
}

function Field({ label, value, onChange, secure }: { label: string; value: string; onChange: (v: string) => void; secure?: boolean }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.small}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry={secure}
        style={[styles.input, { marginTop: 4 }]}
        placeholderTextColor={C.muted}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 8, paddingBottom: 14 },
  title: { color: C.text, fontSize: 30, fontWeight: '900', letterSpacing: -0.5 },
  subtitle: { color: C.muted, fontSize: 14, marginTop: 2 },
  countdown: { backgroundColor: C.card2, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  countdownNum: { color: C.yellow, fontSize: 18, fontWeight: '900', fontVariant: ['tabular-nums'] },
  flag: { flexDirection: 'row', height: 4 },
  content: { padding: 16, paddingBottom: 32 },
  hero: { backgroundColor: C.card, borderRadius: 22, padding: 20, marginBottom: 12, borderTopWidth: 4, borderTopColor: C.yellow },
  kicker: { color: C.muted, fontSize: 14, fontWeight: '600', flex: 1 },
  livePill: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.red, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4 },
  livePillText: { color: '#fff', fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff' },
  big: { color: C.text, fontSize: 84, fontWeight: '900', fontVariant: ['tabular-nums'], letterSpacing: -2, lineHeight: 92 },
  bigUnit: { color: C.muted, fontSize: 24, fontWeight: '700', marginBottom: 14 },
  bar: { height: 10, backgroundColor: C.card2, borderRadius: 99, overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: C.yellow, borderRadius: 99 },
  statsGrid: { flexDirection: 'row', marginTop: 18, gap: 12 },
  stat: { color: C.text, fontSize: 26, fontWeight: '800', fontVariant: ['tabular-nums'], marginTop: 2 },
  card: { backgroundColor: C.card, borderRadius: 18, padding: 16, marginBottom: 12 },
  cardLabel: { color: C.muted, fontSize: 13, fontWeight: '700' },
  cardValue: { color: C.yellow, fontSize: 18, fontWeight: '900' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, marginTop: 14, paddingTop: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  h2: { color: C.text, fontSize: 22, fontWeight: '800' },
  section: { color: C.muted, fontSize: 13, fontWeight: '700', marginBottom: 8, marginTop: 4 },
  text: { color: C.text, fontSize: 16, fontWeight: '700' },
  muted: { color: C.muted, fontSize: 14 },
  small: { color: C.muted, fontSize: 13, marginTop: 4, lineHeight: 18 },
  hint: { color: C.muted, fontSize: 13, marginTop: 12, lineHeight: 18, textAlign: 'center' },
  button: { borderRadius: 16, paddingVertical: 16, alignItems: 'center', marginTop: 4 },
  buttonText: { fontSize: 17, fontWeight: '800' },
  startBtn: {
    alignSelf: 'center',
    width: 168,
    height: 168,
    borderRadius: 84,
    backgroundColor: C.red,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    borderWidth: 6,
    borderColor: C.yellow,
  },
  startText: { color: '#fff', fontSize: 24, fontWeight: '900' },
  segment: { flexDirection: 'row', backgroundColor: C.card, borderRadius: 14, padding: 4, marginBottom: 12 },
  segmentItem: { flex: 1, paddingVertical: 11, borderRadius: 11, alignItems: 'center' },
  segmentActive: { backgroundColor: C.yellow },
  segmentText: { color: C.text, fontWeight: '700', fontSize: 15 },
  input: { backgroundColor: C.card2, color: C.text, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16 },
  kmChip: { backgroundColor: C.card2, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 5 },
  kmChipText: { color: C.yellow, fontWeight: '800', fontSize: 13, fontVariant: ['tabular-nums'] },
  play: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.yellow, alignItems: 'center', justifyContent: 'center' },
  playText: { color: C.bg, fontSize: 16, fontWeight: '900', marginLeft: 2 },
  pill: { backgroundColor: C.card2, borderRadius: 99, paddingHorizontal: 14, paddingVertical: 8 },
  pillText: { color: C.text, fontWeight: '700' },
  tabBar: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingTop: 8, backgroundColor: C.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  tab: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: 14, marginBottom: 6 },
  tabActive: { backgroundColor: C.yellow },
  tabText: { color: C.muted, fontSize: 15, fontWeight: '800' },
  badge: { backgroundColor: C.card2, borderRadius: 99, minWidth: 20, paddingHorizontal: 6, paddingVertical: 1, alignItems: 'center' },
  badgeText: { color: C.text, fontSize: 12, fontWeight: '800' },
});
