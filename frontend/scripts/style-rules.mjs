// The rules behind check-styles.mjs, as one pure function over file contents:
//   (a) a colour or a px/rem/em length written outside styles/tokens.css
//       (and styles/fonts.css); the width in a media query is the exception
//   (b) a var(--x) that tokens.css doesn't define, or a custom property
//       defined anywhere else
//   (c) a token that no other stylesheet uses, directly or through a token
//       built from it (a var() written in a component does not count)
//   (d) a class in a selector that no component names
//   (e) a stylesheet that styles/index.css doesn't import, or a stylesheet
//       import anywhere but App.tsx -> styles/index.css
//
// Where it can't be sure, (d) leans towards a class being in use only for
// one-word strings; anything else it can't read is reported, so a miss is
// seen rather than silent.
//
// Files are { file, text }, with `file` relative to frontend/ and written
// with forward slashes. A problem is { file, line, message }.

import { posix } from 'node:path';
import ts from 'typescript';

export const TOKENS = 'src/styles/tokens.css';
export const ENTRY = 'src/styles/index.css';
// The one module that may import a stylesheet, and only ENTRY.
export const CSS_IMPORTER = 'src/App.tsx';
const ENTRY_IMPORT = `import './${posix.relative(posix.dirname(CSS_IMPORTER), ENTRY)}'`;
// Raw values are allowed here: the tokens themselves, and @font-face.
const RAW_VALUES_ALLOWED = new Set([TOKENS, 'src/styles/fonts.css']);

// Every CSS named colour. `transparent` and `currentColor` are keywords,
// not colours to tokenise, and stay allowed. A name followed by "(" is a
// function (tan() is trigonometry).
const NAMED_COLOUR_LIST =
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood ' +
  'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray ' +
  'darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
  'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue ' +
  'firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew ' +
  'hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
  'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
  'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue ' +
  'mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred ' +
  'midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
  'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple ' +
  'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue ' +
  'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white ' +
  'whitesmoke yellow yellowgreen';
