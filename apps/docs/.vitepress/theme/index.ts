import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import "@fontsource-variable/playpen-sans/index.css";
import JoinLab from "./JoinLab.vue";
import Mermaid from "./Mermaid.vue";
import PlaceLab from "./PlaceLab.vue";
import Quiz from "./Quiz.vue";
import Review from "./Review.vue";
import UndoLab from "./UndoLab.vue";
import "./style.css";

export default {
  extends: DefaultTheme,
  /** @param context VitePress's app context. @returns Nothing. Registers the components that pages use. */
  enhanceApp({ app }) {
    const components = { JoinLab, Mermaid, PlaceLab, Quiz, Review, UndoLab };
    for (const [name, component] of Object.entries(components)) app.component(name, component);
  },
} satisfies Theme;
