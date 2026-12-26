import { ImagePicker } from "../images/ImagePicker";
import { SignatureList } from "../signatures/SignatureList";
import {
  annotationRevisionOf,
  editAnnotation,
  isEditable,
  isSignature,
  type EditableAnnotation,
} from "@pdf-editor/core";
import { useDocument, useEditorServices } from "../../editor/hooks";
import {
  isDrawingTool,
  SIGNATURE_SWATCHES,
  SWATCHES,
  useAnnotationUi,
  type DrawingTool,
  type SelectedAnnotation,
  type ToolStyle,
} from "../../state/annotation-store";
import { useTextSelection } from "../../state/text-selection-store";
import { annotationName } from "../annotations/annotation-display";
import { usePageAnnotations } from "../annotations/use-page-annotations";
import { ColorSwatches } from "../primitives/ColorSwatches";
import { PaperBoat } from "../primitives/PaperBoat";
import { RangeField } from "../primitives/RangeField";
import { useMediaQuery, WIDE_LAYOUT_QUERY } from "../../hooks/use-media-query";
import { ParagraphSection } from "../text-format/ParagraphControls";
import { TextProperties } from "../text-format/TextProperties";
import { useHasTextDraft } from "../text-format/use-text-style";

const TOOL_NAMES: Record<DrawingTool, string> = {
  note: "Note",
  highlight: "Highlight",
  underline: "Underline",
  strikeout: "Strikethrough",
  squiggly: "Squiggly",
  ink: "Draw",
  square: "Rectangle",
  circle: "Ellipse",
  line: "Line",
  arrow: "Arrow",
  textBox: "Text",
  sign: "Sign",
  image: "Image",
};
const TOOL_HINTS: Record<DrawingTool, string> = {
  note: "Click on the page to stick a note there, then write in it.",
  highlight: "Drag across text to highlight it.",
  underline: "Drag across text to underline it.",
  strikeout: "Drag across text to strike it through.",
  squiggly: "Drag across text to put a squiggly line under it.",
  ink: "Drag on the page to draw. Each stroke is its own drawing.",
  square: "Drag on the page to draw a rectangle.",
  circle: "Drag on the page to draw an ellipse.",
  line: "Drag on the page to draw a line.",
  arrow: "Drag from where the arrow starts to where it points.",
  sign: "Click a signature to pick it up, then click on the page to place it.",
  image: "Choose a picture, then drag a box on the page for it, or click to place it at its own size.",
  textBox:
    "Click on the page and type. The text becomes part of the page, like its other text: change it later with Edit text. Enter starts a new line; click away to finish.",
};

/** The style fields a kind of annotation has. */
type StyleField = "color" | "opacity" | "lineWidth" | "fontSize";
const FIELDS: Record<EditableAnnotation["kind"], readonly StyleField[]> = {
  note: ["color"],
  highlight: ["color", "opacity"],
  underline: ["color", "opacity"],
  strikeout: ["color", "opacity"],
  squiggly: ["color", "opacity"],
  ink: ["color", "opacity", "lineWidth"],
  square: ["color", "opacity", "lineWidth"],
  circle: ["color", "opacity", "lineWidth"],
  line: ["color", "opacity", "lineWidth"],
  arrow: ["color", "opacity", "lineWidth"],
  image: [],
  textBox: ["color", "opacity", "fontSize"],
};

/** The style fields shown in the inspector for each tool. */
const TOOL_FIELDS: Record<DrawingTool, readonly StyleField[]> = {
  ...FIELDS,
  textBox: [],
  sign: ["color", "lineWidth"],
};

/** @param value Opacity as a fraction. @returns A percentage label. */
const percent = (value: number) => `${Math.round(value * 100)}%`;
/** @param value Size in points. @returns A point label. */
const points = (value: number) => `${value} pt`;

/**
 * The Properties section of the inspector: the selected annotation's style, or the style the tool
 * in hand will use, or a hint when there is neither.
 * @param props Whether to hide the panel's heading.
 * @returns The panel's content.
 */
export function PropertiesPanel({ hideHeading = false }: { readonly hideHeading?: boolean } = {}) {
  const selected = useAnnotationUi((state) => state.selected);
  const tool = useAnnotationUi((state) => state.tool);
  const hasDraft = useHasTextDraft();
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);
  // Selected words get their paragraph options in the sheet that Format opens.
  const hasWords = useTextSelection((state) => state.selection !== null);
  if (tool === "editText") {
    return (
      <div className="grid min-w-0 gap-6">
        <TextProperties hideHeading={hideHeading} />
        {wide && <ParagraphSection hideHeading={hideHeading} />}
        {!hasDraft && <p className="mt-2 text-sm text-muted">Select a line to change its formatting.</p>}
      </div>
    );
  }
  if (hasDraft || (tool === "textBox" && !selected)) {
    return (
      <div className="grid min-w-0 gap-6">
        <TextProperties hideHeading={hideHeading} />
        {wide && !hasWords && <ParagraphSection hideHeading={hideHeading} />}
      </div>
    );
  }
  if (selected) return <SelectedProperties selected={selected} hideHeading={hideHeading} />;
  if (isDrawingTool(tool)) return <ToolProperties tool={tool} hideHeading={hideHeading} />;
  return (
    <div className="grid justify-items-center gap-2 rounded-sm border border-divider p-5 text-center">
      <PaperBoat className="w-16" />
      <p className="font-semibold">Nothing selected</p>
      <p className="text-sm text-muted">Pick a tool, or click a mark on the page to change its colour and size.</p>
    </div>
  );
}

