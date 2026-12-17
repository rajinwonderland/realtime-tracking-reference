import mqtt from "mqtt";

type SimArgs = {
  brokerUrl: string;
  fleetSize: number;
  intervalMs: number;
  durationSec: number;
  originLat: number;
  originLon: number;
};

function parseArgs(argv: string[]): SimArgs {
  const get = (name: string, fallback: string) => {
    const hit = argv.find((arg) => arg.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : fallback;
  };

  return {
    brokerUrl: get("broker", process.env.MQTT_URL ?? "mqtt://localhost:1883"),
    fleetSize: Number(get("fleet", "50")),
    intervalMs: Number(get("intervalMs", "1000")),
    durationSec: Number(get("durationSec", "60")),
    originLat: Number(get("lat", "37.7749")),
    originLon: Number(get("lon", "-122.4194")),
  };
}

type Vehicle = {
  deviceId: string;
  lat: number;
  lon: number;
  headingDeg: number;
  speedMps: number;
};

function stepVehicle(vehicle: Vehicle, dtSec: number): void {
  // Mild random-walk heading with city-ish speeds keeps ST_DWithin queries realistic.
  vehicle.headingDeg = (vehicle.headingDeg + (Math.random() - 0.5) * 25 + 360) % 360;
  vehicle.speedMps = Math.max(2, Math.min(25, vehicle.speedMps + (Math.random() - 0.5) * 2));

  const headingRad = (vehicle.headingDeg * Math.PI) / 180;
  const metersNorth = Math.cos(headingRad) * vehicle.speedMps * dtSec;
  const metersEast = Math.sin(headingRad) * vehicle.speedMps * dtSec;
  const latRad = (vehicle.lat * Math.PI) / 180;

  vehicle.lat += metersNorth / 111_320;
  vehicle.lon += metersEast / (111_320 * Math.cos(latRad));
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const client = mqtt.connect(args.brokerUrl);
  await new Promise<void>((resolve, reject) => {
    client.once("connect", () => resolve());
    client.once("error", reject);
  });

  const fleet: Vehicle[] = Array.from({ length: args.fleetSize }, (_, index) => ({
    deviceId: `veh-${String(index + 1).padStart(4, "0")}`,
    lat: args.originLat + (Math.random() - 0.5) * 0.04,
    lon: args.originLon + (Math.random() - 0.5) * 0.04,
    headingDeg: Math.random() * 360,
    speedMps: 8 + Math.random() * 10,
  }));

  console.log(
    JSON.stringify({
      msg: "simulator_started",
      brokerUrl: args.brokerUrl,
      fleetSize: args.fleetSize,
      intervalMs: args.intervalMs,
      durationSec: args.durationSec,
    }),
  );

  const startedAt = Date.now();
  let published = 0;

  const timer = setInterval(() => {
    const dtSec = args.intervalMs / 1000;
    for (const vehicle of fleet) {
      stepVehicle(vehicle, dtSec);
      const payload = {
        device_id: vehicle.deviceId,
        lat: Number(vehicle.lat.toFixed(6)),
        lon: Number(vehicle.lon.toFixed(6)),
        speed_mps: Number(vehicle.speedMps.toFixed(2)),
        heading_deg: Number(vehicle.headingDeg.toFixed(1)),
        accuracy_m: 5 + Math.random() * 10,
        recorded_at: new Date().toISOString(),
      };
      client.publish(
        `devices/${vehicle.deviceId}/telemetry`,
        JSON.stringify(payload),
        { qos: 1 },
      );
      published += 1;
    }

    if ((Date.now() - startedAt) / 1000 >= args.durationSec) {
      clearInterval(timer);
      console.log(JSON.stringify({ msg: "simulator_done", published }));
      client.end(false, {}, () => process.exit(0));
    }
  }, args.intervalMs);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
