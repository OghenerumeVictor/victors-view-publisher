// Media preparation and transport for an authorized Page. No automatic POST retries.
import {openSavedMedia} from './saved-media.js';
import {messageFor as platformMessage} from './caption.js';
import {liveConfig, verifyFacebook, publishLiveText, validateLiveText} from './facebook-live.js';
const GRAPH='https://graph.facebook.com/v25.0';
const VIDEO='https://graph-video.facebook.com/v25.0';
const MAX_IMAGE=10_000_000, MAX_VIDEO=500_000_000; // conservative application limits
const imageTypes=new Set(['image/jpeg','image/png','image/bmp','image/gif','image/tiff']);
const videoTypes=new Set(['video/mp4','video/quicktime']);
const result=(status,message,extra={})=>({platform:'facebook',status,message,at:new Date().toISOString(),...extra});
const numericId=x=>typeof x==='string'&&/^\d+$/.test(x);
const postId=x=>typeof x==='string'&&/^\d+(?:_\d+)?$/.test(x);
const messageFor=p=>platformMessage(p,'facebook');
function mediaError(m,kind){
 if(!m||typeof m.filename!=='string'||! /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,180}$/.test(m.filename))return 'Invalid saved media filename.';
 if(!Number.isSafeInteger(m.size)||m.size<=0)return 'Invalid saved media size.';
 if(kind==='image')return !imageTypes.has(m.mimetype)?'Use JPEG, PNG, BMP, GIF or TIFF.':m.size>MAX_IMAGE?'Photo exceeds the 10 MB application limit.':null;
 if(!videoTypes.has(m.mimetype)||m.size>MAX_VIDEO)return 'Use MP4 or MOV up to 500 MB for this release; try optimization.';
 const d=m.metadata;
 if(!d||!Number.isFinite(d.width)||!Number.isFinite(d.height)||d.width<=0||d.height<=0||!Number.isFinite(d.duration)||d.duration<=0||d.codec!=='h264')return 'Video needs FFprobe metadata and H.264 encoding. Try MP4 optimization.';
 if(kind==='reel'&&(d.width<540||d.height<960||Math.abs(d.width/d.height-9/16)>0.005||d.duration<4||d.duration>60))return 'This release accepts 9:16 Reels of 4–60 seconds at 540×960 or higher.';
 return null;
}
export function planMedia(post){
 if(!Array.isArray(post.platforms)||post.platforms.length!==1||post.platforms[0]!=='facebook')return {error:'Select Facebook only for live publishing.'};
 if(!post.media)return {error:validateLiveText(post),kind:'text'};
 const type=post.media.mimetype;
 const kind=typeof type==='string'&&type.startsWith('image/')?'image':typeof type==='string'&&type.startsWith('video/')?(post.facebookVideoKind==='reel'?'reel':'video'):null;
 if(!kind)return {error:'Unsupported media type.'};
 if(kind!=='image'&&post.facebookVideoKind!=null&&!['video','reel'].includes(post.facebookVideoKind))return {error:'Invalid Facebook video format selection.'};
 const optimized=kind!=='image'&&post.media.optimized&&!mediaError(post.media.optimized,kind)?post.media.optimized:null;
 const media=optimized||post.media;
 return {kind,media,optimized:Boolean(optimized),error:mediaError(media,kind)};
}
export function validateLivePost(post){return planMedia(post).error||null;}
async function request(fetcher,url,options,timeout=15000){
 const r=await fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(timeout)});
 return {ok:r.ok,status:r.status,data:await r.json()};
}
function rejected(r){return r.status>=400&&r.status<500&&r.status!==408&&Boolean(r.data?.error);}
function failure(r,extra={}){return rejected(r)?result('error',`Facebook rejected the request (HTTP ${r.status}, code ${Number(r.data.error.code)||'unknown'}).`,extra):result('unknown','Facebook outcome uncertain. Check the Page before creating another post.',extra);}
const unknown=extra=>result('unknown','Facebook outcome uncertain. Check the Page before creating another post.',extra);
export async function publishLivePost(post,{config=liveConfig(),fetcher=fetch,uploadDir}={}){
 const plan=planMedia(post);
 if(plan.error)return result('error',plan.error);
 if(plan.kind==='text')return publishLiveText(post,{config,fetcher});
 const {kind,media,optimized}=plan;
 const extra={kind,optimized,mediaSize:media.size};
 let blob;
 try{blob=await openSavedMedia(uploadDir,media);}catch{return result('error','Saved media file is missing, changed or unreadable.',extra);}
 const connection=await verifyFacebook({config,fetcher});
 if(!connection.connected)return result('error',connection.message,extra);
 const auth={Authorization:`Bearer ${config.token}`};
 const description=messageFor(post);
 if(kind==='image'||kind==='video'){
  try{
   const body=new FormData();body.append('source',blob,media.filename);body.append(kind==='image'?'caption':'description',description);body.append('published','true');
   const url=(kind==='image'?GRAPH:VIDEO)+`/${config.pageId}/${kind==='image'?'photos':'videos'}`;
   const r=await request(fetcher,url,{method:'POST',headers:auth,body},kind==='image'?120000:30*60*1000);
   if(!r.ok||r.data?.error)return failure(r,extra);
   if(!numericId(r.data?.id))return unknown(extra);
   const ids={...extra,mediaId:r.data.id,...(postId(r.data.post_id)?{postId:r.data.post_id}:{})};
   return kind==='image'?result('published','Facebook accepted the photo post.',ids):result('accepted','Facebook accepted the video upload; processing and visibility are not yet verified.',ids);
  }catch{return unknown(extra);}
 }
 // Reels: create upload session, transfer binary, then explicitly finish.
 let videoId;
 try{
  const form=fields=>({method:'POST',headers:{...auth,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields)});
  const endpoint=GRAPH+`/${config.pageId}/video_reels`;
  const start=await request(fetcher,endpoint,form({upload_phase:'start'}));
  if(!start.ok||start.data?.error)return failure(start,extra);
  if(!numericId(start.data?.video_id))return unknown(extra);
  videoId=start.data.video_id;
  // Only use the exact Meta upload origin and session path. Never forward tokens elsewhere.
  const upload=new URL(start.data.upload_url);
  if(upload.origin!=='https://rupload.facebook.com'||upload.username||upload.password||upload.hash||upload.search||! [`/video-upload/v25.0/${videoId}`,`/video-upload/${videoId}`].includes(upload.pathname))return result('error','Facebook returned an unexpected Reel upload URL; transfer stopped.',{...extra,mediaId:videoId});
  const sent=await request(fetcher,upload.href,{method:'POST',headers:{Authorization:`OAuth ${config.token}`,offset:'0',file_size:String(blob.size),'Content-Type':'application/octet-stream'},body:blob},30*60*1000);
  if(!sent.ok||sent.data?.error)return failure(sent,{...extra,mediaId:videoId});
  if(sent.data?.success!==true)return unknown({...extra,mediaId:videoId});
  const finish=await request(fetcher,endpoint,form({upload_phase:'finish',video_id:videoId,video_state:'PUBLISHED',description}),120000);
  if(!finish.ok||finish.data?.error)return failure(finish,{...extra,mediaId:videoId});
  if(finish.data?.success!==true)return unknown({...extra,mediaId:videoId});
  return result('accepted','Facebook accepted the Reel publication request; processing and visibility are not yet verified.',{...extra,mediaId:videoId,...(postId(finish.data.post_id)?{postId:finish.data.post_id}:{})});
 }catch{return unknown({...extra,...(videoId?{mediaId:videoId}:{})});}
}
