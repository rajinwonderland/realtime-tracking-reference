import { z } from "zod";

const AppEnvSchema = z.enum(["dev", "test", "prod"]);

const EnvSchema = z
  .object({
    APP_ENV: AppEnvSchema.default("dev"),
    PORT: z.coerce.number().int().positive().default(8080),
    DATABASE_URL: z.string().optional().default(""),
    DB_HOST: z.string().optional().default(""),
    DB_PORT: z.coerce.number().int().positive().default(5432),
    DB_NAME: z.string().optional().default("tracking"),
    DB_USER: z.string().optional().default("tracker"),
    DB_PASSWORD: z.string().optional().default(""),
    MQTT_URL: z.string().default("mqtt://localhost:1883"),
    MQTT_TOPIC: z.string().default("devices/+/telemetry"),
    KINESIS_STREAM_NAME: z.string().optional().default(""),
    AWS_REGION: z.string().default("us-east-1"),
    CORS_ORIGIN: z.string().default("*"),
  })
  .superRefine((value, ctx) => {
    if (!value.DATABASE_URL && !(value.DB_HOST && value.DB_PASSWORD)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "DATABASE_URL or DB_HOST+DB_PASSWORD is required",
        path: ["DATABASE_URL"],
      });
    }
  })
  .transform((value) => {
    const databaseUrl =
      value.DATABASE_URL ||
      `postgres://${encodeURIComponent(value.DB_USER)}:${encodeURIComponent(value.DB_PASSWORD)}@${value.DB_HOST}:${value.DB_PORT}/${value.DB_NAME}`;
    return { ...value, DATABASE_URL: databaseUrl };
  });

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${details}`);
  }
  return parsed.data;
}

export function isTestEnv(config: AppConfig): boolean {
  return config.APP_ENV === "test";
}
