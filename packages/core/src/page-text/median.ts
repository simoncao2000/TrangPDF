/**
 * @param values Numbers.
 * @returns The middle one, or undefined for none.
 */
export function median(values: readonly number[]): number | undefined {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}
