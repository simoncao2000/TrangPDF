import {
  CSS_PIXELS_PER_POINT,
  pdfRectToScreen,
  type PageFrame,
  type PageTextObject,
  type ScreenPoint,
} from "@pdf-editor/core";
import { useEffect, useRef } from "react";
import { useEditorServices } from "../../editor/hooks";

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
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scale = frame.zoom * CSS_PIXELS_PER_POINT;
  const box = pdfRectToScreen(object.bounds, frame);
  // The picture is drawn unrotated; it is turned with the page about the box's centre.
  const width = object.bounds.width * scale;
  const height = object.bounds.height * scale;

  useEffect(() => {
    let active = true;
    let bitmap: ImageBitmap | null = null;
    void session.renderTextObject(pageId, object.id, scale * (window.devicePixelRatio || 1)).then((rendered) => {
      bitmap = rendered;
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      if (!active || !rendered || !canvas || !context) return;
      canvas.width = rendered.width;
      canvas.height = rendered.height;
      context.drawImage(rendered, 0, 0);
    });
    return () => {
      active = false;
      bitmap?.close();
    };
  }, [session, pageId, object.id, scale]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute drop-shadow-sm"
      style={{
        left: box.left + offset.x + (box.width - width) / 2,
        top: box.top + offset.y + (box.height - height) / 2,
        width,
        height,
        transform: frame.rotation ? `rotate(${frame.rotation}deg)` : undefined,
      }}
    />
  );
}
