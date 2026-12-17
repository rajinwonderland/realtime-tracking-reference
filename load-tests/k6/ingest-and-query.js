import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";
const FLEET_SIZE = Number(__ENV.FLEET_SIZE || 100);

const ingestLatency = new Trend("ingest_latency_ms", true);
const nearbyLatency = new Trend("nearby_latency_ms", true);
const ingestRejects = new Counter("ingest_rejects");

export const options = {
  scenarios: {
    writers: {
      executor: "constant-arrival-rate",
      rate: Number(__ENV.INGEST_RATE || 200),
      timeUnit: "1s",
      duration: __ENV.DURATION || "2m",
      preAllocatedVUs: 20,
      maxVUs: 100,
      exec: "ingestTelemetry",
    },
    readers: {
      executor: "constant-vus",
      vus: Number(__ENV.READER_VUS || 10),
      duration: __ENV.DURATION || "2m",
      exec: "queryNearby",
      startTime: "10s",
    },
  },
  thresholds: {
    ingest_latency_ms: ["p(95)<250", "p(99)<500"],
    nearby_latency_ms: ["p(95)<300", "p(99)<750"],
    http_req_failed: ["rate<0.01"],
    ingest_rejects: ["count<50"],
  },
};

function deviceId(index) {
  return `veh-${String((index % FLEET_SIZE) + 1).padStart(4, "0")}`;
}

function pointAroundSf(index) {
  const seed = (index % FLEET_SIZE) / FLEET_SIZE;
  return {
    lat: 37.7749 + (seed - 0.5) * 0.05,
    lon: -122.4194 + (seed - 0.5) * 0.05,
  };
}

export function ingestTelemetry() {
  const index = Math.floor(Math.random() * FLEET_SIZE);
  const loc = pointAroundSf(index);
  const payload = {
    device_id: deviceId(index),
    lat: loc.lat + (Math.random() - 0.5) * 0.001,
    lon: loc.lon + (Math.random() - 0.5) * 0.001,
    speed_mps: 5 + Math.random() * 15,
    heading_deg: Math.random() * 360,
    accuracy_m: 8,
    recorded_at: new Date().toISOString(),
  };

  const started = Date.now();
  const res = http.post(`${BASE_URL}/ingest`, JSON.stringify(payload), {
    headers: { "Content-Type": "application/json" },
    tags: { endpoint: "ingest" },
  });
  ingestLatency.add(Date.now() - started);

  const ok = check(res, {
    "ingest status 202": (r) => r.status === 202,
  });
  if (!ok) {
    ingestRejects.add(1);
  }
}

export function queryNearby() {
  const loc = pointAroundSf(Math.floor(Math.random() * FLEET_SIZE));
  const url = `${BASE_URL}/nearby?lon=${loc.lon}&lat=${loc.lat}&radiusM=2000&limit=50`;
  const started = Date.now();
  const res = http.get(url, { tags: { endpoint: "nearby" } });
  nearbyLatency.add(Date.now() - started);

  check(res, {
    "nearby status 200": (r) => r.status === 200,
  });
  sleep(0.2);
}
