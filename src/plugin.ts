import {screenSource} from "./screens";
import {detect, systems} from "./systems";
import {metadata, metadataVersion, testMetadata} from "./metadata";
import {fixtureArtwork, gameArtwork, landscapeArt, platformItem, type Art} from "./presentation";
import {firmware, resolve, runtimeJob} from "./runtime";
import {homebrewJob,readHomebrew} from "./homebrew";
import {catalogueJobPath, discoveryJob, requestCatalogue, scheduledCatalogue} from "./discovery";
import {enrichmentJob, enrichmentJobPath, scheduledEnrichment} from "./enrichment";
import {search, sha1Key, storedItem} from "./search";

const browsePath = "/ether/v1/kinds/games/";
const scanJob = "/ether/job/scan";
const group = (system:string) => "platform-"+system;
const presentationRefresh = "/ether/job/presentation-refresh";
const presentationCursorKey = "presentation/title-backdrops/cursor";
const presentationDoneKey = "presentation/title-backdrops/done";

type Folder = {root:string; path:string; cursor?:string; pending?:Entry[]};
type Entry = {path:string; name:string; dir:boolean; size:number; mtime:number};
type Scan = {id:string; roots:string[]; root:number; folders:Folder[]; seen: Record<string,boolean>; count:number; prune?:"rom-"|"platform-"; cursor?:string; hashID?:string};

function stableID(root:string,path:string) {
  // A stable path identity deliberately survives a ROM replacement at the
  // same location. A separate content digest gates save-state compatibility.
  const text = root+"\u0000"+path;
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let index=0;index<text.length;index++) {
    a=Math.imul(a^text.charCodeAt(index),0x01000193);
    b=Math.imul(b^text.charCodeAt(text.length-1-index),0x01000193);
  }
  return "rom-"+(a>>>0).toString(16).padStart(8,"0")+(b>>>0).toString(16).padStart(8,"0");
}

function titleOf(filename:string) {
  return filename.replace(/\.[^.]+$/,"").replace(/\s*[([][^()\[\]]*[)\]]\s*/g," ").replace(/_/g," ").trim() || filename;
}

function later(scan:Scan,message:string) {
  return {continueInMs:100,continuation:scan,progress:message};
}
function prune(scan:Scan, prefix:"rom-"|"platform-") {
  // KindItems pages in external-ID order. Folder scans only own these two
  // namespaces, so they never traverse unrelated imported catalogue titles.
  const page = ether.kinds.items("games",scan.cursor || prefix,100);
  const stale = (page.items||[]).filter((item:any) => {
    if (!item.id.startsWith(prefix)) return false;
    if (prefix==="rom-") return item.level==="game" &&
      !["homebrew","indexed"].includes(item.hints?.source) &&
      JSON.parse(ether.kv.get("scan/"+item.id)||"null")?.seen!==scan.id;
    return item.level==="system" && !scan.seen[item.id] &&
      !ether.kv.get("homebrew/"+item.id) && !ether.kv.get("discovery/"+item.id);
  }).map((item:any) => item.id);
  if (stale.length) {
    ether.kinds.delete("games",stale);
    if (prefix==="rom-") for (const id of stale) {
      const sha1=JSON.parse(ether.kv.get("scan/"+id)||"null")?.sha1;
      if (typeof sha1==="string" && ether.kv.get(sha1Key(sha1))===id) ether.kv.delete(sha1Key(sha1));
      ether.kv.delete("scan/"+id);
    }
  }
  if (page.nextCursor?.startsWith(prefix)) {
    return later({...scan,cursor:page.nextCursor},"Removing titles missing from the selected folders.");
  }
  if (prefix==="rom-") return later({...scan,prune:"platform-",cursor:undefined},"Checking system listings.");
  return {done:true,progress:"Scanned "+scan.count+(scan.count===1 ? " ROM." : " ROMs.")};
}

