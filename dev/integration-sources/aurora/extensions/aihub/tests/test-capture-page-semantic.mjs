// Regression of capture_page_context (no active user tab, no DB mutation).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync('extensions/aihub/background.js','utf8');
const pos=source.indexOf('async function capturePageContextForTab(');
assert.ok(pos>0);
const begin=source.indexOf('func: () => {',pos)+'func: '.length;
const found=source.slice(begin).match(/\r?\n        },\r?\n      \}\);/);
assert.ok(found,'capture lambda end not found');
const until=begin+found.index;
const fnSource=source.slice(begin,until)+'\n        }';
const txt=v=>({nodeType:3,nodeValue:v});
const tag=(name,children=[],opt={})=>({
  nodeType:1,tagName:name.toUpperCase(),childNodes:children,
  hidden:opt.hidden||false,inert:false,isContentEditable:false,shadowRoot:null,
  getAttribute:key=>opt.attrs?.[key]||null,
});
const main=tag('main',[
 tag('h1',[txt('Useful article')]),
 tag('p',[txt('Legitimate important facts.')]),
 tag('nav',[txt('Home Login Register Pricing')]),
 tag('aside',[txt('Sponsored newsletter')]),
 tag('button',[txt('Delete account')]),
 tag('textarea',[txt('Private draft not part of an article')]),
 tag('p',[txt('VISIBLE FOLLOW-UP PARAGRAPH')]),
 tag('p',[txt('This is hidden')],{hidden:true}),
]);
const ctx={
 document:{title:'Sample',documentElement:{lang:'en'},body:main,
  querySelector:selector=>selector.startsWith('dialog')?null:
    selector.includes('article,main')?main:null},
 location:{href:'https://example.test/article'},
 getSelection:()=>({toString:()=>''}),
 getComputedStyle:()=>({display:'block',visibility:'visible',opacity:1}),
};
const fn=vm.runInNewContext('('+fnSource+')',ctx);
const result=fn();
assert.match(result.contenido,/Useful article/);
assert.match(result.contenido,/Legitimate important facts/);
assert.match(result.contenido,/VISIBLE FOLLOW-UP PARAGRAPH/);
for(const excluded of ['Home Login','Sponsored newsletter','Delete account','Private draft','This is hidden'])
  assert.ok(!result.contenido.includes(excluded),'leaked irrelevant content: '+excluded);
assert.equal(result.contenido_truncado,false);
console.log('CAPTURE_PAGE_SEMANTIC_FILTER_OK',result.contenido.length);
