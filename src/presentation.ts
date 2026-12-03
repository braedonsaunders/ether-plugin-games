import type {System} from "./systems";

export type Art = {role:string;url:string;width?:number;height?:number};
const platformArtRoot = "https://raw.githubusercontent.com/braedonsaunders/ether-plugin-games/ecd95420cba235e698fbeae5480a97a68803559f/assets/platforms";

const platformHeroes:Record<string,string> = {
  nes:"https://raw.githubusercontent.com/braedonsaunders/ether-plugin-games/80fddd5bfb4484face91739ad4a689c888229dd8/assets/platforms/nes-hero.jpg",
  snes:"https://raw.githubusercontent.com/braedonsaunders/ether-plugin-games/cd4f3e31f7cc8307714fe32b0587abc26d202a4a/assets/platforms/snes-hero.jpg",
};

const snesBackdrop: Art = {
  role:"backdrop",
  url:"https://raw.githubusercontent.com/braedonsaunders/ether-plugin-games/567246e39b72c7c710e9a66788683ebd707a1499/assets/platforms/snes-backdrop.jpg",
  width:1600,
  height:900,
};

export function platformImage(system:System) {
  const url = platformHeroes[system.id] ?? `${platformArtRoot}/${system.id}.jpg`;
  return {url,width:960,height:540};
}

export function platformItem(system:System) {
  const {url,width,height} = platformImage(system);
  return {
    id:"platform-"+system.id,
    level:"system",
    title:system.label,
    art:system.id==="snes" ? [{role:"thumb",url,width,height},snesBackdrop] : landscapeArt(url,width,height),
    fields:{system:system.label,source:"Ether Games",license:"MIT"},
  };
}

export function landscapeArt(url:string,width?:number,height?:number):Art[] {
  return ["thumb","backdrop"].map(role=>({role,url,width,height}));
}

export function gameArtwork(art:Art[]|undefined,system:System):Art[] {
  const images = art ?? [];
  if (images.some(image=>image.role==="backdrop")) return images;
  const gameImage = images.find(image=>image.role==="still") ??
    images.find(image=>image.role==="thumb") ?? images.find(image=>image.role==="poster");
  const background = gameImage ?? (system.id==="snes" ? snesBackdrop : platformImage(system));
  return [...images,{...background,role:"backdrop"}];
}

export function fixtureArtwork(sha1:string|undefined,system:System):Art[]|undefined {
  if (system.id!=="snes" || sha1!=="5ba63f5842b3d65c10d64521d8c7a4a728d00290") return;
  const screenshot = {
    url:"https://raw.githubusercontent.com/braedonsaunders/ether-plugin-games/4cb3d3a8cbff8242c2083f2b09c4ebfe100aba09/assets/homebrew/unnamed-snes-tech-demo-v3.jpg",
    width:646,
    height:506,
  };
  return [{role:"thumb",...screenshot},{role:"still",...screenshot},{role:"backdrop",...screenshot}];
}
