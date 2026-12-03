import type {System} from "./systems";

type Metadata = {summary?:string; year?:number; art?: Array<{role:string;url:string}>};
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
    body:`search ${search}; fields name,summary,first_release_date,cover.image_id; where platforms = (${system.igdb}); limit 10;`,
  });
  if (!rows) {
    ether.secret.delete("igdbAccessToken");
    return null;
  }
  const row = rows.find((entry:any) => normalized(entry.name) === normalized(title));
  if (!row) return null;
  const cover = row.cover?.image_id;
  return {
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
  return {
    summary: typeof result.description_raw === "string" ? result.description_raw.slice(0,4000) : undefined,
    year: /^\d{4}-/.test(result.released || "") ? Number(result.released.slice(0,4)) : undefined,
    art: typeof art === "string" && art.startsWith("https://media.rawg.io/") ? [{role:"poster",url:art}] : undefined,
  };
}

export function metadata(title:string,system:System):Metadata {
  let primary:Metadata | null = null;
  try { primary = igdb(title,system); } catch {}
  if (primary?.art && primary.summary) return primary;
  let secondary:Metadata | null = null;
  try { secondary = rawg(title,system); } catch {}
  return {summary:primary?.summary || secondary?.summary,year:primary?.year || secondary?.year,art:primary?.art || secondary?.art};
}
