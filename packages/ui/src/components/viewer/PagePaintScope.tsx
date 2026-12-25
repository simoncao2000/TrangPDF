import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPagePaint, PagePaintContext } from "./page-paint";

/** @param props The layers of one mounted page. @returns The same layers with a shared paint notification. */
export function PagePaintScope({ children }: { children: ReactNode }) {
  const [paint] = useState(createPagePaint);
  useLayoutEffect(() => paint.clear, [paint]);
  return <PagePaintContext.Provider value={paint}>{children}</PagePaintContext.Provider>;
}
