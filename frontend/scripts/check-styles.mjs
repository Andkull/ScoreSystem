// Fails lint when the stylesheets drift from the token system:
//   (a) a colour or a px/rem/em length written outside styles/tokens.css
//       (and styles/fonts.css); the width in a media query is the exception
//   (b) a var(--x) that tokens.css doesn't define, or a custom property
//       defined anywhere else
//   (c) a token that nothing uses
//   (d) a class in a selector that no component names
//   (e) a stylesheet that styles/index.css doesn't import
// Node built-ins only. Run from anywhere: node scripts/check-styles.mjs

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const root = join(import.meta.dirname, '..');
const src = join(root, 'src');
const TOKENS = 'src/styles/tokens.css';
const ENTRY = 'src/styles/index.css';
// Raw values are allowed here: the tokens themselves, and @font-face.
const RAW_VALUES_ALLOWED = new Set([TOKENS, 'src/styles/fonts.css']);

// Named colours worth catching; the rest of the CSS list is unlikely here.
const NAMED_COLOURS =
    /(?<![\w-])(white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver|gold|teal|navy|maroon|olive|lime|aqua|cyan|magenta|fuchsia|brown|beige|ivory|coral|crimson|indigo|violet|tomato|salmon|khaki|orchid|plum|tan|turquoise|whitesmoke|gainsboro|dimgray|dimgrey|lightgray|lightgrey|darkgray|darkgrey|slategray|slategrey|rebeccapurple)(?![\w-])/i;
