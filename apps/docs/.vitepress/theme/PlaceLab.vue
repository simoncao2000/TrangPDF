<script setup lang="ts">
import { computed, reactive } from "vue";
import {
  displayedSize,
  pageFrame,
  pdfRectToScreen,
  pdfToScreen,
  screenToPdf,
} from "../../../../packages/core/src/geometry/coordinates";
import { PAPER, placeGoals, START_PLACE } from "../../labs";
import Goals from "./Goals.vue";

const TURNS = [0, 90, 180, 270] as const;
const STEP = 20;
const place = reactive({ ...START_PLACE });
const paper = { x: 0, y: 0, ...PAPER };
const frame = computed(() => pageFrame({ cropBox: paper, rotation: 0 }, place.rotation, place.zoom));
const size = computed(() => displayedSize(frame.value));
const dot = computed(() => pdfToScreen(place, frame.value));
const zero = computed(() => pdfToScreen({ x: 0, y: 0 }, frame.value));
const goals = computed(() => placeGoals.map(({ text, done }) => ({ text, done: done(place) })));
const lines = computed(() => [
  ...Array.from({ length: PAPER.width / STEP - 1 }, (_, index) => ({ ...paper, x: (index + 1) * STEP, width: 0 })),
  ...Array.from({ length: PAPER.height / STEP - 1 }, (_, index) => ({ ...paper, y: (index + 1) * STEP, height: 0 })),
]);

/** @param event A press on the paper. @returns Nothing. Moves the dot there. */
function press(event: PointerEvent): void {
  const { left, top } = (event.currentTarget as Element).getBoundingClientRect();
  const { x, y } = screenToPdf({ x: event.clientX - left, y: event.clientY - top }, frame.value);
  place.x = Math.min(PAPER.width, Math.max(0, Math.round(x)));
  place.y = Math.min(PAPER.height, Math.max(0, Math.round(y)));
}
</script>

<template>
  <div class="lab">
    <div class="lab-stage">
      <svg class="paper" :width="size.width" :height="size.height" aria-hidden="true" @pointerdown="press">
        <rect
          v-for="(line, index) in lines"
          :key="index"
          :x="pdfRectToScreen(line, frame).left"
          :y="pdfRectToScreen(line, frame).top"
          :width="Math.max(1, pdfRectToScreen(line, frame).width)"
          :height="Math.max(1, pdfRectToScreen(line, frame).height)"
          class="grid"
        />
        <circle :cx="zero.x" :cy="zero.y" r="14" class="zero" />
        <circle :cx="dot.x" :cy="dot.y" r="6" class="dot" />
      </svg>
    </div>
    <p class="lab-result">
      In the PDF: x <strong>{{ place.x }}</strong>, y <strong>{{ place.y }}</strong> points.<br />
      On the screen: x <strong>{{ Math.round(dot.x) }}</strong>, y
      <strong>{{ Math.round(dot.y) }}</strong> pixels.<br />
      The blue corner is the PDF's (0, 0).
    </p>
    <div class="lab-controls">
      <label>PDF x <input v-model.number="place.x" type="range" min="0" :max="PAPER.width" /></label>
      <label>PDF y <input v-model.number="place.y" type="range" min="0" :max="PAPER.height" /></label>
      <label
        >Zoom {{ place.zoom * 100 }}%
        <input v-model.number="place.zoom" type="range" min="0.5" max="1.5" step="0.25" />
      </label>
      <div class="lab-buttons" role="group" aria-label="Turn of the page">
        <button
          v-for="turn in TURNS"
          :key="turn"
          type="button"
          :aria-pressed="place.rotation === turn"
          @click="place.rotation = turn"
        >
          {{ turn }}°
        </button>
      </div>
    </div>
    <Goals :goals="goals" />
  </div>
</template>
