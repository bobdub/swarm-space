import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useCallBarSlot } from './callBarSlot';

/** How far down a running call's bar or panel starts. */
export function useCallBarTop(): string {
  // The new tab page has its wifi in the corner (NewTab) in place of the app's header.
  return useLocation().pathname === '/new-tab' ? '3.25rem' : 'calc(var(--app-header-h, 4.5rem) + 1rem)';
}

/**
 * The small bar of a call running while another page is open. It sits in the app's header, which grows
 * to hold it, so it covers nothing. A page with no header has it float top right, under the wifi.
 */
export function CallBar({ label, children }: { label: string; children: ReactNode }) {
  const slot = useCallBarSlot();
  const top = useCallBarTop();
  const bar = (
    <div
      role="region"
      aria-label={label}
      style={slot ? undefined : { top }}
      className={cn(
        'flex items-center gap-1 rounded-full border border-border bg-card/95 px-2 py-1',
        slot ? 'min-w-0 max-w-full' : 'fixed right-3 z-40 max-w-[calc(100vw-1.5rem)] shadow-lg backdrop-blur',
      )}
    >
      {children}
    </div>
  );
  return slot ? createPortal(bar, slot) : bar;
}