const COLOUR_FUNCTION = /(?<![\w-])(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;
const HEX_COLOUR = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})(?![\w-])/i;
const LENGTH = /(?<![\w#.])-?(\d*\.?\d+)(px|rem|em)(?![\w-])/g;

// Forward slashes, relative to frontend/, on every platform.
function name(path) {
    return relative(root, path).replaceAll('\\', '/');
}

function filesUnder(dir, extension) {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
        .map((entry) => join(entry.parentPath, entry.name))
        .sort();
}

// Blanks out everything `pattern` matches but keeps the line breaks, so
// offsets and line numbers still point into the original file.
function blank(text, pattern) {
    return text.replace(pattern, (match) => match.replace(/[^\r\n]/g, ' '));
}

function lineAt(text, index) {
    let line = 1;
    for (let i = 0; i < index; i += 1) {
        if (text[i] === '\n') line += 1;
    }
    return line;
}

const problems = [];
function report(file, line, message) {
    problems.push({ file, line, message });
}

// ----- Read the stylesheets -----

const sheets = filesUnder(src, '.css').map((path) => {
    const raw = readFileSync(path, 'utf8');
    const css = blank(raw, /\/\*[\s\S]*?\*\//g);
    return { path, file: name(path), raw, css };
});

const tokensSheet = sheets.find((sheet) => sheet.file === TOKENS);
if (!tokensSheet) {
    console.error(`check-styles: ${TOKENS} is missing.`);
    process.exit(1);
}

// name -> line of its definition in tokens.css
const tokens = new Map();
for (const match of tokensSheet.css.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)) {
    if (!tokens.has(match[1])) tokens.set(match[1], lineAt(tokensSheet.css, match.index));
}

// ----- (a) raw colours and lengths, (b) undefined or stray custom properties -----

const usedTokens = new Set();

for (const sheet of sheets) {
    const { css, file } = sheet;

    for (const match of css.matchAll(/var\(\s*(--[\w-]+)/g)) {
        usedTokens.add(match[1]);
        if (!tokens.has(match[1])) {
            report(file, lineAt(css, match.index), `var(${match[1]}) is not defined in ${TOKENS}`);
        }
    }

    if (file === TOKENS) continue;

    for (const match of css.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)) {
        report(file, lineAt(css, match.index), `custom property ${match[1]} is defined outside ${TOKENS}`);
    }

    if (RAW_VALUES_ALLOWED.has(file)) continue;

    // Lengths: anywhere but a media query's condition, a quoted string and
    // a custom property's name.
    const lengthsIn = blank(blank(css, /@media[^{]*/g), /'[^'\r\n]*'|"[^"\r\n]*"|--[\w-]+/g);
    for (const match of lengthsIn.matchAll(LENGTH)) {
        report(file, lineAt(css, match.index), `raw length ${match[0]}: use a token from ${TOKENS}`);
    }

    // Colours: in declaration values only, so an id selector like #add or
    // a property like white-space is not mistaken for one.
    for (const match of css.matchAll(/(?<![\w-])([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
        const value = blank(match[2], /'[^'\r\n]*'|"[^"\r\n]*"|var\([^)]*\)/g);
        const valueStart = match.index + match[0].length - match[2].length;
        for (const [pattern, what] of [
            [HEX_COLOUR, 'hex colour'],
            [COLOUR_FUNCTION, 'colour function'],
            [NAMED_COLOURS, 'named colour'],
        ]) {
            const found = pattern.exec(value);
            if (found) {
                const shown = what === 'colour function' ? `${found[1]}()` : found[0];
                report(file, lineAt(css, valueStart + found.index), `${what} ${shown}: use a token from ${TOKENS}`);
            }
        }
    }
}

// ----- (c) tokens nothing uses -----

for (const [token, line] of tokens) {
    if (!usedTokens.has(token)) report(TOKENS, line, `token ${token} is never used`);
}

// ----- (d) classes no component names -----

// Every string and template literal in the components (tests don't count:
// a class only a test names is still dead in the app).
const literals = filesUnder(src, '.tsx')
    .filter((path) => !/\.test\.tsx$/.test(path))
    .flatMap((path) => {
        const code = readFileSync(path, 'utf8');
        return [...code.matchAll(/'(?:\\.|[^'\\\r\n])*'|"(?:\\.|[^"\\\r\n])*"|`(?:\\.|[^`\\])*`/g)].map(
            (match) => match[0],
        );
    })
    .join('\n');

function namedInComponents(className) {
    return new RegExp(`(?<![\\w-])${className}(?![\\w-])`).test(literals);
}

for (const { css, file } of sheets) {
    // Selectors only: drop declaration blocks' contents, at-rule preludes
    // and strings, then read .class names from what is left.
    let selectors = blank(css, /'[^'\r\n]*'|"[^"\r\n]*"/g);
    selectors = blank(selectors, /@[\w-]+[^{;]*/g);
    selectors = blank(selectors, /\{[^{}]*\}/g);
    const seen = new Set();
    for (const match of selectors.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)) {
        if (seen.has(match[1])) continue;
        seen.add(match[1]);
        if (!namedInComponents(match[1])) {
            report(file, lineAt(css, match.index), `class .${match[1]} is not used by any component (.tsx)`);
        }
    }
}

// ----- (e) stylesheets index.css doesn't reach -----

const reached = new Set();
function follow(path) {
    const file = name(path);
    if (reached.has(file)) return;
    reached.add(file);
    const sheet = sheets.find((candidate) => candidate.file === file);
    if (!sheet) {
        report(file, 1, 'imported, but the file does not exist under src/');
        return;
    }
    for (const match of sheet.css.matchAll(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g)) {
        follow(resolve(dirname(path), match[1]));
    }
}
follow(join(root, ENTRY));

for (const { file } of sheets) {
    if (!reached.has(file)) report(file, 1, `not imported from ${ENTRY}, so it never loads`);
}

// ----- Result -----

if (problems.length > 0) {
    problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
    for (const { file, line, message } of problems) console.error(`${file}:${line}  ${message}`);
    console.error(`\ncheck-styles: ${problems.length} problem${problems.length === 1 ? '' : 's'}.`);
    process.exit(1);
}

console.log(
    `check-styles: ${sheets.length} stylesheets OK (${tokens.size} tokens, all used; no raw colours or lengths; no unused classes).`,
);
