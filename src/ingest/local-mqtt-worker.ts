import mqtt from "mqtt";
import { loadConfig } from "../config/env.js";
import { createPool } from "../db/pool.js";
import { processIngestBatch } from "./process-batch.js";

const FLUSH_INTERVAL_MS = 250;
const MAX_BATCH = 200;

async function main(): Promise<void> {
  const config = loadConfig();
  const db = createPool(config);
  const client = mqtt.connect(config.MQTT_URL);

  const pending: Array<{ payload: unknown; topic: string; receivedAt: Date }> =
    [];
  let flushing = false;

  const flush = async (): Promise<void> => {
    if (flushing || pending.length === 0) return;
    flushing = true;
    const batch = pending.splice(0, MAX_BATCH);
    try {
      const result = await processIngestBatch(db, batch);
      console.log(
        JSON.stringify({
          msg: "batch_flushed",
          accepted: result.accepted,
          rejected: result.rejected,
          transitions: result.transitions,
        }),
      );
    } catch (error) {
      console.error("flush_failed", error);
      pending.unshift(...batch);
    } finally {
      flushing = false;
    }
  };

  const timer = setInterval(() => {
    void flush();
  }, FLUSH_INTERVAL_MS);

  client.on("connect", () => {
    console.log(`mqtt_connected url=${config.MQTT_URL}`);
    client.subscribe(config.MQTT_TOPIC, (error) => {
      if (error) {
        console.error("subscribe_failed", error);
        process.exit(1);
      }
      console.log(`subscribed topic=${config.MQTT_TOPIC}`);
    });
  });

  client.on("message", (topic, payload) => {
    try {
      const parsed = JSON.parse(payload.toString("utf8")) as unknown;
      pending.push({ payload: parsed, topic, receivedAt: new Date() });
      if (pending.length >= MAX_BATCH) {
        void flush();
      }
    } catch (error) {
      console.warn("invalid_mqtt_json", { topic, error: String(error) });
    }
  });

  client.on("error", (error) => {
    console.error("mqtt_error", error);
  });

  const shutdown = async (): Promise<void> => {
    clearInterval(timer);
    await flush();
    client.end(true);
    await db.end();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
