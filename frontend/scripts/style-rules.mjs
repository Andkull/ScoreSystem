// The rules behind check-styles.mjs, as one pure function over file contents:
//   (a) a colour or a px/rem/em length written outside styles/tokens.css
//       (and styles/fonts.css); the width in a media query is the exception
//   (b) a var(--x) that tokens.css doesn't define, or a custom property
//       defined anywhere else
//   (c) a token that no other stylesheet uses, directly or through a token
//       built from it
//   (d) a class in a selector that no component names
//   (e) a stylesheet that styles/index.css doesn't import, or a stylesheet
//       import anywhere but App.tsx -> styles/index.css
//
// Files are { file, text }, with `file` relative to frontend/ and written
// with forward slashes. A problem is { file, line, message }.

import { posix } from 'node:path';
import ts from 'typescript';

export const TOKENS = 'src/styles/tokens.css';
export const ENTRY = 'src/styles/index.css';
// The one module that may import a stylesheet, and only ENTRY.
export const CSS_IMPORTER = 'src/App.tsx';
// Raw values are allowed here: the tokens themselves, and @font-face.
const RAW_VALUES_ALLOWED = new Set([TOKENS, 'src/styles/fonts.css']);

// Every CSS named colour. `transparent` and `currentColor` are keywords,
// not colours to tokenise, and stay allowed.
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
    new RegExp(`(?<![\\w-])(?:${NAMED_COLOUR_LIST.replaceAll(' ', '|')})(?![\\w-])`, 'gi'),
    (match) => match[0],
  ],
];
const LENGTH = /(?<![\w#.])-?(\d*\.?\d+)(px|rem|em)(?![\w-])/gi;

const STRING = /"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'/g;
// A string, a url(...) or a comment, whichever starts first: a comment
// opener inside a string or a URL is not a comment.
const STRING_URL_OR_COMMENT = /"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|url\([^)\r\n]*\)|\/\*[\s\S]*?\*\//gi;
const DEFINITION = /(?<![\w-])(--[\w-]+)\s*:\s*([^;{}]*)/g;
const VAR_USE = /var\(\s*(--[\w-]+)/g;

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
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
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

// The class names the components can produce: every word of a string or
// template chunk inside a `className` attribute, plus any literal elsewhere
// that is one word on its own, since `className` expressions read those
// through variables (`statusPill ${status.tone}`). Sentences, JSX text and
// comments never count.
function classNamesIn(sourceFiles) {
  const names = new Set();
  const visit = (node, inClassName) => {
    if (isTextNode(node)) {
      const words = node.text.split(/\s+/).filter(Boolean);
      if (inClassName || words.length === 1) words.forEach((word) => names.add(word));
      return;
    }
    const entersClassName = ts.isJsxAttribute(node) && node.name.getText() === 'className';
    ts.forEachChild(node, (child) => visit(child, inClassName || entersClassName));
  };
  sourceFiles.forEach((sourceFile) => visit(sourceFile, false));
  return names;
}

// Every `import '….css'`, `import x from '….css?inline'`, `import('….css')`
// and `require('….css')`: [{ specifier, line }].
function cssImportsIn(sourceFile) {
  const found = [];
  const note = (literal) => {
    if (!/\.css(\?.*)?$/.test(literal.text)) return;
    const { line } = sourceFile.getLineAndCharacterOfPosition(literal.getStart(sourceFile));
    found.push({ specifier: literal.text, line: line + 1 });
  };
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      if (ts.isStringLiteralLike(node.moduleSpecifier)) note(node.moduleSpecifier);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const loads = callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require');
      const [first] = node.arguments;
      if (loads && first && ts.isStringLiteralLike(first)) note(first);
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
  if (sources.length === 0) report('src', 1, 'no .ts or .tsx files found under src/');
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

    for (const match of css.matchAll(DEFINITION)) {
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
      const value = blank(blank(blank(match[2], STRING), /url\([^)\r\n]*\)/gi), /var\(\s*--[\w-]+/g);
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
    for (const match of sheet.css.matchAll(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g)) {
      follow(posix.join(posix.dirname(file), match[1]));
    }
  };
  follow(ENTRY);

  for (const { file } of sheets) {
    if (!reached.has(file)) report(file, 1, `not imported from ${ENTRY}, so it never loads`);
  }

  let entryImported = false;
  for (const { file, tree } of sourceFiles) {
    for (const { specifier, line } of cssImportsIn(tree)) {
      if (file === CSS_IMPORTER && posix.join(posix.dirname(file), specifier) === ENTRY) {
        entryImported = true;
      } else {
        report(file, line, `imports ${specifier}: only ${CSS_IMPORTER} may import a stylesheet, and only ${ENTRY}`);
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
