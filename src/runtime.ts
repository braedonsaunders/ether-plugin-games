import {controller, systems} from "./systems";
import {isHomebrewROM} from "./homebrew";
import {cachedSelection,IndexedReleaseUnavailable,resolveIndexed} from "./indexed";
import type {System} from "./systems";

const version = "4.2.3";
const digest = "07d451bc06fa3ad04ab30d9b94eb63ac34ad0babee52d60357b002bde8f3850b";
const archiveRef = "blob:" + digest;
const libraryKey = "pk-org-ether-games-games";
const release = "https://github.com/EmulatorJS/EmulatorJS/releases/download/v4.2.3/4.2.3.7z";
const limits = {sram:2*1024*1024, state:32*1024*1024, slots:10};
const sharedKey = "runtime/"+version+"/shared";

const uri = (entry:string) => "{launch}/"+entry;
const kv = (key:string):any => JSON.parse(ether.kv.get(key) || "null");
const save = (key:string,value:any) => ether.kv.put(key,JSON.stringify(value));

function exists(ref:string) {
  if (!ref) return false;
  // A content-addressed blob only needs an ownership/existence check here.
  // A digest stat on a viewer route can reject a large cached blob after a restart.
  try { return ether.cache.read(ref,{offset:0,length:1}).size === 1; }
  catch { return false; }
}

function extract(ref:string, entry:any) {
  return ether.archive.extract(ref,entry.index,{libraryKey,name:entry.name.split("/").pop()}).ref;
}

function assetsReady(resources:Record<string,any> | null):boolean {
  return !!resources && Object.values(resources).every(asset => !asset.ref || exists(asset.ref));
}

function variantFile(system:string, legacy:boolean) {
  return system+(legacy ? "-legacy" : "")+"-wasm.data";
}

function next(continuation:any, progress:string) {
  return {continueInMs:100, continuation, progress};
}

type Resource = {mime:string; ref?:string; text?:string};
type BlobResources = Record<string,Resource>;
const mimeTypes:Record<string,string> = {json:"application/json",js:"text/javascript",css:"text/css",wasm:"application/wasm",txt:"text/plain"};

function mime(name:string) {
  return mimeTypes[name.split(".").pop()!] || "application/octet-stream";
}

function safeName(name:string) {
  return /^[a-zA-Z0-9_.-]+$/.test(name) && name !== "." && name !== "..";
}

function prepareCore(req:any) {
  const item = req.item;
  const system = systems.find(entry => entry.id === item?.hints?.system);
  if (!system) return {failed:"Unknown platform."};
  const key = "runtime/"+version+"/"+system.core;
  const ready = () => assetsReady(kv(sharedKey)) && assetsReady(kv(key));
  const state = req.continuation || {step:"download"};

  if (state.step === "download") {
    if (item.hints.source === "homebrew") {
      if (!isHomebrewROM(item.hints.romURL)) return {failed:"Invalid homebrew download URL."};
      const romKey="homebrew/rom/"+item.id;
      if (!exists(ether.kv.get(romKey))) {
        const filename=item.hints.relative.split("/").pop();
        const fetched=ether.http.fetchToCache({url:item.hints.romURL,libraryKey,name:filename});
        if (!fetched.size || fetched.size>64*1024*1024) return {failed:"Invalid homebrew ROM size."};
        ether.kv.put(romKey,fetched.blob);
      }
    }
    if (ready()) return {done:true};
    // Hide a stale manifest before extraction so Play polls never wait on
    // blob ownership checks for a core currently being repaired.
    ether.kv.delete(key);
    if (!exists(archiveRef)) {
      const fetched = ether.http.fetchToCache({url:release,libraryKey,name:"emulatorjs-"+version+".7z",resume:true});
      if (fetched.blob !== archiveRef) return {failed:"EmulatorJS release checksum mismatch."};
    }
    return next({step:"prepare"}, "Verified EmulatorJS release.");
  }

  if (ready()) return {done:true};
  if (!exists(archiveRef)) return next({step:"download"},"Restoring the runtime archive.");
  if (!assetsReady(kv(sharedKey))) {
    const members = ether.archive.list(archiveRef).filter((entry:any) => !entry.unsafe && entry.size > 0 &&
      (/^data\/(?:loader\.js|version\.json|emulator\.min\.(?:js|css)|cores\/cores\.json)$/.test(entry.name) ||
        entry.name === "LICENSE" || entry.name === "CHANGES.md"));
    const resources:BlobResources = {};
    for (const entry of members) {
      const name = entry.name.startsWith("data/") ? entry.name : "data/"+entry.name;
      const memberKey = sharedKey+"/member/"+name;
      const cached = ether.kv.get(memberKey);
      if (!exists(cached)) {
        ether.kv.put(memberKey,extract(archiveRef,entry));
        return next({step:"prepare"},"Preparing EmulatorJS files.");
      }
      resources[name] = {ref:cached,mime:name==="data/LICENSE" || name==="data/CHANGES.md" ? "text/plain" : mime(name)};
    }
    if (!resources["data/loader.js"] || !resources["data/LICENSE"]) return {failed:"EmulatorJS release layout changed."};
    save(sharedKey,resources);
    return next({step:"prepare"},"EmulatorJS files ready.");
  }

  const resources:BlobResources = {};
  for (const legacy of [false,true]) {
    const variant = system.core+(legacy ? "-legacy" : "");
    const variantKey = key+"/variant/"+variant;
    const manifest = kv(variantKey);
    if (assetsReady(manifest)) {
      Object.assign(resources,manifest);
      continue;
    }
    const result = prepareVariant(system.core,legacy,variantKey);
    if ("failed" in result) return result;
    save(variantKey,result);
    return next({step:"prepare"},"Preparing "+system.label+" core.");
  }
  save(key,resources);
  return {done:true};
}

