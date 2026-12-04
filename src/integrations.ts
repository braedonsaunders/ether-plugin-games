type ServiceStatus = {count?:number; lastSync?:string; health?: "ok"|"error"|"loading"; attemptedAt?:number; failures?:number};

export function serviceEnabled(settings:Record<string,unknown>, key:string, fallback=false) {
  const value = settings["integration."+key+".enabled"];
  return typeof value === "boolean" ? value : fallback;
}

function statusKey(key:string) { return "integration."+key+".status"; }

export function serviceStatus(key:string):ServiceStatus {
  try {return JSON.parse(ether.kv.get(statusKey(key)) || "{}");}
  catch {return {};}
}

export function setServiceStatus(key:string, status:ServiceStatus) {
  ether.kv.put(statusKey(key), JSON.stringify({...serviceStatus(key),...status}));
}
