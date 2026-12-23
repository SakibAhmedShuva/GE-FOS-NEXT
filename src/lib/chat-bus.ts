import { EventEmitter } from 'node:events';
import type { ChatMessageDTO, NotificationDTO } from '@/types/amoge';

declare global {
  // eslint-disable-next-line no-var
  var __amogeChatBus: EventEmitter | undefined;
}

export const chatBus: EventEmitter = globalThis.__amogeChatBus ?? new EventEmitter();
chatBus.setMaxListeners(200);

if (process.env.NODE_ENV !== 'production') {
  globalThis.__amogeChatBus = chatBus;
}

export function publishChatMessage(msg: ChatMessageDTO): void {
  chatBus.emit('chat_message', msg);
}

export function publishNotification(notification: NotificationDTO): void {
  chatBus.emit('notification', notification);
}
