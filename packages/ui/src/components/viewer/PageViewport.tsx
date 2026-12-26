import { currentPageIndex, pageFrame, pdfRectToScreen, visibleRange } from "@pdf-editor/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useDocumentActions } from "../../editor/use-document-actions";
import { useElementSize } from "../../hooks/use-element-size";
import { useAnnotationUi } from "../../state/annotation-store";
import { useViewer } from "../../state/viewer-store";
import { AnnotationLayer } from "../annotations/AnnotationLayer";
import { FormLayer } from "../forms/FormLayer";
import { PageMenu, type PageMenuAnchor } from "../organize/PageMenu";
import { PageTextLayer } from "../page-text/PageTextLayer";
import { useAnnotationShortcuts } from "../annotations/use-annotation-shortcuts";
import { phoneBottomPadding } from "../shell/phone-surface";
import { PagePaintScope } from "./PagePaintScope";
import { PageCanvas } from "./PageCanvas";
import { canDeletePage } from "./rail-reorder";
import { SearchHighlight } from "./SearchHighlight";
import { usePinchZoom } from "./use-pinch-zoom";
import { usePageGeometry } from "./use-page-geometry";

interface PageViewportProps {
  readonly narrow: boolean;
}

/**
 * The scrolling document. Every page gets a correctly sized slot up front, but only pages in or next
 * to the view are mounted and rendered, so a 300-page file costs about as much as a 5-page one.
 * @param props Layout variant.
 * @returns The scroll area.
 */
