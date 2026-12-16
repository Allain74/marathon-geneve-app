/** Calcul de distance GPS. */

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export type Fix = { lat: number; lng: number; t: number; accuracy: number | null };

/** Précision minimale acceptée (m). Au-delà, le point est ignoré. */
export const MAX_ACCURACY_M = 30;
/** Déplacement minimal entre deux points retenus, pour ne pas cumuler le bruit à l'arrêt. */
export const MIN_STEP_M = 5;
/** Vitesse maximale plausible en course (m/s, ≈ 30 km/h) : au-delà, saut GPS ignoré. */
export const MAX_SPEED_MS = 8.5;

/**
 * Décide si un nouveau point fait avancer la distance.
 * Renvoie la distance à ajouter (m) et si le point devient le nouveau point de référence.
 */
export function step(prev: Fix | null, next: Fix): { addM: number; accept: boolean } {
  if (next.accuracy != null && next.accuracy > MAX_ACCURACY_M) return { addM: 0, accept: false };
  if (!prev) return { addM: 0, accept: true };
  const d = haversine(prev.lat, prev.lng, next.lat, next.lng);
  if (d < MIN_STEP_M) return { addM: 0, accept: false };
  const dt = (next.t - prev.t) / 1000;
  if (dt > 0 && d / dt > MAX_SPEED_MS) return { addM: 0, accept: false };
  return { addM: d, accept: true };
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

export function formatPace(ms: number, distanceM: number): string {
  if (distanceM < 50) return '–';
  const secPerKm = ms / 1000 / (distanceM / 1000);
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  return `${m}:${String(s === 60 ? 59 : s).padStart(2, '0')} /km`;
}
