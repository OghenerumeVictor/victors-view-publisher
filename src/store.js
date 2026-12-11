import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const dbPath = path.join(process.cwd(), 'data', 'posts.json');
let queue = Promise.resolve();
function serial(fn) { const task = queue.then(fn); queue = task.catch(() => {}); return task; }
export async function readPosts() {
  try { return JSON.parse((await fs.readFile(dbPath, 'utf8')) || '[]'); }
  catch (err) { if (err.code === 'ENOENT') return []; throw err; }
}
async function persist(posts) {
  await fs.mkdir(path.dirname(dbPath), {recursive:true});
  const temp = dbPath + '.' + randomUUID() + '.tmp';
  try { await fs.writeFile(temp, JSON.stringify(posts,null,2)); await fs.rename(temp,dbPath); }
  finally { await fs.rm(temp,{force:true}); }
}
export function writePosts(posts) { return serial(() => persist(posts)); }
export function addPost(post) { return serial(async () => { const posts=await readPosts(); posts.unshift(post); await persist(posts); return post; }); }
export function updatePost(id,patch) { return serial(async () => { const posts=await readPosts(); const i=posts.findIndex(p=>p.id===id); if(i<0)return null; posts[i]={...posts[i],...patch,updatedAt:new Date().toISOString()}; await persist(posts); return posts[i]; }); }
// Serialize the entire simulated attempt to prevent duplicate execution for the same saved post.
export function simulateOnce(id, publish) { return serial(async () => {
  const posts=await readPosts(); const i=posts.findIndex(p=>p.id===id);
  if(i<0)return {code:404,error:'Post not found'};
  const post=posts[i];
  if(['published','simulated','simulation_failed'].includes(post.status))return {code:200,post};
  if(post.status!=='ready')return {code:409,error:'Only ready posts can be simulated.'};
  const results=await publish(post);
  const failed=results.some(r=>r.status==='error'||r.status==='skipped');
  posts[i]={...post,status:failed?'simulation_failed':'simulated',publishResults:results,attemptedAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  await persist(posts); return {code:200,post:posts[i]};
}); }

// Persist the intent BEFORE sending a live request. Never automatically retry an
// in-flight or uncertain attempt, including after a server restart.
export function liveOnce(id,publish,validate) { return serial(async()=>{
  const posts=await readPosts();const i=posts.findIndex(p=>p.id===id);
  if(i<0)return {code:404,error:'Post not found'};
  const post=posts[i];
  if(['live_published','live_failed','live_unknown','live_pending'].includes(post.status))return {code:200,post};
  if(post.status!=='ready')return {code:409,error:'Only ready posts can be published live.'};
  const invalid=validate(post);if(invalid)return {code:400,error:invalid};
  posts[i]={...post,status:'live_pending',attemptedAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  await persist(posts);
  let r;
  try {r=await publish(post);}catch{r={platform:'facebook',status:'unknown',message:'Outcome uncertain. Check Facebook before creating another post.'};}
  const status=r.status==='published'?'live_published':r.status==='error'?'live_failed':'live_unknown';
  posts[i]={...posts[i],status,publishResults:[r],updatedAt:new Date().toISOString(),...(status==='live_published'?{publishedAt:new Date().toISOString()}: {})};
  await persist(posts);return {code:200,post:posts[i]};
});}
