// Pure helpers for check-bundle.mjs: which chunks a first visit downloads,
// which ones hold the 3D, and whether 3D code leaked into the first load.
//
// A chunk here is one entry of the report vite.config.ts writes:
//   { file, isEntry, imports: [file], dynamicImports: [file], modules: [id] }

// Modules that must only ever arrive through the lazy scene import.
export const THREE_D_MODULE = /(^|\/)node_modules\/(three|@react-three)\//;

// The files reachable from `startFiles` through static imports, start
// included. Dynamic imports are not followed: they download later.
export function staticClosure(chunks, startFiles) {
  const byFile = new Map(chunks.map((chunk) => [chunk.file, chunk]));
  const seen = new Set();
  const queue = [...startFiles];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const chunk = byFile.get(file);
    // An import of something that isn't a JS chunk (or isn't in the report).
    if (!chunk) continue;
    queue.push(...chunk.imports);
  }
  return seen;
}

// Everything the browser downloads before the page can run.
export function initialFiles(chunks) {
  return staticClosure(
    chunks,
    chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.file),
  );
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
