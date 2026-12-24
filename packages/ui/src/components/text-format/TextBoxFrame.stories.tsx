import type { Meta, StoryObj } from "@storybook/react-vite";
import { TextBoxFrame } from "./TextBoxFrame";

/** @returns Nothing. */
const ignore = () => {};

const meta = {
  title: "Text Formatting/TextBoxFrame",
  component: TextBoxFrame,
  args: { box: { left: 48, top: 48, width: 180, height: 64 }, resizable: true, onStep: ignore, onReturn: ignore },
  decorators: [
    (Story) => (
      <div className="relative h-48 w-80 border border-paper-line bg-paper">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TextBoxFrame>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Idle: Story = {};
export const Resizing: Story = { args: { box: { left: 48, top: 48, width: 96, height: 96, cursor: "ew-resize" } } };
export const Phone: Story = {
  args: { inflate: 1.3 },
  parameters: { viewport: { defaultViewport: "mobile1" } },
};
export const NarrowOneLine: Story = { args: { box: { left: 120, top: 80, width: 36, height: 16 } } };
export const MoveOnly: Story = { args: { resizable: false } };
