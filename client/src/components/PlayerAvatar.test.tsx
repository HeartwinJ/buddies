import { describe, expect, it } from 'vitest';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { renderWithTheme } from '../test/render.tsx';

describe('PlayerAvatar', () => {
  it('shows the upper-cased first letter of the trimmed name', () => {
    const { container } = renderWithTheme(<PlayerAvatar name="  sam" color="#c66b3d" />);
    expect(container.querySelector('.pavatar')).toHaveTextContent(/^S$/);
  });

  it('falls back to ? for a blank name', () => {
    const { container } = renderWithTheme(<PlayerAvatar name="   " color="#c66b3d" />);
    expect(container.querySelector('.pavatar')).toHaveTextContent(/^\?$/);
  });

  it('online=true shows the presence dot; online=false marks it away; omitted shows neither', () => {
    const on = renderWithTheme(<PlayerAvatar name="A" color="red" online />);
    expect(on.container.querySelector('.pavatar-dot')).toBeInTheDocument();
    expect(on.container.querySelector('.pavatar')).not.toHaveClass('away');
    on.unmount();

    const off = renderWithTheme(<PlayerAvatar name="A" color="red" online={false} />);
    expect(off.container.querySelector('.pavatar-dot')).not.toBeInTheDocument();
    expect(off.container.querySelector('.pavatar')).toHaveClass('away');
    off.unmount();

    const none = renderWithTheme(<PlayerAvatar name="A" color="red" className="stacked" />);
    expect(none.container.querySelector('.pavatar-dot')).not.toBeInTheDocument();
    expect(none.container.querySelector('.pavatar')).toHaveClass('stacked');
    expect(none.container.querySelector('.pavatar')).not.toHaveClass('away');
  });
});
