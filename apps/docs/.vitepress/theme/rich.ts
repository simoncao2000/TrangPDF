import { h, type FunctionalComponent } from "vue";

/** @param props The text. @returns The text, with the parts between backticks as code. */
export const Rich: FunctionalComponent<{ text: string }> = ({ text }) =>
  text.split("`").map((part, index) => (index % 2 ? h("code", part) : part));
Rich.props = ["text"];
