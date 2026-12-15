import {systems} from "./systems";
import {catalogueMetadata} from "./metadata";
import {gameArtwork, platformItem} from "./presentation";
import {homebrewJob} from "./homebrew";
import {serviceEnabled, serviceStatus, setServiceStatus} from "./integrations";

// Wikidata uses separate platform entities for regional variants and add-ons.
export const platforms:Record<string,string[]> = {
  nes:["Q172742","Q491640"], snes:["Q183259"], gb:["Q186437"], gbc:["Q203992"],
  gba:["Q188642"], n64:["Q184839"], nds:["Q170323"], md:["Q10676"],
  sms:["Q209868"], gg:["Q751719"], ps1:["Q10677"], vb:["Q164651"],
  pce:["Q1057377"], pcecd:["Q10854461"], atari2600:["Q206261"], atari5200:["Q743222"],
  atari7800:["Q753600"], lynx:["Q753657"], ngp:["Q939881","Q1977455"],
  ws:["Q1065792","Q1048035"], jaguar:["Q650601"],
  arcade:["Q1054350","Q3338058","Q1034233","Q2981666","Q2634041"],
  mame2003plus:["Q192851"],
};
const batchSize = 100;
export const wikidataUserAgent = "Ether Games/1.1 (https://github.com/braedonsaunders/ether-plugin-games)";

type Result = {
  game?:{value:string}; name?:{value:string}; released?:{value:string}; description?:{value:string}; genres?:{value:string};
};

type Progress = {platform:number; cursor:string; added:number};

function cataloguePage(ids:string[], cursor:string):Result[] {
  const after = /^Q[1-9][0-9]*$/.test(cursor) ? `FILTER(STR(?game) > STR(wd:${cursor}))` : "";
  const query = `
    SELECT ?game ?name ?description (MIN(?release) AS ?released)
      (GROUP_CONCAT(DISTINCT STR(?genreName); SEPARATOR="|") AS ?genres) WHERE {
      {
        SELECT DISTINCT ?game ?name WHERE {
          VALUES ?platform {${ids.map(id=>"wd:"+id).join(" ")}}
          ?game wdt:P400 ?platform; rdfs:label ?name .
          FILTER(LANG(?name) = "en")
          ${after}
        } ORDER BY STR(?game) LIMIT ${batchSize}
      }
      OPTIONAL { ?game schema:description ?description . FILTER(LANG(?description) = "en") }
      OPTIONAL { ?game wdt:P577 ?release . }
      OPTIONAL { ?game wdt:P136/rdfs:label ?genreName . FILTER(LANG(?genreName) = "en") }
    } GROUP BY ?game ?name ?description ORDER BY STR(?game)`;
  const response = ether.http.fetch({
    method:"POST", url:"https://query.wikidata.org/sparql",
    headers:{"Accept":"application/sparql-results+json","Content-Type":"application/x-www-form-urlencoded",
      "User-Agent":wikidataUserAgent},
    body:"query="+encodeURIComponent(query),
  });
  if (response.status !== 200) throw new Error("Wikidata catalogue request failed.");
  const rows = JSON.parse(response.body)?.results?.bindings;
  if (!Array.isArray(rows) || rows.length > batchSize) throw new Error("Invalid Wikidata response.");
  return rows;
}

function wikidataPage(body:any, settings:Record<string,unknown>) {
  const list = systems;
  const step:Progress = body.continuation || {platform:0,cursor:"",added:0};
  const system = list[step.platform];
  if (!system) return {done:true,count:step.added};
  const rows = cataloguePage(platforms[system.id],step.cursor);
  const titles = rows.flatMap(row => {
    const id = row.game?.value?.match(/^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9][0-9]*)$/)?.[1];
    const title = row.name?.value?.trim().slice(0,180);
    return id && title ? [{id,title,row}] : [];
  });
  if (rows.length && !titles.length) return {failed:"Wikidata returned no valid catalogue entries."};
  const preferred = titles.flatMap((_,index)=>index % 40 === 0 ?
    catalogueMetadata(titles.slice(index,index+40).map(entry=>entry.title),system,settings) : []);
  const folder = platformItem(system);
  const items = titles.map(({id,title,row},index) => {
    const enrichment = preferred[index];
    const year = Number(row.released?.value?.match(/^([1-9][0-9]{3})-/)?.[1]);
    const genres = (row.genres?.value || "").split("|").filter(Boolean).slice(0,20);
    return {
      id:`wikidata-${system.id}-${id}`,level:"game",parentId:folder.id,title,
      year:Number.isInteger(year) ? year : enrichment?.year,
      summary:enrichment?.summary || row.description?.value?.slice(0,4000),
      art:gameArtwork(enrichment?.art,system),
      fields:{genre:genres,...enrichment?.fields,system:system.label,source:"Wikidata",catalogueSource:"wikidata",
        availability:ether.kv.get("indexed/availability/"+`wikidata-${system.id}-${id}`) || "Checked when you play"},
      hints:{system:system.id,source:"indexed",discoveryId:id},
    };
  });
  if (items.length) {
    ether.kinds.upsert("games",[folder,...items]);
    ether.kv.put("discovery/"+folder.id,"1");
  }
  step.added += items.length;
  const last = rows.at(-1)?.game?.value?.match(/\/(Q[1-9][0-9]*)$/)?.[1] || "";
  if (rows.length === batchSize && last && last !== step.cursor) {
    step.cursor = last;
  } else {
    step.platform++;
    step.cursor = "";
  }
  return {continueInMs:1000,continuation:step,progress:`Imported ${step.added} discovery entries through ${system.label}.`};
}