export function PageViewport({ narrow }: PageViewportProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const viewport = useElementSize(scrollRef);
  const measured = viewport.width > 0 && viewport.height > 0;
  const [scrollTop, setScrollTop] = useState(0);
  const { zoomMode, currentPage, scrollRequest, goToPage, reportZoom, reportCurrentPage } = useViewer();
  const { move, remove } = useDocumentActions();
  const [menu, setMenu] = useState<PageMenuAnchor | null>(null);
  const spacing = useMemo(() => (narrow ? { gap: 12, padding: 8 } : { gap: 24, padding: 24 }), [narrow]);
  const { pages, zoom, layout } = usePageGeometry(zoomMode, viewport, spacing, currentPage);
  const selectAnnotation = useAnnotationUi((state) => state.select);
  const clearSearchHit = useViewer((state) => state.showSearchHit);
  useAnnotationShortcuts(true);

  useEffect(() => {
    if (measured) reportZoom(zoom);
  }, [measured, zoom, reportZoom]);

  const current = currentPageIndex(layout, scrollTop, viewport.height);
  useEffect(() => {
    if (measured) reportCurrentPage(current);
  }, [measured, current, reportCurrentPage]);

  // Keep the reading position when the zoom (and so every page's size) changes.
  const anchor = useRef<{ page: number; fraction: number; zoom: number } | null>(null);
  useLayoutEffect(() => {
    if (!measured) return;
    const element = scrollRef.current;
    const previous = anchor.current;
    if (element && previous && previous.zoom !== zoom) {
      const box = layout.boxes[previous.page];
      if (box) element.scrollTop = box.top + previous.fraction * box.height - viewport.height * 0.4;
    }
    const box = layout.boxes[current];
    anchor.current = box
      ? { page: current, fraction: (scrollTop + viewport.height * 0.4 - box.top) / box.height, zoom }
      : null;
  }, [measured, zoom, layout, current, scrollTop, viewport.height]);

  useEffect(() => {
    if (!measured) return;
    const box = scrollRequest ? layout.boxes[scrollRequest.page] : undefined;
    const element = scrollRef.current;
    if (!box || !element) return;
    const hit = useViewer.getState().searchHit;
    const page = pages[box.index];
    const rect = hit?.rects[0];
    if (narrow && page && hit?.pageId === page.id && rect) {
      const target = pdfRectToScreen(rect, pageFrame(page.sourceGeometry, page.rotation, zoom));
      const inset = parseFloat(getComputedStyle(element).scrollPaddingBottom) || 0;
      const visible = Math.max(0, element.clientHeight - inset);
      element.scrollTo({ top: box.top + target.top - Math.max(0, (visible - target.height) / 2) });
    } else {
      element.scrollTo({ top: box.top - spacing.padding });
    }
  }, [measured, scrollRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  // One state update per frame while scrolling.
  const frame = useRef(0);
  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setScrollTop(scrollRef.current?.scrollTop ?? 0));
  };

  const range = measured ? visibleRange(layout, scrollTop, viewport.height, 1) : null;
  const contentWidth = Math.max(viewport.width, layout.maxWidth + spacing.padding * 2);
  const { stackRef, doubleTap } = usePinchZoom(scrollRef, { layout, contentWidth, zoom });
  const mounted = range ? layout.boxes.slice(range.first, range.last + 1) : [];
  const menuIndex = menu ? pages.findIndex(({ id }) => id === menu.id) : -1;

  /**
   * Opens a page's menu. A field, an open text and a long press keep what the browser does.
   * @param event The right click.
   * @param id The page.
   * @returns Nothing.
   */
  const openMenu = (event: MouseEvent<HTMLElement>, id: string) => {
    const element = scrollRef.current;
    const target = event.target as Element;
    const { pointerType, pointerId = 1 } = event.nativeEvent as PointerEvent;
    // Bars and cards that belong to a page but float elsewhere send their events here too.
    if (!element || pointerType === "touch" || !event.currentTarget.contains(target)) return;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    event.preventDefault();
    // On a Mac, Control and a click open the menu after the press has already reached the tool in hand.
    target.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId }));
    setMenu({ id, element, point: { x: event.clientX, y: event.clientY } });
  };

  return (
    <>
      <div
        data-document-pages=""
        ref={scrollRef}
        onScroll={onScroll}
        style={narrow ? { scrollPaddingBottom: phoneBottomPadding(spacing.padding) } : undefined}
        onFocusCapture={(event) => {
          const target = event.target;
          // Text that opens on the page was pressed, so it is on screen, and it may be wider than the screen.
          if (target.closest("[data-page-text-editor]")) return;
          if (narrow && target.matches("input, textarea, select, button, [contenteditable=true]")) {
            requestAnimationFrame(() => {
              if (document.activeElement === target) target.scrollIntoView({ block: "nearest", inline: "nearest" });
            });
          }
        }}
        onPointerDownCapture={(event) => {
          if (narrow && event.isPrimary) {
            window.dispatchEvent(new CustomEvent("phone-page-gesture", { detail: event.nativeEvent }));
          }
        }}
        // A press anywhere but on an annotation lets go of the selected one.
        onPointerDown={(event) => {
          clearSearchHit(null);
          if (!(event.target as Element).closest("[data-annotation]")) selectAnnotation(null);
        }}
        tabIndex={0}
        aria-label="Document pages"
        className="relative min-h-0 [touch-action:pan-x_pan-y] overflow-auto bg-canvas outline-none [overflow-anchor:none] focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
      >
        <div
          ref={stackRef}
          className="relative origin-top-left overflow-x-clip"
          style={{ height: narrow ? phoneBottomPadding(layout.totalHeight) : layout.totalHeight, width: contentWidth }}
        >
          {mounted.map((box) => {
            const page = pages[box.index]!;
            return (
              <div
                key={page.id}
                role="group"
                data-page=""
                aria-label={`Page ${box.index + 1}`}
                className="absolute border border-paper-line has-[[data-dragging]]:z-10"
                onContextMenu={(event) => openMenu(event, page.id)}
                style={{ top: box.top, left: Math.max(spacing.padding, (contentWidth - box.width) / 2) }}
              >
                <PagePaintScope>
                  <PageCanvas
                    docId={page.docId}
                    pageIndex={page.sourceIndex}
                    rotation={page.rotation}
                    revision={page.revision}
                    hideEditable
                    width={box.width}
                    height={box.height}
                    priority={Math.abs(box.index - current)}
                  />
                  <SearchHighlight page={page} zoom={zoom} width={box.width} height={box.height} />
                  <PageTextLayer
                    onEmptyDoubleTap={doubleTap}
                    page={page}
                    zoom={zoom}
                    width={box.width}
                    height={box.height}
                  />
                  <FormLayer page={page} zoom={zoom} width={box.width} height={box.height} />
                  <AnnotationLayer page={page} zoom={zoom} width={box.width} height={box.height} />
                </PagePaintScope>
              </div>
            );
          })}
        </div>
      </div>
      {menu && menuIndex >= 0 && (
        <PageMenu
          key={menu.id}
          rail={{
            count: pages.length,
            move: (index) => {
              move([menu.id], index);
              setMenu(null);
              goToPage(index);
            },
          }}
          anchor={menu}
          number={menuIndex + 1}
          canMove={pages.length > 1}
          canDelete={canDeletePage(pages.length)}
          onDismiss={() => setMenu(null)}
          onDelete={() => {
            remove([menu.id]);
            setMenu(null);
          }}
        />
      )}
    </>
  );
}
