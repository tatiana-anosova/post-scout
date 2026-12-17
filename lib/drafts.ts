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

const GENERATION_RULES = `Requirements:
- Exactly three post variants. Each one approaches the same idea from a different angle — e.g. an observation, an opinion, a question to the reader.
- Each post must be under 500 characters (Threads limit).
- Preserve the meaning of the user's original thought — do not distort or invert it.
- Use only facts, personal details and opinions the user actually provided. Never invent personal stories to make a draft sound authentic.
- Reply strictly as JSON of the form {"drafts": ["text 1", "text 2", "text 3"]} with no extra commentary.`;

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
  const system = `You are a personal writing assistant that turns the user's thoughts into Threads posts.\n\nAuthor's style guide:\n${loadStyleGuide()}\n\n${GENERATION_RULES}`;
  const parsed = (await chatJson(system, `Topic or rough thought: "${topicText}"`)) as {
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
  const system = `You are a personal writing assistant that edits Threads posts.\n\nAuthor's style guide:\n${loadStyleGuide()}\n\nRules:
- The user gives feedback on the current three draft variants.
- If the feedback targets a specific variant (e.g. "the second one", "option 2", "first and third"), change only those variants and leave the rest untouched.
- If the feedback is general and applies to all variants — change all three.
- Preserve the meaning of the original topic. Do not invent facts or personal stories.
- Each post must be under 500 characters.
- Reply strictly as JSON of the form {"drafts": [{"index": <1|2|3>, "text": "new text"}, ...]} — include ONLY the variants that must change.`;
  const user = `Topic: "${topicText}"\n\nCurrent variants:\n${numbered}\n\nFeedback: "${feedback}"`;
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
