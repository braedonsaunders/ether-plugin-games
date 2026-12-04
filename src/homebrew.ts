import { systems } from "./systems";
import {gameArtwork, landscapeArt, platformImage, platformItem, type Art} from "./presentation";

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
const genres = [
  "Action","Adventure","Arcade","Card Game","Educational","Fighting","Interactive Fiction",
  "Metroidvania","Platform","Platformer","Puzzle","Racing","Rhythm","RPG","Shooter","Simulation",
  "Sports","Strategy","Survival","Visual Novel",
];
const genreNames = new Map(genres.map(name=>[name.toLowerCase(),name]));
const imageFile = /\.(png|jpe?g|gif|webp|bmp)$/i;
// Verified against the author's GPL-licensed cover/cover.png. The Hub
// lists it under screenshots, alongside the actual gameplay screenshots.
const verifiedCovers:Record<string,string> = {"minicraft-gba":"cover.png"};
// Some entries put the title screen first. Use the verified gameplay image.
const gameplayScreenshots:Record<string,string> = {croom:"croom-play-1p.png"};
const boxArtFile = /(?:^|[\/_ -])box[ _-]?(?:art|cover|front)(?:[ _.\/-]|$)/i;

function assetLicense(value:unknown) {
  return typeof value==="string" ? value.trim().replace(/\s+(?=4\.0$)/,"-") : "";
}

function developerName(value:any):string {
  if (typeof value==="string") return value.trim();
  return typeof value?.name==="string" ? value.name.trim() : "";
}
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
  const license=assetLicense(row.gameLicense||row.license);
  if (!system || !licenseAllowlist.has(license) || row.basepath!==boards[row.platform]) return null;
  const accepted = ["gb","gbc"].includes(system.id) ? /\.(?:gbc|gb)$/i : new RegExp("\\."+system.id+"$","i");
  const files = Array.isArray(row.files) ? row.files.filter((file:any)=>
    file.playable===true && typeof file.filename==="string"&&accepted.test(file.filename)) : [];
  const rom = files.find((file:any)=>file.default) || files[0];
  const url = asset(row,rom?.filename);
  if (!url || typeof row.title!=="string" || !row.title.trim()) return null;
  const developer = (Array.isArray(row.developer) ? row.developer : [row.developer]).map(developerName)
    .filter(Boolean).join(", ").slice(0,400);
  if (!developer) return null;

  const art:Art[] = [];
  if (licenseAllowlist.has(assetLicense(row.assetsLicense ?? license))) {
    const images = Array.isArray(row.screenshots) ? row.screenshots.filter((file:unknown):file is string=>
      typeof file==="string" && imageFile.test(file) && !!asset(row,file),
    ) : [];
    const explicitCover = [row.boxArt,row.cover].find(file=>typeof file==="string" && imageFile.test(file) && !!asset(row,file));
    const cover = explicitCover || images.find((file:string)=>file===verifiedCovers[row.slug] || boxArtFile.test(file));
    const gameplay = gameplayScreenshots[row.slug];
    const screenshot = images.find((file:string)=>file!==cover && (!gameplay || file===gameplay));
    if (cover) art.push({role:"poster",url:asset(row,cover)});
    if (screenshot) art.push(...landscapeArt(asset(row,screenshot)));
  }
  // Nova's own assets are outside the asset allowlist. Use the original
  // platform illustration for the card without claiming it as a game cover.
  if (row.slug==="novathesquirrel" && art.length===0) {
    art.push({role:"thumb",...platformImage(system)});
  }
  const description=typeof row.description==="string" ? row.description.trim().slice(0,2800) : "";
  const summary=description || summaries[row.slug] || "";
  const year = Number(typeof row.date==="string" ? row.date.match(/\b(?:19|20)\d{2}\b/)?.[0] : row.date);
  const genre = Array.isArray(row.tags) ? [...new Set(row.tags.flatMap((tag:unknown)=>{
    const name = typeof tag==="string" ? genreNames.get(tag.trim().toLowerCase()) : undefined;
    return name ? [name] : [];
  }))] : [];
  const players = Number.isInteger(row.players) && row.players>0 ? row.players : twoPlayer.has(row.slug) ? 2 : undefined;
  return {
    id:"homebrew-"+row.slug,level:"game",parentId:"platform-"+system.id,title:row.title.slice(0,160),summary,
    year:Number.isInteger(year) && year>=1970 && year<=9999 ? year : undefined,
    art:gameArtwork(art,system),
    fields:{system:system.label,developer,players,genre,license,source:row.platform==="NES" ? "NESdev" : "Homebrew Hub",catalogueSource:row.platform==="NES" ? "nesdev" : "homebrew-hub"},
    hints:{system:system.id,source:"homebrew",romURL:url,relative:rom.filename,bios:[],players:players ?? 1},
  };
}

export function readHomebrew(slug:string) {
  if (!safeSlug(slug)) return null;
  const response=ether.http.fetch({url:`${origin}/api/entry/${slug}.json`});
  if (response.status===404) return null;
  if (response.status!==200) throw new Error("Homebrew Hub could not load the game manifest.");
  return manifestItem(JSON.parse(response.body),slug);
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
  const item=readHomebrew(slug);
  const groups=state.groups||{};
  if (item) {
    const system=systems.find(entry=>entry.id===item.hints.system)!;
    const group=groups[item.parentId] || {...platformItem(system),childCount:0,leafCount:0};
    if (group.childCount===0) ether.kinds.upsert("games",[platformItem(system)]);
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
