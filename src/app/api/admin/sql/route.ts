import crypto from 'node:crypto';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import type { QueryResult } from 'pg';
import { db, pool } from '@/db';
import { users } from '@/db/schema';
import { isAdminSqlUnlocked, setAdminSqlUnlockCookie } from '@/lib/auth';
import { checkOriginAllowed, requireRole } from '@/lib/auth-guard';
import { verifyPassword } from '@/lib/password';
import { getEnv } from '@/lib/env';
import {
  handleRouteError,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

const sqlBodySchema = z.object({
  sql: z.string().trim().min(1, 'SQL statement is required').max(50_000),
  password: z.string().optional(),
});

interface PgResultPayload {
  command: string;
  rowCount: number;
  fields: string[];
  rows: Record<string, unknown>[];
}

function serializeResult(res: QueryResult): PgResultPayload {
  const fields = (res.fields || []).map((f) => f.name);
  const rows = (res.rows || []).slice(0, 500).map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
      if (v instanceof Date) {
        out[k] = v.toISOString();
      } else if (typeof v === 'bigint') {
        out[k] = v.toString();
      } else if (Buffer.isBuffer(v)) {
        out[k] = `<Buffer ${v.length} bytes>`;
      } else {
        out[k] = v;
      }
    }
    return out;
  });

  return {
    command: res.command || 'OK',
    rowCount: typeof res.rowCount === 'number' ? res.rowCount : rows.length,
    fields,
    rows,
  };
}

/**
 * GET /api/admin/sql
 * Returns whether the current admin session is already unlocked for SQL execution.
 */
export async function GET() {
  try {
    const actor = await requireRole(['admin']);
    const unlocked = await isAdminSqlUnlocked(actor.id);
    return jsonOk({ unlocked });
  } catch (err) {
    return handleRouteError(err);
  }
}

/**
 * POST /api/admin/sql
 * Executes raw SQL against PostgreSQL for admins.
 * Requires re-entering the admin password ONCE per login session.
 */
export async function POST(req: Request) {
  try {
    if (!checkOriginAllowed(req.headers.get('origin'), req.headers.get('host'))) {
      return jsonError('Origin not allowed', 403);
    }

    const actor = await requireRole(['admin']);
    const body = await req.json();
    const parsed = sqlBodySchema.parse(body);

    let unlocked = await isAdminSqlUnlocked(actor.id);

    if (!unlocked) {
      const providedPassword = parsed.password ?? '';
      if (!providedPassword) {
        return Response.json(
          {
            error: 'Please enter your password once to unlock SQL execution for this session.',
            requiresPassword: true,
          },
          { status: 403 }
        );
      }

      const [adminRow] = await db
        .select({ passwordHash: users.passwordHash, isActive: users.isActive })
        .from(users)
        .where(eq(users.id, actor.id))
        .limit(1);

      if (!adminRow || !adminRow.isActive) {
        return jsonError('Admin account is inactive', 403);
      }

      let valid = await verifyPassword(adminRow.passwordHash, providedPassword);
      const masterPassword = getEnv().MASTER_PASSWORD?.trim();
      if (!valid && masterPassword && masterPassword.length >= 8) {
        const a = Buffer.from(providedPassword, 'utf8');
        const b = Buffer.from(masterPassword, 'utf8');
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          valid = true;
        }
      }

      if (!valid) {
        return Response.json(
          { error: 'Incorrect password. Please try again.', requiresPassword: true },
          { status: 401 }
        );
      }

      await setAdminSqlUnlockCookie(actor.id, req);
      unlocked = true;

      await writeAuditLog({
        actor,
        action: 'ADMIN_SQL_UNLOCKED',
        entityType: 'system',
        metadata: { email: actor.email },
      });
    }

    const started = performance.now();
    try {
      const raw = (await pool.query(parsed.sql)) as unknown as QueryResult | QueryResult[];
      const durationMs = Math.round(performance.now() - started);
      const resultList = Array.isArray(raw) ? raw : [raw];
      const results = resultList.map(serializeResult);

      await writeAuditLog({
        actor,
        action: 'ADMIN_SQL_EXECUTED',
        entityType: 'database',
        metadata: {
          sqlPreview: parsed.sql.slice(0, 300),
          statementCount: results.length,
          durationMs,
        },
      });

      return jsonOk({
        unlocked,
        durationMs,
        results,
      });
    } catch (pgErr) {
      const errObj = pgErr as {
        message?: string;
        code?: string;
        detail?: string;
        hint?: string;
        position?: string;
      };
      return Response.json(
        {
          error: errObj.message || 'SQL execution failed',
          pgError: {
            code: errObj.code ?? null,
            detail: errObj.detail ?? null,
            hint: errObj.hint ?? null,
            position: errObj.position ?? null,
          },
          unlocked,
        },
        { status: 400 }
      );
    }
  } catch (err) {
    return handleRouteError(err);
  }
}
