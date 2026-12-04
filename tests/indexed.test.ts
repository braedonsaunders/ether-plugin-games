import assert from "node:assert/strict";
import {test} from "node:test";
import {resolveIndexed, selectFile} from "../src/indexed.ts";
import type {System} from "../src/systems.ts";

const snes: System = {
  id:"snes", label:"Super Nintendo", core:"snes9x",
  folders:["snes"], extensions:["sfc","smc"], players:2,buttons:[],
};

test("the release matcher accepts exact platform payloads and rejects ambiguous versions", () => {
  assert.deepEqual(selectFile([
    {path:"A Game (USA).nes"},
    {path:"A Game II (USA).sfc"},
    {path:"archive.rar",members:[{path:"Files/A Game (USA).sfc"}]},
  ],"A Game",snes), {file:"archive.rar",member:"Files/A Game (USA).sfc",filename:"A Game (USA).sfc"});
  assert.equal(selectFile([
    {path:"A Game (USA).sfc"},{path:"A Game (USA) (Rev 1).sfc"},
  ],"A Game",snes),undefined);
  assert.equal(selectFile([{path:"A Game (Beta).sfc"}],"A Game",snes),undefined);
  assert.equal(selectFile([{path:"A Game (Europe).sfc"},{path:"A Game (USA).sfc"}],"A Game",snes)?.filename,"A Game (USA).sfc");
  assert.equal(selectFile([
    {path:"A Game (USA, Australia).sfc"},{path:"A Game (Europe) (En,Fr,De).sfc"},
  ],"A Game",snes)?.filename,"A Game (USA, Australia).sfc");
});

test("a vetted Usenet selection requests the vault once and reuses the saved selection", t => {
  const calls:string[]=[];
  const store=new Map<string,string>();
  const replies:Record<string,object> = {
    indexer_search:{candidates:[{title:"A Game SNES",nzbRef:"search-ref",nzbUrl:"must-not-be-used"}]},
    nzb_request:{candidates:[{nzbRef:"vault-ref"}]},
    usenet_check:{candidates:[{usenetCheck:{available:true}}]},
    release_files:{candidates:[{files:[{path:"outer.rar",members:[{path:"A Game (USA).sfc"}]}]}]},
  };
  const original=Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:(key:string)=>store.get(key),put:(key:string,value:string)=>store.set(key,value)},
    sources:{resolve(request:{kind:string; nzbRef?:string; mediaKind?:string; candidate?:{nzbRef:string}}) {
      calls.push(request.kind);
      if (request.kind==="indexer_search") assert.equal(request.mediaKind,"games");
      if (request.kind==="nzb_request") assert.equal(request.nzbRef,"search-ref");
      if (request.kind==="usenet_check") assert.equal(request.nzbRef,"vault-ref");
      if (request.kind==="release_files") assert.deepEqual(request.candidate,{nzbRef:"vault-ref"});
      return replies[request.kind];
    }},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const selected=resolveIndexed("title","A Game",snes);
  assert.equal(selected?.release.nzbRef,"vault-ref");
  assert.equal(selected?.release.file,"outer.rar");
  assert.equal(selected?.release.member,"A Game (USA).sfc");
  assert.deepEqual(resolveIndexed("title","A Game",snes),selected);
  assert.deepEqual(calls,["indexer_search","nzb_request","usenet_check","release_files"]);
});

test("an exact archive can use a bounded extension selector if listing is unavailable", t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:()=>null,put(){}},
    sources:{resolve(request:any) {
      if (request.kind==="indexer_search") return {candidates:[{title:"A Game SNES",torrentRef:"opaque",cached:true}]};
      if (request.archiveFile) throw new Error("archive listing unavailable");
      return {candidates:[{files:[{path:"A Game (USA).zip"}]}]};
    }},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const result=resolveIndexed("title","A Game",snes);
  assert.equal(result?.release.file,"A Game (USA).zip");
  assert.deepEqual(result?.release.archiveMemberExtensions,["sfc","smc"]);
});

