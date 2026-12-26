import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionDock } from '@/components/brain/hud/ActionDock';
import { PlacementControls } from '@/components/world/PlacementControls';
import { USER_HOUSE_ID } from '@/lib/brain/prefabHouseCatalog';
import type { Vec3 } from '@/lib/brain/earth';
import { clearPendingCast, getPendingCast, setCastCommitter, setPendingCast, subscribeCast, type PendingCast } from '@/lib/world/assetCaster';
import { gridAlignedYaw } from '@/lib/world/structureFrame';

function Hud() {
  const [cast, setCast] = useState<PendingCast | null>(null);
  useEffect(() => subscribeCast(setCast), []);
  return <><ActionDock /><PlacementControls cast={cast} /></>;
}

const inHand = (prefabId: string, kind: 'prefab' | 'portal' = 'prefab', over: Partial<PendingCast> = {}) => act(() => setPendingCast({
  kind, payload: { prefabId }, ghost: { kind: 'box', w: 1, h: 1, d: 1, color: '#fff' }, hitPoint: [0, 0, 0], onConfirm: () => {}, ...over,
}));

function press(name: string) {
  const el = screen.getByRole('button', { name });
  for (const type of ['pointerdown', 'pointerup']) {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'pointerId', { value: 1 });
    act(() => { el.dispatchEvent(e); });
  }
}

afterEach(() => { act(() => clearPendingCast()); cleanup(); });

describe('the buttons for the building in hand', () => {
  it('stand under the joystick while something is in hand, and only then', () => {
    render(<Hud />);
    expect(screen.queryByRole('button', { name: 'Turn left' })).toBeNull();
    inHand(USER_HOUSE_ID);
    for (const name of ['Turn left', 'Turn right', 'Cancel', 'Place']) {
      expect(screen.getByTestId('dock-prompt')).toContainElement(screen.getByRole('button', { name }));
    }
    // Buildings stand on the ground.
    expect(screen.queryByRole('button', { name: 'Raise' })).toBeNull();
  });

  it('turn a house a quarter at each press, which squaring up with the land keeps', () => {
    render(<Hud />);
    const spot: Vec3 = [0, 0.6, 0.8];
    const yaw = gridAlignedYaw(spot, 0.3);
    inHand(USER_HOUSE_ID, 'prefab', { yaw });
    press('Turn right');
    expect(gridAlignedYaw(spot, getPendingCast()!.yaw)).toBeCloseTo(yaw + Math.PI / 2);
    press('Turn left');
    press('Turn left');
    expect(gridAlignedYaw(spot, getPendingCast()!.yaw)).toBeCloseTo(yaw - Math.PI / 2);
  });

  it('turn a wall in small steps, and raise it from where it stands', () => {
    render(<Hud />);
    inHand('wall_wood', 'prefab', { upOffset: 2 });
    press('Turn right');
    expect(getPendingCast()!.yaw).toBeCloseTo(Math.PI / 12);
    press('Raise');
    expect(getPendingCast()).toMatchObject({ heightByHand: true });
    expect(getPendingCast()!.upOffset).toBeGreaterThan(2);
  });

  it('place through the check at the ghost, and cancel', () => {
    render(<Hud />);
    const commit = vi.fn();
    const off = setCastCommitter(commit);
    inHand(USER_HOUSE_ID);
    press('Place');
    expect(commit).toHaveBeenCalledTimes(1);
    off();
    press('Cancel');
    expect(getPendingCast()).toBeNull();
  });
});
