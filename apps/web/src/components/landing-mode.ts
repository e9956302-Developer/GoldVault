// Landing page Day/Night mode (9 Dec 2026) — landing page only.
// Mode resolution order: saved manual preference (localStorage) wins;
// otherwise AUTO from the sun for the visitor's location and date —
// Day from local sunrise to local sunset, Night from sunset to the
// next sunrise. Location comes from the visitor's IANA timezone mapped
// to a representative city (no permission prompt, no network call).
// Fallback when the timezone is missing/unmapped or the location has
// no sunrise/sunset that day (polar day/night): Day 06:00–18:59,
// Night 19:00–05:59 local.
// The pre-paint inline script in page.tsx carries a mirrored copy of
// the table + solar math so the mode is set before first paint; keep
// the two in sync.

export type LandingMode = 'day' | 'night';

export const LANDING_MODE_KEY = 'gv-landing-mode';

// IANA timezone -> representative city [latitude, longitude].
export const TZ_COORDS: Record<string, [number, number]> = {
  'Asia/Karachi': [24.8608, 67.0011],
  'Asia/Lahore': [31.5204, 74.3587],
  'Asia/Kolkata': [28.6139, 77.209],
  'Asia/Calcutta': [28.6139, 77.209],
  'Asia/Dhaka': [23.8103, 90.4125],
  'Asia/Dubai': [25.2048, 55.2708],
  'Asia/Riyadh': [24.7136, 46.6753],
  'Asia/Qatar': [25.2854, 51.531],
  'Asia/Kuwait': [29.3759, 47.9774],
  'Asia/Muscat': [23.588, 58.3829],
  'Asia/Tehran': [35.6892, 51.389],
  'Asia/Kabul': [34.5553, 69.2075],
  'Asia/Almaty': [43.222, 76.8512],
  'Asia/Tashkent': [41.2995, 69.2401],
  'Asia/Colombo': [6.9271, 79.8612],
  'Asia/Kathmandu': [27.7172, 85.324],
  'Asia/Bangkok': [13.7563, 100.5018],
  'Asia/Ho_Chi_Minh': [10.8231, 106.6297],
  'Asia/Manila': [14.5995, 120.9842],
  'Asia/Singapore': [1.3521, 103.8198],
  'Asia/Kuala_Lumpur': [3.139, 101.6869],
  'Asia/Jakarta': [-6.2088, 106.8456],
  'Asia/Shanghai': [31.2304, 121.4737],
  'Asia/Hong_Kong': [22.3193, 114.1694],
  'Asia/Taipei': [25.033, 121.5654],
  'Asia/Tokyo': [35.6762, 139.6503],
  'Asia/Seoul': [37.5665, 126.978],
  'Europe/London': [51.5074, -0.1278],
  'Europe/Paris': [48.8566, 2.3522],
  'Europe/Berlin': [52.52, 13.405],
  'Europe/Madrid': [40.4168, -3.7038],
  'Europe/Rome': [41.9028, 12.4964],
  'Europe/Amsterdam': [52.3676, 4.9041],
  'Europe/Istanbul': [41.0082, 28.9784],
  'Europe/Moscow': [55.7558, 37.6173],
  'America/New_York': [40.7128, -74.006],
  'America/Toronto': [43.6532, -79.3832],
  'America/Chicago': [41.8781, -87.6298],
  'America/Denver': [39.7392, -104.9903],
  'America/Los_Angeles': [34.0522, -118.2437],
  'America/Vancouver': [49.2827, -123.1207],
  'America/Mexico_City': [19.4326, -99.1332],
  'America/Sao_Paulo': [-23.5505, -46.6333],
  'Africa/Cairo': [30.0444, 31.2357],
  'Africa/Lagos': [6.5244, 3.3792],
  'Africa/Johannesburg': [-26.2041, 28.0473],
  'Australia/Perth': [-31.9505, 115.8605],
  'Australia/Sydney': [-33.8688, 151.2093],
  'Pacific/Auckland': [-36.8485, 174.7633],
  UTC: [51.5074, -0.1278],
  'Etc/UTC': [51.5074, -0.1278],
};

const rad = Math.PI / 180;
const dayMs = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;

function toJulian(date: Date): number {
  return date.valueOf() / dayMs - 0.5 + J1970;
}
function fromJulian(j: number): Date {
  return new Date((j + 0.5 - J1970) * dayMs);
}
function toDays(date: Date): number {
  return toJulian(date) - J2000;
}

