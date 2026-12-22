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
  if(['live_published','live_failed','live_unknown','live_pending','live_accepted','live_processing','live_ready'].includes(post.status))return {code:200,post};
  if(post.status!=='ready')return {code:409,error:'Only ready posts can be published live.'};
  const invalid=validate(post);if(invalid)return {code:400,error:invalid};
  posts[i]={...post,status:'live_pending',attemptedAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  await persist(posts);
  let r;
  const checkpoint=async(progress)=>{
    // Called only inside this serialized attempt, so the checkpoint is atomic
    // and does not try to acquire the same store queue again.
    const {stage,method,transferredBytes,totalBytes,mediaId,uploadSessionId,igUserId,publishId}=progress;
    posts[i]={...posts[i],uploadProgress:{stage,method,transferredBytes,totalBytes,mediaId,uploadSessionId,igUserId,publishId},updatedAt:new Date().toISOString()};
    await persist(posts);
  };
  try {r=await publish(post,checkpoint);}catch{r={platform:post.platforms?.[0]||'facebook',status:'unknown',message:'Outcome uncertain. Check the selected platform before creating another post.'};}
  const status=r.status==='published'?'live_published':r.status==='error'?'live_failed':r.status==='accepted'?'live_accepted':r.status==='processing'?'live_processing':'live_unknown';
  posts[i]={...posts[i],status,publishResults:[r],updatedAt:new Date().toISOString(),...(status==='live_published'?{publishedAt:new Date().toISOString()}: {})};
  await persist(posts);return {code:200,post:posts[i]};
});}

// One confirmation sends a saved master to every planned destination.
// Each result is stored before the next destination starts. An uncertain
// result is kept and is never retried from this path.
export function liveMany(id, run, statusFor) { return serial(async () => {
  const posts = await readPosts(); const i = posts.findIndex(p => p.id === id);
  if (i < 0) return { code: 404, error: 'Post not found' };
  const post = posts[i];
  if (['live_published','live_failed','live_unknown','live_pending','live_accepted','live_processing','live_ready'].includes(post.status)) return { code: 200, post };
  if (post.status !== 'ready' || !post.publishPlan?.length || !post.media?.master) return { code: 409, error: 'Only a ready master can be sent to platforms.' };
  const now = new Date().toISOString();
  posts[i] = { ...post, status: 'live_pending', attemptedAt: now, updatedAt: now, publishResults: [] };
  await persist(posts);
  const results = [];
  const checkpoint = async (progress) => {
    const { stage, method, transferredBytes, totalBytes, mediaId, uploadSessionId, igUserId, publishId } = progress || {};
    posts[i] = { ...posts[i], uploadProgress: { stage, method, transferredBytes, totalBytes, mediaId, uploadSessionId, igUserId, publishId }, updatedAt: new Date().toISOString() };
    await persist(posts);
  };
  const save = async (result) => {
    results.push(result);
    posts[i] = { ...posts[i], publishResults: [...results], updatedAt: new Date().toISOString() };
    await persist(posts);
  };
  try { await run(posts[i], checkpoint, save); }
  catch { await save({ platform: 'publisher', status: 'unknown', message: 'Outcome uncertain. Check each platform before creating another post.' }); }
  const status = statusFor(results);
  posts[i] = { ...posts[i], status, publishResults: results, updatedAt: new Date().toISOString(), ...(status === 'live_published' ? { publishedAt: new Date().toISOString() } : {}) };
  await persist(posts);
  return { code: 200, post: posts[i] };
}); }

// Refresh a saved accepted media result without issuing any publish request.
export function refreshAcceptedMedia(id,check) { return serial(async()=>{
  const posts=await readPosts();const i=posts.findIndex(p=>p.id===id);
  if(i<0)return {code:404,error:'Post not found'};
  const post=posts[i], result=post.publishResults?.[0];
  if(post.status!=='live_accepted'||result?.platform!=='facebook'||!['video','reel'].includes(result.kind)||typeof result.mediaId!=='string'||!/^\d+$/.test(result.mediaId))return {code:409,error:'Only accepted Facebook videos or Reels can be refreshed.'};
  const checked=await check(result);
  const now=new Date().toISOString();
  if(checked.state==='published'||checked.state==='failed'){
    const published=checked.state==='published';
    posts[i]={...post,status:published?'live_published':'live_failed',publishResults:[{...result,status:published?'published':'error',message:checked.message}],mediaStatusCheckedAt:now,updatedAt:now,...(published?{publishedAt:now}:{})};
  } else {
    posts[i]={...post,mediaStatusCheckedAt:now,mediaStatusMessage:checked.message,updatedAt:now};
  }
  await persist(posts);return {code:200,post:posts[i]};
});}

