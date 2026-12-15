import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

const resolver = registerHooks({resolve(specifier, context, nextResolve) {
  if (/^\.\.?\/[a-z-]+$/.test(specifier)) return nextResolve(specifier+".ts",context);
  return nextResolve(specifier,context);
}});
const {handle} = await import("../src/plugin.ts");
const {parseSearchTarget, candidateIDs, articleIRI, lookupPattern, platformIDs} = await import("../src/search.ts");
resolver.deregister();

test("links and ids that name a title are recognised", ()=>{
  const wd = {wikidata:"Q12345"};
  assert.deepEqual(parseSearchTarget("Q12345"),wd);
  assert.deepEqual(parseSearchTarget(" q12345 "),wd);
  assert.deepEqual(parseSearchTarget("https://www.wikidata.org/wiki/Q12345"),wd);
  assert.deepEqual(parseSearchTarget("http://www.wikidata.org/entity/Q12345"),wd);
  assert.deepEqual(parseSearchTarget("wikidata.org/wiki/Q12345?uselang=en#P400"),wd);
  assert.deepEqual(parseSearchTarget("https://m.wikidata.org/wiki/Q12345"),wd);
  assert.deepEqual(parseSearchTarget("https://www.wikidata.org/wiki/Special:EntityPage/Q12345"),wd);
  assert.deepEqual(parseSearchTarget("https://hh.gbdev.io/game/tuff"),{ids:["homebrew-tuff"]});
  assert.deepEqual(parseSearchTarget("hh.gbdev.io/game/rex-runner-gb/"),{ids:["homebrew-rex-runner-gb"]});
  assert.deepEqual(parseSearchTarget("https://hh3.gbdev.io/game/gbc_card_game?x=1"),{ids:["homebrew-gbc_card_game"]});
  for (const id of ["platform-gba","rom-0123456789abcdef","wikidata-nes-Q12345","homebrew-tuff"]) {
    assert.deepEqual(parseSearchTarget(id),{ids:[id]});
  }
  for (const query of [
    "", "Q0", "Q", "Tetris", "Super Mario", "PlayStation 2", "sega", "nintendo", "Q12345 Tetris", "rom-xyz", "wikidata-nes-12345",
    "https://www.wikidata.org/wiki/P400", "https://www.wikidata.org/wiki/Q12345/extra",
    "https://evil.example/wiki/Q12345", "https://wikidata.org.evil.example/wiki/Q12345",
    "https://hh.gbdev.io/games", "https://hh.gbdev.io/game/../x", "https://hh.gbdev.io/game/a%2Fb",
  ]) assert.equal(parseSearchTarget(query),undefined,query);
});

test("a bare Wikidata id is looked up on every platform", ()=>{
  const ids = candidateIDs({wikidata:"Q7"});
  assert(ids.includes("wikidata-nes-Q7") && ids.includes("wikidata-gba-Q7") && ids.includes("wikidata-mame2003plus-Q7"));
});

test("platform names and short names name the platform", ()=>{
  assert.deepEqual(platformIDs("SNES"),["platform-snes"]);
  assert.deepEqual(platformIDs("Super Nintendo"),["platform-snes"]);
  assert.deepEqual(platformIDs("super famicom"),["platform-snes"]);
  assert.deepEqual(platformIDs("GBA"),["platform-gba"]);
  assert.deepEqual(platformIDs("Game Boy Advance games"),["platform-gba"]);
  assert.deepEqual(platformIDs("PS1"),["platform-ps1"]);
  assert.deepEqual(platformIDs("PSX"),["platform-ps1"]);
  assert.deepEqual(platformIDs("PlayStation"),["platform-ps1"]);
  assert.deepEqual(platformIDs("Mega Drive"),["platform-md"]);
  assert.deepEqual(platformIDs("Sega Genesis"),["platform-md"]);
  assert.deepEqual(platformIDs("Sega Genesis / Mega Drive"),["platform-md"]);
  assert.deepEqual(platformIDs("TurboGrafx-16"),["platform-pce"]);
  assert.deepEqual(platformIDs("Neo Geo Pocket Color"),["platform-ngp"]);
  assert.deepEqual(platformIDs("arcade"),["platform-arcade","platform-mame2003plus"]);
  assert.deepEqual(platformIDs("MAME"),["platform-mame2003plus"]);
  assert.deepEqual(parseSearchTarget("Game Boy Color"),{ids:["platform-gbc"]});
  for (const query of ["Super Mario Land","Game Boy Camera","PlayStation 2","Nintendo"]) assert.deepEqual(platformIDs(query),[],query);
});

