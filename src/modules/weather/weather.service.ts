import { activeAlerts, parseAlert, parseFeedLinks, type ParsedAlert, type WeatherAlert } from "./alerts";

const FEED_URL = "https://ssl.smn.gob.ar/CAP/AR.php";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({
  latitude: "-29.145",
  longitude: "-59.65",
  timezone: "America/Argentina/Cordoba",
  forecast_days: "7",
  current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_gusts_10m,is_day",
  hourly: "temperature_2m,precipitation_probability,weather_code,is_day",
  daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_gusts_10m_max",
});

const HEADERS = { "User-Agent": "warning-app/1.0" };
const ALERTS_TTL = 5 * 60_000;
const FORECAST_TTL = 15 * 60_000;
const FORECAST_MAX_AGE = 3 * 3_600_000;
const ALERTS_MAX_AGE = 30 * 60_000;
const CONCURRENCY = 8;
const HOURS_SHOWN = 12;

export interface Forecast {
  actual: { hora: string; temperatura: number; sensacion: number; humedad: number; viento: number; rafagas: number; codigo: number; esDeDia: boolean };
  horas: { hora: string; temperatura: number; lluvia: number | null; codigo: number; esDeDia: boolean }[];
  dias: { fecha: string; max: number; min: number; lluvia: number | null; milimetros: number; rafagas: number; codigo: number }[];
}

export interface Weather {
  alertas: WeatherAlert[];
  /** False when the official alerts could not be checked: an empty list then means "unknown", not "no alerts". */
  alertasVerificadas: boolean;
  pronostico: Forecast | null;
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res;
}

/** Shares one in-flight refresh and keeps the last good value until it is too old to be useful. */
function cached<T>(load: () => Promise<T>, ttl: number, maxAge: number): () => Promise<T | null> {
  let value: { at: number; data: T } | null = null;
  let attemptedAt = 0;
  let pending: Promise<void> | null = null;

  return async () => {
    if (!pending && Date.now() - attemptedAt >= (value ? ttl : 30_000)) {
      attemptedAt = Date.now();
      pending = load()
        .then((data) => { value = { at: Date.now(), data }; })
        .catch((e) => console.error("[clima]", e))
        .finally(() => { pending = null; });
    }
    if (pending && (!value || Date.now() - value.at >= maxAge)) await pending;
    return value && Date.now() - value.at < maxAge ? value.data : null;
  };
}

// ── Alerts ────────────────────────────────────────────────────────────────────

// Alert files never change once published, except the daily heat ones
let parsedFiles = new Map<string, ParsedAlert | null>();

async function loadAlerts(): Promise<ParsedAlert[]> {
  const links = parseFeedLinks(await (await get(FEED_URL)).text());
  const files = new Map<string, ParsedAlert | null>();
  const queue = links.filter((link) => {
    const known = !link.includes("/oladecalor/") && parsedFiles.has(link);
    if (known) files.set(link, parsedFiles.get(link)!);
    return !known;
  });

  let failure: unknown = null;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let link = queue.pop(); link; link = queue.pop()) {
      try { files.set(link, parseAlert(await (await get(link)).text(), link)); }
      catch (e) { failure = e; }
    }
  }));

  parsedFiles = files;
  // An unread file could be the one that matters here
  if (failure) throw failure;
  return [...files.values()].filter((a) => a !== null);
}

// ── Forecast ──────────────────────────────────────────────────────────────────

async function loadForecast(): Promise<Forecast> {
  const { current, hourly, daily } = (await (await get(FORECAST_URL)).json()) as any;
  const from = hourly.time.findIndex((t: string) => t.slice(0, 13) >= current.time.slice(0, 13));

  return {
    actual: {
      hora: current.time,
      temperatura: Math.round(current.temperature_2m),
      sensacion: Math.round(current.apparent_temperature),
      humedad: current.relative_humidity_2m,
      viento: Math.round(current.wind_speed_10m),
      rafagas: Math.round(current.wind_gusts_10m),
      codigo: current.weather_code,
      esDeDia: current.is_day === 1,
    },
    horas: hourly.time.slice(from + 1, from + 1 + HOURS_SHOWN).map((hora: string, i: number) => ({
      hora,
      temperatura: Math.round(hourly.temperature_2m[from + 1 + i]),
      lluvia: hourly.precipitation_probability[from + 1 + i],
      codigo: hourly.weather_code[from + 1 + i],
      esDeDia: hourly.is_day[from + 1 + i] === 1,
    })),
    dias: daily.time.map((fecha: string, i: number) => ({
      fecha,
      max: Math.round(daily.temperature_2m_max[i]),
      min: Math.round(daily.temperature_2m_min[i]),
      lluvia: daily.precipitation_probability_max[i],
      milimetros: Math.round(daily.precipitation_sum[i]),
      rafagas: Math.round(daily.wind_gusts_10m_max[i]),
      codigo: daily.weather_code[i],
    })),
  };
}

const getAlerts = cached(loadAlerts, ALERTS_TTL, ALERTS_MAX_AGE);
const getForecast = cached(loadForecast, FORECAST_TTL, FORECAST_MAX_AGE);

export async function getWeather(): Promise<Weather> {
  const [alerts, pronostico] = await Promise.all([getAlerts(), getForecast()]);
  return { alertas: activeAlerts(alerts ?? [], new Date()), alertasVerificadas: alerts !== null, pronostico };
}
