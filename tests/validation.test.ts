import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractDeviceIdFromTopic,
  parseTelemetryPayload,
} from "../src/domain/validation.js";

describe("parseTelemetryPayload", () => {
  it("accepts snake_case telemetry", () => {
    const result = parseTelemetryPayload({
      device_id: "veh-0001",
      lat: 37.77,
      lon: -122.42,
      speed_mps: 10,
      heading_deg: 90,
      accuracy_m: 5,
      recorded_at: "2026-03-17T12:00:00.000Z",
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.deviceId, "veh-0001");
      assert.equal(result.value.lat, 37.77);
      assert.equal(result.value.lon, -122.42);
    }
  });

  it("uses topic device id when body omits it", () => {
    const result = parseTelemetryPayload(
      { lat: 1, lon: 2 },
      { deviceIdHint: "veh-0002" },
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.deviceId, "veh-0002");
    }
  });

  it("rejects poor accuracy fixes", () => {
    const result = parseTelemetryPayload({
      device_id: "veh-0003",
      lat: 10,
      lon: 10,
      accuracy_m: 900,
    });
    assert.equal(result.ok, false);
  });

  it("rejects out of range coordinates", () => {
    const result = parseTelemetryPayload({
      device_id: "veh-0004",
      lat: 100,
      lon: 10,
    });
    assert.equal(result.ok, false);
  });
});

describe("extractDeviceIdFromTopic", () => {
  it("parses devices/{id}/telemetry", () => {
    assert.equal(
      extractDeviceIdFromTopic("devices/truck-9/telemetry"),
      "truck-9",
    );
  });

  it("returns undefined for unrelated topics", () => {
    assert.equal(extractDeviceIdFromTopic("fleet/status"), undefined);
  });
});
