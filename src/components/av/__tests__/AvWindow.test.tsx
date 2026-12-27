import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../TileVideo', () => ({
  TileVideo: ({ stream, screenView, screenOf }: { stream: { id: string }; screenView?: string; screenOf?: string }) => (
    <div data-testid={`video-${stream.id}`} data-view={screenView} data-of={screenOf} />
  ),
}));

import { AvStage } from '../AvStage';
import { AvWindow } from '../AvWindow';
import { WatchAgainButton } from '../WatchAgainButton';
import { SELF_ID, buildAvPeople, type AvPerson } from '../avPeople';

const media = (id: string) => ({ id }) as unknown as MediaStream;
const person = (id: string, on: { camera?: boolean; screen?: boolean } = {}): AvPerson => ({
  id, name: id, isSelf: id === SELF_ID, muted: false,
  camera: on.camera ? media(`${id}-cam`) : null,
  screen: on.screen ? media(`${id}-screen`) : null,
});

describe('AvWindow', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.assign(window, { innerWidth: 1280, innerHeight: 800 });
  });

  it('stays away while nobody shows a picture', () => {
    render(<AvWindow people={[person(SELF_ID), person('ana')]} />);
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('gives everyone a tile, camera or not', () => {
    render(<AvWindow people={[person(SELF_ID), person('ana', { camera: true })]} />);
    const grid = screen.getByTestId('av-grid');
    expect(grid.children).toHaveLength(2);
    expect(within(grid).getByTestId('video-ana-cam')).toBeTruthy();
  });

  it("fills the main slot with a share and puts the sharer's camera in its corner", () => {
    render(<AvWindow people={[person(SELF_ID, { camera: true }), person('ana', { camera: true, screen: true })]} />);
    const main = screen.getByTestId('av-main');
    expect(within(main).getByTestId('video-ana-screen').dataset).toMatchObject({ view: 'full', of: 'ana' });
    const corner = within(main).getByTestId('av-sharer-camera');
    expect(corner.className).toMatch(/bottom-1 right-1/);
    expect(within(corner).getByTestId('video-ana-cam')).toBeTruthy();
    expect(screen.getAllByTestId('video-ana-cam')).toHaveLength(1);
    expect(within(screen.getByTestId('av-strip')).getByTestId('video-self-cam')).toBeTruthy();
  });

  it('keeps one share large at a time and lets the viewer pick', () => {
    render(<AvWindow people={[person(SELF_ID), person('ana', { screen: true }), person('bo', { screen: true })]} />);
    expect(screen.getByTestId('video-ana-screen').dataset.view).toBe('full');
    expect(screen.getByTestId('video-bo-screen').dataset.view).toBe('preview');
    fireEvent.click(screen.getByRole('button', { name: "Watch bo's screen" }));
    expect(screen.getByTestId('video-bo-screen').dataset.view).toBe('full');
    expect(screen.getByTestId('video-ana-screen').dataset.view).toBe('preview');
  });

  it('asks for the small picture in a small window and the full one when expanded', () => {
    Object.assign(window, { innerWidth: 390 });
    render(<AvWindow people={[person('ana', { screen: true })]} />);
    expect(screen.getByTestId('video-ana-screen').dataset.view).toBe('preview');
    fireEvent.click(screen.getByRole('button', { name: 'Show call video full size' }));
    expect(screen.getByTestId('video-ana-screen').dataset.view).toBe('full');
  });

  it('draws nothing while docked, and a new share brings it back', () => {
    const { rerender } = render(<AvWindow people={[person('ana', { screen: true }), person('bo')]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dock call video to the bottom' }));
    expect(screen.queryByTestId('video-ana-screen')).toBeNull();
    rerender(<AvWindow people={[person('ana', { screen: true }), person('bo', { screen: true })]} />);
    expect(screen.getByTestId('video-ana-screen')).toBeTruthy();
  });

  it("closes someone else's share from its top bar, leaving nothing behind, until it is asked for again", () => {
    const people = [person(SELF_ID), person('cy', { screen: true })];
    const shown = (list: AvPerson[]) => <><AvWindow people={list} /><WatchAgainButton people={list} /></>;
    const view = render(shown(people));
    const dock = screen.getByRole('button', { name: 'Dock call video to the bottom' });
    const close = screen.getByRole('button', { name: "Close cy's screen" });
    expect(dock.nextElementSibling).toBe(close);
    fireEvent.click(close);
    expect(screen.queryByTestId('video-cy-screen')).toBeNull();
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    // Another page of the same call draws a new window: still closed.
    view.unmount();
    const { rerender } = render(shown(people));
    expect(screen.queryByRole('region')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: "Watch cy's screen" }));
    expect(screen.getByTestId('video-cy-screen')).toBeTruthy();
    expect(screen.queryByRole('button', { name: "Watch cy's screen" })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: "Close cy's screen" }));
    // Their next share is a new one, so it opens.
    rerender(shown([person(SELF_ID), { ...people[1], screen: media('cy-next') }]));
    expect(screen.getByTestId('video-cy-next')).toBeTruthy();
    // One's own has no X: closing must not pass for Stop sharing.
    rerender(shown([person(SELF_ID, { screen: true })]));
    expect(screen.queryByRole('button', { name: /^Close/ })).toBeNull();
  });

  it('gives a stage without a window bar an X of its own, and the way back on the tile', () => {
    render(<AvStage closable people={[person(SELF_ID), person('di', { screen: true })]} />);
    fireEvent.click(screen.getByRole('button', { name: "Close di's screen" }));
    expect(screen.queryByTestId('video-di-screen')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: "Watch di's screen" }));
    expect(screen.getByTestId('video-di-screen')).toBeTruthy();
  });

  it("hides one peer's camera for this viewer, on every page and after it is turned off and on, until it is shown again", () => {
    const people = [person(SELF_ID, { camera: true }), person('eve', { camera: true }), person('fay', { camera: true })];
    const view = render(<AvWindow people={people} />);
    // One's own camera has its own off switch, so no eye.
    expect(screen.getAllByRole('button', { name: /^Hide .* camera$/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: "Hide eve's camera" }));
    expect(screen.queryByTestId('video-eve-cam')).toBeNull();
    expect(screen.getByTestId('video-fay-cam')).toBeTruthy();
    expect(screen.getByTestId('av-grid').children).toHaveLength(3);
    // Another page of the same call; eve's camera goes off, then on as a new picture.
    view.unmount();
    const { rerender } = render(<AvWindow people={[person(SELF_ID), person('eve')]} />);
    expect(screen.queryByRole('region')).toBeNull();
    rerender(<AvWindow people={[person(SELF_ID), { ...person('eve'), camera: media('eve-next') }]} />);
    expect(screen.queryByTestId('video-eve-next')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: "Show eve's camera" }));
    expect(screen.getByTestId('video-eve-next')).toBeTruthy();
  });

  it("hides a sharer's camera without closing their screen, and leaves the way back in the corner", () => {
    render(<AvStage people={[person(SELF_ID), person('gus', { camera: true, screen: true })]} />);
    fireEvent.click(screen.getByRole('button', { name: "Hide gus's camera" }));
    expect(screen.queryByTestId('video-gus-cam')).toBeNull();
    expect(screen.getByTestId('video-gus-screen')).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('av-main')).getByRole('button', { name: "Show gus's camera" }));
    expect(screen.getByTestId('video-gus-cam')).toBeTruthy();
  });

  it('moves where it is dragged', () => {
    render(<AvWindow people={[person('ana', { camera: true })]} />);
    const win = screen.getByRole('region');
    const left = parseFloat(win.style.left);
    expect(left).toBeGreaterThan(640);
    fireEvent.pointerDown(win.firstElementChild!, { button: 0, clientX: 900, clientY: 600 });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 600 });
    fireEvent.pointerUp(window);
    expect(parseFloat(win.style.left)).toBe(left - 400);
  });
});

