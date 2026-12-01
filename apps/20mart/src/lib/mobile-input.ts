'use client';

import type { ChangeEvent } from 'react';
import { normalizeMobileEdit } from '@20mart/shared';

/**
 * onChange handler for a 10-digit mobile input: normalises the edit (see normalizeMobileEdit) and keeps
 * the cursor beside the digit being edited instead of jumping to the end.
 */
export function mobileChangeHandler(current: string, set: (v: string) => void) {
  return (e: ChangeEvent<HTMLInputElement>) => {
    const el = e.target;
    const { value, caret } = normalizeMobileEdit(el.value, el.selectionStart ?? el.value.length, current);
    set(value);
    requestAnimationFrame(() => {
      if (document.activeElement === el) el.setSelectionRange(caret, caret);
    });
  };
}