function scanSlice(body:any) {
  const scan:Scan = body.continuation || {id:String(Date.now()),roots:ether.folders.roots(),root:0,folders:[],seen:{},count:0};
  if (!scan.roots.length) return {failed:"Pick a ROM folder under the plugin’s folder permissions before scanning."};
  if (!body.continuation) {
    ether.kv.put("scan/started",scan.id);
    return later(scan,"Reading ROM folders.");
  }
  if (scan.prune) return prune(scan,scan.prune);
  if (!scan.folders.length) {
    if (scan.root >= scan.roots.length) return later({...scan,prune:"rom-"},"Checking previously scanned titles.");
    scan.folders.push({root:scan.roots[scan.root++],path:""});
  }
  const folder=scan.folders[scan.folders.length-1];
  if (!folder.pending) {
    const page=ether.folders.list(folder.root,folder.path,{limit:24,cursor:folder.cursor});
    folder.pending=page.entries || [];
    folder.cursor=page.nextCursor;
  }
  const entry=folder.pending[0];
  if (!entry) {
    folder.pending=undefined;
    if (!folder.cursor) scan.folders.pop();
    return later(scan,"Reading ROM folders.");
  }
  const relative=folder.path ? folder.path+"/"+entry.name : entry.name;
  if (entry.dir) {
    folder.pending.shift();
    if (entry.name.toLowerCase() !== "bios" && !entry.name.startsWith(".") && folder.path.split("/").length < 24) {
      scan.folders.push({root:folder.root,path:relative});
    }
    return later(scan,"Reading ROM folders.");
  }
  const system=detect(folder.root,relative);
  if (!system || !entry.size || entry.name.startsWith(".") || systems.some(s=>s.bios?.some(b=>b.name.toLowerCase()===entry.name.toLowerCase()))) {
    folder.pending.shift();
    return later(scan,"Reading ROM folders.");
  }
  const id=stableID(folder.root,relative);
  const hintKey="scan/"+id;
  let cached=JSON.parse(ether.kv.get(hintKey)||"null");
  let digest;
  if (entry.size > 256*1024*1024) {
    if (!scan.hashID) {
      scan.hashID=ether.folders.hashStart(folder.root,relative,{algorithms:["sha1"]}).id;
      return later(scan,"Reading a large ROM.");
    }
    const job=ether.folders.hashPoll(scan.hashID);
    if (!["done","canceled","error"].includes(job.state)) return {...later(scan,"Reading a large ROM."),continueInMs:1000};
    if (job.state!=="done") return {failed:"A ROM changed or could not be read during the scan."};
    digest=job.result;
    scan.hashID=undefined;
  } else {
    digest=ether.folders.hash(folder.root,relative,{algorithms:["sha1"]});
  }
  if (!cached || cached.sha1!==digest.sha1 || cached.system!==system.id || cached.metadataVersion!==metadataVersion || (!cached.info.summary&&!cached.info.art)) {
    const title=titleOf(entry.name);
    cached={title,info:metadata(title,system),metadataVersion,system:system.id,sha1:digest.sha1};
  }
  cached.seen=scan.id;
  ether.kv.put(hintKey,JSON.stringify(cached));
  // Search finds a scanned ROM by its SHA-1 through this index.
  if (/^[0-9a-f]{40}$/i.test(String(digest.sha1||""))) ether.kv.put(sha1Key(digest.sha1),id);
  const parentId=group(system.id);
  const items:any[]=[];
  if (!scan.seen[parentId]) items.push(platformItem(system));
  items.push({
    id,level:"game",parentId,title:cached.title,...cached.info,
    art:gameArtwork(fixtureArtwork(digest.sha1,system) ?? cached.info.art,system),
    fields:{...cached.info.fields,system:system.label,catalogueSource:"folders"},
    hints:{system:system.id,path:folder.root+"/"+relative,relative,sha1:cached.sha1,size:digest.size,mtime:digest.modTime,bios:firmware(folder.root,relative,system.bios||[])},
  });
  ether.kinds.upsert("games",items);
  scan.seen[parentId]=true;
  scan.count++;
  folder.pending.shift();
  return later(scan,"Scanned "+scan.count+(scan.count===1 ? " ROM: " : " ROMs. Latest: ")+cached.title.slice(0,160)+".");
}

function refreshPresentation() {
  // Walk only stored games, so an update preserves IDs, saves and the owner's
  // catalogue selection. Persist the cursor after each successful upsert.
  if (ether.kv.get(presentationDoneKey)) return {done:true};
  const cursor=ether.kv.get(presentationCursorKey)||"";
  const page=ether.kinds.items("games",cursor,1);
  const item=page.items?.[0];
  if (item?.level==="system") {
    const system=systems.find(entry=>item.id===group(entry.id));
    if (system) {
      ether.kinds.upsert("games",[{...item,...platformItem(system),summary:""}]);
    }
  } else if (item?.level==="game") {
    const system=systems.find(entry=>entry.id===item.hints?.system);
    if (item.hints?.source==="homebrew" && item.id.startsWith("homebrew-")) {
      const updated=readHomebrew(item.id.slice("homebrew-".length));
      if (updated && updated.parentId===item.parentId) {
        ether.kinds.upsert("games",[{...item,summary:updated.summary,year:updated.year,art:updated.art,fields:updated.fields}]);
      }
    } else if (system && item.hints?.source!=="indexed") {
      const updated=metadata(item.title,system);
      const oldArt:Art[]=(item.art||[]).flatMap((art:Art)=>
        art.role==="poster" && art.url.startsWith("https://media.rawg.io/")
          ? landscapeArt(art.url,art.width,art.height) : [art],
      );
      ether.kinds.upsert("games",[{
        ...item,
        summary:updated.summary || item.summary,
        year:updated.year || item.year,
        art:gameArtwork(fixtureArtwork(item.hints?.sha1,system) ?? updated.art ?? oldArt,system),
        fields:{...item.fields,...updated.fields,system:system.label},
      }]);
    }
  }
  if (page.nextCursor) {
    ether.kv.put(presentationCursorKey,page.nextCursor);
    return {continueInMs:100,progress:"Refreshing game and platform presentation."};
  }
  ether.kv.put(presentationDoneKey,"1");
  ether.kv.delete(presentationCursorKey);
  return {done:true};
}

