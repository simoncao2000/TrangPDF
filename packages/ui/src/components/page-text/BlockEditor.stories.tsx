import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { EditorFixture, PageFixture, TextObjectFixture } from "../../../stories/fixtures";
import { PageCanvas } from "../viewer/PageCanvas";
import { BlockEditor } from "./BlockEditor";
import { joinUnits, textUnits } from "./text-units";

const meta = { title: "Page Text/BlockEditor" } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const DETECTED = { apart: new Set<string>(), joined: [] };

export const Default: Story = {
  parameters: {
    docs: {
      description: {
        story:
          "The first paragraph of a paper, open for editing. Nothing moves until you type; then the paragraph rewraps " +
          "from the edited line down.",
      },
    },
  },
  /** @returns An open paragraph over the page's own ink. */
  render: () => (
    <EditorFixture sample="paragraphs">
      <PageFixture>
        {/** @param sample The sample page geometry. @returns The page with its first paragraph open. */}
        {({ page, frame, width, height }) => (
          <>
            <PageCanvas
              docId={page.docId}
              pageIndex={page.sourceIndex}
              rotation={page.rotation}
              revision={page.revision}
              width={width}
              height={height}
              priority={0}
            />
            <TextObjectFixture pageId={page.id}>
              {(_, objects) => {
                const block = textUnits(objects, DETECTED).find((unit) => unit.block)?.block;
                if (!block) return <p role="alert">The sample has no paragraph.</p>;
                const at = { pageId: page.id, revision: page.revision, frame };
                return <BlockEditor {...at} block={block} objects={objects} onDone={fn()} />;
              }}
            </TextObjectFixture>
          </>
        )}
      </PageFixture>
    </EditorFixture>
  ),
};

export const Typed: Story = {
  ...Default,
  /** @param context The story interactions. @returns After typing into the paragraph. */
  play: async ({ canvasElement, userEvent }) => {
    const editor = await within(canvasElement).findByRole("textbox", { name: "Paragraph text" });
    await userEvent.type(editor, "Before dawn, ");
    await expect(editor).toHaveTextContent("Before dawn,");
  },
};

export const PhoneDark: Story = {
  ...Default,
  globals: { theme: "dark", viewport: { value: "phone" } },
};

export const LoneLine: Story = {
  parameters: {
    docs: {
      description: { story: "A line on its own: it wraps only at the free space beside it, and Enter commits." },
    },
  },
  /** @returns An open line over the page's own ink. */
  render: () => (
    <EditorFixture sample="text">
      <PageFixture>
        {/** @param sample The sample page geometry. @returns The page with its first line open. */}
        {({ page, frame }) => (
          <TextObjectFixture pageId={page.id}>
            {({ id, bounds }, objects) => {
              const line = { lineIds: [id], bounds, hardBreakAfter: true };
              const block = { id, bounds, lineIds: [id], lines: [line], right: bounds.x + bounds.width };
              const at = { pageId: page.id, revision: page.revision, frame };
              return <BlockEditor {...at} block={block} objects={objects} onDone={fn()} />;
            }}
          </TextObjectFixture>
        )}
      </PageFixture>
    </EditorFixture>
  ),
};

export const Joined: Story = {
  parameters: {
    docs: {
      description: { story: "The first three paragraphs of a page, open as one text. Each keeps its place and look." },
    },
  },
  /** @returns Three open paragraphs over the page's own ink. */
  render: () => (
    <EditorFixture sample="paragraphs">
      <PageFixture>
        {/** @param sample The sample page geometry. @returns The page with its first paragraphs open. */}
        {({ page, frame }) => (
          <TextObjectFixture pageId={page.id}>
            {(_, objects) => {
              const [first, ...rest] = textUnits(objects, DETECTED).slice(0, 3);
              const unit = first && joinUnits([first, ...rest], objects, frame.cropBox);
              if (!unit?.block) return <p role="alert">The sample has no paragraphs.</p>;
              const at = { pageId: page.id, revision: page.revision, frame };
              return (
                <BlockEditor {...at} block={unit.block} joined={unit.joined?.text} objects={objects} onDone={fn()} />
              );
            }}
          </TextObjectFixture>
        )}
      </PageFixture>
    </EditorFixture>
  ),
  /** @param context The story interactions. @returns Once all three are in one editor. */
  play: async ({ canvasElement }) => {
    const editor = await within(canvasElement).findByRole("textbox", { name: "Paragraph text" });
    await expect(editor.children).toHaveLength(3);
  },
};
