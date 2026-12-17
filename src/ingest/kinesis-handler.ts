import type { Pool } from "pg";
import { processIngestBatch, type IngestRecord } from "./process-batch.js";

type KinesisRecord = {
  kinesis?: {
    data?: string;
    approximateArrivalTimestamp?: number;
  };
  data?: string;
};

type KinesisEvent = {
  Records?: KinesisRecord[];
};

function decodeBase64Json(data: string): unknown {
  const json = Buffer.from(data, "base64").toString("utf8");
  return JSON.parse(json) as unknown;
}

export function kinesisEventToRecords(event: KinesisEvent): IngestRecord[] {
  const records = event.Records ?? [];
  return records.flatMap((record) => {
    const encoded = record.kinesis?.data ?? record.data;
    if (!encoded) return [];
    try {
      const payload = decodeBase64Json(encoded);
      const arrived = record.kinesis?.approximateArrivalTimestamp;
      return [
        {
          payload,
          receivedAt: arrived ? new Date(arrived * 1000) : new Date(),
        },
      ];
    } catch {
      return [{ payload: null, receivedAt: new Date() }];
    }
  });
}

export async function handleKinesisEvent(
  db: Pool,
  event: KinesisEvent,
): Promise<{ accepted: number; rejected: number; transitions: number }> {
  const records = kinesisEventToRecords(event);
  const result = await processIngestBatch(db, records);
  if (result.errors.length > 0) {
    console.warn("ingest_rejects", {
      rejected: result.rejected,
      sample: result.errors.slice(0, 5),
    });
  }
  return {
    accepted: result.accepted,
    rejected: result.rejected,
    transitions: result.transitions,
  };
}

export function createLambdaHandler(db: Pool) {
  return async (event: KinesisEvent) => handleKinesisEvent(db, event);
}
