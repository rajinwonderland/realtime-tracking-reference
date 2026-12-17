import type { Geofence, GeofenceTransition, TelemetryPoint } from "./types.js";

export type DeviceGeofencePresence = Map<string, Set<string>>;

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  // Ray casting for GeoJSON rings (lon/lat order).
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]!;
    const yi = ring[i]![1]!;
    const xj = ring[j]![0]!;
    const yj = ring[j]![1]!;
    const intersects =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + Number.EPSILON) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function isPointInGeofence(
  lon: number,
  lat: number,
  geofence: Geofence,
): boolean {
  if (!geofence.active || geofence.polygon.length === 0) return false;
  const [outer, ...holes] = geofence.polygon;
  if (!outer || !pointInRing(lon, lat, outer)) return false;
  for (const hole of holes) {
    if (pointInRing(lon, lat, hole)) return false;
  }
  return true;
}

export function detectGeofenceTransitions(
  points: TelemetryPoint[],
  geofences: Geofence[],
  priorPresence: DeviceGeofencePresence = new Map(),
): { transitions: GeofenceTransition[]; presence: DeviceGeofencePresence } {
  const presence: DeviceGeofencePresence = new Map(
    [...priorPresence.entries()].map(([deviceId, set]) => [deviceId, new Set(set)]),
  );
  const transitions: GeofenceTransition[] = [];
  const active = geofences.filter((g) => g.active);

  // Process in time order so enter/exit pairs stay causal per device.
  const ordered = [...points].sort(
    (a, b) => a.recordedAt.getTime() - b.recordedAt.getTime(),
  );

  for (const point of ordered) {
    const current = presence.get(point.deviceId) ?? new Set<string>();
    const next = new Set<string>();

    for (const fence of active) {
      const inside = isPointInGeofence(point.lon, point.lat, fence);
      if (inside) next.add(fence.id);

      const wasInside = current.has(fence.id);
      if (inside && !wasInside) {
        transitions.push({
          deviceId: point.deviceId,
          geofenceId: fence.id,
          eventType: "enter",
          recordedAt: point.recordedAt,
          lat: point.lat,
          lon: point.lon,
        });
      } else if (!inside && wasInside) {
        transitions.push({
          deviceId: point.deviceId,
          geofenceId: fence.id,
          eventType: "exit",
          recordedAt: point.recordedAt,
          lat: point.lat,
          lon: point.lon,
        });
      }
    }

    presence.set(point.deviceId, next);
  }

  return { transitions, presence };
}
