import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { kinesisEventToRecords } from "../src/ingest/kinesis-handler.js";
import { decodeRecords } from "../src/ingest/process-batch.js";

describe("kinesisEventToRecords", () => {
  it("decodes base64 payloads from Kinesis events", () => {
    const payload = {
      device_id: "veh-0001",
      lat: 37.77,
      lon: -122.42,
      recorded_at: "2026-03-17T12:00:00.000Z",
    };
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
      "base64",
    );

    const records = kinesisEventToRecords({
      Records: [
        {
          kinesis: {
            data: encoded,
            approximateArrivalTimestamp: 1_710_676_800,
          },
        },
      ],
    });

    assert.equal(records.length, 1);
    const decoded = decodeRecords(records);
    assert.equal(decoded.points.length, 1);
    assert.equal(decoded.points[0]?.deviceId, "veh-0001");
  });
});
