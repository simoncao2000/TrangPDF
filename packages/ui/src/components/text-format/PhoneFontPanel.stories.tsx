import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { EditorFixture, PageFixture } from "../../../stories/fixtures";
import { textObject, textStyle } from "../../../stories/sample-data";
import { PhoneFontPanel } from "./PhoneFontPanel";

const meta = { title: "Text Formatting/PhoneFontPanel" } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Light: Story = {
  globals: { theme: "light", viewport: { value: "phone" } },
  /** @returns The panel at an example keyboard height in the editor. */
  render: () => (
    <EditorFixture sample="text">
      <PageFixture>
        {/** @param fixture The sample page. @returns The phone font panel. */}
        {({ page }) => (
          <div className="h-80 bg-raised">
            <PhoneFontPanel
              pageText
              pageId={page.id}
              blockText={textObject.text}
              selectionText={textObject.text}
              style={textStyle}
              onChange={fn()}
            />
          </div>
        )}
      </PageFixture>
    </EditorFixture>
  ),
};

export const Dark: Story = { ...Light, globals: { theme: "dark", viewport: { value: "phone" } } };
