import { act, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OneByOne } from '../OneByOne';

afterEach(() => vi.unstubAllGlobals());

it('brings its children in one a frame', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const { container } = render(<OneByOne><i>a</i>{['b', 'c'].map((t) => <i key={t}>{t}</i>)}</OneByOne>);
  const next = () => act(() => { frames.shift()?.(0); });
  const seen = [container.textContent];
  for (let i = 0; i < 4; i++) { next(); seen.push(container.textContent); }
  expect(seen).toEqual(['', 'a', 'ab', 'abc', 'abc']);
  expect(frames).toHaveLength(0);
});
