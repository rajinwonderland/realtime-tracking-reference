import { z } from "zod";
import type { TelemetryPoint } from "./types.js";

const TelemetryPayloadSchema = z.object({
  device_id: z.string().min(1).max(128).optional(),
  deviceId: z.string().min(1).max(128).optional(),
  lat: z.number().gte(-90).lte(90),
  lon: z.number().gte(-180).lte(180),
  speed_mps: z.number().finite().nullable().optional(),
  speedMps: z.number().finite().nullable().optional(),
  heading_deg: z.number().gte(0).lte(360).nullable().optional(),
  headingDeg: z.number().gte(0).lte(360).nullable().optional(),
  accuracy_m: z.number().finite().nonnegative().nullable().optional(),
  accuracyM: z.number().finite().nonnegative().nullable().optional(),
  recorded_at: z.string().datetime({ offset: true }).optional(),
  recordedAt: z.string().datetime({ offset: true }).optional(),
});

export type ParseTelemetryResult =
  | { ok: true; value: TelemetryPoint }
  | { ok: false; error: string };

export function parseTelemetryPayload(
  raw: unknown,
  options: { deviceIdHint?: string; receivedAt?: Date } = {},
): ParseTelemetryResult {
  const parsed = TelemetryPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "invalid payload" };
  }

  const body = parsed.data;
  const deviceId = body.device_id ?? body.deviceId ?? options.deviceIdHint;
  if (!deviceId) {
    return { ok: false, error: "device_id is required" };
  }

  const recordedRaw = body.recorded_at ?? body.recordedAt;
  const recordedAt = recordedRaw ? new Date(recordedRaw) : new Date();
  if (Number.isNaN(recordedAt.getTime())) {
    return { ok: false, error: "recorded_at is invalid" };
  }

  // Drop obviously bad GPS fixes early so they never hit PostGIS writes.
  const accuracy = body.accuracy_m ?? body.accuracyM ?? null;
  if (accuracy !== null && accuracy > 500) {
    return { ok: false, error: "accuracy_m exceeds 500m threshold" };
  }

  return {
    ok: true,
    value: {
      deviceId,
      lat: body.lat,
      lon: body.lon,
      speedMps: body.speed_mps ?? body.speedMps ?? null,
      headingDeg: body.heading_deg ?? body.headingDeg ?? null,
      accuracyM: accuracy,
      recordedAt,
      receivedAt: options.receivedAt ?? new Date(),
    },
  };
}

export function extractDeviceIdFromTopic(topic: string): string | undefined {
  // devices/{deviceId}/telemetry
  const parts = topic.split("/");
  if (parts.length >= 3 && parts[0] === "devices" && parts[2] === "telemetry") {
    return parts[1];
  }
  return undefined;
}
