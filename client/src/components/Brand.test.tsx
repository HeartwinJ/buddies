import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Brand, BrandMark } from './Brand.tsx';

describe('Brand', () => {
  it('shows the mark and the word by default', () => {
    const { container } = render(<Brand />);
    expect(container.querySelector('svg.brand-mark')).toHaveAttribute('width', '28');
    expect(container).toHaveTextContent('Buddies');
  });

  it('word={false} shows only the mark, at the given size', () => {
    const { container } = render(<Brand word={false} size={40} />);
    expect(container).not.toHaveTextContent('Buddies');
    expect(container.querySelector('svg')).toHaveAttribute('height', '40');
  });

  it('the mark is decorative (aria-hidden)', () => {
    const { container } = render(<BrandMark size={44} />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('aria-hidden');
    expect(svg).toHaveAttribute('width', '44');
  });
});
