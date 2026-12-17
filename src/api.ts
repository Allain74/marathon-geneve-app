import { Config } from './config';

/** Appels REST Supabase (PostgREST + Storage), sans SDK. */

export type VoiceMessage = {
  id: string;
  created_at: string;
  author: string;
  km: number;
  audio_path: string;
  note: string | null;
  target: 'marathon' | 'training' | null;
  race_date?: string | null; // AAAA-MM-JJ : jour de la course visée
};

function baseUrl(c: Config): string {
  return c.supabaseUrl.replace(/\/+$/, '');
}

function headers(c: Config, extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { apikey: c.supabaseKey, 'x-app-key': c.ownerKey, ...extra };
  // Les anciennes clés « anon » sont des JWT à renvoyer aussi en Bearer ;
  // les nouvelles clés publiables (sb_…) passent uniquement par apikey.
  if (!c.supabaseKey.startsWith('sb_')) h.Authorization = `Bearer ${c.supabaseKey}`;
  return h;
}

async function request<T>(c: Config, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${baseUrl(c)}${path}`, {
    ...init,
    headers: headers(c, (init.headers as Record<string, string>) ?? {}),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Supabase ${res.status} : ${body.slice(0, 200)}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export function fetchMessages(c: Config): Promise<VoiceMessage[]> {
  return request<VoiceMessage[]>(c, '/rest/v1/messages?select=*&order=km.asc,created_at.asc');
}

export function audioPublicUrl(c: Config, path: string): string {
  return `${baseUrl(c)}/storage/v1/object/public/voices/${path.split('/').map(encodeURIComponent).join('/')}`;
}

export type RunReactions = { id: string; title: string | null; started_at: string; distance_m: number; clap: number; fire: number };

/** Dernières sorties avec le nombre de 👏 et de 🔥 laissés par les proches sur la page. */
export async function fetchReactions(c: Config, limit = 5): Promise<RunReactions[]> {
  const runs = await request<{ id: string; title: string | null; started_at: string; distance_m: number }[]>(
    c,
    `/rest/v1/runs?select=id,title,started_at,distance_m&status=eq.done&distance_m=gt.0&order=started_at.desc&limit=${limit}`,
  );
  if (!runs.length) return [];
  const rx = await request<{ run_id: string; emoji: 'clap' | 'fire' }[]>(
    c,
    `/rest/v1/reactions?select=run_id,emoji&run_id=in.(${runs.map((r) => r.id).join(',')})`,
  ).catch(() => []);
  return runs.map((r) => ({
    ...r,
    distance_m: Number(r.distance_m),
    clap: rx.filter((x) => x.run_id === r.id && x.emoji === 'clap').length,
    fire: rx.filter((x) => x.run_id === r.id && x.emoji === 'fire').length,
  }));
}

export type Goal = { km: number | null; paceS: number | null; note: string };

export async function createRun(c: Config, title: string, goal?: Goal): Promise<string> {
  const rows = await request<{ id: string }[]>(c, '/rest/v1/runs?select=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({
      title,
      status: 'live',
      goal_km: goal?.km ?? null,
      goal_pace_s: goal?.paceS ?? null,
      goal_note: goal?.note || null,
    }),
  });
  return rows[0].id;
}

export type LivePoint = { t: number; lat: number; lng: number; distanceM: number };

export async function pushLive(c: Config, runId: string, p: LivePoint): Promise<void> {
  const t = new Date(p.t).toISOString();
  await request(c, `/rest/v1/runs?id=eq.${runId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ distance_m: Math.round(p.distanceM), last_lat: p.lat, last_lng: p.lng, last_at: t }),
  });
  await request(c, '/rest/v1/run_points', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ run_id: runId, t, lat: p.lat, lng: p.lng, distance_m: Math.round(p.distanceM) }),
  });
}

export async function finishRun(c: Config, runId: string, distanceM: number): Promise<void> {
  await request(c, `/rest/v1/runs?id=eq.${runId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ status: 'done', ended_at: new Date().toISOString(), distance_m: Math.round(distanceM) }),
  });
}
