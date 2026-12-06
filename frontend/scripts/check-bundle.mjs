// Fails the build when the bundle breaks the performance budget in
// perf-budget.json:
//   - the JavaScript a first visit downloads is over its size limit
//   - 3D code (three, react-three-fiber) is part of that first download
//   - the lazy 3D chunks are over their own limit
// Runs after `vite build`, which writes the chunk report it reads
// (vite.config.ts). Sizes are gzip, in kB of 1000 bytes, as Vite prints them.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { initialFiles, leakedModules, sceneFiles } from './bundle-graph.mjs';

const root = join(import.meta.dirname, '..');
const reportPath = join(root, 'node_modules', '.tmp', 'bundle-report.json');
const budgetPath = join(root, 'perf-budget.json');

function readJson(path, what) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Can't read ${what} at ${path}: ${error.message}`, { cause: error });
  }
}

function gzipKb(file) {
  return gzipSync(readFileSync(join(root, 'dist', file))).length / 1000;
}

function total(files) {
  return [...files].filter((file) => file.endsWith('.js')).reduce((sum, file) => sum + gzipKb(file), 0);
}

function requireLimit(budget, key) {
  const value = budget[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`perf-budget.json: "${key}" must be a positive number, got ${JSON.stringify(value)}.`);
  }
  return value;
}

function main() {
  const budget = readJson(budgetPath, 'the performance budget');
  const { chunks } = readJson(reportPath, 'the chunk report (run `vite build` first)');
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error('The chunk report lists no chunks.');
  }
  const initialLimit = requireLimit(budget, 'initialJsGzipKb');
  const sceneLimit = requireLimit(budget, 'sceneJsGzipKb');

  const initial = initialFiles(chunks);
  const scene = sceneFiles(chunks, initial);
  const leaks = leakedModules(chunks, initial);
  const initialKb = total(initial);
  const sceneKb = total(scene);

  const problems = [];
  if (leaks.length > 0) {
    const examples = leaks.slice(0, 3).map((leak) => `${leak.module} in ${leak.file}`);
    problems.push(
      `3D code is in the first download (${leaks.length} modules, e.g. ${examples.join('; ')}). ` +
        'Import three and @react-three only from behind src/scene/loadScene.ts.',
    );
  } else if (scene.size === 0) {
    // With no 3D chunk at all the checks above prove nothing.
    problems.push('No lazy 3D chunk found: the scene is not being built, or the report has no module lists.');
  }
  if (initialKb > initialLimit) {
    problems.push(`First-load JavaScript is ${initialKb.toFixed(1)} kB gzip, over the ${initialLimit} kB budget.`);
  }
  if (sceneKb > sceneLimit) {
    problems.push(`The lazy 3D chunks are ${sceneKb.toFixed(1)} kB gzip, over the ${sceneLimit} kB budget.`);
  }

  console.log('Bundle budget (gzip)');
  console.log(`  first-load JS  ${initialKb.toFixed(1).padStart(7)} kB of ${initialLimit} kB   ${[...initial].join(', ')}`);
  console.log(`  lazy 3D        ${sceneKb.toFixed(1).padStart(7)} kB of ${sceneLimit} kB   ${[...scene].join(', ') || 'none'}`);

  if (problems.length > 0) {
    for (const problem of problems) console.error(`✗ ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log('✓ within budget, and no 3D code in the first download');
}

try {
  main();
} catch (error) {
  console.error(`✗ Bundle check could not run: ${error.message}`);
  process.exitCode = 1;
}
