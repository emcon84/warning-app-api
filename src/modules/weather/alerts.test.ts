import { describe, expect, test } from "bun:test";
import { activeAlerts, parseAlert, parseFeedLinks, type ParsedAlert } from "./alerts";

const AROUND = "-28,-61 -28,-58 -30,-58 -30,-61 -28,-61";
const ELSEWHERE = "-37.06,-56.78 -36.91,-57.17 -36.62,-56.99 -37.06,-56.78";
const GENERATED = "https://ssl.smn.gob.ar/feeds/CAP/xml_generados/a.xml";
const HEAT = "https://www3.smn.gob.ar/feeds/CAP/oladecalor/87270_cap_es.xml";
const SHORT_TERM = "https://ssl.smn.gob.ar/feeds/CAP/avisocortoplazo/2026_12_22_2213_cap_es.xml";

function cap(o: { event?: string; severity?: string; onset?: string; expires?: string; polygons?: string[]; status?: string; msgType?: string; description?: string; instruction?: string; prefix?: string; sent?: string } = {}) {
  const p = o.prefix ?? "";
  const t = (name: string, value: string) => `<${p}${name}>${value}</${p}${name}>`;
  return `<?xml version="1.0"?><${p}alert>${t("sent", o.sent ?? "2026-12-22T13:54:42-03:00")}${t("status", o.status ?? "Actual")}${t("msgType", o.msgType ?? "Update")}<${p}info>${t("event", o.event ?? "Tormentas")}${t("severity", o.severity ?? "Severe")}${o.onset === "" ? "" : t("onset", o.onset ?? "2026-12-22T15:00:00-03:00")}${t("expires", o.expires ?? "2026-12-22T20:59:59-03:00")}${t("description", o.description ?? "El &#xE1;rea ser&#xE1; afectada.")}${t("instruction", o.instruction ?? "1- Segu&#xED; las instrucciones. 2- Sal&#xED; solo si es necesario.")}<${p}area>${(o.polygons ?? [AROUND]).map((x) => t("polygon", x)).join("")}</${p}area></${p}info></${p}alert>`;
}

const at = (iso: string) => new Date(iso);
const only = (...alerts: (ParsedAlert | null)[]) => alerts.filter((a) => a !== null);

