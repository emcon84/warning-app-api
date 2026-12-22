/** Official alerts from the Argentine weather service (SMN), CAP 1.2 feed, CC BY 4.0. */

export type AlertLevel = "amarilla" | "naranja" | "roja";

export interface WeatherAlert {
  evento: string;
  nivel: AlertLevel;
  desde: string;
  /** Null when the source is still publishing it past its nominal end. */
  hasta: string | null;
  descripcion: string | null;
  recomendaciones: string[];
}

export interface ParsedAlert extends WeatherAlert {
  hasta: string;
  /** Moment after which the alert is certainly over. */
  venceMs: number;
}

const RECONQUISTA = { lat: -29.145, lng: -59.65 };
const LEVELS: Record<string, AlertLevel> = { Moderate: "amarilla", Severe: "naranja", Extreme: "roja" };
const LEVEL_ORDER: AlertLevel[] = ["roja", "naranja", "amarilla"];

/** The CDN serves the feed either as RSS or as an equivalent HTML page, whatever the request asks for. */
export function parseFeedLinks(feed: string): string[] {
  const isRss = feed.includes("<rss") && feed.includes("</rss>");
  const isHtml = feed.includes("<title>RSS CAP SMN</title>") && feed.includes("</html>");
  if (!isRss && !isHtml) throw new Error("Unexpected SMN feed response");

  const items = feed.split(isRss ? "<item>" : /<div class="item">/).slice(1);
  const link = isRss ? /<link>([^<]+)<\/link>/ : /<a href="([^"]+)"/;
  return items
    .map((item) => {
      const url = item.match(link)?.[1].trim();
      if (!url) throw new Error("SMN feed item without a link");
      return url.replace(/^http:/, "https:");
    })
    .filter((url) => /^https:\/\/[a-z0-9]+\.smn\.gob\.ar\//.test(url));
}

function decode(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
}

function tagValues(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<(?:cap:)?${tag}>([\\s\\S]*?)</(?:cap:)?${tag}>`, "g"))]
    .map((m) => decode(m[1]))
    .map((v) => (/^-+$/.test(v) ? "" : v));
}

function covers(polygon: string): boolean {
  const points = polygon.split(" ").map((p) => p.split(",").map(Number));
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [latI, lngI] = points[i];
    const [latJ, lngJ] = points[j];
    if (lngI > RECONQUISTA.lng !== lngJ > RECONQUISTA.lng
      && RECONQUISTA.lat < ((latJ - latI) * (RECONQUISTA.lng - lngI)) / (lngJ - lngI) + latI) inside = !inside;
  }
  return inside;
}

function eventName(event: string): string {
  if (/TEMPERATURAS? EXTREMAS?.*CALOR/i.test(event)) return "Calor extremo";
  if (/TEMPERATURAS? EXTREMAS?.*FR[IÍ]O/i.test(event)) return "Frío extremo";
  return event.charAt(0).toUpperCase() + event.slice(1).toLowerCase();
}

/** Returns null when the alert is not in force for Reconquista. */
export function parseAlert(xml: string, url: string): ParsedAlert | null {
  if (!/<(?:cap:)?alert[\s>]/.test(xml)) throw new Error(`Not an alert file: ${url}`);
  const first = (tag: string) => tagValues(xml, tag)[0] ?? "";
  const nivel = LEVELS[first("severity")];
  if (!nivel || first("status") !== "Actual" || first("msgType") === "Cancel") return null;
  if (!tagValues(xml, "polygon").some(covers)) return null;

  // Heat and short-term files publish UTC times labelled "-03:00"
  const mislabelled = !url.includes("/xml_generados/");
  const toDate = (value: string) => new Date(mislabelled ? value.replace(/-03:00$/, "Z") : value);
  const expires = first("expires");

  return {
    evento: eventName(first("event")),
    nivel,
    desde: toDate(first("onset") || first("sent")).toISOString(),
    hasta: toDate(expires).toISOString(),
    // Trust the later reading, so a fix at the source can never hide a live alert
    venceMs: new Date(expires).getTime(),
    descripcion: first("description") || null,
    recomendaciones: first("instruction").split(/(?:^|\s)\d+-\s+/).map((s) => s.trim()).filter(Boolean),
  };
}

function isSame(a: ParsedAlert, b: ParsedAlert): boolean {
  return a.evento === b.evento && a.nivel === b.nivel && a.descripcion === b.descripcion;
}

export function activeAlerts(alerts: ParsedAlert[], now: Date): WeatherAlert[] {
  const merged: ParsedAlert[] = [];
  for (const alert of alerts.filter((a) => a.venceMs > now.getTime()).sort((a, b) => a.desde.localeCompare(b.desde))) {
    // Duplicates overlap and consecutive periods end one second before the next one
    const previous = merged.find((m) => isSame(m, alert) && Date.parse(alert.desde) <= Date.parse(m.hasta) + 60_000);
    if (!previous) merged.push({ ...alert });
    else if (alert.hasta > previous.hasta) Object.assign(previous, { hasta: alert.hasta, venceMs: alert.venceMs });
  }
  return merged
    .sort((a, b) => LEVEL_ORDER.indexOf(a.nivel) - LEVEL_ORDER.indexOf(b.nivel) || a.desde.localeCompare(b.desde))
    .map(({ venceMs: _, ...alert }) => ({ ...alert, hasta: Date.parse(alert.hasta) > now.getTime() ? alert.hasta : null }));
}
