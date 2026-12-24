'use strict';
const {readFileSync,writeFileSync,mkdirSync}=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const esbuild=require('esbuild');
const dest=path.resolve(process.argv[2]||'dist/brain-lab/edf/assets');
const read=(f)=>readFileSync(path.join(__dirname,f),'utf8');
const hash=(x,fmt='hex')=>createHash('sha256').update(x).digest(fmt);
assert.equal(esbuild.version,'0.28.1','Use esbuild 0.28.1 to reproduce the pinned document');
const sources=read('source.sha256').trim().split('\n').map(line=>{
  const [digest,file]=line.split('  ');
  assert.equal(hash(read(file)),digest,file);
  return file;
});
const built=esbuild.buildSync({
  absWorkingDir:__dirname,entryPoints:['offline.js'],write:false,metafile:true,
  format:'iife',target:'es2022',minify:true,bundle:true,legalComments:'none',
  alias:{'local-data':'./data/data.js','local-mri':'./mri/mri.js'}
});
assert.deepEqual(Object.keys(built.metafile.inputs).sort(),sources.filter(p=>!p.endsWith('.css')).sort());
assert.equal(built.outputFiles.length,1);
const js=built.outputFiles[0].text;
const css=(read('data/data.css')+'\n'+read('mri/mri.css')).replace(/\r\n?/g,'\n');
if(/<\/script/i.test(js)||/<\/style|url\s*\(|@import/i.test(css))throw Error('unsafe markup');
const csp="default-src 'none'; connect-src 'none'; script-src 'sha256-"+hash(js,'base64')+"'; style-src 'sha256-"+hash(css,'base64')+"'; object-src 'none'; worker-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";
const html='<!doctype html><html lang="zh-CN" translate="no"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body spellcheck="false"><div id="local-root"></div><script>'+js+'</script></body></html>';
const doc=JSON.stringify(html);
const digest=hash(doc);
assert.equal(digest,'8186c78a364df8e9dbbf1f964fc474387e17b338f54a256468ee2eeb8380ff40');
const file='offline-'+digest.slice(0,16)+'.json';
mkdirSync(dest,{recursive:true});
writeFileSync(path.join(dest,file),doc);
console.log(JSON.stringify({file,digest,bytes:Buffer.byteLength(doc),csp,esbuild:esbuild.version,inputs:sources.length},null,2));
