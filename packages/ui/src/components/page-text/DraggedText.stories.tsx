import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorFixture, PageFixture, TextObjectFixture } from "../../../stories/fixtures";
import { PageCanvas } from "../viewer/PageCanvas";
import { DraggedText } from "./DraggedText";

const meta = { title: "Page Text/DraggedText" } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  /** @returns The component on a sample PDF page. */
  render: () => (
    <EditorFixture sample="text">
      <PageFixture>
        {/** @param page The sample page geometry. @returns The component on the page. */}
        {({ page, frame, width, height }) => (
          <div data-page="">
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
              {/** @param object The source line. @returns A copy following the drag. */}
              {(object) => <DraggedText objects={[object]} offset={{ x: 20, y: 12 }} frame={frame} />}
            </TextObjectFixture>
          </div>
        )}
      </PageFixture>
    </EditorFixture>
  ),
};
