import type { FarmaciaRow } from "./pharmacies.repository";

/** A duty shift published by the source, in Argentina local time (no offset). */
export interface DutyEvent {
  nombre: string;
  direccion: string;
  telefono: string | null;
  desde: string;
  hasta: string;
}

/** Pharmacies missing from the database have no coordinates. */
export type DutyPharmacy = Omit<FarmaciaRow, "lat" | "lng"> & { lat: number | null; lng: number | null };

export interface DutyShift {
  fecha: string;
  desde: string | null;
  hasta: string | null;
  farmacias: DutyPharmacy[];
}

export type Duty = DutyShift & { raw: string[]; proximos: DutyShift[] };

const SHIFT_START = "08:00:00";
const ARGENTINA_OFFSET_MS = -3 * 3_600_000;

export function toLocalIso(date: Date): string {
  return new Date(date.getTime() + ARGENTINA_OFFSET_MS).toISOString().slice(0, 19);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function normalize(name: string): string {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toUpperCase();
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

function parseEvent(e: any): DutyEvent {
  // "<dates></br></br>Roca 2036 Reconquista, Santa Fe (3482) 200988"
  const details = String(e.description ?? "").split(/<\/?br\s*\/?>/i).pop() ?? "";
  const [direccion, telefono = ""] = stripHtml(details).split(/\s*Reconquista, Santa Fe\s*/);
  const shift = { nombre: stripHtml(String(e.title)).toUpperCase(), direccion, telefono: telefono.replace(/^Celular\s*/i, "") || null };

  if (e.allDay) {
    const day = String(e.start).slice(0, 10);
    return { ...shift, desde: `${day}T${SHIFT_START}`, hasta: `${addDays(day, 1)}T${SHIFT_START}` };
  }
  // The source ends shifts at 07:59; the next one starts at 08:00
  return { ...shift, desde: String(e.start).slice(0, 19), hasta: String(e.end).slice(0, 19).replace("T07:59:00", `T${SHIFT_START}`) };
}

export function parseDutyEvents(payload: unknown): DutyEvent[] {
  if (!Array.isArray(payload)) throw new Error("Unexpected duty source response");
  return payload.filter((e) => Array.isArray(e?.category) && e.category.includes("reconquista")).map(parseEvent);
}

function toPharmacy(event: DutyEvent, known: Map<string, FarmaciaRow>): DutyPharmacy {
  const { nombre, direccion, telefono } = event;
  // Exact match only: "LUCIANA GASSMANN" and "GASSMANN" are different pharmacies
  const row = known.get(normalize(nombre));
  if (row) return { ...row, direccion: direccion || row.direccion, telefono: telefono ?? row.telefono };

  const destination = encodeURIComponent(`Farmacia ${nombre}, ${direccion}, Reconquista, Santa Fe`);
  return {
    id: `turno-${normalize(nombre).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    nombre, direccion, telefono,
    googleMapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${destination}`,
    lat: null, lng: null, activo: true, createdAt: new Date(0),
  };
}

function toShift(events: DutyEvent[], known: Map<string, FarmaciaRow>, day: string): DutyShift {
  return {
    fecha: day.split("-").reverse().join("/"),
    desde: events.map((e) => e.desde).sort()[0] ?? null,
    hasta: events.map((e) => e.hasta).sort().at(-1) ?? null,
    farmacias: events.map((e) => toPharmacy(e, known)).sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
  };
}

export function buildDuty(events: DutyEvent[], rows: FarmaciaRow[], now: string): Duty {
  const known = new Map(rows.map((r) => [normalize(r.nombre), r]));
  const current = events.filter((e) => e.desde <= now && now < e.hasta);
  const upcoming = events.filter((e) => e.desde > now);
  const days = [...new Set(upcoming.map((e) => e.desde.slice(0, 10)))].sort().slice(0, 3);

  return {
    ...toShift(current, known, (current[0]?.desde ?? now).slice(0, 10)),
    raw: current.map((e) => e.nombre),
    proximos: days.map((day) => toShift(upcoming.filter((e) => e.desde.startsWith(day)), known, day)),
  };
}
