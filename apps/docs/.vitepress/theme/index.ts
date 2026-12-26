import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import "@fontsource-variable/playpen-sans/index.css";
import Mermaid from "./Mermaid.vue";
import Quiz from "./Quiz.vue";
import Review from "./Review.vue";
import "./style.css";

export default {
  extends: DefaultTheme,
  /** @param context VitePress's app context. @returns Nothing. Registers the components that pages use. */
  enhanceApp({ app }) {
    app.component("Mermaid", Mermaid).component("Quiz", Quiz).component("Review", Review);
  },
} satisfies Theme;
