import {
  bitmapSize,
  EngineCallError,
  RenderCancelledError,
  type DocId,
  type RenderTicket,
  type Rotation,
} from "@pdf-editor/core";
import { useContext, useEffect, useRef, useState } from "react";
import { useEditorServices } from "../../editor/hooks";
import { PagePaintContext } from "./page-paint";
import { usePageBitmapSize } from "./use-page-bitmap-size";

interface PageCanvasProps {
  readonly docId: DocId;
  /** Page index inside the source file. */
  readonly pageIndex: number;
  /** Extra clockwise rotation from the Rotate command. */
  readonly rotation: Rotation;
  /** The page's annotation revision: a new one redraws the page. */
  readonly revision: number;
  /** Leave out the annotations the annotation layer draws on top (the main view only). */
  readonly hideEditable?: boolean;
  /** On-screen size in CSS pixels (already turned for a quarter rotation). */
  readonly width: number;
  readonly height: number;
  /** Render order: lower first. */
  readonly priority: number;
  readonly className?: string;
}

/**
 * True for errors that only mean "this render is no longer wanted".
 * @param error A render rejection.
 * @returns Whether to ignore it.
 */
function isCancellation(error: unknown): boolean {
  return (
    error instanceof RenderCancelledError || (error instanceof EngineCallError && error.detail.code === "cancelled")
  );
}

/**
 * Draws one page bitmap, sharp for the screen's pixel density. While a new size renders, the best
 * cached copy is shown stretched, so zooming never flashes white (architecture §8.1).
 * @param props Which page, its CSS size and its render priority.
 * @returns A `<canvas>` sized in CSS pixels.
 */
export function PageCanvas({
  docId,
  pageIndex,
  rotation,
  revision,
  hideEditable = false,
  width,
  height,
  priority,
  className = "",
}: PageCanvasProps) {
  const { renderer } = useEditorServices();
  const paint = useContext(PagePaintContext);
  const paintedImage = useRef<string>(undefined);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ticketRef = useRef<RenderTicket | null>(null);
  /** The bitmap size whose render failed; the message shows only while that size is wanted. */
  const [failedSize, setFailedSize] = useState<string | null>(null);

  const settled = usePageBitmapSize(bitmapSize({ width, height }, window.devicePixelRatio || 1));

  useEffect(() => {
    /** False once this effect is cleaned up: a late result must not draw (its bitmap may be released). */
    let active = true;
    /** @param bitmap The bitmap to show. @returns Whether it was drawn. */
    const draw = (bitmap: ImageBitmap) => {
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      // A closed ImageBitmap reports 0 × 0.
      if (!active || !canvas || !context || bitmap.width === 0) return false;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      context.drawImage(bitmap, 0, 0);
      canvas.dispatchEvent(new Event("page-bitmap-drawn"));
      return true;
    };

    const image = { docId, pageIndex, rotation, hideEditable };
    const identity = JSON.stringify(image);
    if (paintedImage.current !== identity) {
      const placeholder = renderer.bestCached(image);
      if (placeholder && draw(placeholder)) paintedImage.current = identity;
    }

    const ticket = renderer.request({ ...image, revision, width: settled.width, height: settled.height, priority });
    ticketRef.current = ticket;
    ticket.promise.then(
      (bitmap) => {
        if (!draw(bitmap)) return;
        paintedImage.current = identity;
        paint?.painted(revision);
      },
      (error: unknown) => {
        if (!active || isCancellation(error)) return;
        setFailedSize(`${settled.width}x${settled.height}`);
        // Nothing newer is coming, so pictures waiting for this revision must not stay over the page.
        paint?.painted(revision);
      },
    );
    return () => {
      active = false;
      ticket.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderer, paint, docId, pageIndex, rotation, hideEditable, revision, settled.width, settled.height]);

  useEffect(() => ticketRef.current?.setPriority(priority), [priority]);

  return (
    <div className={`relative bg-paper ${className}`} style={{ width, height }}>
      <canvas ref={canvasRef} data-page-canvas="" className="block size-full" aria-hidden="true" />
      {failedSize === `${settled.width}x${settled.height}` && (
        <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-paper-muted">
          This page couldn’t be drawn.
        </p>
      )}
    </div>
  );
}