function reply(body:any) {return {status:200,body};}
export function handle(req:any) {
  const body=typeof req.body==="string" ? JSON.parse(req.body || "{}") : req.body || {};
  if (req.path==="/ether/health") return reply({status:"ok"});
  if (req.path==="/ether/configure") return reply({errors:{}});
  if (req.path==="/ether/view/library") {
    const catalogue = requestCatalogue();
    return reply({title:"$t:library",job:catalogue.job,nextRefreshSec:catalogue.nextRefreshSec,spec:{
      specVersion:1,layout:"detail",header:[{kind:"page-header",title:"$t:library",description:"$t:plays_from"}],
      body:[
        ...(catalogue.loading ? [{kind:"text",content:"$t:catalogue_loading"}] :
          catalogue.failed ? [{kind:"text",content:"$t:catalogue_unavailable"}] : []),
        {kind:"widget",widget:"ether.actionButton",props:{label:"$t:scan",action:"scan"}},
      ],
    }});
  }
  if (req.path==="/ether/v1/setup/test-igdb") return reply({ok:testMetadata("igdb")});
  if (req.path==="/ether/v1/setup/test-rawg") return reply({ok:testMetadata("rawg")});
  if (req.path==="/ether/action/add-homebrew") return reply({job:"/ether/job/homebrew"});
  if (req.path==="/ether/action/add-nesdev") return reply({job:"/ether/job/nesdev"});
  if (req.path==="/ether/job/homebrew"||req.path==="/ether/job/nesdev") {
    try {
      const collection=req.path.endsWith("nesdev")?"nesdev":"handheld";
      return reply(homebrewJob({continuation:body.continuation||{collection,index:0,added:0}}));
    } catch {return reply({failed:"Could not add the homebrew collection."});}
  }
  if (req.path==="/ether/action/scheduled-discovery") return reply(scheduledCatalogue());
  if (req.path===catalogueJobPath) return reply(discoveryJob());
  if (req.path==="/ether/action/scan") return reply({job:scanJob,label:"$t:scan"});
  if (req.path==="/ether/action/scheduled-presentation-refresh") {
    return reply(ether.kv.get(presentationDoneKey) ? {} : {job:presentationRefresh});
  }
  if (req.path===presentationRefresh) {
    try {return reply(refreshPresentation());}
    catch {return reply({failed:"Could not refresh game presentation. The next scheduled refresh will retry."});}
  }
  if (req.path==="/ether/action/scheduled-enrichment") return reply(scheduledEnrichment());
  if (req.path===enrichmentJobPath) {
    try {return reply(enrichmentJob());}
    catch {return reply({failed:"Could not add game artwork. The next scheduled refresh will retry."});}
  }
  if (req.path==="/ether/action/scheduled-scan") {
    const interval=Number(ether.settings.get().scanInterval);
    if (interval!==24 && interval!==168) return reply({});
    const last=Number(ether.kv.get("scan/started")||0);
    if (Date.now()-last<interval*3600000) return reply({});
    return reply({job:scanJob,label:"$t:scan"});
  }
  if (req.path===scanJob) {
    try {return reply(scanSlice(body));} catch { return reply({failed:"Could not finish the ROM scan. Check the folder permissions and plugin resource limits."}); }
  }
  if (req.path==="/ether/job/runtime") return runtimeJob(body);
  if (req.path===browsePath+"resolve") return resolve(body);
  if (req.path===browsePath+"search") return reply(search(body));
  if (req.path.startsWith(browsePath+"items/")) {
    let id="";
    try {id=decodeURIComponent(req.path.slice((browsePath+"items/").length));} catch {}
    const item=storedItem(id);
    return item ? reply(item) : {status:404,body:{error:{code:"not_found",message:"Item not found."}}};
  }
  const screen=screenSource(req.path,body,req.headers);
  if (screen) return screen;
  return {status:404,body:{error:{code:"not_found",message:"Route not found."}}};
}
(globalThis as any).handle=handle;
