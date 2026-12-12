import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {publishLivePost} from '../src/services/facebook-media.js';
const config={enabled:true,pageId:'123',token:'synthetic-token'};
const total=51*1024**2, middle=25*1024**2;
const media={filename:'large.mp4',mimetype:'video/mp4',size:total,metadata:{width:1080,height:1920,duration:202,codec:'h264'}};
const post={platforms:['facebook'],facebookVideoKind:'reel',caption:'Large test',media};
const identity=()=>Response.json({id:'123',name:'Test Page'});
const start=(extra={})=>Response.json({upload_session_id:'987',video_id:'456',start_offset:'0',end_offset:String(middle),...extra});
const next=(a,b)=>Response.json({start_offset:String(a),end_offset:String(b)});
async function fixture(fn){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vv-chunk-'));
 try{
  const handle=await fs.open(path.join(dir,media.filename),'w');
  try{await handle.truncate(total);await handle.write(Buffer.from([17]),0,1,0);await handle.write(Buffer.from([29]),0,1,middle);await handle.write(Buffer.from([43]),0,1,total-1);}finally{await handle.close();}
  await fn(dir);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
function transport(steps){let calls=0;return {fetcher:async(url,options)=>{
 assert.ok(calls<steps.length,'unexpected request');assert.equal(options.redirect,'error');
 return steps[calls++](url,options);
},done:()=>assert.equal(calls,steps.length)};}
async function run(dir,m,report=async()=>{}){const r=await publishLivePost(post,{config,uploadDir:dir,fetcher:m.fetcher,onProgress:report});m.done();return r;}
test('large video uploads only requested byte ranges and reports acknowledged bytes, finalizes exactly once',()=>fixture(async dir=>{
 const phases=[];const reports=[];
 const m=transport([()=>identity(),(url,o)=>{
  assert.equal(url,'https://graph-video.facebook.com/v25.0/123/videos');assert.equal(o.headers.Authorization,'Bearer synthetic-token');assert.equal(o.body.get('file_size'),String(total));assert.equal(o.body.get('upload_phase'),'start');phases.push('start');return start();
 },async(url,o)=>{assert.equal(o.body.get('upload_phase'),'transfer');assert.equal(o.body.get('start_offset'),'0');assert.equal(o.body.get('upload_session_id'),'987');const chunk=o.body.get('video_file_chunk');assert.equal(chunk.size,middle);assert.equal(new Uint8Array(await chunk.slice(0,1).arrayBuffer())[0],17);assert.equal(o.body.has('source'),false);phases.push('transfer');return next(middle,total);},async(url,o)=>{
  assert.equal(o.body.get('start_offset'),String(middle));const chunk=o.body.get('video_file_chunk');assert.equal(chunk.size,total-middle);assert.equal(new Uint8Array(await chunk.slice(0,1).arrayBuffer())[0],29);assert.equal(new Uint8Array(await chunk.slice(-1).arrayBuffer())[0],43);phases.push('transfer');return next(total,total);
 },(url,o)=>{assert.equal(o.body.get('upload_phase'),'finish');assert.equal(o.body.get('upload_session_id'),'987');assert.equal(o.body.get('description'),'Large test');assert.equal(o.body.get('published'),'true');phases.push('finish');return Response.json({success:true});}]);
 const r=await run(dir,m,async p=>reports.push(p));assert.equal(r.status,'accepted');assert.equal(r.kind,'video');assert.equal(r.requestedKind,'reel');assert.equal(r.uploadMethod,'chunked');assert.equal(r.mediaId,'456');assert.equal(r.uploadSessionId,'987');assert.equal(r.transferredBytes,total);assert.deepEqual(phases,['start','transfer','transfer','finish']);assert.deepEqual(reports.map(p=>p.transferredBytes),[0,0,middle,total,total]);assert.ok(!JSON.stringify(r).includes(config.token));
}));
for(const [name,reply] of [['stalled',()=>next(0,middle)],['skipped bytes',()=>next(middle+1,total)],['out of bounds',()=>next(middle,total+1)],['zero length before end',()=>next(middle,middle)]]){
 test(`invalid ${name} offset stops without finishing or retrying`,()=>fixture(async dir=>{
  const r=await run(dir,transport([()=>identity(),()=>start(),reply]));assert.equal(r.status,'unknown');assert.equal(r.diagnostic.stage,'video_transfer');assert.equal(r.mediaId,'456');assert.equal(r.transferredBytes,0);
 }));
}
test('HTTP 413 HTML or text response is reported explicitly and never retried',()=>fixture(async dir=>{
 const r=await run(dir,transport([()=>identity(),()=>start(),()=>new Response('private '+config.token,{status:413})]));assert.equal(r.status,'error');assert.match(r.message,/413/);assert.equal(r.diagnostic.httpStatus,413);assert.equal(r.mediaId,'456');assert.ok(!JSON.stringify(r).includes(config.token));
}));
test('finish transport failure remains unknown; session and acknowledged progress retained',()=>fixture(async dir=>{
 const r=await run(dir,transport([()=>identity(),()=>start(),()=>next(middle,total),()=>next(total,total),()=>{throw Object.assign(new Error(config.token),{code:'ECONNRESET'});} ]));assert.equal(r.status,'unknown');assert.equal(r.diagnostic.stage,'video_finish');assert.equal(r.transferredBytes,total);assert.equal(r.uploadSessionId,'987');assert.ok(!JSON.stringify(r).includes(config.token));
}));
test('checkpoint failure prevents further remote calls',()=>fixture(async dir=>{
 const r=await run(dir,transport([()=>identity(),()=>start()]),async p=>{if(p.stage==='video_transfer')throw Error('disk write failed');});assert.equal(r.status,'unknown');assert.equal(r.mediaId,'456');
}));
test('start without a valid session ID cannot transfer or finalize',()=>fixture(async dir=>{
 const r=await run(dir,transport([()=>identity(),()=>start({upload_session_id:'bad'})]));assert.equal(r.status,'unknown');assert.equal(r.diagnostic.stage,'video_start');assert.equal(r.mediaId,'456');
}));
