import { describe, expect, it } from 'vitest';
import { initialFiles, leakedModules, sceneFiles, staticClosure } from './bundle-graph.mjs';

const chunk = (file, { isEntry = false, imports = [], dynamicImports = [], modules = [] } = {}) => ({
  file,
  isEntry,
  imports,
  dynamicImports,
  modules,
});

// The shape a healthy build has: an entry with a shared vendor chunk, and
// the scene behind a dynamic import with its own three chunk.
const healthy = [
  chunk('assets/index.js', {
    isEntry: true,
    imports: ['assets/vendor.js'],
    dynamicImports: ['assets/scene.js', 'assets/ccip.js'],
    modules: ['src/main.tsx', 'src/scene/SceneMount.tsx'],
  }),
  chunk('assets/vendor.js', { modules: ['node_modules/react/index.js'] }),
  chunk('assets/ccip.js', { modules: ['node_modules/viem/utils/ccip.js'] }),
  chunk('assets/scene.js', {
    imports: ['assets/three.js', 'assets/vendor.js'],
    modules: ['src/scene/PlaceholderScene.tsx', 'node_modules/@react-three/fiber/dist/index.js'],
  }),
  chunk('assets/three.js', { modules: ['node_modules/three/build/three.module.js'] }),
];

describe('staticClosure', () => {
  it('follows static imports and survives cycles and unknown files', () => {
    const chunks = [
      chunk('a.js', { imports: ['b.js', 'style.css'] }),
      chunk('b.js', { imports: ['a.js'] }),
    ];
    expect([...staticClosure(chunks, ['a.js'])].sort()).toEqual(['a.js', 'b.js', 'style.css']);
  });
});

describe('initialFiles', () => {
  it('is the entry plus its static imports, not its dynamic ones', () => {
    expect([...initialFiles(healthy)].sort()).toEqual(['assets/index.js', 'assets/vendor.js']);
  });
});

describe('sceneFiles', () => {
  it('is every chunk holding 3D code plus its own imports, minus the first load', () => {
    const initial = initialFiles(healthy);
    expect([...sceneFiles(healthy, initial)].sort()).toEqual(['assets/scene.js', 'assets/three.js']);
  });

  it('is empty when the build has no 3D code at all', () => {
    const chunks = healthy.slice(0, 3);
    expect(sceneFiles(chunks, initialFiles(chunks)).size).toBe(0);
  });
});

describe('leakedModules', () => {
  it('passes a healthy build', () => {
    expect(leakedModules(healthy, initialFiles(healthy))).toEqual([]);
  });

  it('catches three bundled into the entry chunk', () => {
    const chunks = [
      chunk('assets/index.js', {
        isEntry: true,
        modules: ['src/main.tsx', 'node_modules/three/build/three.module.js'],
      }),
    ];
    expect(leakedModules(chunks, initialFiles(chunks))).toEqual([
      { file: 'assets/index.js', module: 'node_modules/three/build/three.module.js' },
    ]);
  });

  it('catches a 3D chunk the entry imports statically', () => {
    const chunks = [
      chunk('assets/index.js', { isEntry: true, imports: ['assets/three.js'] }),
      chunk('assets/three.js', { modules: ['node_modules/@react-three/fiber/dist/index.js'] }),
    ];
    expect(leakedModules(chunks, initialFiles(chunks))).toHaveLength(1);
  });

  it('does not mistake a package whose name only starts with three', () => {
    const chunks = [
      chunk('assets/index.js', {
        isEntry: true,
        modules: ['node_modules/three-shaking-helper/index.js', 'src/threeDoors.ts'],
      }),
    ];
    expect(leakedModules(chunks, initialFiles(chunks))).toEqual([]);
  });
});
