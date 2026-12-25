/*
 * Trimming by walking in from the ends. An expression such as `/\/+$/` takes quadratic time on a
 * long run that is not at the end, and these run on input a caller chooses.
 */

/** `value` without the characters of `chars` at its end. */
export function trimTrailing(value: string, chars: string): string {
  let end = value.length;
  while (end > 0 && chars.includes(value[end - 1] as string)) end -= 1;
  return value.slice(0, end);
}

/** `value` without the characters of `chars` at either end. */
export function trimSurrounding(value: string, chars: string): string {
  const trimmed = trimTrailing(value, chars);
  let start = 0;
  while (start < trimmed.length && chars.includes(trimmed[start] as string)) start += 1;
  return trimmed.slice(start);
}
