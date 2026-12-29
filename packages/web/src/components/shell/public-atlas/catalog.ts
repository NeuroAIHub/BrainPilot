import {expandCatalog,type Expansion,type Catalog} from "./records";
import type {Assets} from "./AtlasSurface";
import type {Values} from "./surface";
import raw from "./data/catalog.json";
import attribution from "./data/licenses.txt?raw";

import additional from "./data/expanded/catalog.json";
import expandedTerms from "./data/expanded/licenses.txt?raw";
import parcels from "./data/parcellation/atlas.json";
import parcelTerms from "./data/parcellation/licenses.txt?raw";
import {networks} from "./networks";
export const licenses=[expandedTerms,parcelTerms,attribution].join("\n\n");
export const catalog=expandCatalog(raw as Catalog,additional as Expansion);

// A catalogue entry is not redistribution permission. Import each reviewed
// projection explicitly so a stray or restricted file cannot enter the build.
const available:Record<string,()=>Promise<Values>>={
  "50291":async()=>(await import("./data/expanded/values/50291.json")).default,
  "790833":async()=>(await import("./data/expanded/values/790833.json")).default,
  "869461":async()=>(await import("./data/expanded/values/869461.json")).default,
  "869463":async()=>(await import("./data/expanded/values/869463.json")).default,
  "42332":async()=>(await import("./data/expanded/values/42332.json")).default,
  "42333":async()=>(await import("./data/expanded/values/42333.json")).default,
  "65133":async()=>(await import("./data/expanded/values/65133.json")).default,
  "787859":async()=>(await import("./data/values/787859.json")).default,
  "787866":async()=>(await import("./data/values/787866.json")).default,
  "23670":async()=>(await import("./data/values/23670.json")).default,
  "459291":async()=>(await import("./data/values/459291.json")).default,
  "45463":async()=>(await import("./data/values/45463.json")).default,
  "840244":async()=>(await import("./data/values/840244.json")).default,
  "1082165":async()=>(await import("./data/values/1082165.json")).default,
  "1082166":async()=>(await import("./data/values/1082166.json")).default,
  "787858":async()=>(await import("./data/values/787858.json")).default,
};
if(catalog.maps.some(m=>m.available!==Object.prototype.hasOwnProperty.call(available,m.id)))throw Error("Atlas assets do not match catalogue");
export const assets:Assets={
  reference:networks(parcels),
  mesh:async()=>(await import("./data/mesh.json")).default,
  values:async(id:string)=>{
    const load=available[id];
    if(!load)throw Error("Missing map");
    return load();
  },
};
