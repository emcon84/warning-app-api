import * as repo from "./pharmacies.repository";
import { addDays, buildDuty, parseDutyEvents, toLocalIso, type Duty, type DutyEvent } from "./duty";

// ── Turno cache (eventos de la fuente en memoria, 1h TTL) ─────────────────────

const CACHE_TTL = 3_600_000;
const DAYS_AHEAD = 5;
let eventsCache: { timestamp: number; events: DutyEvent[] } | null = null;

// ── Farmacias ─────────────────────────────────────────────────────────────────

export async function listFarmacias() {
  return repo.findActiveFarmacias();
}

async function fetchDutyEvents(today: string): Promise<DutyEvent[]> {
  const url = `https://regionnet.com.ar/wp-admin/admin-ajax.php?action=eventorganiser-fullcal&event_category=reconquista&start=${addDays(today, -1)}&end=${addDays(today, DAYS_AHEAD)}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "warning-app/1.0",
      Referer: "https://regionnet.com.ar/servicios/farmacias/",
      "X-Requested-With": "XMLHttpRequest",
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Duty source answered ${res.status}`);
  return parseDutyEvents(await res.json());
}

export async function getTurno(): Promise<Duty & { error?: string }> {
  const now = toLocalIso(new Date());

  if (!eventsCache || Date.now() - eventsCache.timestamp >= CACHE_TTL) {
    try {
      eventsCache = { timestamp: Date.now(), events: await fetchDutyEvents(now.slice(0, 10)) };
    } catch (e) {
      // Los eventos ya traídos cubren varios días: siguen sirviendo si la fuente falla
      console.error("[farmacias] no se pudo actualizar el turno:", e);
    }
  }

  const duty = buildDuty(eventsCache?.events ?? [], await repo.findActiveFarmacias(), now);
  return duty.farmacias.length > 0 ? duty : { ...duty, error: "No se pudo obtener el turno" };
}

export async function updateFarmacia(id: string, body: Record<string, unknown>) {
  const data: Record<string, unknown> = {};
  if (body.lat      !== undefined) data.lat      = Number(body.lat);
  if (body.lng      !== undefined) data.lng      = Number(body.lng);
  if (body.direccion !== undefined) data.direccion = String(body.direccion).trim();
  if (body.nombre   !== undefined) data.nombre   = String(body.nombre).trim();
  if (body.telefono !== undefined) data.telefono = body.telefono || null;

  if (!Object.keys(data).length) {
    throw { status: 400, message: "Sin campos a actualizar" };
  }

  const farmacia = await repo.updateFarmacia(id, data);
  if (!farmacia) throw { status: 404, message: "Farmacia no encontrada" };
  return farmacia;
}
