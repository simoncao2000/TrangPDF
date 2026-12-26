<script setup lang="ts">
import { computed, reactive } from "vue";
import { detectTextBlocks } from "../../../../packages/core/src/page-text/text-blocks";
import { joinGoals, paragraph, PLAIN } from "../../labs";
import Goals from "./Goals.vue";

const HEIGHT = 110;
const SHOWN = { width: 340, height: 74 };
const PAD = 4;
const SLIDERS = [
  { name: "distance", label: "Distance to the line above", min: 0.8, max: 2.4, step: 0.1 },
  { name: "edge", label: "Left edge", min: 0, max: 4, step: 0.25 },
  { name: "size", label: "Size", min: 0.7, max: 1.4, step: 0.05 },
] as const;
const TICKS = [
  { name: "font", label: "Another font" },
  { name: "bold", label: "Bold" },
  { name: "color", label: "Another colour" },
  { name: "sentence", label: "Starts with a capital letter" },
] as const;
const last = reactive({ ...PLAIN });
const lines = computed(() => paragraph(last));
const boxes = computed(() => detectTextBlocks(lines.value).map(({ bounds }) => bounds));
const goals = computed(() => joinGoals.map(({ text, done }) => ({ text, done: done(last) })));
</script>

<template>
  <div class="lab">
    <div class="lab-stage">
      <svg class="paper wide" :viewBox="`0 0 ${SHOWN.width} ${SHOWN.height}`" aria-hidden="true">
        <text
          v-for="{ id, text, bounds, fontSize, color, style } in lines"
          :key="id"
          :x="bounds.x"
          :y="HEIGHT - bounds.y - bounds.height * 0.2"
          :font-size="fontSize"
          :font-family="style.family === 'serif' ? 'Georgia, serif' : 'Helvetica, Arial, sans-serif'"
          :font-weight="style.bold ? 700 : 400"
          :fill="`rgb(${color.r} ${color.g} ${color.b})`"
          :textLength="bounds.width"
          lengthAdjust="spacingAndGlyphs"
        >
          {{ text }}
        </text>
        <rect
          v-for="(box, index) in boxes"
          :key="index"
          :x="box.x - PAD"
          :y="HEIGHT - box.y - box.height"
          :width="box.width + 2 * PAD"
          :height="box.height"
          class="frame"
        />
      </svg>
    </div>
    <p class="lab-result" aria-live="polite">
      The app finds <strong>{{ boxes.length === 1 ? "one box" : `${boxes.length} boxes` }}</strong>.
    </p>
    <div class="lab-controls">
      <label v-for="{ name, label, min, max, step } in SLIDERS" :key="name"
        >{{ label }}: {{ name === "size" ? `${Math.round(last.size * 100)}%` : `${last[name]} em` }}
        <input v-model.number="last[name]" type="range" :min="min" :max="max" :step="step" />
      </label>
      <label v-for="{ name, label } in TICKS" :key="name" class="tick">
        <input v-model="last[name]" type="checkbox" />{{ label }}
      </label>
      <div class="lab-buttons">
        <button type="button" @click="Object.assign(last, PLAIN)">Put everything back</button>
      </div>
    </div>
    <Goals :goals="goals" />
  </div>
</template>
