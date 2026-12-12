import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {planMedia,publishLivePost,validateLivePost} from '../src/services/facebook-media.js';
const config={enabled:true,pageId:'123',token:'fake-token'};
const base={platforms:['facebook'],caption:'Global caption',platformCaptions:{facebook:'Custom caption'},hashtags:'#test'};
const image={filename:'photo.png',size:4,mimetype:'image/png'};
const video={filename:'video.mp4',size:4,mimetype:'video/mp4',metadata:{width:1080,height:1920,duration:12,codec:'h264'}};
const identity=()=>Response.json({id:'123',name:'Test Page'});
async function fixture(fn){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vv-media-'));try{for(const m of [image,video])await fs.writeFile(path.join(dir,m.filename),Buffer.from([1,2,3,4]));await fn(dir);}finally{await fs.rm(dir,{force:true,recursive:true});}}
function mock(steps){let count=0;return {fetcher:async(url,o)=>{assert.ok(count<steps.length,'unexpected request');assert.equal(o.redirect,'error');return steps[count++](url,o);},done:()=>assert.equal(count,steps.length)};}
test('existing text route still works',async()=>{const m=mock([()=>identity(),(url,o)=>{assert.equal(url,'https://graph.facebook.com/v25.0/123/feed');return Response.json({id:'123_456'});}]);const r=await publishLivePost(base,{config,fetcher:m.fetcher});m.done();assert.equal(r.status,'published');});
test('reject unsupported files, traversal, oversize and multi-platform',()=>{for(const p of [{...base,platforms:['facebook','x'],media:image},{...base,media:{...image,filename:'../photo.png'}},{...base,media:{...image,size:10000001}},{...base,media:{...image,mimetype:'image/webp'}},{...base,media:{...video,size:500000001}},{...base,media:{...video,metadata:{...video.metadata,codec:'hevc'}}}])assert.ok(validateLivePost(p));});
test('choose valid optimized video; fall back to original on incompatible optimized copy',()=>{assert.equal(planMedia({...base,media:{...video,optimized:{...video,filename:'optimized.mp4'}}}).optimized,true);assert.equal(planMedia({...base,media:{...video,optimized:{...video,size:0}}}).optimized,false);});
test('reel validation rejects landscape, short and long clips',()=>{for(const metadata of [{...video.metadata,width:1920,height:1080},{...video.metadata,duration:2.99},{...video.metadata,duration:210.01}])assert.ok(validateLivePost({...base,facebookVideoKind:'reel',media:{...video,metadata}}));assert.equal(validateLivePost({...base,facebookVideoKind:'reel',media:video}),null);});
test('photo multipart caption, bytes, authorization and distinct IDs',()=>fixture(async uploadDir=>{const m=mock([()=>identity(),async(url,o)=>{assert.equal(url,'https://graph.facebook.com/v25.0/123/photos');assert.equal(o.headers.Authorization,'Bearer fake-token');assert.equal(o.body.get('caption'),'Custom caption\n#test');assert.equal(o.body.get('published'),'true');assert.deepEqual([...new Uint8Array(await o.body.get('source').arrayBuffer())],[1,2,3,4]);return Response.json({id:'456',post_id:'123_789'});}]);const r=await publishLivePost({...base,media:image},{uploadDir,config,fetcher:m.fetcher});m.done();assert.equal(r.status,'published');assert.equal(r.mediaId,'456');assert.equal(r.postId,'123_789');}));
test('video returns accepted, not confirmed published',()=>fixture(async uploadDir=>{const m=mock([()=>identity(),(url,o)=>{assert.equal(url,'https://graph-video.facebook.com/v25.0/123/videos');assert.equal(o.body.get('description'),'Custom caption\n#test');assert.equal(o.body.get('source').size,4);return Response.json({id:'456'});}]);const r=await publishLivePost({...base,media:video},{uploadDir,config,fetcher:m.fetcher});m.done();assert.equal(r.status,'accepted');assert.equal(r.mediaId,'456');}));
test('Reel starts, uploads exact bytes, finishes and records accepted',()=>fixture(async uploadDir=>{const m=mock([()=>identity(),(url,o)=>{assert.equal(url,'https://graph.facebook.com/v25.0/123/video_reels');assert.equal(o.body.get('upload_phase'),'start');return Response.json({video_id:'456',upload_url:'https://rupload.facebook.com/video-upload/v25.0/456'});},async(url,o)=>{assert.equal(url,'https://rupload.facebook.com/video-upload/v25.0/456');assert.equal(o.headers.Authorization,'OAuth fake-token');assert.equal(o.headers.file_size,'4');assert.deepEqual([...new Uint8Array(await o.body.arrayBuffer())],[1,2,3,4]);return Response.json({success:true});},(url,o)=>{assert.equal(o.body.get('upload_phase'),'finish');assert.equal(o.body.get('video_state'),'PUBLISHED');assert.equal(o.body.get('video_id'),'456');assert.equal(o.body.get('description'),'Custom caption\n#test');return Response.json({success:true});}]);const r=await publishLivePost({...base,media:video,facebookVideoKind:'reel'},{uploadDir,config,fetcher:m.fetcher});m.done();assert.equal(r.status,'accepted');assert.equal(r.mediaId,'456');}));
test('reject untrusted upload host before sending any token',()=>fixture(async uploadDir=>{const m=mock([()=>identity(),()=>Response.json({video_id:'456',upload_url:'https://example.com/video-upload/v25.0/456'})]);const r=await publishLivePost({...base,media:video,facebookVideoKind:'reel'},{uploadDir,config,fetcher:m.fetcher});m.done();assert.equal(r.status,'error');assert.ok(!JSON.stringify(r).includes(config.token));}));
test('missing or changed file fails without network',()=>fixture(async uploadDir=>{const r=await publishLivePost({...base,media:{...image,size:5}},{uploadDir,config,fetcher:()=>assert.fail('network')});assert.equal(r.status,'error');}));
test('ambiguous photo upload not retried; raw token not exposed',()=>fixture(async uploadDir=>{let n=0;const r=await publishLivePost({...base,media:image},{uploadDir,config,fetcher:async()=>{if(++n===1)return identity();throw Error(config.token);}});assert.equal(n,2);assert.equal(r.status,'unknown');assert.ok(!JSON.stringify(r).includes(config.token));}));
test('Reel failure after upload preserves video ID and does not retry',()=>fixture(async uploadDir=>{const m=mock([()=>identity(),()=>Response.json({video_id:'456',upload_url:'https://rupload.facebook.com/video-upload/v25.0/456'}),()=>Response.json({success:true}),()=>Response.json({error:{code:2}},{status:503})]);const r=await publishLivePost({...base,media:video,facebookVideoKind:'reel'},{uploadDir,config,fetcher:m.fetcher});m.done();assert.equal(r.status,'unknown');assert.equal(r.mediaId,'456');}));

// Duration and route tests use synthetic metadata; transport tests use tiny dummy files.
for (const [duration,expected] of [[3,'reel'],[60,'reel'],[90,'reel'],[90.01,'video'],[180,'video'],[198.416667,'video'],[210,'video']]) {
 test(`Reel selection ${duration}s chooses ${expected} route`,()=>{
  const optimized={...video,metadata:{...video.metadata,duration}};
  const original={...video,filename:'original.mov',size:2508*1024**2,mimetype:'video/quicktime',metadata:{...video.metadata,codec:'hevc',duration},optimized};
  const plan=planMedia({...base,facebookVideoKind:'reel',media:original});
  assert.equal(plan.error,null);assert.equal(plan.kind,expected);assert.equal(plan.requestedKind,'reel');assert.equal(plan.optimized,true);assert.equal(plan.media,optimized);
 });
}
test('over 210 seconds reports optimized duration failure, without hiding it behind original size',()=>{
 const optimized={...video,metadata:{...video.metadata,duration:210.01}};
 const original={...video,size:2508*1024**2,optimized};
 const plan=planMedia({...base,facebookVideoKind:'reel',media:original});
 assert.match(plan.error,/Optimized copy:.*3–210 seconds/);assert.match(plan.error,/Original:.*500 MB/);
});
test('invalid optimized copy falls back only to a valid original',()=>{
 const plan=planMedia({...base,facebookVideoKind:'reel',media:{...video,optimized:{...video,metadata:{...video.metadata,duration:220}}}});
 assert.equal(plan.error,null);assert.equal(plan.optimized,false);assert.equal(plan.kind,'reel');
});
test('long Reel selection sends optimized bytes only to Video API, records actual route',()=>fixture(async uploadDir=>{
 const optimized={...video,metadata:{...video.metadata,duration:198.416667}};
 const original={...video,filename:'original.mov',size:2508*1024**2,mimetype:'video/quicktime',optimized};
 const m=mock([()=>identity(),async(url,o)=>{assert.equal(url,'https://graph-video.facebook.com/v25.0/123/videos');assert.deepEqual([...new Uint8Array(await o.body.get('source').arrayBuffer())],[1,2,3,4]);return Response.json({id:'456'});}]);
 const r=await publishLivePost({...base,facebookVideoKind:'reel',media:original},{uploadDir,config,fetcher:m.fetcher});m.done();
 assert.equal(r.status,'accepted');assert.equal(r.kind,'video');assert.equal(r.requestedKind,'reel');assert.equal(r.optimized,true);assert.equal(r.mediaId,'456');assert.match(r.message,/classification.*not yet verified/);
}));
test('over-limit Reel selection performs no network request',async()=>{
 const r=await publishLivePost({...base,facebookVideoKind:'reel',media:{...video,metadata:{...video.metadata,duration:211}}},{config,fetcher:()=>assert.fail('unexpected network request')});
 assert.equal(r.status,'error');assert.match(r.message,/210 seconds/);
});
test('standard Video selection is not constrained by the Reel duration cap',()=>{
 const p=planMedia({...base,facebookVideoKind:'video',media:{...video,metadata:{...video.metadata,duration:300}}});assert.equal(p.error,null);assert.equal(p.kind,'video');
});

// Diagnostics are intentionally free of credentials, raw response bodies, and request URLs.
test('video transport error records only allowlisted code and stage',()=>fixture(async uploadDir=>{
 let n=0; const r=await publishLivePost({...base,media:video},{uploadDir,config,fetcher:async()=>{
  if(++n===1)return identity();
  throw new TypeError(config.token,{cause:Object.assign(new Error(config.token),{code:'ECONNRESET'})});
 }});assert.equal(n,2);assert.equal(r.status,'unknown');assert.deepEqual(r.diagnostic,{stage:'video_upload',reason:'transport_error',transportCode:'ECONNRESET'});assert.ok(!JSON.stringify(r).includes(config.token));
}));
test('non JSON video response preserves HTTP status without raw body',()=>fixture(async uploadDir=>{
 const m=mock([()=>identity(),()=>new Response('<html>'+config.token+'</html>',{status:502,headers:{'content-type':'text/html'}})]);
 const r=await publishLivePost({...base,media:video},{uploadDir,config,fetcher:m.fetcher});m.done();assert.equal(r.status,'unknown');assert.equal(r.diagnostic.httpStatus,502);assert.equal(r.diagnostic.responseFormat,'html');assert.ok(!JSON.stringify(r).includes(config.token));
}));
test('video API error captures code and subcode without raw message',()=>fixture(async uploadDir=>{
 const m=mock([()=>identity(),()=>Response.json({error:{code:190,error_subcode:463,message:config.token}},{status:401})]);
 const r=await publishLivePost({...base,media:video},{uploadDir,config,fetcher:m.fetcher});m.done();assert.equal(r.status,'error');assert.equal(r.diagnostic.errorCode,190);assert.equal(r.diagnostic.errorSubcode,463);assert.ok(!JSON.stringify(r).includes(config.token));
}));
test('unexpected video response shape records HTTP status',()=>fixture(async uploadDir=>{
 const m=mock([()=>identity(),()=>Response.json({message:config.token})]);const r=await publishLivePost({...base,media:video},{uploadDir,config,fetcher:m.fetcher});m.done();assert.equal(r.status,'unknown');assert.equal(r.diagnostic.httpStatus,200);assert.equal(r.diagnostic.reason,'unexpected_response_shape');assert.ok(!JSON.stringify(r).includes(config.token));
}));
test('blocked redirect is reported without following or retrying',()=>fixture(async uploadDir=>{
 let n=0;const r=await publishLivePost({...base,media:video},{uploadDir,config,fetcher:async()=>{if(++n===1)return identity();throw new TypeError('fetch failed',{cause:new Error('unexpected redirect')});}});assert.equal(n,2);assert.equal(r.status,'unknown');assert.equal(r.diagnostic.reason,'redirect_blocked');
}));
test('trusted Reel URL variation uses fixed documented upload endpoint',()=>fixture(async uploadDir=>{
 const m=mock([()=>identity(),()=>Response.json({video_id:'456',upload_url:'https://rupload.facebook.com/video-upload/v26.0/456?example=opaque'}),(url)=>{assert.equal(url,'https://rupload.facebook.com/video-upload/v25.0/456');return Response.json({success:true});},()=>Response.json({success:true})]);
 const r=await publishLivePost({...base,media:video,facebookVideoKind:'reel'},{uploadDir,config,fetcher:m.fetcher});m.done();assert.equal(r.status,'accepted');
}));
