import * as Sharing from 'expo-sharing';
import { ComponentRef, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';
import { Config } from './config';

/**
 * Résumé de course au format story (9:16), seulement dans l'appli : temps, allure,
 * tracé et nombre d'encouragements, partagé via la feuille de partage iOS
 * (Instagram, WhatsApp…).
 */

export type StoryData = {
  title: string;
  date: number;
  distanceM: number;
  elapsedMs: number;
  messages: number; // messages vocaux joués pendant la course
  runId: string | null;
};

type Pt = [number, number];

function decodePolyline(str: string): Pt[] {
  const pts: Pt[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  while (i < str.length) {
    for (let k = 0; k < 2; k++) {
      let r = 0;
      let sh = 0;
      let b: number;
      do {
        b = str.charCodeAt(i++) - 63;
        r |= (b & 31) << sh;
        sh += 5;
      } while (b >= 32);
      const v = r & 1 ? ~(r >> 1) : r >> 1;
      if (k === 0) lat += v;
      else lng += v;
    }
    pts.push([lat / 1e5, lng / 1e5]);
  }
  return pts;
}

async function loadExtras(c: Config, runId: string): Promise<{ pts: Pt[]; reactions: number; distanceM?: number; movingS?: number; elapsedS?: number }> {
  const base = c.supabaseUrl.replace(/\/+$/, '');
  const h: Record<string, string> = { apikey: c.supabaseKey };
  if (!c.supabaseKey.startsWith('sb_')) h.Authorization = `Bearer ${c.supabaseKey}`;
  const get = (p: string) => fetch(base + p, { headers: h }).then((r) => (r.ok ? r.json() : []));
  const [run] = (await get(`/rest/v1/runs?select=*&id=eq.${runId}`)) as Record<string, unknown>[];
  let pts: Pt[] = [];
  if (run && typeof run.polyline === 'string' && run.polyline) pts = decodePolyline(run.polyline);
  else {
    const rows = (await get(`/rest/v1/run_points?select=lat,lng&run_id=eq.${runId}&order=t.asc&limit=5000`)) as { lat: number; lng: number }[];
    pts = rows.map((r) => [r.lat, r.lng]);
  }
  const rx = (await get(`/rest/v1/reactions?select=id&run_id=eq.${runId}`).catch(() => [])) as unknown[];
  return {
    pts,
    reactions: rx.length,
    distanceM: run?.strava_id ? Number(run.distance_m) : undefined,
    elapsedS: run?.elapsed_s ? Number(run.elapsed_s) : undefined,
  };
}

/** Tracé ramené dans un carré, en gardant les proportions (latitude corrigée). */
function routePath(pts: Pt[], size: number, pad: number): { d: string; start?: Pt; end?: Pt } {
  if (pts.length < 2) return { d: '' };
  const k = Math.cos((pts[0][0] * Math.PI) / 180);
  const xy = pts.map(([la, ln]) => [ln * k, -la] as Pt);
  const xs = xy.map((p) => p[0]);
  const ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1;
  const sc = (size - 2 * pad) / span;
  const offX = (size - (Math.max(...xs) - minX) * sc) / 2;
  const offY = (size - (Math.max(...ys) - minY) * sc) / 2;
  const P = xy.map(([x, y]) => [offX + (x - minX) * sc, offY + (y - minY) * sc] as Pt);
  return { d: 'M' + P.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L'), start: P[0], end: P[P.length - 1] };
}

const fmtTime = (ms: number) => {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
};
const fmtPace = (ms: number, m: number) => {
  if (m < 50) return '–';
  const s = Math.round(ms / 1000 / (m / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function StoryButton({ config, data }: { config: Config; data: StoryData }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={st.btn}>
        <Text style={st.btnText}>📸 Créer ma story</Text>
      </Pressable>
      {open && <StoryModal config={config} data={data} onClose={() => setOpen(false)} />}
    </>
  );
}

function StoryModal({ config, data, onClose }: { config: Config; data: StoryData; onClose: () => void }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [extras, setExtras] = useState<{ pts: Pt[]; reactions: number; distanceM?: number; elapsedS?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!data.runId) {
      setExtras({ pts: [], reactions: 0 });
      return;
    }
    void loadExtras(config, data.runId)
      .then(setExtras)
      .catch(() => setExtras({ pts: [], reactions: 0 }));
  }, [config, data.runId]);

  // Chiffres de la montre si la sortie a déjà été recalée sur Strava.
  const dist = extras?.distanceM ?? data.distanceM;
  const ms = extras?.elapsedS ? extras.elapsedS * 1000 : data.elapsedMs;
  const W = 300;
  const route = routePath(extras?.pts ?? [], W, 18);
  const cheers = data.messages + (extras?.reactions ?? 0);

  const share = async () => {
    setBusy(true);
    try {
      const uri = await captureRef(ref, { format: 'png', quality: 1, width: 1080, height: 1920, result: 'tmpfile' });
      await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Partager ma course' });
    } catch (e) {
      Alert.alert('Partage impossible', e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  return (
    <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={st.modal}>
        {!extras ? (
          <ActivityIndicator color="#f6c400" size="large" style={{ flex: 1 }} />
        ) : (
          <View ref={ref} collapsable={false} style={st.story}>
            <View style={st.flag}>
              <View style={{ flex: 1, backgroundColor: '#f6c400' }} />
              <View style={{ flex: 1, backgroundColor: '#d0202f' }} />
            </View>
            <Text style={st.kicker}>OBJECTIF MARATHON</Text>
            <Text style={st.title} numberOfLines={2}>{data.title}</Text>
            <Text style={st.date}>{new Date(data.date).toLocaleDateString('fr-CH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</Text>
            <View style={st.routeBox}>
              {route.d ? (
                <Svg width={W} height={W}>
                  <Path d={route.d} stroke="#141012" strokeWidth={11} fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={0.6} />
                  <Path d={route.d} stroke="#f6c400" strokeWidth={6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                  {route.start && <Circle cx={route.start[0]} cy={route.start[1]} r={8} fill="#2bb673" stroke="#fff" strokeWidth={3} />}
                  {route.end && <Circle cx={route.end[0]} cy={route.end[1]} r={9} fill="#d0202f" stroke="#fff" strokeWidth={3} />}
                </Svg>
              ) : (
                <Text style={st.noRoute}>🏃</Text>
              )}
            </View>
            <Text style={st.bigLabel}>TEMPS</Text>
            <Text style={st.big}>{fmtTime(ms)}</Text>
            <View style={st.row}>
              <View style={st.cell}>
                <Text style={st.val}>{(dist / 1000).toFixed(2).replace('.', ',')}</Text>
                <Text style={st.lbl}>km</Text>
              </View>
              <View style={st.cell}>
                <Text style={st.val}>{fmtPace(ms, dist)}</Text>
                <Text style={st.lbl}>allure /km</Text>
              </View>
              <View style={st.cell}>
                <Text style={st.val}>{cheers}</Text>
                <Text style={st.lbl}>encouragements</Text>
              </View>
            </View>
            <Text style={st.foot}>objectif-marathon.netlify.app</Text>
          </View>
        )}
        <View style={st.actions}>
          <Pressable onPress={onClose} style={[st.action, { backgroundColor: '#2c2327' }]}>
            <Text style={[st.actionText, { color: '#f6f1ec' }]}>Fermer</Text>
          </Pressable>
          <Pressable onPress={share} disabled={!extras || busy} style={[st.action, { backgroundColor: '#f6c400', opacity: !extras || busy ? 0.5 : 1 }]}>
            <Text style={st.actionText}>{busy ? 'Préparation…' : 'Partager'}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  btn: { borderRadius: 16, paddingVertical: 15, alignItems: 'center', marginTop: 10, borderWidth: 2, borderColor: '#f6c400' },
  btnText: { color: '#f6c400', fontSize: 17, fontWeight: '800' },
  modal: { flex: 1, backgroundColor: '#000', paddingTop: 54, paddingBottom: 30, alignItems: 'center' },
  // 9:16 à l'écran, exporté en 1080 × 1920.
  story: { width: 340, height: 604, backgroundColor: '#141012', borderRadius: 4, overflow: 'hidden', alignItems: 'center', paddingHorizontal: 20 },
  flag: { flexDirection: 'row', height: 10, alignSelf: 'stretch', marginHorizontal: -20 },
  kicker: { color: '#f6c400', fontWeight: '900', letterSpacing: 3, fontSize: 13, marginTop: 22 },
  title: { color: '#f6f1ec', fontSize: 26, fontWeight: '900', textAlign: 'center', marginTop: 6 },
  date: { color: '#b9aca6', fontSize: 13, marginTop: 4 },
  routeBox: { width: 300, height: 300, marginTop: 6, alignItems: 'center', justifyContent: 'center' },
  noRoute: { fontSize: 90 },
  bigLabel: { color: '#b9aca6', fontWeight: '800', letterSpacing: 2, fontSize: 12 },
  big: { color: '#f6c400', fontSize: 56, fontWeight: '900', fontVariant: ['tabular-nums'], letterSpacing: -1 },
  row: { flexDirection: 'row', alignSelf: 'stretch', gap: 8, marginTop: 8 },
  cell: { flex: 1, backgroundColor: '#211a1d', borderRadius: 14, paddingVertical: 10, alignItems: 'center' },
  val: { color: '#f6f1ec', fontSize: 22, fontWeight: '900', fontVariant: ['tabular-nums'] },
  lbl: { color: '#b9aca6', fontSize: 11, marginTop: 2 },
  foot: { color: '#6f625d', fontSize: 11, position: 'absolute', bottom: 12 },
  actions: { flexDirection: 'row', gap: 12, marginTop: 18, paddingHorizontal: 20, alignSelf: 'stretch' },
  action: { flex: 1, borderRadius: 16, paddingVertical: 15, alignItems: 'center' },
  actionText: { fontSize: 17, fontWeight: '800', color: '#141012' },
});
