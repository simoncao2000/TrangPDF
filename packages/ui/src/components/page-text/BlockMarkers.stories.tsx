import type { BlockItem, TextRun } from "@pdf-editor/core";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { BlockMarkers } from "./BlockMarkers";

const meta = { title: "Page Text/BlockMarkers" } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const PITCH = 16;

/**
 * @param text The marker.
 * @returns A list item that carries it.
 */
function item(text: string): BlockItem {
  const style = { fontSize: 12, bold: false, italic: false, underline: false, color: { r: 0, g: 0, b: 0 } };
  const run: TextRun = { ...style, text, fontFamily: "Helvetica" };
  const marker = { run, x: 4 };
  const lines = { pitch: PITCH, fontSize: 12, spacing: PITCH, source: [] };
  return { runs: [run], firstLeft: 20, restLeft: 20, align: "left", marker, ...lines };
}

const MARKERS = ["1.", "2.", "•"];

export const Default: Story = {
  /** @returns The markers the editor draws beside three list items. */
  render: () => (
    <div className="bg-white relative h-24 w-40">
      <BlockMarkers
        items={new Map(MARKERS.map((text) => [text, item(text)]))}
        pitch={PITCH}
        tops={new Map(MARKERS.map((text, index) => [text, index * PITCH * 1.5]))}
        scale={1.5}
        left={0}
        faceId={(id) => id}
      />
    </div>
  ),
};
