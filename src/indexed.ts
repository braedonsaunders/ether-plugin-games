import type {System} from "./systems";

type ListedFile = {path:string; size?:number; members?:ListedFile[]};
type SourceCandidate = {
  title?:string; cached?:boolean; nzbRef?:string; torrentRef?:string; infoHash?:string; fileCount?:number;
  files?:ListedFile[]; usenetCheck?:{available:boolean;playbackFailed?:boolean};
};

export type Selection = {
  filename:string; identity:string;
  release:{nzbRef?:string;torrentRef?:string;infoHash?:string;file:string;member?:string;zipMemberExtension?:string;fileCount?:number;maxBytes:number};
};

const cartridgeLimit = 64 * 1024 * 1024;
const discLimit = 768 * 1024 * 1024;
const wrongEditions = /\b(?:beta|proto(?:type)?|demo|trad(?:uction)?|hack|trainer|bootleg|homebrew)\b/i;
const releaseTags = /\b(?:rom|roms|retail|verified|repack|proper|no[ .-]intro|redump|usa|europe|japan|world|eng|english|rev[ .-]?[a-z0-9]+)\b/gi;

const consoleAliases:Record<string,string[]> = {
  nes:["nes","famicom","nintendo entertainment system"],
  snes:["snes","sfc","super famicom","super nintendo"],
  gb:["game boy","gameboy"],
  gbc:["gbc","game boy color","gameboy color"],
  gba:["gba","game boy advance","gameboy advance"],
  n64:["n64","nintendo 64"],
  nds:["nds","nintendo ds"],
  md:["megadrive","mega drive","genesis","smd"],
  sms:["master system","sms"],
  vb:["virtual boy","virtualboy"],
  ps1:["playstation","psx","ps1"],
};

function normalize(text:string):string {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
}

function fileName(path:string):string {
  return path.split(/[/\\]/).pop() || path;
}

function extension(path:string):string {
  return (fileName(path).split(".").pop() || "").toLowerCase();
}

function cleanName(value:string, system:System, stripExtension:boolean) {
  const stem = stripExtension ? fileName(value).replace(/\.[^.]+$/,"") : value.replace(/\.(zip|rar|7z)$/i,"");
  const withTags = normalize(stem.replace(/\([^)]*\)|\[[^\]]*\]/g," "));
  const aliases = (consoleAliases[system.id] || []).map(normalize).sort((a,b)=>b.length-a.length);
  // Only trim suffixes. A title that happens to contain a platform or locale
  // word in its name keeps that word for exact matching.
  let result = withTags.replace(releaseTags, " ").replace(/\s+/g," ").trim();
  for (const alias of aliases) {
    if (result.endsWith(" "+alias)) result=result.slice(0,-alias.length-1).trim();
  }
  return result;
}

function matchesName(value:string,title:string,system:System,stripExtension:boolean):boolean {
  if (!value) return false;
  const stem = stripExtension ? fileName(value).replace(/\.[^.]+$/,"") : value.replace(/\.(zip|rar|7z)$/i,"");
  const expected = normalize(title);
  if (normalize(stem)===expected) return true;
  if (wrongEditions.test(value)) return false;
  if (cleanName(value,system,stripExtension)===expected) return true;
  const normalized = normalize(stem);
  const suffix = normalized.startsWith(expected+" ") ? normalized.slice(expected.length+1) : "";
  return !stripExtension && (consoleAliases[system.id] || []).some(alias =>
    (" "+suffix+" ").includes(" "+normalize(alias)+" "),
  );
}

export function selectFile(files:ListedFile[],title:string,system:System) {
  const matches:Array<{file:string; member?:string; filename:string}> = [];
  const acceptable = system.extensions.length ? system.extensions : ["zip"];
  const match = (path:string) => acceptable.includes(extension(path)) && matchesName(path,title,system,true);
  for (const file of files) {
    if (!file?.path) continue;
    if (match(file.path)) matches.push({file:file.path,filename:fileName(file.path)});
    for (const member of file.members || []) {
      if (member?.path && match(member.path)) {
        matches.push({file:file.path,member:member.path,filename:fileName(member.path)});
      }
    }
  }
  if (system.id==="ps1" && matches.some(match=>extension(match.filename)==="iso")) {
    matches.splice(0,matches.length,...matches.filter(match=>extension(match.filename)!=="iso"));
  }
  return matches.length===1 ? matches[0] : undefined;
}

