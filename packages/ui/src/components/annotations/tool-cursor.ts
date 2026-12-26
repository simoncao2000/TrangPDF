/**
 * @param paths Palette icon strokes.
 * @param size The width and height in pixels.
 * @param rest The hotspot, and the cursor to use when pictures are not supported.
 * @returns A high contrast page cursor.
 */
function iconCursor(paths: readonly string[], size: number, rest: string) {
  const drawing = paths.map((d) => `<path d="${d}"/>`).join("");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
    'stroke-linecap="round" stroke-linejoin="round">' +
    `<g fill="#2a2a26" stroke="white" stroke-width="2">${drawing}</g>` +
    `<g fill="#2a2a26" stroke="#2a2a26" stroke-width="1">${drawing}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${rest}`;
}

export const DRAW_CURSOR = iconCursor(
  ["M18.414 2.586a2 2 0 0 1 2.828 2.828L7 19.657 3 21l1.343-4z"],
  14,
  "2 12, crosshair",
);
export const HIGHLIGHT_CURSOR = iconCursor(
  ["m9 11-6 6v3h9l3-3", "m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"],
  14,
  "2 12, crosshair",
);
export const SELECT_CURSOR = iconCursor(
  [
    "M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 " +
      "6.126a.5.5 0 0 1-.947.063z",
  ],
  20,
  "3 3, default",
);
