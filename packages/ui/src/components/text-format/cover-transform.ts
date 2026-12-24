/** A transform and the origin it is applied around. */
export interface CoverTransform {
  readonly transform: string;
  readonly origin: string;
}

/**
 * Builds the transform that paints an inflated box at its original size, rotated about the centre it opened with.
 * @param width The on-screen box width in CSS pixels.
 * @param height The on-screen box height in CSS pixels.
 * @param inflate The layout inflation factor.
 * @param rotation Page rotation in degrees.
 * @returns The CSS transform and origin, or undefined when nothing changes.
 */
export function coverTransform(
  width: number,
  height: number,
  inflate: number,
  rotation: number,
): CoverTransform | undefined {
  if (inflate === 1 && !rotation) return undefined;
  const cx = (width * inflate) / 2;
  const cy = (height * inflate) / 2;
  const spin = rotation ? ` translate(${cx}px, ${cy}px) rotate(${rotation}deg) translate(${-cx}px, ${-cy}px)` : "";
  // The pivot is the middle of the box as it opened, so text that grows never shifts a turned box.
  return { transform: `${inflate === 1 ? "" : `scale(${1 / inflate})`}${spin}`.trim(), origin: "0 0" };
}
