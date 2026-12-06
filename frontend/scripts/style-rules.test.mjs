import { describe, expect, it } from 'vitest';
import { checkStyles } from './style-rules.mjs';

const TOKENS = 'src/styles/tokens.css';
const ENTRY = 'src/styles/index.css';
const APP = 'src/App.tsx';
const CARD = 'src/components/Card.css';

// A small project that passes every rule. Each test changes one thing.
function project({ sheets = {}, sources = {} } = {}) {
  const allSheets = {
    [TOKENS]: ':root {\n  --color-ink: #111111;\n  --space-2: 0.5rem;\n}\n',
    'src/styles/fonts.css': "@font-face {\n  font-family: 'Board';\n  src: url('./board.woff2');\n}\n",
    [ENTRY]: "@import './tokens.css';\n@import './fonts.css';\n@import '../components/Card.css';\n",
    [CARD]: '.card {\n  color: var(--color-ink);\n  padding: var(--space-2);\n}\n',
    ...sheets,
  };
  const allSources = {
    [APP]: "import './styles/index.css';\nexport const App = () => <div className='card' />;\n",
    ...sources,
  };
  const list = (files) =>
    Object.entries(files)
      .filter(([, text]) => text !== null)
      .map(([file, text]) => ({ file, text }));
  return { sheets: list(allSheets), sources: list(allSources) };
}

function messages(overrides) {
  return checkStyles(project(overrides)).map(({ file, line, message }) => `${file}:${line} ${message}`);
}

const card = (css) => ({ sheets: { [CARD]: css } });

