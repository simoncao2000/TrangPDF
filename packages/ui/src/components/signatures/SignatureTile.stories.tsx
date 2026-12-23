import type { Meta, StoryObj } from "@storybook/react-vite";
import { PlacementFixture } from "../../../stories/PlacementFixture";
import { dragSample, seedSignatures } from "../../../stories/signature-placement";
import { signature } from "../../../stories/sample-data";
import { SignatureTile } from "./SignatureTile";

const meta = { title: "Signatures/SignatureTile", component: SignatureTile } satisfies Meta<typeof SignatureTile>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Dragging: Story = {
  args: { signature, selected: true },
  beforeEach: seedSignatures,
  play: dragSample,
  /** @param args The saved signature and its selection state. @returns The tile next to a page. */
  render: (args) => (
    <PlacementFixture>
      <SignatureTile {...args} />
    </PlacementFixture>
  ),
};
