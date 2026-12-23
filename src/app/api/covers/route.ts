import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { coverAssets } from '@/db/schema';
import { requireAuth, requireRole } from '@/lib/auth-guard';
import { getEnv } from '@/lib/env';
import {
  handleRouteError,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';
import type { CatalogCategory } from '@/types/amoge';

const ALLOWED_CATEGORIES: CatalogCategory[] = ['FDS', 'FPS', 'FD', 'FC', 'MISC'];

export async function GET(req: Request) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const category = searchParams.get('category');

    const rows = await db
      .select()
      .from(coverAssets)
      .where(
        category && ALLOWED_CATEGORIES.includes(category as CatalogCategory)
          ? eq(coverAssets.category, category as CatalogCategory)
          : eq(coverAssets.isActive, true)
      )
      .orderBy(desc(coverAssets.createdAt));

    return jsonOk({ covers: rows });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireRole(['admin', 'bd_manager']);
    const env = getEnv();
    const formData = await req.formData();
    const file = formData.get('file');
    const rawTitle = String(formData.get('title') ?? '').trim();
    const rawCat = String(formData.get('category') ?? 'FDS').toUpperCase();
    const category: CatalogCategory = ALLOWED_CATEGORIES.includes(
      rawCat as CatalogCategory
    )
      ? (rawCat as CatalogCategory)
      : 'FDS';

    if (!(file instanceof File)) {
      return jsonError('Missing cover file', 400);
    }

    const ext = path.extname(file.name).toLowerCase();
    if (!['.pdf', '.png', '.jpg', '.jpeg'].includes(ext)) {
      return jsonError('Cover asset must be a PDF, PNG, or JPG file', 400);
    }

    if (file.size <= 0 || file.size > env.MAX_UPLOAD_SIZE_BYTES) {
      return jsonError('Cover file exceeds maximum allowed size (15 MB)', 400);
    }

    const coverDir = path.resolve(env.COVER_STORAGE_DIR);
    await fs.mkdir(coverDir, { recursive: true });
    const storageKey = `${crypto.randomUUID()}${ext}`;
    const destPath = path.join(coverDir, storageKey);
    await fs.writeFile(destPath, Buffer.from(await file.arrayBuffer()));

    const [created] = await db
      .insert(coverAssets)
      .values({
        title: rawTitle || path.basename(file.name, ext),
        category,
        filename: path.basename(file.name),
        storageKey,
        mimeType: file.type || 'application/pdf',
        isActive: true,
        uploadedById: actor.id,
      })
      .returning();

    await writeAuditLog({
      actor,
      action: 'COVER_UPLOADED',
      entityType: 'cover_asset',
      entityId: created!.id,
      metadata: { title: created!.title, category },
    });

    return jsonOk({ cover: created }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
