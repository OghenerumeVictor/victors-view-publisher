// Read-only Graph status check. Never re-uploads or republishes a media item.
import {liveConfig, verifyFacebook} from './facebook-live.js';
import {jsonRequest} from './http.js';
const base='https://graph.facebook.com/v25.0';
const numericId=id=>typeof id==='string' && /^\d+$/.test(id);
export async function checkFacebookMedia(result,{config=liveConfig(),fetcher=fetch}={}) {
  if(result?.platform!=='facebook'||!['video','reel'].includes(result.kind)||!numericId(result.mediaId)) return {state:'unavailable',message:'No eligible saved Facebook video ID.'};
  const connection=await verifyFacebook({config,fetcher});
  if(!connection.connected)return {state:'unavailable',message:connection.message};
  try {
    const r=await jsonRequest(fetcher,`${base}/${result.mediaId}?fields=status`,{headers:{Authorization:`Bearer ${config.token}`}});
    if(!r.ok||r.data?.error)return {state:'unavailable',message:'Facebook status check was rejected; prior publishing outcome retained.'};
    const s=r.data?.status;
    if(!s||String(r.data.id)!==result.mediaId)return {state:'unavailable',message:'Facebook did not return a matching media status.'};
    const phases=[s.uploading_phase?.status,s.processing_phase?.status,s.publishing_phase?.status];
    const publication=s.publishing_phase?.publish_status;
    if(s.video_status==='error'||phases.includes('error')||publication==='error') return {state:'failed',message:'Facebook reports a media processing or publication error.'};
    if(s.publishing_phase?.status==='complete'&&publication==='published')return {state:'published',message:'Facebook reports media publication complete.'};
    return {state:'pending',message:'Facebook has not confirmed publication yet.'};
  }catch{return {state:'unavailable',message:'Facebook media status unavailable; prior publishing outcome retained.'};}
}
