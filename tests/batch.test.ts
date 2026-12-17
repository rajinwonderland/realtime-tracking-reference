import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDeviceUpsertValues,
  buildTelemetryInsertValues,
  dedupeTelemetry,
  latestPointPerDevice,
} from "../src/domain/batch.js";
import type { TelemetryPoint } from "../src/domain/types.js";

function point(
  deviceId: string,
  iso: string,
  lat = 1,
  lon = 2,
): TelemetryPoint {
  return {
    deviceId,
    lat,
    lon,
    speedMps: 1,
    headingDeg: 2,
    accuracyM: 3,
    recordedAt: new Date(iso),
    receivedAt: new Date(iso),
  };
}

describe("dedupeTelemetry", () => {
  it("drops duplicate device+timestamp pairs", () => {
    const points = [
      point("a", "2026-03-17T12:00:00.000Z"),
      point("a", "2026-03-17T12:00:00.000Z"),
      point("a", "2026-03-17T12:01:00.000Z"),
    ];
    assert.equal(dedupeTelemetry(points).length, 2);
  });
});

describe("latestPointPerDevice", () => {
  it("keeps the newest recorded_at per device", () => {
    const latest = latestPointPerDevice([
      point("a", "2026-03-17T12:00:00.000Z", 1, 1),
      point("a", "2026-03-17T12:05:00.000Z", 9, 9),
      point("b", "2026-03-17T12:01:00.000Z", 3, 3),
    ]);
    assert.equal(latest.get("a")?.lat, 9);
    assert.equal(latest.size, 2);
  });
});

describe("SQL builders", () => {
  it("builds parameterized telemetry inserts", () => {
    const sql = buildTelemetryInsertValues([
      point("a", "2026-03-17T12:00:00.000Z"),
    ]);
    assert.match(sql.text, /INSERT INTO telemetry_points/);
    assert.match(sql.text, /ON CONFLICT \(device_id, recorded_at\) DO NOTHING/);
    assert.equal(sql.values[0], "a");
    assert.equal(sql.values[1], 2);
    assert.equal(sql.values[2], 1);
  });

  it("builds monotonic device upserts", () => {
    const sql = buildDeviceUpsertValues([
      point("a", "2026-03-17T12:00:00.000Z"),
      point("a", "2026-03-17T12:05:00.000Z", 8, 8),
    ]);
    assert.match(sql.text, /WHERE EXCLUDED.last_seen_at >= devices.last_seen_at/);
    assert.equal(sql.values.length, 7);
    assert.equal(sql.values[2], 8);
  });
});
