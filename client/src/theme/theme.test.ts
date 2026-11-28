import { describe, expect, it } from 'vitest';
import { theme } from './theme.ts';

describe('theme', () => {
  it('uses copper as the only accent, at shade 5 (#c66b3d)', () => {
    expect(theme.primaryColor).toBe('copper');
    expect(theme.primaryShade).toBe(5);
    expect(theme.colors?.copper?.[5]).toBe('#c66b3d');
  });
});

describe('brand icon', () => {
  it('favicon tile is the same copper as the --accent token', async () => {
    const { readFileSync } = await import('node:fs');
    const tokens = readFileSync('client/src/theme/tokens.css', 'utf8');
    const accent = tokens.match(/--accent:\s*(#[0-9a-f]{6})/i)?.[1]?.toLowerCase();
    const svg = readFileSync('client/public/favicon.svg', 'utf8');
    const tile = svg.match(/<rect[^>]*fill="(#[0-9a-f]{6})"/i)?.[1]?.toLowerCase();
    expect(accent).toBe('#c66b3d');
    expect(tile).toBe(accent);
  });
});
