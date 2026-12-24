import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { PrefabIcon } from '../PrefabIcon';
import { getPrefab, listPrefabsBySection } from '@/lib/brain/prefabHouseCatalog';

describe('PrefabIcon', () => {
  it('draws every item in the Tools tab, each differently', () => {
    const items = [...listPrefabsBySection('tools'), ...listPrefabsBySection('consumables')];
    const drawings = items.map((p) => {
      const { container } = render(<PrefabIcon prefab={p} className="h-9 w-9" />);
      expect(container.querySelector('svg'), p.id).not.toBeNull();
      return container.querySelector('svg')!.innerHTML;
    });
    expect(items.length).toBeGreaterThan(8);
    expect(new Set(drawings).size).toBe(items.length);
  });

  it('keeps the material swatch for building pieces', () => {
    const wall = listPrefabsBySection('walls')[0];
    const { container } = render(<PrefabIcon prefab={getPrefab(wall.id)!} className="h-9 w-9" />);
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('span')).not.toBeNull();
  });
});
