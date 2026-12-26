<script setup lang="ts">
import { reactive, watch } from "vue";
import { Rich } from "./rich";

/** What a lab asks for, and whether it is so right now. A goal that was reached once stays reached. */
const { goals } = defineProps<{ goals: { text: string; done: boolean }[] }>();
const reached = reactive(new Set<string>());
watch(
  () => goals,
  () => goals.filter(({ done }) => done).forEach(({ text }) => reached.add(text)),
  { immediate: true },
);
</script>

<template>
  <ul class="lab-goals">
    <li v-for="{ text } in goals" :key="text" :class="{ reached: reached.has(text) }">
      <span aria-hidden="true">{{ reached.has(text) ? "✓" : "○" }}</span>
      <span><Rich :text="text" /></span>
    </li>
  </ul>
  <p role="status">{{ reached.size }} of {{ goals.length }} goals reached.</p>
</template>
