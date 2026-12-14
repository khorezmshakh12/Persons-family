import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';

/** Request-scoped "bots are quiet" flag. withCronLog runs a cron inside
 * runMuted() on a day the CEO switched that bot off; the two Telegram
 * chokepoints (sendTelegramMessage for the staff bot, sendToChat for the
 * CRM/parents bot) check isBotMuted() and drop the message. The cron's data
 * work (charges, rollover, stamps) still runs. */
const store = new AsyncLocalStorage<{ reason: string }>();

export function runMuted<T>(reason: string, fn: () => Promise<T>): Promise<T> {
  return store.run({ reason }, fn);
}

export function isBotMuted(): boolean {
  return !!store.getStore();
}
