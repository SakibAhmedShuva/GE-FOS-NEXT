import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { documents, documentShares, projects } from '@/db/schema';
import { getSessionUser } from '@/lib/auth';
import { getAllowedOrigins, getEnv } from '@/lib/env';
import type { SafeUser, UserRole } from '@/types/amoge';

export class AuthError extends Error {
  public readonly status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}

/**
 * Requires an authenticated, active session user.
 * Never trusts client-supplied role/email parameters.
 */
export async function requireAuth(): Promise<SafeUser> {
  const user = await getSessionUser();
  if (!user) {
    throw new AuthError('Authentication required', 401);
  }
  return user;
}

/**
 * Requires an authenticated user whose role is in the allowlist.
 */
export async function requireRole(allowedRoles: UserRole[]): Promise<SafeUser> {
  const user = await requireAuth();
  if (!allowedRoles.includes(user.role)) {
    throw new AuthError('Forbidden: insufficient permissions', 403);
  }
  return user;
}

const SENSITIVE_NON_ADMIN_KEYS = new Set([
  'passwordHash',
  'password_hash',
  'password',
  'tokenHash',
  'token_hash',
  'poPrice',
  'po_price',
  'poUnitUsd',
  'po_unit_usd',
  'marginPct',
  'margin_pct',
  'marginUsd',
  'margin_usd',
  'costUsd',
  'cost_usd',
]);

const ALWAYS_STRIP_KEYS = new Set([
  'passwordHash',
  'password_hash',
  'password',
  'tokenHash',
  'token_hash',
]);

/**
 * Recursively strips `passwordHash` (always) and supplier cost / margin fields
 * (`poPrice`, `poUnitUsd`, `marginPct`, etc.) for non-admin roles.
 */
export function stripSensitiveFields<T>(data: T, role: UserRole): T {
  const isAdmin = role === 'admin';
  const keysToStrip = isAdmin ? ALWAYS_STRIP_KEYS : SENSITIVE_NON_ADMIN_KEYS;

  const clean = (value: unknown): unknown => {
    if (value === null || value === undefined) return value;
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value)) return value.map(clean);
    if (typeof value === 'object') {
      const result: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (keysToStrip.has(key)) continue;
        result[key] = clean(entry);
      }
      return result;
    }
    return value;
  };

  return clean(data) as T;
}

/**
 * Strict Origin check helper for mutating requests.
 */
function isPrivateLanHostname(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    return true;
  }
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  const m = hostname.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (m) {
    const second = Number(m[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

export function checkOriginAllowed(
  originHeader: string | null,
  hostHeader?: string | null
): boolean {
  if (!originHeader) return true; // same-origin / curl / server-to-server
  const allowed = getAllowedOrigins();
  if (!allowed.includes('*') && allowed.includes(originHeader)) {
    return true;
  }
  try {
    const parsed = new URL(originHeader);
    if (hostHeader && parsed.host.toLowerCase() === hostHeader.toLowerCase()) {
      return true;
    }
    if (getEnv().NODE_ENV !== 'production' && isPrivateLanHostname(parsed.hostname)) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export interface AuthenticatedSession {
  userId: string;
  email: string;
  role: UserRole;
}

export async function requireSession(): Promise<AuthenticatedSession> {
  const user = await requireAuth();
  return {
    userId: user.id,
    email: user.email,
    role: user.role,
  };
}

export async function assertProjectAccess(
  actor: SafeUser,
  projectId: string,
  required: 'view' | 'edit' = 'view',
): Promise<void> {
  if (actor.role === 'admin' || actor.role === 'bd_manager') return;

  const [proj] = await db
    .select({ ownerId: projects.ownerId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);

  if (!proj) {
    throw new AuthError('Project not found', 404);
  }
  if (proj.ownerId === actor.id) return;

  const shared = await db
    .select({ permission: documentShares.permission })
    .from(documentShares)
    .innerJoin(documents, eq(documentShares.documentId, documents.id))
    .where(
      and(
        eq(documents.projectId, projectId),
        eq(documentShares.sharedWithUserId, actor.id),
      ),
    );

  const hasAccess = shared.some((s) =>
    required === 'edit' ? s.permission === 'edit' : true,
  );
  if (!hasAccess) {
    throw new AuthError('Forbidden: you do not have access to this project', 403);
  }
}

export async function assertDocumentAccess(
  actor: SafeUser,
  documentId: string,
  required: 'view' | 'edit' = 'view',
): Promise<void> {
  if (actor.role === 'admin' || actor.role === 'bd_manager') return;

  const [doc] = await db
    .select({
      createdById: documents.createdById,
      projectOwnerId: projects.ownerId,
    })
    .from(documents)
    .innerJoin(projects, eq(documents.projectId, projects.id))
    .where(eq(documents.id, documentId))
    .limit(1);

  if (!doc) {
    throw new AuthError('Document not found', 404);
  }
  if (doc.createdById === actor.id || doc.projectOwnerId === actor.id) return;

  const [share] = await db
    .select({ permission: documentShares.permission })
    .from(documentShares)
    .where(
      and(
        eq(documentShares.documentId, documentId),
        eq(documentShares.sharedWithUserId, actor.id),
      ),
    )
    .limit(1);

  if (!share || (required === 'edit' && share.permission !== 'edit')) {
    throw new AuthError('Forbidden: you do not have access to this document', 403);
  }
}
