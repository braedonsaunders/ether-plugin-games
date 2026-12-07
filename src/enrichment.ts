import {systems} from "./systems";
import {catalogueMetadata, metadata} from "./metadata";
import {gameArtwork, type Art} from "./presentation";
import {serviceEnabled} from "./integrations";

export const enrichmentJobPath = "/ether/job/enrichment-refresh";
const appliedKey = "enrichment/applied";
const cursorKey = "enrichment/cursor";
const pageSize = 10;

type Info = {summary?:string;year?:number;art?:Art[];fields?:Record<string,unknown>};

// A short one-way fingerprint, so corrected keys start a new pass without
// storing the keys themselves.
function fingerprint(...values:string[]) {
  let hash = 0x811c9dc5;
  const text = values.join("\u0000");
  for (let index=0;index<text.length;index++) hash = Math.imul(hash^text.charCodeAt(index),0x01000193);
  return (hash>>>0).toString(16).padStart(8,"0");
}

// The enrichment services that can answer right now. It changes only when the
// owner turns IGDB or RAWG on or off, or changes their keys.
// The host throws for a secret that was never saved.
function saved(name:string):string {
  try { return ether.secret.get(name) || ""; } catch { return ""; }
}

export function enrichmentState(settings:Record<string,unknown> = ether.settings.get()) {
  const id = saved("igdbClientId");
  const secret = saved("igdbClientSecret");
  const key = saved("rawgKey");
  const igdb = serviceEnabled(settings,"igdb") && id && secret ? "igdb:"+fingerprint(id,secret) : "";
  const rawg = serviceEnabled(settings,"rawg") && key ? "rawg:"+fingerprint(key) : "";
  return igdb+"|"+rawg;
}

// Titles imported before a service was turned on keep the platform image
// until something refetches them, so a change of services starts one pass.
export function scheduledEnrichment() {
  const state = enrichmentState();
  if (ether.kv.get(appliedKey) === state) return {};
  if (state === "|") {
    ether.kv.put(appliedKey,state);
    ether.kv.delete(cursorKey);
    return {};
  }
  return {job:enrichmentJobPath};
}

function needsArt(item:any) {
  return item?.level === "game" && item.hints?.source !== "homebrew" &&
    !(item.art || []).some((art:Art) => art.role === "poster");
}

function defined(fields:Record<string,unknown>|undefined) {
  return Object.fromEntries(Object.entries(fields || {}).filter(([,value]) =>
    value !== undefined && value !== "" && !(Array.isArray(value) && !value.length)));
}

function merged(item:any, info:Info, system:any) {
  return {
    ...item,
    summary:info.summary || item.summary,
    year:item.year || info.year,
    art:info.art?.length ? gameArtwork(info.art,system) : item.art,
    fields:{...item.fields,...defined(info.fields),system:system.label},
  };
}

export function enrichmentJob() {
  const settings = ether.settings.get();
  const state = enrichmentState(settings);
  const finish = () => {
    ether.kv.put(appliedKey,state);
    ether.kv.delete(cursorKey);
    return {done:true};
  };
  if (state === "|") return finish();
  const page = ether.kinds.items("games",ether.kv.get(cursorKey) || "",pageSize);
  const updates:any[] = [];
  const catalogue = new Map<string,any[]>();
  for (const item of (page.items || []).filter(needsArt)) {
    const system = systems.find(entry => entry.id === item.hints?.system);
    if (!system) continue;
    if (item.hints?.source === "indexed") {
      catalogue.set(system.id,[...(catalogue.get(system.id) || []),item]);
      continue;
    }
    // Folder ROMs are named by their files, so they need a search rather than
    // the exact-name catalogue lookup.
    const info = metadata(item.title,system);
    if (!info.art?.length && !info.summary) continue;
    const updated = merged(item,info,system);
    updates.push(updated);
    const key = "scan/"+item.id;
    const cached = JSON.parse(ether.kv.get(key) || "null");
    if (cached?.info) {
      // Keep the next folder scan from restoring the earlier lookup.
      cached.info = {...cached.info,summary:updated.summary,year:updated.year,art:info.art || cached.info.art,
        fields:{...cached.info.fields,...defined(info.fields)}};
      ether.kv.put(key,JSON.stringify(cached));
    }
  }
  for (const [id,items] of catalogue) {
    const system = systems.find(entry => entry.id === id)!;
    const found = catalogueMetadata(items.map(item => item.title),system,settings);
    items.forEach((item,index) => {
      const info = found[index];
      if (info && (info.art?.length || info.summary)) updates.push(merged(item,info,system));
    });
  }
  if (updates.length) ether.kinds.upsert("games",updates);
  if (!page.nextCursor) return finish();
  ether.kv.put(cursorKey,page.nextCursor);
  return {continueInMs:100,progress:"Adding artwork to games."};
}
