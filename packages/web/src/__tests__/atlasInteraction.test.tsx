import {describe,expect,it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {MapSource} from "../components/shell/public-atlas/MapSource";
import {SearchRecovery} from "../components/shell/public-atlas/MapBrowser";
import {listFor, type Filter} from "../components/shell/public-atlas/MapCatalog";
import {assets,catalog} from "../components/shell/public-atlas/catalog";
import {Reading} from "../components/shell/public-atlas/MapDetails";

const t=(zh:string)=>zh;
const noop=()=>{};
const initial:Filter={mode:"local",query:"",selected:"50291"};
const map=catalog.maps.find(x=>x.id==="50291")!;
function recover(filter:Filter){
 const {more}=listFor(catalog.maps,filter);
 return renderToStaticMarkup(<SearchRecovery {...{filter,more,t,clear:noop,change:noop}}/>);
}
describe("Map selection, scope and navigation",()=>{
 it("returns to a real match when a scope excludes the selection",()=>{
  expect(listFor(catalog.maps,initial).records).toHaveLength(16);
  const lit=listFor(catalog.maps,{...initial,mode:"literature"});
  expect(lit.records).toHaveLength(19);
  expect(lit.map).not.toBe(map);
  expect(listFor(catalog.maps,{...initial,mode:"all"}).records).toHaveLength(121);
 });
 it("offers no false all-catalogue recovery for a true miss",()=>{
   const s=recover({...initial,query:"qqqq-404"});
   expect(s).toContain("清除搜索");
   expect(s).not.toContain("全部");
 });
 it("only offers matches that exist outside the current scope",()=>{
   expect(recover({...initial,query:"3190"})).toContain("查看全部 1 条匹配");
   const s=recover({...initial,mode:"literature",query:"工作记忆"});
   expect(s).toContain("改查“记忆”相关文献");
   expect(s.match(/查看全部/g)).toHaveLength(1);
 });
 it("links the word page explicitly, without passing its URL off as the paper",()=>{
   const m=catalog.maps.find(x=>x.id==="ns-memory")!;
   const view=renderToStaticMarkup(<Reading map={m} t={t}/>);
   expect(view.split(m.url)).toHaveLength(2);
   expect(view).toContain("noreferrer noopener");
   expect(view).toContain("不能替代单个实验");
 });
 it("renders the selected data with its own metric and derives the reference label separately",()=>{
   let called=false;
   const view=renderToStaticMarkup(<MapSource {...{map,t,zh:true,reference:assets.reference,point:{text:"",vertex:7295,value:-20.271724},clear:noop,review:()=>{called=true;return null;}}}/>);
   for(const word of ["≈ -20.27","T 值","左半球","躯体运动网络","分区 12","带回原对话","来源与解读"])expect(view).toContain(word);
   expect(view).not.toContain("7295");
   expect(called).toBe(false);
 });
 it("distinguishes zero from missing data",()=>{
  for(const [value,key] of [[null,"这里没有可用读数"],[0,">0</b>"]] as const){
    const page=renderToStaticMarkup(<MapSource {...{map,t,zh:true,reference:assets.reference,point:{text:"",vertex:7295,value},clear:noop}}/>);
    expect(page).toContain(key);expect(page).not.toContain("≈");expect(page).not.toContain("带回原对话");
  }
 });
});
