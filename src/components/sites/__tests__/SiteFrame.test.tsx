import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SITE_ERROR } from '@/lib/sites/siteSandbox';
import { SiteFrame } from '../SiteFrame';

const frameOf = (container: HTMLElement) => container.querySelector('iframe') as HTMLIFrameElement;
const send = (source: Window | null, data: unknown) =>
  fireEvent(window, new MessageEvent('message', { source, data }));

describe('SiteFrame', () => {
  it('shows the site only inside a scripts-only sandbox', () => {
    const { container } = render(<SiteFrame document="<p>hello</p>" title="My site" />);
    const frame = frameOf(container);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.title).toBe('My site');
    expect(frame.getAttribute('src')).toBeNull();
    expect(frame.srcdoc).toContain('hello');
  });

  it('starts a fresh frame for a new page, and keeps it for a new title', () => {
    const { container, rerender } = render(<SiteFrame document="one" title="a" />);
    const first = frameOf(container);
    rerender(<SiteFrame document="one" title="b" />);
    expect(frameOf(container)).toBe(first);
    rerender(<SiteFrame document="two" title="b" />);
    expect(frameOf(container)).not.toBe(first);
  });

  it('passes on error reports from its own frame only', () => {
    const onError = vi.fn();
    const { container } = render(<SiteFrame document="x" title="x" onError={onError} />);
    const own = frameOf(container).contentWindow;
    send(window, { type: SITE_ERROR, message: 'from elsewhere' });
    send(own, { type: 'other', message: 'wrong type' });
    send(own, { type: SITE_ERROR, message: { not: 'text' } });
    send(own, null);
    expect(onError).not.toHaveBeenCalled();
    send(own, { type: SITE_ERROR, message: 'y'.repeat(9000) });
    expect(onError).toHaveBeenCalledExactlyOnceWith('y'.repeat(500));
  });

  it('stops listening to a page that never stops failing', () => {
    const onError = vi.fn();
    const { container } = render(<SiteFrame document="x" title="x" onError={onError} />);
    for (let i = 0; i < 200; i += 1) send(frameOf(container).contentWindow, { type: SITE_ERROR, message: 'no' });
    expect(onError).toHaveBeenCalledTimes(50);
  });
});
