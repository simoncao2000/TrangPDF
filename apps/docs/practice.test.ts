import { expect, test } from "bun:test";
import { join } from "node:path";
import { mark, review, shownOptions, type Answers } from "./practice";
import { questions } from "./questions";
import { resolveLink } from "./source-refs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_000 * DAY;
/** @param text Any text. @returns How many words it has. */
const words = (text: string) => text.split(/\s+/).length;

test("no option can be guessed from its length or its place", () => {
  for (const { ask, options } of questions) {
    expect({ ask, words: options.map(words) }).toEqual({ ask, words: options.map(() => words(options[0])) });
    expect(new Set(options).size).toBe(options.length);
  }
  const places = questions.map((question) => shownOptions(question).indexOf(question.options[0]));
  for (const place of [0, 1, 2]) {
    expect(places.filter((found) => found === place).length).toBeGreaterThan(questions.length / 5);
  }
});

test("each page with questions shows its quiz, and each proof is still in the code", async () => {
  expect(new Set(questions.map(({ ask }) => ask)).size).toBe(questions.length);
  for (const page of new Set(questions.map((question) => question.page))) {
    expect(await Bun.file(join(import.meta.dirname, `${page}.md`)).text()).toContain("\n<Quiz />\n");
  }
  const problems = questions.flatMap(({ ask, code }) => {
    const ref = code && resolveLink(join(import.meta.dirname, "index.md"), `../../${code}`);
    return ref && ref.problem ? [`${ask}: ${ref.problem}`] : [];
  });
  expect(problems).toEqual([]);
});

test("a question comes back after one day, a week and a month, and at once when it was missed", () => {
  const first = mark(undefined, true, NOW);
  expect(first).toEqual({ streak: 1, at: NOW });
  expect(mark(first, true, NOW + DAY / 2)).toBe(first);
  const second = mark(first, true, NOW + DAY);
  expect(second).toEqual({ streak: 2, at: NOW + DAY });
  expect(mark(second, true, NOW + 7 * DAY)).toBe(second);
  expect(mark(second, true, NOW + 8 * DAY).streak).toBe(3);
  expect(mark(second, false, NOW + 2 * DAY)).toEqual({ streak: 0, at: NOW + 2 * DAY });
});

test("the review asks only about started pages, and missed questions come first", () => {
  expect(review(questions, {}, NOW)).toEqual({ due: [], next: undefined });
  const [known, missed, fresh] = questions.filter(({ page }) => page === "areas/engine");
  const answers: Answers = { [known!.ask]: mark(undefined, true, NOW), [missed!.ask]: mark(undefined, false, NOW) };
  expect(review(questions, answers, NOW).due).toEqual([missed!, fresh!]);
  const later = review(questions, { ...answers, [missed!.ask]: answers[known!.ask]! }, NOW);
  expect(later).toEqual({ due: [fresh!], next: NOW + DAY });
});
