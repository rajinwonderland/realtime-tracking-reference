import type { Response } from "express";
import type { DeviceState } from "../domain/types.js";

type Subscriber = {
  id: string;
  res: Response;
};

export class LiveHub {
  private subscribers = new Map<string, Subscriber>();
  private seq = 0;

  subscribe(res: Response): string {
    const id = `sse-${++this.seq}`;
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    res.write(`event: ready\ndata: ${JSON.stringify({ id })}\n\n`);

    this.subscribers.set(id, { id, res });
    res.on("close", () => {
      this.subscribers.delete(id);
    });
    return id;
  }

  publishDeviceUpdate(device: DeviceState): void {
    const payload = JSON.stringify({
      type: "device.update",
      device: {
        deviceId: device.deviceId,
        lat: device.lat,
        lon: device.lon,
        speedMps: device.speedMps,
        headingDeg: device.headingDeg,
        accuracyM: device.accuracyM,
        lastSeenAt: device.lastSeenAt.toISOString(),
      },
    });

    for (const subscriber of this.subscribers.values()) {
      subscriber.res.write(`event: device.update\ndata: ${payload}\n\n`);
    }
  }

  get subscriberCount(): number {
    return this.subscribers.size;
  }
}
