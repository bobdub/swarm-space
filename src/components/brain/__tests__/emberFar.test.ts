import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { at } from '@/components/brain/sea/JettyMesh';
import { emberAnimalPose, emberAnimalsAt } from '@/lib/brain/emberIsle/emberAnimals';
import { EMBER_FOLK } from '@/lib/brain/emberIsle/emberFolk';
import { folkSpot } from '@/lib/brain/emberIsle/emberLife';
import { EMBER_ISLE_CENTRE } from '@/lib/brain/emberIsle/emberIsleSite';
import { farFromEmber } from '../emberFar';

describe('far from Ember\'s Brew', () => {
  const isle = new THREE.Group();
  isle.position.copy(at(EMBER_ISLE_CENTRE, 0));
  isle.updateMatrixWorld();
  const seenFrom = (p: THREE.Vector3) => { const c = new THREE.PerspectiveCamera(); c.position.copy(p); c.updateMatrixWorld(); return farFromEmber(c, isle); };

  it('is never true within sight of anybody who lives there', () => {
    const everyone = [...EMBER_FOLK.map((f) => folkSpot(f, 0)), ...emberAnimalsAt().map((a) => emberAnimalPose(a, 0))].map((s) => at(s.normal, s.elevation));
    for (const p of everyone) expect(p.distanceTo(isle.position) + 220).toBeLessThan(1300);
    expect(seenFrom(everyone[0])).toBe(false);
  });

  it('is true from the other side of the planet', () => {
    expect(seenFrom(isle.position.clone().negate())).toBe(true);
  });
});
