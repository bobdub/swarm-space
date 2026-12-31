import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionDock } from '@/components/brain/hud/ActionDock';
import { moveInput } from '@/lib/brain/moveInput';
import { getRavenBerth } from '@/lib/raven/ship/berth';
import { RavenFlight } from '@/lib/raven/ship/flight';
import { PilotControls } from './PilotControls';

/** A pilot at the controls, without a world under them. */
function seated() {
  const raven = new RavenFlight(getRavenBerth()!, () => 'ann', () => 'ann');
  Object.assign(raven, { self: { id: 'ann', x: 0, y: 0, z: -14.5 } });
  expect(raven.takeControls(1000)).toBe(true);
  return raven;
}
const press = (name: string) => {
  const b = screen.getByRole('button', { name });
  fireEvent.pointerDown(b, { pointerId: 1 });
  fireEvent.pointerUp(b, { pointerId: 1 });
};

afterEach(() => { moveInput.fwd = moveInput.right = 0; vi.restoreAllMocks(); });

describe('the autopilot button', () => {
  it('offers the places to go, sets off for the one chosen, and turns off again', async () => {
    const raven = seated();
    render(<><ActionDock /><PilotControls raven={raven} mobile={false} /></>);
    press('Autopilot');
    expect(screen.getByRole('button', { name: 'Home' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'The Moon' }));
    expect(raven.autopilot()).toMatchObject({ k: 'moon' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Turn the autopilot off' })).toBeTruthy());
    expect(screen.queryByRole('group', { name: 'Autopilot: where to?' })).toBeNull();
    press('Turn the autopilot off');
    expect(raven.autopilot()).toBeNull();
  });

  it('takes a second finger’s press, which makes no click, but not a scroll', () => {
    const raven = seated();
    render(<><ActionDock /><PilotControls raven={raven} mobile /></>);
    press('Autopilot');
    const moon = screen.getByRole('button', { name: 'The Moon' });
    fireEvent.pointerDown(moon, { pointerId: 2, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(moon, { pointerId: 2, clientX: 50, clientY: 90 });
    expect(raven.autopilot()).toBeNull();
    fireEvent.pointerDown(moon, { pointerId: 2, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(moon, { pointerId: 2, clientX: 52, clientY: 51 });
    expect(raven.autopilot()).toMatchObject({ k: 'moon' });
  });

  it('gives way to the joystick', async () => {
    const raven = seated();
    render(<><ActionDock /><PilotControls raven={raven} mobile /></>);
    press('Autopilot');
    fireEvent.click(screen.getByRole('button', { name: 'Cindra' }));
    expect(raven.autopilot()).not.toBeNull();
    act(() => { moveInput.right = 1; });
    await waitFor(() => expect(raven.autopilot()).toBeNull());
  });
});
