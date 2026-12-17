import { describe, expect, it } from 'vitest';
import { draftsKeyboard, formatDraftsMessage } from '@/lib/bot';
import { parseCallbackData } from '@/lib/callbacks';

const ID = '3f6b2c1a-1234-4abc-8def-9a0b1c2d3e4f';

describe('formatDraftsMessage', () => {
  it('shows the topic and three numbered options', () => {
    const text = formatDraftsMessage('моя тема', ['раз', 'два', 'три']);
    expect(text).toBe('Тема: моя тема\n\n1. раз\n\n2. два\n\n3. три');
  });

  it('truncates an over-long topic so the message fits Telegram limits', () => {
    const text = formatDraftsMessage('а'.repeat(1000), ['раз', 'два', 'три']);
    expect(text.startsWith(`Тема: ${'а'.repeat(300)}…`)).toBe(true);
    expect(text.length).toBeLessThan(4096);
  });
});

describe('draftsKeyboard', () => {
  it('renders the spec layout: 3 select buttons, then rewrite + skip', () => {
    const keyboard = draftsKeyboard(ID, 5);
    expect(keyboard).toHaveLength(2);
    expect(keyboard[0].map((b) => b.text)).toEqual(['Выбрать 1', 'Выбрать 2', 'Выбрать 3']);
    expect(keyboard[1].map((b) => b.text)).toEqual(['Переписать', 'Пропустить тему']);
  });

  it('embeds topic id and generation in every button', () => {
    const keyboard = draftsKeyboard(ID, 5);
    const actions = keyboard.flat().map((b) => parseCallbackData(b.callback_data));
    expect(actions.every((a) => a?.topicId === ID && a.generation === 5)).toBe(true);
    expect(actions[0]).toMatchObject({ type: 'select', position: 1 });
    expect(actions[3]).toMatchObject({ type: 'rewrite' });
    expect(actions[4]).toMatchObject({ type: 'skip' });
  });
});
