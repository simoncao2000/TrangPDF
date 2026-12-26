import { unionBounds } from "./line-range";
import { pageFrame, type PageTextObject } from "@pdf-editor/core";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorFixture } from "../../../stories/fixtures";
import { setParagraphControls } from "../../state/paragraph-store";
import { setStyleDraft } from "../text-format/use-text-style";
import { BlockControls } from "./BlockControls";
import { PhoneBlockControls } from "./PhoneBlockControls";
import { ParagraphFrame } from "./ParagraphFrame";

const meta = { title: "Page Text/BlockControls" } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const BLACK = { r: 0, g: 0, b: 0 };
const SIZE = 11;
const PAGE = { x: 0, y: 0, width: 612, height: 220 };
const FRAME = pageFrame({ cropBox: PAGE, rotation: 0 }, 0, 1);
const noop = () => undefined;

/**
 * @param id The line id.
 * @param text What it says.
 * @param baseline The baseline in PDF points.
 * @returns A 11 pt line starting at x = 72.
 */
function line(id: string, text: string, baseline: number): PageTextObject {
  return {
    id,
    text,
    bounds: { x: 72, y: baseline - 2, width: 360, height: 13 },
    fontSize: SIZE,
    color: BLACK,
    style: { family: "sans", bold: false, italic: false },
    runs: [{ text, fontSize: SIZE, bold: false, italic: false, underline: false, color: BLACK }],
  };
}

const LINES = [
  line("a", "Led a six-person crew across 42 intertidal transects,", 150),
  line("b", "logging species counts and tide heights every season.", 136),
] as const;
const RANGE_ID = "story-range";
const SHARED = {
  fontFamily: "Helvetica",
  fontSize: SIZE,
  color: BLACK,
  bold: false,
  italic: false,
  underline: false,
} as const;

/**
 * Seeds the format controls as a selected two-line paragraph would.
 * @param mixed Whether the lines differ in size and weight.
 * @returns Nothing.
 */
function seed(mixed: boolean): void {
  setStyleDraft({
    pageId: "",
    pageText: true,
    text: "",
    blockText: "",
    style: mixed ? { ...SHARED, fontSize: null, bold: null } : SHARED,
    apply: noop,
    focus: noop,
  });
  setParagraphControls({
    owner: "page-1",
    alignment: "left",
    spacing: { lineSpacing: 1.15, before: 0, after: 0 },
    align: noop,
    space: noop,
  });
}

/**
 * @param props Whether to show the phone paragraph controls.
 * @returns The selected block's frame and its format bar.
 */
function Selected({ phone = false }: { readonly phone?: boolean }) {
  return (
    <EditorFixture sample="text" path="/">
      <svg
        width={PAGE.width}
        height={PAGE.height}
        className="bg-white mt-24"
        role="img"
        aria-label="Selected paragraph"
      >
        <ParagraphFrame bounds={unionBounds(LINES)} rangeId={RANGE_ID} text="" frame={FRAME} selected />
        {LINES.map((l, index) => (
          <text key={l.id} x={l.bounds.x} y={PAGE.height - 150 + index * 14} fontSize={SIZE}>
            {l.text}
          </text>
        ))}
      </svg>
      {phone ? (
        <PhoneBlockControls pageId="" revision={0} paragraphOpenByDefault onDone={noop} />
      ) : (
        <BlockControls
          paragraphId={RANGE_ID}
          pageId=""
          revision={0}
          actions={{ edit: noop, copy: noop, remove: noop }}
        />
      )}
    </EditorFixture>
  );
}

export const SelectedBlock: Story = {
  beforeEach: () => seed(false),
  /** @returns The selected block and its floating bar. */
  render: () => <Selected />,
};

export const MixedStyles: Story = {
  beforeEach: () => seed(true),
  /** @returns The selected block and its floating bar. */
  render: () => <Selected />,
};

export const PhoneParagraphLight: Story = {
  globals: { theme: "light", viewport: { value: "phone" } },
  beforeEach: () => seed(false),
  /** @returns The docked format strip and paragraph options. */
  render: () => <Selected phone />,
};

export const PhoneParagraphDark: Story = {
  ...PhoneParagraphLight,
  globals: { theme: "dark", viewport: { value: "phone" } },
  beforeEach: () => seed(true),
};
