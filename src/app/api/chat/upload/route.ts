import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { requireAuth } from '@/lib/auth-guard';
import { getEnv } from '@/lib/env';
import { handleRouteError, jsonError, jsonOk } from '@/lib/api-utils';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.xlsx', '.docx']);
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const MAX_BYTES = 15 * 1024 * 1024; // 15 MB strict limit

/**
 * Chat attachment upload with strict extension/MIME/15MB whitelist and UUID filenames.
 * Eliminates legacy path traversal and unrestricted upload vulnerabilities.
 */
export async function POST(req: Request) {
  try {
    await requireAuth();
    const env = getEnv();
    const formData = await req.formData();
    const file = formData.get('file');

    if (!(file instanceof File)) {
      return jsonError('Please select a file to upload.', 400);
    }

    const limitBytes = Math.min(env.MAX_UPLOAD_SIZE_BYTES, MAX_BYTES);
    if (file.size <= 0 || file.size > limitBytes) {
      return jsonError(
        `File size must be between 1 byte and ${Math.floor(limitBytes / (1024 * 1024))} MB`,
        400
      );
    }

    const ext = path.extname(file.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return jsonError(
        `Unsupported file extension "${ext}". Allowed: PDF, PNG, JPG, XLSX, DOCX.`,
        400
      );
    }

    if (!ALLOWED_MIMES.has(file.type)) {
      return jsonError(
        `Unsupported MIME type "${file.type}". Allowed: PDF, PNG, JPG, XLSX, DOCX.`,
        400
      );
    }

    const storageDir = path.resolve(env.UPLOAD_STORAGE_DIR);
    await fs.mkdir(storageDir, { recursive: true });

    const safeStorageKey = `${crypto.randomUUID()}${ext}`;
    const destPath = path.join(storageDir, safeStorageKey);

    // Ensure resolved destination stays strictly inside storageDir
    if (!destPath.startsWith(storageDir + path.sep)) {
      return jsonError('Invalid upload path', 400);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(destPath, buffer);

    return jsonOk(
      {
        attachmentName: path.basename(file.name),
        attachmentKey: safeStorageKey,
        attachmentMime: file.type,
        attachmentSizeBytes: file.size,
        contentDisposition: 'attachment',
      },
      201
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
