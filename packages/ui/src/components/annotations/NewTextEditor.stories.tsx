import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { EditorFixture, PageFixture } from "../../../stories/fixtures";
import { NewTextEditor } from "./NewTextEditor";

const meta = { title: "Annotations/NewTextEditor" } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  parameters: {
    docs: {
      description: { story: "A new text before its first letter. The frame shows where the first line will be." },
    },
  },
  /** @returns The component on a sample PDF page. */
  render: () => (
    <EditorFixture sample="text">
      <PageFixture>
        {/** @param page The sample page geometry. @returns The component on the page. */}
        {({ page, frame }) => (
          <NewTextEditor pageId={page.id} revision={page.revision} at={{ x: 50, y: 65 }} frame={frame} onDone={fn()} />
        )}
      </PageFixture>
    </EditorFixture>
  ),
};

export const Typed: Story = {
  ...Default,
  parameters: {
    docs: {
      description: {
        story:
          "The frame wraps the letters, and long text wraps before the edge of the page. Enter starts a paragraph.",
      },
    },
  },
  /** @param context The story interactions. @returns After typing two paragraphs. */
  play: async ({ canvasElement, userEvent }) => {
    const editor = await within(canvasElement).findByRole("textbox", { name: "New text" });
    await userEvent.type(editor, "Low tide is at noon today.{Enter}Bring a jacket.");
    await expect(editor.querySelectorAll("p")).toHaveLength(2);
  },
};

export const PhoneDark: Story = {
  ...Default,
  globals: { theme: "dark", viewport: { value: "phone" } },
};
