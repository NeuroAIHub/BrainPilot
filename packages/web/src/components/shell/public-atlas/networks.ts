import type {T} from "./records";

type Parcel={id:number;name:string;hemisphere:string;network:string;networkZh:string;networkCode:string};
export type Reference={id:string;name:string;nameZh:string;space:string;leftCount:number;labels:number[];
 parcels:Parcel[];sourceUrl:string;doi:string;credit:string;license:string};

// Categorical colours for the seven networks. No interpolation between labels.
export const networkKey=[
 ["Vis","视觉","Visual",[134,66,153]],
 ["SomMot","躯体运动","Somatomotor",[72,139,192]],
 ["DorsAttn","背侧注意","Dorsal attn.",[51,149,88]],
 ["SalVentAttn","显著性 / 腹侧注意","Salience / ventral attn.",[213,103,196]],
 ["Limbic","边缘","Limbic",[222,199,120]],
 ["Cont","控制","Control",[229,144,48]],
 ["Default","默认模式","Default",[198,73,81]],
] as const;
export function networks(raw:Reference){
 const byId=new Map<number,Parcel>();
 const palette=new Map<string,readonly number[]>(networkKey.map(([code,,,rgb])=>[code,rgb]));
 if(raw.space!=="fsaverage5"||raw.leftCount!==10242||raw.labels.length!==20484||raw.parcels.length!==100
    ||raw.id!=="schaefer2018-100-7"||raw.doi!=="10.1093/cercor/bhx179"||
    !raw.sourceUrl.startsWith("https://github.com/ThomasYeoLab/CBIG/tree/"))throw Error("Invalid reference");
 for(const p of raw.parcels){
   if(!Number.isInteger(p.id)||p.id<1||p.id>100||byId.has(p.id)||!palette.has(p.networkCode)||
    !p.network||!p.networkZh||p.hemisphere!==(p.id<=50?"L":"R")||!p.name.startsWith("7Networks_"+p.hemisphere+"H_"+p.networkCode+"_"))
     throw Error("Invalid parcel");
   byId.set(p.id,p);
 }
 if(!raw.labels.every((id,k)=>id===0||byId.get(id)?.hemisphere===(k<raw.leftCount?"L":"R"))
    ||new Set(raw.labels).size!==101)throw Error("Mismatched hemispheres");
 const parcel=(k:number)=>byId.get(raw.labels[k]);
 return {...raw,parcel,colors:raw.labels.map(id=>palette.get(byId.get(id)?.networkCode??"")??[202,205,209]),
  label(k:number,t:T){
    const p=parcel(k);
    return p?t(p.networkZh,p.network)+" · "+t("分区 ","Parcel ")+p.id:t("未标注分区","Unlabelled");
  }};
}
export type NetworkData=ReturnType<typeof networks>;
