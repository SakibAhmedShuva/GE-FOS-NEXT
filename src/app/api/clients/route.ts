import { z } from 'zod';
import { desc, ilike, or } from 'drizzle-orm';
import { db } from '@/db';
import { clients } from '@/db/schema';
import { requireAuth, requireRole } from '@/lib/auth-guard';
import { handleRouteError, jsonOk, writeAuditLog } from '@/lib/api-utils';

const createClientSchema = z.object({
  name: z.string().min(2).max(200),
  address: z.string().max(500).default(''),
  contactPerson: z.string().max(120).nullable().optional(),
  phone: z.string().max(60).nullable().optional(),
  email: z.string().email().nullable().optional().or(z.literal('')),
});

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export async function GET(req: Request) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() ?? '';

    const rows = await db
      .select()
      .from(clients)
      .where(
        q
          ? or(
              ilike(clients.name, `%${q}%`),
              ilike(clients.contactPerson, `%${q}%`),
              ilike(clients.email, `%${q}%`)
            )
          : undefined
      )
      .orderBy(desc(clients.updatedAt))
      .limit(100);

    return jsonOk(rows);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireRole([
      'admin',
      'bd_manager',
      'sales_engineer',
      'accounts',
    ]);
    const body = await req.json();
    const parsed = createClientSchema.parse(body);

    const [created] = await db
      .insert(clients)
      .values({
        name: parsed.name.trim(),
        normalizedName: normalizeName(parsed.name),
        address: parsed.address.trim(),
        contactPerson: parsed.contactPerson?.trim() || null,
        phone: parsed.phone?.trim() || null,
        email: parsed.email ? parsed.email.trim() : null,
      })
      .returning();

    await writeAuditLog({
      actor,
      action: 'CLIENT_CREATED',
      entityType: 'client',
      entityId: created!.id,
      metadata: { name: created!.name },
    });

    return jsonOk(created, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
