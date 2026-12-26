<script setup lang="ts">
import { useData, withBase } from "vitepress";
import { h, reactive } from "vue";
import { mark, readAnswers, shownOptions, writeAnswers } from "../../practice";
import { data, type ShownQuestion } from "../../questions.data";

// Without `questions`, this is the quiz of the page it stands on. The mixed review passes its own.
const { questions } = defineProps<{ questions?: ShownQuestion[] }>();
const { page } = useData();
const shown = questions ?? data.filter((question) => `${question.page}.md` === page.value.relativePath);
const turn = questions ? Math.floor(Math.random() * 3) : 0;
const picked = reactive<Record<string, string>>({});

/** @param props The text. @returns The text, with the parts between backticks as code. */
const Rich = (props: { text: string }) =>
  props.text.split("`").map((part, index) => (index % 2 ? h("code", part) : part));

/** @param question The question. @param option The chosen option. @returns Nothing. Only the first choice counts. */
function choose({ ask, options }: ShownQuestion, option: string): void {
  if (picked[ask]) return;
  picked[ask] = option;
  const answers = readAnswers();
  writeAnswers({ ...answers, [ask]: mark(answers[ask], option === options[0], Date.now()) });
}

/** @param question The question. @param option One option. @returns How it looks once the question is answered. */
function result({ ask, options }: ShownQuestion, option: string): "right" | "wrong" | undefined {
  if (!picked[ask]) return undefined;
  if (option === options[0]) return "right";
  return option === picked[ask] ? "wrong" : undefined;
}
</script>

<template>
  <div class="quiz">
    <fieldset v-for="question in shown" :key="question.ask">
      <legend><Rich :text="question.ask" /></legend>
      <button
        v-for="option in shownOptions(question, turn)"
        :key="option"
        type="button"
        :class="result(question, option)"
        :aria-pressed="picked[question.ask] === option"
        :aria-disabled="Boolean(picked[question.ask])"
        @click="choose(question, option)"
      >
        <span><Rich :text="option" /></span>
        <span v-if="result(question, option)" aria-hidden="true">{{
          result(question, option) === "right" ? "✓" : "✗"
        }}</span>
      </button>
      <p role="status">
        <template v-if="picked[question.ask]">
          <strong v-if="picked[question.ask] === question.options[0]">Right.</strong>
          <template v-else><strong>Not quite.</strong> The answer is: <Rich :text="question.options[0]" />.</template>
          {{ " " }}<Rich :text="question.why" />
          <template v-if="question.proof"
            >{{ " " }}<a :href="question.proof.url" target="_blank" rel="noreferrer">{{ question.proof.label }}</a>
          </template>
          <template v-if="questions"
            >{{ " " }}Read again: <a :href="withBase(`/${question.page}`)">{{ question.title }}</a>
          </template>
        </template>
      </p>
    </fieldset>
  </div>
</template>
