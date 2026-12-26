import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/world/boundaryMarker', async (orig) => ({
  ...(await orig<typeof import('@/lib/world/boundaryMarker')>()),
  blockStatus: (cx: number) => (cx === 3 ? { status: 'commons', plot: { id: 'bare:x' } } : { status: cx === 1 ? 'own' : 'free', plot: null }),
}));

import { HeldToolHUD } from '../HeldToolHUD';
import { ActionDock } from '@/components/brain/hud/ActionDock';
import { BOUNDARY_MARKER_ID, resetMarkerHold, setMarkerHold } from '@/lib/world/boundaryMarker';
import { setHeldTool } from '@/lib/world/heldToolStore';

beforeEach(() => { setHeldTool({ prefabId: BOUNDARY_MARKER_ID } as never); });
afterEach(() => { cleanup(); setHeldTool(null); resetMarkerHold(); setMarkerHold({ mode: 'land' }); });

describe('the Boundary Marker set to Road', () => {
  it('paves your own land or bare public land, and says it becomes public with no refund', () => {
    render(<><ActionDock /><HeldToolHUD selfId="me" /></>);
    act(() => setMarkerHold({ mode: 'road', target: { cx: 1, cz: 0 } }));
    expect(screen.getByTestId('boundary-marker-hold')).toBeEnabled();
    expect(screen.getByTestId('boundary-marker-status')).toHaveTextContent(/becomes public, no refund/);
    act(() => setMarkerHold({ target: { cx: 2, cz: 0 } }));
    expect(screen.getByTestId('boundary-marker-hold')).toBeDisabled();
    expect(screen.getByTestId('boundary-marker-status')).toHaveTextContent(/Buy this land first/);
    act(() => setMarkerHold({ target: { cx: 3, cz: 0 } }));
    expect(screen.getByTestId('boundary-marker-hold')).toBeEnabled();
    expect(screen.getByTestId('boundary-marker-status')).toHaveTextContent(/Public land · hold to lay road/);
  });
});