test("source fallback searches a platform pack and selects one exact 7z member", t => {
  const requests:any[] = [];
  const messages:string[] = [];
  const original=Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:()=>null,put(){}},
    log:(_level:string,message:string)=>messages.push(message),
    sources:{resolve(request:any) {
      requests.push(request);
      if (request.kind==="indexer_search") return {
        indexers:[{indexer:"Fixture",status:"answered",results:request.query.includes("No-Intro") ? 1 : 0}],
        candidates:request.query.includes("No-Intro")
          ? [{title:"Super Nintendo NoIntro Collection",indexer:"Fixture",torrentRef:"opaque",cached:true}] : [],
      };
      if (request.archiveFile) return {candidates:[{files:[
        {path:"Super Nintendo No-Intro.7z",members:[{path:"A Game II.sfc"},{path:"USA/A Game (USA).sfc"}]},
      ]}]};
      return {candidates:[{files:[{path:"Super Nintendo No-Intro.7z"}]}]};
    }},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const selected=resolveIndexed("title","A Game",snes);
  assert.equal(selected?.release.file,"Super Nintendo No-Intro.7z");
  assert.equal(selected?.release.member,"USA/A Game (USA).sfc");
  assert.deepEqual(requests.filter(request=>request.kind==="indexer_search").map(request=>request.query),["A Game","Super Nintendo No-Intro"]);
  assert(messages.some(message=>message.includes('"count":1')));
});

test("an exact title defers unknown files until scoped Play bytes", t => {
  const original=Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:()=>null,put(){}},
    sources:{resolve(request:any) {
      assert.equal(request.kind,"indexer_search");
      return {candidates:[
        {title:"A Game (USA).sfc",torrentRef:"opaque",indexer:"Fixture",size:512*1024},
      ]};
    }},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const selection = resolveIndexed("title","A Game",snes);
  assert.equal(selection?.release.file,undefined);
  assert.equal(selection?.release.fileSelector?.title,"a game");
  assert.deepEqual(selection?.release.fileSelector?.extensions,["sfc","smc"]);
});

test("a known-cached pack beats an uncached standalone with the exact title", t=>{
  const checked:string[]=[];
  const original=Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:()=>null,put(){}},
    sources:{resolve(request:any) {
      if (request.kind==="indexer_search") return {candidates:[
        {title:"A Game",torrentRef:"uncached",infoHash:"u"},
        {title:"Super Nintendo NoIntro Set",torrentRef:"cached",infoHash:"c"},
      ]};
      if (request.kind==="debrid_check") return {candidates:[{infoHash:"c",cached:true}]};
      checked.push(request.candidate.torrentRef);
      return {candidates:[{files:[
        {path:"A Game (Europe).sfc"},{path:"A Game (USA, Australia).sfc"},
      ]}]};
    }},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const result=resolveIndexed("title","A Game",snes);
  assert.equal(result?.release.torrentRef,"cached");
  assert.equal(result?.filename,"A Game (USA, Australia).sfc");
  assert.deepEqual(checked,["cached"]);
});

test("a failed ticket waits for a ready alternate without replacing the queued choice", t=>{
  const store=new Map<string,string>();
  let alternateReady = false;
  const original = Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:(key:string)=>store.get(key),put:(key:string,value:string)=>store.set(key,value)},
    sources:{resolve(request:any) {
      if (request.kind === "release_files") {
        assert(alternateReady);
        assert.equal(request.candidate.torrentRef,"second");
        return {candidates:[{cached:true,files:[{path:"A Game (USA).sfc"}]}]};
      }
      assert.equal(request.kind,"indexer_search");
      return {candidates:[{title:"A Game",torrentRef:"first",size:512*1024},{title:"A Game",torrentRef:"second",cached:alternateReady,size:512*1024}]};
    }},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const first=resolveIndexed("title","A Game",snes);
  assert.equal(first?.release.torrentRef,"first");
  assert.equal(resolveIndexed("title","A Game",snes,first?.release.candidateRef),undefined);
  assert.equal(resolveIndexed("title","A Game",snes)?.identity,first?.identity);

  alternateReady = true;
  const second=resolveIndexed("title","A Game",snes,first?.release.candidateRef);
  assert.equal(second?.release.torrentRef,"second");
  assert.notEqual(first?.identity,second?.identity);
  assert.equal(resolveIndexed("title","A Game",snes)?.identity,second?.identity);
});

test("an inspected pack with no target member cannot be saved as an unknown-file fallback", t=>{
  const title = "Donkey Kong Country 2: Diddy's Kong Quest";
  const standAlone = "Donkey Kong Country 2:Diddy\\'s Kong Quest";
  const pack = "FGC: Nintendo Game Boy Advance ROMs - No-Intro 2012-01-27";
  const original = Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:()=>null,put(){}},
    sources:{resolve(request:any) {
      if (request.kind === "indexer_search") return {candidates:[
        {title:standAlone,torrentRef:"uncached",size:4*1024*1024},
        {title:pack,torrentRef:"pack",cached:true},
      ]};
      assert.equal(request.candidate.torrentRef,"pack");
      return {candidates:[{files:[
        {path:"fgc-gba/roms/Donkey Kong Country (USA).zip",members:[
          {path:"Donkey Kong Country (USA).gba"},
        ]},
      ]}]};
    }},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const gba = {...snes,id:"gba",label:"Game Boy Advance",extensions:["gba"]};
  const selected = resolveIndexed("title",title,gba);
  assert.equal(selected?.release.torrentRef,"uncached");
  assert.deepEqual(selected?.release.fileSelector?.alternateTitles,["donkey kong country 2","donkey kong country 2 diddys kong quest"]);
  assert.equal(resolveIndexed("title",title,gba,selected?.release.candidateRef),undefined);
});

