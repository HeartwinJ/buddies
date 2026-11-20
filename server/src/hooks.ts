import { prepareJigsaw } from './images.ts';
import { setQuizBank } from '../../shared/games/quiz.ts';
import { QUIZ_QUESTIONS } from '../../shared/games/quiz-questions.ts';

// The quiz bank is server-only (kept out of the client bundle so answers can't be looked up).
setQuizBank(QUIZ_QUESTIONS);

export interface PrepareResult {
  /** Options passed to the module's setup() (the room's selected options stay unchanged). */
  options: Record<string, string | number>;
  /** Optional system chat line, e.g. "Using a fallback image". */
  notice?: string;
}

/**
 * Optional server-only async preparation per game id, awaited by room start/rematch before setup()
 * (setup itself is synchronous). Throw an Error to refuse the start with that message.
 */
export const PREPARE: Record<string, (options: Record<string, string | number>) => Promise<PrepareResult>> = {
  jigsaw: prepareJigsaw,
};
