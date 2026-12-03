import {systems} from "./systems";
import {catalogueMetadata} from "./metadata";
import {gameArtwork, platformItem} from "./presentation";

// Platform IDs are the Wikidata video game platform entities. Keep the
// first discovery set to cores that load one complete ordinary file.
const platforms: Record<string, string> = {
  nes:"Q172742", snes:"Q183259", gb:"Q186437", gbc:"Q203992",
  gba:"Q188642", n64:"Q184839", nds:"Q170323", md:"Q10676",
  sms:"Q209868", vb:"Q164651", ps1:"Q10677",
};
const batchSize = 40;

type Result = {
  game?:{value:string}; name?:{value:string}; released?:{value:string}; description?:{value:string};
};

type Progress = {platform:number; cursor:string; added:number};

function cataloguePage(id:string, cursor:string):Result[] {
  const after = /^Q[1-9][0-9]*$/.test(cursor) ? `FILTER(STR(?game) > STR(wd:${cursor}))` : "";
  const query = `
    SELECT ?game ?name ?description (MIN(?release) AS ?released) WHERE {
      {
        SELECT DISTINCT ?game ?name WHERE {
          ?game wdt:P400 wd:${id}; wdt:P31 wd:Q7889; rdfs:label ?name .
          FILTER(LANG(?name) = "en")
          ${after}
        } ORDER BY ?game LIMIT ${batchSize}
      }
      OPTIONAL { ?game schema:description ?description . FILTER(LANG(?description) = "en") }
      OPTIONAL { ?game wdt:P577 ?release . }
    } GROUP BY ?game ?name ?description ORDER BY ?game`;
  const response = ether.http.fetch({
    method:"POST", url:"https://query.wikidata.org/sparql",
    headers:{"Accept":"application/sparql-results+json","Content-Type":"application/x-www-form-urlencoded",
      "User-Agent":"Ether Games/1.1 (https://github.com/braedonsaunders/ether-plugin-games)"},
    body:"query="+encodeURIComponent(query),
  });
  if (response.status !== 200) throw new Error("Wikidata catalogue request failed.");
  const rows = JSON.parse(response.body)?.results?.bindings;
  if (!Array.isArray(rows) || rows.length > batchSize) throw new Error("Invalid Wikidata response.");
  return rows;
}

export function discoveryJob(body:any) {
  const selected = ether.settings.get().discoveryPlatform;
  const list = systems.filter(system => platforms[system.id] && (!selected || selected === "all" || selected === system.id));
  const step:Progress = body.continuation || {platform:0,cursor:"",added:0};
  const system = list[step.platform];
  if (!system) return {done:true,progress:`Imported ${step.added} discovery entries.`};
  const rows = cataloguePage(platforms[system.id],step.cursor);
  const titles = rows.flatMap(row => {
    const id = row.game?.value?.match(/^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9][0-9]*)$/)?.[1];
    const title = row.name?.value?.trim().slice(0,180);
    return id && title ? [{id,title,row}] : [];
  });
  if (rows.length && !titles.length) return {failed:"Wikidata returned no valid catalogue entries."};
  const preferred = catalogueMetadata(titles.map(entry=>entry.title),system);
  const folder = platformItem(system);
  const items = titles.map(({id,title,row},index) => {
    const enrichment = preferred[index];
    const year = Number(row.released?.value?.match(/^([1-9][0-9]{3})-/)?.[1]);
    return {
      id:`wikidata-${system.id}-${id}`,level:"game",parentId:folder.id,title,
      year:Number.isInteger(year) ? year : enrichment?.year,
      summary:enrichment?.summary || row.description?.value?.slice(0,4000),
      art:gameArtwork(enrichment?.art,system),
      fields:{...enrichment?.fields,system:system.label,source:"Wikidata"},
      hints:{system:system.id,source:"indexed",discoveryId:id},
    };
  });
  if (items.length) {
    ether.kinds.upsert("games",[folder,...items]);
    ether.kv.put("discovery/"+folder.id,"1");
  }
  step.added += items.length;
  const last = titles.at(-1)?.id || "";
  if (rows.length === batchSize && last && last !== step.cursor) {
    step.cursor = last;
  } else {
    step.platform++;
    step.cursor = "";
  }
  return {continueInMs:1000,continuation:step,progress:`Imported ${step.added} discovery entries through ${system.label}.`};
}
