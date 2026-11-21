import assert from 'node:assert/strict';
import { nativeAuth } from '../../pi/aurora-auth.ts';
let saved=false, removed=false;
const statuses=[];
const runtime={
 getProviders:()=>[{id:'fixture',name:'Fixture',auth:{apiKey:{}}}],
 listCredentials:async()=>saved?[{providerId:'fixture',type:'api_key',key:'MUST_NOT_LEAK'}]:[],
 login:async(id,type,interaction)=>{assert.equal(id,'fixture');assert.equal(type,'api_key');assert.equal(await interaction.prompt({type:'secret',message:'key'}),'fixture-secret');saved=true;return {key:'MUST_NOT_LEAK'};},
 logout:async(id)=>{assert.equal(id,'fixture');removed=true;saved=false;},
};
const ui={setStatus:(key,value)=>statuses.push([key,value]),input:async()=> 'fixture-secret',notify:()=>{}};
const result=await nativeAuth(runtime,{operation:'login',provider:'fixture'},ui);
assert.equal(result.providers[0].stored,'api_key');
assert(!JSON.stringify(result).includes('MUST_NOT_LEAK'));
assert.deepEqual(statuses.filter(([key])=>key==='aurora-auth-secret'),[['aurora-auth-secret','true'],['aurora-auth-secret','false']]);
await nativeAuth(runtime,{operation:'logout',provider:'fixture'},ui);assert(removed);
await assert.rejects(nativeAuth(runtime,{operation:'login',provider:'fixture'},{...ui,input:async()=>undefined}),/cancelada/);
assert.equal(statuses.filter(([key])=>key==='aurora-auth-secret').at(-1)[1],'false');
console.log('PI_NATIVE_AUTH_ADAPTER_OK');

const { cancelNativeAuth } = await import('../../pi/aurora-auth.ts');
const oauthEvents=[];
let started;
const ready=new Promise(resolve=>{started=resolve;});
const oauthRuntime={...runtime,
 getProviders:()=>[{id:'oauth-fixture',name:'OAuth fixture',auth:{oauth:{}}}],
 login:async(id,type,interaction)=>{
  assert.equal(type,'oauth');
  interaction.notify({type:'auth_url',url:'https://example.test/authorize',instructions:'Authorize fixture'});
  interaction.notify({type:'device_code',userCode:'ASTRA-TEST',verificationUri:'https://example.test/device'});
  interaction.notify({type:'progress',message:'Waiting'});
  started();
  await new Promise((resolve,reject)=>interaction.signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true}));
 },
};
const pending=nativeAuth(oauthRuntime,{operation:'login',provider:'oauth-fixture',authType:'oauth'},
 {...ui,setStatus:(key,value)=>{if(key==='aurora-auth-event')oauthEvents.push(JSON.parse(value));}});
await ready;
cancelNativeAuth(oauthRuntime);
await assert.rejects(pending,/cancelled/);
assert.deepEqual(oauthEvents.map(e=>e.type),['start','auth_url','device_code','progress','end']);
assert.equal(oauthEvents[2].userCode,'ASTRA-TEST');
console.log('PI_OAUTH_EVENTS_AND_CANCEL_OK');

const callbackEvents=[];
await nativeAuth({...oauthRuntime,login:async(id,type,interaction)=>{
 const manual=new AbortController();
 const prompt=interaction.prompt({type:'manual_code',message:'Code',signal:manual.signal});
 const rejected=assert.rejects(prompt,/cancelada/);
 manual.abort();
 await rejected;
}}, {operation:'login',provider:'oauth-fixture',authType:'oauth'},
 {...ui,input:()=>new Promise(()=>{}),setStatus:(key,value)=>{if(key==='aurora-auth-event')callbackEvents.push(JSON.parse(value));}});
assert(callbackEvents.some(e=>e.type==='prompt_closed'));
assert.equal(callbackEvents.at(-1).type,'end');
console.log('PI_OAUTH_CALLBACK_PROMPT_CLOSED_OK');
