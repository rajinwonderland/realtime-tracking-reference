import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../src/config/env.js";

describe("loadConfig", () => {
  it("loads DATABASE_URL based config", () => {
    const config = loadConfig({
      APP_ENV: "test",
      DATABASE_URL: "postgres://tracker:tracker@localhost:5432/tracking",
      PORT: "9090",
    });
    assert.equal(config.APP_ENV, "test");
    assert.equal(config.PORT, 9090);
    assert.equal(
      config.DATABASE_URL,
      "postgres://tracker:tracker@localhost:5432/tracking",
    );
  });

  it("builds DATABASE_URL from discrete DB fields", () => {
    const config = loadConfig({
      APP_ENV: "dev",
      DB_HOST: "db.internal",
      DB_PORT: "5432",
      DB_NAME: "tracking",
      DB_USER: "tracker",
      DB_PASSWORD: "s3cret",
    });
    assert.match(config.DATABASE_URL, /db\.internal:5432\/tracking/);
  });

  it("rejects missing database settings", () => {
    assert.throws(() => loadConfig({ APP_ENV: "dev" }), /Invalid configuration/);
  });
});
