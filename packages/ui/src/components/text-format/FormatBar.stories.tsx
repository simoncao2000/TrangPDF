import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { textStyle } from "../../../stories/sample-data";
import { FormatBar } from "./FormatBar";

const meta = { title: "Text Formatting/FormatBar", component: FormatBar } satisfies Meta<typeof FormatBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { style: textStyle, panel: null, onPanel: fn(), onSize: fn(), onToggle: fn() } };

export const WithTextActions: Story = {
  args: { ...Default.args, actions: { edit: fn(), copy: fn(), remove: fn() } },
};

export const PhoneLight: Story = {
  ...Default,
  globals: { theme: "light", viewport: { value: "phone" } },
};

export const PhoneDark: Story = {
  ...PhoneLight,
  globals: { theme: "dark", viewport: { value: "phone" } },
};

export const PhoneWithParagraph: Story = {
  globals: { theme: "light", viewport: { value: "phone" } },
  args: { ...Default.args, onParagraph: fn() },
};

export const PhoneWithParagraphDark: Story = {
  ...PhoneWithParagraph,
  globals: { theme: "dark", viewport: { value: "phone" } },
};

export const NarrowFormatBar: Story = {
  ...PhoneWithParagraph,
  globals: { theme: "light", viewport: { value: "narrowPhone" } },
};
