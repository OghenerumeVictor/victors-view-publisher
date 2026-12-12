// Offline inventory and explicit, reversible quarantine. Never permanently deletes media.
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const day=24*60*60*1000;
const safeName=name=>typeof name==='string'&&/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,180}$/.test(name);
export async function inventory(root,{now=Date.now()}={}) {
  const posts=JSON.parse(await fs.readFile(path.join(root,'data','posts.json'),'utf8'));
  if(!Array.isArray(posts))throw Error('Unexpected post history; refusing to scan.');
  const refs=new Set();
  for(const post of posts){
    if(!post||typeof post!=='object')throw Error('Invalid post record; refusing to scan.');
    for(const m of [post.media,post.media?.optimized])if(m){if(!safeName(m.filename))throw Error('Unexpected media reference; refusing to scan.');refs.add(m.filename);}
  }
  const dir=path.join(root,'uploads');
  if(!(await fs.lstat(dir)).isDirectory())throw Error('Uploads must be a real directory.');
  let total=0,referenced=0,candidates=0,protectedBytes=0;const files=[];
  for(const entry of await fs.readdir(dir,{withFileTypes:true})){
    if(!entry.isFile())continue;
    const st=await fs.lstat(path.join(dir,entry.name));if(!st.isFile())continue;
    total+=st.size;
    if(refs.has(entry.name)){referenced+=st.size;continue;}
    if(now-st.mtimeMs<day||!safeName(entry.name)){protectedBytes+=st.size;continue;}
    candidates+=st.size;files.push({name:entry.name,size:st.size});
  }
  return {files,total,referenced,candidates,protectedBytes};
}
export async function quarantine(root,name) {
  if(!safeName(name))throw Error('Provide exactly one filename from the report, not a path.');
  const {files}=await inventory(root);
  if(!files.some(f=>f.name===name))throw Error('File is referenced, missing, protected or too recent. Nothing moved.');
  const q=path.join(root,'data','media-quarantine');await fs.mkdir(q,{recursive:true});
  if(!(await fs.lstat(q)).isDirectory())throw Error('Quarantine must be a real directory.');
  const target=path.join(q,randomUUID()+'-'+name);
  // Unique name, same project. No unlink or permanent deletion.
  await fs.rename(path.join(root,'uploads',name),target);
  return target;
}
async function main(){
  const root=process.cwd();const args=process.argv.slice(2);
  if(args.length===3&&args[0]==='--quarantine'&&args[2]==='--server-stopped'){
    const target=await quarantine(root,args[1]);console.log('Moved to quarantine:',target);console.log('To restore, stop the server and move it back to uploads using its original filename. Quarantine still uses disk space.');return;
  }
  if(args.length)throw Error('Usage: node scripts/media-storage.mjs [--quarantine FILENAME --server-stopped]');
  const report=await inventory(root);
  for(const f of report.files)console.log(`${(f.size/1024**2).toFixed(1)} MiB\t${f.name}`);
  console.log(JSON.stringify({totalGiB:report.total/1024**3,referencedGiB:report.referenced/1024**3,protectedUnreferencedGiB:report.protectedBytes/1024**3,olderUnreferencedGiB:report.candidates/1024**3},null,2));
  console.log('Report only. Unreferenced means absent from current posts.json, not proven disposable. No files changed. Stop the app and all its FFmpeg jobs before quarantine.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