const COLOURS = [
  ['hex colour', /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi, (match) => match[0]],
  [
    'colour function',
    /(?<![\w-])(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/gi,
    (match) => `${match[1]}()`,
  ],
  [
    'named colour',
    new RegExp(`(?<![\\w-])(?:${NAMED_COLOUR_LIST.replaceAll(' ', '|')})(?![\\w(-])`, 'gi'),
    (match) => match[0],
  ],
];
const LENGTH = /(?<![\w#.])-?(\d*\.?\d+)(px|rem|em)(?![\w-])/gi;

const STRING = /"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'/g;
// A string, a url(...) or a comment, whichever starts first: a comment
// opener inside a string or a URL is not a comment.
const STRING_URL_OR_COMMENT = /"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|url\([^)\r\n]*\)|\/\*[\s\S]*?\*\//gi;
// One statement that may stand at the top of a sheet, ahead of the first
// rule: @charset, an @layer statement or an @import (whose target is one of
// the groups). Sticky: each match starts where the last one ended.
const LEADING_STATEMENT =
  /\s*(?:@charset\s+"[^"]*"\s*;|@layer\s+[\w\s.,-]+;|@import\s*(?:url\(\s*(?:"([^"]+)"|'([^']+)'|([^'")\s]+))\s*\)|"([^"]+)"|'([^']+)')[^;{}]*;)/iy;
const DEFINITION = /(?<![\w-])(--[\w-]+)\s*:\s*([^;{}]*)/g;
const VAR_USE = /var\(\s*(--[\w-]+)/gi;

// Blanks out everything `pattern` matches but keeps the line breaks, so
// offsets and line numbers still point into the original file.
function blank(text, pattern, only = () => true) {
  return text.replace(pattern, (match) => (only(match) ? match.replace(/[^\r\n]/g, ' ') : match));
}

function withoutComments(text) {
  return blank(text, STRING_URL_OR_COMMENT, (match) => match.startsWith('/*'));
}

function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function isTestFile(file) {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || /(^|\/)(__tests__|test)\//.test(file);
}

function parse({ file, text }) {
  // .ts stays TS (there, <T>x is a cast); .tsx and every JavaScript flavour
  // may hold JSX.
  const kind = /\.[cm]?ts$/.test(file) ? ts.ScriptKind.TS : file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.JSX;
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
}

function isTextNode(node) {
  return (
    ts.isStringLiteralLike(node) ||
    node.kind === ts.SyntaxKind.TemplateHead ||
    node.kind === ts.SyntaxKind.TemplateMiddle ||
    node.kind === ts.SyntaxKind.TemplateTail
  );
}

// The class names the components can produce.
//   names: every word of a string or template chunk inside a `className`
//     (the JSX attribute, or a `className:` property), the keys of objects
//     in there (`clsx({ open: isOpen })`), plus any literal elsewhere that
//     is one word on its own, since `className` expressions read those
//     through variables (`statusPill ${status.tone}`).
//   prefixes: the fixed start of a name that is built in place
//     (`card-${size}` keeps every .card-… class).
// Sentences, JSX text and comments never count.
function classNamesIn(sourceFiles) {
  const names = new Set();
  const prefixes = new Set();
  const visit = (node, inClassName) => {
    if (isTextNode(node)) {
      const words = node.text.split(/\s+/).filter(Boolean);
      if (inClassName || words.length === 1) words.forEach((word) => names.add(word));
      const runsIntoSubstitution =
        node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle;
      if (inClassName && runsIntoSubstitution && words.length > 0 && !/\s$/.test(node.text)) {
        prefixes.add(words.at(-1));
      }
      return;
    }
    const isProperty = ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node);
    if (inClassName && isProperty && ts.isIdentifier(node.name)) names.add(node.name.text);
    const entersClassName =
      (ts.isJsxAttribute(node) || ts.isPropertyAssignment(node)) && node.name.getText() === 'className';
    ts.forEachChild(node, (child) => visit(child, inClassName || entersClassName));
  };
  sourceFiles.forEach((sourceFile) => visit(sourceFile, false));
  return { has: (name) => names.has(name) || [...prefixes].some((prefix) => name.startsWith(prefix)) };
}

// Everything in a module that pulls in a stylesheet:
//   [{ specifier, line, how: 'imports' | 'globs', plain }]
// `plain` marks a top-level `import '….css'`: the one form that always
// loads the sheet. `import type`, a default import with `?inline`, an
// `import()` that may never run, `require` and `import.meta.glob` are all
// found, and none of them is plain.
function cssImportsIn(sourceFile) {
  const found = [];
  const note = (literal, how, plain = false) => {
    if (!/\.css(\?.*)?$/.test(literal.text) && !(how === 'globs' && /css/i.test(literal.text))) return;
    const { line } = sourceFile.getLineAndCharacterOfPosition(literal.getStart(sourceFile));
    found.push({ specifier: literal.text, line: line + 1, how, plain });
  };
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      // `with { type: 'css' }` makes a CSS module script, which styles nothing.
      const plain =
        ts.isImportDeclaration(node) && !node.importClause && !node.attributes && ts.isSourceFile(node.parent);
      if (ts.isStringLiteralLike(node.moduleSpecifier)) note(node.moduleSpecifier, 'imports', plain);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const [first] = node.arguments;
      const loads = callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require');
      if (loads && first && ts.isStringLiteralLike(first)) note(first, 'imports');
      if (first && callee.getText(sourceFile).replace(/\s+/g, '') === 'import.meta.glob') {
        const patterns = ts.isArrayLiteralExpression(first) ? first.elements : [first];
        patterns.filter(ts.isStringLiteralLike).forEach((pattern) => note(pattern, 'globs'));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

export function checkStyles({ sheets: rawSheets, sources }) {
  const problems = [];
  const report = (file, line, message) => problems.push({ file, line, message });
  const sorted = () => problems.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

  // An empty input means the caller looked in the wrong place: say so
  // rather than report a clean result for nothing.
  if (rawSheets.length === 0) report('src', 1, 'no stylesheets found under src/');
  if (sources.length === 0) report('src', 1, 'no source files found under src/');
  if (problems.length > 0) return sorted();

  const sheets = rawSheets.map(({ file, text }) => ({ file, css: withoutComments(text) }));

  const tokensSheet = sheets.find((sheet) => sheet.file === TOKENS);
  if (!tokensSheet) {
    report(TOKENS, 1, 'the token stylesheet is missing');
    return sorted();
  }

  // name -> { line of its first definition, the tokens its values use }
  const tokens = new Map();
  for (const match of tokensSheet.css.matchAll(DEFINITION)) {
    if (!tokens.has(match[1])) tokens.set(match[1], { line: lineAt(tokensSheet.css, match.index), uses: new Set() });
    for (const use of match[2].matchAll(VAR_USE)) tokens.get(match[1]).uses.add(use[1]);
  }

  // ----- (a) raw colours and lengths, (b) undefined or stray custom properties -----

  const usedTokens = new Set();

  for (const { css, file } of sheets) {
    for (const match of css.matchAll(VAR_USE)) {
      if (file !== TOKENS) usedTokens.add(match[1]);
      if (!tokens.has(match[1])) {
        report(file, lineAt(css, match.index), `var(${match[1]}) is not defined in ${TOKENS}`);
      }
    }

    if (file === TOKENS) continue;

    for (const match of blank(css, STRING).matchAll(DEFINITION)) {
      report(file, lineAt(css, match.index), `custom property ${match[1]} is defined outside ${TOKENS}`);
    }

    if (RAW_VALUES_ALLOWED.has(file)) continue;

    // Lengths: anywhere but a media query's condition, a quoted string and
    // a custom property's name.
    const lengthsIn = blank(blank(blank(css, /@media[^{]*/g), STRING), /--[\w-]+/g);
    for (const match of lengthsIn.matchAll(LENGTH)) {
      report(file, lineAt(css, match.index), `raw length ${match[0]}: use a token from ${TOKENS}`);
    }

    // Colours: in declaration values only, so an id selector like #add or
    // a property like white-space is not mistaken for one. Of a var() only
    // the token name is skipped: its fallback is a value like any other.
    for (const match of css.matchAll(/(?<![\w-])([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
      const value = blank(blank(blank(match[2], STRING), /url\([^)\r\n]*\)/gi), /var\(\s*--[\w-]+/gi);
      const valueStart = match.index + match[0].length - match[2].length;
      const found = COLOURS.flatMap(([what, pattern, shown]) =>
        [...value.matchAll(pattern)].map((colour) => ({ index: colour.index, text: `${what} ${shown(colour)}` })),
      ).sort((a, b) => a.index - b.index);
      for (const { index, text } of found) {
        report(file, lineAt(css, valueStart + index), `${text}: use a token from ${TOKENS}`);
      }
    }
  }

  // ----- (c) tokens nothing uses -----

  // A token counts when another stylesheet uses it, or when a token that
  // counts is built from it. A use that only tokens.css makes is not enough.
  const queue = [...usedTokens];
  for (const token of queue) {
    for (const use of tokens.get(token)?.uses ?? []) {
      if (!usedTokens.has(use)) {
        usedTokens.add(use);
        queue.push(use);
      }
    }
  }
  for (const [token, { line }] of tokens) {
    if (!usedTokens.has(token)) report(TOKENS, line, `token ${token} is never used`);
  }

  // ----- (d) classes no component names -----

  // Tests don't count: a class only a test names is still dead in the app.
  const sourceFiles = sources.map((source) => ({ file: source.file, tree: parse(source) }));
  const classNames = classNamesIn(sourceFiles.filter(({ file }) => !isTestFile(file)).map(({ tree }) => tree));

  for (const { css, file } of sheets) {
    // Selectors only: drop strings, at-rule preludes and declaration
    // blocks' contents, then read .class names from what is left.
    let selectors = blank(css, STRING);
    selectors = blank(selectors, /@[\w-]+[^{;]*/g);
    selectors = blank(selectors, /\{[^{}]*\}/g);
    const seen = new Set();
    for (const match of selectors.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)) {
      if (seen.has(match[1])) continue;
      seen.add(match[1]);
      if (!classNames.has(match[1])) {
        report(file, lineAt(css, match.index), `class .${match[1]} is not used by any component`);
      }
    }
  }

  // ----- (e) how the stylesheets load -----

  const reached = new Set();
  const follow = (file) => {
    if (reached.has(file)) return;
    reached.add(file);
    const sheet = sheets.find((candidate) => candidate.file === file);
    if (!sheet) {
      report(file, 1, 'imported, but the file does not exist under src/');
      return;
    }
    // Only what a browser follows: `@import '…'` or `@import url(…)` at
    // the top of the sheet, with nothing before it but @charset, @layer
    // statements and other imports. Any other @import is ignored there, so
    // it is reported here.
    // A copy per sheet: follow() below re-enters this for the imported
    // sheet, and a shared sticky regex would lose its place.
    const leading = new RegExp(LEADING_STATEMENT);
    let top = 0;
    for (let match; (match = leading.exec(sheet.css)); top = leading.lastIndex) {
      const target = match.slice(1).find((group) => group !== undefined);
      if (target === undefined) continue;
      if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(target)) {
        const line = lineAt(sheet.css, match.index + match[0].search(/@import/i));
        report(file, line, `@import of ${target}: stylesheets load from src/ only`);
      } else {
        follow(posix.join(posix.dirname(file), target));
      }
    }
    const rest = blank(sheet.css, STRING_URL_OR_COMMENT);
    for (const match of rest.matchAll(/@import(?![\w-])/gi)) {
      if (match.index >= top) {
        const line = lineAt(rest, match.index);
        report(file, line, "@import ignored by browsers: it must come before any rule, as @import '…' or @import url(…)");
      }
    }
  };
  follow(ENTRY);

  for (const { file } of sheets) {
    if (!reached.has(file)) report(file, 1, `not imported from ${ENTRY}, so it never loads`);
  }

  let entryImported = false;
  for (const { file, tree } of sourceFiles) {
    for (const { specifier, line, how, plain } of cssImportsIn(tree)) {
      if (plain && file === CSS_IMPORTER && posix.join(posix.dirname(file), specifier) === ENTRY) {
        entryImported = true;
      } else {
        report(file, line, `${how} ${specifier}: only ${CSS_IMPORTER} may import a stylesheet, and only with: ${ENTRY_IMPORT}`);
      }
    }
  }
  if (!entryImported) report(CSS_IMPORTER, 1, `does not import ${ENTRY}, so no stylesheet loads`);

  return sorted();
}

// What a clean run covered, for the one-line summary.
export function summary({ sheets }) {
  const tokensSheet = sheets.find((sheet) => sheet.file === TOKENS);
  const names = new Set([...withoutComments(tokensSheet?.text ?? '').matchAll(DEFINITION)].map((match) => match[1]));
  return { stylesheets: sheets.length, tokens: names.size };
}