// Read-only status refresh for accepted or processing TikTok and YouTube attempts.
export function refreshRemoteStatus(id,check) { return serial(async()=>{
  const posts=await readPosts();const i=posts.findIndex(p=>p.id===id);
  if(i<0)return {code:404,error:'Post not found'};
  const post=posts[i], result=post.publishResults?.[0];
  if(!['live_accepted','live_processing'].includes(post.status)||!result)return {code:409,error:'Only accepted or processing posts can be refreshed.'};
  const checked=await check(result, post);
  const now=new Date().toISOString();
  if(checked.state==='published'||checked.state==='PUBLISH_COMPLETE'){
    posts[i]={...post,status:'live_published',publishResults:[{...result,status:'published',message:checked.message,...(checked.postId?{postId:checked.postId}:{}),...(checked.permalink?{permalink:checked.permalink}:{})}],mediaStatusCheckedAt:now,updatedAt:now,publishedAt:post.publishedAt||now};
  } else if(checked.state==='failed'||checked.state==='FAILED'){
    posts[i]={...post,status:'live_failed',publishResults:[{...result,status:'error',message:checked.message}],mediaStatusCheckedAt:now,updatedAt:now};
  } else {
    posts[i]={...post,mediaStatusCheckedAt:now,mediaStatusMessage:checked.message,updatedAt:now};
  }
  await persist(posts);return {code:200,post:posts[i]};
});}


// Recovery only uses IDs stored by this application, never IDs supplied in a request.
// The legacy polling checkpoint proves that no publish request had begun.
function instagramResult(post) {
  return (post.publishResults || []).find(result => result.platform === 'instagram') || null;
}
function mergeInstagramResult(post, result) {
  const others = (post.publishResults || []).filter(item => item.platform !== 'instagram');
  const order = (post.publishPlan || []).map(item => item.platform);
  const merged = [...others, result];
  if (!order.length) return post.platforms?.length === 1 ? [result] : merged;
  return merged.sort((a, b) => order.indexOf(a.platform) - order.indexOf(b.platform));
}
function recoveredStatus(post, checked, canComplete, prepublish, fallback) {
  const single = post.platforms?.length === 1 && post.platforms[0] === 'instagram';
  if (single) {
    if (checked.state === 'PUBLISHED') return 'live_published';
    if (['ERROR', 'EXPIRED'].includes(checked.state)) return 'live_failed';
    if (canComplete) return 'live_ready';
    if (prepublish && checked.state === 'IN_PROGRESS') return 'live_processing';
    return fallback;
  }
  const others = (post.publishResults || []).filter(result => result.platform !== 'instagram');
  const otherSuccess = others.some(result => ['published', 'accepted', 'share_pending'].includes(result.status));
  if (checked.state === 'PUBLISHED') return others.length && others.every(result => ['published', 'accepted', 'share_pending', 'skipped'].includes(result.status)) ? 'live_published' : 'live_accepted';
  if (['ERROR', 'EXPIRED'].includes(checked.state)) return otherSuccess ? 'live_accepted' : 'live_failed';
  if (canComplete) return 'live_ready';
  if (prepublish && checked.state === 'IN_PROGRESS') return 'live_processing';
  return fallback;
}
function instagramSaved(post) {
  if (!Array.isArray(post.platforms) || !post.platforms.includes('instagram') || !['live_processing','live_ready','live_pending','live_failed','live_unknown','live_published','live_accepted'].includes(post.status)) return null;
  const r = instagramResult(post);
  const p = post.uploadProgress;
  const session = p?.method === 'instagram_resumable' || p?.method === 'instagram_video_url' ? p.uploadSessionId : undefined;
  if (r?.containerId && session && r.containerId !== session) return null;
  const containerId = r?.containerId || session;
  if (!/^\d+$/.test(containerId || '') && !/^\d+$/.test(r?.mediaId || '')) return null;
  const attempted = Boolean(post.instagramPublishIntentAt || r?.publicationAttempted === true || r?.mediaId || p?.stage === 'ig_publish' || r?.diagnostic?.stage === 'ig_publish' || post.status === 'live_published');
  const prepublish = !attempted && Boolean(r?.publicationAttempted === false || p?.stage === 'ig_processing' || p?.stage === 'ig_upload' || r?.message?.includes('No publication request was sent. Container ID retained.'));
  return { ...r, platform: 'instagram', kind: 'reel', containerId, igUserId: r?.igUserId || p?.igUserId, prepublish, attempted };
}
export function recoverInstagram(id, { check, publish, complete = false, accountId }) { return serial(async () => {
  const posts = await readPosts(); const i = posts.findIndex(p => p.id === id);
  if (i < 0) return { code: 404, error: 'Post not found' };
  const post = posts[i], saved = instagramSaved(post);
  if (!saved) return { code: 409, error: 'No recoverable Instagram attempt found.' };
  if (saved.igUserId && saved.igUserId !== accountId) return { code: 409, error: 'Saved attempt belongs to a different Instagram account.' };
  if (complete && !saved.prepublish) return { code: 409, error: 'Publication may already have been attempted. Check status; no repeated request allowed.' };
  const checked = await check(saved);
  const now = new Date().toISOString();
  const { prepublish, attempted, ...result } = saved;
  const canComplete = prepublish && checked.state === 'FINISHED';
  const nextStatus = recoveredStatus(post, checked, canComplete, prepublish, post.status);
  const igStatus = checked.state === 'PUBLISHED' ? 'published' : nextStatus === 'live_processing' ? 'processing' : canComplete ? 'ready_to_publish' : ['ERROR', 'EXPIRED'].includes(checked.state) ? 'error' : result.status || 'unknown';
  posts[i] = { ...post, status: nextStatus, instagramCanComplete: canComplete, mediaStatusCheckedAt: now, mediaStatusMessage: checked.message, updatedAt: now, publishResults: mergeInstagramResult(post, { ...result, status: igStatus, containerStatus: checked.state, publicationAttempted: attempted ? true : prepublish ? false : undefined, message: checked.message, ...(checked.verified ? { verified: true } : {}), ...(checked.permalink ? { permalink: checked.permalink } : {}) }) };
  if (checked.state === 'PUBLISHED' && post.platforms?.length === 1) posts[i].publishedAt ||= now;
  await persist(posts);
  if (!complete || !canComplete) return { code: 200, post: posts[i] };
  // Durable intent before POST. A crash or ambiguous response permanently blocks
  // another publish call from this recovery path, including after restart.
  posts[i] = { ...posts[i], status: 'live_pending', instagramCanComplete: false, instagramPublishIntentAt: now, publishResults: mergeInstagramResult(posts[i], { ...instagramResult(posts[i]), publicationAttempted: true, status: 'unknown' }) };
  await persist(posts);
  let r;
  try { r = await publish(saved); } catch { r = { status: 'unknown', message: 'Publication outcome uncertain; check Instagram status.' }; }
  const published = r.status === 'published' && /^\d+$/.test(r.mediaId || '');
  if (published) {
    try { const verified = await check({...saved,...r}); if (verified.verified) r={...r,verified:true,...(verified.permalink?{permalink:verified.permalink}:{})}; } catch {}
  }
  const publishedStatus = post.platforms?.length === 1 ? 'live_published' : 'live_accepted';
  posts[i] = { ...posts[i], status: published ? publishedStatus : 'live_unknown', publishResults: mergeInstagramResult(posts[i], { ...result, ...r, platform: 'instagram', publicationAttempted: true }), updatedAt: new Date().toISOString(), ...(published && post.platforms?.length === 1 ? { publishedAt: new Date().toISOString() } : {}) };
  await persist(posts);
  return { code: 200, post: posts[i] };
}); }

