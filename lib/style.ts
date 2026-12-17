// Loads the editable writing-style guide that is injected into the OpenAI
// system prompt. Read on every generation so edits take effect immediately
// without a redeploy.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export function loadStyleGuide(): string {
  const file = path.join(process.cwd(), 'prompts', 'writing-style.md');
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return 'Posts are written in Russian. Conversational tone, short sentences, concrete observations.';
  }
}
