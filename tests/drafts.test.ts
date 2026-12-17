import { describe, expect, it } from 'vitest';
import { applyRevision, type DraftTexts } from '@/lib/drafts';

const CURRENT: DraftTexts = ['первый вариант', 'второй вариант', 'третий вариант'];

describe('applyRevision', () => {
  it('revises only the referenced draft and preserves the other two', () => {
    const next = applyRevision(CURRENT, [{ index: 2, text: 'второй, но без вопроса' }]);
    expect(next).toEqual(['первый вариант', 'второй, но без вопроса', 'третий вариант']);
    // original array must not be mutated
    expect(CURRENT[1]).toBe('второй вариант');
  });

  it('revises multiple referenced drafts', () => {
    const next = applyRevision(CURRENT, [
      { index: 1, text: 'новый первый' },
      { index: 3, text: 'новый третий' },
    ]);
    expect(next).toEqual(['новый первый', 'второй вариант', 'новый третий']);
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
    expect(next).toEqual(['первый вариант', 'z', 'третий вариант']);
  });

  it('returns null when nothing changed', () => {
    expect(applyRevision(CURRENT, [])).toBeNull();
    expect(applyRevision(CURRENT, [{ index: 1, text: 'первый вариант' }])).toBeNull();
    expect(applyRevision(CURRENT, [{ index: 9, text: 'x' }])).toBeNull();
  });
});
