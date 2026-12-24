/**
 * Annotation commands (architecture §6.2: AddAnnotation, EditAnnotation). PDFium holds the
 * annotations, so each command changes the page's annotation revision in the content and does the
 * real work in the engine. Undo of a delete restores the very same annotation, which also works for
 * annotations made by other apps.
 */
import type { Command, CommandEngine } from "../document/commands";
import { pageAddressOf, type DocumentContent } from "../document/document-state";
import { pageEditCommand } from "../document/page-edit-command";
import type { PageAddress } from "../engine/protocol";
import {
  annotationIds,
  isSignature,
  type Annotation,
  type AnnotationKind,
  type EditableAnnotation,
} from "./annotation";

const KIND_LABELS: Record<AnnotationKind, string> = {
  highlight: "highlight",
  underline: "underline",
  strikeout: "strikethrough",
  squiggly: "squiggly underline",
  ink: "drawing",
  square: "rectangle",
  circle: "ellipse",
  line: "line",
  arrow: "arrow",
  note: "note",
  image: "image",
  textBox: "text box",
  other: "annotation",
};

/**
 * Names an annotation in undo and redo commands.
 * @param annotation The affected annotation.
 * @returns Its command label.
 */
function commandName(annotation: Annotation): string {
  return isSignature(annotation) ? "signature" : KIND_LABELS[annotation.kind];
}

/**
 * Adds an annotation to a page.
 * @param content The current content.
 * @param pageId The page.
 * @param annotation The new annotation, with a fresh id.
 * @returns The command.
 */
export function addAnnotation(content: DocumentContent, pageId: string, annotation: EditableAnnotation): Command {
  return pageEditCommand(content, pageId, `Add ${commandName(annotation)}`, {
    apply: (engine, at) => engine("putAnnotation", { ...at, annotation }),
    undo: (engine, at) => engine("removeAnnotation", { ...at, id: annotation.id }),
  });
}

/**
 * Changes an annotation: moves it, resizes it, or sets its properties.
 * @param content The current content.
 * @param pageId The page.
 * @param before The annotation as it is now.
 * @param after The annotation as it should be, with the same id.
 * @returns The command.
 */
export function editAnnotation(
  content: DocumentContent,
  pageId: string,
  before: EditableAnnotation,
  after: EditableAnnotation,
): Command {
  return pageEditCommand(content, pageId, `Edit ${commandName(after)}`, {
    apply: (engine, at) => engine("putAnnotation", { ...at, annotation: after }),
    undo: (engine, at) => engine("putAnnotation", { ...at, annotation: before }),
  });
}

/**
 * Deletes annotations from a page, of any kind.
 * @param content The current content.
 * @param pageId The page.
 * @param annotations The annotations to delete.
 * @returns The command.
 */
export function deleteAnnotations(
  content: DocumentContent,
  pageId: string,
  annotations: readonly Annotation[],
): Command {
  // Replies go with the markup they answer, and come back with it.
  const ids = annotations.flatMap(annotationIds);
  const label =
    annotations.length === 1 ? `Delete ${commandName(annotations[0]!)}` : `Delete ${annotations.length} annotations`;
  return pageEditCommand(content, pageId, label, {
    apply: (engine, at) => each(engine, "removeAnnotation", at, ids),
    undo: (engine, at) => each(engine, "restoreAnnotation", at, ids),
  });
}

/**
 * Removes or restores several annotations. Every call is sent before any is awaited, so they reach
 * the worker in order.
 * @param engine The engine.
 * @param method What to do with each.
 * @param at Their page.
 * @param ids Their ids.
 * @returns When all are done.
 */
function each(
  engine: CommandEngine,
  method: "removeAnnotation" | "restoreAnnotation",
  at: PageAddress,
  ids: readonly string[],
): Promise<unknown> {
  return Promise.all(ids.map((id) => engine(method, { ...at, id })));
}

/** An annotation on its page. */
export interface PlacedAnnotation {
  readonly pageId: string;
  readonly annotation: EditableAnnotation;
}

/**
 * Moves an annotation to another page, with its comment and replies.
 * @param content The current content.
 * @param from The annotation as it is now, on its page.
 * @param to The annotation as it lands on the other page, with a fresh id: the original stays behind,
 *   removed, for undo.
 * @returns The command.
 */
export function moveAnnotationToPage(content: DocumentContent, from: PlacedAnnotation, to: PlacedAnnotation): Command {
  const target = pageAddressOf(content, to.pageId);
  if (!target) throw new Error(`Unknown page ${to.pageId}.`);
  const replies = to.annotation.replies?.map((reply) => ({ ...reply, id: crypto.randomUUID() }));
  const landed = { ...to.annotation, ...(replies && { replies }) };
  const ids = annotationIds(from.annotation);
  const label = `Move ${commandName(landed)}`;
  const source = pageEditCommand(content, from.pageId, label, {
    apply: (engine, at) => engine("moveAnnotation", { ...at, ids, to: target, annotation: landed }),
    undo: (engine, at) =>
      Promise.all([
        each(engine, "removeAnnotation", target, annotationIds(landed)),
        each(engine, "restoreAnnotation", at, ids),
      ]),
  });
  // The engine work above covers both pages; this redraws the other one.
  const redraw = pageEditCommand(content, to.pageId, label, {
    apply: () => Promise.resolve(),
    undo: () => Promise.resolve(),
  });
  return {
    ...source,
    discardOnApplyFailure: true,
    apply: (current) => redraw.apply(source.apply(current)),
    undo: (current) => source.undo(redraw.undo(current)),
  };
}
