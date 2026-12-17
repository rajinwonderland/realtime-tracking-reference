import type { GeofenceTransition, TelemetryPoint } from "./types.js";

/**
 * Keeps the newest point per device so device-state upserts stay monotonic
 * even when Kinesis delivers out-of-order batches.
 */
export function latestPointPerDevice(
  points: TelemetryPoint[],
): Map<string, TelemetryPoint> {
  const latest = new Map<string, TelemetryPoint>();
  for (const point of points) {
    const existing = latest.get(point.deviceId);
    if (!existing || point.recordedAt > existing.recordedAt) {
      latest.set(point.deviceId, point);
    }
  }
  return latest;
}

export function dedupeTelemetry(points: TelemetryPoint[]): TelemetryPoint[] {
  const seen = new Set<string>();
  const out: TelemetryPoint[] = [];
  for (const point of points) {
    const key = `${point.deviceId}|${point.recordedAt.toISOString()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(point);
  }
  return out;
}

export function buildTelemetryInsertValues(points: TelemetryPoint[]): {
  text: string;
  values: unknown[];
} {
  const values: unknown[] = [];
  const rows: string[] = [];

  points.forEach((point, index) => {
    const base = index * 8;
    rows.push(
      `($${base + 1}, ST_SetSRID(ST_MakePoint($${base + 2}, $${base + 3}), 4326)::geography, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8})`,
    );
    values.push(
      point.deviceId,
      point.lon,
      point.lat,
      point.speedMps,
      point.headingDeg,
      point.accuracyM,
      point.recordedAt.toISOString(),
      point.receivedAt.toISOString(),
    );
  });

  return {
    text: `
      INSERT INTO telemetry_points (
        device_id, location, speed_mps, heading_deg, accuracy_m, recorded_at, received_at
      ) VALUES ${rows.join(", ")}
      ON CONFLICT (device_id, recorded_at) DO NOTHING
    `,
    values,
  };
}

export function buildDeviceUpsertValues(points: TelemetryPoint[]): {
  text: string;
  values: unknown[];
} {
  const latest = [...latestPointPerDevice(points).values()];
  const values: unknown[] = [];
  const rows: string[] = [];

  latest.forEach((point, index) => {
    const base = index * 7;
    rows.push(
      `($${base + 1}, ST_SetSRID(ST_MakePoint($${base + 2}, $${base + 3}), 4326)::geography, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`,
    );
    values.push(
      point.deviceId,
      point.lon,
      point.lat,
      point.speedMps,
      point.headingDeg,
      point.accuracyM,
      point.recordedAt.toISOString(),
    );
  });

  return {
    text: `
      INSERT INTO devices (
        device_id, last_location, speed_mps, heading_deg, accuracy_m, last_seen_at
      ) VALUES ${rows.join(", ")}
      ON CONFLICT (device_id) DO UPDATE SET
        last_location = EXCLUDED.last_location,
        speed_mps = EXCLUDED.speed_mps,
        heading_deg = EXCLUDED.heading_deg,
        accuracy_m = EXCLUDED.accuracy_m,
        last_seen_at = EXCLUDED.last_seen_at,
        updated_at = NOW()
      WHERE EXCLUDED.last_seen_at >= devices.last_seen_at
    `,
    values,
  };
}

export function buildGeofenceEventValues(events: GeofenceTransition[]): {
  text: string;
  values: unknown[];
} {
  const values: unknown[] = [];
  const rows: string[] = [];

  events.forEach((event, index) => {
    const base = index * 6;
    rows.push(
      `($${base + 1}, $${base + 2}, $${base + 3}, ST_SetSRID(ST_MakePoint($${base + 4}, $${base + 5}), 4326)::geography, $${base + 6})`,
    );
    values.push(
      event.deviceId,
      event.geofenceId,
      event.eventType,
      event.lon,
      event.lat,
      event.recordedAt.toISOString(),
    );
  });

  return {
    text: `
      INSERT INTO geofence_events (
        device_id, geofence_id, event_type, location, recorded_at
      ) VALUES ${rows.join(", ")}
    `,
    values,
  };
}
