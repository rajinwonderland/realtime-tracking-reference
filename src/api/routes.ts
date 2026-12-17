import { Router } from "express";
import type { Pool } from "pg";
import {
  createGeofence,
  findNearbyDevices,
  getDevice,
  getDeviceTrack,
  listDevices,
  type PolygonGeoJson,
} from "../db/repository.js";
import { processIngestBatch } from "../ingest/process-batch.js";
import type { LiveHub } from "./live.js";

export function createRouter(db: Pool, live: LiveHub): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({ ok: true, liveSubscribers: live.subscriberCount });
  });

  router.get("/devices", async (req, res, next) => {
    try {
      const limit = Number(req.query.limit ?? 100);
      const devices = await listDevices(db, Math.min(Math.max(limit, 1), 500));
      res.json({ devices });
    } catch (error) {
      next(error);
    }
  });

  router.get("/devices/:deviceId", async (req, res, next) => {
    try {
      const device = await getDevice(db, req.params.deviceId);
      if (!device) {
        res.status(404).json({ error: "device not found" });
        return;
      }
      res.json({ device });
    } catch (error) {
      next(error);
    }
  });

  router.get("/devices/:deviceId/track", async (req, res, next) => {
    try {
      const from = new Date(String(req.query.from ?? Date.now() - 3_600_000));
      const to = new Date(String(req.query.to ?? Date.now()));
      const simplify = Number(req.query.simplifyM ?? 0);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
        res.status(400).json({ error: "from/to must be ISO timestamps" });
        return;
      }
      const points = await getDeviceTrack(
        db,
        req.params.deviceId,
        from,
        to,
        simplify,
      );
      res.json({ deviceId: req.params.deviceId, points });
    } catch (error) {
      next(error);
    }
  });

  router.get("/nearby", async (req, res, next) => {
    try {
      const lon = Number(req.query.lon);
      const lat = Number(req.query.lat);
      const radiusM = Number(req.query.radiusM ?? 1000);
      const limit = Number(req.query.limit ?? 100);
      if (![lon, lat, radiusM].every(Number.isFinite)) {
        res.status(400).json({ error: "lon, lat, radiusM are required numbers" });
        return;
      }
      const devices = await findNearbyDevices(
        db,
        lon,
        lat,
        radiusM,
        Math.min(Math.max(limit, 1), 500),
      );
      res.json({ devices });
    } catch (error) {
      next(error);
    }
  });

  router.post("/geofences", async (req, res, next) => {
    try {
      const name = String(req.body?.name ?? "").trim();
      const polygon = req.body?.polygon as PolygonGeoJson | undefined;
      if (!name || !polygon || polygon.type !== "Polygon") {
        res.status(400).json({ error: "name and GeoJSON Polygon are required" });
        return;
      }
      const created = await createGeofence(db, name, polygon);
      res.status(201).json(created);
    } catch (error) {
      next(error);
    }
  });

  router.post("/ingest", async (req, res, next) => {
    try {
      const payload = Array.isArray(req.body) ? req.body : [req.body];
      const result = await processIngestBatch(
        db,
        payload.map((item) => ({ payload: item, receivedAt: new Date() })),
      );

      for (const item of payload) {
        const deviceId =
          typeof item?.device_id === "string"
            ? item.device_id
            : typeof item?.deviceId === "string"
              ? item.deviceId
              : undefined;
        if (!deviceId) continue;
        const device = await getDevice(db, deviceId);
        if (device) live.publishDeviceUpdate(device);
      }

      res.status(202).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/live", (req, res) => {
    live.subscribe(res);
    const keepAlive = setInterval(() => {
      res.write(`: ping\n\n`);
    }, 15_000);
    req.on("close", () => clearInterval(keepAlive));
  });

  return router;
}
