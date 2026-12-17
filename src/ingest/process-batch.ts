import type { Pool } from "pg";
import { ingestTelemetryBatch } from "../db/repository.js";
import {
  extractDeviceIdFromTopic,
  parseTelemetryPayload,
} from "../domain/validation.js";
import type { TelemetryPoint } from "../domain/types.js";

export type IngestRecord = {
  payload: unknown;
  topic?: string;
  receivedAt?: Date;
};

export type ProcessBatchResult = {
  accepted: number;
  rejected: number;
  transitions: number;
  errors: string[];
};

export function decodeRecords(records: IngestRecord[]): {
  points: TelemetryPoint[];
  rejected: number;
  errors: string[];
} {
  const points: TelemetryPoint[] = [];
  const errors: string[] = [];
  let rejected = 0;

  for (const record of records) {
    const deviceIdHint = record.topic
      ? extractDeviceIdFromTopic(record.topic)
      : undefined;
    const parsed = parseTelemetryPayload(record.payload, {
      deviceIdHint,
      receivedAt: record.receivedAt,
    });
    if (!parsed.ok) {
      rejected += 1;
      errors.push(parsed.error);
      continue;
    }
    points.push(parsed.value);
  }

  return { points, rejected, errors };
}

export async function processIngestBatch(
  db: Pool,
  records: IngestRecord[],
): Promise<ProcessBatchResult> {
  const decoded = decodeRecords(records);
  if (decoded.points.length === 0) {
    return {
      accepted: 0,
      rejected: decoded.rejected,
      transitions: 0,
      errors: decoded.errors,
    };
  }

  const written = await ingestTelemetryBatch(db, decoded.points);
  return {
    accepted: written.accepted,
    rejected: decoded.rejected,
    transitions: written.transitions,
    errors: decoded.errors,
  };
}
