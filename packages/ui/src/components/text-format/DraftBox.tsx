import type { ComponentProps } from "react";
import { draftTransform } from "./draft-transform";

interface DraftBoxProps extends Pick<
  ComponentProps<"div">,
  "children" | "onKeyDownCapture" | "onPointerDownCapture" | "style"
> {
  width: number;
  height: number;
  /** Factor the content is laid out larger by and painted smaller by, so on-screen size is unchanged. */
  inflate?: number;
  /** Page rotation in degrees, applied around the centre of the line box. */
  rotation?: number;
}

/**
 * The space a draft is laid out in: at least as large as the text was on the page, and turned with it.
 * @param props The original text's size, how the draft is scaled and turned, and its content.
 * @returns The box and its contents.
 */
export function DraftBox({ width, height, inflate = 1, rotation = 0, style, ...content }: DraftBoxProps) {
  const placed = draftTransform(width, height, inflate, rotation);
  return (
    <div
      {...content}
      data-inflate={inflate === 1 ? undefined : inflate}
      className="absolute grid w-max items-center"
      style={{
        // The page writer places every letter by its own width.
        fontKerning: "none",
        fontVariantLigatures: "none",
        ...style,
        transform: placed?.transform,
        transformOrigin: placed?.origin,
        minWidth: width * inflate,
        minHeight: height * inflate,
      }}
    />
  );
}
