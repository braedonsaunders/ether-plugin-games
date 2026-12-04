import type {System} from "./systems";
import {serviceEnabled,setServiceStatus} from "./integrations";

import {landscapeArt, type Art} from "./presentation";

type Metadata = {
  summary?:string;
  year?:number;
  art?:Art[];
  fields?:{developer?:string;genre?:string[];players?:number;source?:string};
};

export const metadataVersion = 2;
const tokenKey = "metadata/igdb/expiry";

function call(req: any) {
  const result = ether.http.fetch(req);
  if (result.status < 200 || result.status >= 300) return null;
  return JSON.parse(result.body);
}

function token(id: string, secret: string) {
  const expires = Number(ether.kv.get(tokenKey));
  const cached = expires > Date.now() + 60000 && ether.secret.get("igdbAccessToken");
  if (cached) return cached;
  const value = call({
    method:"POST", url:"https://id.twitch.tv/oauth2/token",
    headers:{"Content-Type":"application/x-www-form-urlencoded"},
    body:`client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(secret)}&grant_type=client_credentials`,
  });
  if (!value?.access_token || !value?.expires_in) return "";
  // The ephemeral credential remains in the host's sealed secret store.
  ether.secret.set("igdbAccessToken",value.access_token,Math.min(86400,value.expires_in));
  ether.kv.put(tokenKey,String(Date.now() + Math.min(86400,value.expires_in)*1000));
  return value.access_token;
}

function normalized(value: string) {
  return value.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g,"");
}

function names(values:unknown):string[] {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.flatMap(entry=>
    typeof entry?.name==="string" && entry.name.trim() ? [entry.name.trim().slice(0,80)] : [],
  ))].slice(0,12);
}

function igdb(title: string, system: System): Metadata | null {
  const id = ether.secret.get("igdbClientId");
  const secret = ether.secret.get("igdbClientSecret");
  if (!id || !secret || !system.igdb) return null;
  const bearer = token(id,secret);
  if (!bearer) return null;
  const search = JSON.stringify(title.replace(/[\u0000-\u001f;\\]/g," "));
  const rows = call({
    method:"POST", url:"https://api.igdb.com/v4/games",
    headers:{"Client-ID":id,"Authorization":"Bearer "+bearer},
    body:`search ${search}; fields name,summary,first_release_date,cover.image_id,genres.name,involved_companies.developer,involved_companies.company.name,multiplayer_modes.platform,multiplayer_modes.offlinemax,multiplayer_modes.offlinecoopmax,game_modes.name; where platforms = (${system.igdb}); limit 10;`,
  });
  if (!rows) {
    ether.secret.delete("igdbAccessToken");
    return null;
  }
  const row = rows.find((entry:any) => normalized(entry.name) === normalized(title));
  return row ? igdbMetadata(row,system) : null;
}

function igdbMetadata(row:any,system:System):Metadata {
  const cover = row.cover?.image_id;
  const developers = names(row.involved_companies?.filter((entry:any)=>entry.developer).map((entry:any)=>entry.company));
  const genre = names(row.genres);
  const gameModes = names(row.game_modes);
  const playerCounts = (row.multiplayer_modes || [])
    .filter((mode:any)=>mode.platform===system.igdb)
    .flatMap((mode:any)=>[mode.offlinemax,mode.offlinecoopmax])
    .filter((count:unknown)=>Number.isInteger(count) && Number(count)>0);
  const players = playerCounts.length ? Math.max(...playerCounts) :
    gameModes.length===1 && gameModes[0]==="Single player" ? 1 : undefined;
  return {
    fields:{developer:developers.join(", ").slice(0,400)||undefined,genre:genre.length ? genre : undefined,players,source:"IGDB"},
    summary: typeof row.summary === "string" ? row.summary.slice(0,4000) : undefined,
    year: row.first_release_date ? new Date(row.first_release_date*1000).getUTCFullYear() : undefined,
    art: typeof cover === "string" && /^[a-z0-9]+$/i.test(cover) ? [{role:"poster",url:`https://images.igdb.com/igdb/image/upload/t_cover_big/${cover}.jpg`}] : undefined,
  };
}

