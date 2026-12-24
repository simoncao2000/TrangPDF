import { useCallback } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { PageFrame, PageTextObject } from "@pdf-editor/core";
import { EditorFixture, PageFixture, TextObjectFixture } from "../../../stories/fixtures";
import { useEditorServices } from "../../editor/hooks";
import { PagePicture } from "./PagePicture";

const meta = { title: "Viewer/PagePicture" } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

interface SampleProps {
  readonly pageId: string;
  readonly object: PageTextObject;
  readonly frame: PageFrame;
}

/** @param props The page, one of its lines and the frame. @returns The line's picture, moved a little. */
function Sample({ pageId, object, frame }: SampleProps) {
  const { session } = useEditorServices();
  const draw = useCallback(() => session.renderTextObject(pageId, object.id, 2), [session, pageId, object.id]);
  return <PagePicture draw={draw} bounds={object.bounds} offset={{ x: 20, y: 24 }} frame={frame} lifted />;
}

export const Default: Story = {
  /** @returns A line of a sample PDF page, dragged from its place. */
  render: () => (
    <EditorFixture sample="text">
      <PageFixture>
        {/** @param page The sample page geometry. @returns The component on the page. */}
        {({ page, frame }) => (
          <TextObjectFixture pageId={page.id}>
            {(object) => <Sample pageId={page.id} object={object} frame={frame} />}
          </TextObjectFixture>
        )}
      </PageFixture>
    </EditorFixture>
  ),
};
