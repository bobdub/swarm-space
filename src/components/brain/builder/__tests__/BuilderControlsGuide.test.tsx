import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

let mobile = false;
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => mobile }));

import { BuilderControlsGuide, CONTROL_GROUPS } from '@/components/brain/builder/BuilderControlsGuide';

describe('BuilderControlsGuide', () => {
  beforeEach(() => { mobile = false; });

  it('opens on moving and looking, with the keys on desktop', () => {
    render(<BuilderControlsGuide />);
    expect(screen.getByText('Walk')).toBeTruthy();
    expect(screen.getByText('Shift').tagName).toBe('KBD');
  });

  it('lists touches and no keys on a phone', () => {
    mobile = true;
    const { container } = render(<BuilderControlsGuide />);
    for (const g of CONTROL_GROUPS) {
      const head = screen.getByTestId(`builder-controls-${g.id}`);
      if (head.getAttribute('aria-expanded') === 'false') fireEvent.click(head);
      expect(container.querySelector('kbd')).toBeNull();
      expect(screen.getAllByText(g.controls[0].touch).length).toBeGreaterThan(0);
    }
  });

  it('opens one group at a time', () => {
    render(<BuilderControlsGuide />);
    fireEvent.click(screen.getByTestId('builder-controls-raven'));
    expect(screen.getByText('Lift off and climb')).toBeTruthy();
    expect(screen.queryByText('Walk')).toBeNull();
  });
});
