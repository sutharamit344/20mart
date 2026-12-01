/**
 * Normalises an edit of a 10-digit Indian mobile input (the +91 prefix is shown outside the field).
 *
 *  - Non-digits (spaces, dashes, brackets, "+") are removed.
 *  - Up to 10 digits: kept as they are (typing, deleting and backspace behave normally).
 *  - Extra digits typed or pasted into a field that already holds 10 digits are ignored, so the
 *    existing number is never shifted and its first digit is never dropped.
 *  - A pasted/autofilled number longer than 10 digits loses a leading "0" only when it is exactly 11
 *    digits (0 + 10) and a leading "91" only when it is exactly 12 digits (91 + 10); anything else
 *    keeps its first 10 digits.
 *
 * `caret` is the cursor position in `raw` (selectionStart); the returned caret is the matching
 * position in the normalised value, so the cursor stays next to the digit the shopper was editing.
 */
export function normalizeMobileEdit(raw: string, caret: number = raw.length, previous = ''): { value: string; caret: number } {
  const digits = raw.replace(/\D/g, '');
  const before = raw.slice(0, Math.max(0, Math.min(caret, raw.length))).replace(/\D/g, '').length;
  if (digits.length <= 10) return { value: digits, caret: before };

  const prev = previous.replace(/\D/g, '');
  if (prev.length === 10 && isSubsequence(prev, digits)) {
    // Input added to a full field: ignore it and put the cursor back where it was.
    return { value: prev, caret: clamp(before - (digits.length - prev.length)) };
  }
  let cut = 0;
  if (digits.length === 11 && digits.startsWith('0')) cut = 1;
  else if (digits.length === 12 && digits.startsWith('91')) cut = 2;
  return { value: digits.slice(cut, cut + 10), caret: clamp(before - cut) };
}

/** Plain-string form of {@link normalizeMobileEdit} for pasted or stored values. */
export const normalizeMobileInput = (raw: string, previous = '') => normalizeMobileEdit(raw, raw.length, previous).value;

const clamp = (n: number) => Math.max(0, Math.min(10, n));

function isSubsequence(needle: string, hay: string) {
  let i = 0;
  for (const ch of hay) if (ch === needle[i]) i++;
  return i === needle.length;
}
