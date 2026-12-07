import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

const resolver=registerHooks({resolve(specifier, context, nextResolve){
  if (/^\.\.?\/[a-z-]+$/.test(specifier)) return nextResolve(specifier+".ts",context);
  return nextResolve(specifier,context);
}});
const {enrichmentJob,enrichmentJobPath,scheduledEnrichment} = await import("../src/enrichment.ts");
resolver.deregister();

test("turning IGDB on adds covers to titles imported before it", (t) => {
  const kv = new Map<string,string>();
  const secrets = new Map<string,string>();
  let settings:Record<string,unknown> = {};
  const stored = new Map<string,any>([
    ["platform-nes",{id:"platform-nes",level:"system",title:"NES"}],
    ["rom-a",{id:"rom-a",level:"game",title:"Fixture Quest",art:[{role:"backdrop",url:"platform"}],fields:{system:"NES",developer:"Kept"},hints:{system:"nes",sha1:"a"}}],
    ["homebrew-b",{id:"homebrew-b",level:"game",title:"Homebrew",art:[{role:"poster",url:"own"}],hints:{system:"nes",source:"homebrew"}}],
    ["wikidata-nes-Q1",{id:"wikidata-nes-Q1",level:"game",title:"Catalogue Hero",summary:"From Wikidata",art:[{role:"backdrop",url:"platform"}],fields:{system:"NES"},hints:{system:"nes",source:"indexed"}}],
  ]);
  kv.set("scan/rom-a",JSON.stringify({title:"Fixture Quest",info:{summary:"",fields:{}},system:"nes",sha1:"a"}));
  const requests:any[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:(key:string)=>kv.get(key),put:(key:string,value:string)=>kv.set(key,value),delete:(key:string)=>kv.delete(key)},
    secret:{get:(key:string)=>{ if (!secrets.has(key)) throw new Error(`secret ${key} is not saved`); return secrets.get(key); },set:(key:string,value:string)=>secrets.set(key,value),delete:(key:string)=>secrets.delete(key)},
    settings:{get:()=>settings},
    http:{fetch:(request:any)=>{
      requests.push(request);
      if (request.url.includes("oauth2")) return {status:200,body:JSON.stringify({access_token:"token",expires_in:3600})};
      const name = /search "([^"]+)"/.exec(request.body)?.[1] ?? /name = \("([^"]+)"/.exec(request.body)?.[1];
      return {status:200,body:JSON.stringify([{name,summary:"From IGDB",cover:{image_id:"abc"+requests.length}}])};
    }},
    kinds:{
      items:(_kind:string,cursor:string,limit:number)=>{
        const ids=[...stored.keys()].sort();
        const start=cursor ? ids.indexOf(cursor) : 0;
        const page=ids.slice(start,start+limit);
        return {items:page.map(id=>stored.get(id)),nextCursor:ids[start+limit]};
      },
      upsert:(_kind:string,items:any[])=>items.forEach(item=>stored.set(item.id,item)),
    },
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });

  assert.deepEqual(scheduledEnrichment(),{});
  assert.deepEqual(scheduledEnrichment(),{});
  settings={"integration.igdb.enabled":true};
  secrets.set("igdbClientId","id");
  secrets.set("igdbClientSecret","secret");
  assert.deepEqual(scheduledEnrichment(),{job:enrichmentJobPath});
  let step:any;
  for (let guard=0; guard<10 && !step?.done; guard++) step=enrichmentJob();
  assert.equal(step.done,true);

  const rom=stored.get("rom-a");
  assert.ok(rom.art.some((art:any)=>art.role==="poster" && art.url.includes("images.igdb.com")));
  assert.equal(rom.summary,"From IGDB");
  assert.equal(rom.fields.developer,"Kept");
  assert.ok(JSON.parse(kv.get("scan/rom-a")!).info.art.some((art:any)=>art.role==="poster"));
  const catalogue=stored.get("wikidata-nes-Q1");
  assert.ok(catalogue.art.some((art:any)=>art.role==="poster"));
  assert.deepEqual(stored.get("homebrew-b").art,[{role:"poster",url:"own"}]);
  assert.deepEqual(scheduledEnrichment(),{});

  const before=requests.length;
  secrets.set("igdbClientSecret","corrected");
  assert.deepEqual(scheduledEnrichment(),{job:enrichmentJobPath});
  for (let guard=0, step:any; guard<10 && !step?.done; guard++) step=enrichmentJob();
  assert.equal(requests.length,before,"titles that already have covers are not fetched again");
});
