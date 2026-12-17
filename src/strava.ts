import AsyncStorage from '@react-native-async-storage/async-storage';
import * as WebBrowser from 'expo-web-browser';
import { Config } from './config';

/**
 * Connexion Strava : après chaque sortie, les chiffres de la montre (temps en
 * mouvement, distance, FC, dénivelé, cadence, tracé, km par km) remplacent ceux
 * de l'appli dans Supabase, et les sorties faites sans l'appli sont ajoutées à
 * l'historique. Tout reste sur le téléphone : identifiants de l'appli Strava
 * saisis dans Réglages, jetons dans AsyncStorage.
 */

const KEY = 'strava.v1';
const REDIRECT = 'objectifmarathon://localhost';
const API = 'https://www.strava.com/api/v3';
const RUN_TYPES = ['Run', 'TrailRun', 'VirtualRun'];

export type StravaState = {
  clientId: string;
  clientSecret: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number; // secondes epoch
  athlete?: string;
  lastSyncAt?: number;
};

export async function getStrava(): Promise<StravaState> {
  const raw = await AsyncStorage.getItem(KEY);
  try {
    return raw ? (JSON.parse(raw) as StravaState) : { clientId: '', clientSecret: '' };
  } catch {
    return { clientId: '', clientSecret: '' };
  }
}

async function saveStrava(s: StravaState): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(s));
}

export const isStravaConnected = (s: StravaState) => Boolean(s.refreshToken && s.clientId && s.clientSecret);

async function tokenRequest(s: StravaState, params: Record<string, string>): Promise<StravaState> {
  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: s.clientId, client_secret: s.clientSecret, ...params }).toString(),
  });
  if (!res.ok) throw new Error(`Strava refuse la connexion (${res.status}). Vérifie l'identifiant et le secret.`);
  const j = await res.json();
  const next: StravaState = {
    ...s,
    accessToken: j.access_token,
    refreshToken: j.refresh_token,
    expiresAt: j.expires_at,
    athlete: j.athlete ? `${j.athlete.firstname ?? ''} ${j.athlete.lastname ?? ''}`.trim() : s.athlete,
  };
  await saveStrava(next);
  return next;
}

/** Ouvre la page d'autorisation Strava et enregistre les jetons. */
export async function connectStrava(clientId: string, clientSecret: string): Promise<StravaState> {
  const base: StravaState = { ...(await getStrava()), clientId: clientId.trim(), clientSecret: clientSecret.trim() };
  await saveStrava(base);
  const url =
    'https://www.strava.com/oauth/mobile/authorize?' +
    new URLSearchParams({
      client_id: base.clientId,
      redirect_uri: REDIRECT,
      response_type: 'code',
      approval_prompt: 'auto',
      scope: 'read,activity:read_all',
    }).toString();
  const r = await WebBrowser.openAuthSessionAsync(url, REDIRECT);
  if (r.type !== 'success') throw new Error('Connexion annulée.');
  const q = new URLSearchParams(r.url.split('?')[1] ?? '');
  const code = q.get('code');
  if (!code) throw new Error(q.get('error') === 'access_denied' ? 'Accès refusé dans Strava.' : 'Strava n’a pas renvoyé de code.');
  return tokenRequest(base, { code, grant_type: 'authorization_code' });
}

export async function disconnectStrava(): Promise<void> {
  const s = await getStrava();
  await saveStrava({ clientId: s.clientId, clientSecret: s.clientSecret });
}

async function token(): Promise<string> {
  let s = await getStrava();
  if (!isStravaConnected(s)) throw new Error('Strava non connecté.');
  if (!s.accessToken || !s.expiresAt || s.expiresAt - 120 < Date.now() / 1000) {
    s = await tokenRequest(s, { refresh_token: s.refreshToken!, grant_type: 'refresh_token' });
  }
  return s.accessToken!;
}

async function strava<T>(path: string): Promise<T> {
  const res = await fetch(API + path, { headers: { Authorization: `Bearer ${await token()}` } });
  if (!res.ok) throw new Error(`Strava ${res.status}`);
  return (await res.json()) as T;
}

// ---------- Supabase (même principe que api.ts) ----------
function sb(c: Config, path: string, init: RequestInit = {}) {
  const h: Record<string, string> = { apikey: c.supabaseKey, 'x-app-key': c.ownerKey, ...((init.headers as Record<string, string>) ?? {}) };
  if (!c.supabaseKey.startsWith('sb_')) h.Authorization = `Bearer ${c.supabaseKey}`;
  return fetch(c.supabaseUrl.replace(/\/+$/, '') + path, { ...init, headers: h }).then(async (r) => {
    if (!r.ok) throw new Error(`Supabase ${r.status} : ${(await r.text()).slice(0, 160)}`);
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  });
}

