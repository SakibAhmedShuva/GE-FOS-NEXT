import { z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .default('postgresql://amoge:amoge_dev_password@localhost:5432/amoge_ops'),
  SESSION_SECRET: z
    .string()
    .min(32, 'SESSION_SECRET must be at least 32 characters')
    .default('dev-only-insecure-secret-change-in-production-00000000'),
  SESSION_COOKIE_NAME: z.string().min(1).default('amoge_session'),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().max(720).default(168),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_URL: z.string().url().default('http://localhost:3000'),
  ALLOWED_ORIGINS: z.string().default('http://localhost:3000'),
  UPLOAD_STORAGE_DIR: z.string().min(1).default('./storage/uploads'),
  COVER_STORAGE_DIR: z.string().min(1).default('./storage/covers'),
  MAX_UPLOAD_SIZE_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .max(50 * 1024 * 1024)
    .default(15 * 1024 * 1024),
  SEED_ADMIN_EMAIL: z.string().email().default('admin@ge-bd.com'),
  SEED_ADMIN_NAME: z.string().min(1).default('AMOGE System Administrator'),
  SEED_ADMIN_PASSWORD: z.string().min(8).default('ChangeMe!Amoge2026'),
  MASTER_PASSWORD: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  if (
    parsed.data.NODE_ENV === 'production' &&
    parsed.data.SESSION_SECRET.startsWith('dev-only-insecure-secret')
  ) {
    throw new Error('SESSION_SECRET must be explicitly set in production');
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function getAllowedOrigins(): string[] {
  return getEnv()
    .ALLOWED_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}
