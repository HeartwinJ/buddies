import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CardHand, CardPile, CardRow, HandCount, PlayingCard, cardName } from './Cards.tsx';
import { Prompt, Seat, TableLog } from './Table.tsx';
import { makePlayer, makeRoom } from '../../test/fakeNet.ts';
import { JOKER_BLACK, JOKER_RED } from '../../../../shared/games/cards.ts';

describe('cardName', () => {
  it('names normal cards and both jokers', () => {
    expect(cardName('As')).toBe('ace of spades');
    expect(cardName(JOKER_RED)).toBe('red joker');
    expect(cardName(JOKER_BLACK)).toBe('black joker');
  });
});

describe('PlayingCard', () => {
  it('renders a face, a court card, a joker and a face-down card', () => {
    const { container } = render(
      <>
        <PlayingCard card="Kh" />
        <PlayingCard card="7c" />
        <PlayingCard card={JOKER_RED} />
        <PlayingCard card={null} />
      </>,
    );
    expect(screen.getByRole('img', { name: 'king of hearts' })).toHaveClass('pc-face', 'red');
    expect(screen.getByRole('img', { name: 'seven of clubs' })).toHaveClass('black');
    expect(screen.getByRole('img', { name: 'red joker' })).toHaveTextContent('JOKER');
    expect(screen.getByRole('img', { name: 'face-down card' })).toHaveClass('pc-back');
    expect(container.querySelector('.pc-center.court')).not.toBeNull();
  });

  it('is a pressable button when clickable', async () => {
    const onClick = vi.fn();
    render(<PlayingCard card="Ad" onClick={onClick} selected title="Pick me" />);
    const btn = screen.getByRole('button', { name: 'Pick me' });
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('CardHand', () => {
  it('toggles playable cards and dims the rest', async () => {
    const onToggle = vi.fn();
    render(<CardHand cards={['As', '2c', '3d']} selected={['As']} fresh={['3d']} playable={(c) => c !== '2c'} onToggle={onToggle} fan={false} />);
    const group = screen.getByRole('group', { name: 'Your hand' });
    expect(group).toHaveClass('interactive');
    expect(screen.getByRole('button', { name: 'two of clubs' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'three of diamonds' })).toHaveClass('fresh');
    await userEvent.click(screen.getByRole('button', { name: 'ace of spades' }));
    expect(onToggle).toHaveBeenCalledWith('As');
  });

  it('shows an empty hand and read-only cards', () => {
    const { rerender } = render(<CardHand cards={[]} label="Theirs" />);
    expect(screen.getByText('No cards')).toBeInTheDocument();
    rerender(<CardHand cards={['Qs']} label="Theirs" />);
    expect(screen.getByRole('img', { name: 'queen of spades' })).toBeInTheDocument();
    expect(screen.queryByText('No cards')).toBeNull();
  });
});

describe('CardPile', () => {
  it('renders a clickable stock with layered backs', async () => {
    const onClick = vi.fn();
    const { container } = render(<CardPile count={10} label="Stock" onClick={onClick} highlight />);
    expect(container.querySelectorAll('.pc-pile-layer')).toHaveLength(3);
    const btn = screen.getByRole('button', { name: /Stock/ });
    expect(btn).toHaveClass('hl');
    expect(btn).toHaveTextContent('10');
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('shows the top card of a discard pile and an empty slot when empty', () => {
    const { container, rerender } = render(<CardPile count={1} label="Discard" top="Th" />);
    expect(screen.getByRole('img', { name: 'ten of hearts' })).toBeInTheDocument();
    expect(container.querySelector('.pc-pile-layer')).toBeNull();
    rerender(<CardPile count={0} label="Discard" />);
    expect(container.querySelector('.pc-empty')).not.toBeNull();
    expect(container.querySelector('.pc-pile')).not.toHaveClass('hl');
  });
});

describe('HandCount / CardRow', () => {
  it('caps the mini backs at five and pluralises', () => {
    const { container, rerender } = render(<HandCount count={8} />);
    expect(screen.getByLabelText('8 cards')).toBeInTheDocument();
    expect(container.querySelectorAll('.pc-mini')).toHaveLength(5);
    rerender(<HandCount count={1} />);
    expect(screen.getByLabelText('1 card')).toBeInTheDocument();
  });

  it('renders a row of cards, tight unless overlap is off', () => {
    const { container, rerender } = render(<CardRow cards={['As', 'Ks']} fresh />);
    expect(container.querySelector('.pc-row')).toHaveClass('tight');
    expect(screen.getAllByRole('img')).toHaveLength(2);
    rerender(<CardRow cards={['As']} overlap={false} className="x" />);
    expect(container.querySelector('.pc-row')).not.toHaveClass('tight');
    expect(container.querySelector('.pc-row')).toHaveClass('x');
  });
});

describe('Table furniture', () => {
  const room = makeRoom({ players: [makePlayer(1), makePlayer(2, { connected: false })] });

  it('renders a static seat with your marker, tag and extras', () => {
    const { container } = render(
      <Seat room={room} id="p1" active out tag="dealer">
        <span>chips</span>
      </Seat>,
    );
    const seat = container.querySelector('.ct-seat')!;
    expect(seat.tagName).toBe('DIV');
    expect(seat).toHaveClass('active', 'out');
    expect(seat).toHaveTextContent('Alice (you)');
    expect(screen.getByText('dealer')).toHaveClass('ct-tag');
    expect(screen.getByText('chips')).toBeInTheDocument();
    expect(container.querySelector('.ct-av')).toHaveTextContent('A');
  });

  it('renders a clickable seat for an away player and an unknown id', async () => {
    const onClick = vi.fn();
    const { container, rerender } = render(<Seat room={room} id="p2" selected onClick={onClick} />);
    const btn = screen.getByRole('button', { name: /Bob/ });
    expect(btn).toHaveClass('sel', 'away', 'clickable');
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(btn).not.toHaveTextContent('(you)');
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledOnce();
    rerender(<Seat room={room} id="ghost" onClick={onClick} disabled />);
    expect(screen.getByRole('button', { name: /\?/ })).toBeDisabled();
    rerender(<Seat room={{ ...room, players: [makePlayer(1, { name: '  ' })] }} id="p1" />);
    expect(container.querySelector('.ct-av')).toHaveTextContent('?');
  });

  it('shows the last few log lines, marking the latest', () => {
    const lines = [1, 2, 3, 4, 5, 6].map((k) => ({ key: k, text: `line ${k}` }));
    const { rerender } = render(<TableLog lines={lines} />);
    expect(screen.queryByText('line 2')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(screen.getByText('line 6')).toHaveClass('latest');
    expect(screen.getByText('line 3')).not.toHaveClass('latest');
    rerender(<TableLog lines={lines} max={2} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('marks your own prompt', () => {
    const { container, rerender } = render(<Prompt mine>Your turn</Prompt>);
    expect(container.firstChild).toHaveClass('ct-prompt', 'mine');
    rerender(<Prompt>Waiting</Prompt>);
    expect(container.firstChild).not.toHaveClass('mine');
  });
});
