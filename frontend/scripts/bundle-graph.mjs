// Pure helpers for check-bundle.mjs: which chunks a first visit downloads,
// which ones hold the 3D, and whether 3D code leaked into the first load.
//
// A chunk here is one entry of the report vite.config.ts writes:
//   { file, isEntry, imports: [file], dynamicImports: [file], modules: [id] }

// Modules that must only ever arrive through the lazy scene import
// (@react-three/ covers fiber and drei).
export const THREE_D_MODULE = /(^|\/)node_modules\/(three|@react-three)\//;

// Throws unless `chunks` has the shape the helpers below rely on.
export function assertReportShape(chunks) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error('The chunk report lists no chunks.');
  }
  for (const chunk of chunks) {
    const ok =
      typeof chunk?.file === 'string' &&
      typeof chunk.isEntry === 'boolean' &&
      Array.isArray(chunk.imports) &&
      Array.isArray(chunk.dynamicImports) &&
      Array.isArray(chunk.modules);
    if (!ok) {
      throw new Error(`The chunk report has a malformed entry: ${JSON.stringify(chunk)?.slice(0, 200)}`);
    }
  }
}

// The JavaScript files a built index.html asks for up front: module scripts
// and modulepreload links. Paths come back without the leading slash, as
// the report names them.
export function htmlScriptFiles(html) {
  const files = new Set();
  for (const match of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+\.js)["']/g)) {
    files.add(match[1].replace(/^\.?\//, ''));
  }
  return files;
}

// The files reachable from `startFiles` through static imports, start
// included. Dynamic imports are not followed: they download later.
// A JavaScript file the report doesn't know is an error, since its imports
// can't be followed; other files (CSS) are kept as they are.
export function staticClosure(chunks, startFiles) {
  const byFile = new Map(chunks.map((chunk) => [chunk.file, chunk]));
  const seen = new Set();
  const queue = [...startFiles];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const chunk = byFile.get(file);
    if (!chunk) {
      if (file.endsWith('.js')) {
        throw new Error(`${file} is loaded but is not in the chunk report.`);
      }
      continue;
    }
    queue.push(...chunk.imports);
  }
  return seen;
}

// Everything the browser downloads before the page can run: the entry
// chunks, whatever index.html names (`htmlFiles`), and their static imports.
export function initialFiles(chunks, htmlFiles = []) {
  return staticClosure(chunks, [
    ...chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.file),
    ...htmlFiles,
  ]);
}

// The chunks that hold 3D code and whatever they statically pull in, minus
// what the first load already has.
export function sceneFiles(chunks, initial) {
  const holders = chunks
    .filter((chunk) => chunk.modules.some((id) => THREE_D_MODULE.test(id)))
    .map((chunk) => chunk.file);
  const files = staticClosure(chunks, holders);
  for (const file of initial) files.delete(file);
  return files;
}

// 3D modules found in the first load: [{ file, module }]. Empty is a pass.
export function leakedModules(chunks, initial) {
  const leaks = [];
  for (const chunk of chunks) {
    if (!initial.has(chunk.file)) continue;
    for (const id of chunk.modules) {
      if (THREE_D_MODULE.test(id)) leaks.push({ file: chunk.file, module: id });
    }
  }
  return leaks;
}

// First-load chunks with no module list. The leak check can't see into
// them, so they fail the build rather than pass unexamined.
export function unlistedInitialChunks(chunks, initial) {
  return chunks
    .filter((chunk) => initial.has(chunk.file) && chunk.modules.length === 0)
    .map((chunk) => chunk.file);
}

// How the report and the files on disk disagree, as messages. Chunk names
// carry a content hash, so a report left over from another build shows up
// here. `distJsFiles` are the .js files under dist/, named as the report
// names them.
export function reportMismatches(chunks, distJsFiles) {
  const reported = new Set(chunks.map((chunk) => chunk.file));
  const onDisk = new Set(distJsFiles);
  const problems = [];
  for (const file of reported) {
    if (!onDisk.has(file)) problems.push(`${file} is in the chunk report but not in dist/.`);
  }
  for (const file of onDisk) {
    if (!reported.has(file)) problems.push(`${file} is in dist/ but not in the chunk report.`);
  }
  return problems;
}
