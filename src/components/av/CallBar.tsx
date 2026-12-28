import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

/** How far down a running call's bar or panel starts. */
export function useCallBarTop(): string {
  // The new tab page has its wifi in the corner (NewTab) in place of the app's header.
  return useLocation().pathname === '/new-tab' ? '3.25rem' : 'calc(var(--app-header-h, 4.5rem) + 1rem)';
}

/** The small bar of a call running while another page is open: top right, over the page and under the wifi. */
export function CallBar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="region"
      aria-label={label}
      style={{ top: useCallBarTop() }}
      className="fixed right-3 z-40 flex max-w-[calc(100vw-1.5rem)] items-center gap-1 rounded-full border border-border bg-card/95 px-2 py-1 shadow-lg backdrop-blur"
    >
      {children}
    </div>
  );
}
