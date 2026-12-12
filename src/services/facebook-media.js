// Media preparation and transport for an authorized Page. No automatic POST retries.
import {openSavedMedia} from './saved-media.js';
import {messageFor as platformMessage} from './caption.js';
import {liveConfig, verifyFacebook, publishLiveText, validateLiveText} from './facebook-live.js';
const GRAPH='https://graph.facebook.com/v25.0';
const VIDEO='https://graph-video.facebook.com/v25.0';
const MAX_IMAGE=10_000_000, MAX_VIDEO=500_000_000; // conservative application limits
const CHUNK_THRESHOLD=50*1024**2; // local routing policy, not a Meta limit
const MIN_REEL_SECONDS=3, DIRECT_REEL_SECONDS=90, MAX_REEL_SECONDS=210;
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
 if(kind==='reel'&&(d.width<540||d.height<960||Math.abs(d.width/d.height-9/16)>0.005||d.duration<MIN_REEL_SECONDS||d.duration>MAX_REEL_SECONDS))return 'Reel selection requires 9:16 video of 3–210 seconds (3m 30s maximum), at 540×960 or higher.';
 return null;
}
export function planMedia(post){
 if(!Array.isArray(post.platforms)||post.platforms.length!==1||post.platforms[0]!=='facebook')return {error:'Select Facebook only for live publishing.'};
 if(!post.media)return {error:validateLiveText(post),kind:'text'};
 const type=post.media.mimetype;
 const kind=typeof type==='string'&&type.startsWith('image/')?'image':typeof type==='string'&&type.startsWith('video/')?(post.facebookVideoKind==='reel'?'reel':'video'):null;
 if(!kind)return {error:'Unsupported media type.'};
 if(kind!=='image'&&post.facebookVideoKind!=null&&!['video','reel'].includes(post.facebookVideoKind))return {error:'Invalid Facebook video format selection.'};
 const candidate=kind!=='image'?post.media.optimized:null;
 const optimizedError=candidate?mediaError(candidate,kind):null;
 const optimized=Boolean(candidate&&!optimizedError);
 const media=optimized?candidate:post.media;
 const originalError=mediaError(media,kind);
 const error=originalError?(candidate?`Optimized copy: ${optimizedError}. Original: ${originalError}`:originalError):null;
 // Choose the endpoint before any network call; never retry a rejected Reel via another endpoint.
 const route=kind==='reel'&&!error&&media.metadata.duration>DIRECT_REEL_SECONDS?'video':kind;
 return {kind:route,requestedKind:kind,media,optimized,error};
}
export function validateLivePost(post){return planMedia(post).error||null;}
// Only allow fixed labels and numeric fields into persisted diagnostics.
// Never record raw exception messages, URLs, headers or response bodies.
const transportCodes=new Set(['ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ECONNRESET','EPIPE','ETIMEDOUT','ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET','UND_ERR_REQ_CONTENT_LENGTH_MISMATCH','UND_ERR_RES_CONTENT_LENGTH_MISMATCH','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT','ERR_TLS_CERT_ALTNAME_INVALID','ERR_INVALID_STATE']);
function transportProblem(error,stage){
 const code=[error?.cause?.code,error?.code].find(c=>transportCodes.has(c));
 const reason=error?.name==='TimeoutError'?'timeout':error?.name==='AbortError'?'aborted':error?.cause?.message==='unexpected redirect'?'redirect_blocked':code?'transport_error':'fetch_or_request_error';
 return {stage,reason,...(code?{transportCode:code}:{})};
}
function responseProblem(r,stage,reason){
 const d=r.data?.error;
 const safeInt=v=>Number.isSafeInteger(v)?v:undefined;
 const code=safeInt(d?.code),subcode=safeInt(d?.error_subcode);
 return {stage,reason,httpStatus:r.status,...(code!==undefined?{errorCode:code}:{}),...(subcode!==undefined?{errorSubcode:subcode}:{}),...(r.responseFormat?{responseFormat:r.responseFormat}:{})};
}
function diagnosticText(d){
 if(!d)return '';
 return ` [${[d.stage,d.reason,d.httpStatus!==undefined?`HTTP ${d.httpStatus}`:null,d.errorCode!==undefined?`code ${d.errorCode}`:null,d.errorSubcode!==undefined?`subcode ${d.errorSubcode}`:null,d.transportCode,d.responseFormat].filter(Boolean).join(' · ')}]`;
}
async function request(fetcher,url,options,timeout=15000){
 const r=await fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(timeout)});
 try{return {ok:r.ok,status:r.status,data:await r.json()};}
 catch{const type=r.headers?.get('content-type')||'';return {ok:r.ok,status:r.status,data:null,responseFormat:/json/i.test(type)?'invalid_json':/html/i.test(type)?'html':type?'non_json':'unknown_format'};}
}
function rejected(r){return r.status>=400&&r.status<500&&r.status!==408&&Boolean(r.data?.error);}
function failure(r,extra={},stage='media_request'){
 const diagnostic=responseProblem(r,stage,r.responseFormat?'unreadable_response':r.data?.error?'api_error':'http_error');
 if(r.status===413)return result('error','Facebook upload request was rejected as too large (HTTP 413).'+diagnosticText(diagnostic),{...extra,diagnostic});
 return rejected(r)?result('error',`Facebook rejected the request.${diagnosticText(diagnostic)}`,{...extra,diagnostic}):unknown(extra,diagnostic);
}
const unknown=(extra,diagnostic)=>result('unknown','Facebook outcome uncertain. Check the Page before creating another post.'+diagnosticText(diagnostic),{...extra,...(diagnostic?{diagnostic}:{})});
function invalidResponse(r,stage){return responseProblem(r,stage,r.responseFormat?'unreadable_response':'unexpected_response_shape');}
// The server supplies byte ranges. Do not split a requested range arbitrarily,
// retry a POST, switch endpoints, or finalize a partially transferred file.
function offset(value,total){
 if(typeof value!=='string' || !/^\d+$/.test(value))return null;
 const n=Number(value);return Number.isSafeInteger(n)&&n>=0&&n<=total?n:null;
}
function range(data,total,expected){
 const start=offset(data?.start_offset,total),end=offset(data?.end_offset,total);
 if(start===null||end===null||start!==expected||end<start|| (end===start&&start!==total))return null;
 return {start,end};
}
async function chunkVideo({blob,media,config,fetcher,auth,description,extra,onProgress}){
 const endpoint=VIDEO+`/${config.pageId}/videos`;
 const total=blob.size;
 let stage='video_start',sessionId,videoId,transferred=0;
 const details=()=>({...extra,uploadMethod:'chunked',...(sessionId?{uploadSessionId:sessionId}:{}),...(videoId?{mediaId:videoId}:{}),transferredBytes:transferred});
 const report=async(stage)=>onProgress({stage,method:'chunked',transferredBytes:transferred,totalBytes:total,...(sessionId?{uploadSessionId:sessionId}:{}),...(videoId?{mediaId:videoId}:{})});
 const send=(fields,chunk)=>{
  const body=new FormData();for(const [k,v] of Object.entries(fields))body.append(k,String(v));
  if(chunk)body.append('video_file_chunk',chunk,media.filename);
  return request(fetcher,endpoint,{method:'POST',headers:auth,body},chunk?30*60*1000:120000);
 };
 try{
  await report('video_start');
  const started=await send({upload_phase:'start',file_size:total});
  if(numericId(started.data?.upload_session_id))sessionId=started.data.upload_session_id;
  if(numericId(started.data?.video_id))videoId=started.data.video_id;
  if(!started.ok||started.data?.error)return failure(started,details(),stage);
  if(!sessionId||!videoId)return unknown(details(),invalidResponse(started,stage));
  let next=range(started.data,total,0);
  if(!next)return unknown(details(),invalidResponse(started,stage));
  stage='video_transfer';await report(stage);
  let count=0;
  while(next.start<total){
   // Bound runaway sessions and reject implausibly large requested chunks.
   if(++count>10000||next.end-next.start>100*1024**2)return unknown(details(),{stage,reason:'unsupported_chunk_range'});
   const part=blob.slice(next.start,next.end,media.mimetype);
   const response=await send({upload_phase:'transfer',upload_session_id:sessionId,start_offset:next.start},part);
   if(!response.ok||response.data?.error)return failure(response,details(),stage);
   const confirmed=range(response.data,total,next.end);
   if(!confirmed)return unknown(details(),invalidResponse(response,stage));
   transferred=confirmed.start;next=confirmed;await report(stage);
  }
  stage='video_finish';await report(stage);
  const finished=await send({upload_phase:'finish',upload_session_id:sessionId,description,published:'true'});
  if(!finished.ok||finished.data?.error)return failure(finished,details(),stage);
  if(finished.data?.success!==true)return unknown(details(),invalidResponse(finished,stage));
  return result('accepted',extra.requestedKind==='reel'?'Facebook accepted the longer Reel selection via chunked Video API upload; publication and Reel classification are not yet verified.':'Facebook accepted the chunked video upload; processing and visibility are not yet verified.',{...details(),...(postId(finished.data.post_id)?{postId:finished.data.post_id}:{})});
 }catch(error){return unknown(details(),transportProblem(error,stage));}
}
export async function publishLivePost(post,{config=liveConfig(),fetcher=fetch,uploadDir,onProgress=async()=>{}}={}){
 const plan=planMedia(post);
 if(plan.error)return result('error',plan.error);
 if(plan.kind==='text')return publishLiveText(post,{config,fetcher});
 const {kind,requestedKind,media,optimized}=plan;
 const extra={kind,requestedKind,optimized,mediaSize:media.size};
 let blob;
 try{blob=await openSavedMedia(uploadDir,media);}catch{return result('error','Saved media file is missing, changed or unreadable.',extra);}
 const connection=await verifyFacebook({config,fetcher});
 if(!connection.connected)return result('error',connection.message,extra);
 const auth={Authorization:`Bearer ${config.token}`};
 const description=messageFor(post);
 if(kind==='video'&&blob.size>CHUNK_THRESHOLD)return chunkVideo({blob,media,config,fetcher,auth,description,extra,onProgress});
 if(kind==='image'||kind==='video'){
  try{
   await onProgress({stage:kind==='image'?'photo_upload':'video_upload',method:'single',totalBytes:blob.size});
   const body=new FormData();body.append('source',blob,media.filename);body.append(kind==='image'?'caption':'description',description);body.append('published','true');
   const url=(kind==='image'?GRAPH:VIDEO)+`/${config.pageId}/${kind==='image'?'photos':'videos'}`;
   const r=await request(fetcher,url,{method:'POST',headers:auth,body},kind==='image'?120000:30*60*1000);
   const stage=kind==='image'?'photo_upload':'video_upload';
   if(!r.ok||r.data?.error)return failure(r,extra,stage);
   if(!numericId(r.data?.id))return unknown(extra,invalidResponse(r,stage));
   const ids={...extra,mediaId:r.data.id,...(postId(r.data.post_id)?{postId:r.data.post_id}:{})};
   return kind==='image'?result('published','Facebook accepted the photo post.',ids):result('accepted',requestedKind==='reel'?'Facebook accepted the longer Reel selection via the Video API; publication and Reel classification are not yet verified.':'Facebook accepted the video upload; processing and visibility are not yet verified.',ids);
  }catch(error){return unknown(extra,transportProblem(error,kind==='image'?'photo_upload':'video_upload'));}
 }
 // Reels: create upload session, transfer binary, then explicitly finish.
 let videoId;
 let stage='reel_start';
 try{
  const form=fields=>({method:'POST',headers:{...auth,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields)});
  const endpoint=GRAPH+`/${config.pageId}/video_reels`;
  await onProgress({stage,method:'reel',totalBytes:blob.size});
  const start=await request(fetcher,endpoint,form({upload_phase:'start'}));
  if(!start.ok||start.data?.error)return failure(start,extra,stage);
  if(!numericId(start.data?.video_id))return unknown(extra,invalidResponse(start,stage));
  videoId=start.data.video_id;
  // Only use the exact Meta upload origin and session path. Never forward tokens elsewhere.
  stage='reel_upload_url';
  const returnedUpload=new URL(start.data.upload_url);
  if(returnedUpload.origin!=='https://rupload.facebook.com'||returnedUpload.username||returnedUpload.password)return result('error','Unexpected Reel upload origin; transfer stopped.',{...extra,mediaId:videoId});
  const upload=new URL(`https://rupload.facebook.com/video-upload/v25.0/${videoId}`);
  stage='reel_upload';await onProgress({stage,method:'reel',totalBytes:blob.size,mediaId:videoId});
  const sent=await request(fetcher,upload.href,{method:'POST',headers:{Authorization:`OAuth ${config.token}`,offset:'0',file_size:String(blob.size),'Content-Type':'application/octet-stream'},body:blob},30*60*1000);
  if(!sent.ok||sent.data?.error)return failure(sent,{...extra,mediaId:videoId},stage);
  if(sent.data?.success!==true)return unknown({...extra,mediaId:videoId},invalidResponse(sent,stage));
  stage='reel_finish';await onProgress({stage,method:'reel',totalBytes:blob.size,transferredBytes:blob.size,mediaId:videoId});
  const finish=await request(fetcher,endpoint,form({upload_phase:'finish',video_id:videoId,video_state:'PUBLISHED',description}),120000);
  if(!finish.ok||finish.data?.error)return failure(finish,{...extra,mediaId:videoId},stage);
  if(finish.data?.success!==true)return unknown({...extra,mediaId:videoId},invalidResponse(finish,stage));
  return result('accepted','Facebook accepted the Reel publication request; processing and visibility are not yet verified.',{...extra,mediaId:videoId,...(postId(finish.data.post_id)?{postId:finish.data.post_id}:{})});
 }catch(error){return unknown({...extra,...(videoId?{mediaId:videoId}:{})},transportProblem(error,stage));}
}
