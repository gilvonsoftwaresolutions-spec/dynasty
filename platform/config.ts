import { z } from 'zod';

const schema = z.object({
  APP_ENV: z.enum(['development', 'test', 'staging', 'production']),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
});

export type AppConfig = z.infer<typeof schema>;

/** Reads settings from the environment and stops start-up if any are missing or wrong. */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Only setting names are reported, never their values.
    const names = [...new Set(result.error.issues.map((i) => i.path.join('.')))];
    throw new Error(`Missing or invalid settings: ${names.join(', ')}. See .env.example.`);
  }
  return result.data;
}
