import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

// Hosted plugins resolve extensionless TypeScript imports during packaging.
const resolver=registerHooks({resolve(specifier, context, nextResolve){
  if (/^\.\.?\/[a-z-]+$/.test(specifier)) return nextResolve(specifier+".ts",context);
  return nextResolve(specifier,context);
}});
const {catalogueJobPath,discoveryJob,platforms,requestCatalogue,scheduledCatalogue} = await import("../src/discovery.ts");
const {systems} = await import("../src/systems.ts");
resolver.deregister();

test("discovery covers every supported system and only opens after a view", (t) => {
  assert.deepEqual(Object.keys(platforms).sort(), systems.map((system)=>system.id).sort());
  const kv = new Map<string,string>();
  const requests:unknown[] = [];
  const upserts:any[] = [];
  const old = {id:"rom-existing",level:"game",title:"Existing folder item",hints:{sha1:"existing"}};
  let failing = false;
  const original = Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:(key:string)=>kv.get(key),put:(key:string,value:string)=>kv.set(key,value),delete:(key:string)=>kv.delete(key)},
    settings:{get:()=>({"integration.homebrew-hub.enabled":false,"integration.nesdev.enabled":false})},
    http:{fetch:(request:unknown)=>{
      requests.push(request);
      if (failing) return {status:503,body:""};
      return {status:200,body:JSON.stringify({results:{bindings:[{
        game:{value:"http://www.wikidata.org/entity/Q1234"},name:{value:"Fixture"},
      }]}})};
    }},
    kinds:{items:()=>({items:[old]}),upsert:(_kind:string,items:unknown[])=>upserts.push(...items)},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  assert.deepEqual(scheduledCatalogue(),{});
  assert.equal(requests.length,0);
  const opening=requestCatalogue();
  assert.equal(opening.loading,true);
  assert.equal(opening.job,catalogueJobPath);
  assert.equal(requests.length,0);
  assert.deepEqual(scheduledCatalogue(),{job:catalogueJobPath});
  assert.ok(discoveryJob().continueInMs);
  assert.equal(requests.length,0);
  assert.deepEqual(upserts.shift(),{...old,fields:{catalogueSource:"folders"}});
  assert.ok(discoveryJob().continueInMs);
  assert.equal(requests.length,1);
  assert.equal(upserts.length,2);
  assert.equal(upserts[1].id,"wikidata-nes-Q1234");
  assert.equal(upserts[1].fields.catalogueSource,"wikidata");
  assert.ok(discoveryJob().continueInMs);
  assert.match(String((requests[1] as {body:string}).body),/Q183259/);

  const status=()=>JSON.parse(kv.get("integration.wikidata.status") || "{}");
  assert.equal(status().health,"loading");
  assert.equal(status().count,2);
  failing=true;
  assert.equal(discoveryJob().continueInMs,10000);
  assert.equal(status().health,"loading");
  assert.equal(status().count,2);
  assert.equal(discoveryJob().continueInMs,20000);
  assert.equal(status().health,"loading");
  assert.equal(discoveryJob().continueInMs,100);
  assert.equal(status().health,"error");
  assert.equal(status().count,2);
  assert.deepEqual(scheduledCatalogue(),{});
});
