import type {System} from "./systems";

type ListedFile = {path:string; size?:number; members?:ListedFile[]};
type SourceCandidate = {
  title?:string; indexer?:string; cached?:boolean; size?:number; nzbRef?:string; torrentRef?:string; infoHash?:string; fileCount?:number;
  files?:ListedFile[]; usenetCheck?:{available:boolean;playbackFailed?:boolean};
};

type DeferredSelector = {title:string;alternateTitles?:string[];extensions:string[];preferredTags:string[];excludedTags:string[]};
const deferredPreferredTags = ["usa","world","europe","en"];
const deferredExcludedTags = ["beta","proto","prototype","demo","trad","traduction","hack","trainer","bootleg","homebrew"];

export type Selection = {
  filename:string; identity:string; selectionVersion?:number;
  release:{candidateRef?:string;fileSelector?:DeferredSelector;nzbRef?:string;torrentRef?:string;infoHash?:string;file?:string;member?:string;zipMemberExtension?:string;archiveMemberExtensions?:string[];fileCount?:number;maxBytes:number;queue?:{size:number;limit:number}};
};

const deferredSelectionVersion = 4;
const MiB = 1024 * 1024;
const scopedQueueLimit:Record<string,number> = {
  atari2600: MiB, atari7800: MiB, nes: 8 * MiB, gb: 8 * MiB, gbc: 16 * MiB,
  snes: 16 * MiB, gba: 64 * MiB, n64: 64 * MiB, nds: 512 * MiB,
};
const cartridgeLimit = 64 * 1024 * 1024;
const discLimit = 768 * 1024 * 1024;
const archiveExtensions = ["zip","7z","rar"];
const collectionLabel = /\b(?:rom[ .-]*(?:set|collection)|(?:complete|full)[ .-]*(?:set|collection)|multi[ .-]*game[ .-]*pack)\b/i;
const wrongEditions = /\b(?:beta|proto(?:type)?|demo|trad(?:uction)?|hack|trainer|bootleg|homebrew)\b/i;
const releaseTags = /\b(?:rom|roms|retail|verified|repack|proper|no[ .-]?intro|redump|usa|europe|japan|world|eng|english|rev[ .-]?[a-z0-9]+)\b/gi;

