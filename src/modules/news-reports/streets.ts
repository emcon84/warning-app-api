/**
 * Finds street corners of Reconquista and Avellaneda without calling a geocoder.
 * streets.json holds the points of every named street, as flat [lat, lng, ...] lists.
 * Street data © OpenStreetMap contributors (ODbL).
 */
import streets from "./streets.json";

export type City = "Reconquista" | "Avellaneda";
export interface Coordinates { lat: number; lng: number }

const MAX_CORNER_GAP_METERS = 40;
/** The El Rey stream runs between both cities, and both have streets with the same name. */
const CITY_LIMIT_LAT = -29.13;

const GENERIC_WORDS = new Set(["calle", "calles", "bulevar", "boulevard", "bv", "avenida", "av", "avda", "de", "la", "del", "ruta", "nacional", "rn"]);

const SPELLINGS: Record<string, string> = { irigoyen: "yrigoyen", rna009: "a009" };

function words(name: string): string[] {
  return name
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !GENERIC_WORDS.has(word))
    .map((word) => SPELLINGS[word] ?? word);
}

const INDEX = Object.entries(streets as Record<string, number[]>).map(([name, flat]) => {
  const points: Coordinates[] = [];
  for (let i = 0; i < flat.length; i += 2) points.push({ lat: flat[i], lng: flat[i + 1] });
  return { words: words(name), points };
});

/** Points of every street whose name holds all the given words: "Brown" finds "Almirante Brown". */
function streetPoints(name: string, city: City): Coordinates[] {
  const wanted = words(name);
  if (wanted.length === 0) return [];
  return INDEX
    .filter((street) => wanted.every((word) => street.words.includes(word)))
    .filter((street) => wanted.includes("pasaje") || !street.words.includes("pasaje"))
    .flatMap((street) => street.points)
    .filter(({ lat }) => (lat > CITY_LIMIT_LAT) === (city === "Avellaneda"));
}

function metersBetween(a: Coordinates, b: Coordinates): number {
  const y = (a.lat - b.lat) * 111_320;
  const x = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(x, y);
}

function middle(a: Coordinates, b: Coordinates): Coordinates {
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}

export function findCorner(streetA: string, streetB: string, city: City): Coordinates | null {
  const pointsB = streetPoints(streetB, city);
  let best: { gap: number; at: Coordinates } | null = null;
  for (const a of streetPoints(streetA, city)) {
    for (const b of pointsB) {
      const gap = metersBetween(a, b);
      if (gap <= MAX_CORNER_GAP_METERS && (!best || gap < best.gap)) best = { gap, at: middle(a, b) };
    }
  }
  return best?.at ?? null;
}

/** Middle of the block of `street` between two others. */
export function findBlock(street: string, from: string, to: string, city: City): Coordinates | null {
  const start = findCorner(street, from, city);
  const end = findCorner(street, to, city);
  return start && end ? middle(start, end) : start ?? end;
}
