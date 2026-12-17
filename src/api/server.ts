import express from "express";
import { loadConfig } from "../config/env.js";
import { createPool } from "../db/pool.js";
import { LiveHub } from "./live.js";
import { createRouter } from "./routes.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const db = createPool(config);
  const live = new LiveHub();
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", config.CORS_ORIGIN);
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(createRouter(db, live));

  app.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      console.error("api_error", error);
      res.status(500).json({ error: "internal_error" });
    },
  );

  const server = app.listen(config.PORT, () => {
    console.log(
      JSON.stringify({
        msg: "api_listening",
        env: config.APP_ENV,
        port: config.PORT,
      }),
    );
  });

  const shutdown = async (): Promise<void> => {
    server.close();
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