const consoleAliases:Record<string,string[]> = {
  nes:["nes","famicom","nintendo entertainment system"],
  snes:["snes","sfc","super famicom","super nintendo","super nintendo entertainment system"],
  gb:["game boy","gameboy"],
  gbc:["gbc","game boy color","gameboy color"],
  gba:["gba","game boy advance","gameboy advance"],
  n64:["n64","nintendo 64"],
  nds:["nds","nintendo ds"],
  md:["megadrive","mega drive","genesis","smd"],
  sms:["master system","sms"],
  vb:["virtual boy","virtualboy"],
  ps1:["playstation","psx","ps1"],
  atari2600:["atari 2600","a2600"],
  atari7800:["atari 7800","a7800"],
  mame2003plus:["mame 2003 plus","mame2003plus"],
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

function releaseStem(value:string, system:System, isFile:boolean) {
  if (isFile) return fileName(value).replace(/\.[^.]+$/,"");
  const ext = extension(value);
  return [...archiveExtensions,...system.extensions].includes(ext) ? value.slice(0,-ext.length-1) : value;
}

function cleanName(value:string, system:System, stripExtension:boolean) {
  let stem = releaseStem(value,system,stripExtension);
  // Scene names can end in a platform and release-group marker. Remove
  // that metadata only when the platform is valid for the requested title.
  if (!stripExtension && system.id === "nds") {
    stem = stem.replace(/(?:[ ._-]+(?:nds|dsi)){1,2}-[a-z0-9]+$/i,"")
      .replace(/(?:[ ._-]+(?:v\d+(?:\.\d+)+|multi\d+|usa|europe|japan))+$/i,"");
  }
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

const numerals:Record<string,string> = {ii:"2",iii:"3",iv:"4",v:"5",vi:"6",vii:"7",viii:"8",ix:"9",x:"10"};

function titleNames(title:string) {
  const full = normalize(title);
  const base = normalize(title.split(/[:：]/,1)[0]);
  // A numbered main title can identify a release whose file omits its
  // subtitle. Unnumbered main titles often describe several different games.
  const names = base !== full && / (?:[0-9]+|[ivx]+)$/.test(base) ? [full,base] : [full];
  return [...new Set([
    ...names, ...names.map(name=>name.replace(/ ([ivx]+)\b/g,(match,number)=>numerals[number] ? " "+numerals[number] : match)),
    normalize(title.replace(/(\p{L})[-'’](?=\p{L})/gu,"$1")),
  ])];
}

function matchTitle(name:string,title:string) {
  const names = titleNames(title);
  const canonical = name.replace(/ ([ivx]+)\b/g,(match,number)=>numerals[number] ? " "+numerals[number] : match);
  return names.some(expected=>canonical.replace(/ /g,"")===expected.replace(/ /g,""));
}

function matchesName(value:string,title:string,system:System,stripExtension:boolean):boolean {
  if (!value) return false;
  const stem = releaseStem(value,system,stripExtension);
  if (normalize(stem)===normalize(title)) return true;
  if (wrongEditions.test(value)) return false;
  return matchTitle(cleanName(value,system,stripExtension),title);
}

function regionRank(filename:string) {
  const tags = Array.from(filename.matchAll(/\(([^()]*)\)/g)).flatMap(([,group])=>group.split(",").map(normalize));
  for (const [index,region] of deferredPreferredTags.entries()) {
    if (tags.includes(region)) return deferredPreferredTags.length-index;
  }
  return 0;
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
  if (matches.length <= 1) return matches[0];
  const rank = (name:string) => {
    const plain = cleanName(name,system,true);
    const rankedTitle = normalize(title).replace(/ /g,"");
    return (plain.replace(/ /g,"")===rankedTitle ? 10 : 0) + regionRank(name);
  };
  matches.sort((left,right)=>rank(right.filename)-rank(left.filename));
  return rank(matches[0].filename) > rank(matches[1].filename) ? matches[0] : undefined;
}


function logSource(message:string, details:object) {
  ether.log?.("info",message+" "+JSON.stringify(details));
}

function sourceFailure(error:unknown) {
  const message = String((error as Error)?.message || "").toLowerCase();
  if (/not.cached|not_cached|not cached/.test(message)) return "not_cached";
  if (/timeout|deadline|timed.out/.test(message)) return "timed_out";
  if (/too.large|limit|quota/.test(message)) return "over_limit";
  if (/unavailable|no.match|not found/.test(message)) return "not_available";
  return "request_failed";
}

function directSearch(query:string) {
  const result = ether.sources.resolve({kind:"indexer_search",query,mediaKind:"games",timeoutMs:3500});
  const candidates = Array.isArray(result?.candidates) ? result.candidates as SourceCandidate[] : [];
  logSource("Release search", {
    query,kind:"games",categories:[1000,4000],candidates:candidates.length,
    indexers:(result?.indexers || []).slice(0,16).map((row:any)=>({
      name:String(row.indexer || "").slice(0,64),status:row.status,count:row.results || 0,reason:row.reason,
    })),
  });
  return candidates;
}

function looksLikePack(name:string, system:System) {
  if (!/\b(?:no[ .-]?intro|redump|rom[ .-]*set|complete[ .-]*(?:set|collection)|full[ .-]*(?:set|collection))\b/i.test(name)) return false;
  const words = " "+normalize(name)+" ";
  const aliases = [system.label, ...(consoleAliases[system.id] || [])].map(alias=>" "+normalize(alias)+" ");
  return aliases.some(alias=>{
    // A short platform name inside a larger platform name is not its own
    // mention. This still permits a set with separate mentions of both.
    let remaining = words;
    for (const [id,others] of Object.entries(consoleAliases)) {
      if (id===system.id) continue;
      for (const other of others) {
        const foreign = " "+normalize(other)+" ";
        if (foreign!==alias && foreign.includes(alias)) remaining=remaining.replaceAll(foreign," ");
      }
    }
    return remaining.includes(alias);
  });
}

function sources(query:object):SourceCandidate[] {
  const result = ether.sources.resolve(query);
  return Array.isArray(result?.candidates) ? result.candidates : [];
}

function selectionKey(id:string):string {return "indexed/source/"+id;}

export function cachedSelection(id:string, excluded = ""):Selection | undefined {
  try {
    const selected = JSON.parse(ether.kv.get(selectionKey(id)) || "null") as Selection | null;
    if (!selected || selected.release.fileSelector && selected.selectionVersion !== deferredSelectionVersion) return undefined;
    selected.release.queue ??= {size:0,limit:0};
    selected.release.candidateRef ||= candidateRef(selected.release);
    return selected.release.candidateRef !== excluded && (!excluded || !selected.release.fileSelector) ? selected : undefined;
  } catch { return undefined; }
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

function selectionIdentity(release:Selection["release"]) {
  return hashSelection(JSON.stringify(release,(key,value)=>key === "candidateRef" || key === "queue" ? undefined : value));
}

function candidateRef(candidate:Pick<SourceCandidate,"infoHash"|"torrentRef"|"nzbRef">) {
  const key = candidate.infoHash || candidate.torrentRef || candidate.nzbRef;
  return key ? "release-"+hashSelection(key) : "";
}

export class IndexedReleaseUnavailable extends Error {}

export function resolveIndexed(id:string,title:string,system:System,excluded = ""):Selection | undefined {
  const existing = cachedSelection(id,excluded);
  if (existing) return existing;
  const tried = new Set<string>();
  let matchingUncached = false;
  let deferred:Omit<Selection,"identity"> | undefined;

  const base = title.split(/[:：]/,1)[0].trim();
  const plain = normalize(title);
  const platformQuery = system.id === "mame2003plus" ? "MAME 2003 Plus ROM Set" : system.label+" No-Intro";
  const queries = [...new Set([title,...(base!==title && base.length>=6 ? [base] : []),platformQuery,
    ...(plain !== normalize(base) ? [plain] : []),
  ])];
  for (const query of queries) {
    const search = directSearch(query);
    const likely:SourceCandidate[] = [];
    for (const [index,candidate] of search.entries()) {
      const name = candidate.title || "";
      const key = candidateRef(candidate);
      if (key && key === excluded) {
        logSource("Release skipped",{name:name.slice(0,140),indexer:candidate.indexer,reason:"previous_download_timeout"});
        continue;
      }
      const eligible = matchesName(name,title,system,false) || looksLikePack(name,system);
      if (key && eligible && !tried.has(key)) {
        tried.add(key);
        likely.push(candidate);
      } else if (index < 12 && (!key || !eligible)) {
        logSource("Release rejected",{
          name:name.slice(0,140),indexer:candidate.indexer,reason:!key ? "no_reference" : "title_or_platform",
        });
      }
    }
    const hashes = [...new Set(likely.flatMap(candidate=>candidate.infoHash ? [candidate.infoHash] : []))].slice(0,16);
    const cached = new Set<string>(likely.flatMap(candidate=>candidate.infoHash && candidate.cached ? [candidate.infoHash] : []));
    if (hashes.length) {
      try {
        for (const candidate of sources({kind:"debrid_check",infoHashes:hashes})) {
          if (candidate.infoHash && candidate.cached) cached.add(candidate.infoHash);
        }
      } catch {}
    }
    const knownCached = (candidate:SourceCandidate) => candidate.cached || !!candidate.infoHash && cached.has(candidate.infoHash);
    const rank = (candidate:SourceCandidate) => (knownCached(candidate) ? 4 : 0) +
      (matchesName(candidate.title||"",title,system,false) ? 2 : 0);
    likely.sort((a,b)=>rank(b)-rank(a));
    for (const candidate of likely.slice(0,3)) {
      const name = (candidate.title || "").slice(0,140);
      let stage = "nzb_request";
      const exact = matchesName(name,title,system,false);
      const maxBytes = ["ps1","pcecd","arcade","mame2003plus"].includes(system.id) ? discLimit : cartridgeLimit;
      const hasTorrent = candidate.torrentRef || candidate.infoHash;
      const coldTorrent = hasTorrent && !knownCached(candidate);
      const limit = Math.min(maxBytes,scopedQueueLimit[system.id] || maxBytes);
      const size = candidate.size ?? 0;
      const canDefer = !excluded && !deferred && coldTorrent && exact && !looksLikePack(name,system) &&
        !collectionLabel.test(name) && (candidate.fileCount ?? 0) <= 8 &&
        system.extensions.length && Number.isSafeInteger(size) && size > 0 && size <= limit;
      if (canDefer) {
        const [primary,...alternateTitles] = titleNames(title);
        const fileSelector = {title:primary,...(alternateTitles.length && {alternateTitles}),extensions:system.extensions,preferredTags:deferredPreferredTags,excludedTags:deferredExcludedTags};
        deferred = {
          filename:title+"."+system.extensions[0],
          release:{torrentRef:candidate.torrentRef,infoHash:candidate.infoHash,fileSelector,maxBytes,candidateRef:candidateRef(candidate),queue:{size,limit}},
        };
      }
      if (coldTorrent) {
        logSource(canDefer ? "Release listing deferred" : "Release rejected",{
          name,indexer:candidate.indexer,size,reason:canDefer ? "not_known_cached" : "uncached_or_unbounded",
        });
        continue;
      }
      try {
        let nzbRef:string|undefined;
        if (candidate.nzbRef && !candidate.infoHash && !candidate.torrentRef) {
          const [vaulted] = sources({kind:"nzb_request",nzbRef:candidate.nzbRef});
          nzbRef = vaulted?.nzbRef;
          if (!nzbRef) {
            logSource("Release rejected",{name,indexer:candidate.indexer,reason:"no_vault_reference"});
            continue;
          }
          stage = "usenet_check";
          const [checked] = sources({kind:"usenet_check",nzbRef});
          if (checked?.usenetCheck && (!checked.usenetCheck.available || checked.usenetCheck.playbackFailed)) {
            logSource("Release rejected",{name,indexer:candidate.indexer,reason:"usenet_unavailable"});
            continue;
          }
        }
        stage = "release_files";
        const ref = nzbRef ? {nzbRef} : {torrentRef:candidate.torrentRef,infoHash:candidate.infoHash};
        const filed = sources({kind:"release_files",candidate:ref})[0];
        const files = filed?.files || [];
        const uncached = !nzbRef && !!filed && !filed.cached && files.length === 0;
        if (uncached && matchesName(name,title,system,false)) matchingUncached = true;
        let selected:{file:string;member?:string;filename:string;archiveMemberExtensions?:string[]} | undefined = selectFile(files,title,system);
        const archives = files.filter(file=>archiveExtensions.includes(extension(file.path)) && !file.members?.length);
        // Inspect at most a few exact-title or recognized system archive names.
        // A set that cannot be listed never falls back to unpacking an arbitrary member.
        if (!selected && !nzbRef && system.extensions.length) {
          const relevant = archives.filter(file=>matchesName(file.path,title,system,true) ||
            looksLikePack(file.path,system) || archives.length===1)
            .sort((left,right)=>regionRank(right.path)-regionRank(left.path));
          const listed:ListedFile[] = [];
          for (const file of relevant.slice(0,3)) {
            try {
              const [inspected] = sources({kind:"release_files",candidate:ref,archiveFile:file.path});
              const archive = inspected?.files?.find(entry=>entry.path===file.path);
              if (archive?.members?.length) listed.push(archive);
            } catch (error) {
              logSource("Archive listing unavailable",{name,indexer:candidate.indexer,reason:sourceFailure(error)});
            }
          }
          selected = selectFile(listed,title,system);
          const named = relevant.filter(file=>matchesName(file.path,title,system,true));
          if (!selected && !listed.length && named.length===1 && matchesName(name,title,system,false)) {
            const file = named[0].path;
            selected = {file,filename:fileName(file).replace(/\.[^.]+$/,"."+system.extensions[0]),archiveMemberExtensions:system.extensions};
          }
        }
        if (!selected) {
          logSource("Release rejected",{
            name,indexer:candidate.indexer,stage,files:files.length,
            reason:uncached ? "not_cached" : files.length ? "no_unique_title_and_platform_member" : "file_list_unavailable",
          });
          continue;
        }
        const {filename,...paths} = selected;
        const release = {
          ...(nzbRef ? {nzbRef} : {torrentRef:filed.torrentRef || candidate.torrentRef,infoHash:filed.infoHash || candidate.infoHash}),
          ...paths,...(filed.fileCount && {fileCount:filed.fileCount}),maxBytes,candidateRef:candidateRef(candidate),queue:{size:0,limit:0},
        };
        const found = {filename,identity:selectionIdentity(release),release};
        ether.kv.put(selectionKey(id),JSON.stringify(found));
        logSource("Release selected",{name,indexer:candidate.indexer,file:filename.slice(0,140)});
        return found;
      } catch (error) {
        const reason = sourceFailure(error);
        if (stage === "release_files" && reason === "not_cached" && matchesName(name,title,system,false)) matchingUncached = true;
        logSource("Release rejected",{name,indexer:candidate.indexer,stage,reason});
      }
    }
  }
  if (deferred) {
    const result = {...deferred,selectionVersion:deferredSelectionVersion,identity:selectionIdentity(deferred.release)};
    ether.kv.put(selectionKey(id),JSON.stringify(result));
    logSource("Release selected",{title,reason:"deferred_file_match"});
    return result;
  }
  if (excluded) return undefined;
  if (matchingUncached) throw new IndexedReleaseUnavailable("A matching release was found, but debrid could not provide its files. Check your debrid service or try again later.");
  return undefined;
}
