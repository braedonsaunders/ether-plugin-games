import type {System} from "./systems";

export type Art = {role:string;url:string;width?:number;height?:number};
const platformArtRoot = "https://raw.githubusercontent.com/braedonsaunders/ether-plugin-games/ecd95420cba235e698fbeae5480a97a68803559f/assets/platforms";

export function platformItem(system:System) {
  const url = `${platformArtRoot}/${system.id}.jpg`;
  return {
    id:"platform-"+system.id,
    level:"system",
    title:system.label,
    art:landscapeArt(url,960,540),
    fields:{system:system.label,source:"Ether Games",license:"MIT"},
  };
}

export function landscapeArt(url:string,width?:number,height?:number):Art[] {
  return ["thumb","backdrop"].map(role=>({role,url,width,height}));
}
