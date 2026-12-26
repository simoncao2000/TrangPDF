<script setup lang="ts">
import { useData } from "vitepress";
import { onMounted, ref, useId, watch } from "vue";

const { code } = defineProps<{ code: string }>();
const { isDark } = useData();
const source = decodeURIComponent(code);
const id = `diagram-${useId()}`;
const drawing = ref("");

/** @param name A CSS custom property. @returns Its value in the current appearance. */
function color(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** @returns Nothing. Draws the diagram in the colours of the current appearance. */
async function draw(): Promise<void> {
  const { default: mermaid } = await import("mermaid");
  await document.fonts.ready;
  mermaid.initialize({
    startOnLoad: false,
    theme: "base",
    sequence: { actorMargin: 30 },
    themeVariables: {
      darkMode: isDark.value,
      background: color("--vp-c-bg"),
      primaryColor: color("--vp-c-bg-soft"),
      primaryTextColor: color("--vp-c-text-1"),
      primaryBorderColor: color("--diagram-line"),
      lineColor: color("--diagram-line"),
      edgeLabelBackground: color("--vp-c-bg"),
      noteBkgColor: color("--diagram-note"),
      noteTextColor: color("--vp-c-text-1"),
      noteBorderColor: color("--diagram-line"),
      clusterBkg: color("--vp-c-bg"),
      clusterBorder: color("--vp-c-divider"),
      fontFamily: color("--vp-font-family-base"),
      fontSize: "15px",
    },
  });
  const flowchart = /^\s*(flowchart|graph)\b/.test(source);
  const focus = `\nclassDef focus fill:${color("--diagram-focus")},stroke:none,color:${color("--diagram-on-focus")}`;
  const { svg } = await mermaid.render(id, flowchart ? source + focus : source);
  // A wide drawing shrinks to fit, but only while its text can be read. After that it scrolls.
  drawing.value = svg.replace(/max-width: ([\d.]+)px/, (size, width) => `${size}; min-width: ${width * 0.7}px`);
}

onMounted(draw);
watch(isDark, draw, { flush: "post" });
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- drawn by Mermaid from this repository's own pages -->
  <div v-if="drawing" class="diagram" v-html="drawing" />
  <pre v-else class="diagram-source">{{ source }}</pre>
</template>
