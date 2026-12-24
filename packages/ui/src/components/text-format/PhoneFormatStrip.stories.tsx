import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { textStyle } from "../../../stories/sample-data";
import { PhoneFormatStrip } from "./PhoneFormatStrip";

const meta = { title: "Text Formatting/PhoneFormatStrip", component: PhoneFormatStrip } satisfies Meta<
  typeof PhoneFormatStrip
>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Light: Story = {
  globals: { theme: "light", viewport: { value: "phone" } },
  args: {
    style: { ...textStyle, fontSize: 9.962599754333496 },
    panel: null,
    onChange: fn(),
    onPanel: fn(),
    onDone: fn(),
  },
};

export const Dark: Story = { ...Light, globals: { theme: "dark", viewport: { value: "phone" } } };

export const HalfSize: Story = { ...Light, args: { ...Light.args, style: { ...textStyle, fontSize: 10.5 } } };

export const ParagraphLight: Story = {
  ...Light,
  args: { ...Light.args, onParagraph: fn(), paragraphOpen: true },
};

export const ParagraphDark: Story = {
  ...ParagraphLight,
  globals: { theme: "dark", viewport: { value: "phone" } },
  args: { ...ParagraphLight.args, style: { ...textStyle, fontSize: null } },
};

export const NarrowParagraph: Story = {
  ...ParagraphLight,
  globals: { theme: "light", viewport: { value: "narrowPhone" } },
};