const services = ["wikidata","homebrew-hub","nesdev"];
const membershipCursor = "catalogue/sources/v1";
const requestedKey = "discovery/requested";
export const catalogueJobPath = "/ether/job/discovery";
const refreshAfter = 7*24*60*60*1000;
const retryAfter = 3*60*1000;

function due(service:string, now:number) {
  const status=serviceStatus(service);
  const lastSync=Date.parse(status.lastSync || "");
  return !(lastSync > now-refreshAfter) &&
    (status.health === "loading" || !(Number(status.attemptedAt) > now-retryAfter));
}

function pending(settings:Record<string,unknown>) {
  return services.filter(key=>serviceEnabled(settings,key,true) && due(key,Date.now()));
}

export function requestCatalogue() {
  if (!ether.kv.get(requestedKey)) ether.kv.put(requestedKey,"1");
  const settings = ether.settings.get();
  const loading = ether.kv.get(membershipCursor) !== "done" || pending(settings).length > 0;
  const failed = services.some(key=>serviceEnabled(settings,key,true) &&
    serviceStatus(key).health === "error" && !serviceStatus(key).lastSync);
  return {loading, failed, job:loading ? catalogueJobPath : undefined,
    nextRefreshSec:loading ? 10 : undefined};
}

export function scheduledCatalogue() {
  if (!ether.kv.get(requestedKey) ||
      ether.kv.get(membershipCursor) === "done" && !pending(ether.settings.get()).length) return {};
  return {job:catalogueJobPath};
}

function recordExistingMembership(cursor:string) {
  const page = ether.kinds.items("games",cursor,100);
  const updated = (page.items || []).flatMap((item:any) => {
    if (item.level !== "game" || item.fields?.catalogueSource) return [];
    const catalogueSource = item.hints?.source === "indexed" ? "wikidata" :
      item.hints?.source === "homebrew" ? (item.fields?.source === "NESdev" ? "nesdev" : "homebrew-hub") : "folders";
    return [{...item,fields:{...item.fields,catalogueSource}}];
  });
  if (updated.length) ether.kinds.upsert("games",updated);
  ether.kv.put(membershipCursor,page.nextCursor || "done");
  return {continueInMs:100,progress:"Organizing existing catalogue titles…"};
}

export function discoveryJob() {
  if (!ether.kv.get(requestedKey)) ether.kv.put(requestedKey,"1");
  const cursor = ether.kv.get(membershipCursor);
  if (cursor !== "done") return recordExistingMembership(cursor || "");
  const settings = ether.settings.get();
  const [service] = pending(settings);
  if (!service) return {done:true};
  const now=Date.now();
  const cursorKey = "discovery/progress/"+service;
  let state;
  try { state=JSON.parse(ether.kv.get(cursorKey) || "null"); } catch {}
  const previous=serviceStatus(service);
  const failures=previous.health==="loading" ? Number(previous.failures || 0) : 0;
  if (previous.health!=="loading") {
    setServiceStatus(service,{health:"loading",attemptedAt:now,failures:0,
      count:previous.lastSync ? previous.count : state?.added});
  }
  try {
    const result:any = service === "wikidata"
      ? wikidataPage({continuation:state},settings)
      : homebrewJob({continuation:state || {collection:service === "nesdev" ? "nesdev" : "handheld",index:0,added:0}});
    if (result.failed) throw new Error(result.failed);
    if (result.done) {
      setServiceStatus(service,{count:result.count ?? state?.added ?? 0,lastSync:new Date(now).toISOString(),health:"ok",failures:0});
      ether.kv.delete(cursorKey);
      return {continueInMs:100,progress:"Loading catalogue…"};
    }
    ether.kv.put(cursorKey,JSON.stringify(result.continuation));
    if (!previous.lastSync || failures) {
      setServiceStatus(service,{health:"loading",failures:0,
        count:previous.lastSync ? previous.count : result.continuation.added});
    }
    return {continueInMs:result.continueInMs,progress:result.progress};
  } catch {
    if (failures < 2) {
      setServiceStatus(service,{health:"loading",failures:failures+1});
      return {continueInMs:(failures+1)*10000,progress:"Retrying the catalogue import…"};
    }
    setServiceStatus(service,{health:"error",attemptedAt:now,failures:0});
    return {continueInMs:100,progress:"A catalogue service is unavailable. Continuing with the other catalogues."};
  }
}
