'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';

/** Focused pages (sign-in) render without the store header, footer and mobile navigation. */
const FOCUSED = [/^\/auth(\/|$)/];

export function SiteChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '';
  return FOCUSED.some((r) => r.test(pathname)) ? null : <>{children}</>;
}
