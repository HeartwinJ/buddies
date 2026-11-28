import { describe, expect, it } from 'vitest';
import { theme } from './theme.ts';

describe('theme', () => {
  it('uses copper as the only accent, at shade 5 (#c66b3d)', () => {
    expect(theme.primaryColor).toBe('copper');
    expect(theme.primaryShade).toBe(5);
    expect(theme.colors?.copper?.[5]).toBe('#c66b3d');
  });
});
