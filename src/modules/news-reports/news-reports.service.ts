import { sanitizeText } from "../../shared/sanitize";
import { createReport } from "../reports/reports.repository";
import { parseAccidents, type AccidentNews } from "./accidents";
import { findPublishedUrls } from "./news-reports.repository";

const FEED_URL = "https://reconquistanoticias.blogspot.com/feeds/posts/default?alt=rss&max-results=50";
const FEED_TTL_MS = 10 * 60 * 1000;
/** Same time an accident stays on the public map. */
const MAX_AGE_MS = 48 * 60 * 60 * 1000;
const UNKNOWN = "Sin especificar";

let cached: { accidents: AccidentNews[]; fetchedAt: number } | null = null;

async function readFeed(): Promise<AccidentNews[]> {
  if (cached && Date.now() - cached.fetchedAt < FEED_TTL_MS) return cached.accidents;
  const res = await fetch(FEED_URL, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; ReportesReconquistaBot/1.0; +https://reportesreconquista.com)" },
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) throw { status: 502, message: "No se pudieron leer las noticias" };
  cached = { accidents: parseAccidents(await res.text()), fetchedAt: Date.now() };
  return cached.accidents;
}

/** Recent accidents in the news that nobody has put on the map yet. */
export async function listPending(): Promise<AccidentNews[]> {
  const recent = (await readFeed()).filter(({ happenedAt }) => Date.now() - Date.parse(happenedAt) < MAX_AGE_MS);
  const published = new Set(await findPublishedUrls(recent.map(({ sourceUrl }) => sourceUrl)));
  return recent.filter(({ sourceUrl }) => !published.has(sourceUrl));
}

/** The admin only chooses the place: corner, date and link always come from the feed. */
export async function publish(input: Record<string, unknown>) {
  const lat = Number(input.lat ?? NaN);
  const lng = Number(input.lng ?? NaN);
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) throw { status: 400, message: "Falta la ubicación" };

  const accident = (await listPending()).find(({ sourceUrl }) => sourceUrl === input.sourceUrl);
  if (!accident) throw { status: 404, message: "La noticia ya no está disponible" };

  const text = (value: unknown) => (typeof value === "string" && sanitizeText(value, 200)?.trim()) || UNKNOWN;
  return createReport({
    lat, lng,
    category: "accidente",
    // The fact in our own words: the article's text stays on its site, linked as the source
    description: accident.place ? `Accidente en ${accident.place}` : "Accidente de tránsito",
    barrio: text(input.barrio),
    direccion: accident.place ?? text(input.direccion),
    photo: null, photos: [],
    isUrgent: false,
    createdAt: new Date(accident.happenedAt),
    sourceUrl: accident.sourceUrl,
  });
}
