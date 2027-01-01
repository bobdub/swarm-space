/** When the parts of a yard are joined, joined anew, and not joined at all. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

const stage = vi.hoisted(() => ({ gl: {} as object }));
vi.mock('@react-three/fiber', () => ({ useFrame: () => {}, useThree: (pick: (s: { gl: object }) => unknown) => pick(stage) }));

import { Still, StillYard } from '../Still';
import { JettyMesh } from '../sea/JettyMesh';
import { Joiner } from '@/lib/brain/stillParts';
import { getVillageDockSite } from '@/lib/brain/sea/dockSite';

afterEach(() => { cleanup(); vi.restoreAllMocks(); stage.gl = {}; });

describe('Still', () => {
  it('joins anew when what it depends on changes, and only then', () => {
    const add = vi.spyOn(Joiner.prototype, 'add').mockImplementation(() => {});
    const yard = (of: string) => <StillYard><Still of={of}><group /></Still></StillYard>;
    const view = render(yard('on'));
    view.rerender(yard('on'));
    expect(add).toHaveBeenCalledTimes(1);
    view.rerender(yard('off'));
    expect(add).toHaveBeenCalledTimes(2);
  });

  it('joins nothing for the renderer without WebGL', () => {
    const add = vi.spyOn(Joiner.prototype, 'add').mockImplementation(() => {});
    stage.gl = { isSoftRenderer: true };
    render(<StillYard><Still><group /></Still></StillYard>);
    expect(add).not.toHaveBeenCalled();
  });

  it('joins a jetty anew when it is moved', () => {
    const add = vi.spyOn(Joiner.prototype, 'add').mockImplementation(() => {});
    const site = getVillageDockSite()!;
    const view = render(<JettyMesh site={site} />);
    view.rerender(<JettyMesh site={{ ...site }} />);
    expect(add).toHaveBeenCalledTimes(2);
  });
});