// Finish destinations that never started after an interrupted one-button send.
// Instagram is never retried from this path.
export function resumeMany(id, run, statusFor) { return serial(async () => {
  const posts = await readPosts(); const i = posts.findIndex(p => p.id === id);
  if (i < 0) return { code: 404, error: 'Post not found' };
  const post = posts[i];
  if (!post.publishPlan?.length || !post.media?.master) return { code: 409, error: 'Only a saved master can finish remaining platforms.' };
  if (!['live_failed', 'live_accepted', 'live_pending'].includes(post.status)) return { code: 409, error: 'This post has no interrupted send to finish.' };
  const results = [...(post.publishResults || [])];
  const instagram = results.find(result => result.platform === 'instagram');
  if (post.platforms?.includes('instagram')) {
    if (!instagram) return { code: 409, error: 'Check the saved Instagram attempt before sending the remaining platforms.' };
    if (['unknown', 'processing', 'ready_to_publish'].includes(instagram.status)) return { code: 409, error: 'Instagram outcome is still uncertain. Check Instagram before sending anything else.' };
  }
  if (results.some(result => result.status === 'unknown')) return { code: 409, error: 'An earlier platform outcome is uncertain. Check that platform before sending anything else.' };
  const pending = post.publishPlan.filter(item => !results.some(result => result.platform === item.platform));
  if (!pending.length) return { code: 200, post };
  const now = new Date().toISOString();
  posts[i] = { ...post, status: 'live_pending', updatedAt: now };
  await persist(posts);
  const checkpoint = async (progress) => {
    const { stage, method, transferredBytes, totalBytes, mediaId, uploadSessionId, igUserId, publishId } = progress || {};
    posts[i] = { ...posts[i], uploadProgress: { stage, method, transferredBytes, totalBytes, mediaId, uploadSessionId, igUserId, publishId }, updatedAt: new Date().toISOString() };
    await persist(posts);
  };
  const save = async (result) => {
    results.push(result);
    posts[i] = { ...posts[i], publishResults: [...results], updatedAt: new Date().toISOString() };
    await persist(posts);
  };
  try { await run({ ...posts[i], publishResults: results, publishPlan: pending }, checkpoint, save); }
  catch { await save({ platform: 'publisher', status: 'unknown', message: 'Outcome uncertain. Check each platform before creating another post.' }); }
  const status = statusFor(results);
  posts[i] = { ...posts[i], status, publishResults: results, updatedAt: new Date().toISOString(), ...(status === 'live_published' ? { publishedAt: new Date().toISOString() } : {}) };
  await persist(posts);
  return { code: 200, post: posts[i] };
}); }
