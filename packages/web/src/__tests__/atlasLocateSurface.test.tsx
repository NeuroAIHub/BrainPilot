import { afterEach, describe, expect, it, vi } from "vitest";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { AtlasSurface } from "../components/shell/public-atlas/AtlasSurface";
import { assets, catalog } from "../components/shell/public-atlas/catalog";
import { draftCitation } from "../components/shell/public-atlas/records";
import { matchesReference, quotePoint, locateVertex } from "../components/shell/public-atlas/locate";
import { paint, prepareSurface, views } from "../components/shell/public-atlas/surface";
import { pick } from "../components/shell/public-atlas/viewport";
import mesh from "../components/shell/public-atlas/data/mesh.json";
import values from "../components/shell/public-atlas/data/expanded/values/50291.json";

const surface = prepareSurface(mesh);
const map = catalog.maps.find(m => m.id === "50291")!;
const zh = (cn:string) => cn;
function card(vertex:number|null, cn=true) {
  const lines = vertex===null ? "" : quotePoint(vertex,surface,values,map,assets.reference,(a,b)=>cn?a:b);
  return { text:draftCitation(map,lines,cn), title:map.title, detail:"untrusted", source:{id:map.id,zh:cn,vertex} };
}

describe("locating an existing selection",()=>{
  it.each([true,false])("checks the original language, title, DOI, value, parcel and exact map (Chinese=%s)",cn=>{
    const original=card(7295,cn);
    const valid=(c:typeof original)=>matchesReference(c,map,surface,values,assets.reference);
    expect(valid(original)).toBe(true);
    expect(valid(card(null,cn))).toBe(true);
    expect(valid({...original,source:{...original.source,vertex:11745}})).toBe(false);
    expect(valid({...original,source:{...original.source,zh:!cn}})).toBe(false);
    expect(valid({...original,source:{...original.source,id:"42332"}})).toBe(false);
    for (const token of [map.doi,"-20.271724","7295","7Networks_LH_SomMot_3","10.1093/cercor/bhx179"]){
      expect(original.text).toContain(token);
      expect(valid({...original,text:original.text.replace(token,"changed")})).toBe(false);
    }
    const unavailable=catalog.maps.find(m=>m.id==="3190")!;
    expect(matchesReference(card(null),unavailable,surface,values,assets.reference)).toBe(false);
  });

  it.each([[265,173],[740,480],[1250,862]])("uses the identical global vertex on both buffers at %ix%i", (w,h)=>{
    for (const k of [7295,11745]){
      const result=locateVertex(surface,values,k,w,h)!;
      expect(result.view.side).toBe(k===7295?"left":"right");
      expect(views.indexOf(result.view)).toBe(k===7295?0:1);
      expect(pick(result.field,result.pin.x,result.pin.y)?.vertex).toBe(k);
      const layer=paint(surface,values,result.view,w,h,assets.reference.colors,result.viewport);
      expect(pick(layer,result.pin.x,result.pin.y)?.vertex).toBe(k);
      expect(values.values[k]).toBe(k===7295?-20.271724:-45.85138);
      expect(assets.reference.parcel(k)?.id).toBe(k===7295?12:61);
    }
  });

  it("keeps zero, missing, and no parcel distinct",async()=>{
    const ale=await assets.values("65133");
    const zero=locateVertex(surface,ale,4850,430,300)!;
    const missing=locateVertex(surface,values,1591,430,300)!;
    expect(ale.values[zero.pin.vertex]).toBe(0);
    expect(values.values[missing.pin.vertex]).toBeNull();
    const blank=assets.reference.labels.indexOf(0);
    const noParcel=locateVertex(surface,values,blank,510,390)!;
    expect(assets.reference.parcel(noParcel.pin.vertex)).toBeUndefined();
  });

  it("finds a clicked fold invisible in all five standard views",()=>{
    const prior=paint(surface,values,{side:"left",yaw:17,pitch:-60},780,568,undefined,{zoom:3.75,panX:0,panY:.55});
    const k=8627;
    expect(prior.index.includes(k)).toBe(true);
    for(const view of views)expect(paint(surface,values,view,710,534).index.includes(k)).toBe(false);
    const result=locateVertex(surface,values,k,265,173)!;
    expect(pick(result.field,result.pin.x,result.pin.y)?.vertex).toBe(k);
  });

  it("never snaps to a visible neighbour on a completely occluded face",()=>{
    const box=prepareSurface({
      vertices:[-2,-2,-2, 2,-2,-2, 2,2,-2, -2,2,-2, -2,-2,2, 2,-2,2, 2,2,2, -2,2,2,
        0,0,0, .2,0,0, 0,.2,0, 9,9,9],
      faces:[0,1,2,0,2,3, 4,5,6,4,6,7, 0,1,5,0,5,4, 2,3,6,3,6,7, 0,4,7,0,7,3, 1,2,6,1,6,5, 8,9,10],
      leftCount:11,
    });
    const data={values:Array(12).fill(1),min:1,max:1};
    expect(locateVertex(box,data,8,400,300)).toBeUndefined();
    for(const v of [-1,12,5.5,Infinity,NaN])expect(locateVertex(box,data,v,200,140)).toBeUndefined();
  });
});

describe("asynchronous map loading",()=>{
  let ui: ReactTestRenderer | undefined;
  afterEach(()=>{act(()=>ui?.unmount());ui=undefined;vi.unstubAllGlobals();});
  it("discards a late loaded map and does not reuse a failed selection after map change",async()=>{
    const select=vi.fn(),onLocated=vi.fn();
    const other=catalog.maps.find(m=>m.id==="42332")!;
    let finish!:(v:typeof values)=>void;
    const delayed=new Promise<typeof values>(resolve=>{finish=resolve;});
    const slow={...assets,mesh:async()=>mesh,values:(id:string)=>id===map.id?delayed:Promise.reject(Error("test"))};
    const props={assets:slow,t:zh,select,onLocated};
    await act(async()=>{ui=create(<AtlasSurface {...props} locate={card(7295)} map={map}/>);});
    await act(async()=>{ui!.update(<AtlasSurface {...props} map={other}/>);});
    await act(async()=>{finish(values);});
    expect(select).not.toHaveBeenCalled();
    expect(onLocated).not.toHaveBeenCalled();
    expect(ui!.root.findByProps({role:"alert"}).findByType("button").children).toContain("重试");
  });
});