test("Wikipedia, IGDB, MobyGames, RAWG and GameFAQs links are read through Wikidata", ()=>{
  const article = (article:string) => ({lookup:{article}});
  assert.deepEqual(parseSearchTarget("https://en.wikipedia.org/wiki/Super_Mario_Bros."),article("https://en.wikipedia.org/wiki/Super_Mario_Bros."));
  assert.deepEqual(parseSearchTarget("en.m.wikipedia.org/wiki/Kirby's_Adventure#Plot"),article("https://en.wikipedia.org/wiki/Kirby%27s_Adventure"));
  assert.deepEqual(parseSearchTarget("https://en.wikipedia.org/wiki/Mario_%26_Luigi:_Superstar_Saga"),article("https://en.wikipedia.org/wiki/Mario_%26_Luigi:_Superstar_Saga"));
  assert.deepEqual(parseSearchTarget("https://en.wikipedia.org/wiki/The%20Legend%20of%20Zelda:%20A%20Link%20to%20the%20Past"),article("https://en.wikipedia.org/wiki/The_Legend_of_Zelda:_A_Link_to_the_Past"));
  assert.deepEqual(parseSearchTarget("https://ja.wikipedia.org/wiki/%E3%82%B9%E3%83%BC%E3%83%91%E3%83%BC%E3%83%9E%E3%83%AA%E3%82%AA%E3%83%96%E3%83%A9%E3%82%B6%E3%83%BC%E3%82%BA"),
    article("https://ja.wikipedia.org/wiki/%E3%82%B9%E3%83%BC%E3%83%91%E3%83%BC%E3%83%9E%E3%83%AA%E3%82%AA%E3%83%96%E3%83%A9%E3%82%B6%E3%83%BC%E3%82%BA"));
  assert.equal(articleIRI("en.wikipedia.org","final fantasy VI"),"https://en.wikipedia.org/wiki/Final_fantasy_VI");
  assert.equal(articleIRI("en.wikipedia.org","Ys I & II (game)"),"https://en.wikipedia.org/wiki/Ys_I_%26_II_(game)");
  assert.deepEqual(parseSearchTarget("https://www.igdb.com/games/super-mario-bros"),{lookup:{property:"P5794",value:"super-mario-bros"}});
  assert.deepEqual(parseSearchTarget("https://www.mobygames.com/game/7298/super-mario-bros/"),{lookup:{property:"P11688",value:"7298"}});
  assert.deepEqual(parseSearchTarget("http://www.mobygames.com/game/nes/super-mario-bros"),{lookup:{property:"P1933",value:"super-mario-bros"}});
  assert.deepEqual(parseSearchTarget("https://rawg.io/games/super-mario-bros"),{lookup:{property:"P9968",value:"super-mario-bros"}});
  assert.deepEqual(parseSearchTarget("https://gamefaqs.gamespot.com/nes/578277-super-mario-bros/faqs"),{lookup:{property:"P4769",value:"578277"}});
  for (const query of [
    "https://en.wikipedia.org/", "https://en.wikipedia.org/wiki/", "https://en.wikipedia.org/w/index.php?title=Tetris",
    "https://en.wikipedia.org/wiki/A%3Cb%3E", "https://wikipedia.org.evil.example/wiki/Tetris",
    "https://www.igdb.com/games/", "https://www.igdb.com/companies/nintendo", "https://rawg.io/games/3498",
    "https://www.mobygames.com/company/1/", "https://gamefaqs.gamespot.com/nes/",
  ]) assert.equal(parseSearchTarget(query),undefined,query);
  assert.equal(lookupPattern({article:"https://en.wikipedia.org/wiki/Tetris"}),"<https://en.wikipedia.org/wiki/Tetris> schema:about ?item .");
  assert.equal(lookupPattern({property:"P5794",value:"tetris"}),'?item wdt:P5794 "tetris" .');
});

test("a SHA-1 names a scanned ROM", ()=>{
  const hash = "0123456789abcdef0123456789abcdef01234567";
  assert.deepEqual(parseSearchTarget(hash.toUpperCase()),{sha1:hash});
  assert.deepEqual(parseSearchTarget("SHA1: "+hash),{sha1:hash});
  assert.deepEqual(parseSearchTarget("sha-1:"+hash),{sha1:hash});
  assert.equal(parseSearchTarget(hash.slice(1)),undefined);
});

