import { describe, it, expect } from 'vitest';
import { validOptionValue, optionShown, isError, type SelectOption, type TextOption } from './types.ts';
import { defaultOptions, GAME_BY_ID } from './registry.ts';

const select: SelectOption = {
  key: 'size',
  label: 'Size',
  type: 'select',
  choices: [
    { value: 4, label: '4' },
    { value: 'big', label: 'Big' },
  ],
  default: 4,
};
const text: TextOption = { key: 'img', label: 'Image', type: 'text', default: 'random', maxLength: 10 };
const patterned: TextOption = { ...text, pattern: '^[a-z]+$' };

describe('validOptionValue', () => {
  it('select: accepts only listed values, with strict equality', () => {
    expect(validOptionValue(select, 4)).toBe(4);
    expect(validOptionValue(select, 'big')).toBe('big');
    expect(validOptionValue(select, '4')).toBeUndefined();
    expect(validOptionValue(select, 5)).toBeUndefined();
    expect(validOptionValue(select, undefined)).toBeUndefined();
  });
  it('text: accepts strings up to maxLength', () => {
    expect(validOptionValue(text, '')).toBe('');
    expect(validOptionValue(text, 'abcdefghij')).toBe('abcdefghij');
    expect(validOptionValue(text, 'abcdefghijk')).toBeUndefined();
  });
  it('text: rejects non-strings', () => {
    expect(validOptionValue(text, 5)).toBeUndefined();
    expect(validOptionValue(text, null)).toBeUndefined();
    expect(validOptionValue(text, ['a'])).toBeUndefined();
  });
  it('text: enforces the pattern when present', () => {
    expect(validOptionValue(patterned, 'abc')).toBe('abc');
    expect(validOptionValue(patterned, 'ab1')).toBeUndefined();
    expect(validOptionValue(patterned, 'ABC')).toBeUndefined();
    // maxLength is checked before the pattern
    expect(validOptionValue(patterned, 'abcdefghijk')).toBeUndefined();
  });
  it('jigsaw image option: random or a safe file name', () => {
    const img = GAME_BY_ID.jigsaw.meta.options!.find((o) => o.key === 'image')!;
    expect(validOptionValue(img, 'random')).toBe('random');
    expect(validOptionValue(img, 'my-pic-1.jpg')).toBe('my-pic-1.jpg');
    expect(validOptionValue(img, '../etc/passwd')).toBeUndefined();
    expect(validOptionValue(img, 'pic.gif')).toBeUndefined();
    expect(validOptionValue(img, 'Pic.png')).toBeUndefined();
  });
});

describe('optionShown', () => {
  it('shown by default', () => {
    expect(optionShown(select, {})).toBe(true);
  });
  it('hidden options are never shown', () => {
    expect(optionShown({ ...text, hidden: true }, {})).toBe(false);
    expect(optionShown({ ...text, hidden: true, showIf: { a: ['x'] } }, { a: 'x' })).toBe(false);
  });
  it('showIf requires every listed option to have an allowed value', () => {
    const o: SelectOption = { ...select, showIf: { board: ['random'], n: [1, 2] } };
    expect(optionShown(o, { board: 'random', n: 2 })).toBe(true);
    expect(optionShown(o, { board: 'random', n: 3 })).toBe(false);
    expect(optionShown(o, { board: 'classic', n: 1 })).toBe(false);
    expect(optionShown(o, { board: 'random' })).toBe(false);
  });
});

describe('isError', () => {
  it('distinguishes errors from outcomes', () => {
    expect(isError({ error: 'nope' })).toBe(true);
    expect(isError({ state: {} })).toBe(false);
    expect(isError({ state: { error: 'inner' } })).toBe(false);
  });
});

describe('defaultOptions', () => {
  it('maps every option key to its default', () => {
    expect(defaultOptions(GAME_BY_ID.dots.meta)).toEqual({ size: 4 });
    expect(defaultOptions(GAME_BY_ID.jigsaw.meta)).toEqual({ pieces: 100, rotation: 'off', image: 'random' });
  });
  it('empty for games without options', () => {
    expect(defaultOptions(GAME_BY_ID.tictactoe.meta)).toEqual({});
  });
});
