// Test the in-page snapshot extractor with a realistic main/nav hierarchy.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source=readFileSync('extensions/aihub/background/page-agent.js','utf8');
const fn=source.slice(source.indexOf('function _indexar'),source.indexOf('function _resolver'));
assert.ok(fn.includes('const deepText'), 'snapshot extractor not found');

function text(value){return {nodeType:3,nodeValue:value};}
function tag(name,children=[],opts={}){
 const attrs=opts.attrs||{};
 const element={nodeType:1,tagName:name.toUpperCase(),childNodes:children,
  hidden:!!opts.hidden,inert:false,isContentEditable:false,
  innerText:opts.text||'',textContent:opts.text||'',
  value:'',disabled:false,shadowRoot:null,
  getAttribute:key=>attrs[key]??null,hasAttribute:key=>Object.hasOwn(attrs,key),
  setAttribute(key,value){attrs[key]=value;},removeAttribute(key){delete attrs[key];},
  getBoundingClientRect:()=>({left:0,top:0,width:110,height:25}),
  scrollIntoView(){}, 
  closest:(selector)=>selector.includes('main')&&opts.main?{}:null,
 };
 return element;
}
const nav=tag('nav',[text('Navigation Home Login Pricing Billing Profile')]);
const secret=tag('div',[text('HIDDEN SCRIPT THAT MUST NOT LEAK')],{hidden:true});
const main=tag('main',[
 tag('h1',[text('Article heading')]),
 tag('p',[text('A useful paragraph with context and explanation.')]),
 tag('button',[text('Share like Subscribe Delete')]),
 nav,secret,
 tag('p',[text('Second useful paragraph.')]),
 tag('pre',[text('const x = 42;')]),
]);
const search=tag('input',[],{attrs:{type:'search','aria-label':'Search'},main:true});
const send=tag('button',[],{text:'Send message',main:true});
const menu=tag('a',[],{text:'Account settings',attrs:{href:'/settings'}});
const ctx={
 console,
 getComputedStyle:()=>({visibility:'visible',display:'block',opacity:'1'}),
 document:{
  title:'Article test',
  querySelector:selector=>selector.includes('main')?main:null,
  querySelectorAll:selector=>selector.includes('data-aurora-idx')?[]:[menu,search,send],
  body:tag('body',[nav,main],{main:false}),
 },
 location:{href:'https://example.test/story'},
 globalThis:null,scrollX:0,scrollY:0,innerWidth:1280,innerHeight:720,devicePixelRatio:1,
};ctx.document.body.scrollHeight=2200;ctx.globalThis=ctx;
vm.createContext(ctx);
const snapshot=vm.runInContext(fn+'\n_indexar("send|delete|buy");',ctx);
assert.match(snapshot.texto,/Article heading/);
assert.match(snapshot.texto,/A useful paragraph with context and explanation/);
assert.match(snapshot.texto,/Second useful paragraph/);
assert.match(snapshot.texto,/const x = 42/);
for(const unwanted of ['Navigation Home','Share like Subscribe','HIDDEN SCRIPT','Pricing Billing']){
 assert.ok(!snapshot.texto.includes(unwanted),'polluted DOM text: '+unwanted);
}
assert.match(snapshot.texto,/Article heading\n/);
assert.equal(snapshot.elementos.length,3);
assert.equal(JSON.stringify(snapshot.elementos.map(e=>e.zona)),JSON.stringify(['otro','principal','principal']));
assert.equal(snapshot.elementos.find(e=>e.texto==='Send message').riesgoso,true);
assert.ok(snapshot.elementos[1].campo,'search remains editable');

// El validador del clic debe calcular EXACTAMENTE la firma del indexador.
const controls=[menu,search,send];
ctx.document.querySelectorAll=selector => (selector==='[data-aurora-idx]'||selector==='*')?controls:[];
ctx.document.querySelector=selector => {
 if(selector.startsWith('[data-aurora-ref='))return controls.find(e=>selector.includes(e.getAttribute('data-aurora-ref'))) || null;
 return selector.includes('main')?main:null;
};
ctx.CSS={escape:s=>s};
const resolver=source.slice(source.indexOf('function _resolver(payload)'),source.indexOf('function _actuar()'));
const target=snapshot.elementos.find(e=>e.texto==='Send message');
const args={ref:target.ref,expectedNodeId:target.nodeId,expectedLabel:target.texto,
 expectedUrl:snapshot.url,firmaEsperada:snapshot.firma,patronRiesgo:'send|delete|buy'};
ctx.params=args;
const resolve=()=>vm.runInContext(resolver+'\n_resolver(params)',ctx);
const stable=resolve();
assert.equal(stable.ok,true,JSON.stringify(stable));
assert.equal(stable.riesgoso,true);
send.innerText='Replaced button';
const changed=resolve();
assert.equal(changed.ok,false,'a changed accessible label invalidates the action');
send.innerText='Send message';
send.setAttribute('data-aurora-node','replaced-node');
const replaced=resolve();
assert.equal(replaced.ok,false,'same index/ref but a new DOM node must not be actionable');
send.setAttribute('data-aurora-node',target.nodeId);
ctx.document.elementFromPoint=()=>send;
ctx.checkArgs=[target.ref,target.nodeId,40,15];
const hit=()=>vm.runInContext(resolver+'\n_confirmarObjetivo(...checkArgs)',ctx);
assert.equal(hit(),true,'same DOM element is still under the mouse');
const fake=tag('button',[],{text:'Send message'});
for(const attr of ['data-aurora-ref','data-aurora-node'])fake.setAttribute(attr,send.getAttribute(attr));
controls[2]=fake;
ctx.document.elementFromPoint=()=>fake;
assert.equal(hit(),false,'cloneNode may copy attributes but must not inherit WeakMap identity');
console.log('BROWSER_SEMANTIC_DOM_FILTER_AND_IDENTITY_OK text='+snapshot.texto.length+' chars');
