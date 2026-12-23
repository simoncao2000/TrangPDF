/** Names and colours for showing annotations in the interface. */
import { isSignature, type Annotation, type Rgb } from "@pdf-editor/core";

/** What each kind is called in labels, toasts and screen readers. */
const ANNOTATION_NAMES: Record<Annotation["kind"], string> = {
  highlight: "Highlight",
  underline: "Underline",
  strikeout: "Strikethrough",
  squiggly: "Squiggly",
  ink: "Drawing",
  square: "Rectangle",
  circle: "Ellipse",
  line: "Line",
  arrow: "Arrow",
  note: "Note",
  image: "Image",
  textBox: "Text box",
  other: "Annotation",
};

/**
 * Names an annotation for labels, toasts and screen readers.
 * @param annotation The annotation to name.
 * @returns Its display name.
 */
export function annotationName(annotation: Annotation): string {
  return isSignature(annotation) ? "Signature" : ANNOTATION_NAMES[annotation.kind];
}

/**
 * A CSS colour from 0–255 channels.
 * @param color The colour.
 * @returns `rgb(r g b)`.
 */
export function cssColor(color: Rgb): string {
  return `rgb(${color.r} ${color.g} ${color.b})`;
}
