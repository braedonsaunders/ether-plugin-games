import type {System} from "./systems";

export type Art = {role:string;url:string;width?:number;height?:number};
const platformArtRoot = "https://raw.githubusercontent.com/braedonsaunders/ether-plugin-games/ecd95420cba235e698fbeae5480a97a68803559f/assets/platforms";

const platformHeroes:Record<string,string> = {
  nes:"https://raw.githubusercontent.com/braedonsaunders/ether-plugin-games/80fddd5bfb4484face91739ad4a689c888229dd8/assets/platforms/nes-hero.jpg",
  snes:"https://raw.githubusercontent.com/braedonsaunders/ether-plugin-games/cd4f3e31f7cc8307714fe32b0587abc26d202a4a/assets/platforms/snes-hero.jpg",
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
    art:landscapeArt(url,width,height),
    fields:{system:system.label,source:"Ether Games",license:"MIT"},
  };
}

export function landscapeArt(url:string,width?:number,height?:number):Art[] {
  return ["thumb","backdrop"].map(role=>({role,url,width,height}));
}
