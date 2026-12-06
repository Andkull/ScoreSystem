import { describe, expect, it } from 'vitest';
import {
  assertReportShape,
  htmlScriptFiles,
  initialFiles,
  leakedModules,
  reportMismatches,
  sceneFiles,
  staticClosure,
  unlistedInitialChunks,
} from './bundle-graph.mjs';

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

describe('assertReportShape', () => {
  it('accepts a healthy report', () => {
    expect(() => assertReportShape(healthy)).not.toThrow();
  });

  it.each([
    ['no list at all', undefined],
    ['an empty list', []],
    ['an entry without modules', [{ file: 'a.js', isEntry: true, imports: [], dynamicImports: [] }]],
    ['an entry without a file name', [{ isEntry: true, imports: [], dynamicImports: [], modules: [] }]],
  ])('rejects %s', (_name, chunks) => {
    expect(() => assertReportShape(chunks)).toThrow(/chunk report/);
  });
});

describe('htmlScriptFiles', () => {
  it('finds module scripts and modulepreload links, not stylesheets', () => {
    const html = `
      <link rel="stylesheet" crossorigin href="/assets/index.css">
      <script type="module" crossorigin src="/assets/index.js"></script>
      <link rel="modulepreload" crossorigin href='/assets/scene.js'>
      <link rel="icon" href="/favicon.svg" />`;
    expect([...htmlScriptFiles(html)].sort()).toEqual(['assets/index.js', 'assets/scene.js']);
  });

  it('reads relative paths too', () => {
    expect([...htmlScriptFiles('<script src="./assets/a.js"></script>')]).toEqual(['assets/a.js']);
  });
});

describe('staticClosure', () => {
  it('follows static imports, survives cycles and keeps non-JS files', () => {
    const chunks = [
      chunk('a.js', { imports: ['b.js', 'style.css'] }),
      chunk('b.js', { imports: ['a.js'] }),
    ];
    expect([...staticClosure(chunks, ['a.js'])].sort()).toEqual(['a.js', 'b.js', 'style.css']);
  });

  it('refuses a JavaScript import the report does not know', () => {
    const chunks = [chunk('a.js', { imports: ['gone.js'] })];
    expect(() => staticClosure(chunks, ['a.js'])).toThrow('gone.js is loaded but is not in the chunk report');
  });
});

describe('initialFiles', () => {
  it('is the entry plus its static imports, not its dynamic ones', () => {
    expect([...initialFiles(healthy)].sort()).toEqual(['assets/index.js', 'assets/vendor.js']);
  });

  it('includes what index.html preloads, and that file’s imports', () => {
    expect([...initialFiles(healthy, ['assets/scene.js'])].sort()).toEqual([
      'assets/index.js',
      'assets/scene.js',
      'assets/three.js',
      'assets/vendor.js',
    ]);
  });
});

describe('sceneFiles', () => {
  it('is every chunk holding 3D code plus its own imports, minus the first load', () => {
    const initial = initialFiles(healthy);
    expect([...sceneFiles(healthy, initial)].sort()).toEqual(['assets/scene.js', 'assets/three.js']);
  });

  it('is empty when the build has no 3D code at all', () => {
    const chunks = [
      chunk('assets/index.js', { isEntry: true, modules: ['src/main.tsx'] }),
      chunk('assets/ccip.js', { modules: ['node_modules/viem/utils/ccip.js'] }),
    ];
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

  it('catches a 3D chunk that index.html preloads', () => {
    const initial = initialFiles(healthy, ['assets/scene.js']);
    expect(leakedModules(healthy, initial).map((leak) => leak.file).sort()).toEqual([
      'assets/scene.js',
      'assets/three.js',
    ]);
  });

  it('recognises drei and pnpm-style nested paths', () => {
    const chunks = [
      chunk('assets/index.js', {
        isEntry: true,
        modules: [
          'node_modules/@react-three/drei/core/Text.js',
          'node_modules/.pnpm/three@0.187.0/node_modules/three/build/three.core.js',
        ],
      }),
    ];
    expect(leakedModules(chunks, initialFiles(chunks))).toHaveLength(2);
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

describe('unlistedInitialChunks', () => {
  it('names first-load chunks whose modules are unknown', () => {
    const chunks = [
      chunk('assets/index.js', { isEntry: true, imports: ['assets/vendor.js'], modules: ['src/main.tsx'] }),
      chunk('assets/vendor.js'),
      chunk('assets/lazy.js'),
    ];
    expect(unlistedInitialChunks(chunks, initialFiles(chunks))).toEqual(['assets/vendor.js']);
  });
});

describe('reportMismatches', () => {
  const files = healthy.map((entry) => entry.file);

  it('is empty when the report and dist/ agree', () => {
    expect(reportMismatches(healthy, files)).toEqual([]);
  });

  it('names a reported chunk that is not on disk (a stale report)', () => {
    expect(reportMismatches(healthy, files.slice(1))).toEqual([
      'assets/index.js is in the chunk report but not in dist/.',
    ]);
  });

  it('names a file on disk the report does not know', () => {
    expect(reportMismatches(healthy, [...files, 'assets/extra.js'])).toEqual([
      'assets/extra.js is in dist/ but not in the chunk report.',
    ]);
  });
});
