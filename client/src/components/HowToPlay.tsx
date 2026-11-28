import { useState } from 'react';
import { ActionIcon, Button, Modal, Tooltip } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconHelpCircle } from '@tabler/icons-react';
import { GAME_BY_ID } from '../../../shared/games/registry.ts';
import { HOW_TO } from '../games/howto.ts';
import './howto.css';

/** A "How to play" button that opens the game's instructions in a modal dialog. */
export function HowToButton({ gameId, compact = false }: { gameId: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!HOW_TO[gameId]) return null;
  return (
    <>
      {compact ? (
        <Tooltip label="How to play" withArrow>
          <ActionIcon variant="subtle" color="gray" size={36} onClick={() => setOpen(true)} aria-label="How to play">
            <IconHelpCircle size={20} />
          </ActionIcon>
        </Tooltip>
      ) : (
        <Button variant="subtle" color="gray" className="howto-btn" aria-label="How to play" onClick={() => setOpen(true)} leftSection={<IconHelpCircle size={18} />}>
          How to play
        </Button>
      )}
      <HowToDialog gameId={gameId} opened={open} onClose={() => setOpen(false)} />
    </>
  );
}

function HowToDialog({ gameId, opened, onClose }: { gameId: string; opened: boolean; onClose: () => void }) {
  const meta = GAME_BY_ID[gameId]?.meta;
  const h = HOW_TO[gameId];
  // Phones: a bottom sheet instead of a centred dialog.
  const phone = useMediaQuery('(max-width: 520px)') ?? false;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      centered={!phone}
      radius="xl"
      size={560}
      zIndex={400}
      classNames={{ content: 'howto', inner: phone ? 'howto-inner-sheet' : undefined, body: 'howto-body-wrap', header: 'howto-head' }}
      transitionProps={phone ? { transition: 'slide-up' } : undefined}
      title={
        <span className="howto-title">
          <span className="howto-icon" aria-hidden>
            {meta?.icon}
          </span>
          <span>
            <span className="howto-kicker">How to play</span>
            <span id="howto-title" className="howto-name">
              {meta?.name}
            </span>
          </span>
        </span>
      }
    >
      <div className="howto-body">
        <p className="howto-goal">
          <strong>Goal:</strong> {h.goal}
        </p>
        <ol className="howto-steps">
          {h.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
        {h.tips && h.tips.length > 0 && (
          <>
            <h3>Good to know</h3>
            <ul className="howto-tips">
              {h.tips.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      <footer className="howto-foot">
        <Button onClick={onClose} data-autofocus>
          Got it
        </Button>
      </footer>
    </Modal>
  );
}
