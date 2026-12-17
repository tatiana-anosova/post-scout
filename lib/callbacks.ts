// Telegram callback_data is limited to 64 bytes, so we use a compact format:
//   s:<topicId>:<generation>:<position>   -> select draft
//   r:<topicId>:<generation>              -> request rewrite (await feedback)
//   k:<topicId>:<generation>              -> skip topic
// The generation is embedded so buttons rendered for older drafts are
// recognised as stale and cannot act on newer state.

export type CallbackAction =
  | { type: 'select'; topicId: string; generation: number; position: number }
  | { type: 'rewrite'; topicId: string; generation: number }
  | { type: 'skip'; topicId: string; generation: number };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeSelect(topicId: string, generation: number, position: number): string {
  const data = `s:${topicId}:${generation}:${position}`;
  if (data.length > 64) throw new Error('callback_data exceeds 64 bytes');
  return data;
}

export function encodeRewrite(topicId: string, generation: number): string {
  return `r:${topicId}:${generation}`;
}

export function encodeSkip(topicId: string, generation: number): string {
  return `k:${topicId}:${generation}`;
}

export function parseCallbackData(raw: string | undefined): CallbackAction | null {
  if (!raw) return null;
  const parts = raw.split(':');
  const [kind, topicId, genRaw, posRaw] = parts;
  if (!topicId || !UUID_RE.test(topicId)) return null;
  const generation = Number(genRaw);
  if (!Number.isInteger(generation) || generation < 1) return null;

  switch (kind) {
    case 's': {
      const position = Number(posRaw);
      if (parts.length !== 4 || !Number.isInteger(position) || position < 1 || position > 3) {
        return null;
      }
      return { type: 'select', topicId, generation, position };
    }
    case 'r':
      if (parts.length !== 3) return null;
      return { type: 'rewrite', topicId, generation };
    case 'k':
      if (parts.length !== 3) return null;
      return { type: 'skip', topicId, generation };
    default:
      return null;
  }
}
