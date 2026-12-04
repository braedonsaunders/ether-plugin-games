import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

const resolver = registerHooks({resolve(specifier, context, nextResolve) {
  if (/^\.\.?\/[a-z-]+$/.test(specifier)) return nextResolve(specifier+".ts",context);
  return nextResolve(specifier,context);
}});
const {resolve,runtimeJob} = await import("../src/runtime.ts");
resolver.deregister();

const prefetched = "runtime/4.2.3/";
const runtimeAssets = { "data/loader.js": {ref:"blob:loader"} };
function harness(t:any) {
  const kv = new Map<string,string>([[prefetched+"shared",JSON.stringify(runtimeAssets)]]);
  const calls:string[] = [];
  let inJob = false;
  let noMatch = false;
  const previous = Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:(key:string)=>kv.get(key),put:(key:string,value:string)=>kv.set(key,value),delete:(key:string)=>kv.delete(key)},
    cache:{
      stat:()=>{throw new Error("cold digest is too large");},
      read:(ref:string,range:any)=>{
        assert.deepEqual(range,{offset:0,length:1});
        calls.push(ref);
        return {size:1};
      },
    },
    folders:{
      roots:()=>{
        assert(inJob,"folder enumeration is forbidden on a client route");
        calls.push("folders");
        return [];
      },
    },
    kinds:{upsert() {}},
    sources:{resolve:(query:any)=>{
      assert(inJob,"source search must run in the job");
      calls.push(query.kind);
      if (noMatch) return {candidates:[]};
      if (query.kind==="indexer_search") return {candidates:[{title:"Test title (USA)",torrentRef:"t1",cached:true}]};
      return {candidates:[{torrentRef:"t1",files:[{path:"Test title (USA).gba"}]}]};
    }},
  }});
  t.after(()=>{
    if (previous) Object.defineProperty(globalThis,"ether",previous);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  return {kv,calls,unavailable:()=>{noMatch=true;},run:(body:any)=>{
    inJob = true;
    try {return runtimeJob(body);}
    finally {inJob = false;}
  }};
}

const indexed = {clientLaunch:true,intent:"play",titleId:"test",item:{
  id:"fixture",title:"Test title",hints:{system:"gba",source:"indexed"},
}};

test("indexed Play moves firmware and source lookup into its job and reuses a warm core after restart", t=>{
  const {kv,calls,run} = harness(t);
  kv.set(prefetched+"mgba",JSON.stringify({"data/cores/core.wasm":{ref:"blob:large"}}));
  assert.equal(resolve({...indexed,intent:"prefetch"}).body.launch.prefetchOnly,true);
  assert(!calls.includes("folders") && !calls.includes("indexer_search"));
  calls.length = 0;
  assert.deepEqual(resolve(indexed).body,{pending:true,retryInMs:2000,job:"/ether/job/runtime"});
  assert.deepEqual(calls,[]);
  assert.deepEqual(run(indexed).body,{done:true});
  assert(calls.includes("folders") && calls.includes("indexer_search"));
  calls.length = 0;
  const result = resolve(indexed).body.launch;
  assert.equal(result.resources["rom/Test_title__USA_.gba"].release.torrentRef,"t1");
  assert.deepEqual(calls,["blob:loader","blob:large"]);
});

test("unpublished core manifests return pending before touching the shared cache", t=>{
  const {calls} = harness(t);
  const folder = {clientLaunch:true,intent:"play",titleId:"test",item:{
    id:"fixture",title:"Test title",hints:{system:"n64",sha1:"digest"},
  }};
  assert.deepEqual(resolve(folder).body,{pending:true,retryInMs:2000,job:"/ether/job/runtime"});
  assert.deepEqual(calls,[]);
});

test("a failed job returns a viewer-facing source error instead of polling forever", t=>{
  const {run,unavailable} = harness(t);
  unavailable();
  assert.deepEqual(run(indexed).body,{done:true});
  assert.deepEqual(resolve(indexed),{status:409,body:{error:{
    code:"source_unavailable",message:"No matching release was found on your indexers and debrid.",
  }}});
});

test("companion slots follow known title player counts and the controller port limit", t=>{
  harness(t);
  const folder = {clientLaunch:true,intent:"prefetch",titleId:"test",item:{
    id:"fixture",title:"Test title",hints:{system:"nes",sha1:"digest"},
  }};
  function companion(players?:number, source?:string) {
    return resolve({
      ...folder,item:{...folder.item,fields:{players},hints:{...folder.item.hints,source}},
    }).body.launch.companion;
  }
  assert.equal(companion(1),undefined);
  assert.equal(companion(1,"indexed"),undefined);
  assert.equal(companion(2,"indexed").lastSlot,2);
  assert.equal(companion(3).firstSlot,2);
  assert.equal(companion(6).lastSlot,4);
  assert.equal(companion().lastSlot,4);
});