export function selectSingleZIP(files:ListedFile[],title:string,system:System) {
  const ext = system.extensions[0];
  if (!ext) return undefined;
  const archives = files.filter(file=>file.path && extension(file.path)==="zip" &&
    !file.members?.length && matchesName(file.path,title,system,true));
  if (archives.length !== 1) return undefined;
  const file = archives[0].path;
  return {file,filename:fileName(file).replace(/\.zip$/i,"."+ext),zipMemberExtension:ext};
}

function sources(query:object):SourceCandidate[] {
  const result = ether.sources.resolve(query);
  return Array.isArray(result?.candidates) ? result.candidates : [];
}

function selectionKey(id:string):string {return "indexed/source/"+id;}

export function cachedSelection(id:string):Selection | undefined {
  try { return JSON.parse(ether.kv.get(selectionKey(id)) || "null") || undefined; }
  catch { return undefined; }
}

function hashSelection(text:string):string {
  let a=0x811c9dc5;
  let b=0x9e3779b9;
  for (let index=0;index<text.length;index++) {
    a=Math.imul(a^text.charCodeAt(index),0x01000193);
    b=Math.imul(b^text.charCodeAt(text.length-1-index),0x01000193);
  }
  return (a>>>0).toString(16).padStart(8,"0")+(b>>>0).toString(16).padStart(8,"0");
}

export function resolveIndexed(id:string,title:string,system:System):Selection | undefined {
  const existing = cachedSelection(id);
  if (existing) return existing;
  const search = sources({kind:"indexer_search",query:title,mediaKind:"games",timeoutMs:3500});
  const likely = search.filter(candidate=>
    candidate.nzbRef || candidate.torrentRef || candidate.infoHash,
  ).sort((a,b)=>Number(matchesName(b.title||"",title,system,false))-Number(matchesName(a.title||"",title,system,false)));
  const hashes = [...new Set(likely.flatMap(candidate=>candidate.infoHash ? [candidate.infoHash] : []))].slice(0,16);
  const cached = new Set<string>();
  if (hashes.length) {
    try {
      for (const candidate of sources({kind:"debrid_check",infoHashes:hashes})) {
        if (candidate.infoHash && candidate.cached) cached.add(candidate.infoHash);
      }
    } catch {}
  }
  // Prefer a reliable immediate open among releases with the same name
  // match. An unverified or ambiguous release is never handed to the player.
  likely.sort((a,b)=>{
    const match = (candidate:SourceCandidate) => (matchesName(candidate.title||"",title,system,false) ? 2 : 0) +
      (candidate.infoHash && cached.has(candidate.infoHash) ? 1 : 0);
    return match(b)-match(a);
  });
  for (const candidate of likely.slice(0,3)) {
    if (!matchesName(candidate.title||"",title,system,false)) continue;
    try {
      let nzbRef:string|undefined;
      if (candidate.nzbRef && !candidate.infoHash && !candidate.torrentRef) {
        const [vaulted] = sources({kind:"nzb_request",nzbRef:candidate.nzbRef});
        nzbRef = vaulted?.nzbRef;
        if (!nzbRef) continue;
        const [checked] = sources({kind:"usenet_check",nzbRef});
        if (checked?.usenetCheck && (!checked.usenetCheck.available || checked.usenetCheck.playbackFailed)) continue;
      }
      const filed = nzbRef
        ? sources({kind:"release_files",candidate:{nzbRef}})[0]
        : sources({kind:"release_files",candidate:{torrentRef:candidate.torrentRef,infoHash:candidate.infoHash}})[0];
      const files = filed?.files || [];
      const selected = selectFile(files,title,system) || (!nzbRef && selectSingleZIP(files,title,system));
      if (!selected) continue;
      const {filename,...paths} = selected;
      const release = {
        ...(nzbRef ? {nzbRef} : {torrentRef:filed.torrentRef || candidate.torrentRef,infoHash:filed.infoHash || candidate.infoHash}),
        ...paths,...(filed.fileCount && {fileCount:filed.fileCount}),maxBytes:["ps1","pcecd","arcade","mame2003plus"].includes(system.id) ? discLimit : cartridgeLimit,
      };
      const found = {filename,identity:hashSelection(JSON.stringify(release)),release};
      ether.kv.put(selectionKey(id),JSON.stringify(found));
      return found;
    } catch {}
  }
  return undefined;
}