describe('buildAvPeople', () => {
  const track = (over = {}) => ({ enabled: true, muted: false, readyState: 'live', ...over });
  const stream = (over = {}) => ({ getVideoTracks: () => [track(over)] }) as unknown as MediaStream;
  const peer = (over = {}) => ({ peerId: 'peer-12345678', username: 'Peer', stream: stream(), isMuted: false, isVideoEnabled: true, joinedAt: '', ...over });
  const self = { name: 'me', muted: false, cameraOn: false, stream: stream(), screen: null };

  it('counts a camera only while a picture arrives, and a quiet share while it lives', () => {
    const camera = (over: object) => buildAvPeople({ participants: [peer(over)], self })[1];
    expect(camera({}).camera).not.toBeNull();
    expect(camera({ isVideoEnabled: false }).camera).toBeNull();
    expect(camera({ stream: stream({ muted: true }) }).camera).toBeNull();
    expect(camera({ screenStream: stream({ muted: true }) }).screen).not.toBeNull();
    expect(camera({ screenStream: stream({ readyState: 'ended' }) }).screen).toBeNull();
    expect(camera({}).name).toBe('peer-123');
  });

  it('reopens where it was left, but never over the controls it is told to keep clear', () => {
    const left = { x: 900, y: 400, w: 370, h: 300 };
    const open = () => {
      const view = render(<AvWindow dockBottomPx={240} people={[person('ana', { camera: true })]} />);
      const top = screen.getByRole('region').style.top;
      view.unmount();
      return top;
    };
    localStorage.setItem('swarm:av-window:people', JSON.stringify(left));
    expect(open()).toBe('260px');
    localStorage.setItem('swarm:av-window:people', JSON.stringify({ ...left, x: 100 }));
    expect(open()).toBe('400px');
  });
});
