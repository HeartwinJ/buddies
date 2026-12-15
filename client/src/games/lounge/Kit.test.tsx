import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MotionGlobalConfig } from 'motion/react';

vi.mock('../../net.ts', async () => (await import('../../test/fakeNet.ts')).fakeNetModule);
const ambience = vi.hoisted(() => vi.fn());
vi.mock('./sfx.ts', () => ({ setLoungeAmbience: ambience }));

import { AmbienceToggle, Banner, Bubble, ChipButton, ChipStack, Shoe, Tray, CountUp, FloatUp, LoungeStage, Plate, Stamp, TableCard, chipsFor, lerp, useLoungeAmbience, useWidth } from './Kit.tsx';
import { fakeNet, makePlayer, makeRoom, resetFakeNet } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';

// happy-dom's Web Animations stub rejects when Motion cancels an animation; tests don't need them.
MotionGlobalConfig.skipAnimations = true;

beforeEach(() => {
  resetFakeNet();
  ambience.mockClear();
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('helpers', () => {
  it('lerp interpolates between points', () => {
    expect(lerp({ x: 0, y: 10 }, { x: 100, y: 30 }, 0.25)).toEqual({ x: 25, y: 15 });
  });

  it('chipsFor breaks an amount into chips, biggest first, capped', () => {
    expect(chipsFor(1631)).toEqual([1000, 500, 100, 25, 5, 1]);
    expect(chipsFor(7, 3)).toEqual([5, 1, 1]);
  });
});

describe('useWidth', () => {
  function Probe() {
    const [ref, w] = useWidth<HTMLDivElement>();
    return (
      <div ref={ref} data-testid="probe">
        {w}
      </div>
    );
  }

  it('reads the width and follows resizes', () => {
    let resize!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          resize = cb;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640);
    const { unmount } = render(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent('640');
    width.mockReturnValue(320);
    act(() => resize());
    expect(screen.getByTestId('probe')).toHaveTextContent('320');
    unmount();
    expect(disconnect).toHaveBeenCalled();
    width.mockRestore();
  });

  it('measures once when ResizeObserver is unavailable', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    render(<Probe />);
    expect(screen.getByTestId('probe')).toHaveTextContent('0');
  });
});

describe('LoungeStage', () => {
  it('scales the design space to fit the width and height', () => {
    const { container, rerender } = render(
      <LoungeStage w={1000} h={600} width={500} maxHeight={1000} label="Table">
        <span>felt</span>
      </LoungeStage>,
    );
    const room = screen.getByRole('region', { name: 'Table' });
    expect(room).toHaveStyle({ height: '300px' });
    expect(container.querySelector('.lg-space')).toHaveStyle({ transform: 'translateX(-50%) scale(0.5)' });
    rerender(
      <LoungeStage w={1000} h={600} width={0} maxHeight={100} label="Table">
        <span>felt</span>
      </LoungeStage>,
    );
    expect(room).toHaveStyle({ height: '600px' });
  });
});

describe('TableCard', () => {
  it('shows the face when up, a back otherwise, and remembers the last face', () => {
    const { rerender, container } = render(<TableCard card="As" at={{ x: 1, y: 2 }} from={{ x: 0, y: 0, r: 10 }} exitTo={{ x: 5, y: 5 }} w={60} glow dim z={3} />);
    expect(screen.getByRole('img', { name: 'ace of spades' })).toHaveClass('lg-card', 'glow', 'dim');
    rerender(<TableCard card="As" at={{ x: 1, y: 2, r: 5 }} w={60} up={false} exitTo={{ x: 5, y: 5, r: 0 }} flip={false} />);
    expect(container.querySelector('.lg-card')).toHaveAttribute('aria-label', 'face-down card');
    rerender(<TableCard card={null} at={{ x: 1, y: 2 }} w={60} />);
    expect(container.querySelector('.lg-card')).toHaveAttribute('aria-label', 'face-down card');
    // The last known face is still drawn under the back.
    expect(container.querySelector('.lg-front [aria-label="ace of spades"]')).not.toBeNull();
  });

  it('a never-seen face-down card has no face', () => {
    const { container } = render(<TableCard card={null} at={{ x: 0, y: 0 }} w={40} />);
    expect(container.querySelector('.lg-front')).toBeEmptyDOMElement();
  });
});

describe('ChipStack', () => {
  it('labels known amounts, hides secret ones, and can be sent away', () => {
    const { rerender, container } = render(<ChipStack amount={1250} at={{ x: 0, y: 0 }} from={{ x: 9, y: 9 }} />);
    expect(screen.getByRole('img', { name: '1,250 chips' })).toHaveTextContent('1,250');
    rerender(<ChipStack amount={null} at={{ x: 0, y: 0 }} ghost />);
    expect(screen.getByRole('img', { name: 'a bet' })).toHaveClass('ghost');
    expect(container.querySelectorAll('.lg-chip')).toHaveLength(3);
    expect(container.querySelector('.lg-amt')).toBeNull();
    rerender(<ChipStack amount={0} at={{ x: 0, y: 0 }} to={{ x: 50, y: 50 }} delay={0.2} />);
    expect(container.querySelector('.lg-amt')).toBeNull();
    rerender(<ChipStack amount={30} at={{ x: 0, y: 0 }} label={false} />);
    expect(container.querySelector('.lg-amt')).toBeNull();
  });
});

describe('CountUp', () => {
  it('counts to a new value after its delay, and jumps when interrupted', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const { container, rerender } = render(<CountUp value={100} delay={200} />);
    expect(container).toHaveTextContent('100');
    rerender(<CountUp value={1100} delay={200} />);
    act(() => vi.advanceTimersByTime(150));
    expect(container).toHaveTextContent(/^100$/);
    act(() => vi.advanceTimersByTime(1000));
    expect(container).toHaveTextContent('1,100');
    rerender(<CountUp value={0} delay={0} />);
    act(() => vi.advanceTimersByTime(50));
    rerender(<CountUp value={5000} delay={0} />);
    // Interrupting jumps to the value that was being counted to first.
    act(() => vi.advanceTimersByTime(2000));
    expect(container).toHaveTextContent('5,000');
  });
});

