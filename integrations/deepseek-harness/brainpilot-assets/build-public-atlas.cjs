const fs=require('node:fs'),p=require('node:path'),hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const R=p.resolve(process.argv[2]), A=p.resolve(process.argv[3]), WEB=p.join(R,'packages/web')
const read=k=>fs.readFileSync(p.join(R,k),'utf8').replaceAll('\r\n','\n')
const title='BrainPilot 0.4.1 · Public maps / 公开脑图'
if(JSON.parse(read('package.json')).version!=='0.4.1')throw Error('Expected the BrainPilot 0.4.1 source')
const license=[title,'Source: https://github.com/NeuroAIHub/BrainPilot/tree/b31e52ba795ed67baa3750927466080d14199c68','Launcher source: build-public-atlas.cjs (distributed alongside the page).','BrainPilot, AGPL-3.0-only',read('LICENSE'),...['react','react-dom','scheduler','lucide-react'].map(n=>n+'\n'+read('node_modules/'+n+'/LICENSE'))].join('\n\n')
const build=require(p.join(R,'node_modules/esbuild'))
const atlas=p.join(WEB,'src/components/shell/public-atlas')
const input=`
import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import "../../../styles/tokens.css";
import "../brainDataEntry.css";
import {MapBrowser} from "./MapBrowser";
import {catalog,assets,licenses} from "./catalog";
function Offline(){
 const [zh,language]=useState(true)
 const [dark,theme]=useState(false)
 return <main className="brain-workbench">
 <div className="brain-return">
 <b>BrainPilot 0.4.1　/　{zh?"公开脑图":"Public maps"}</b><span style={{marginRight:'auto'}}>{zh?"只读离线版 · 打开出处需联网":"Read-only · Source links need internet"}</span>
 <button type="button" onClick={()=>{theme(!dark);document.documentElement.dataset.theme=dark?"light":"dark"}}>{zh?(dark?"浅色":"深色"):(dark?"Light":"Dark")}</button>
 <button type="button" onClick={()=>{language(!zh);document.documentElement.lang=zh?"en":"zh-CN";}}>{zh?"English":"中文"}</button></div>
 <MapBrowser key={zh?"zh":"en"} {...{zh,catalog,assets}} licenses={licenses+"\\n\\n"+${JSON.stringify(license)}}/>
 </main>
}
createRoot(document.getElementById("app")).render(<Offline/>);`
const res=build.buildSync({stdin:{contents:input,resolveDir:atlas,loader:'tsx'},loader:{'.txt':'text'},nodePaths:[p.join(R,'node_modules')],bundle:true,write:false,jsx:'automatic',minify:true,legalComments:'inline',target:'es2020',outfile:'public.js'})
const text=ext=>res.outputFiles.find(f=>f.path.endsWith(ext)).text
const program=text('.js').replaceAll('</script','<\\/script')
const scriptHash=require('node:crypto').createHash('sha256').update(program).digest('base64')
const head=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; connect-src 'none'; img-src data: blob:; base-uri 'none'; object-src 'none'; form-action 'none'"><title>BrainPilot 0.4.1 · 公开脑图 · Public maps</title>`
const css='*{box-sizing:border-box}body{margin:0;font:14px/1.5 var(--font-sans)}main.brain-workbench{display:grid;grid-template-rows:auto minmax(0,1fr)}button{cursor:pointer}'
const html=head+'<style>'+text('.css')+css+'</style><div id="app"></div><script>'+text('.js').replaceAll('</script','<\\/script')+'</script></html>'
if(['/Users/','/private/','/srv/','/api/sessions','localhost','qa/','.edf','fixture.json'].some(t=>html.toLowerCase().includes(t.toLowerCase())))throw Error('unexpected source')
const f=p.join(A,'brainpilot-public-maps-0.4.1.html')
if(!html.includes(program))throw Error('Script bytes changed');fs.writeFileSync(f,html,{flag:'wx'});console.log(hash(html),Buffer.byteLength(html))
