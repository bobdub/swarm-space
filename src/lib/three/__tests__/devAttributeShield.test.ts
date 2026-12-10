import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { applyProps } from '@react-three/fiber';
import { installDevAttributeShield } from '../devAttributeShield';

describe('dev attribute shield', () => {
  it('lets R3F apply props a dev tool tagged with data-* source attributes', () => {
    const mesh = new THREE.Mesh();
    const material = new THREE.MeshStandardMaterial();
    const geometry = new THREE.BoxGeometry();
    // Without the shield this throws "can't access property 'tsd' of undefined".
    expect(() => applyProps(mesh as never, { 'data-tsd-source': 'src/x.tsx:1:1', 'data-lov-id': 'a', 'position-x': 2 })).not.toThrow();
    expect(() => applyProps(material as never, { 'data-tsd-source': 'src/x.tsx:2:1', color: 'red' })).not.toThrow();
    expect(() => applyProps(geometry as never, { 'data-tsd-source': 'src/x.tsx:3:1' })).not.toThrow();
    expect(mesh.position.x).toBe(2);
    expect(material.color.getHexString()).toBe('ff0000');
  });

  it('never shadows a real data property', () => {
    installDevAttributeShield();
    const mesh = new THREE.Mesh() as THREE.Mesh & { data?: unknown };
    mesh.data = { kept: true };
    expect(mesh.data).toEqual({ kept: true });
    expect(Object.keys(mesh)).toContain('data');
    const interleaved = new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Float32Array(6), 3), 3, 0);
    expect(interleaved.data).toBeInstanceOf(THREE.InterleavedBuffer);
    // Hidden on objects that do not set it, so serialisers never see it.
    expect(Object.keys(new THREE.Group())).not.toContain('data');
    expect(JSON.stringify(new THREE.Color(1, 0, 0))).not.toContain('data');
  });
});
