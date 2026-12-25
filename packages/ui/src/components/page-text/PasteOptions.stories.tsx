import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import { PasteOptions } from "./PasteOptions";
import type { PasteMode } from "./use-paste";

const meta = { title: "Page Text/PasteOptions" } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** @returns The choices, holding the one that was pressed. */
function Choices() {
  const [mode, setMode] = useState<PasteMode>("source");
  return <PasteOptions mode={mode} choose={setMode} />;
}

export const Default: Story = {
  /** @returns The choices after a paste. */
  render: () => <Choices />,
  /** @param context The rendered story. @returns Once another look is chosen. */
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByRole("button", { name: "Keep formatting" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(canvas.getByRole("button", { name: "Match document" }));
    await expect(canvas.getByRole("button", { name: "Match document" })).toHaveAttribute("aria-pressed", "true");
    await expect(canvas.getByRole("button", { name: "Keep formatting" })).toHaveAttribute("aria-pressed", "false");
  },
};

export const PhoneLight: Story = { ...Default, globals: { theme: "light", viewport: { value: "phone" } } };

export const PhoneDark: Story = { ...Default, globals: { theme: "dark", viewport: { value: "phone" } } };

export const NarrowPhone: Story = { ...Default, globals: { theme: "light", viewport: { value: "narrowPhone" } } };