type Summary = { id: number; sport_type: string; type: string; start_date: string; distance: number };
type Detail = Summary & {
  moving_time: number;
  elapsed_time: number;
  total_elevation_gain: number;
  average_heartrate?: number;
  max_heartrate?: number;
  average_cadence?: number;
  calories?: number;
  map?: { summary_polyline?: string };
  splits_metric?: { distance: number; moving_time: number; average_heartrate?: number }[];
};
type DbRun = { id: string; started_at: string; strava_id: number | null; status: string };

function fields(a: Detail) {
  const round = (v?: number) => (v == null ? null : Math.round(v));
  return {
    strava_id: a.id,
    distance_m: Math.round(a.distance * 10) / 10,
    moving_s: a.moving_time,
    elapsed_s: a.elapsed_time,
    elev_gain_m: Math.round(a.total_elevation_gain),
    avg_hr: round(a.average_heartrate),
    max_hr: round(a.max_heartrate),
    // Strava compte les pas d'une jambe : ×2 pour des pas par minute.
    avg_cadence: a.average_cadence ? Math.round(a.average_cadence * 2) : null,
    calories: round(a.calories),
    polyline: a.map?.summary_polyline || null,
    splits: (a.splits_metric ?? []).map((x) => ({ d: Math.round(x.distance * 100) / 100, s: x.moving_time, hr: round(x.average_heartrate) })),
  };
}

export type SyncResult = { updated: number; added: number };

/**
 * Récupère les sorties Strava des `days` derniers jours :
 * - une sortie de l'appli qui a démarré à ±20 min reçoit les chiffres de la montre ;
 * - une sortie Strava sans équivalent est ajoutée à l'historique.
 */
export async function syncFromStrava(c: Config, days = 14): Promise<SyncResult> {
  const s = await getStrava();
  if (!isStravaConnected(s)) return { updated: 0, added: 0 };
  const after = Math.floor(Date.now() / 1000 - days * 86400);
  const list = (await strava<Summary[]>(`/athlete/activities?after=${after}&per_page=60`)).filter((a) =>
    RUN_TYPES.includes(a.sport_type || a.type),
  );
  if (!list.length) return { updated: 0, added: 0 };
  const since = new Date((after - 86400) * 1000).toISOString();
  const runs = (await sb(c, `/rest/v1/runs?select=id,started_at,strava_id,status&started_at=gte.${since}`)) as DbRun[];
  const known = new Set(runs.map((r) => r.strava_id).filter(Boolean).map(String));
  let updated = 0;
  let added = 0;
  for (const a of list) {
    if (known.has(String(a.id))) continue;
    const t = Date.parse(a.start_date);
    const match = runs.find((r) => !r.strava_id && r.status === 'done' && Math.abs(Date.parse(r.started_at) - t) < 20 * 60 * 1000);
    const detail = await strava<Detail>(`/activities/${a.id}`);
    const f = fields(detail);
    if (match) {
      await sb(c, `/rest/v1/runs?id=eq.${match.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(f),
      });
      match.strava_id = a.id;
      updated++;
    } else {
      const end = new Date(t + detail.elapsed_time * 1000).toISOString();
      const d = new Date(t);
      await sb(c, '/rest/v1/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({
          ...f,
          source: 'strava',
          status: 'done',
          // Titre neutre : on ne reprend pas le titre Strava.
          title: `Sortie du ${d.toLocaleDateString('fr-CH')}`,
          started_at: new Date(t).toISOString(),
          ended_at: end,
          last_at: end,
        }),
      });
      added++;
    }
  }
  await saveStrava({ ...(await getStrava()), lastSyncAt: Date.now() });
  return { updated, added };
}

/** Après « Terminer » : la montre met souvent une à deux minutes à envoyer la sortie à Strava. */
export async function syncAfterRun(c: Config, tries = 10, gapMs = 60000): Promise<SyncResult> {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 30000 : gapMs));
    try {
      const r = await syncFromStrava(c, 2);
      if (r.updated) return r;
    } catch {
      // réseau ou Strava indisponible : on réessaie
    }
  }
  return { updated: 0, added: 0 };
}