describe('checkStyles', () => {
  it('passes a project that follows the rules', () => {
    expect(messages()).toEqual([]);
  });

  describe('raw colours', () => {
    it('reports a hex colour, a colour function and a named colour', () => {
      const found = messages(
        card('.card {\n  color: #ff0000;\n  background: rgb(0 0 0);\n  border-color: white;\n  padding: var(--space-2);\n  outline-color: var(--color-ink);\n}\n'),
      );
      expect(found).toEqual([
        `${CARD}:2 hex colour #ff0000: use a token from ${TOKENS}`,
        `${CARD}:3 colour function rgb(): use a token from ${TOKENS}`,
        `${CARD}:4 named colour white: use a token from ${TOKENS}`,
      ]);
    });

    it('reports a colour in a var() fallback', () => {
      const found = messages(
        card('.card {\n  color: var(--color-ink, #ff0000);\n  background: var(--color-ink, rgb(0 0 0));\n  padding: var(--space-2);\n}\n'),
      );
      expect(found).toEqual([
        `${CARD}:2 hex colour #ff0000: use a token from ${TOKENS}`,
        `${CARD}:3 colour function rgb(): use a token from ${TOKENS}`,
      ]);
    });

    it.each(['darkred', 'lightblue', 'DarkSlateGray', 'papayawhip'])('reports the named colour %s', (colour) => {
      const found = messages(card(`.card {\n  color: ${colour};\n  outline-color: var(--color-ink);\n  padding: var(--space-2);\n}\n`));
      expect(found).toEqual([`${CARD}:2 named colour ${colour}: use a token from ${TOKENS}`]);
    });

    it('reports every colour in one value, not only the first', () => {
      const found = messages(
        card('.card {\n  background: linear-gradient(#fff, #000);\n  color: var(--color-ink);\n  padding: var(--space-2);\n}\n'),
      );
      expect(found).toEqual([
        `${CARD}:2 hex colour #fff: use a token from ${TOKENS}`,
        `${CARD}:2 hex colour #000: use a token from ${TOKENS}`,
      ]);
    });

    it('does not take the tan() function for the colour tan', () => {
      const found = messages(card('.card {\n  color: var(--color-ink);\n  padding: var(--space-2);\n  rotate: calc(tan(45deg) * 1turn);\n}\n'));
      expect(found).toEqual([]);
    });

    it('allows transparent, currentColor, token names and property names that contain a colour word', () => {
      const found = messages(
        card(
          '.card {\n  color: var(--color-ink);\n  padding: var(--space-2);\n  border-top-color: transparent;\n  outline-color: currentColor;\n  white-space: nowrap;\n  transition: background-color 0s;\n}\n',
        ),
      );
      expect(found).toEqual([]);
    });
  });

  describe('raw lengths', () => {
    it('reports px, rem and em in any letter case', () => {
      const found = messages(
        card('.card {\n  color: var(--color-ink);\n  padding: var(--space-2);\n  margin: 4px 1.5REM;\n  width: 10PX;\n  gap: .5Em;\n}\n'),
      );
      expect(found).toEqual([
        `${CARD}:4 raw length 4px: use a token from ${TOKENS}`,
        `${CARD}:4 raw length 1.5REM: use a token from ${TOKENS}`,
        `${CARD}:5 raw length 10PX: use a token from ${TOKENS}`,
        `${CARD}:6 raw length .5Em: use a token from ${TOKENS}`,
      ]);
    });

    it('allows a width in a media query', () => {
      const found = messages(
        card('.card {\n  color: var(--color-ink);\n}\n@media (max-width: 520px) {\n  .card {\n    padding: var(--space-2);\n  }\n}\n'),
      );
      expect(found).toEqual([]);
    });
  });

  describe('comments and strings', () => {
    it('keeps checking after a string that contains a comment opener', () => {
      const found = messages(
        card('.card::before {\n  content: "/*";\n  color: #ff0000;\n  padding: var(--space-2);\n  outline-color: var(--color-ink); /* fine */\n}\n'),
      );
      expect(found).toEqual([`${CARD}:3 hex colour #ff0000: use a token from ${TOKENS}`]);
    });

    it('keeps checking after a url() that contains a comment opener', () => {
      const found = messages(
        card('.card {\n  background-image: url(a/*b.png);\n  color: #ff0000;\n  padding: var(--space-2);\n  outline-color: var(--color-ink); /* fine */\n}\n'),
      );
      expect(found).toEqual([`${CARD}:3 hex colour #ff0000: use a token from ${TOKENS}`]);
    });

    it('ignores a rule that is commented out', () => {
      const found = messages(card('/* .dead { color: #ff0000; width: 4px; } */\n.card {\n  color: var(--color-ink);\n  padding: var(--space-2);\n}\n'));
      expect(found).toEqual([]);
    });
  });

  describe('custom properties', () => {
    it('reports a var() that tokens.css does not define', () => {
      const found = messages(card('.card {\n  color: var(--color-ink);\n  padding: var(--space-2);\n  margin: var(--space-9);\n}\n'));
      expect(found).toEqual([`${CARD}:4 var(--space-9) is not defined in ${TOKENS}`]);
    });

    it('reads var() in any letter case', () => {
      const found = messages(
        card('.card {\n  color: VAR(--color-ink, #fff);\n  padding: Var(--space-2);\n  margin: VAR(--space-9);\n}\n'),
      );
      expect(found).toEqual([
        `${CARD}:2 hex colour #fff: use a token from ${TOKENS}`,
        `${CARD}:4 var(--space-9) is not defined in ${TOKENS}`,
      ]);
    });

    it('does not take text in a string for a custom property', () => {
      const found = messages(card('.card::before {\n  content: "--a: b";\n  color: var(--color-ink);\n  padding: var(--space-2);\n}\n'));
      expect(found).toEqual([]);
    });

    it('reports a custom property defined outside tokens.css', () => {
      const found = messages(card('.card {\n  --local: 1;\n  color: var(--color-ink);\n  padding: var(--space-2);\n}\n'));
      expect(found).toEqual([`${CARD}:2 custom property --local is defined outside ${TOKENS}`]);
    });

    it('reports a token that no stylesheet uses', () => {
      const found = messages({ sheets: { [TOKENS]: ':root {\n  --color-ink: #111111;\n  --space-2: 0.5rem;\n  --space-3: 0.75rem;\n}\n' } });
      expect(found).toEqual([`${TOKENS}:4 token --space-3 is never used`]);
    });

    it('does not count a use inside tokens.css when nothing outside reaches it', () => {
      const found = messages({
        sheets: {
          [TOKENS]: ':root {\n  --color-ink: #111111;\n  --space-2: 0.5rem;\n  --grey: #777777;\n  --color-muted: var(--grey);\n}\n',
        },
      });
      expect(found).toEqual([`${TOKENS}:4 token --grey is never used`, `${TOKENS}:5 token --color-muted is never used`]);
    });

    it('counts a token that a used token is built from', () => {
      const found = messages({
        sheets: {
          [TOKENS]: ':root {\n  --grey: #111111;\n  --color-mid: var(--grey);\n  --color-ink: var(--color-mid);\n  --space-2: 0.5rem;\n}\n',
        },
      });
      expect(found).toEqual([]);
    });

    it('reports a missing tokens.css', () => {
      const found = messages({ sheets: { [TOKENS]: null, [ENTRY]: "@import './fonts.css';\n@import '../components/Card.css';\n" } });
      expect(found).toContain(`${TOKENS}:1 the token stylesheet is missing`);
    });
  });

  describe('unused classes', () => {
    const withDead = card('.card {\n  color: var(--color-ink);\n  padding: var(--space-2);\n}\n.title {\n  color: var(--color-ink);\n}\n');
    const dead = [`${CARD}:5 class .title is not used by any component`];
    const app = (body) => ({ ...withDead, sources: { [APP]: `import './styles/index.css';\n${body}\n` } });

    it('reports a class no component names', () => {
      expect(messages(app("export const App = () => <div className='card' />;"))).toEqual(dead);
    });

    it('does not count the word in a sentence', () => {
      expect(messages(app("export const App = () => <div className='card' aria-label='The title of the card' />;"))).toEqual(dead);
      expect(messages(app("const hint = `Pick a title first`;\nexport const App = () => <div className='card'>{hint}</div>;"))).toEqual(dead);
    });

    it('does not count the word in JSX text or in a comment', () => {
      expect(messages(app("// title\nexport const App = () => <div className='card'>the title, isn't it</div>;"))).toEqual(dead);
    });

    it('does not count part of a longer class name', () => {
      expect(messages(app("export const App = () => <div className='card card-title title-big' />;"))).toEqual(dead);
    });

    it('counts a class among others in a className', () => {
      expect(messages(app("export const App = () => <div className='card title' />;"))).toEqual([]);
    });

    it('counts a class inside a className expression, nested templates included', () => {
      expect(
        messages(app("export const App = ({ on, big }) => <div className={`card ${on ? `title ${big ? 'big' : ''}` : ''}`} />;")),
      ).toEqual([]);
    });

    it('counts the keys of an object inside a className expression', () => {
      expect(messages(app("export const App = ({ on }) => <div className={clsx('card', { title: on })} />;"))).toEqual([]);
      expect(messages(app("export const App = ({ on }) => <div className={clsx('card', { 'title': on })} />;"))).toEqual([]);
      expect(messages(app("const title = true;\nexport const App = () => <div className={clsx('card', { title })} />;"))).toEqual([]);
    });

    it('does not count the keys of an object anywhere else', () => {
      expect(messages(app("const page = { title: 1 };\nexport const App = () => <div className='card'>{page.title}</div>;"))).toEqual(dead);
    });

    it('counts a className set through a spread object', () => {
      expect(messages(app("export const App = () => <div {...{ className: 'card title' }} />;"))).toEqual([]);
    });

    it('counts classes that start with the fixed part of a built name', () => {
      const built = card('.card {\n  color: var(--color-ink);\n  padding: var(--space-2);\n}\n.card-lg {\n  color: var(--color-ink);\n}\n.cardinal {\n  color: var(--color-ink);\n}\n');
      const found = messages({ ...built, sources: { [APP]: "import './styles/index.css';\nexport const App = ({ size }) => <div className={`card card-${size}`} />;\n" } });
      expect(found).toEqual([`${CARD}:8 class .cardinal is not used by any component`]);
    });

    it('counts a one-word literal that a className expression can read from elsewhere', () => {
      expect(
        messages(app("const tone = { ok: 'title' };\nexport const App = () => <div className={`card ${tone.ok}`} />;")),
      ).toEqual([]);
      expect(
        messages(app("const state = on ? ' title' : '';\nexport const App = () => <div className={`card${state}`} />;")),
      ).toEqual([]);
    });

    it('does not count a class only a test names', () => {
      for (const file of ['src/App.test.tsx', 'src/App.spec.tsx', 'src/__tests__/App.tsx', 'src/test/setup.ts']) {
        const found = messages({ ...withDead, sources: { [file]: "export const name = 'title';\n" } });
        expect(found, file).toEqual(dead);
      }
    });

    it('counts a class a .jsx component names', () => {
      expect(messages({ ...withDead, sources: { 'src/Old.jsx': "export const Old = () => <p className='title'>it's old</p>;\n" } })).toEqual([]);
    });

    it('counts a class a .ts helper names', () => {
      expect(messages({ ...withDead, sources: { 'src/tone.ts': "export const tone = 'title';\n" } })).toEqual([]);
    });
  });

  describe('how the stylesheets load', () => {
    it('reports a stylesheet index.css does not import', () => {
      const found = messages({ sheets: { [ENTRY]: "@import './tokens.css';\n@import './fonts.css';\n" } });
      expect(found).toContain(`${CARD}:1 not imported from ${ENTRY}, so it never loads`);
    });

    it('follows the imports of an imported stylesheet, then carries on with its own', () => {
      const found = messages({
        sheets: {
          [ENTRY]: "@import './all.css';\n@import '../components/Card.css';\n",
          'src/styles/all.css': "@import './tokens.css';\n@import './fonts.css';\n",
        },
      });
      expect(found).toEqual([]);
    });

    it('reads each statement once, even when an import leads to more imports', () => {
      const found = messages({
        sheets: {
          [ENTRY]: "@import 'https://fonts.example/a.css';\n@import './all.css';\n@import '../components/Card.css';\n",
          'src/styles/all.css': "@import './tokens.css';\n@import './fonts.css';\n",
        },
      });
      expect(found).toEqual([`${ENTRY}:1 @import of https://fonts.example/a.css: stylesheets load from src/ only`]);
    });

    it('reports an @import of a file that does not exist', () => {
      const found = messages({
        sheets: { [ENTRY]: "@import './tokens.css';\n@import './fonts.css';\n@import '../components/Card.css';\n@import './gone.css';\n" },
      });
      expect(found).toEqual(['src/styles/gone.css:1 imported, but the file does not exist under src/']);
    });

    it('follows an @import url() without quotes', () => {
      const found = messages({
        sheets: { [ENTRY]: "@import url(./tokens.css);\n@import url( './fonts.css' );\n@import url(../components/Card.css);\n" },
      });
      expect(found).toEqual([]);
    });

    describe('an @import the browser ignores', () => {
      const lead = "@import './tokens.css';\n@import './fonts.css';\n";
      const orphan = `${CARD}:1 not imported from ${ENTRY}, so it never loads`;
      const entry = (rest) => messages({ sheets: { [ENTRY]: lead + rest } });

      const ignored = (line) =>
        `${ENTRY}:${line} @import ignored by browsers: it must come before any rule, as @import '…' or @import url(…)`;

      it('reports one written without quotes or url(), and does not follow it', () => {
        expect(entry('@import ../components/Card.css;\n')).toEqual([orphan, ignored(3)]);
      });

      it('does not follow one inside the string of an earlier statement', () => {
        const found = messages({
          sheets: { [ENTRY]: `@charset "x @import '../components/Card.css';";\n${lead}` },
        });
        expect(found).toEqual([orphan]);
      });

      it('reports one that comes after anything but @charset, @layer and other imports', () => {
        expect(entry("@namespace svg url(http://www.w3.org/2000/svg);\n@import '../components/Card.css';\n")).toEqual([orphan, ignored(4)]);
        expect(entry("oops;\n@import '../components/Card.css';\n")).toEqual([orphan, ignored(4)]);
      });

      it('follows imports written tightly, with conditions, and after @charset and @layer', () => {
        const found = messages({
          sheets: {
            [ENTRY]:
              '@charset "utf-8";\n@layer base, parts;\n@import\'./tokens.css\';\n@IMPORT url( "./fonts.css" ) layer(base) supports(display: grid) screen;\n@import url(../components/Card.css);\n',
          },
        });
        expect(found).toEqual([]);
      });

      it('takes a second import with no semicolon before it as part of the first', () => {
        const found = messages({ sheets: { [ENTRY]: `${lead}@import './gone.css'\n@import '../components/Card.css';\n` } });
        expect(found).toEqual([orphan, 'src/styles/gone.css:1 imported, but the file does not exist under src/']);
      });

      it('does not follow one inside a string', () => {
        expect(entry(".card::after {\n  content: '@import ../components/Card.css';\n}\n")).toEqual([orphan]);
      });

      it('reports one that comes after a rule, and does not follow it', () => {
        expect(entry(".card {\n  color: var(--color-ink);\n}\n@import '../components/Card.css';\n")).toEqual([
          orphan,
          ignored(6),
        ]);
      });

      it('reports one inside @media, and does not follow it', () => {
        expect(entry("@media print {\n  @import '../components/Card.css';\n}\n")).toEqual([
          orphan,
          ignored(4),
        ]);
      });

      it('reports one that points outside the project', () => {
        expect(entry("@import '../components/Card.css';\n@import url('https://fonts.example/a.css');\n")).toEqual([
          `${ENTRY}:4 @import of https://fonts.example/a.css: stylesheets load from src/ only`,
        ]);
      });
    });

    it('does not accept an index.css import with import attributes', () => {
      const found = messages({
        sources: { [APP]: "import './styles/index.css' with { type: 'css' };\nexport const App = () => <div className='card' />;\n" },
      });
      expect(found).toEqual([
        `${APP}:1 imports ./styles/index.css: only ${APP} may import a stylesheet, and only with: import './styles/index.css'`,
        `${APP}:1 does not import ${ENTRY}, so no stylesheet loads`,
      ]);
    });

    it('reports a missing index.css import in App.tsx', () => {
      const found = messages({ sources: { [APP]: "export const App = () => <div className='card' />;\n" } });
      expect(found).toEqual([`${APP}:1 does not import ${ENTRY}, so no stylesheet loads`]);
    });

    it('reports App.tsx importing another stylesheet instead', () => {
      const found = messages({ sources: { [APP]: "import './components/Card.css';\nexport const App = () => <div className='card' />;\n" } });
      expect(found).toEqual([
        `${APP}:1 imports ./components/Card.css: only ${APP} may import a stylesheet, and only with: import './styles/index.css'`,
        `${APP}:1 does not import ${ENTRY}, so no stylesheet loads`,
      ]);
    });

    it('does not accept an index.css import that loads nothing', () => {
      const missing = `${APP}:1 does not import ${ENTRY}, so no stylesheet loads`;
      const only = `only ${APP} may import a stylesheet, and only with: import './styles/index.css'`;
      const app = (body) => messages({ sources: { [APP]: `${body}\nexport const App = () => <div className='card' />;\n` } });
      expect(app("import type Styles from './styles/index.css';")).toEqual([`${APP}:1 imports ./styles/index.css: ${only}`, missing]);
      expect(app("const load = () => import('./styles/index.css');")).toEqual([`${APP}:1 imports ./styles/index.css: ${only}`, missing]);
      expect(app("import styles from './styles/index.css?inline';")).toEqual([`${APP}:1 imports ./styles/index.css?inline: ${only}`, missing]);
    });

    it('reports a glob import that names stylesheets', () => {
      const found = messages({
        sources: {
          'src/all.ts': "export const sheets = import.meta.glob('./**/*.css', { eager: true });\nexport const more = import.meta.glob(['./a/*.ts', './b/*.css']);\nexport const fine = import.meta.glob('./**/*.ts');\n",
        },
      });
      expect(found).toEqual([
        `src/all.ts:1 globs ./**/*.css: only ${APP} may import a stylesheet, and only with: import './styles/index.css'`,
        `src/all.ts:2 globs ./b/*.css: only ${APP} may import a stylesheet, and only with: import './styles/index.css'`,
      ]);
    });

    it('reports a stylesheet import in a .js or .jsx file', () => {
      const found = messages({ sources: { 'src/legacy.js': "import './components/Card.css';\n", 'src/Old.jsx': "import './components/Card.css';\nexport const Old = () => <p>it's old</p>;\n" } });
      expect(found.map((line) => line.split(' ')[0])).toEqual(['src/legacy.js:1', 'src/Old.jsx:1']);
    });

    it('reports a stylesheet import anywhere else, dynamic ones included', () => {
      const found = messages({
        sources: {
          'src/components/Card.tsx': "import './Card.css';\nexport const Card = () => null;\n",
          'src/lazy.ts': "export const load = () => import('./components/Card.css?inline');\n",
        },
      });
      expect(found).toEqual([
        `src/components/Card.tsx:1 imports ./Card.css: only ${APP} may import a stylesheet, and only with: import './styles/index.css'`,
        `src/lazy.ts:1 imports ./components/Card.css?inline: only ${APP} may import a stylesheet, and only with: import './styles/index.css'`,
      ]);
    });
  });

  it('reports an empty project instead of passing it', () => {
    expect(checkStyles({ sheets: [], sources: [] }).map(({ message }) => message)).toContain('no stylesheets found under src/');
    const noSources = checkStyles({ ...project(), sources: [] }).map(({ message }) => message);
    expect(noSources).toContain('no source files found under src/');
  });
});
