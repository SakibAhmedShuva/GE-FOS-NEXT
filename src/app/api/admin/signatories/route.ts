import { NextResponse } from 'next/server';
import { asc, eq } from 'drizzle-orm';

import { db } from '@/db';
import { signatories } from '@/db/schema';
import { requireAuth } from '@/lib/auth-guard';
import { handleRouteError } from '@/lib/api-utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireAuth();
    const rows = await db
      .select({
        id: signatories.id,
        code: signatories.code,
        fullName: signatories.fullName,
        designation: signatories.designation,
        companyLabel: signatories.companyLabel,
        signatureUrl: signatories.signatureUrl,
        defaultDocTypes: signatories.defaultDocTypes,
        isActive: signatories.isActive,
      })
      .from(signatories)
      .where(eq(signatories.isActive, true))
      .orderBy(asc(signatories.code));

    return NextResponse.json({ signatories: rows });
  } catch (err) {
    return handleRouteError(err);
  }
}
