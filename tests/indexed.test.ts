import assert from "node:assert/strict";
import {test} from "node:test";
import {resolveIndexed, selectFile, selectSingleZIP} from "../src/indexed.ts";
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
    {path:"A Game (USA).sfc"},{path:"A Game (Europe).sfc"},
  ],"A Game",snes),undefined);
  assert.equal(selectFile([{path:"A Game (Beta).sfc"}],"A Game",snes),undefined);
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

test("debrid can use an exact-title ZIP when the provider omits its internal listing", () => {
  assert.deepEqual(selectSingleZIP([
    {path:"Other Title.zip"}, {path:"A Game II.zip"}, {path:"A Game (USA).zip"},
  ],"A Game",snes), {
    file:"A Game (USA).zip",filename:"A Game (USA).sfc",zipMemberExtension:"sfc",
  });
  assert.equal(selectSingleZIP([
    {path:"A Game (Europe).zip"}, {path:"A Game (USA).zip"},
  ],"A Game",snes),undefined);
});
