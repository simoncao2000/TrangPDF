<script setup lang="ts">
import { nextTick, onMounted, ref } from "vue";
import { readAnswers, review, shuffle } from "../../practice";
import { data, type ShownQuestion } from "../../questions.data";
import Quiz from "./Quiz.vue";

const ROUND = 10;
const top = ref<HTMLElement>();
const round = ref<ShownQuestion[]>([]);
const rounds = ref(0);
const waiting = ref(0);
const next = ref<number>();

/** @param everything Whether to ask from the whole guide instead of what is due. @returns Nothing. */
function start(everything: boolean): void {
  const { due, next: when } = review(data, readAnswers(), Date.now());
  round.value = (everything ? shuffle(data) : due).slice(0, ROUND);
  waiting.value = due.length;
  next.value = when;
  rounds.value += 1;
}

/** @param everything As in `start`. @returns Completion of the new round, with the reader at its first question. */
async function again(everything: boolean): Promise<void> {
  start(everything);
  await nextTick();
  top.value?.focus();
}

/** @param time A time. @returns The day, such as "Monday, December 28". */
function day(time: number): string {
  return new Date(time).toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" });
}

onMounted(() => start(false));
</script>

<template>
  <div v-if="rounds" class="review">
    <p ref="top" tabindex="-1">
      <template v-if="waiting">Questions that are due: {{ waiting }}.</template>
      <template v-else-if="next">Nothing is due. The next question comes back on {{ day(next) }}.</template>
      <template v-else>You have not answered a quiz yet. Its questions come back here once you have.</template>
    </p>
    <Quiz v-if="round.length" :key="rounds" :questions="round" />
    <p class="review-actions">
      <button v-if="round.length" type="button" @click="again(false)">Show what is still due</button>
      <button type="button" @click="again(true)">Ask me ten from the whole guide</button>
    </p>
  </div>
</template>
