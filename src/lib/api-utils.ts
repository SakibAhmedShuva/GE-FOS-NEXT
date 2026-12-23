import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { AuthError } from '@/lib/auth-guard';
import { db } from '@/db';
import { auditLogs, notifications } from '@/db/schema';
import type { SafeUser } from '@/types/amoge';
import { publishNotification } from '@/lib/chat-bus';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(id: string): boolean {
  return UUID_REGEX.test(id);
}

export function jsonOk<T>(data: T, status = 200) {
  return NextResponse.json({ data }, { status });
}

export function jsonError(message: string, status = 400, details?: unknown) {
  return NextResponse.json(
    details !== undefined ? { error: message, details } : { error: message },
    { status }
  );
}

export function handleRouteError(err: unknown) {
  if (err instanceof AuthError) {
    return jsonError(err.message, err.status);
  }
  if (err instanceof ZodError) {
    return jsonError('Validation failed', 400, err.flatten());
  }
  if (err instanceof Error) {
    const pgCode = (err as { code?: string }).code;
    if (pgCode === '23505') {
      return jsonError('Record already exists (unique constraint violation)', 409);
    }
    if (pgCode === '23503') {
      return jsonError('Referenced record does not exist', 400);
    }
    if (pgCode === '22P02') {
      return jsonError('Invalid identifier format', 400);
    }
    console.error('[api-error]', err.message);
    return jsonError(err.message || 'Internal server error', 500);
  }
  console.error('[api-error] Unknown error', err);
  return jsonError('Internal server error', 500);
}

export async function writeAuditLog(params: {
  actor: SafeUser | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorId: params.actor?.id ?? null,
      actorEmail: params.actor?.email ?? null,
      actorRole: params.actor?.role ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      metadata: params.metadata ?? {},
    });
  } catch (err) {
    console.error('[audit-log] Failed to write audit entry:', err);
  }
}

export async function pushNotification(params: {
  userId: string;
  type: string;
  title: string;
  body: string;
  linkUrl?: string | null;
}): Promise<void> {
  try {
    const [inserted] = await db
      .insert(notifications)
      .values({
        userId: params.userId,
        type: params.type,
        title: params.title,
        body: params.body,
        linkUrl: params.linkUrl ?? null,
        isRead: false,
      })
      .returning();
    if (inserted) {
      publishNotification({
        id: inserted.id,
        userId: inserted.userId,
        type: inserted.type,
        title: inserted.title,
        body: inserted.body,
        linkUrl: inserted.linkUrl,
        isRead: inserted.isRead,
        createdAt: inserted.createdAt.toISOString(),
      });
    }
  } catch (err) {
    console.error('[notification] Failed to create notification:', err);
  }
}

export function getRequestMeta(req: Request): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  const fwd = req.headers.get('x-forwarded-for');
  const ipAddress = fwd ? fwd.split(',')[0]?.trim() || null : null;
  const userAgent = req.headers.get('user-agent') ?? null;
  return { ipAddress, userAgent };
}

export function generateDocBaseRef(docType: string, seqNumber: number, date?: Date): string {
  const year = (date ?? new Date()).getUTCFullYear();
  const padded = String(seqNumber).padStart(4, '0');
  return `AMOGE/${docType}/${year}-${padded}`;
}

export function formatFullRef(baseRef: string, version: number): string {
  return version <= 1 ? baseRef : `${baseRef}_V${version}`;
}
