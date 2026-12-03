const directions = ["Up", "Down", "Left", "Right"];
const basic = [...directions, "A", "B", "Start", "Select"];
const snes = [...basic, "X", "Y", "L", "R"];
const sega = [...directions, "A", "B", "C", "X", "Y", "Z", "Start", "Mode"];
const arcade = [...directions, "A", "B", "C", "D", "E", "F", "Start", "Coin"];

export type System = {
  id: string;
  label: string;
  core: string;
  folders: string[];
  extensions: string[];
  players: number;
  buttons: string[];
  analog?: boolean;
  touchscreen?: boolean;
  bios?: Array<{name:string; required:boolean}>;
  igdb?: number;
  rawg?: number;
};

export const systems: System[] = [
  {id:"nes", label:"Nintendo Entertainment System", core:"fceumm", folders:["nes","famicom"], extensions:["nes","unf","unif"], players:4, buttons:basic, igdb:18, rawg:49},
  {id:"snes", label:"Super Nintendo", core:"snes9x", folders:["snes","superfamicom","sfc"], extensions:["sfc","smc"], players:2, buttons:snes, igdb:19, rawg:79},
  {id:"gb", label:"Game Boy", core:"gambatte", folders:["gb","gameboy"], extensions:["gb"], players:1, buttons:basic, bios:[{name:"gb_bios.bin",required:false}], igdb:33, rawg:26},
  {id:"gbc", label:"Game Boy Color", core:"gambatte", folders:["gbc","gameboycolor"], extensions:["gbc"], players:1, buttons:basic, bios:[{name:"gbc_bios.bin",required:false}], igdb:22, rawg:43},
  {id:"gba", label:"Game Boy Advance", core:"mgba", folders:["gba","gameboyadvance"], extensions:["gba"], players:1, buttons:[...basic,"L","R"], bios:[{name:"gba_bios.bin",required:false}], igdb:24, rawg:24},
  {id:"n64", label:"Nintendo 64", core:"mupen64plus_next", folders:["n64","nintendo64"], extensions:["n64","z64","v64"], players:4, buttons:[...directions,"A","B","Z","L","R","Start","C Up","C Down","C Left","C Right"], analog:true, igdb:4, rawg:83},
  {id:"nds", label:"Nintendo DS", core:"desmume2015", folders:["nds","nintendods","ds"], extensions:["nds"], players:1, buttons:snes, touchscreen:true, igdb:20, rawg:9},
  {id:"md", label:"Sega Genesis / Mega Drive", core:"genesis_plus_gx", folders:["genesis","megadrive","md"], extensions:["md","gen","smd","68k"], players:2, buttons:sega, igdb:29, rawg:167},
  {id:"sms", label:"Sega Master System", core:"smsplus", folders:["sms","mastersystem"], extensions:["sms"], players:2, buttons:[...directions,"1","2","Pause"], igdb:64, rawg:34},
  {id:"gg", label:"Sega Game Gear", core:"genesis_plus_gx", folders:["gg","gamegear"], extensions:["gg"], players:1, buttons:[...directions,"1","2","Start"], igdb:35, rawg:77},
  {id:"ps1", label:"PlayStation", core:"pcsx_rearmed", folders:["ps1","psx","playstation"], extensions:["chd","pbp","iso"], players:2, buttons:[...directions,"Cross","Circle","Square","Triangle","L1","R1","L2","R2","L3","R3","Start","Select"], analog:true, bios:[{name:"scph5501.bin",required:false}], igdb:7, rawg:27},
  {id:"pce", label:"PC Engine / TurboGrafx-16", core:"mednafen_pce", folders:["pce","pcengine","tg16","turbografx16"], extensions:["pce","sgx"], players:4, buttons:[...directions,"I","II","Run","Select"], igdb:86, rawg:40},
  {id:"pcecd", label:"PC Engine CD", core:"mednafen_pce", folders:["pcecd","tgcd"], extensions:["chd"], players:4, buttons:[...directions,"I","II","Run","Select"], bios:[{name:"syscard3.pce",required:true}]},
  {id:"atari2600", label:"Atari 2600", core:"stella2014", folders:["atari2600","a2600"], extensions:["a26"], players:2, buttons:[...directions,"Fire","Reset","Select"], igdb:59, rawg:28},
  {id:"atari5200", label:"Atari 5200", core:"a5200", folders:["atari5200","a5200"], extensions:["a52"], players:2, buttons:[...directions,"Fire","Start"], analog:true, bios:[{name:"5200.rom",required:true}], igdb:66, rawg:31},
  {id:"atari7800", label:"Atari 7800", core:"prosystem", folders:["atari7800","a7800"], extensions:["a78"], players:2, buttons:[...directions,"Fire 1","Fire 2","Select","Pause","Reset"], bios:[{name:"7800 BIOS (U).rom",required:false}], igdb:60, rawg:23},
  {id:"lynx", label:"Atari Lynx", core:"handy", folders:["atarilynx","lynx"], extensions:["lnx"], players:1, buttons:basic, bios:[{name:"lynxboot.img",required:true}], igdb:61, rawg:46},
  {id:"arcade", label:"Arcade (FinalBurn Neo)", core:"fbneo", folders:["arcade","fbneo","fba","neogeo"], extensions:[], players:4, buttons:arcade, bios:[{name:"neogeo.zip",required:false}], igdb:52},
  {id:"mame2003plus", label:"Arcade (MAME 2003-Plus)", core:"mame2003_plus", folders:["mame2003plus","mame"], extensions:[], players:4, buttons:arcade, bios:[{name:"neogeo.zip",required:false}], igdb:52},
  {id:"vb", label:"Virtual Boy", core:"beetle_vb", folders:["virtualboy","vb"], extensions:["vb"], players:1, buttons:snes, igdb:87},
  {id:"ngp", label:"Neo Geo Pocket", core:"mednafen_ngp", folders:["ngp","ngpc","neogeopocket"], extensions:["ngp","ngc"], players:1, buttons:basic, igdb:119},
  {id:"ws", label:"WonderSwan", core:"mednafen_wswan", folders:["wonderswan","ws","wsc"], extensions:["ws","wsc"], players:1, buttons:basic, igdb:57},
  {id:"jaguar", label:"Atari Jaguar", core:"virtualjaguar", folders:["jaguar","atarijaguar"], extensions:["j64","jag"], players:2, buttons:[...directions,"A","B","C","Pause","Option"], igdb:62},
];

export function detect(root: string, path: string): System | undefined {
  const parts = path.split("/");
  const file = parts.pop()!;
  const ext = file.toLowerCase().split(".").pop()!;
  const folders = [root.split(/[/\\]/).pop() || "", ...parts].reverse();
  for (const folder of folders) {
    const key = folder.toLowerCase().replace(/[^a-z0-9]/g,"");
    const system = systems.find(s => s.folders.includes(key));
    if (!system) continue;
    if (system.extensions.includes(ext) || ext === "zip" ||
      (ext === "bin" && !["ps1","pcecd"].includes(system.id)) ||
      (ext === "chd" && ["ps1","pcecd"].includes(system.id))) return system;
    break;
  }
  return systems.find(s => !["ps1","pcecd"].includes(s.id) && s.extensions.includes(ext)) ||
    (ext === "pbp" ? systems.find(s => s.id === "ps1") : undefined);
}

export function controller(system: System) {
  return {players:system.players, buttons:system.buttons, analog:!!system.analog, touchscreen:!!system.touchscreen};
}