function rawg(title: string, system: System): Metadata | null {
  const key = ether.secret.get("rawgKey");
  if (!key || !system.rawg) return null;
  const base = "https://api.rawg.io/api/games";
  const auth = "key="+encodeURIComponent(key);
  const list = call({url:`${base}?${auth}&search=${encodeURIComponent(title)}&platforms=${system.rawg}&search_exact=true&page_size=10`});
  const row = list?.results?.find((entry:any) => normalized(entry.name) === normalized(title));
  if (!Number.isSafeInteger(row?.id)) return null;
  const result = call({url:`${base}/${row.id}?${auth}`}) || row;
  const art = result.background_image;
  const genre = names(result.genres);
  const developer = names(result.developers).join(", ").slice(0,400);
  return {
    fields:{developer:developer||undefined,genre:genre.length ? genre : undefined,source:"RAWG"},
    summary: typeof result.description_raw === "string" ? result.description_raw.slice(0,4000) : undefined,
    year: /^\d{4}-/.test(result.released || "") ? Number(result.released.slice(0,4)) : undefined,
    art: typeof art === "string" && art.startsWith("https://media.rawg.io/") ? landscapeArt(art) : undefined,
  };
}

export function metadata(title:string,system:System):Metadata {
  const settings=ether.settings.get();
  let primary:Metadata | null = null;
  if (serviceEnabled(settings,"igdb")) try { primary = igdb(title,system); } catch {}
  if (primary?.art && primary.summary && primary.fields?.developer && primary.fields.genre) return primary;
  let secondary:Metadata | null = null;
  if (serviceEnabled(settings,"rawg")) try { secondary = rawg(title,system); } catch {}
  return {
    summary:primary?.summary || secondary?.summary,
    year:primary?.year || secondary?.year,
    art:primary?.art || secondary?.art,
    fields:{
      developer:primary?.fields?.developer || secondary?.fields?.developer,
      genre:primary?.fields?.genre || secondary?.fields?.genre,
      players:primary?.fields?.players,
      source:[primary?.fields?.source,secondary?.fields?.source].filter(Boolean).join(", ") || undefined,
    },
  };
}

// Optional enrichment uses one IGDB query per bounded discovery page.
function igdbCatalogueMetadata(titles:string[],system:System):Array<Metadata|undefined> {
  if (!titles.length || !system.igdb) return [];
  try {
    const id = ether.secret.get("igdbClientId");
    const secret = ether.secret.get("igdbClientSecret");
    if (!id || !secret) return [];
    const bearer = token(id,secret);
    if (!bearer) return [];
    const names = titles.map(title=>JSON.stringify(title.replace(/[\u0000-\u001f;\\]/g," "))).join(",");
    const rows = call({
      method:"POST",url:"https://api.igdb.com/v4/games",
      headers:{"Client-ID":id,Authorization:"Bearer "+bearer},
      body:`fields name,summary,first_release_date,cover.image_id,genres.name,involved_companies.developer,involved_companies.company.name,multiplayer_modes.platform,multiplayer_modes.offlinemax,multiplayer_modes.offlinecoopmax,game_modes.name; where platforms = (${system.igdb}) & name = (${names}); limit 100;`,
    });
    if (!Array.isArray(rows)) return [];
    const indexed = new Map(rows.filter(row=>typeof row?.name==="string").map(row=>[normalized(row.name),row]));
    return titles.map(title=>{
      const row = indexed.get(normalized(title));
      return row ? igdbMetadata(row,system) : undefined;
    });
  } catch { return []; }
}


export function catalogueMetadata(titles:string[],system:System,settings:Record<string,unknown>):Array<Metadata|undefined> {
  const igdbResults=serviceEnabled(settings,"igdb") ? igdbCatalogueMetadata(titles,system) : [];
  const rawgEnabled=serviceEnabled(settings,"rawg");
  let rawgRemaining=2;
  return titles.map((title,index)=>{
    if (igdbResults[index] || !rawgEnabled || rawgRemaining === 0) return igdbResults[index];
    rawgRemaining--;
    try {return rawg(title,system) || undefined;} catch {return undefined;}
  });
}

export function testMetadata(service:"igdb"|"rawg") {
  let ok=false;
  try {
    if (service === "igdb") {
      const id=ether.secret.get("igdbClientId");
      const secret=ether.secret.get("igdbClientSecret");
      const bearer=id && secret && token(id,secret);
      if (bearer) ok=Array.isArray(call({method:"POST",url:"https://api.igdb.com/v4/platforms",
        headers:{"Client-ID":id,"Authorization":"Bearer "+bearer},body:"fields id; limit 1;"}));
    } else {
      const key=ether.secret.get("rawgKey");
      if (key) ok=Array.isArray(call({url:`https://api.rawg.io/api/platforms?key=${encodeURIComponent(key)}&page_size=1`})?.results);
    }
  } catch {}
  setServiceStatus(service,{health:ok ? "ok" : "error"});
  return ok;
}
