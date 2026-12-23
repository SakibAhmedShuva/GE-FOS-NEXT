import { z } from 'zod';
import { desc, eq, or } from 'drizzle-orm';
import { db } from '@/db';
import { chatMessages, users } from '@/db/schema';
import { requireAuth } from '@/lib/auth-guard';
import { publishChatMessage } from '@/lib/chat-bus';
import { handleRouteError, jsonError, jsonOk } from '@/lib/api-utils';

const sendMessageSchema = z
  .object({
    recipientEmail: z.string().min(1).optional(),
    recipient: z.string().min(1).optional(),
    body: z.string().min(1).max(4000),
    attachmentName: z.string().max(255).nullable().optional(),
    attachmentKey: z.string().max(255).nullable().optional(),
    attachmentMime: z.string().max(120).nullable().optional(),
    attachmentSizeBytes: z.number().int().nonnegative().nullable().optional(),
  })
  .refine((v) => Boolean(v.recipientEmail || v.recipient), {
    message: 'Recipient email or "all" is required',
  });

export async function GET() {
  try {
    const actor = await requireAuth();
    const rows = await db
      .select({
        id: chatMessages.id,
        senderId: chatMessages.senderId,
        senderName: users.name,
        senderEmail: users.email,
        recipientEmail: chatMessages.recipientEmail,
        body: chatMessages.body,
        attachmentName: chatMessages.attachmentName,
        attachmentKey: chatMessages.attachmentKey,
        attachmentMime: chatMessages.attachmentMime,
        attachmentSizeBytes: chatMessages.attachmentSizeBytes,
        isRead: chatMessages.isRead,
        createdAt: chatMessages.createdAt,
      })
      .from(chatMessages)
      .innerJoin(users, eq(chatMessages.senderId, users.id))
      .where(
        or(
          eq(chatMessages.senderId, actor.id),
          eq(chatMessages.recipientEmail, actor.email),
          eq(chatMessages.recipientEmail, 'all')
        )
      )
      .orderBy(desc(chatMessages.createdAt))
      .limit(100);

    const messages = rows.reverse().map((r) => ({
      ...r,
      recipient: r.recipientEmail,
      createdAt: r.createdAt.toISOString(),
    }));

    return jsonOk({ messages });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireAuth();
    const body = await req.json();
    const parsed = sendMessageSchema.parse(body);
    const recipient = (parsed.recipientEmail ?? parsed.recipient ?? '')
      .toLowerCase()
      .trim();

    if (
      recipient !== 'all' &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)
    ) {
      return jsonError(
        'Must be a valid email address or "all" for admin broadcast',
        400
      );
    }

    if (recipient === 'all' && actor.role !== 'admin') {
      return jsonError('Only admins can broadcast messages to "all"', 403);
    }

    const [created] = await db
      .insert(chatMessages)
      .values({
        senderId: actor.id,
        recipientEmail: recipient,
        body: parsed.body.trim(),
        attachmentName: parsed.attachmentName ?? null,
        attachmentKey: parsed.attachmentKey ?? null,
        attachmentMime: parsed.attachmentMime ?? null,
        attachmentSizeBytes: parsed.attachmentSizeBytes ?? null,
        isRead: false,
      })
      .returning();

    const dto = {
      ...created!,
      recipient: created!.recipientEmail,
      senderName: actor.name,
      senderEmail: actor.email,
      createdAt: created!.createdAt.toISOString(),
    };

    publishChatMessage(dto);
    return jsonOk({ message: dto }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
