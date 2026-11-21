import assert from 'node:assert/strict';
import { codeOf, pick, readTree, relativeTo, visible } from './inspect.ts';

const ROOT = '/repo';
const at = (file: string, line: number) => ({ fileName: `${ROOT}/${file}`, lineNumber: line, columnNumber: 4 });
const el = (parent: any = null) => ({ nodeType: 1, parentElement: parent });
function App() {} function Row() {} function Layout() {} function Button() {}

const main = el(), inner = el(main), label = el(inner), text = { nodeType: 3, parentElement: label };
// App (main.tsx) > <main> > Row (View.tsx) > Layout (Layout.tsx) > <div> > Button (View.tsx) > <button> > text
const vtree = { type: App, __source: at('ui/src/main.tsx', 6), __k: [
  { type: 'main', __e: main, __source: at('ui/src/App.tsx', 10), __k: [
    { type: Row, __source: at('ui/src/View.tsx', 3), __k: [
      { type: Layout, __source: at('ui/components/basics/layout/Layout.tsx', 97), __k: [
        { type: 'div', __e: inner, __source: at('ui/components/basics/layout/Layout.tsx', 90), __k: [
          { type: Button, __source: at('ui/src/View.tsx', 4), __k: [
            { type: 'button', __e: label, __source: at('ui/components/basics/button/Button.tsx', 20), __k: [{ type: null, __e: text }] },
          ] },
        ] },
      ] },
    ] },
  ] },
] };
const doc = { getElementById: (id: string) => (id === 'app' ? { __k: vtree } : null) } as unknown as Document;
const { root, elements, count } = readTree(doc, relativeTo(ROOT));
assert.equal(count, 4, 'four components');
assert.equal(root?.name, 'App');
assert.equal(root?.dom, main, 'a component points at its first element');
assert.deepEqual(root?.source, { file: 'ui/src/main.tsx', line: 6, col: 5 }, 'paths relative to the repo, columns 1-based');

const hit = pick(text as unknown as Element, elements) ?? pick(label as unknown as Element, elements);
assert.equal(hit?.picked.tag, 'button');
assert.deepEqual(hit?.picked.owners.map(o => o.name), ['Button', 'Layout', 'Row', 'App'], 'the components around it, nearest first');
assert.deepEqual(codeOf(hit!.picked), { file: 'ui/src/View.tsx', line: 4, col: 5 }, 'a basic\'s own JSX leads to where the view used it');
assert.equal(pick(el() as unknown as Element, elements), null, 'an element the tree does not know');

const tidy = visible(root!, '', false)!;
const names = (l: any): any => [l.name, l.children.map(names)];
assert.deepEqual(names(tidy), ['App', [['Row', [['Button', []]]]]], 'a basic\'s insides fold away');
assert.deepEqual(names(visible(root!, '', true)!), ['App', [['Row', [['Layout', [['Button', []]]]]]]], 'or show');
assert.deepEqual(names(visible(root!, 'butt', false)!), ['App', [['Row', [['Button', []]]]]], 'a filter keeps the path to a match');
assert.equal(visible(root!, 'nothing-like-this', false), null);
assert.equal(readTree({ getElementById: () => null } as unknown as Document, relativeTo(ROOT)).root, null, 'no Preact tree: empty, never wrong');

import { cssImports, joinPath, keyLine, related, textKeys } from './inspect.ts';
assert.equal(joinPath('ui/src/a/view', '../x.css'), 'ui/src/a/x.css');
assert.deepEqual(cssImports('ui/src/a/View.tsx', "import './v.css';\nimport { x } from './y';"), ['ui/src/a/v.css']);
assert.deepEqual(textKeys("a\n<b>{t('k.one')}</b>\n{t(`tpl.${x}`)} {t('k.two')}\nz", 2), ['k.one', 'k.two']);
assert.equal(keyLine('{\n  "k.one": "x"\n}', 'k.one'), 2);
{
  const files: Record<string, string> = {
    'ui/src/a/View.tsx': "import './v.css';\n<Input placeholder={t('k.one')} />",
    'ui/src/locales/en.json': '{\n  "k.one": "One"\n}',
  };
  const found = await related(
    { tag: 'input', source: { file: 'ui/components/basics/input/Input.tsx', line: 3, col: 1 }, owners: [
      { name: 'Input', source: { file: 'ui/components/basics/input/Input.tsx', line: 3, col: 1 } },
      { name: 'View', source: { file: 'ui/src/a/View.tsx', line: 2, col: 1 } },
    ] },
    async f => { if (!(f in files)) throw new Error('missing'); return files[f]; },
  );
  assert.deepEqual(found.map(r => `${r.why}:${r.file}`), ['component:ui/src/a/View.tsx', 'style:ui/src/a/v.css', 'text:ui/src/locales/en.json', 'basic:ui/components/basics/input/Input.tsx']);
}
assert.equal(relativeTo('/repo')('/repo/ui/src/App.tsx?bp=code-main'), 'ui/src/App.tsx', 'a blueprint page serves modules with a query');
