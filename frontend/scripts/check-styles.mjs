// Fails lint when the stylesheets drift from the token system. The rules
// are in style-rules.mjs; this file reads src/ and prints what they find.
// Run from anywhere: node scripts/check-styles.mjs

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { checkStyles, summary } from './style-rules.mjs';

const root = join(import.meta.dirname, '..');
const src = join(root, 'src');

// { file, text } for every file under src/ with one of the extensions;
// `file` is relative to frontend/ with forward slashes on every platform.
function read(...extensions) {
  return readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && extensions.some((extension) => entry.name.endsWith(extension)))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
    .map((path) => ({ file: relative(root, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }));
}

// Every script flavour: a stylesheet import in a stray .js file counts too.
const project = {
  sheets: read('.css'),
  sources: read('.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'),
};
const problems = checkStyles(project);

if (problems.length > 0) {
  for (const { file, line, message } of problems) console.error(`${file}:${line}  ${message}`);
  console.error(`\ncheck-styles: ${problems.length} problem${problems.length === 1 ? '' : 's'}.`);
  process.exit(1);
}

const { stylesheets, tokens } = summary(project);
console.log(
  `check-styles: ${stylesheets} stylesheets OK (${tokens} tokens, all used; no raw colours or lengths in the stylesheets; no unused classes; one stylesheet entry).`,
);
