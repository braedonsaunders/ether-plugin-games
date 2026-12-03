import { systems } from "./systems";

const origin = "https://hh3.gbdev.io";
const licenseAllowlist = new Set([
  "MIT","Zlib","Apache-2.0","BSD-2-Clause","BSD-3-Clause","ISC","MPL-2.0","FSFAP",
  "GPL-2.0","GPL-2.0-only","GPL-2.0-or-later","GPL-3.0","GPL-3.0-only","GPL-3.0-or-later",
  "CC0-1.0","CC-BY-4.0","CC-BY-SA-4.0",
]);

const handheld = [
  "tuff","2048gb","bit_bang","game_boy_of_life","leanart_sgb","mateusdigital_el-jamon-volador",
  "maxpirate","maxpirateeb","rex-runner-gb","waternet","zone-booth_pizza-palace","gbccardgame","tobutobugirl",
  "aevilia","airaki","deved_potion-panic","escape-obliterizer-dx","europa-rescue","flooder",
  "gbhack","geometrix","labirinth","plyr0_qulqy","ucity","gunpey","deep-scan",
  "afska_beat-beast","apotris","breadmakesyoufull_gbadev-containers","gbatris","grimlight",
  "minicraft-gba","origamiscienceguy_galactic-quest","skyland","the-hat-chooses-the-wizard",
  "the-purple-night","ucity-advance","piugba",
];
const nesdev = ["annalog","croom","novathesquirrel","rhde","thwaite","zap-ruder"];
const collections:Record<string,string[]> = {handheld,nesdev};
const boards:Record<string,string> = {GB:"database-gb",GBC:"database-gb",GBA:"database-gba",NES:"database-nes"};
const twoPlayer = new Set(["croom","rhde"]);
// Concentration Room's Hub entry omits its description. The author documents
// the story, solitaire, versus and two-player rules in pinobatch/croom-nes.
const summaries:Record<string,string> = {
  croom:"A quarantine turns into a card-matching tournament. Flip cards to find matching emblems, then clear the board solo, face the CPU, or take turns with a second player.",
};

function pathSegments(value:unknown) {
  if (typeof value!=="string") return "";
  const parts=value.split("/");
  if (parts.some(part=>!part||part==="."||part===".."||/[\\\u0000-\u001f]/.test(part))) return "";
  return parts.map(encodeURIComponent).join("/");
}

function safeSlug(value:unknown) {
  return typeof value==="string" && /^[a-zA-Z0-9_-]{1,90}$/.test(value);
}

function asset(row:any,name:unknown) {
  const file=pathSegments(name);
  const board=boards[row.platform];
  if (!board||!safeSlug(row.slug)||!file) return "";
  return `${origin}/static/${board}/entries/${row.slug}/${file}`;
}

export function manifestItem(row:any, expected:string) {
  if (!row || row.slug!==expected || !safeSlug(row.slug) || row.typetag!=="game" ||
    typeof row.repository!=="string" || !/^https:\/\//i.test(row.repository)) return null;
  const system=systems.find(entry=>entry.id===String(row.platform).toLowerCase());
  const license=String(row.gameLicense||row.license||"").replace(/\s+(?=4\.0$)/,"-");
  if (!system || !licenseAllowlist.has(license) || row.basepath!==boards[row.platform]) return null;
  const accepted = ["gb","gbc"].includes(system.id) ? /\.(?:gbc|gb)$/i : new RegExp("\\."+system.id+"$","i");
  const files = Array.isArray(row.files) ? row.files.filter((file:any)=>
    file.playable===true && typeof file.filename==="string"&&accepted.test(file.filename)) : [];
  const rom = files.find((file:any)=>file.default) || files[0];
  const url = asset(row,rom?.filename);
  if (!url || typeof row.title!=="string" || !row.title.trim()) return null;
  const author=Array.isArray(row.developer) ? row.developer.map((entry:any)=>typeof entry==="string" ? entry : entry?.name).filter(Boolean).join(", ") : row.developer;
  if (typeof author!=="string" || !author.trim()) return null;
  const screenshot = Array.isArray(row.screenshots) ? row.screenshots.find((file:any)=>typeof file==="string"&&/\.(png|jpe?g|gif|webp)$/i.test(file)) : "";
  const artURL=asset(row,screenshot);
  const description=typeof row.description==="string" ? row.description.slice(0,2800) : "";
  const summary=description || summaries[row.slug] || `${row.title} is an open-source ${system.label} game by ${author}.`;
  const id="homebrew-"+row.slug;
  return {
    id,level:"game",parentId:"platform-"+system.id,title:row.title.slice(0,160),summary,
    art:artURL ? [{role:"poster",url:artURL}] : [],
    fields:{system:system.label,developer:author.slice(0,400),license,source:row.platform==="NES" ? "NESdev" : "Homebrew Hub"},
    hints:{system:system.id,source:"homebrew",romURL:url,relative:rom.filename,bios:[],players:twoPlayer.has(row.slug)?2:1},
  };
}

export function homebrewJob(body:any) {
  const state=body.continuation||{collection:"handheld",index:0,added:0};
  const slugs=collections[state.collection];
  if (!slugs) return {failed:"Unknown homebrew collection."};
  const slug=slugs[state.index];
  if (!slug) {
    const groups=Object.values(state.groups||{});
    if (groups.length) ether.kinds.upsert("games",groups);
    return {done:true,progress:`Added ${state.added} licensed games.`};
  }
  const response=ether.http.fetch({url:`${origin}/api/entry/${slug}.json`});
  if (response.status!==200) return {failed:"Homebrew Hub could not load its game manifests."};
  const item=manifestItem(JSON.parse(response.body),slug);
  const groups=state.groups||{};
  if (item) {
    const group=groups[item.parentId] || {
      id:item.parentId,level:"system",title:item.fields.system,fields:{system:item.fields.system},
      art:item.art,childCount:0,leafCount:0,
    };
    if (group.childCount===0) ether.kinds.upsert("games",[group]);
    ether.kinds.upsert("games",[item]);
    group.childCount++;
    group.leafCount=group.childCount;
    groups[item.parentId]=group;
    ether.kv.put("homebrew/"+item.parentId,"1");
  }
  return {
    continueInMs:100,continuation:{
      ...state,index:state.index+1,added:state.added+(item?1:0),
      groups,
    },
    progress:item ? `Added ${item.title}.` : "Checking game licensing and download availability.",
  };
}

export function isHomebrewROM(url:unknown) {
  if (typeof url!=="string" || !url.startsWith(origin+"/static/")) return false;
  const tail=url.slice((origin+"/static/").length);
  try {
    return decodeURIComponent(tail).split("/").every(segment=>segment&&segment!=="."&&segment!==".."&&!segment.includes("\\")) &&
      /^(?:database-gb|database-gba|database-nes)\/entries\/[a-zA-Z0-9_-]+\/.+\.(?:gb|gbc|gba|nes)$/i.test(tail);
  } catch { return false; }
}
