// server/src/hooks.ts: server-only game preparation and the quiz bank registration.
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'buddies-hooks-'));
});

import { PREPARE } from './hooks.ts';
import { prepareJigsaw } from './images.ts';
import { quizBank } from '../../shared/games/quiz.ts';
import { QUIZ_QUESTIONS } from '../../shared/games/quiz-questions.ts';
import { GAME_BY_ID } from '../../shared/games/registry.ts';

describe('hooks', () => {
  it('registers the server-only quiz bank on import', () => {
    expect(quizBank()).toBe(QUIZ_QUESTIONS);
    expect(quizBank().length).toBeGreaterThan(0);
  });

  it('jigsaw is prepared by prepareJigsaw', () => expect(PREPARE.jigsaw).toBe(prepareJigsaw));

  it('every prepare hook belongs to a registered game', () => {
    for (const id of Object.keys(PREPARE)) expect(GAME_BY_ID[id]).toBeDefined();
  });
});