describe("SMN alerts", () => {
  test("reads an alert that covers Reconquista", () => {
    expect(parseAlert(cap(), GENERATED)).toMatchObject({
      evento: "Tormentas", nivel: "naranja", desde: "2026-12-22T18:00:00.000Z", hasta: "2026-12-22T23:59:59.000Z",
      descripcion: "El área será afectada.", recomendaciones: ["Seguí las instrucciones.", "Salí solo si es necesario."],
    });
  });

  test("ignores alerts for other places, tests and cancellations", () => {
    expect(parseAlert(cap({ polygons: [ELSEWHERE] }), GENERATED)).toBeNull();
    expect(parseAlert(cap({ status: "Test" }), GENERATED)).toBeNull();
    expect(parseAlert(cap({ msgType: "Cancel" }), GENERATED)).toBeNull();
  });

  test("checks every polygon of the alert", () => {
    expect(parseAlert(cap({ polygons: [ELSEWHERE, AROUND] }), GENERATED)).not.toBeNull();
  });

  test("maps severities to the SMN colors", () => {
    expect(["Moderate", "Severe", "Extreme"].map((severity) => parseAlert(cap({ severity }), GENERATED)?.nivel)).toEqual(["amarilla", "naranja", "roja"]);
    expect(parseAlert(cap({ severity: "Minor" }), GENERATED)).toBeNull();
  });

  test("reads heat alerts, whose clock is UTC labelled as local time", () => {
    const heat = parseAlert(cap({
      prefix: "cap:", event: "TEMPERATURAS EXTREMAS CALOR - ALERTA AMARILLA", severity: "Moderate", onset: "",
      sent: "2026-12-22T21:13:00-03:00", expires: "2026-12-23T21:13:00-03:00", description: " --- ", instruction: " --- ",
    }), HEAT);
    expect(heat).toMatchObject({
      evento: "Calor extremo", nivel: "amarilla", desde: "2026-12-22T21:13:00.000Z", hasta: "2026-12-23T21:13:00.000Z",
      descripcion: null, recomendaciones: [],
    });
  });

  test("never hides a listed short-term warning because of its ambiguous clock", () => {
    const warning = parseAlert(cap({
      prefix: "cap:", event: "TORMENTAS FUERTES", onset: "", sent: "2026-12-22T22:13:00-03:00", expires: "2026-12-23T00:13:00-03:00",
    }), SHORT_TERM);
    expect(activeAlerts(only(warning), at("2026-12-23T01:00:00Z"))).toHaveLength(1);
    expect(activeAlerts(only(warning), at("2026-12-23T01:00:00Z"))[0].hasta).toBeNull();
    expect(activeAlerts(only(warning), at("2026-12-23T03:14:00Z"))).toHaveLength(0);
  });

  test("drops expired and duplicated alerts and puts the worst first", () => {
    const list = activeAlerts(only(
      parseAlert(cap({ event: "Viento", severity: "Moderate" }), GENERATED),
      parseAlert(cap(), GENERATED), parseAlert(cap(), GENERATED),
      parseAlert(cap({ event: "Lluvias", expires: "2026-12-22T14:59:59-03:00" }), GENERATED),
    ), at("2026-12-22T22:00:00Z"));
    expect(list.map((a) => a.evento)).toEqual(["Tormentas", "Viento"]);
  });

  test("joins consecutive periods of the same alert", () => {
    const list = activeAlerts(only(
      parseAlert(cap({ onset: "2026-12-22T21:00:00-03:00", expires: "2026-12-23T02:59:59-03:00" }), GENERATED),
      parseAlert(cap(), GENERATED),
      parseAlert(cap({ onset: "2026-12-23T15:00:00-03:00", expires: "2026-12-23T20:59:59-03:00" }), GENERATED),
    ), at("2026-12-22T22:00:00Z"));
    expect(list.map((a) => [a.desde, a.hasta])).toEqual([
      ["2026-12-22T18:00:00.000Z", "2026-12-23T05:59:59.000Z"],
      ["2026-12-23T18:00:00.000Z", "2026-12-23T23:59:59.000Z"],
    ]);
  });

  test("extracts the alert links and rejects anything that is not the feed", () => {
    expect(parseFeedLinks(`<rss><channel><link>https://ssl.smn.gob.ar/CAP/AR.php</link><item><link>http://www3.smn.gob.ar/feeds/CAP/oladecalor/87270_cap_es.xml</link></item><item><link>https://evil.example/a.xml</link></item></channel></rss>`)).toEqual([HEAT]);
    expect(parseFeedLinks("<rss><channel></channel></rss>")).toEqual([]);
    expect(() => parseFeedLinks("<html>503</html>")).toThrow();
  });

  test("reads the HTML version of the feed that some CDN nodes serve", () => {
    const page = (items: string) => `<!DOCTYPE html><html><head><title>RSS CAP SMN</title></head><body>${items}</body></html>`;
    const item = `<div class="item"><div class="link"><a href="${HEAT.replace("https", "http")}" target="_blank">Ver XML CAP</a></div></div>`;
    expect(parseFeedLinks(page(item))).toEqual([HEAT]);
    expect(parseFeedLinks(page(""))).toEqual([]);
    expect(() => parseFeedLinks(page(item + `<div class="item">no link</div>`))).toThrow();
  });

  test("rejects truncated feeds and files that are not alerts", () => {
    expect(() => parseFeedLinks(`<rss><channel><item><link>${HEAT}</link></item>`)).toThrow();
    expect(() => parseAlert("<html><body>Just a moment</body></html>", GENERATED)).toThrow();
  });
});
