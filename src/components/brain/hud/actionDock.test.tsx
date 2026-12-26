import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { moveInput } from '@/lib/brain/moveInput';
import { usePressAndHold } from '@/hooks/usePressAndHold';
import { ActionDock, GameAction } from './ActionDock';
import { Joystick } from './Joystick';

vi.mock('@/components/brain/sea/ShipWheel', () => ({ CrewJoystickSkin: () => null }));

afterEach(cleanup);

/** jsdom's PointerEvent drops these fields unless they are set on the event. */
function pointer(el: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', pointerId: number, clientX = 0, clientY = 0, button = 0) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button, clientX, clientY });
  Object.defineProperty(e, 'pointerId', { value: pointerId });
  act(() => { el.dispatchEvent(e); });
}

function HoldButton({ onDone }: { onDone: () => void }) {
  const hold = usePressAndHold(onDone, { durationMs: 60 });
  return <GameAction label="Sit" text="Sit" hold={hold.bind} progress={hold.progress} onKeyboard={onDone} />;
}

describe('the action dock', () => {
  it('draws a button in its row, wherever it was rendered, and none while the controls are put away', () => {
    const jump = <GameAction row="steady" label="Jump" onPress={() => {}} />;
    const view = render(<>{jump}<ActionDock /></>);
    expect(screen.getByTestId('dock-steady')).toContainElement(screen.getByRole('button', { name: 'Jump' }));
    view.rerender(<>{jump}</>);
    expect(screen.queryByRole('button', { name: 'Jump' })).toBeNull();
  });

  it('acts on the press itself, once, since a second finger makes no click', () => {
    const go = vi.fn();
    render(<><ActionDock /><GameAction label="Run" onPress={go} /></>);
    const run = screen.getByRole('button', { name: 'Run' });
    pointer(run, 'pointerdown', 2);
    expect(go).toHaveBeenCalledTimes(1);
    fireEvent.click(run, { detail: 1 });
    expect(go).toHaveBeenCalledTimes(1);
    fireEvent.click(run, { detail: 0 });
    expect(go).toHaveBeenCalledTimes(2);
  });

  it('lets go only over the button for what cannot be taken back', () => {
    const drop = vi.fn();
    render(<><ActionDock /><GameAction label="Drop" onRelease={drop} /></>);
    const el = screen.getByRole('button', { name: 'Drop' });
    pointer(el, 'pointerdown', 1);
    pointer(el, 'pointerup', 1, 500, 500);
    expect(drop).not.toHaveBeenCalled();
    // Released here, but pressed elsewhere or with the right button.
    pointer(el, 'pointerup', 1);
    pointer(el, 'pointerdown', 1, 0, 0, 2);
    pointer(el, 'pointerup', 1, 0, 0, 2);
    expect(drop).not.toHaveBeenCalled();
    pointer(el, 'pointerdown', 1);
    pointer(el, 'pointerup', 1);
    expect(drop).toHaveBeenCalledTimes(1);
  });

  it('keeps walking on one finger while another holds a button to the end', async () => {
    const sit = vi.fn();
    render(<><Joystick /><ActionDock /><HoldButton onDone={sit} /></>);
    const stick = screen.getByTestId('joystick');
    pointer(stick, 'pointerdown', 1, 0, -50);
    expect(moveInput.fwd).toBeCloseTo(1);
    const button = screen.getByRole('button', { name: 'Sit' });
    pointer(button, 'pointerdown', 2);
    // Another finger over the stick neither steers nor stops it.
    pointer(stick, 'pointermove', 2, 50, 0);
    pointer(stick, 'pointerup', 2);
    expect(moveInput.fwd).toBeCloseTo(1);
    await vi.waitFor(() => expect(sit).toHaveBeenCalledTimes(1));
    expect(moveInput.fwd).toBeCloseTo(1);
    pointer(stick, 'pointerup', 1);
    expect(moveInput).toEqual({ fwd: 0, right: 0 });
  });
});
