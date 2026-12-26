import { expect, userEvent } from "storybook/test";
import { PageCanvas } from "../viewer/PageCanvas";
import { AnnotationLayer } from "../annotations/AnnotationLayer";
import { PageViewport } from "../viewer/PageViewport";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorFixture, PageFixture } from "../../../stories/fixtures";
import { PageTextLayer } from "./PageTextLayer";

const meta = { title: "Page Text/PageTextLayer" } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "Click or tap a line to edit it at that point. It grows into free space on its row and wraps there. " +
          "Drag a line to move it. " +
          "To format without opening the editor, Shift-click a line or toggle it with Shift+Space when focused. " +
          "On a phone, hold a line to select it for formatting.",
      },
    },
  },
  /** @returns The component on a sample PDF page. */
  render: () => (
    <EditorFixture sample="text">
      <PageFixture scenario="editText">
        {/** @param page The sample page geometry. @returns The component on the page. */}
        {({ page, zoom, width, height }) => <PageTextLayer page={page} zoom={zoom} width={width} height={height} />}
      </PageFixture>
    </EditorFixture>
  ),
};

export const Paragraphs: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "Lines that clearly belong together share one frame and open as one paragraph. Tables, menus and other " +
          "unclear lines keep a frame each.",
      },
    },
  },
  /** @returns Frames over a two-column paper. */
  render: () => (
    <EditorFixture sample="paragraphs">
      <PageFixture scenario="editText">
        {/** @param sample The sample page and dimensions. @returns Its ink and text frames. */}
        {({ page, zoom, width, height }) => (
          <>
            <PageCanvas
              docId={page.docId}
              pageIndex={page.sourceIndex}
              rotation={page.rotation}
              revision={page.revision}
              hideEditable
              width={width}
              height={height}
              priority={0}
            />
            <PageTextLayer page={page} zoom={zoom} width={width} height={height} />
          </>
        )}
      </PageFixture>
    </EditorFixture>
  ),
};

export const ClickToEditDragToSelect: Story = {
  parameters: {
    docs: { description: { story: "Click a line to edit it, or drag from its edge or center to select text." } },
  },
  /** @returns A Select surface with editable lines and markup on the first line. */
  render: () => (
    <EditorFixture sample="highlighted">
      <PageViewport narrow={false} />
    </EditorFixture>
  ),
};

export const TouchSelect: Story = {
  /** @returns The text layer within its zoomable viewport. */
  render: () => (
    <EditorFixture sample="text">
      <PageViewport narrow />
    </EditorFixture>
  ),
};

export const HighlightedLine: Story = {
  /** @returns An editable first line with a selectable highlight on top. */
  render: () => (
    <EditorFixture sample="highlighted">
      <PageFixture scenario="editText">
        {/** @param sample The sample page and dimensions. @returns Its interactive page layers. */}
        {({ page, zoom, width, height }) => (
          <>
            <PageCanvas
              docId={page.docId}
              pageIndex={page.sourceIndex}
              rotation={page.rotation}
              revision={page.revision}
              hideEditable
              width={width}
              height={height}
              priority={0}
            />
            <PageTextLayer page={page} zoom={zoom} width={width} height={height} />
            <AnnotationLayer page={page} zoom={zoom} width={width} height={height} />
          </>
        )}
      </PageFixture>
    </EditorFixture>
  ),
};

export const PhoneEditTextLight: Story = {
  ...Default,
  globals: { theme: "light", viewport: { value: "phone" } },
};

export const PhoneEditTextDark: Story = {
  ...PhoneEditTextLight,
  globals: { theme: "dark", viewport: { value: "phone" } },
};

export const SelectedRange: Story = {
  ...Default,
  /** @param context The story canvas. @returns Completion of the two-line selection. */
  play: async ({ canvas }) => {
    const lines = await canvas.findAllByRole("button", { name: /^Edit text:/ });
    const [first, second] = lines;
    if (!first || !second) throw new Error("Expected two sample lines");
    await userEvent.keyboard("{Shift>}");
    await userEvent.click(first);
    await expect(canvas.getByRole("button", { name: "Selected text range" })).toBeVisible();
    await expect(canvas.queryByRole("textbox", { name: "Page text" })).not.toBeInTheDocument();
    await userEvent.click(second);
    await userEvent.keyboard("{/Shift}");
    await expect(canvas.getByRole("button", { name: "Selected text range" })).toBeVisible();
  },
};

export const SelectBox: Story = {
  ...ClickToEditDragToSelect,
  parameters: {
    docs: { description: { story: "Drag from empty paper with Select to pick every paragraph the box touches." } },
  },
  /** @param context The story canvas. @returns Completion of a box drawn over the whole page. */
  play: async ({ canvas }) => {
    const [surface] = await canvas.findAllByRole("group", { name: "Page text layer" });
    if (!surface) throw new Error("Expected the Select surface");
    const box = surface.getBoundingClientRect();
    const from = { clientX: box.left + 8, clientY: box.top + 8 };
    const to = { clientX: box.right - 8, clientY: box.bottom - 8 };
    await userEvent.pointer([
      { keys: "[MouseLeft>]", target: surface, coords: from },
      { target: surface, coords: to },
      { keys: "[/MouseLeft]", target: surface, coords: to },
    ]);
    await expect(await canvas.findByRole("button", { name: "Selected text range" })).toBeVisible();
  },
};
