import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {OPTIMIZATION_PROFILE} from './media.js';
import {MASTER_PROFILE} from './master-pipeline.js';
export async function hashMedia(file, {signal,onProgress,size}={}) {
  signal?.throwIfAborted();const hash=createHash('sha256');let bytes=0;
  for await(const chunk of createReadStream(file,{signal,highWaterMark:1024*1024})) {hash.update(chunk);bytes+=chunk.length;onProgress?.(size?Math.min(100,Math.floor(bytes/size*100)):null);}
  return hash.digest('hex');
}
export async function existingMedia(root,media) {
  if(!media||typeof media.filename!=='string'||!/^[\w-][\w.-]{0,180}$/.test(media.filename))return null;
  const target=path.join(root,media.filename);
  try {const st=await fs.lstat(target);return st.isFile()&&st.size===media.size?target:null;}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
export async function findReusableMedia(root,posts,uploaded,hash,{signal}={}) {
  const seen=new Map();let original=null, optimized=null;
  for(const {media:m} of posts) {
    signal?.throwIfAborted();
    if(!m||m.size!==uploaded.size||m.mimetype!==uploaded.mimetype||(m.sha256&&m.sha256!==hash))continue;
    const target=await existingMedia(root,m);if(!target)continue;
    if(!seen.has(target))seen.set(target,await hashMedia(target,{signal})===hash);
    if(!seen.get(target))continue;
    original??=m;
    const reusable = m.master || m.optimized;
    const profileOk = reusable?.profile===MASTER_PROFILE || (reusable?.profile===OPTIMIZATION_PROFILE && reusable.size < m.size);
    if(profileOk && reusable?.metadata?.codec==='h264' && await existingMedia(root,reusable))optimized??=reusable;
    if(optimized)break;
  }
  return {original,optimized};
}