// SunCalc mathematics (standard solar-position algorithm).
function solarMeanAnomaly(d: number): number {
  return rad * (357.5291 + 0.98560028 * d);
}
function eclipticLongitude(M: number): number {
  const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const P = rad * 102.9372;
  return M + C + P + Math.PI;
}
function declination(L: number): number {
  const e = rad * 23.4397;
  return Math.asin(Math.sin(L) * Math.sin(e));
}

// Sunrise/sunset instants (Date objects in the visitor's clock terms)
// for the local calendar date containing `now` at [lat, lng]. Returns
// null when the sun never rises or never sets that day.
export function sunTimes(now: Date, lat: number, lng: number): { sunrise: Date; sunset: Date } | null {
  const lw = rad * -lng;
  const phi = rad * lat;
  const d = toDays(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0));
  const n = Math.round(d - 0.0009 - lw / (2 * Math.PI));
  const ds = 0.0009 + lw / (2 * Math.PI) + n;
  const M = solarMeanAnomaly(ds);
  const L = eclipticLongitude(M);
  const dec = declination(L);
  const Jnoon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const h0 = rad * -0.833;
  const cosH = (Math.sin(h0) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  if (cosH < -1 || cosH > 1) return null; // polar day or polar night
  const H = Math.acos(cosH);
  const Jset = J2000 + (0.0009 + (H + lw) / (2 * Math.PI) + n) + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const Jrise = Jnoon - (Jset - Jnoon);
  return { sunrise: fromJulian(Jrise), sunset: fromJulian(Jset) };
}

export interface AutoMode {
  mode: LandingMode;
  // Instant of the next automatic switch (for the open-page timer).
  nextSwitch: Date;
  // The sunrise/sunset used, when the solar rule applied.
  sunrise: Date | null;
  sunset: Date | null;
  usedFallback: boolean;
}

// AUTO mode for `now` (defaults to the current instant) in the
// visitor's own timezone.
export function computeAutoMode(now: Date = new Date()): AutoMode {
  let tz: string | undefined;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    tz = undefined;
  }
  const coords = tz ? TZ_COORDS[tz] : undefined;
  if (coords) {
    const today = sunTimes(now, coords[0], coords[1]);
    if (today) {
      if (now >= today.sunrise && now < today.sunset) {
        return { mode: 'day', nextSwitch: today.sunset, sunrise: today.sunrise, sunset: today.sunset, usedFallback: false };
      }
      if (now < today.sunrise) {
        return { mode: 'night', nextSwitch: today.sunrise, sunrise: today.sunrise, sunset: today.sunset, usedFallback: false };
      }
      const tomorrow = sunTimes(new Date(now.getTime() + dayMs), coords[0], coords[1]);
      return {
        mode: 'night',
        nextSwitch: tomorrow ? tomorrow.sunrise : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 6, 0, 0),
        sunrise: today.sunrise,
        sunset: today.sunset,
        usedFallback: false,
      };
    }
  }
  // Fixed-rule fallback: Day 06:00–18:59, Night 19:00–05:59 local.
  const h = now.getHours();
  const isDay = h >= 6 && h < 19;
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), isDay ? 19 : 6, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return { mode: isDay ? 'day' : 'night', nextSwitch: next, sunrise: null, sunset: null, usedFallback: true };
}

export function savedMode(): LandingMode | null {
  try {
    const v = window.localStorage.getItem(LANDING_MODE_KEY);
    return v === 'day' || v === 'night' ? v : null;
  } catch {
    return null;
  }
}

export function saveMode(mode: LandingMode): void {
  try {
    window.localStorage.setItem(LANDING_MODE_KEY, mode);
  } catch {
    // Storage unavailable (private mode etc.) — the mode still applies
    // for this visit; nothing else to do.
  }
}

// Applies the mode attribute. With `animate`, the landing root briefly
// carries the animation class so background/text colours cross-fade
// (the global reduced-motion rule suppresses the transition anyway;
// callers also skip animate under reduced motion).
export function applyLandingMode(mode: LandingMode, animate: boolean): void {
  document.documentElement.dataset.landingMode = mode;
  if (!animate) return;
  const root = document.querySelector('.gv-lp');
  if (!root) return;
  root.classList.add('gv-lp-anim');
  window.setTimeout(() => root.classList.remove('gv-lp-anim'), 350);
}
