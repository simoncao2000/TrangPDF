import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { menuLabel } from "../../../stories/sample-data";
import { DropdownMenu } from "./DropdownMenu";

const meta = { title: "Primitives/DropdownMenu", component: DropdownMenu } satisfies Meta<typeof DropdownMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    label: "Zoom",
    triggerLabel: "Zoom",
    renderTrigger: menuLabel,
    entries: [
      { value: "fit", label: "Fit page" },
      { value: "actual", label: "Actual size" },
    ],
    value: "fit",
    onSelect: fn(),
  },
};

export const PortaledAction: Story = {
  args: {
    ...Default.args,
    kind: "action",
    portal: true,
    placement: "above-center",
    value: null,
  },
  /** @param context Story controls. @returns After Escape returns focus to the trigger. */
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole("button", { name: "Zoom" });
    await userEvent.click(trigger);
    const menu = within(trigger.ownerDocument.body).getByRole("menu", { name: "Zoom" });
    await expect(within(menu).getByRole("menuitem", { name: "Fit page" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect(trigger).toHaveFocus();
  },
};
