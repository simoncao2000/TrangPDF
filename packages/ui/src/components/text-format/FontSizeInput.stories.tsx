import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { FontSizeInput } from "./FontSizeInput";

const meta = { title: "Text Formatting/FontSizeInput", component: FontSizeInput } satisfies Meta<typeof FontSizeInput>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { size: 14 } };

export const Mixed: Story = { args: { size: null } };

export const PhoneDark: Story = {
  args: { size: 14 },
  globals: { theme: "dark", viewport: { value: "phone" } },
};

export const EscapeRestores: Story = {
  args: { size: 14 },
  /**
   * @param context The rendered story.
   * @returns Completion of the typing and restore checks.
   */
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole("textbox", { name: "Font size" });
    await userEvent.click(input);
    await userEvent.keyboard("30");
    await expect(input).toHaveValue("30");
    await userEvent.keyboard("{Escape}");
    await expect(input).toHaveValue("14");
  },
};
