import { describe, expect, it } from 'vitest';
import {
  encodeRewrite,
  encodeSelect,
  encodeSkip,
  parseCallbackData,
} from '@/lib/callbacks';

const ID = '3f6b2c1a-1234-4abc-8def-9a0b1c2d3e4f';

describe('callback data', () => {
  it('round-trips select actions', () => {
    const data = encodeSelect(ID, 7, 2);
    expect(data.length).toBeLessThanOrEqual(64);
    expect(parseCallbackData(data)).toEqual({
      type: 'select',
      topicId: ID,
      generation: 7,
      position: 2,
    });
  });

  it('round-trips rewrite and skip actions', () => {
    expect(parseCallbackData(encodeRewrite(ID, 3))).toEqual({
      type: 'rewrite',
      topicId: ID,
      generation: 3,
    });
    expect(parseCallbackData(encodeSkip(ID, 1))).toEqual({
      type: 'skip',
      topicId: ID,
      generation: 1,
    });
  });

  it('stays within the 64-byte Telegram limit for high generations', () => {
    expect(encodeSelect(ID, 999999, 3).length).toBeLessThanOrEqual(64);
  });

  it.each([
    undefined,
    '',
    'garbage',
    's:not-a-uuid:1:2',
    `s:${ID}:0:2`,
    `s:${ID}:1:4`,
    `s:${ID}:1`,
    `x:${ID}:1`,
    `r:${ID}`,
    `k:${ID}:abc`,
    `s:${ID}:1:2:extra`,
  ])('rejects malformed data: %s', (raw) => {
    expect(parseCallbackData(raw)).toBeNull();
  });
});
