import { loadConfig } from "../config/env.js";
import { hydrateDbPasswordFromSecrets } from "../config/secrets.js";
import { createPool } from "../db/pool.js";
import { handleKinesisEvent } from "./kinesis-handler.js";

type LambdaHandler = (event: unknown) => Promise<{
  accepted: number;
  rejected: number;
  transitions: number;
}>;

let handlerPromise: Promise<LambdaHandler> | undefined;

async function getHandler(): Promise<LambdaHandler> {
  if (!handlerPromise) {
    handlerPromise = (async () => {
      await hydrateDbPasswordFromSecrets();
      const config = loadConfig();
      const db = createPool(config);
      return async (event: unknown) =>
        handleKinesisEvent(db, event as Parameters<typeof handleKinesisEvent>[1]);
    })();
  }
  return handlerPromise;
}

export const handler: LambdaHandler = async (event) => {
  const resolved = await getHandler();
  return resolved(event);
};
