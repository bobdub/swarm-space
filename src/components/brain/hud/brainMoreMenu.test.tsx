import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Sparkles, Video } from 'lucide-react';
import { afterEach, expect, it, vi } from 'vitest';
import { BrainMoreMenu } from './BrainMoreMenu';

afterEach(cleanup);

it('names every action, does the one picked and leaves the rest of the screen usable', async () => {
  const camera = vi.fn();
  const stars = vi.fn();
  render(<BrainMoreMenu actions={[
    { id: 'camera', label: 'Turn camera on', icon: Video, onSelect: camera },
    { id: 'stars', label: 'Star log', icon: Sparkles, onSelect: stars },
  ]} />);
  fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' });
  expect(await screen.findByRole('menuitem', { name: 'Turn camera on' })).toBeInTheDocument();
  expect(document.body.style.pointerEvents).not.toBe('none');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Star log' }));
  expect(stars).toHaveBeenCalledTimes(1);
  expect(camera).not.toHaveBeenCalled();
});