describe('Plate', () => {
  const room = makeRoom({ players: [makePlayer(1), makePlayer(2, { connected: false })] });

  it('shows name, chips and states; you are "You"', () => {
    const { container, rerender } = render(<Plate room={room} id="p2" at={{ x: 0, y: 0 }} chips={500} out />);
    const plate = container.querySelector('.lg-plate')!;
    expect(plate).toHaveClass('out', 'away');
    expect(plate).toHaveTextContent('Bob');
    expect(plate).toHaveTextContent('500');
    rerender(<Plate room={room} id="p1" at={{ x: 0, y: 0 }} chips={null} me tag="Dealer" />);
    expect(plate).toHaveClass('me');
    expect(plate).toHaveTextContent('You');
    expect(plate).toHaveTextContent('Dealer');
    rerender(<Plate room={room} id="ghost" at={{ x: 0, y: 0 }} chips={null} />);
    expect(container.querySelector('.lg-av')).toHaveTextContent('?');
    expect(container.querySelector('.lg-pchips')).toBeEmptyDOMElement();
  });

  it('draws a draining ring for the active player when there is a turn timer', () => {
    fakeNet.serverNow.mockReturnValue(10_000);
    const { container, rerender } = render(<Plate room={room} id="p1" at={{ x: 0, y: 0 }} chips={1} active clock={{ deadline: 25_000, limit: 30_000 } as never} />);
    expect(container.querySelector('.lg-plate')).toHaveClass('active');
    const ring = container.querySelector('.lg-ring')!;
    expect(ring).toHaveClass('timed');
    expect(ring.querySelector('circle')!.getAttribute('style')).toContain('animation-duration: 15000ms');
    rerender(<Plate room={room} id="p1" at={{ x: 0, y: 0 }} chips={1} active />);
    expect(container.querySelector('.lg-ring')).not.toHaveClass('timed');
    // An expired deadline never goes negative.
    rerender(<Plate room={room} id="p1" at={{ x: 0, y: 0 }} chips={1} active clock={{ deadline: 5_000, limit: 30_000 } as never} />);
    expect(container.querySelector('.lg-ring circle')!.getAttribute('style')).toContain('animation-duration: 0ms');
  });
});

