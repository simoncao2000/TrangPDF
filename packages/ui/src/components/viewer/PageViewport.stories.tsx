import type { Meta, StoryObj } from "@storybook/react-vite";
import { fireEvent, within } from "storybook/test";
import { EditorFixture } from "../../../stories/fixtures";
import { useViewer } from "../../state/viewer-store";
import { PhoneTools } from "../shell/PhoneTools";
import { PageViewport } from "./PageViewport";

const meta = { title: "Viewer/PageViewport", component: PageViewport } satisfies Meta<typeof PageViewport>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { narrow: false },
  parameters: {
    docs: { description: { story: "The first page draws at fit width as soon as the viewport is measured." } },
  },
  /** @param args The component props. @returns The component in the routed editor. */
  render: (args) => (
    <EditorFixture sample="text" path="/">
      <PageViewport {...args} />
    </EditorFixture>
  ),
};

export const OpenPageMenu: Story = {
  ...Default,
  parameters: { docs: { description: { story: "A right click on a page opens its menu, to move or delete it." } } },
  play: async ({ canvas }) => {
    const page = await canvas.findByRole("group", { name: "Page 1" });
    const rect = page.getBoundingClientRect();
    fireEvent.contextMenu(page, { clientX: rect.left + 60, clientY: rect.top + 60 });
    const menu = within(await within(page.ownerDocument.body).findByRole("menu", { name: "Actions for page 1" }));
    await menu.findByRole("menuitem", { name: "Delete page" });
  },
};

export const Phone: Story = {
  globals: { theme: "light", viewport: { value: "phone" } },
  args: { narrow: true },
  /** @param args The viewport props. @returns A phone viewport with live floating tools. */
  render: (args) => (
    <EditorFixture sample="text" path="/">
      <div className="relative grid h-full min-h-0 max-w-sm">
        <PageViewport {...args} />
        <PhoneTools />
      </div>
    </EditorFixture>
  ),
};

export const Zoomed: Story = {
  /** @returns Cleanup restoring the previous zoom mode. */
  beforeEach: () => {
    const { zoomMode, setZoomMode } = useViewer.getState();
    setZoomMode({ kind: "percent", zoom: 2 });
    return () => setZoomMode(zoomMode);
  },
  args: { narrow: false },
  /** @param args The viewport props. @returns A viewport opened at 200 percent. */
  render: (args) => (
    <EditorFixture sample="text" path="/?zoom=2">
      <PageViewport {...args} />
    </EditorFixture>
  ),
};

export const PhoneDark: Story = { ...Phone, globals: { theme: "dark", viewport: { value: "phone" } } };