function prepareVariant(core:string,legacy:boolean,key:string):BlobResources|{failed:string} {
  const variant = core+(legacy ? "-legacy" : "");
  const filename = variantFile(core,legacy);
  const resources:BlobResources = {};
  const archive = ether.archive.list(archiveRef);
  if (!legacy) {
    const report = archive.find((entry:any) => !entry.unsafe && entry.name === "data/cores/reports/"+core+".json");
    if (report) resources[report.name] = {ref:cachedMember(key+"/report",archiveRef,report),mime:"application/json"};
  }
  const outer = archive.find((entry:any) => !entry.unsafe && entry.name === "data/cores/"+filename);
  if (!outer) return {failed:"The pinned release is missing the selected core."};
  const inner = cachedMember(key+"/archive",archiveRef,outer);
  const files:string[] = [];
  for (const entry of ether.archive.list(inner)) {
    if (entry.unsafe || !entry.size || !safeName(entry.name) ||
      !/\.(?:js|wasm|json|txt)$/.test(entry.name)) continue;
    files.push(entry.name);
    resources["data/cores/extracted/"+variant+"/"+entry.name] = {
      ref:cachedMember(key+"/member/"+entry.name,inner,entry),mime:mime(entry.name),
    };
  }
  if (!files.includes(core+"_libretro.js") || !files.includes(core+"_libretro.wasm") ||
      !files.includes("build.json") || !files.includes("core.json")) return {failed:"The selected core archive is incomplete."};
  resources["data/cores/"+filename] = {text:JSON.stringify({files}),mime:"application/json"};
  return resources;
}

function cachedMember(key:string,archive:string,entry:any) {
  const ref = ether.kv.get(key);
  if (exists(ref)) return ref;
  const cached = extract(archive,entry);
  ether.kv.put(key,cached);
  return cached;
}

function biosPath(root:string, relative:string, name:string) {
  const directory = relative.includes("/") ? relative.slice(0,relative.lastIndexOf("/")+1) : "";
  for (const candidate of [directory+name,"bios/"+name]) {
    try {
      if (!ether.folders.stat(root,candidate).dir) return candidate;
    } catch {}
  }
  return "";
}

const runtimeJobPath = "/ether/job/runtime";
const retryFailureMs = 8_000;
const firmwareLifetimeMs = 60_000;
type BIOS = {name:string;required:boolean;path:string};
type LaunchFailure = {at:number;code:string;message:string};

function pendingLaunch() {
  return {status:200,body:{pending:true,retryInMs:2000,job:runtimeJobPath}};
}

function previousCandidate(req:any):string {
  const attempt = req.previousAttempt;
  return attempt?.reason === "source_download_timeout" && /^release-[a-f0-9]{16}$/.test(attempt.candidateRef)
    ? attempt.candidateRef : "";
}

function failureKey(id:string, previous:string) {return "launch/failure/"+id+(previous ? "/"+previous : "");}
function launchFailure(id:string, previous:string):LaunchFailure | undefined {
  const failure = kv(failureKey(id,previous)) as LaunchFailure | null;
  return failure && Date.now()-failure.at < retryFailureMs ? failure : undefined;
}

function rememberFailure(id:string, code:string, message:string, previous = "") {
  if (id) save(failureKey(id,previous),{at:Date.now(),code,message});
}

