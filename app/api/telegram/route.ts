// Telegram webhook. Verifies the secret token header, deduplicates updates
// via the telegram_updates table, then processes the update after responding
// so Telegram gets a fast 200 and never retries.

import { after } from 'next/server';
import { env } from '@/lib/env';
import { claimUpdate } from '@/lib/topics';
import { processUpdate } from '@/lib/bot';
import { sendMessage, type TelegramUpdate } from '@/lib/telegram';

export const maxDuration = 60;

export async function POST(request: Request) {
  const secret = request.headers.get('x-telegram-bot-api-secret-token');
  if (!secret || secret !== env.webhookSecret) {
    return Response.json({ ok: false }, { status: 401 });
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }
  if (typeof update?.update_id !== 'number') {
    return Response.json({ ok: false }, { status: 400 });
  }

  const claim = await claimUpdate(update.update_id);
  if (claim === 'duplicate') {
    return Response.json({ ok: true });
  }

  after(async () => {
    try {
      await processUpdate(update);
    } catch (error) {
      console.error('Failed to process update', update.update_id, error);
      const chatId = update.message?.chat.id ?? update.callback_query?.message?.chat.id;
      if (chatId) {
        await sendMessage(chatId, 'Произошла ошибка. Попробуйте ещё раз.').catch(() => {});
      }
    }
  });

  return Response.json({ ok: true });
}
