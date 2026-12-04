import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

const resolver = registerHooks({resolve(specifier, context, nextResolve) {
  if (/^\.\.?\/[a-z-]+$/.test(specifier)) return nextResolve(specifier+".ts",context);
  return nextResolve(specifier,context);
}});
const {handle} = await import("../src/plugin.ts");
resolver.deregister();

test("a small folder scan reports progress and prunes only the folder inventory", t=>{
  const cached = new Map([["discovery/platform-gb","1"]]);
  const items = new Map([
    ["platform-gb",{id:"platform-gb",level:"system"}],
    ["platform-gbc",{id:"platform-gbc",level:"system"}],
    ["rom-old",{id:"rom-old",level:"game",parentId:"platform-gbc"}],
    ...Array.from({length:400},(_,index)=>{
      const id = "wikidata-"+index;
      return [id,{id,level:"game",parentId:"platform-gb"}] as const;
    }),
  ]);
  const cursors:string[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    settings:{get:()=>({})},
    folders:{
      roots:()=>["/fixture"],
      list:()=>({entries:[{name:".licenses",dir:true},{name:"Demo.sfc",size:1024},{name:"SaveTest.z64",size:1024}]}),
      hash:(_root:string,path:string)=>({sha1:path,size:1024,modTime:1}),
    },
    kv:{get:(key:string)=>cached.get(key),put:(key:string,value:string)=>cached.set(key,value),delete:(key:string)=>cached.delete(key)},
    kinds:{
      upsert:(_kind:string,rows:any[])=>{ for (const item of rows) items.set(item.id,item); },
      delete:(_kind:string,ids:string[])=>{ for (const id of ids) items.delete(id); },
      items:(_kind:string,cursor:string,limit:number)=>{
        cursors.push(cursor);
        const rows = [...items.keys()].sort().filter(id=>id>cursor);
        return {items:rows.slice(0,limit).map(id=>items.get(id)),nextCursor:rows.length>limit ? rows[limit-1] : ""};
      },
    },
  }});
  t.after(()=>{
    if (previous) Object.defineProperty(globalThis,"ether",previous);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const start = handle({path:"/ether/action/scan"}).body;
  assert.deepEqual(start,{job:"/ether/job/scan",label:"$t:scan"});
  let step = handle({path:start.job}).body;
  assert.equal(step.progress,"Reading ROM folders.");
  assert.equal(items.has("platform-n64"),false);
  for (let index=0;index<10 && !step.done;index++) {
    assert.equal(step.failed,undefined);
    step = handle({path:start.job,body:{continuation:step.continuation}}).body;
  }
  assert.deepEqual(step,{done:true,progress:"Scanned 2 ROMs."});
  assert.deepEqual(cursors,["rom-","platform-"]);
  assert(items.has("platform-gb") && items.has("platform-n64") && items.has("platform-snes"));
  assert(items.has("wikidata-399"));
  assert(!items.has("rom-old") && !items.has("platform-gbc"));
});
