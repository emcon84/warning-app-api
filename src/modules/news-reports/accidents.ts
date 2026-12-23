import * as cheerio from "cheerio";
import { sanitizeText } from "../../shared/sanitize";
import { findBlock, findCorner, type City, type Coordinates } from "./streets";

export interface AccidentNews {
  title: string;
  sourceUrl: string;
  publishedAt: string;
  happenedAt: string;
  /** Corner or address as the article gives it. */
  place: string | null;
  /** Null when the place could not be found on the map. */
  position: Coordinates | null;
}

const ACCIDENT = /\b(choc[oó]|chocaron|choque|colision\w*|siniestro vial|derrap\w*|despist\w*|volc[oó]|vuelco|atropell\w*|embisti\w*|accidente de tr[aá]nsito|cay[oó] de la moto)/i;
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const PLACE_END = String.raw`(?=\s*(?:,|\.|de\s*la ciudad|de barrio))`;

const CORNER = new RegExp(String.raw`en (?:intersecci[oó]n (?:de|con) )?(?:calles? )?([^,.]+?) y (?:calles? )?([^,.]+?)${PLACE_END}`, "i");
const BLOCK = new RegExp(String.raw`en (?:calle )?([^,.]+?)(?: al (\d+))? entre (?:calles? )?([^,.]+?) y (?:calles? )?([^,.]+?)${PLACE_END}`, "i");
const ADDRESS = new RegExp(String.raw`en calle ([^,.]+?) al (\d+)`, "i");

/** The articles always open with "... ocurrió a las 18:30 hs. de este martes 22 de diciembre de 2026, en ...". */
function openingOf(body: string): string {
  return body.replace(/\s+/g, " ").trim().slice(0, 400).split(/\.\s?-/)[0];
}

function findCity(opening: string): City | null {
  if (/jurisdicci[oó]n de (?!Reconquista|Avellaneda)/i.test(opening)) return null;
  const city = opening.match(/ciudad de (\p{L}+)/iu)?.[1] ?? opening.match(/\b(Reconquista|Avellaneda)\b/i)?.[1];
  if (/^reconquista$/i.test(city ?? "")) return "Reconquista";
  if (/^avellaneda$/i.test(city ?? "")) return "Avellaneda";
  return null;
}

/** "44" reads as a house number on its own. */
function streetName(name: string): string {
  return /^\d+$/.test(name.trim()) ? `calle ${name.trim()}` : name.trim();
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function addressOf(street: string, number: string): string {
  return capitalize(/^\d+$/.test(street) ? `calle ${street} al ${number}` : `${street} ${number}`);
}

function findPlace(opening: string, city: City): Pick<AccidentNews, "place" | "position"> {
  const block = opening.match(BLOCK);
  if (block) {
    const [, street, number, from, to] = block;
    return {
      place: number ? addressOf(street, number) : capitalize(`${streetName(street)} entre ${streetName(from)} y ${streetName(to)}`),
      position: findBlock(street, from, to, city),
    };
  }
  const corner = opening.match(CORNER);
  if (corner) {
    return {
      place: capitalize(`${streetName(corner[1])} y ${streetName(corner[2])}`),
      position: findCorner(corner[1], corner[2], city),
    };
  }
  const address = opening.match(ADDRESS);
  return { place: address ? addressOf(address[1], address[2]) : null, position: null };
}

function findTime(opening: string, publishedAt: Date): Date {
  const time = opening.match(/a las (\d{1,2})[:.](\d{2})/i);
  const day = opening.match(/(\d{1,2}) de (\p{L}+) de\s*(\d{4})/iu);
  const month = day ? MONTHS.indexOf(day[2].toLowerCase()) + 1 : 0;
  if (!time || !day || !month) return publishedAt;
  const pad = (n: string | number) => String(n).padStart(2, "0");
  const happened = new Date(`${day[3]}-${pad(month)}-${pad(day[1])}T${pad(time[1])}:${time[2]}:00-03:00`);
  // A typo in the article must not put the accident in the future
  return isNaN(happened.getTime()) || happened > publishedAt ? publishedAt : happened;
}

/** Traffic accidents in Reconquista and Avellaneda found in the RSS feed. Never exposes the article's body. */
export function parseAccidents(rss: string): AccidentNews[] {
  const $ = cheerio.load(rss, { xmlMode: true });
  return $("item").toArray().flatMap((item) => {
    const title = sanitizeText($(item).find("title").first().text(), 200)?.trim();
    const sourceUrl = $(item).find("link").first().text().trim();
    const publishedAt = new Date($(item).find("pubDate").first().text());
    if (!title || !/^https?:\/\//.test(sourceUrl) || isNaN(publishedAt.getTime())) return [];

    const opening = openingOf(cheerio.load($(item).find("description").first().text()).text());
    if (!ACCIDENT.test(title) && !/^El (siniestro vial|derrape|despiste)/i.test(opening)) return [];
    const city = findCity(opening);
    if (!city) return [];

    return [{
      title, sourceUrl,
      publishedAt: publishedAt.toISOString(),
      happenedAt: findTime(opening, publishedAt).toISOString(),
      ...findPlace(opening, city),
    }];
  });
}
