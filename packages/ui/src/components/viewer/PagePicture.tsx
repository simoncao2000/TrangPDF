import { CSS_PIXELS_PER_POINT, pdfRectToScreen, type PageFrame, type ScreenPoint } from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";
import { useEffect, useRef } from "react";

interface PagePictureProps {
  /** Draws the picture, unrotated. Keep it stable: a new function draws again. */
  readonly draw: () => Promise<ImageBitmap | null>;
  /** Where it is on the page. */
  readonly bounds: PdfRect;
  /** How far from there it is shown, in CSS pixels. */
  readonly offset?: ScreenPoint;
  readonly frame: PageFrame;
  /** Casts a shadow, while it is dragged. */
  readonly lifted?: boolean;
}

/**
 * PDFium's own picture of one thing on the page, in a layer of its own so it can be dragged.
 * @param props How to draw it, where it is, how its page is shown and whether it is being dragged.
 * @returns The picture.
 */
export function PagePicture({ draw, bounds, offset = { x: 0, y: 0 }, frame, lifted = false }: PagePictureProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scale = frame.zoom * CSS_PIXELS_PER_POINT;
  const box = pdfRectToScreen(bounds, frame);
  // The picture is drawn unrotated; it is turned with the page about the box's centre.
  const width = bounds.width * scale;
  const height = bounds.height * scale;

  useEffect(() => {
    let active = true;
    let bitmap: ImageBitmap | null = null;
    const drawing = draw().catch(() => null);
    void drawing.then((rendered) => {
      if (!active) return rendered?.close();
      bitmap = rendered;
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      if (!rendered || !canvas || !context) return;
      canvas.width = rendered.width;
      canvas.height = rendered.height;
      context.drawImage(rendered, 0, 0);
    });
    return () => {
      active = false;
      bitmap?.close();
    };
  }, [draw]);

  return (
    <canvas
      ref={canvasRef}
      data-page-picture=""
      aria-hidden="true"
      className={`pointer-events-none absolute ${lifted ? "drop-shadow-sm" : ""}`}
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
