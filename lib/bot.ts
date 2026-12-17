// Core bot behaviour: turns a Telegram update into database mutations and
// Telegram replies. Runs inside after() in the webhook route.

import { env } from './env';
import {
  answerCallbackQuery,
  editMessageText,
  removeKeyboard,
  sendMessage,
  sendTyping,
  type InlineButton,
  type TelegramMessage,
  type TelegramUpdate,
} from './telegram';
import { encodeRewrite, encodeSelect, encodeSkip, parseCallbackData } from './callbacks';
import { applyRevision, generateDrafts, reviseDrafts, type DraftTexts } from './drafts';
import {
  armFeedback,
  commitRevision,
  consumeFeedback,
  createTopic,
  deleteTopic,
  getActiveTopic,
  getDrafts,
  getTopic,
  insertDrafts,
  selectDraft,
  setDraftsMessageId,
  skipTopic,
} from './topics';
import type { Draft, Topic } from './db';

const START_TEXT = `Привет! Я помогаю превращать мысли в посты для Threads.

Как это работает:
• Пришлите тему или черновую мысль одним сообщением.
• Я предложу три варианта поста — каждый смотрит на идею под своим углом.
• Выберите понравившийся, попросите переписать с комментарием или пропустите тему.

Просто отправьте текст — начнём.`;

const FEEDBACK_PROMPT = 'Напишите, что изменить — например: «Второй хороший, но убери последний вопрос».';
const BUSY_TEXT = 'У вас уже есть активная тема — выберите вариант или нажмите «Пропустить тему», потом пришлите новую.';
const STALE_TEXT = 'Эти варианты уже неактуальны.';

function isAllowedUser(userId: number | undefined): userId is number {
  return userId === env.allowedUserId;
}

// Telegram caps messages at 4096 chars; a pasted "rough thought" can be long,
// so the echoed topic is truncated (the full text stays in the database).
const TOPIC_DISPLAY_LIMIT = 300;

export function formatDraftsMessage(topicText: string, drafts: DraftTexts): string {
  const topic =
    topicText.length > TOPIC_DISPLAY_LIMIT
      ? `${topicText.slice(0, TOPIC_DISPLAY_LIMIT)}…`
      : topicText;
  return `Тема: ${topic}\n\n1. ${drafts[0]}\n\n2. ${drafts[1]}\n\n3. ${drafts[2]}`;
}

export function draftsKeyboard(topicId: string, generation: number): InlineButton[][] {
  return [
    [1, 2, 3].map((position) => ({
      text: `Выбрать ${position}`,
      callback_data: encodeSelect(topicId, generation, position),
    })),
    [
      { text: 'Переписать', callback_data: encodeRewrite(topicId, generation) },
      { text: 'Пропустить тему', callback_data: encodeSkip(topicId, generation) },
    ],
  ];
}

export async function processUpdate(update: TelegramUpdate): Promise<void> {
  if (update.message) {
    await handleMessage(update.message);
  } else if (update.callback_query) {
    await handleCallback(update.callback_query);
  }
}

async function handleMessage(message: TelegramMessage): Promise<void> {
  if (!isAllowedUser(message.from?.id)) return;
  const userId = message.from!.id;
  const chatId = message.chat.id;
  const text = message.text?.trim();
  if (!text) return;

  if (text.startsWith('/')) {
    const command = text.split(/[\s@]/)[0];
    if (command === '/start') {
      await sendMessage(chatId, START_TEXT);
    }
    return; // unknown commands are ignored silently
  }

  const active = await getActiveTopic(userId);
  if (active?.pending_feedback) {
    await handleFeedback(active, text);
    return;
  }
  if (active) {
    await sendMessage(chatId, BUSY_TEXT);
    return;
  }

  await generateForNewTopic(userId, chatId, text);
}

async function generateForNewTopic(userId: number, chatId: number, text: string): Promise<void> {
  let topic: Topic | null = null;
  try {
    topic = await createTopic(userId, chatId, text);
    await sendTyping(chatId);
    const drafts = await generateDrafts(text);
    await insertDrafts(topic.id, 1, drafts);
    const sent = await sendMessage(chatId, formatDraftsMessage(text, drafts), {
      inline_keyboard: draftsKeyboard(topic.id, 1),
    });
    if (sent) await setDraftsMessageId(topic.id, sent.message_id);
  } catch (error) {
    if (topic) await deleteTopic(topic.id).catch(() => {});
    console.error('generateForNewTopic failed:', error);
    // a topic row created before generation must not linger as an empty
    // "active" topic blocking the user — it is rolled back above; a lost race
    // for the single-active-topic index just means the other message won
    const message =
      error instanceof Error && error.message.includes('topics_one_active_per_user')
        ? BUSY_TEXT
        : 'Не удалось сгенерировать варианты. Попробуйте ещё раз чуть позже.';
    await sendMessage(chatId, message);
  }
}

