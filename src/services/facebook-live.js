// Live text only. No credentials are exposed to the browser or stored in posts.
const base = 'https://graph.facebook.com/v25.0';
const outcome = (status,message,extra={}) => ({platform:'facebook',status,message,at:new Date().toISOString(),...extra});
export function liveConfig(env=process.env) {
  return {enabled:env.FACEBOOK_MODE==='live',pageId:env.FACEBOOK_PAGE_ID?.trim(),token:env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim()};
}
function configured(c) { return c.enabled && /^\d+$/.test(c.pageId||'') && Boolean(c.token); }
async function graph(c, path, options={}, fetcher=fetch) {
  const response=await fetcher(base+path,{...options,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:`Bearer ${c.token}`,...options.headers}});
  const data=await response.json();
  return {ok:response.ok,status:response.status,data};
}
export async function verifyFacebook({config=liveConfig(),fetcher=fetch}={}) {
  const result={platform:'facebook',connected:false,mode:'live',liveEnabled:config.enabled,capabilities:['text']};
  if(!configured(config)) return {...result,message:'Live mode requires server-side Page configuration.'};
  try {
    const r=await graph(config,'/me?fields=id,name',{},fetcher);
    if(r.ok && String(r.data?.id)===config.pageId) return {...result,connected:true,pageName:r.data.name,message:`Page identity verified: ${r.data.name}. Live text only.`};
    return {...result,message:'Page identity or authorization could not be verified.'};
  } catch {return {...result,message:'Facebook connection check failed.'};}
}
export function validateLiveText(post) {
  if(!Array.isArray(post.platforms)||post.platforms.length!==1||post.platforms[0]!=='facebook') return 'Select Facebook only for live text publishing.';
  if(post.media) return 'Live image, video and Reels publishing are not supported yet.';
  const caption=typeof post.platformCaptions?.facebook==='string'?post.platformCaptions.facebook.trim():'';
  const message=[caption||post.caption||'',post.hashtags||''].filter(Boolean).join('\n').trim();
  if(!message) return 'Enter a text caption or hashtags.';
  return null;
}
export async function publishLiveText(post,{config=liveConfig(),fetcher=fetch}={}) {
  const invalid=validateLiveText(post);
  if(invalid) return outcome('error',invalid);
  if(!configured(config)) return outcome('error','Live Facebook configuration is unavailable.');
  const connection=await verifyFacebook({config,fetcher});
  if(!connection.connected) return outcome('error',connection.message);
  const caption=typeof post.platformCaptions?.facebook==='string'?post.platformCaptions.facebook.trim():'';
  const message=[caption||post.caption||'',post.hashtags||''].filter(Boolean).join('\n').trim();
  try {
    const r=await graph(config,`/${config.pageId}/feed`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({message,published:'true'})},fetcher);
    if(r.ok && typeof r.data?.id==='string' && r.data.id) return outcome('published','Facebook accepted the post.',{postId:r.data.id});
    if(r.status>=400 && r.status<500 && r.data?.error && r.status!==408) return outcome('error',`Facebook rejected the request (HTTP ${r.status}, code ${Number(r.data.error.code)||'unknown'}).`);
    return outcome('unknown','Facebook outcome uncertain. Check the Page before creating another post.');
  } catch {return outcome('unknown','Facebook outcome uncertain. Check the Page before creating another post.');}
}
