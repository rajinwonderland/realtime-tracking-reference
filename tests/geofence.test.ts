import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectGeofenceTransitions,
  isPointInGeofence,
} from "../src/domain/geofence.js";
import type { Geofence, TelemetryPoint } from "../src/domain/types.js";

const yard: Geofence = {
  id: "gf-yard",
  name: "yard",
  active: true,
  polygon: [
    [
      [-122.42, 37.77],
      [-122.41, 37.77],
      [-122.41, 37.78],
      [-122.42, 37.78],
      [-122.42, 37.77],
    ],
  ],
};

function point(
  deviceId: string,
  lon: number,
  lat: number,
  iso: string,
): TelemetryPoint {
  return {
    deviceId,
    lon,
    lat,
    speedMps: 5,
    headingDeg: 0,
    accuracyM: 5,
    recordedAt: new Date(iso),
    receivedAt: new Date(iso),
  };
}

describe("isPointInGeofence", () => {
  it("detects interior and exterior points", () => {
    assert.equal(isPointInGeofence(-122.415, 37.775, yard), true);
    assert.equal(isPointInGeofence(-122.5, 37.775, yard), false);
  });
});

describe("detectGeofenceTransitions", () => {
  it("emits enter then exit in time order", () => {
    const points = [
      point("veh-1", -122.5, 37.775, "2026-03-17T12:00:00.000Z"),
      point("veh-1", -122.415, 37.775, "2026-03-17T12:01:00.000Z"),
      point("veh-1", -122.5, 37.775, "2026-03-17T12:02:00.000Z"),
    ];

    const { transitions, presence } = detectGeofenceTransitions(points, [yard]);
    assert.equal(transitions.length, 2);
    assert.equal(transitions[0]?.eventType, "enter");
    assert.equal(transitions[1]?.eventType, "exit");
    assert.equal(presence.get("veh-1")?.has("gf-yard"), false);
  });

  it("is idempotent when remaining inside", () => {
    const prior = new Map([["veh-1", new Set(["gf-yard"])]]);
    const points = [
      point("veh-1", -122.415, 37.775, "2026-03-17T12:03:00.000Z"),
    ];
    const { transitions } = detectGeofenceTransitions(points, [yard], prior);
    assert.equal(transitions.length, 0);
  });
});
