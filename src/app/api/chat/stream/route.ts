import { requireAuth } from '@/lib/auth-guard';
import { chatBus } from '@/lib/chat-bus';
import { handleRouteError } from '@/lib/api-utils';
import type { ChatMessageDTO, NotificationDTO } from '@/types/amoge';

export const dynamic = 'force-dynamic';

/**
 * Authenticated Server-Sent Events (SSE) stream for team chat & live notifications.
 * Emits `chat_message` and `notification` events scoped strictly to the signed-in user.
 */
export async function GET(req: Request) {
  try {
    const actor = await requireAuth();
    const encoder = new TextEncoder();

    const stream = new ReadableStream({
      start(controller) {
        const sendEvent = (event: string, data: unknown) => {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        };

        sendEvent('connected', { userId: actor.id, email: actor.email });

        const onChatMessage = (msg: ChatMessageDTO) => {
          const isRecipient =
            msg.recipientEmail === 'all' ||
            msg.recipientEmail === actor.email ||
            msg.senderId === actor.id;
          if (isRecipient) {
            sendEvent('chat_message', {
              ...msg,
              recipient: msg.recipientEmail,
            });
          }
        };

        const onNotification = (notif: NotificationDTO) => {
          if (notif.userId === actor.id) {
            sendEvent('notification', {
              ...notif,
              read: notif.isRead,
            });
          }
        };

        chatBus.on('chat_message', onChatMessage);
        chatBus.on('notification', onNotification);

        const heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': ping\n\n'));
          } catch {
            clearInterval(heartbeat);
          }
        }, 25_000);

        req.signal.addEventListener('abort', () => {
          clearInterval(heartbeat);
          chatBus.off('chat_message', onChatMessage);
          chatBus.off('notification', onNotification);
          try {
            controller.close();
          } catch {
            // Stream already closed
          }
        });
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
