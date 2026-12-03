import {systems} from "./systems";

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

function source(value: unknown) {
  return {status:200,body:{value,maxAgeSec:5}};
}

function systemItems() {
  // kinds.items is ordered by external ID. All platform IDs share a prefix.
  const page = ether.kinds.items("games","platform-",systems.length);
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

export function screenSource(path: string, body: {args?: Record<string, unknown>}) {
  if (!path.startsWith(sourcePath)) return;
  const route = path.slice(sourcePath.length);
  if (route==="systems") return source({items:systemItems()});
  if (route!=="system" && route!=="system-games") return;
  const id = body?.args?.id;
  if (typeof id!=="string" || !systems.some(system=>system.id===id)) {
    return source(route==="system" ? {card:null} : {items:[],next:""});
  }
  const parentId = "platform-"+id;
  if (route==="system") return source({card:itemCard(parentId)});
  const after = body?.args?.after;
  const cursor = typeof after==="string" && /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/.test(after) ? after : "";
  return source(systemGames(parentId,cursor));
}
