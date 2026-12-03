import {controller, systems} from "./systems";
import {isHomebrewROM} from "./homebrew";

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
  try { return !!ether.cache.stat(ref).size; } catch { return false; }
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
  const state = req.continuation || {step:"download", index:0, resources:{}};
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
      if (assetsReady(kv(sharedKey)) && assetsReady(kv(key))) return {done:true};
    }
    if (!exists(archiveRef)) {
      const fetched = ether.http.fetchToCache({url:release,libraryKey,name:"emulatorjs-"+version+".7z",resume:true});
      if (fetched.blob !== archiveRef) return {failed:"EmulatorJS release checksum mismatch."};
    }
    return next({...state,step:assetsReady(kv(sharedKey)) ? "variants" : "shared"}, "Verified EmulatorJS release.");
  }
  if (state.step === "shared") {
    const members = ether.archive.list(archiveRef).filter((entry:any) => !entry.unsafe && entry.size > 0 &&
      (/^data\/(?:loader\.js|version\.json|emulator\.min\.(?:js|css)|cores\/cores\.json)$/.test(entry.name) ||
        entry.name === "LICENSE" || entry.name === "CHANGES.md"));
    const resources:BlobResources = state.resources;
    const entry = members[state.index];
    if (entry) {
      const name = entry.name.startsWith("data/") ? entry.name : "data/"+entry.name;
      resources[name] = {ref:extract(archiveRef,entry),mime:mime(name)};
      return next({...state,index:state.index+1},"Preparing EmulatorJS files.");
    }
    if (!resources["data/loader.js"] || !resources["data/LICENSE"]) return {failed:"EmulatorJS release layout changed."};
    resources["data/LICENSE"].mime="text/plain";
    resources["data/CHANGES.md"].mime="text/plain";
    save(sharedKey,resources);
    return next({step:"variants",index:0,resources:{}},"EmulatorJS files ready.");
  }
  const resources:BlobResources = state.resources;
  if (state.index >= 2) {
    save(key,resources);
    return {done:true};
  }
  const variant = system.core + (state.index === 1 ? "-legacy" : "");
  const filename = variantFile(system.core,state.index === 1);
  const archive = ether.archive.list(archiveRef);
  if (state.index === 0) {
    const report = archive.find((entry:any) => !entry.unsafe && entry.name === "data/cores/reports/"+system.core+".json");
    if (report) resources[report.name] = {ref:extract(archiveRef,report),mime:"application/json"};
  }
  const outer = archive.find((entry:any) => !entry.unsafe && entry.name === "data/cores/"+filename);
  if (!outer) return {failed:"The pinned release is missing the selected core."};
  const inner = extract(archiveRef,outer);
  const files:string[] = [];
  for (const entry of ether.archive.list(inner)) {
    if (entry.unsafe || !entry.size || !safeName(entry.name) ||
      !/\.(?:js|wasm|json|txt)$/.test(entry.name)) continue;
    files.push(entry.name);
    resources["data/cores/extracted/"+variant+"/"+entry.name] = {ref:extract(inner,entry),mime:mime(entry.name)};
  }
  if (!files.includes(system.core+"_libretro.js") || !files.includes(system.core+"_libretro.wasm") ||
    !files.includes("build.json") || !files.includes("core.json")) return {failed:"The selected core archive is incomplete."};
  resources["data/cores/"+filename] = {text:JSON.stringify({files}),mime:"application/json"};
  return next({...state,index:state.index+1},"Preparing "+system.label+" core.");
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

export function resolve(req:any) {
  if (!req.clientLaunch) return {status:200,body:{sources:[]}};
  const hints = req.item?.hints;
  const system = systems.find(entry => entry.id === hints?.system);
  const homebrew = hints?.source==="homebrew";
  if (!system || (!homebrew && !hints.sha1)) return {status:409,body:{error:{code:"runtime_unavailable",message:"The game runtime could not be started."}}};
  const bios = (hints.bios || []) as Array<{name:string;required:boolean;path:string}>;
  if (bios.some(entry => entry.required && !entry.path)) return {status:409,body:{error:{code:"bios_missing",message:"Add the required system BIOS files to the game library and rescan."}}};
  const shared = kv(sharedKey);
  const core = kv("runtime/"+version+"/"+system.core);
  const romRef=homebrew ? ether.kv.get("homebrew/rom/"+req.item.id) : "";
  if ((homebrew && !exists(romRef)) || !assetsReady(shared) || !assetsReady(core)) {
    return {status:200,body:{pending:true,retryInMs:2000,job:"/ether/job/runtime"}};
  }
  const controllerHints = controller(system);
  if (homebrew) controllerHints.players=hints.players===2?2:1;
  const compatibilityKey = version+":"+system.core+":"+(homebrew ? romRef.slice(5) : hints.sha1);
  const archive = hints.relative.toLowerCase().endsWith(".zip");
  const arcade = system.id === "arcade" || system.id === "mame2003plus";
  const ext = (archive && !arcade ? system.extensions[0] : hints.relative.split(".").pop()) || "bin";
  const natural = hints.relative.split("/").pop().replace(/\.[^.]+$/,"");
  const romLabel = natural.replace(/[^a-zA-Z0-9_.-]/g,"_").slice(0,120) || "game";
  const romName = romLabel+"."+ext.toLowerCase();
  const romPath = "rom/"+romName;
  const rom = homebrew ? {ref:romRef,name:romName,mime:"application/octet-stream"} :
    {path:hints.path,name:romName,mime:archive && arcade ? "application/zip" : "application/octet-stream",unzip:archive && !arcade,size:hints.size,mtime:hints.mtime};
  const resources = {...shared,...core,[romPath]:rom};
  const bioUrls = bios.map(entry => {
    const route="bios/"+entry.name;
    if (entry.path) resources[route]={path:entry.path,name:entry.name,mime:entry.name.endsWith(".zip") ? "application/zip" : "application/octet-stream"};
    return {name:entry.name,required:entry.required,url:entry.path ? uri(route) : null};
  });
  const descriptor = {
    version:1,titleId:req.titleId,name:req.item.title,system:system.id,core:system.core,romUrl:uri(romPath),bios:bioUrls,
    saves:{sramUrl:uri("sram"),statesUrl:uri("states"),stateUrlTemplate:uri("states/{slot}"),firstSlot:1,lastSlot:limits.slots,maxSramBytes:limits.sram,maxStateBytes:limits.state,compatibilityKey},
    controller:controllerHints,coreOptions:{},runtime:{version,threads:false,playerUrl:uri("player/"),dataUrl:uri("data/"),loaderUrl:uri("data/loader.js")},
  };
  const companion = controllerHints.players > 1 ? {
    firstSlot:2,lastSlot:controllerHints.players,dir:"assets/pad",assets:["pad.css","pad.js"],configuration:controllerHints,
  } : undefined;
  const parameter = {label:"Slot",min:1,max:limits.slots,default:1};
  const menuActions = [
    {id:"save_state",label:"Save state",successLabel:"State saved",parameter},
    {id:"load_state",label:"Load state",successLabel:"State loaded",parameter},
  ];
  return {status:200,body:{launch:{descriptor,companion,menuActions,script:"assets/player.mjs",modules:{"controller.mjs":"assets/controller.mjs"},padDir:"assets/pad",controller:controllerHints,resources,storage:[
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
  try {return {status:200,body:prepareCore(body)};}
  catch {return {status:200,body:{failed:"EmulatorJS preparation failed. Check the network grant, cache quota and archive memory limit."}};}
}