describe('furniture', () => {
  it('places the shoe, the tray and speech bubbles', () => {
    const { container } = render(
      <>
        <Shoe at={{ x: 10, y: 20 }} />
        <Tray at={{ x: 30, y: 40 }} />
        <Bubble at={{ x: 1, y: 2 }} hot>
          Raise!
        </Bubble>
        <Bubble at={{ x: 1, y: 2 }}>Check</Bubble>
      </>,
    );
    expect(container.querySelector('.lg-shoe')).toHaveStyle({ left: '10px', top: '20px' });
    expect(container.querySelectorAll('.lg-tray i')).toHaveLength(12);
    expect(screen.getByText('Raise!')).toHaveClass('lg-bubble', 'hot');
    expect(screen.getByText('Check')).not.toHaveClass('hot');
  });

  it('a chip button adds its value', async () => {
    const onClick = vi.fn();
    const { rerender } = render(<ChipButton value={25} onClick={onClick} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add 25' }));
    expect(onClick).toHaveBeenCalledOnce();
    rerender(<ChipButton value={25} onClick={onClick} disabled />);
    expect(screen.getByRole('button', { name: 'Add 25' })).toBeDisabled();
  });
});

describe('Stamp / FloatUp / Banner', () => {
  it('renders stamps (fresh or not) and floating numbers', () => {
    render(
      <>
        <Stamp at={{ x: 0, y: 0 }} kind="bust" fresh>
          BUST
        </Stamp>
        <Stamp at={{ x: 0, y: 0 }} kind="gold" fresh={false}>
          BLACKJACK
        </Stamp>
        <FloatUp at={{ x: 0, y: 0 }}>+50</FloatUp>
      </>,
    );
    expect(screen.getByText('BUST')).toHaveClass('lg-stamp', 'bust');
    expect(screen.getByText('BLACKJACK')).toHaveClass('gold');
    expect(screen.getByText('+50')).toHaveClass('lg-float');
  });

  it('a banner skips on click or Enter/Space/Escape, but not other keys', async () => {
    const onSkip = vi.fn();
    const { rerender } = render(<Banner spec={{ key: 'a', title: 'Showdown', sub: 'Alice wins', tone: 'gold' }} onSkip={onSkip} />);
    const b = screen.getByRole('button', { name: 'Showdown. Alice wins. Tap to skip.' });
    expect(b).toHaveClass('tone-gold');
    expect(screen.getByText('Alice wins')).toBeInTheDocument();
    await userEvent.click(b);
    for (const key of ['Enter', ' ', 'Escape']) fireEvent.keyDown(b, { key });
    fireEvent.keyDown(b, { key: 'a' });
    expect(onSkip).toHaveBeenCalledTimes(4);
    rerender(<Banner spec={{ key: 'b', title: 'New hand' }} onSkip={onSkip} />);
    expect(screen.getByRole('button', { name: 'New hand. Tap to skip.' })).toHaveClass('tone-cyan');
  });
});

describe('ambience', () => {
  it('plays while active and on, remembers the choice, and stops on unmount', () => {
    const { result, rerender, unmount } = renderHook(({ active }) => useLoungeAmbience(active), { initialProps: { active: true } });
    expect(result.current[0]).toBe(true);
    expect(ambience).toHaveBeenLastCalledWith(true);
    act(() => result.current[1]());
    expect(result.current[0]).toBe(false);
    expect(ambience).toHaveBeenLastCalledWith(false);
    expect(localStorage.getItem('buddies.lounge.ambience')).toBe('0');
    act(() => result.current[1]());
    expect(localStorage.getItem('buddies.lounge.ambience')).toBe('1');
    rerender({ active: false });
    expect(ambience).toHaveBeenLastCalledWith(false);
    rerender({ active: true });
    ambience.mockClear();
    unmount();
    expect(ambience).toHaveBeenCalledWith(false);
  });

  it('starts off when turned off before, and survives storage errors', () => {
    localStorage.setItem('buddies.lounge.ambience', '0');
    expect(renderHook(() => useLoungeAmbience(true)).result.current[0]).toBe(false);
    const denied = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied });
    const { result } = renderHook(() => useLoungeAmbience(true));
    expect(result.current[0]).toBe(true);
    expect(() => act(() => result.current[1]())).not.toThrow();
    expect(result.current[0]).toBe(false);
  });

  it('the toggle reflects and flips the setting', async () => {
    const onToggle = vi.fn();
    const { rerender } = renderWithTheme(<AmbienceToggle on onToggle={onToggle} />);
    await userEvent.click(screen.getByRole('button', { name: 'Lounge music on' }));
    expect(onToggle).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Lounge music on' })).toHaveAttribute('aria-pressed', 'true');
    rerender(<AmbienceToggle on={false} onToggle={onToggle} />);
    expect(screen.getByRole('button', { name: 'Lounge music off' })).toHaveAttribute('aria-pressed', 'false');
  });
});
