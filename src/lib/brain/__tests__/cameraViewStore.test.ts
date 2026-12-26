import { afterEach, describe, expect, it } from 'vitest';
import { getBuilderTopView } from '../builderCameraStore';
import { getCameraView, setCameraView, setCloseUpRoom, toggleShoulderView, toggleTopView } from '../cameraViewStore';

describe('the view in a house', () => {
  afterEach(() => { setCloseUpRoom(false); setCameraView('third'); });

  it.each(['third', 'first'] as const)('is close-up inside and goes back to %s outside', (chosen) => {
    setCameraView(chosen);
    setCloseUpRoom(true);
    expect(getCameraView()).toBe('first');
    setCloseUpRoom(false);
    expect(getCameraView()).toBe(chosen);
  });

  it('stays close-up when the view is switched, and keeps the choice made outside', () => {
    setCloseUpRoom(true);
    toggleShoulderView();
    expect(getCameraView()).toBe('first');
    setCloseUpRoom(false);
    expect(getCameraView()).toBe('third');
  });

  it('still opens the overhead view, and comes back from it close-up', () => {
    setCloseUpRoom(true);
    toggleTopView();
    expect(getCameraView()).toBe('top');
    expect(getBuilderTopView()).toBe(true);
    toggleTopView();
    expect(getCameraView()).toBe('first');
    toggleTopView();
    toggleShoulderView();
    expect(getCameraView()).toBe('first');
    expect(getBuilderTopView()).toBe(false);
  });

  it('comes back from the overhead view to the ground view chosen outside', () => {
    toggleTopView();
    toggleTopView();
    expect(getCameraView()).toBe('third');
    toggleTopView();
    toggleShoulderView();
    expect(getCameraView()).toBe('first');
  });
});
