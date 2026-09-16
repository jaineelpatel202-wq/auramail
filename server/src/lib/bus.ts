import { EventEmitter } from 'node:events';
import type { MailCategory, SpecialUse } from '@shared/types';

/**
 * In-process event bus for decoupled server modules.
 * Emitters and listeners must never throw; listeners should catch their own errors.
 */
export interface BusEvents {
  /** A message row was inserted (sync, local append after send, etc.) */
  'message:stored': {
    userId: string;
    accountId: string;
    folderId: string;
    messageId: string;
    specialUse: SpecialUse | null;
    isOutgoing: boolean;
    /** true for mail that arrived after the initial sync (should notify) */
    isNewArrival: boolean;
    category: MailCategory;
    isSpam: boolean;
    suppressNotification: boolean;
  };
  /** New arrivals batch for one folder, after filters/spam ran */
  'mail:arrived': { userId: string; accountId: string; folderId: string; messageIds: string[] };
  'message:sent': { userId: string; accountId: string; outboxId: string; messageId: string | null };
  'send:failed': { userId: string; accountId: string; outboxId: string; error: string; subject: string };
  'account:created': { userId: string; accountId: string };
  'account:updated': { userId: string; accountId: string };
  'account:removed': { userId: string; accountId: string };
  'user:deleted': { userId: string };
  /** An admin disabled or re-enabled a user (mail engine disconnects / reconnects their accounts). */
  'user:status': { userId: string; disabled: boolean };
  'data:flushed': { userId: string; scope: string };
}

class TypedBus {
  private ee = new EventEmitter();
  constructor() {
    this.ee.setMaxListeners(100);
  }
  emit<K extends keyof BusEvents>(event: K, payload: BusEvents[K]) {
    try {
      this.ee.emit(event, payload);
    } catch (err) {
      console.error(`[bus] listener for ${event} threw`, err);
    }
  }
  on<K extends keyof BusEvents>(event: K, listener: (payload: BusEvents[K]) => void | Promise<void>) {
    this.ee.on(event, (payload: BusEvents[K]) => {
      try {
        const r = listener(payload);
        if (r && typeof (r as Promise<void>).catch === 'function') {
          (r as Promise<void>).catch((err) => console.error(`[bus] async listener for ${event} failed`, err));
        }
      } catch (err) {
        console.error(`[bus] listener for ${event} failed`, err);
      }
    });
  }
}

export const bus = new TypedBus();
