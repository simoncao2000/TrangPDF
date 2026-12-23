import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ParagraphControlState } from "../../state/paragraph-store";
import { ParagraphSection, ParagraphSheet } from "./ParagraphControls";

const meta = { title: "Text Formatting/ParagraphControls" } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => undefined;
const SECTION_WIDTH = "w-72";
const SAMPLE: ParagraphControlState = {
  owner: "page-1",
  alignment: "left",
  spacing: { lineSpacing: 1.15, before: 0, after: 6 },
  align: noop,
  space: noop,
};
const MIXED: ParagraphControlState = {
  ...SAMPLE,
  alignment: null,
  spacing: { lineSpacing: null, before: 0, after: 0 },
};

export const Section: Story = {
  /** @returns The wide Properties section. */
  render: () => (
    <div className={`${SECTION_WIDTH} bg-surface p-4`}>
      <ParagraphSection value={SAMPLE} />
    </div>
  ),
};

export const SectionWithLines: Story = {
  /** @returns The section when the selected lines can be grouped or taken apart by hand. */
  render: () => (
    <div className={`${SECTION_WIDTH} bg-surface p-4`}>
      <ParagraphSection value={{ ...SAMPLE, merge: noop, split: noop }} />
    </div>
  ),
};

export const SectionMixed: Story = {
  /** @returns The section when lines differ. */
  render: () => (
    <div className={`${SECTION_WIDTH} bg-surface p-4`}>
      <ParagraphSection value={MIXED} />
    </div>
  ),
};

export const PhoneSheet: Story = {
  globals: { theme: "light", viewport: { value: "phone" } },
  /** @returns The phone's paragraph sheet. */
  render: () => (
    <div className="grid h-96 content-end">
      <ParagraphSheet compact value={SAMPLE} onClose={noop} />
    </div>
  ),
};

export const PhoneSheetWithLines: Story = {
  globals: { theme: "light", viewport: { value: "phone" } },
  /** @returns The phone's sheet with Merge lines and Split lines. */
  render: () => (
    <div className="grid h-96 content-end">
      <ParagraphSheet compact value={{ ...SAMPLE, merge: noop, split: noop }} onClose={noop} />
    </div>
  ),
};

export const PhoneSheetDark: Story = {
  ...PhoneSheet,
  globals: { theme: "dark", viewport: { value: "phone" } },
};

export const NarrowPhoneSheet: Story = {
  ...PhoneSheet,
  globals: { theme: "light", viewport: { value: "narrowPhone" } },
};

export const WideSheet: Story = {
  globals: { theme: "light", viewport: { value: "desktop" } },
  /** @returns The non-compact paragraph sheet, as the page text block controls render it. */
  render: () => (
    <div className="grid w-96">
      <ParagraphSheet value={SAMPLE} onClose={noop} />
    </div>
  ),
};
