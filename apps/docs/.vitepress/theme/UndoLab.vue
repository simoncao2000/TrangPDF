<script setup lang="ts">
import { computed, shallowRef } from "vue";
import { deletePages, movePages, rotatePages, type Command } from "../../../../packages/core/src/document/commands";
import { execute, isDirty, markSaved, redo, undo, type Step } from "../../../../packages/core/src/document/history";
import { START_STEP, undoGoals } from "../../labs";
import Goals from "./Goals.vue";

// Shallow, because the saved point is found by comparing the command objects themselves.
const steps = shallowRef({ before: START_STEP, now: START_STEP });
const now = computed(() => steps.value.now);
const history = computed(() => now.value.history);
const pages = computed(() => now.value.content.pages);
const goals = computed(() =>
  undoGoals.map(({ text, done }) => ({ text, done: done(steps.value.before, steps.value.now) })),
);

/** @param step The document after an action. @returns Nothing. */
function go(step: Step): void {
  steps.value = { before: now.value, now: step };
}

/** @param command An edit. @returns Nothing. Runs it like the app does. */
function run(command: Command): void {
  go(execute(now.value, command));
}
</script>

<template>
  <div class="lab">
    <ol class="lab-pages">
      <li v-for="page in pages" :key="page.id">
        <span :style="{ transform: `rotate(${page.rotation}deg)` }">{{ page.id }}</span>
      </li>
    </ol>
    <div class="lab-buttons">
      <button type="button" @click="run(rotatePages([pages[0]!.id], 90))">Rotate the first page</button>
      <button type="button" @click="run(movePages(now.content, [pages[0]!.id], pages.length - 1))">
        Move the first page to the end
      </button>
      <button type="button" :disabled="pages.length < 2" @click="run(deletePages(now.content, [pages.at(-1)!.id]))">
        Delete the last page
      </button>
    </div>
    <div class="lab-buttons">
      <button type="button" :disabled="!history.undoStack.length" @click="go(undo(now))">Undo</button>
      <button type="button" :disabled="!history.redoStack.length" @click="go(redo(now))">Redo</button>
      <button type="button" @click="go({ ...now, history: markSaved(history) })">Save</button>
      <button type="button" @click="go(START_STEP)">Start again</button>
    </div>
    <p class="lab-result" aria-live="polite">
      Status: <code>{{ isDirty(history) ? "dirty" : "clean" }}</code>
    </p>
    <div class="lab-stacks">
      <div
        v-for="[name, stack] in [
          ['Undo stack', history.undoStack],
          ['Redo stack', history.redoStack],
        ] as const"
        :key="name"
      >
        <strong>{{ name }}</strong>
        <ol reversed>
          <li v-for="(command, index) in stack.toReversed()" :key="stack.length - index">
            {{ command.label }}<em v-if="command === history.savedTop"> (saved here)</em>
          </li>
        </ol>
        <span v-if="!stack.length">empty</span>
      </div>
    </div>
    <Goals :goals="goals" />
  </div>
</template>
