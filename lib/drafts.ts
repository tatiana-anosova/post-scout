// OpenAI-backed draft generation and revision.
// Prompts are intentionally simple and produce structured JSON that we
// validate manually so the code stays model-agnostic (OPENAI_MODEL env var).

import OpenAI from 'openai';
import { env } from './env';
import { loadStyleGuide } from './style';

export type DraftTexts = [string, string, string];

export interface RevisionChange {
  index: number; // 1-based draft position
  text: string;
}

let openai: OpenAI | null = null;

function getClient(): OpenAI {
  if (!openai) openai = new OpenAI({ apiKey: env.openaiApiKey });
  return openai;
}

const GENERATION_RULES = `Требования:
- Ровно три варианта поста. Каждый раскрывает одну и ту же идею с разной стороны — например наблюдение, мнение, вопрос к читателю.
- Каждый пост — не длиннее 500 символов (лимит Threads).
- Сохраняй смысл исходной мысли пользователя. Не меняй её на противоположную.
- Используй только те факты, личные детали и мнения, которые пользователь написал сам. Никогда не выдумывай личные истории, чтобы пост звучал «живее».
- Ответ — строго JSON вида {"drafts": ["текст 1", "текст 2", "текст 3"]}, без пояснений.`;

async function chatJson(systemPrompt: string, userPrompt: string): Promise<unknown> {
  const completion = await getClient().chat.completions.create({
    model: env.openaiModel,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  });
  const content = completion.choices[0]?.message?.content;
  if (!content) throw new Error('OpenAI returned an empty response');
  return JSON.parse(content);
}

function validDraftText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export async function generateDrafts(topicText: string): Promise<DraftTexts> {
  const system = `Ты — персональный помощник, который превращает мысль пользователя в посты для Threads на русском языке.\n\nСтиль автора:\n${loadStyleGuide()}\n\n${GENERATION_RULES}`;
  const parsed = (await chatJson(system, `Тема или черновая мысль: «${topicText}»`)) as {
    drafts?: unknown;
  };
  const drafts = parsed?.drafts;
  if (!Array.isArray(drafts) || drafts.length !== 3 || !drafts.every(validDraftText)) {
    throw new Error('OpenAI returned malformed drafts');
  }
  return [drafts[0].trim(), drafts[1].trim(), drafts[2].trim()];
}

export async function reviseDrafts(
  topicText: string,
  current: DraftTexts,
  feedback: string,
): Promise<RevisionChange[]> {
  const numbered = current.map((t, i) => `${i + 1}. ${t}`).join('\n\n');
  const system = `Ты — персональный помощник, который редактирует посты для Threads на русском языке.\n\nСтиль автора:\n${loadStyleGuide()}\n\nПравила:
- Пользователь даёт комментарий к текущим трём вариантам поста.
- Если комментарий относится к конкретному варианту (например «второй», «вариант 2», «первый и третий»), измени только эти варианты и оставь остальные без изменений.
- Если комментарий общий и касается всех вариантов — измени все три.
- Сохраняй смысл исходной темы. Не выдумывай факты и личные истории.
- Каждый пост — не длиннее 500 символов.
- Ответ — строго JSON вида {"drafts": [{"index": <1|2|3>, "text": "новый текст"}, ...]} — включай ТОЛЬКО те варианты, которые нужно изменить.`;
  const user = `Тема: «${topicText}»\n\nТекущие варианты:\n${numbered}\n\nКомментарий: «${feedback}»`;
  const parsed = (await chatJson(system, user)) as { drafts?: unknown };
  if (!parsed || !Array.isArray(parsed.drafts)) {
    throw new Error('OpenAI returned malformed revision');
  }
  const changes: RevisionChange[] = [];
  const seen = new Set<number>();
  for (const item of parsed.drafts as Array<{ index?: unknown; text?: unknown }>) {
    const index = Number(item?.index);
    if (!Number.isInteger(index) || index < 1 || index > 3 || seen.has(index)) continue;
    if (!validDraftText(item?.text)) continue;
    seen.add(index);
    changes.push({ index, text: item.text.trim() });
  }
  return changes;
}

// Merge revision changes into the current drafts, producing the texts for the
// next generation. Returns null when nothing usable changed — the caller can
// then ask the user to clarify instead of writing a no-op generation.
export function applyRevision(current: DraftTexts, changes: RevisionChange[]): DraftTexts | null {
  if (changes.length === 0) return null;
  const next: DraftTexts = [...current];
  let changed = false;
  for (const change of changes) {
    const i = change.index - 1;
    if (i < 0 || i > 2) continue;
    if (next[i] !== change.text) {
      next[i] = change.text;
      changed = true;
    }
  }
  return changed ? next : null;
}
