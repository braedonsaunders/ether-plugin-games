import {platforms, wikidataUserAgent} from "./discovery";
import {systems} from "./systems";
import {serviceEnabled} from "./integrations";

// Ether calls /search on a viewer's search of three or more characters and
// stores what comes back. Every title the plugin knows is already in Ether's
// store (it is a push kind), and Ether's own search matches stored titles
// (and the developer, a declared search field). This answers what a title
// search can't: a platform's short name ("SNES", "PS1"), a Wikidata,
// Wikipedia, IGDB, MobyGames, RAWG, GameFAQs or Homebrew Hub link, a bare
// Q-id, a scanned ROM's SHA-1, or the plugin's own ids. It only answers with
// stored items and writes nothing. Links other than Wikidata and Homebrew Hub
// are read through one Wikidata query, when the Wikidata catalogue is on.

/** A Wikidata statement or Wikipedia article that names a Wikidata item. */
export type Lookup =
  | {property:string; value:string}
  | {article:string};

export type SearchTarget =
  | {ids:string[]}
  | {wikidata:string}
  | {sha1:string}
  | {lookup:Lookup};

const qid = /^Q[1-9][0-9]{0,11}$/;
const slug = /^[a-zA-Z0-9_-]{1,90}$/;
const ownID = /^(?:platform-[a-z0-9]{1,40}|rom-[0-9a-f]{16}|wikidata-[a-z0-9]{1,40}-Q[1-9][0-9]{0,11}|homebrew-[a-zA-Z0-9_-]{1,90})$/;

/** The index from a scanned ROM's SHA-1 to its id, written by folder scans. */
export const sha1Key = (sha1:string) => "sha1/"+sha1.toLowerCase();

// Names people use for each platform, besides its label, its id and its
// folder names. Matched against the whole query only.
const platformNames:Record<string,string[]> = {
  nes:["famicom","family computer","nintendo entertainment system"],
  snes:["super nintendo entertainment system","super famicom","super nes"],
  gb:["game boy","nintendo game boy","dmg"],
  gbc:["game boy color","game boy colour","gameboy colour","cgb"],
  gba:["game boy advance","agb"],
  n64:["nintendo 64"],
  nds:["nintendo ds"],
  md:["sega genesis","genesis","mega drive","sega mega drive"],
  sms:["master system","sega master system"],
  gg:["game gear","sega game gear"],
  ps1:["playstation","playstation 1","sony playstation","psone","ps one"],
  pce:["pc engine","turbografx 16","turbografx","tg 16"],
  pcecd:["pc engine cd","pc engine cd rom","turbografx cd","pce cd"],
  atari2600:["atari 2600","atari vcs","vcs"],
  atari5200:["atari 5200"],
  atari7800:["atari 7800"],
  lynx:["atari lynx","lynx"],
  arcade:["arcade","finalburn neo","final burn neo","neo geo"],
  mame2003plus:["arcade","mame","mame 2003","mame 2003 plus"],
  vb:["virtual boy"],
  ngp:["neo geo pocket","neo geo pocket color","neo geo pocket colour"],
  ws:["wonderswan","wonderswan color","wonderswan colour"],
  jaguar:["atari jaguar","jaguar"],
};

const nameKey = (text:string) => text.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g,"");

const platformIndex = (() => {
  const index = new Map<string,string[]>();
  for (const system of systems) {
    for (const name of [system.id,system.label,...system.folders,...(platformNames[system.id] || [])]) {
      const key = nameKey(name);
      if (!key) continue;
      const ids = index.get(key) || [];
      if (!ids.includes("platform-"+system.id)) ids.push("platform-"+system.id);
      index.set(key,ids);
    }
  }
  return index;
})();

/** The platform ids a whole query names ("SNES", "Game Boy Advance games"). */
export function platformIDs(query:string):string[] {
  const text = query.trim().replace(/\s+(?:games?|roms?|consoles?|systems?|platforms?)$/i,"");
  return platformIndex.get(nameKey(text)) || [];
}

