import http from "k6/http";
import { check, sleep } from "k6";
import { Trend } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";
const FLEET_SIZE = Number(__ENV.FLEET_SIZE || 100);
const trackLatency = new Trend("track_latency_ms", true);

export const options = {
  vus: Number(__ENV.VUS || 15),
  duration: __ENV.DURATION || "2m",
  thresholds: {
    track_latency_ms: ["p(95)<400", "p(99)<900"],
    http_req_failed: ["rate<0.02"],
  },
};

export default function trackQuery() {
  const id = `veh-${String((__VU % FLEET_SIZE) + 1).padStart(4, "0")}`;
  const to = new Date();
  const from = new Date(to.getTime() - 15 * 60 * 1000);
  const url =
    `${BASE_URL}/devices/${id}/track` +
    `?from=${encodeURIComponent(from.toISOString())}` +
    `&to=${encodeURIComponent(to.toISOString())}` +
    `&simplifyM=15`;

  const started = Date.now();
  const res = http.get(url, { tags: { endpoint: "track" } });
  trackLatency.add(Date.now() - started);

  check(res, {
    "track status 200": (r) => r.status === 200,
  });
  sleep(0.3);
}
