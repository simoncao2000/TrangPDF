import type { Question } from "./questions";

const DAY = 24 * 60 * 60 * 1000;
/** Days until a question comes back, by the number of times in a row it was right when it was due. */
const WAIT_DAYS = [0, 1, 7, 30];
const STORAGE_KEY = "trangpdf-docs-review";

/** How a question went the last time that counted. */
export interface Answered {
  streak: number;
  at: number;
}

/** What this reader has answered, by the question's text. A changed question starts fresh. */
export type Answers = Record<string, Answered>;

/** @param last The last answer. @returns The time from which the question should be asked again. */
function dueAt(last: Answered): number {
  return last.at + (WAIT_DAYS[last.streak] ?? 0) * DAY;
}

/**
 * Note an answer. A right answer before the question is due changes nothing: it only shows that it is still fresh.
 * @param last The last answer, if there is one.
 * @param right Whether this answer is right.
 * @param now The current time.
 * @returns What to remember.
 */
export function mark(last: Answered | undefined, right: boolean, now: number): Answered {
  if (!right) return { streak: 0, at: now };
  if (last && now < dueAt(last)) return last;
  return { streak: Math.min((last?.streak ?? 0) + 1, WAIT_DAYS.length - 1), at: now };
}

/**
 * Choose what to ask now, from the pages that the reader has started.
 * @param questions All questions.
 * @param answers What the reader has answered.
 * @param now The current time.
 * @returns The questions that are due, missed ones first and otherwise mixed, and when the next one is due.
 */
export function review<T extends Question>(questions: readonly T[], answers: Answers, now: number) {
  const started = new Set(questions.filter(({ ask }) => answers[ask]).map(({ page }) => page));
  const open = questions.filter(({ page }) => started.has(page));
  const waiting = open.flatMap(({ ask }) => (answers[ask] ? [dueAt(answers[ask])] : []));
  const missed = ({ ask }: T) => (answers[ask]?.streak === 0 ? 0 : 1);
  return {
    due: shuffle(open.filter(({ ask }) => !answers[ask] || dueAt(answers[ask]) <= now)).sort(
      (a, b) => missed(a) - missed(b),
    ),
    next: waiting.length ? Math.min(...waiting) : undefined,
  };
}

/** @param items Any list. @returns The same items in a random order. */
export function shuffle<T>(items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, place: Math.random() }))
    .sort((a, b) => a.place - b.place)
    .map(({ item }) => item);
}

/**
 * Turn the options so that the right one is not always first. The same text gives the same order, because the server
 * and the browser must draw the same page.
 * @param question The question.
 * @param extra Turns it further, so that a later round does not repeat the places.
 * @returns Its options in the order to show.
 */
export function shownOptions({ ask, options }: Question, extra = 0): string[] {
  const turn = [...ask].reduce((sum, letter) => sum + letter.charCodeAt(0), extra) % options.length;
  return [...options.slice(turn), ...options.slice(0, turn)];
}

/** @returns What this reader has answered so far, on this device. */
export function readAnswers(): Answers {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return stored && typeof stored === "object" ? (stored as Answers) : {};
  } catch {
    return {};
  }
}

/** @param answers What to remember on this device. @returns Nothing. Without storage, the quiz still works. */
export function writeAnswers(answers: Answers): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(answers));
  } catch {
    // Storage can be full or switched off.
  }
}