function link(query:string):{host:string; path:string}|undefined {
  const match = /^(?:https?:\/\/)?([^/?#\s]+)(\/[^?#\s]*)?(?:[?#]\S*)?$/i.exec(query);
  if (!match) return undefined;
  try { return {host:match[1].toLowerCase(),path:decodeURIComponent(match[2] || "/")}; } catch { return undefined; }
}

// Links whose page names a Wikidata external id: the host, the path, and the
// property its value is stored under.
const idLinks:Array<{host:RegExp; read:(path:string)=>Lookup|undefined}> = [
  {host:/^(?:www\.)?igdb\.com$/, read:path=>{
    const value = /^\/games\/([a-z0-9-]{1,200})\/?$/.exec(path)?.[1];
    return value ? {property:"P5794",value} : undefined;
  }},
  {host:/^(?:www\.)?mobygames\.com$/, read:path=>{
    // Today's links start with the number; older ones were a slug, sometimes after the platform.
    const numbered = /^\/game\/([1-9][0-9]{0,9})(?:\/[^/]*)?\/?$/.exec(path)?.[1];
    if (numbered) return {property:"P11688",value:numbered};
    const old = /^\/game\/(?:[a-z0-9-]{1,40}\/)?([a-z0-9][a-z0-9_-]{0,200})\/?$/.exec(path)?.[1];
    return old ? {property:"P1933",value:old} : undefined;
  }},
  {host:/^(?:www\.)?rawg\.io$/, read:path=>{
    const value = /^\/games\/([a-z0-9-]{1,200})\/?$/.exec(path)?.[1];
    return value && !/^[0-9]+$/.test(value) ? {property:"P9968",value} : undefined;
  }},
  {host:/^(?:www\.)?gamefaqs(?:\.gamespot)?\.com$/, read:path=>{
    const value = /^\/[a-z0-9-]{1,40}\/([1-9][0-9]{0,9})-[^/]*(?:\/.*)?$/.exec(path)?.[1];
    return value ? {property:"P4769",value} : undefined;
  }},
];

/**
 * A Wikipedia article's address as Wikidata stores it: the title with
 * underscores, percent-encoded the way MediaWiki writes links.
 */
export function articleIRI(host:string,title:string):string|undefined {
  const name = title.replace(/_/g," ").trim().replace(/\s+/g,"_");
  if (!name || name.length > 255 || /[\u0000-\u001f\u007f<>[\]{}|#]/.test(name)) return undefined;
  const first = name.charAt(0).toUpperCase()+name.slice(1);
  return `https://${host}/wiki/`+encodeURIComponent(first).replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/%(?:21|2A|28|29|3B|40|24|2C|2F|3A)/g,code=>decodeURIComponent(code));
}

/**
 * Reads a query that names a title or platform: the plugin's ids
 * (`platform-<system>`, `rom-<hash>`, `wikidata-<system>-Q<n>`,
 * `homebrew-<slug>`), a platform's name or short name (`SNES`, `PS1`), a
 * Wikidata item (`Q<n>`, `wikidata.org/wiki/Q<n>`, `/entity/Q<n>`,
 * `/wiki/Special:EntityPage/Q<n>`), a Homebrew Hub game
 * (`hh.gbdev.io/game/<slug>`), a Wikipedia article, an IGDB, MobyGames,
 * RAWG or GameFAQs game page, or a ROM's SHA-1.
 */
export function parseSearchTarget(query:string):SearchTarget|undefined {
  const text = String(query||"").trim();
  if (!text || text.length > 300) return undefined;
  if (ownID.test(text)) return {ids:[text]};
  if (/^q[1-9][0-9]{0,11}$/i.test(text)) return {wikidata:text.toUpperCase()};
  const sha1 = /^(?:sha-?1[:\s]\s*)?([0-9a-f]{40})$/i.exec(text)?.[1];
  if (sha1) return {sha1:sha1.toLowerCase()};
  const platform = platformIDs(text);
  if (platform.length) return {ids:platform};
  const url = link(text);
  if (!url || !url.host.includes(".")) return undefined;
  if (/^(?:www\.|m\.)?wikidata\.org$/.test(url.host)) {
    const id = /^\/(?:wiki\/(?:Special:EntityPage\/)?|entity\/)(Q[1-9][0-9]{0,11})\/?$/i.exec(url.path)?.[1]?.toUpperCase();
    return id && qid.test(id) ? {wikidata:id} : undefined;
  }
  if (/^(?:www\.)?hh[0-9]*\.gbdev\.io$/.test(url.host)) {
    const name = /^\/game\/([^/]+)\/?$/.exec(url.path)?.[1];
    return name && slug.test(name) ? {ids:["homebrew-"+name]} : undefined;
  }
  const wiki = /^([a-z][a-z0-9-]{1,30})(?:\.m)?\.wikipedia\.org$/.exec(url.host)?.[1];
  if (wiki) {
    const title = /^\/wiki\/(.+)$/.exec(url.path)?.[1];
    const article = title && articleIRI(wiki+".wikipedia.org",title);
    return article ? {lookup:{article}} : undefined;
  }
  for (const site of idLinks) {
    if (!site.host.test(url.host)) continue;
    const lookup = site.read(url.path);
    return lookup ? {lookup} : undefined;
  }
  return undefined;
}

/** The ids a Wikidata item could be stored under: its platform, then its game on each platform. */
export function wikidataIDs(id:string):string[] {
  const systemIDs = Object.keys(platforms);
  return [
    ...systemIDs.filter(system=>platforms[system].includes(id)).map(system=>"platform-"+system),
    ...systemIDs.map(system=>`wikidata-${system}-${id}`),
  ];
}

/** The ids a target could be stored under, in the order they're answered. */
export function candidateIDs(target:SearchTarget):string[] {
  if ("ids" in target) return target.ids;
  if ("wikidata" in target) return wikidataIDs(target.wikidata);
  if ("sha1" in target) {
    const id = ether.kv.get(sha1Key(target.sha1));
    return typeof id === "string" && id.startsWith("rom-") ? [id] : [];
  }
  return [...new Set(lookUp(target.lookup).flatMap(wikidataIDs))];
}

function wikidataEnabled() {
  try { return serviceEnabled(ether.settings.get() || {},"wikidata",true); } catch { return false; }
}

/** The SPARQL triple a lookup matches; its values are already checked. */
export function lookupPattern(lookup:Lookup):string {
  if ("article" in lookup) return `<${lookup.article}> schema:about ?item .`;
  return `?item wdt:${lookup.property} "${lookup.value.replace(/[\\"]/g,"\\$&")}" .`;
}

// One small query, well inside Ether's two-second search budget. A failure
// answers nothing: the next search asks again.
function lookUp(lookup:Lookup):string[] {
  if (!wikidataEnabled()) return [];
  try {
    const query = `SELECT DISTINCT ?item WHERE { ${lookupPattern(lookup)} } LIMIT 5`;
    const response = ether.http.fetch({
      method:"POST", url:"https://query.wikidata.org/sparql", timeoutMs:1500,
      headers:{"Accept":"application/sparql-results+json","Content-Type":"application/x-www-form-urlencoded","User-Agent":wikidataUserAgent},
      body:"query="+encodeURIComponent(query),
    });
    if (response?.status !== 200) return [];
    const rows = JSON.parse(response.body)?.results?.bindings;
    if (!Array.isArray(rows)) return [];
    return rows.slice(0,5).flatMap((row:any)=>{
      const id = /^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9][0-9]{0,11})$/.exec(row?.item?.value || "")?.[1];
      return id ? [id] : [];
    });
  } catch { return []; }
}

// KindItems pages by external id, strictly after the cursor. Ids are plain
// ASCII, so the id with its last character stepped back and DEL appended
// sorts after every id before it and before the id itself.
function cursorBefore(id:string) {
  const last = id.charCodeAt(id.length-1);
  return id.slice(0,-1)+String.fromCharCode(last-1)+"\u007f";
}

/** The stored item with exactly this id, if there is one. */
export function storedItem(id:string):any {
  if (!id || !/^[\x21-\x7e]+$/.test(id)) return undefined;
  const page = ether.kinds.items("games",cursorBefore(id),1);
  const item = page?.items?.[0];
  return item?.id === id ? item : undefined;
}

export function search(body:any) {
  const limit = Math.max(1,Math.min(200,Number(body?.limit) || 50));
  const target = parseSearchTarget(typeof body?.query === "string" ? body.query : "");
  if (!target) return {items:[]};
  const items:any[] = [];
  for (const id of candidateIDs(target)) {
    if (items.length >= limit) break;
    const item = storedItem(id);
    if (item) items.push(item);
  }
  return {items};
}
