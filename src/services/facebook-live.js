// Live text and read-only connection checks. Credentials stay server-side.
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
  if(!configured(config)) return {...result,reason:'configuration',message:'Live mode requires server-side Page configuration.'};
  try {
    const r=await graph(config,'/me?fields=id,name',{},fetcher);
    if(r.ok && String(r.data?.id)===config.pageId) return {...result,connected:true,pageName:r.data.name,message:`Page identity verified: ${r.data.name}. Live text only.`};
    const code=Number.isSafeInteger(r.data?.error?.code)?r.data.error.code:null;
    const subcode=Number.isSafeInteger(r.data?.error?.error_subcode)?r.data.error.error_subcode:null;
    const detail={httpStatus:r.status,errorCode:code,errorSubcode:subcode};
    if(code===190 && subcode===463) return {...result,...detail,reason:'expired',message:'Facebook authorization expired (190/463). Administrator reauthorization required.'};
    if(code===190 || r.status===401) return {...result,...detail,reason:'authorization',message:'Facebook authorization is invalid or revoked. Administrator verification required.'};
    if(r.ok && r.data?.id) return {...result,...detail,reason:'page_mismatch',message:'Facebook returned a different Page identity. Check server-side configuration.'};
    if(code===10 || code===200 || r.status===403) return {...result,...detail,reason:'permission',message:'Facebook denied access. Check Page permissions.'};
    return {...result,...detail,reason:'api_error',message:'Facebook could not verify the Page. Check connection and try refreshing.'};
  } catch {return {...result,reason:'network_or_response',message:'Facebook connection check failed (network or unreadable response).'};}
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