test("an indexer scene title may omit punctuation but still needs a verified platform file", t=>{
  const nds = {...snes,id:"nds",label:"Nintendo DS",extensions:["nds"]};
  const original = Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:()=>null,put(){}},
    sources:{resolve(request:any) {
      assert.equal(request.kind,"indexer_search");
      return {candidates:[
        {title:"Mario Vs Donkey Kong MiniLand Mayhem v1.2 USA MULTi3 NDS DSi-PUSSYCAT",torrentRef:"scene",size:12*1024*1024},
      ]};
    }},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const release = resolveIndexed("title","Mario vs. Donkey Kong: Mini-Land Mayhem!",nds);
  assert.equal(release?.release.torrentRef,"scene");
  assert.deepEqual(release?.release.fileSelector?.extensions,["nds"]);
  assert.deepEqual(release?.release.fileSelector?.alternateTitles,["mario vs donkey kong miniland mayhem"]);
  assert.equal(selectFile([{path:"Mario vs. Donkey Kong.nds"}],"Mario vs. Donkey Kong: Mini-Land Mayhem!",nds),undefined);
});

test("the rc.64 GBA pack selects the logged regional member with its subtitle omitted", () => {
  const file = "fgc-gba/roms/Donkey Kong Country 2 (USA, Australia).zip";
  const member = "Donkey Kong Country 2 (USA, Australia).gba";
  const gba = {...snes,id:"gba",label:"Game Boy Advance",extensions:["gba"]};
  assert.deepEqual(selectFile([
    {path:"fgc-gba/roms/Donkey Kong Country (USA).zip",members:[{path:"Donkey Kong Country (USA).gba"}]},
    {path:file,members:[{path:member}]},
  ],"Donkey Kong Country 2: Diddy's Kong Quest",gba), {file,member,filename:member});
});

test("the observed SNES collection cannot become an alternate for NES", t=>{
  const nes = {...snes,id:"nes",label:"Nintendo Entertainment System",extensions:["nes"]};
  const original = Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:()=>JSON.stringify({
      filename:"Donkey Kong 3.nes", identity:"stale", selectionVersion:2,
      release:{fileSelector:{title:"donkey kong 3"},torrentRef:"foreign"},
    }),put(){}},
    sources:{resolve(request:any) {
      if (request.kind==="release_files") {
        assert.equal(request.candidate.torrentRef,"nes");
        return {candidates:[{cached:true,files:[{path:"Donkey Kong 3 (USA).nes"}]}]};
      }
      assert.equal(request.kind,"indexer_search");
      return {candidates:[
        {title:"FGC: Super Nintendo Entertainment System ROMs - No-Intro 2012-01",torrentRef:"foreign",cached:true},
        {title:"FGC: Nintendo Entertainment System ROMs - No-Intro 2011-10-27",torrentRef:"nes",cached:true},
      ]};
    }},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const selected = resolveIndexed("title","Donkey Kong 3",nes);
  assert.equal(selected?.release.torrentRef,"nes");
  assert.equal(resolveIndexed("title","Donkey Kong 3",nes,selected?.release.candidateRef),undefined);
});

test("an uncached pack, an oversized individual release, and an unknown size cannot be queued", t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kv:{get:()=>null,put(){ throw new Error("An uncached unbounded candidate was selected"); }},
    sources:{resolve(request:any) {
      assert.equal(request.kind,"indexer_search");
      return {candidates:[
        {title:"No Intro Nintendo DS Decrypted ROMs 0001-6308",torrentRef:"pack",size:10*1024**3},
        {title:"A Game",torrentRef:"oversized",size:1024**3},
        {title:"A Game (ROM Set)",torrentRef:"small-pack",size:1024**2},
        {title:"A Game",torrentRef:"unknown"},
      ]};
    }},
  }});
  t.after(()=>{
    if (original) Object.defineProperty(globalThis,"ether",original);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  const nds={...snes,id:"nds",label:"Nintendo DS",extensions:["nds"]};
  assert.equal(resolveIndexed("title","A Game",nds),undefined);
});
