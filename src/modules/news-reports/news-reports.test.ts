import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { parseAccidents } from "./accidents";
import { findCorner } from "./streets";

const HOUR = 3_600_000;
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function item(title: string, body: string, pubDate = "Wed, 23 Dec 2026 02:00:00 +0000", link = "http://example.com/a.html") {
  return `<item><title>${title}</title><link>${link}</link><pubDate>${pubDate}</pubDate><description>&lt;p&gt;${body}&lt;/p&gt;</description></item>`;
}
const feed = (...items: string[]) => `<rss><channel>${items.join("")}</channel></rss>`;
const CRASH = "El siniestro vial ocurrió a las 18:30 hs. de este martes 22 de diciembre de 2026, en intersección de calles Brown y Olessio de la ciudad de Reconquista.- Juan Pérez conducía una moto.";

describe("parseAccidents", () => {
  test("reads the corner and the local time, without the names in the body", () => {
    const [accident] = parseAccidents(feed(item("Fuerte choque", CRASH)));
    expect(accident.place).toBe("Brown y Olessio");
    expect(accident.happenedAt).toBe("2026-12-22T21:30:00.000Z");
    expect(accident.position!.lat).toBeCloseTo(-29.1514, 3);
    expect(accident.position!.lng).toBeCloseTo(-59.6508, 3);
    expect(JSON.stringify(accident)).not.toContain("Pérez");
  });

  test("places an address between its two cross streets", () => {
    const [accident] = parseAccidents(feed(item("Un auto atropelló a un ciclista", "El siniestro vial ocurrió a las 10:00 hs. de este jueves 17 de diciembre de 2026, en calle Iriondo al 1444 entre calles Amenábar y Lucas Funes de la ciudad de Reconquista.- Texto.")));
    expect(accident.place).toBe("Iriondo 1444");
    expect(accident.position!.lat).toBeCloseTo(-29.1467, 3);
  });

  test("keeps an accident it cannot place, for a person to place it", () => {
    const [accident] = parseAccidents(feed(item("Fuerte choque", CRASH.replace("Brown y Olessio", "Inventada y Olessio"))));
    expect(accident.position).toBeNull();
    expect(accident.place).toBe("Inventada y Olessio");
  });

  test("leaves out other news and other towns", () => {
    expect(parseAccidents(feed(
      item("Necrológicas", "Falleció en la ciudad de Reconquista."),
      item("Aprehendieron a un joven", "El hecho ocurrió en calle Brown de la ciudad de Reconquista."),
      item("Fuerte choque", CRASH.replace("Reconquista", "Malabrigo")),
      item("Despistó un automóvil en Ruta 11", "El despiste ocurrió a las 17:20 hs. de este domingo 13 de diciembre de 2026, en el kilómetro 843 de Ruta Nacional 11 en jurisdicción de El Sombrerito.- Iba a Reconquista."),
    ))).toEqual([]);
  });

  test("never dates an accident after its article", () => {
    const [accident] = parseAccidents(feed(item("Fuerte choque", CRASH.replace("de 2026", "de 2027"))));
    expect(accident.happenedAt).toBe("2026-12-23T02:00:00.000Z");
  });

  test("ignores links that are not web pages", () => {
    expect(parseAccidents(feed(item("Fuerte choque", CRASH, undefined, "javascript:alert(1)")))).toEqual([]);
  });
});

describe("findCorner", () => {
  test("tells apart streets with the same name in both cities", () => {
    expect(findCorner("9 de Julio", "Patricio Diez", "Reconquista")).not.toBeNull();
    expect(findCorner("9 de Julio", "Patricio Diez", "Avellaneda")).toBeNull();
  });
});

describe("publishing", () => {
  const created: Record<string, unknown>[] = [];
  let published: string[] = [];
  const realFetch = globalThis.fetch;
  let svc: typeof import("./news-reports.service");

  function crashHoursAgo(hours: number, link: string) {
    const local = new Date(Date.now() - hours * HOUR - 3 * HOUR);
    const time = local.toISOString().slice(11, 16);
    const date = `${local.getUTCDate()} de ${MONTHS[local.getUTCMonth()]} de ${local.getUTCFullYear()}`;
    return item("Fuerte choque", CRASH.replace("18:30", time).replace("22 de diciembre de 2026", date), new Date(Date.now() - 60_000).toUTCString(), link);
  }

  beforeAll(async () => {
    const reportsRepo = await import("../reports/reports.repository");
    mock.module("../reports/reports.repository", () => ({ ...reportsRepo, createReport: async (data: Record<string, unknown>) => { created.push(data); return { id: "new", ...data }; } }));
    mock.module("./news-reports.repository", () => ({ findPublishedUrls: async (urls: string[]) => urls.filter((url) => published.includes(url)) }));
    globalThis.fetch = (async () => new Response(feed(
      crashHoursAgo(3, "http://example.com/new.html"),
      crashHoursAgo(5, "http://example.com/published.html"),
      crashHoursAgo(60, "http://example.com/old.html"),
    ))) as unknown as typeof fetch;
    svc = await import("./news-reports.service");
  });
  afterAll(() => { globalThis.fetch = realFetch; mock.restore(); });
  beforeEach(() => { created.length = 0; published = ["http://example.com/published.html"]; });

  test("offers only recent accidents that are not on the map", async () => {
    expect((await svc.listPending()).map((a) => a.sourceUrl)).toEqual(["http://example.com/new.html"]);
  });

  test("takes corner, date and link from the feed, without copying the title", async () => {
    await svc.publish({ sourceUrl: "http://example.com/new.html", lat: -29.15, lng: -59.65, barrio: "Centro", description: "otra cosa" });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ category: "accidente", description: "Accidente en Brown y Olessio", direccion: "Brown y Olessio", barrio: "Centro", sourceUrl: "http://example.com/new.html", isUrgent: false });
  });

  test.each([
    [{ sourceUrl: "http://example.com/published.html", lat: -29.15, lng: -59.65 }, 404],
    [{ sourceUrl: "http://evil.example/x", lat: -29.15, lng: -59.65 }, 404],
    [{ sourceUrl: "http://example.com/new.html" }, 400],
  ])("rejects %j", async (input, status) => {
    await expect(svc.publish(input)).rejects.toMatchObject({ status });
    expect(created).toHaveLength(0);
  });

  test("only admins can see or publish them", async () => {
    const { adminRouter } = await import("../admin/admin.router");
    for (const method of ["GET", "POST"]) {
      const res = await adminRouter.handle(new Request("http://localhost/api/admin/news-reports", { method }));
      expect(res.status).toBe(401);
    }
  });
});