function firmwareKey(system:System) {return "launch/firmware/"+system.id;}
function preparedFirmware(system:System):BIOS[] | undefined {
  if (!system.bios?.length) return [];
  const saved = kv(firmwareKey(system));
  return saved && Date.now()-saved.at < firmwareLifetimeMs ? saved.bios : undefined;
}

function prepareFirmware(system:System):BIOS[] {
  let roots:string[] = [];
  try { roots = ether.folders.roots() || []; } catch { /* No folder grant. */ }
  const bios = (system.bios || []).map(entry=>{
    for (const root of roots) {
      for (const directory of ["",...system.folders]) {
        const path = biosPath(root,directory+"/game",entry.name);
        if (path) return {...entry,path:root+"/"+path};
      }
    }
    return {...entry,path:""};
  });
  save(firmwareKey(system),{at:Date.now(),bios});
  return bios;
}

function prepareIndexed(req:any, system:System) {
  const item = req.item;
  const previous = previousCandidate(req);
  const bios = preparedFirmware(system) ?? prepareFirmware(system);
  if (bios.some(entry=>entry.required && !entry.path)) return {done:true};
  if (cachedSelection(item.id,previous)) return undefined;
  let selection;
  try {selection = resolveIndexed(item.id,item.title,system,previous);}
  catch (error) {
    const message = error instanceof IndexedReleaseUnavailable
      ? error.message
      : "Could not search your configured indexers. Check Sources and try again.";
    rememberFailure(item.id,"source_unavailable",message,previous);
    return {done:true};
  }
  const availability = selection ? "Matching release found" : "No matching release found";
  if (item.fields?.availability !== availability) {
    try {
      ether.kv.put("indexed/availability/"+item.id,availability);
      ether.kinds.upsert("games",[{...item,fields:{...item.fields,availability}}]);
    } catch {}
  }
  if (!selection) {
    if (previous) rememberFailure(item.id,"no_alternate_source","No ready alternate source is available. If the original release is queued, it can finish after you go back.",previous);
    else rememberFailure(item.id,"source_unavailable","No matching release was found on your indexers and debrid.");
    return {done:true};
  }
}

function launchProblem(code:string,message:string) {
  return {status:409,body:{error:{code,message}}};
}

