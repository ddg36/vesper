// Amazon product capture regression: include collapsed technical tables, not hidden navigation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source=readFileSync('extensions/aihub/background.js','utf8').replace(/\r\n/g,'\n');
const i=source.indexOf('func: () => {',source.indexOf('async function capturePageContextForTab('));
const end=source.indexOf('\n        },\n      });',i);
assert.ok(i>0&&end>i,'extractor must exist');
const fnSource=source.slice(i+'func: '.length,end+10);
const node=(tag,text,options={})=>({
 nodeType:1,tagName:tag.toUpperCase(),childNodes:[{nodeType:3,nodeValue:text}],textContent:text,innerText:text,
 hidden:!!options.hidden,inert:false,isContentEditable:false,getAttribute:()=>null,
 getClientRects:()=>options.hidden?[]:[{}],
 querySelectorAll:()=>[],
});
const title=node('span','Sceptre 34 curved ultrawide');
const features=node('div','About this item WQHD Resolution 3440 x 1440 and DisplayPort x2');
const details=node('div','Product information');
const nav=node('div','Sign Out Your Amazon Account');
nav.getClientRects=()=>[];
const row={
 querySelectorAll:()=>[
   {textContent:'Refresh Rate',innerText:'',getClientRects:()=>[]},
   {textContent:'180 hertz',innerText:'',getClientRects:()=>[]},
 ],
};
const document={
 title:'Amazon product',
 documentElement:{lang:'en'},
 body:node('body','fallback'),
 querySelector(sel){
  if(sel==='#productTitle, #dp-container'||sel==='#productTitle, #title')return title;
  if(sel==='#feature-bullets')return features;
  if(sel==='#productDetails_feature_div, #prodDetails')return details;
  if(sel==='article, main, [role="main"]')return this.body;
  return null;
 },
 querySelectorAll(sel){
  if(sel.startsWith('#productDetails_feature_div table tr'))return [row];
  if(sel.startsWith('dialog[open]'))return [nav];
  return [];
 },
};
const ctx={document,location:{hostname:'www.amazon.com',pathname:'/dp/B0FDVNJ8ST',href:'https://www.amazon.com/dp/B0FDVNJ8ST'},
 getSelection:()=>({toString:()=>''}),getComputedStyle:()=>({display:'block',visibility:'visible',opacity:1})};
const fn=vm.runInNewContext('('+fnSource+')',ctx);
const result=fn();
assert.match(result.contenido,/WQHD Resolution/);
assert.match(result.contenido,/Ficha técnica detallada/);
assert.match(result.contenido,/Refresh Rate: 180 hertz/);
assert.doesNotMatch(result.contenido,/Sign Out Your Amazon Account/);
assert.equal(result.contenido_truncado,false);
console.log('AMAZON_COLLAPSED_SPECS_OK',result.contenido.length);
