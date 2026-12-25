import type { Meta, StoryObj } from "@storybook/react-vite";
import { DraftBox } from "./DraftBox";

const meta = { title: "Text Formatting/DraftBox", component: DraftBox } satisfies Meta<typeof DraftBox>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { width: 220, height: 38, children: "An editable line of PDF text" },
};
