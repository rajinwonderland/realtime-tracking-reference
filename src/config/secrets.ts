import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";

type DbSecretPayload = {
  username?: string;
  password?: string;
};

/**
 * Resolves DB_PASSWORD from Secrets Manager when DB_SECRET_ARN is set.
 * Local and test environments keep using DATABASE_URL / DB_PASSWORD directly.
 */
export async function hydrateDbPasswordFromSecrets(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (env.DB_PASSWORD || env.DATABASE_URL || !env.DB_SECRET_ARN) {
    return;
  }

  const client = new SecretsManagerClient({
    region: env.AWS_REGION ?? "us-east-1",
  });
  const response = await client.send(
    new GetSecretValueCommand({ SecretId: env.DB_SECRET_ARN }),
  );
  if (!response.SecretString) {
    throw new Error("DB secret string is empty");
  }

  const parsed = JSON.parse(response.SecretString) as DbSecretPayload;
  if (!parsed.password) {
    throw new Error("DB secret is missing password");
  }

  env.DB_PASSWORD = parsed.password;
  if (parsed.username) {
    env.DB_USER = parsed.username;
  }
}
