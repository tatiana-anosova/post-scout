import { describe, expect, it } from 'vitest';
import { applyRevision, type DraftTexts } from '@/lib/drafts';

const CURRENT: DraftTexts = ['first draft', 'second draft', 'third draft'];

describe('applyRevision', () => {
  it('revises only the referenced draft and preserves the other two', () => {
    const next = applyRevision(CURRENT, [{ index: 2, text: 'second, without the question' }]);
    expect(next).toEqual(['first draft', 'second, without the question', 'third draft']);
    // original array must not be mutated
    expect(CURRENT[1]).toBe('second draft');
  });

  it('revises multiple referenced drafts', () => {
    const next = applyRevision(CURRENT, [
      { index: 1, text: 'new first' },
      { index: 3, text: 'new third' },
    ]);
    expect(next).toEqual(['new first', 'second draft', 'new third']);
  });

  it('revises all three on general feedback', () => {
    const next = applyRevision(CURRENT, [
      { index: 1, text: 'a' },
      { index: 2, text: 'b' },
      { index: 3, text: 'c' },
    ]);
    expect(next).toEqual(['a', 'b', 'c']);
  });

  it('ignores out-of-range indices', () => {
    const next = applyRevision(CURRENT, [
      { index: 0, text: 'x' },
      { index: 4, text: 'y' },
      { index: 2, text: 'z' },
    ]);
    expect(next).toEqual(['first draft', 'z', 'third draft']);
  });

  it('returns null when nothing changed', () => {
    expect(applyRevision(CURRENT, [])).toBeNull();
    expect(applyRevision(CURRENT, [{ index: 1, text: 'first draft' }])).toBeNull();
    expect(applyRevision(CURRENT, [{ index: 9, text: 'x' }])).toBeNull();
  });
});
