import { join } from "node:path";
import { questions, type Question } from "./questions";
import { githubUrl, pageTitle, resolveLink } from "./source-refs";

/** A question as the site shows it, with its links worked out at build time. */
export interface ShownQuestion extends Question {
  title: string;
  proof?: { url: string; label: string };
}

export declare const data: ShownQuestion[];

export default {
  watch: ["./questions.ts"],
  /** @returns Every question with the title of its page and the current line of its proof. */
  load(): ShownQuestion[] {
    return questions.map((question) => {
      const title = pageTitle(question.page);
      const ref = question.code && resolveLink(join(import.meta.dirname, "index.md"), `../../${question.code}`);
      if (!ref) return { ...question, title };
      const label = `${ref.path.split("/").at(-1)}${ref.line ? `:${ref.line}` : ""}`;
      return { ...question, title, proof: { url: githubUrl(ref), label } };
    });
  },
};