async function handleFeedback(topic: Topic, feedback: string): Promise<void> {
  const chatId = topic.chat_id;
  // consume the flag first — if this text was already handled or the topic
  // changed meanwhile, stop here
  if (!(await consumeFeedback(topic.id))) return;

  try {
    await sendTyping(chatId);
    const current = (await getDrafts(topic.id, topic.generation))
      .sort((a, b) => a.position - b.position)
      .map((d) => d.text) as DraftTexts;
    if (current.length !== 3) throw new Error('missing drafts for current generation');

    const changes = await reviseDrafts(topic.text, current, feedback);
    const next = applyRevision(current, changes);
    if (!next) {
      // feedback was unclear or model changed nothing — re-arm and ask again
      await armFeedback(topic.id, topic.generation);
      await sendMessage(chatId, 'Не понял, что изменить. Уточните, пожалуйста:');
      return;
    }

    const generation = await commitRevision(topic, feedback, next);
    const messageText = formatDraftsMessage(topic.text, next);
    const keyboard = draftsKeyboard(topic.id, generation);
    if (topic.drafts_message_id) {
      try {
        await editMessageText(chatId, topic.drafts_message_id, messageText, keyboard);
        return;
      } catch {
        // fall through — send a fresh message if the old one can't be edited
      }
    }
    const sent = await sendMessage(chatId, messageText, { inline_keyboard: keyboard });
    if (sent) await setDraftsMessageId(topic.id, sent.message_id);
  } catch (error) {
    console.error('handleFeedback failed:', error);
    if (error instanceof Error && error.message === 'topic is no longer active') return;
    await armFeedback(topic.id, topic.generation).catch(() => {});
    await sendMessage(chatId, 'Не удалось обновить варианты. Отправьте комментарий ещё раз.');
  }
}

async function handleCallback(query: NonNullable<TelegramUpdate['callback_query']>): Promise<void> {
  if (!isAllowedUser(query.from?.id)) {
    await answerCallbackQuery(query.id).catch(() => {});
    return;
  }
  const action = parseCallbackData(query.data);
  if (!action) {
    await answerCallbackQuery(query.id).catch(() => {});
    return;
  }
  const topic = await getTopic(action.topicId);
  // stale button: wrong generation or topic already decided
  if (!topic || topic.status !== 'active' || topic.generation !== action.generation) {
    await answerCallbackQuery(query.id, STALE_TEXT);
    return;
  }
  const chatId = topic.chat_id;

  switch (action.type) {
    case 'select': {
      const draft = await selectDraft(topic.id, action.generation, action.position);
      if (!draft) {
        await answerCallbackQuery(query.id, STALE_TEXT);
        return;
      }
      await answerCallbackQuery(query.id, `Выбран вариант ${action.position}`);
      await finalizeDraftsMessage(topic, action.generation, `✅ Выбран вариант ${action.position}`);
      // exact selected text as a standalone message for easy copying
      await sendMessage(chatId, draft.text);
      return;
    }
    case 'rewrite': {
      const armed = await armFeedback(topic.id, action.generation);
      await answerCallbackQuery(query.id, armed ? undefined : STALE_TEXT);
      if (armed) {
        await sendMessage(chatId, FEEDBACK_PROMPT, { force_reply: true });
      }
      return;
    }
    case 'skip': {
      const skipped = await skipTopic(topic.id, action.generation);
      await answerCallbackQuery(query.id, skipped ? 'Тема пропущена' : STALE_TEXT);
      if (skipped) {
        await finalizeDraftsMessage(topic, action.generation, '⏭ Тема пропущена.');
        await sendMessage(chatId, 'Тема пропущена. Пришлите новую, когда будете готовы.');
      }
      return;
    }
  }
}

// Edits the drafts message in place to strip the keyboard and record the
// outcome; silently gives up if the message is gone.
async function finalizeDraftsMessage(topic: Topic, generation: number, footer: string): Promise<void> {
  if (!topic.drafts_message_id) return;
  try {
    const drafts = await getDrafts(topic.id, generation);
    const texts = drafts.sort((a: Draft, b: Draft) => a.position - b.position).map((d) => d.text);
    if (texts.length === 3) {
      await editMessageText(
        topic.chat_id,
        topic.drafts_message_id,
        `${formatDraftsMessage(topic.text, texts as DraftTexts)}\n\n${footer}`,
      );
    } else {
      await removeKeyboard(topic.chat_id, topic.drafts_message_id);
    }
  } catch {
    await removeKeyboard(topic.chat_id, topic.drafts_message_id).catch(() => {});
  }
}
