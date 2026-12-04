import {systems} from "./systems";
import {requestCatalogue} from "./discovery";

const sourcePath = "/ether/v1/screens/games/sources/";
const titlePageSize = 36;
const browseBatchSize = 120;
const browseBatchLimit = 4;

type StoredItem = {id: string; level: string; title: string; parentId?: string};

function itemCard(id: string) {
  // Ether resolves this reference into artwork and the canonical title ID
  // for the current viewer. An inaccessible item never becomes a card.
  return {$item:{kind:"games",id}};
}

function source(value: unknown, preparation?:ReturnType<typeof requestCatalogue>) {
  return {status:200,body:{value,maxAgeSec:5,job:preparation?.job,nextRefreshSec:preparation?.nextRefreshSec}};
}

function systemItems(viewer: boolean) {
  // The screen applies the same selected catalogues and rules as the library.
  const page = viewer
    ? ether.kinds.browse("games",{level:"system",sort:"title",limit:systems.length})
    : ether.kinds.items("games","platform-",systems.length);
  return ((page.items ?? []) as StoredItem[])
    .filter(item => item.level==="system" && item.id.startsWith("platform-"))
    .sort((left, right) => left.title.localeCompare(right.title))
    .map(item => ({id:item.id.slice("platform-".length),card:itemCard(item.id)}));
}

function systemGames(parentId: string, after: string) {
  const items: ReturnType<typeof itemCard>[] = [];
  let cursor = after;
  for (let batch=0; batch<browseBatchLimit; batch++) {
    const page = ether.kinds.items("games",cursor,browseBatchSize);
    const stored = (page.items ?? []) as StoredItem[];
    for (const [index,item] of stored.entries()) {
      if (item.level!=="game" || item.parentId!==parentId) continue;
      items.push(itemCard(item.id));
      if (items.length===titlePageSize) {
        const hasMore = index+1<stored.length || Boolean(page.nextCursor);
        return {items,next:hasMore ? item.id : ""};
      }
    }
    if (!page.nextCursor || page.nextCursor===cursor) return {items,next:""};
    cursor = page.nextCursor;
  }
  return {items,next:cursor};
}

function recentGames(viewerId: number, tab: unknown) {
  const items: ReturnType<typeof itemCard>[] = [];
  if (Number.isSafeInteger(viewerId) && viewerId > 0) {
    try {
      const history = ether.viewers.history(viewerId, 100, 0);
      for (const entry of history ?? []) {
        if (entry.kind !== "games" || entry.level !== "game" || typeof entry.id !== "string") continue;
        items.push(itemCard(entry.id));
        if (items.length === titlePageSize) break;
      }
    } catch {
      // The Systems tab remains available if the history permission is revoked.
    }
  }
  const opening = items.length ? "recent" : "systems";
  const active = tab === "recent" || tab === "systems" ? tab : opening;
  return {items, opening, active, tabs: [{id:"systems",label:"Systems"}, {id:"recent",label:"Recent"}]};
}

export function screenSource(path: string, body: {args?: Record<string, unknown>}, headers?: Record<string, string>) {
  if (!path.startsWith(sourcePath)) return;
  const route = path.slice(sourcePath.length);
  if (route==="recent") {
    const viewerId = Number(headers?.["X-Ether-Viewer"] ?? headers?.["x-ether-viewer"]);
    return source(recentGames(viewerId,body?.args?.tab));
  }
  const viewer = Boolean(headers?.["X-Ether-Viewer"] || headers?.["x-ether-viewer"]);
  if (route==="systems") {
    const preparation=requestCatalogue();
    return source({items:systemItems(viewer),loading:preparation.loading,failed:preparation.failed},preparation);
  }
  if (route!=="system" && route!=="system-games") return;
  const rawId = body?.args?.id;
  const id = typeof rawId === "string" && /^[a-z0-9]{1,32}$/.test(rawId) ? rawId : "";
  const supported = systems.some(system => system.id === id);
  if (route==="system") ether.log("info", "Games system source: "+(id || "(missing or invalid)")+(supported ? " (requested card)" : " (unknown system)"));
  if (!supported) {
    return source(route==="system" ? {card:null,missingSystem:!id} : {items:[],next:""});
  }
  const parentId = "platform-"+id;
  if (route==="system") {
    const preparation=requestCatalogue();
    return source({card:itemCard(parentId),loading:preparation.loading,failed:preparation.failed},preparation);
  }
  const after = body?.args?.after;
  const cursor = typeof after==="string" && /^[A-Za-z0-9][A-Za-z0-9._~-]{0,511}$/.test(after) ? after : "";
  if (viewer) {
    try {
      const page=ether.kinds.browse("games",{parentId,level:"game",sort:"title",cursor,limit:titlePageSize});
      return source({items:(page.items || []).map((item:StoredItem)=>itemCard(item.id)),next:page.nextCursor || ""});
    } catch {
      // Browsing an older host falls back to its compatible cursor.
    }
  }
  return source(systemGames(parentId,cursor));
}
