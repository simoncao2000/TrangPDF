import { PlacementFixture } from "../../../stories/PlacementFixture";
import { dragSample, seedSignatures } from "../../../stories/signature-placement";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorFixture } from "../../../stories/fixtures";
import { useAnnotationUi } from "../../state/annotation-store";
import { setParagraphControls } from "../../state/paragraph-store";
import { PropertiesPanel, ToolProperties } from "./PropertiesPanel";

const meta = { title: "Inspector/PropertiesPanel", component: PropertiesPanel } satisfies Meta<typeof PropertiesPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  /** @param args The component props. @returns The component in the routed editor. */
  render: (args) => (
    <EditorFixture sample="text" path="/">
      <PropertiesPanel {...args} />
    </EditorFixture>
  ),
};

export const SelectedSignature: Story = {
  /** @returns Properties for the selected signature. */
  render: () => (
    <EditorFixture sample="signed">
      <PropertiesPanel />
    </EditorFixture>
  ),
};

export const Signatures: Story = {
  beforeEach: seedSignatures,
  /** @returns The signature tiles beside a drop target. */
  render: () => (
    <PlacementFixture>
      <PropertiesPanel />
    </PlacementFixture>
  ),
};

export const Dragging: Story = { ...Signatures, play: dragSample };

export const SelectedParagraph: Story = {
  beforeEach: () => {
    useAnnotationUi.setState({ tool: "editText" });
    setParagraphControls({
      owner: "page-1",
      alignment: "left",
      spacing: { lineSpacing: 1.15, before: 0, after: 6 },
      align: () => undefined,
      space: () => undefined,
    });
    return () => {
      setParagraphControls(null);
      useAnnotationUi.setState({ tool: "select" });
    };
  },
  /** @returns The Text and Paragraph sections for a selected paragraph. */
  render: () => (
    <EditorFixture sample="text" path="/">
      <PropertiesPanel />
    </EditorFixture>
  ),
};

export const PhoneShapeProperties: Story = {
  globals: { theme: "light", viewport: { value: "narrowPhone" } },
  /** @returns The touch style controls when drawing an ellipse. */
  render: () => <ToolProperties tool="circle" hideHeading={false} phone />,
};