function withStore(t:any, rows:any[], extra:{kv?:Record<string,string>; settings?:Record<string,unknown>; fetch?:(req:any)=>any} = {}) {
  const items = new Map(rows.map(item=>[item.id,item]));
  const cursors:string[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    kinds:{
      items:(_kind:string,cursor:string,limit:number)=>{
        cursors.push(cursor);
        const ids = [...items.keys()].sort().filter(id=>id>cursor);
        return {items:ids.slice(0,limit).map(id=>items.get(id)),nextCursor:ids.length>limit ? ids[limit-1] : ""};
      },
      upsert:()=>{ throw new Error("search must not write"); },
    },
    http:{fetch:extra.fetch || (()=>{ throw new Error("search must not make requests"); })},
    kv:{get:(key:string)=>extra.kv?.[key] ?? null},
    settings:{get:()=>extra.settings || {}},
  }});
  t.after(()=>{
    if (previous) Object.defineProperty(globalThis,"ether",previous);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  return cursors;
}

const game = (id:string,parentId:string) => ({id,level:"game",parentId,title:id});
const store = [
  {id:"platform-nes",level:"system",title:"NES"},
  game("wikidata-nes-Q1","platform-nes"),
  game("wikidata-nes-Q12","platform-nes"),
  game("wikidata-nes-Q123","platform-nes"),
  game("wikidata-nes-Q124","platform-nes"),
  game("wikidata-snes-Q123","platform-snes"),
  game("homebrew-tuff","platform-gb"),
  game("homebrew-tuff2","platform-gb"),
  game("rom-0123456789abcdef","platform-nes"),
];
const search = (query:string, limit?:number) => handle({path:"/ether/v1/kinds/games/search",body:{query,limit}}).body.items.map((item:any)=>item.id);

test("search answers with the exact stored title", t=>{
  withStore(t,store);
  assert.deepEqual(search("https://www.wikidata.org/wiki/Q123"),["wikidata-nes-Q123","wikidata-snes-Q123"]);
  assert.deepEqual(search("Q12"),["wikidata-nes-Q12"]);
  assert.deepEqual(search("https://www.wikidata.org/entity/Q1"),["wikidata-nes-Q1"]);
  assert.deepEqual(search("Q123",1),["wikidata-nes-Q123"]);
  assert.deepEqual(search("https://hh.gbdev.io/game/tuff"),["homebrew-tuff"]);
  assert.deepEqual(search("homebrew-tuff2"),["homebrew-tuff2"]);
  assert.deepEqual(search("rom-0123456789abcdef"),["rom-0123456789abcdef"]);
  assert.deepEqual(search("platform-nes"),["platform-nes"]);
  assert.deepEqual(search("Q125"),[]);
  assert.deepEqual(search("homebrew-tuf"),[]);
  assert.deepEqual(search("Tetris"),[]);
  assert.deepEqual(search("wikidata-gb-Q123"),[]);
});

test("item detail reads the stored title", t=>{
  withStore(t,store);
  const detail = (id:string) => handle({path:"/ether/v1/kinds/games/items/"+encodeURIComponent(id)});
  assert.equal(detail("wikidata-nes-Q12").body.id,"wikidata-nes-Q12");
  assert.equal(detail("homebrew-tuff").body.id,"homebrew-tuff");
  assert.equal(detail("homebrew-tu").status,404);
  assert.equal(detail("").status,404);
  assert.equal(detail("%E0%A4%A").status,404);
});

const platformStore = [
  ...store,
  {id:"platform-snes",level:"system",title:"Super Nintendo"},
  {id:"platform-arcade",level:"system",title:"Arcade (FinalBurn Neo)"},
  {id:"platform-mame2003plus",level:"system",title:"Arcade (MAME 2003-Plus)"},
];

test("a platform's name finds the stored platform", t=>{
  withStore(t,platformStore);
  assert.deepEqual(search("SNES"),["platform-snes"]);
  assert.deepEqual(search("Super Famicom"),["platform-snes"]);
  assert.deepEqual(search("NES"),["platform-nes"]);
  assert.deepEqual(search("Famicom"),["platform-nes"]);
  assert.deepEqual(search("arcade games"),["platform-arcade","platform-mame2003plus"]);
  assert.deepEqual(search("GBA"),[]);
});

test("a platform's Wikidata item finds the platform", t=>{
  withStore(t,platformStore);
  assert.deepEqual(search("Q183259"),["platform-snes"]);
  assert.deepEqual(search("https://www.wikidata.org/wiki/Q172742"),["platform-nes"]);
});

const sparql = (ids:string[]) => ({status:200,body:JSON.stringify({results:{bindings:ids.map(id=>({item:{type:"uri",value:"http://www.wikidata.org/entity/"+id}}))}})});

test("a Wikipedia or game-site link asks Wikidata once, then answers with stored titles", t=>{
  const requests:any[] = [];
  withStore(t,platformStore,{fetch:req=>{ requests.push(req); return sparql(["Q123","Q183259"]); }});
  assert.deepEqual(search("https://en.wikipedia.org/wiki/Some_Game"),["wikidata-nes-Q123","wikidata-snes-Q123","platform-snes"]);
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,"https://query.wikidata.org/sparql");
  assert.equal(requests[0].method,"POST");
  assert(requests[0].timeoutMs <= 2000);
  const query = decodeURIComponent(requests[0].body.slice("query=".length));
  assert.match(query,/<https:\/\/en\.wikipedia\.org\/wiki\/Some_Game> schema:about \?item/);
  assert.deepEqual(search("https://www.igdb.com/games/some-game",2),["wikidata-nes-Q123","wikidata-snes-Q123"]);
  assert.match(decodeURIComponent(requests[1].body),/wdt:P5794 "some-game"/);
});

