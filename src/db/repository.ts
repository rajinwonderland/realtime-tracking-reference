import type { Pool, PoolClient } from "pg";
import {
  buildDeviceUpsertValues,
  buildGeofenceEventValues,
  buildTelemetryInsertValues,
  dedupeTelemetry,
} from "../domain/batch.js";
import { detectGeofenceTransitions } from "../domain/geofence.js";
import type {
  DeviceState,
  Geofence,
  NearbyDevice,
  TelemetryPoint,
} from "../domain/types.js";

type Queryable = Pool | PoolClient;

function mapDeviceRow(row: Record<string, unknown>): DeviceState {
  return {
    deviceId: String(row.device_id),
    lon: Number(row.lon),
    lat: Number(row.lat),
    speedMps: row.speed_mps === null ? null : Number(row.speed_mps),
    headingDeg: row.heading_deg === null ? null : Number(row.heading_deg),
    accuracyM: row.accuracy_m === null ? null : Number(row.accuracy_m),
    lastSeenAt: new Date(String(row.last_seen_at)),
  };
}

export async function listActiveGeofences(db: Queryable): Promise<Geofence[]> {
  const result = await db.query(`
    SELECT
      id::text AS id,
      name,
      active,
      ST_AsGeoJSON(geom)::json -> 'coordinates' AS polygon
    FROM geofences
    WHERE active = TRUE
  `);

  return result.rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    active: Boolean(row.active),
    polygon: row.polygon as number[][][],
  }));
}

export async function ingestTelemetryBatch(
  db: Pool,
  points: TelemetryPoint[],
): Promise<{ accepted: number; transitions: number }> {
  const cleaned = dedupeTelemetry(points);
  if (cleaned.length === 0) {
    return { accepted: 0, transitions: 0 };
  }

  const client = await db.connect();
  try {
    await client.query("BEGIN");

    const geofences = await listActiveGeofences(client);
    const { transitions } = detectGeofenceTransitions(cleaned, geofences);

    const telemetrySql = buildTelemetryInsertValues(cleaned);
    await client.query(telemetrySql.text, telemetrySql.values);

    const deviceSql = buildDeviceUpsertValues(cleaned);
    await client.query(deviceSql.text, deviceSql.values);

    if (transitions.length > 0) {
      const eventSql = buildGeofenceEventValues(transitions);
      await client.query(eventSql.text, eventSql.values);
    }

    await client.query("COMMIT");
    return { accepted: cleaned.length, transitions: transitions.length };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getDevice(
  db: Queryable,
  deviceId: string,
): Promise<DeviceState | null> {
  const result = await db.query(
    `
      SELECT
        device_id,
        ST_X(last_location::geometry) AS lon,
        ST_Y(last_location::geometry) AS lat,
        speed_mps,
        heading_deg,
        accuracy_m,
        last_seen_at
      FROM devices
      WHERE device_id = $1
    `,
    [deviceId],
  );
  if (result.rowCount === 0) return null;
  return mapDeviceRow(result.rows[0]!);
}

export async function listDevices(
  db: Queryable,
  limit = 100,
): Promise<DeviceState[]> {
  const result = await db.query(
    `
      SELECT
        device_id,
        ST_X(last_location::geometry) AS lon,
        ST_Y(last_location::geometry) AS lat,
        speed_mps,
        heading_deg,
        accuracy_m,
        last_seen_at
      FROM devices
      ORDER BY last_seen_at DESC
      LIMIT $1
    `,
    [limit],
  );
  return result.rows.map(mapDeviceRow);
}

export async function findNearbyDevices(
  db: Queryable,
  lon: number,
  lat: number,
  radiusM: number,
  limit = 100,
): Promise<NearbyDevice[]> {
  const result = await db.query(
    `SELECT * FROM nearby_devices($1, $2, $3, $4)`,
    [lon, lat, radiusM, limit],
  );
  return result.rows.map((row) => ({
    ...mapDeviceRow(row),
    distanceM: Number(row.distance_m),
  }));
}

export async function getDeviceTrack(
  db: Queryable,
  deviceId: string,
  from: Date,
  to: Date,
  simplifyToleranceM = 0,
): Promise<
  Array<{
    recordedAt: Date;
    lon: number;
    lat: number;
    speedMps: number | null;
    headingDeg: number | null;
    accuracyM: number | null;
  }>
> {
  const result = await db.query(
    `SELECT * FROM device_track($1, $2, $3, $4)`,
    [deviceId, from.toISOString(), to.toISOString(), simplifyToleranceM],
  );
  return result.rows.map((row) => ({
    recordedAt: new Date(String(row.recorded_at)),
    lon: Number(row.lon),
    lat: Number(row.lat),
    speedMps: row.speed_mps === null ? null : Number(row.speed_mps),
    headingDeg: row.heading_deg === null ? null : Number(row.heading_deg),
    accuracyM: row.accuracy_m === null ? null : Number(row.accuracy_m),
  }));
}

export type PolygonGeoJson = {
  type: "Polygon";
  coordinates: number[][][];
};

export async function createGeofence(
  db: Queryable,
  name: string,
  polygonGeoJson: PolygonGeoJson,
): Promise<{ id: string; name: string }> {
  const result = await db.query(
    `
      INSERT INTO geofences (name, geom)
      VALUES ($1, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)::geography)
      RETURNING id::text AS id, name
    `,
    [name, JSON.stringify(polygonGeoJson)],
  );
  return { id: String(result.rows[0]!.id), name: String(result.rows[0]!.name) };
}