export function resolve(req:any) {
  if (!req.clientLaunch) return {status:200,body:{sources:[]}};
  const hints = req.item?.hints;
  const system = systems.find(entry => entry.id === hints?.system);
  const homebrew = hints?.source==="homebrew";
  const indexed = hints?.source==="indexed";
  const prefetch = req.intent==="prefetch";
  const previous = prefetch ? "" : previousCandidate(req);
  if (!system || (!homebrew && !indexed && !hints.sha1)) return launchProblem("runtime_unavailable","The game runtime could not be started.");
  const prepared = indexed ? preparedFirmware(system) : undefined;
  const bios = indexed ? prepared || [] : (hints.bios || []) as BIOS[];
  const failure = prefetch ? undefined : launchFailure(req.item.id,previous);
  if (failure) return launchProblem(failure.code,failure.message);
  if (bios.some(entry=>entry.required && !entry.path)) return launchProblem("bios_missing","Add the required system BIOS files to the game library and rescan.");
  const selection = indexed ? cachedSelection(req.item.id,previous) : undefined;
  // The first Play puts directory inspection, source lookup and core extraction
  // on the preparation job. Polls do no such work, even during cold extraction.
  if (!prefetch && indexed && (!prepared || !selection)) return pendingLaunch();
  const shared = kv(sharedKey);
  const core = kv("runtime/"+version+"/"+system.core);
  const romRef = homebrew ? ether.kv.get("homebrew/rom/"+req.item.id) : "";
  const runtimeReady = !!core && assetsReady(shared) && assetsReady(core);
  const homebrewReady = !homebrew || exists(romRef);
  if (!prefetch && (!runtimeReady || !homebrewReady)) return pendingLaunch();
  const controllerHints = controller(system);
  const titlePlayers = req.item.fields?.players;
  if (homebrew) controllerHints.players=hints.players===2?2:1;
  else if (Number.isSafeInteger(titlePlayers) && titlePlayers > 0) {
    controllerHints.players = Math.min(controllerHints.players, titlePlayers);
  }
  const compatibilityKey = version+":"+system.core+":"+
    (indexed ? selection?.identity || "pending" : homebrew ? romRef?.slice(5) || "pending" : hints.sha1);
  const relative = selection?.filename || hints.relative || req.item.title;
  const archive = !indexed && relative.toLowerCase().endsWith(".zip");
  const arcade = system.id === "arcade" || system.id === "mame2003plus";
  const ext = (indexed && !selection ? (system.extensions[0] || "zip") : archive && !arcade ? system.extensions[0] : relative.split(".").pop()) || "bin";
  const natural = relative.split("/").pop().replace(/\.[^.]+$/,"");
  const romLabel = natural.replace(/[^a-zA-Z0-9_.-]/g,"_").slice(0,120) || "game";
  const romName = romLabel+"."+ext.toLowerCase();
  const romPath = "rom/"+romName;
  const mountable = runtimeReady && homebrewReady && (!indexed || !!selection && (!prefetch || !system.bios?.some(entry=>entry.required)));
  const rom =
    !mountable ? {playRequired:true} :
    indexed ? {release:selection.release,name:romName,mime:"application/octet-stream"} :
    homebrew ? {ref:romRef,name:romName,mime:"application/octet-stream"} :
    {path:hints.path,name:romName,mime:archive && arcade ? "application/zip" : "application/octet-stream",unzip:archive && !arcade,size:hints.size,mtime:hints.mtime};
  const resources = {...shared,...core,[romPath]:rom};
  const bioUrls = bios.map(entry => {
    const route="bios/"+entry.name;
    if (entry.path) resources[route]={path:entry.path,name:entry.name,mime:entry.name.endsWith(".zip") ? "application/zip" : "application/octet-stream"};
    return {name:entry.name,required:entry.required,url:entry.path ? uri(route) : null};
  });
  const resume = {format:system.core,compatibilityKey,maxStateBytes:limits.state};
  const descriptor = {
    version:1,titleId:req.titleId,name:req.item.title,system:system.id,core:system.core,romUrl:uri(romPath),bios:bioUrls,
    ...(!mountable && {prefetchOnly:true}),
    ...(mountable && {resume:{...resume,url:uri("resume")}}),
    saves:{sramUrl:uri("sram"),statesUrl:uri("states"),stateUrlTemplate:uri("states/{slot}"),firstSlot:1,lastSlot:limits.slots,maxSramBytes:limits.sram,maxStateBytes:limits.state,compatibilityKey},
    controller:controllerHints,coreOptions:{},runtime:{version,threads:false,playerUrl:uri("player/"),dataUrl:uri("data/"),loaderUrl:uri("data/loader.js")},
  };
  const companion = controllerHints.players > 1 ? {
    firstSlot:2,lastSlot:controllerHints.players,dir:"assets/pad",assets:["pad.css","pad.js"],configuration:controllerHints,
  } : undefined;
  const parameter = {label:"Save slot",min:1,max:limits.slots,default:1};
  const menuActions = [
    {id:"save_state",label:"Save state",successLabel:"State saved",parameter},
    {id:"load_state",label:"Load state",successLabel:"State loaded",parameter},
  ];
  return {status:200,body:{launch:{descriptor,companion,menuActions,prefetchOnly:prefetch&&!mountable,resume:mountable?resume:undefined,script:"assets/player.mjs",modules:{"controller.mjs":"assets/controller.mjs","touch-layout.mjs":"assets/touch-layout.mjs","touch-input.mjs":"assets/touch-input.mjs","quick-resume.mjs":"assets/quick-resume.mjs"},padDir:"assets/pad",controller:controllerHints,resources,storage:[
    {path:"sram",slots:0,maxBytes:limits.sram},
    {path:"states",slots:limits.slots,maxBytes:limits.state,compatibility:compatibilityKey},
  ]}}};
}

export function firmware(root:string,path:string, names:Array<{name:string;required:boolean}>) {
  return names.map(entry => {
    const relative = biosPath(root,path,entry.name);
    return {...entry,path:relative ? root+"/"+relative : ""};
  });
}

export function runtimeJob(body:any) {
  const item = body.item;
  const system = systems.find(entry=>entry.id===item?.hints?.system);
  try {
    if (body.intent !== "prefetch" && item?.hints?.source === "indexed" && system) {
      const result = prepareIndexed(body,system);
      if (result) return {status:200,body:result};
    }
    const result = prepareCore(body);
    if (result.failed) rememberFailure(item?.id,"runtime_unavailable",result.failed,previousCandidate(body));
    return {status:200,body:result};
  } catch {
    const message = "Could not prepare the game runtime. Try again, or check Games permissions and the media cache.";
    rememberFailure(item?.id,"runtime_unavailable",message,previousCandidate(body));
    return {status:200,body:{failed:message}};
  }
}