test("a link lookup answers nothing when Wikidata fails, finds nothing, or is turned off", t=>{
  let answer:any = {status:500,body:""};
  let calls = 0;
  withStore(t,store,{fetch:()=>{ calls++; if (answer instanceof Error) throw answer; return answer; }});
  assert.deepEqual(search("https://en.wikipedia.org/wiki/Some_Game"),[]);
  answer = new Error("timeout");
  assert.deepEqual(search("https://en.wikipedia.org/wiki/Some_Game"),[]);
  answer = {status:200,body:"not json"};
  assert.deepEqual(search("https://en.wikipedia.org/wiki/Some_Game"),[]);
  answer = sparql(["Q999"]);
  assert.deepEqual(search("https://en.wikipedia.org/wiki/Some_Game"),[]);
  assert.equal(calls,4);
});

test("Wikidata is not asked when its catalogue is turned off", t=>{
  withStore(t,store,{settings:{"integration.wikidata.enabled":false}});
  assert.deepEqual(search("https://en.wikipedia.org/wiki/Some_Game"),[]);
  assert.deepEqual(search("Q123"),["wikidata-nes-Q123","wikidata-snes-Q123"]);
});

test("a SHA-1 finds the scanned ROM it was indexed under", t=>{
  const hash = "0123456789abcdef0123456789abcdef01234567";
  withStore(t,store,{kv:{["sha1/"+hash]:"rom-0123456789abcdef",["sha1/"+"f".repeat(40)]:"rom-ffffffffffffffff"}});
  assert.deepEqual(search(hash.toUpperCase()),["rom-0123456789abcdef"]);
  assert.deepEqual(search("f".repeat(40)),[]);
  assert.deepEqual(search("e".repeat(40)),[]);
});

test("a folder scan indexes each ROM's SHA-1 and drops it with the ROM", t=>{
  const kv = new Map<string,string>();
  const items = new Map<string,any>();
  let files = [{name:"Demo.sfc",size:1024},{name:"Other.sfc",size:1024}];
  const sha1 = (path:string) => (path.includes("Demo") ? "a" : "b").repeat(40).toUpperCase();
  const previous = Object.getOwnPropertyDescriptor(globalThis,"ether");
  Object.defineProperty(globalThis,"ether",{configurable:true,value:{
    settings:{get:()=>({})},
    folders:{roots:()=>["/fixture"],list:()=>({entries:[...files]}),hash:(_root:string,path:string)=>({sha1:sha1(path),size:1024,modTime:1})},
    kv:{get:(key:string)=>kv.get(key) ?? null,put:(key:string,value:string)=>void kv.set(key,value),delete:(key:string)=>void kv.delete(key)},
    kinds:{
      upsert:(_kind:string,rows:any[])=>{ for (const item of rows) items.set(item.id,item); },
      delete:(_kind:string,ids:string[])=>{ for (const id of ids) items.delete(id); },
      items:(_kind:string,cursor:string,limit:number)=>{
        const rows = [...items.keys()].sort().filter(id=>id>cursor);
        return {items:rows.slice(0,limit).map(id=>items.get(id)),nextCursor:rows.length>limit ? rows[limit-1] : ""};
      },
    },
    http:{fetch:()=>{ throw new Error("no requests"); }},
  }});
  t.after(()=>{
    if (previous) Object.defineProperty(globalThis,"ether",previous);
    else Reflect.deleteProperty(globalThis,"ether");
  });
  // Each scan has its own id, the time it started.
  const realNow = Date.now;
  let tick = 1_800_000_000_000;
  Date.now = () => tick++;
  t.after(()=>{ Date.now = realNow; });
  const scan = () => {
    let step = handle({path:"/ether/job/scan"}).body;
    for (let index=0;index<20 && !step.done;index++) {
      assert.equal(step.failed,undefined);
      step = handle({path:"/ether/job/scan",body:{continuation:step.continuation}}).body;
    }
    assert(step.done);
  };
  const find = (hash:string) => handle({path:"/ether/v1/kinds/games/search",body:{query:hash}}).body.items.map((item:any)=>item.title);
  scan();
  assert.deepEqual(find("a".repeat(40)),["Demo"]);
  assert.deepEqual(find("sha1: "+"B".repeat(40)),["Other"]);
  files = [files[0]];
  scan();
  assert.deepEqual(find("a".repeat(40)),["Demo"]);
  assert.deepEqual(find("b".repeat(40)),[]);
  assert.equal(kv.has("sha1/"+"b".repeat(40)),false);
});
