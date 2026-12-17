export type TelemetryPoint = {
  deviceId: string;
  lat: number;
  lon: number;
  speedMps: number | null;
  headingDeg: number | null;
  accuracyM: number | null;
  recordedAt: Date;
  receivedAt: Date;
};

export type DeviceState = {
  deviceId: string;
  lat: number;
  lon: number;
  speedMps: number | null;
  headingDeg: number | null;
  accuracyM: number | null;
  lastSeenAt: Date;
};

export type Geofence = {
  id: string;
  name: string;
  active: boolean;
  // GeoJSON Polygon coordinates: [ [ [lon, lat], ... ] ]
  polygon: number[][][];
};

export type GeofenceTransition = {
  deviceId: string;
  geofenceId: string;
  eventType: "enter" | "exit";
  recordedAt: Date;
  lat: number;
  lon: number;
};

export type NearbyDevice = DeviceState & {
  distanceM: number;
};