/**
 * Style controls for the tool in hand. Changes apply to the next annotation it makes.
 * @param props The tool, heading visibility and phone layout.
 * @returns The tool's controls.
 */
export function ToolProperties({
  tool,
  hideHeading,
  phone = false,
}: {
  readonly tool: DrawingTool;
  readonly hideHeading: boolean;
  readonly phone?: boolean;
}) {
  const style = useAnnotationUi((state) => state.styles[tool]);
  const setStyle = useAnnotationUi((state) => state.setStyle);
  return (
    <section className="grid gap-4" aria-labelledby={hideHeading ? undefined : "tool-properties-title"}>
      <div className="grid gap-1">
        {!hideHeading && (
          <h3 id="tool-properties-title" className="font-hand text-xl">
            {TOOL_NAMES[tool]} tool
          </h3>
        )}
        <p className="text-sm text-muted">
          {phone && tool === "sign" ? "Tap a signature to place it on the page." : TOOL_HINTS[tool]}
        </p>
      </div>
      {tool === "sign" && <SignatureList phone={phone} />}
      {tool === "image" && <ImagePicker phone={phone} />}
      <StyleControls
        phone={phone}
        signature={tool === "sign"}
        fields={TOOL_FIELDS[tool]}
        style={style}
        onChange={(patch) => setStyle(tool, patch)}
      />
    </section>
  );
}

/**
 * Style controls for the selected annotation. Each change is one undoable edit.
 * @param props The selection, heading visibility and phone layout.
 * @returns Its controls, or a note when it cannot be changed.
 */
export function SelectedProperties({
  selected,
  hideHeading,
  phone = false,
}: {
  readonly selected: SelectedAnnotation;
  readonly hideHeading: boolean;
  readonly phone?: boolean;
}) {
  const { session } = useEditorServices();
  const revision = useDocument((state) => annotationRevisionOf(state, selected.pageId));
  const annotation = usePageAnnotations(selected.pageId, revision).find((candidate) => candidate.id === selected.id);
  if (!annotation) return null;

  const title = !hideHeading && (
    <h3 id="selected-properties-title" className="font-hand text-xl">
      {annotationName(annotation)}
    </h3>
  );
  if (!isEditable(annotation)) {
    return (
      <section className="grid gap-1" aria-labelledby={hideHeading ? undefined : "selected-properties-title"}>
        {title}
        <p className="text-sm text-muted">Made in another app. You can delete it, but not change it here.</p>
      </section>
    );
  }

  /** @param patch The updated style fields. @returns Nothing. */
  const change = (patch: Partial<ToolStyle>) => {
    const after = { ...annotation, ...patch } as EditableAnnotation;
    session.dispatch((content) => editAnnotation(content, selected.pageId, annotation, after));
  };
  const style: ToolStyle = {
    color: annotation.color,
    opacity: annotation.opacity,
    lineWidth: "lineWidth" in annotation ? annotation.lineWidth : 1,
    fontSize: "fontSize" in annotation ? annotation.fontSize : 14,
  };
  return (
    <section className="grid gap-4" aria-labelledby={hideHeading ? undefined : "selected-properties-title"}>
      {title}
      <StyleControls
        phone={phone}
        signature={isSignature(annotation)}
        fields={FIELDS[annotation.kind]}
        style={style}
        onChange={change}
      />
    </section>
  );
}

interface StyleControlsProps {
  readonly phone: boolean;
  /** Offers black as well. */
  readonly signature: boolean;
  readonly fields: readonly StyleField[];
  readonly style: ToolStyle;
  onChange(patch: Partial<ToolStyle>): void;
}

/**
 * The colour, opacity, line width and font size controls a style has.
 * @param props Which fields to show, the current style and the change callback.
 * @returns The controls.
 */
function StyleControls({ phone, signature, fields, style, onChange }: StyleControlsProps) {
  return (
    <div className={phone ? "grid gap-x-3 gap-y-4 min-[360px]:grid-cols-2" : "contents"}>
      {fields.includes("color") && (
        <div className="col-span-full grid gap-2">
          <span className={`font-semibold text-muted ${phone ? "text-sm" : "text-xs pointer-coarse:text-sm"}`}>
            Colour
          </span>
          <ColorSwatches
            phone={phone}
            label="Colour"
            swatches={signature ? SIGNATURE_SWATCHES : SWATCHES}
            value={style.color}
            onChange={(color) => onChange({ color })}
          />
        </div>
      )}
      {fields.includes("opacity") && (
        <RangeField
          phone={phone}
          label="Opacity"
          value={style.opacity}
          min={0.1}
          max={1}
          step={0.05}
          format={percent}
          onCommit={(opacity) => onChange({ opacity })}
        />
      )}
      {fields.includes("lineWidth") && (
        <RangeField
          phone={phone}
          label="Line width"
          value={style.lineWidth}
          min={0.5}
          max={12}
          step={0.5}
          format={points}
          onCommit={(lineWidth) => onChange({ lineWidth })}
        />
      )}
      {fields.includes("fontSize") && (
        <RangeField
          phone={phone}
          label="Font size"
          value={style.fontSize}
          min={8}
          max={48}
          step={1}
          format={points}
          onCommit={(fontSize) => onChange({ fontSize })}
        />
      )}
    </div>
  );
}
