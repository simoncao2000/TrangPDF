import {
  CSS_PIXELS_PER_POINT,
  pdfRectToScreen,
  type PageFrame,
  type PageTextObject,
  type ScreenPoint,
} from "@pdf-editor/core";
import { useCallback } from "react";
import { useEditorServices } from "../../editor/hooks";
import { PagePicture } from "../viewer/PagePicture";

interface DraggedTextProps {
  readonly pageId: string;
  /** The lines being dragged together. */
  readonly objects: readonly PageTextObject[];
  /** How far it has been dragged, in CSS pixels. */
  readonly offset: ScreenPoint;
  readonly frame: PageFrame;
}

/** Pages are rendered on pure white; the original spot is covered with it while the text moves. */
const PAGE_WHITE = "#ffffff";
/** Room around the text's box so the cover hides anti-aliased edges too, in CSS pixels. */
const COVER_BLEED = 1;

/**
 * The text being dragged: each line's original spot covered, and PDFium's own picture of the text
 * (the real glyphs, whatever the font) following the pointer.
 * @param props The page, the text lines, the drag offset and the frame.
 * @returns The covers, then the moving pictures.
 */
export function DraggedText({ pageId, objects, offset, frame }: DraggedTextProps) {
  return (
    <>
      {/* Every cover lies below every picture: a line may be dragged over where the next one was. */}
      {objects.map(({ bounds, id }) => {
        const box = pdfRectToScreen(bounds, frame);
        return (
          <div
            key={id}
            aria-hidden="true"
            className="pointer-events-none absolute"
            style={{
              left: box.left - COVER_BLEED,
              top: box.top - COVER_BLEED,
              width: box.width + 2 * COVER_BLEED,
              height: box.height + 2 * COVER_BLEED,
              backgroundColor: PAGE_WHITE,
            }}
          />
        );
      })}
      {objects.map((object) => (
        <DraggedLine key={object.id} pageId={pageId} object={object} offset={offset} frame={frame} />
      ))}
    </>
  );
}

interface DraggedLineProps {
  readonly pageId: string;
  readonly object: PageTextObject;
  readonly offset: ScreenPoint;
  readonly frame: PageFrame;
}

/**
 * One dragged line: its picture following the pointer.
 * @param props The page, the line, the drag offset and the frame.
 * @returns The moving picture.
 */
function DraggedLine({ pageId, object, offset, frame }: DraggedLineProps) {
  const { session } = useEditorServices();
  const scale = frame.zoom * CSS_PIXELS_PER_POINT * (window.devicePixelRatio || 1);
  const draw = useCallback(
    () => session.renderTextObject(pageId, object.id, scale),
    [session, pageId, object.id, scale],
  );
  return <PagePicture draw={draw} bounds={object.bounds} offset={offset} frame={frame} lifted />;
}
