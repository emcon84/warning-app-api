import { describe, expect, test } from "bun:test";
import { buildDuty, parseDutyEvents, toLocalIso } from "./duty";
import type { FarmaciaRow } from "./pharmacies.repository";

function event(title: string, start: string, end: string, address: string, extra: Record<string, unknown> = {}) {
  return {
    title, start, end, allDay: false,
    className: ["eo-event-cat-reconquista"], category: ["reconquista"],
    description: `diciembre 22, 2026  08:00 - 23, 2026  07:59</br></br>${address}`,
    ...extra,
  };
}

function row(nombre: string, direccion: string): FarmaciaRow {
  return {
    id: `db-${nombre}`, nombre, direccion, telefono: "(3482) 000000", googleMapsUrl: `https://maps/${nombre}`,
    lat: -29.1, lng: -59.6, activo: true, createdAt: new Date(0),
  };
}

const D22 = ["2026-12-22T08:00:00", "2026-12-23T07:59:00"] as const;
const D25 = ["2026-12-25T08:00:00", "2026-12-26T07:59:00"] as const;

describe("pharmacy duty", () => {
  test("lists pharmacies that are missing from the database, using the source data", () => {
    const events = parseDutyEvents([
      event("GARCIA", ...D22, "Roca 2036 Reconquista, Santa Fe (3482) 200988"),
      event("ALAL", ...D22, "Iturraspe 676 Reconquista, Santa Fe (3482) 421242"),
    ]);
    const { farmacias, raw } = buildDuty(events, [row("ALAL", "Iturraspe 676")], "2026-12-22T19:00:00");
    expect(raw).toEqual(["GARCIA", "ALAL"]);
    expect(farmacias.map((f) => f.nombre)).toEqual(["ALAL", "GARCIA"]);
    expect(farmacias[1]).toMatchObject({ direccion: "Roca 2036", telefono: "(3482) 200988", lat: null, lng: null });
    expect(farmacias[1].googleMapsUrl).toContain(encodeURIComponent("Roca 2036"));
    expect(farmacias[0]).toMatchObject({ id: "db-ALAL", lat: -29.1, googleMapsUrl: "https://maps/ALAL" });
  });

  test("does not confuse pharmacies whose names contain each other", () => {
    const events = parseDutyEvents([
      event("LUCIANA GASSMANN", ...D25, "Olessio 3150 Reconquista, Santa Fe (0342) 6395119 &nbsp;"),
      event("ROBINSON MOSCHEN", ...D25, "Calle 47 N° 2205 Reconquista, Santa Fe (3482) 429817"),
    ]);
    const { farmacias } = buildDuty(events, [row("GASSMANN", "Calle 47 976"), row("MOSCHÉN", "Moreno 776")], "2026-12-25T10:00:00");
    expect(farmacias.map((f) => [f.nombre, f.direccion, f.telefono])).toEqual([
      ["LUCIANA GASSMANN", "Olessio 3150", "(0342) 6395119"],
      ["ROBINSON MOSCHEN", "Calle 47 N° 2205", "(3482) 429817"],
    ]);
  });

  test("matches names ignoring accents", () => {
    const events = parseDutyEvents([event("MOSCHEN", ...D22, "Moreno 776 Reconquista, Santa Fe (3482) 437181")]);
    expect(buildDuty(events, [row("MOSCHÉN", "Moreno 776")], "2026-12-22T09:00:00").farmacias[0].id).toBe("db-MOSCHÉN");
  });

  test("keeps the previous day's shift until 8:00", () => {
    const events = parseDutyEvents([
      event("ALAL", ...D22, "Iturraspe 676 Reconquista, Santa Fe (3482) 421242"),
      event("BACCA", "2026-12-23T08:00:00", "2026-12-24T07:59:00", "Av. Pietropaolo 2074 Reconquista, Santa Fe (3482) 710708"),
    ]);
    const night = buildDuty(events, [], "2026-12-23T07:59:30");
    expect(night.raw).toEqual(["ALAL"]);
    expect(night.fecha).toBe("22/12/2026");
    expect(night.hasta).toBe("2026-12-23T08:00:00");
    expect(night.proximos.map((p) => [p.fecha, p.farmacias.map((f) => f.nombre)])).toEqual([["23/12/2026", ["BACCA"]]]);
    expect(buildDuty(events, [], "2026-12-23T08:00:00").raw).toEqual(["BACCA"]);
  });

  test("treats all-day events as an 8:00 to 8:00 shift", () => {
    const events = parseDutyEvents([
      event("CIAN", "2026-12-23T00:00:00", "2026-12-24T00:00:00", "San Martín y Newbery Reconquista, Santa Fe (3482) 420016", { allDay: true }),
    ]);
    expect(buildDuty(events, [], "2026-12-23T02:00:00").raw).toEqual([]);
    expect(buildDuty(events, [], "2026-12-24T02:00:00").raw).toEqual(["CIAN"]);
  });

  test("ignores other cities and events without a usable address", () => {
    const events = parseDutyEvents([
      event("FIRPO", ...D22, "Av. San Martín N° 1148 Avellaneda, Santa Fe (3482) 481217", { className: [], category: ["avellaneda"] }),
      event("PEIRONE", ...D22, "Roca 2740 (Interbarrial) Barrio Gral. Obligado Reconquista, Santa Fe Celular 0379-5053713"),
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ direccion: "Roca 2740 (Interbarrial) Barrio Gral. Obligado", telefono: "0379-5053713" });
  });

  test("rejects an unexpected source response", () => {
    expect(() => parseDutyEvents({ error: "x" })).toThrow();
  });

  test("uses Argentina time regardless of the server timezone", () => {
    expect(toLocalIso(new Date("2026-12-23T02:30:00Z"))).toBe("2026-12-22T23:30:00");
  });
});
