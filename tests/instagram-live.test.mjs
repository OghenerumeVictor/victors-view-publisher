import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { instagramConfig, verifyInstagram, planInstagram, publishInstagram } from '../src/services/instagram-live.js';
const config = { enabled: true, igUserId: '123', token: 'synthetic-test-token' };
const media = { filename: 'test.mp4', size: 8, mimetype: 'video/mp4', metadata: { width: 1080, height: 1920, codec: 'h264', duration: 198.4 } };
const post = { platforms: ['instagram'], caption: 'global', platformCaptions: {instagram:'custom'}, hashtags: '#test', media };
const ok = data => Response.json(data);
const identity = () => ok({id:'123',username:'test-account'});
const container = (uri='https://rupload.facebook.com/ig-api-upload/456') => ok({id:'456',uri});
async function run(responses, override={}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'vv-ig-'));
  const calls = [], progress = [];
  try {
    await fs.writeFile(path.join(dir,media.filename), Buffer.alloc(media.size,1));
    const fetcher = async (url, options) => {
      calls.push({url:String(url),options});
      const r=responses.shift(); assert.ok(r,'unexpected request');
      if (r instanceof Error) throw r;
      return r;
    };
    const result = await publishInstagram(post,{config,fetcher,uploadDir:dir,onProgress:async p=>progress.push(p),sleep:async()=>{},pollAttempts:3,...override});
    return {result,calls,progress};
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
}
test('Instagram live mode is opt-in and no network when disabled',async()=>{
  assert.equal(instagramConfig({}).enabled,false);
  const r=await verifyInstagram({config:{enabled:false},fetcher:()=>assert.fail('network')});
  assert.equal(r.connected,false);
});
test('Instagram identity must match configured account',async()=>{
  assert.equal((await verifyInstagram({config,fetcher:async()=>identity()})).connected,true);
  assert.equal((await verifyInstagram({config,fetcher:async()=>ok({id:'999',username:'other'})})).connected,false);
});
test('Instagram accepts long vertical Reel and prefers valid optimized copy',()=>{
  assert.equal(planInstagram(post).error,null);
  assert.equal(planInstagram({...post,media:{...media,size:2e9,optimized:media}}).optimized,true);
  assert.match(planInstagram({...post,media:{...media,metadata:{...media.metadata,duration:900.1}}}).error,/900/);
  assert.equal(planInstagram({...post,media:{...media,metadata:{...media.metadata,duration:220.6}}}).error,null);
});
test('Instagram public video URL must be public HTTPS',async()=>{
  const {publicVideoUrl}=await import('../src/services/instagram-live.js');
  assert.equal(publicVideoUrl('https://cdn.example.com/reel.mp4').host,'cdn.example.com');
  assert.ok(publicVideoUrl('http://cdn.example.com/reel.mp4').error);
  assert.ok(publicVideoUrl('https://localhost/reel.mp4').error);
  assert.ok(publicVideoUrl('https://127.0.0.1/reel.mp4').error);
});
test('Instagram uses video_url and does not upload local bytes',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vv-ig-url-'));
  const calls=[];
  try {
    await fs.writeFile(path.join(dir,media.filename),Buffer.alloc(media.size,1));
    const responses=[identity(),container(),ok({status_code:'FINISHED'}),ok({id:'789'})];
    const result=await publishInstagram({...post,instagramVideoUrl:'https://cdn.example.com/reel.mp4?sig=secret'},{config,uploadDir:dir,fetcher:async(url,options)=>{
      calls.push({url:String(url),options});
      if(String(url).endsWith('/media')){assert.equal(options.body.get('video_url'),'https://cdn.example.com/reel.mp4?sig=secret');assert.equal(options.body.get('upload_type'),null);}
      return responses.shift();
    },sleep:async()=>{}});
    assert.equal(result.status,'published');
    assert.equal(result.videoHost,'cdn.example.com');
    assert.ok(!calls.some(c=>c.url.startsWith('https://rupload.facebook.com')));
    assert.ok(!JSON.stringify(result).includes('sig=secret'));
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});
test('Instagram rejects images, multi-platform requests and invalid ratio',()=>{
  assert.ok(planInstagram({...post,platforms:['facebook','instagram']}).error);
  assert.ok(planInstagram({...post,media:{...media,mimetype:'image/jpeg'}}).error);
  assert.ok(planInstagram({...post,media:{...media,metadata:{...media.metadata,width:1920,height:1080}}}).error);
});
test('Instagram retains optimized validation reason',()=>{
  const p=planInstagram({...post,media:{...media,size:2e9,optimized:{...media,metadata:{...media.metadata,duration:901}}}});
  assert.match(p.error,/Optimized copy:.*900/);
});
test('Instagram rejects long captions',()=>{
  assert.match(planInstagram({...post,platformCaptions:{instagram:'x'.repeat(2201)}}).error,/2200/);
});
test('Instagram upload, read-only polling, publish, and progress',async()=>{
  const {result,calls,progress}=await run([identity(),container(),ok({success:true}),ok({status_code:'IN_PROGRESS'}),ok({status_code:'FINISHED'}),ok({id:'789'})]);
  assert.equal(result.status,'published'); assert.equal(result.containerId,'456'); assert.equal(result.mediaId,'789');
  assert.equal(calls.length,6); assert.equal(calls[1].options.body.get('caption'),'custom\n#test');
  assert.equal(calls[1].options.body.get('upload_type'),'resumable');
  assert.equal(calls[2].options.headers.Authorization,'OAuth synthetic-test-token');
  assert.equal(calls[2].options.body.size,8); assert.equal(calls[2].options.redirect,'error');
  assert.equal(calls[5].options.body.get('creation_id'),'456');
  assert.deepEqual(progress.map(p=>p.stage),['ig_start','ig_upload','ig_processing','ig_publish']);
  assert.equal(progress[2].transferredBytes,8); assert.equal(progress[2].uploadSessionId,'456');
});
test('Instagram rejects untrusted and mismatched upload destinations',async()=>{
  for(const uri of ['https://example.org/ig-api-upload/456','https://rupload.facebook.com/ig-api-upload/999','https://rupload.facebook.com/ig-api-upload/456#fragment','https://user@rupload.facebook.com/ig-api-upload/456','https://rupload.facebook.com/other/456','http://rupload.facebook.com/ig-api-upload/456']){
    const {result,calls}=await run([identity(),container(uri)]); assert.equal(result.status,'error'); assert.equal(calls.length,2);
  }
});
test('Instagram preserves trusted session URI paths and query parameters',async()=>{
  for(const uri of ['https://rupload.facebook.com/ig-api-upload/456','https://rupload.facebook.com/ig-api-upload/v25.0/456?x=1','https://rupload.facebook.com/ig-api-upload/v26.0/456/','https://rupload.facebook.com/ig-api-upload/456/']) {
    const {result,calls}=await run([identity(),container(uri),ok({success:true}),ok({status_code:'FINISHED'}),ok({id:'789'})]);
    assert.equal(result.status,'published');
    assert.equal(calls[2].url,uri);
    assert.equal(calls[2].options.redirect,'error');
  }
});
test('Instagram reports safe diagnostics for unexpected URI paths',async()=>{
  const {result,calls}=await run([identity(),container('https://rupload.facebook.com/unrecognized/secret-value?token=synthetic-test-token')]);
  assert.equal(result.status,'error'); assert.equal(calls.length,2);
  assert.equal(result.diagnostic.reason,'unrecognized_upload_path');
  assert.ok(!JSON.stringify(result).includes('secret-value'));
  assert.ok(!JSON.stringify(result).includes('synthetic-test-token'));
});
test('Instagram never publishes failed or unfinished containers',async()=>{
  for(const states of [[ok({status_code:'ERROR'})],[ok({status_code:'IN_PROGRESS'}),ok({status_code:'IN_PROGRESS'}),ok({status_code:'IN_PROGRESS'})]]){
    const {result,calls}=await run([identity(),container(),ok({success:true}),...states]); assert.equal(result.status,states.length === 1 ? 'error' : 'processing'); assert.equal(result.containerId,'456'); assert.ok(!calls.some(c=>c.url.endsWith('/media_publish')));
  }
});
test('Instagram unacknowledged upload is not published',async()=>{
  const {result,calls}=await run([identity(),container(),ok({success:false})]); assert.equal(result.status,'error'); assert.equal(calls.length,3);
});
test('Instagram uncertain publish is not retried or leaked',async()=>{
  const {result,calls}=await run([identity(),container(),ok({success:true}),ok({status_code:'FINISHED'}),Error('secret synthetic-test-token')]);
  assert.equal(result.status,'unknown'); assert.equal(calls.length,5); assert.equal(result.containerId,'456'); assert.ok(!JSON.stringify(result).includes('synthetic-test-token'));
});
test('Instagram structured API rejection is sanitized',async()=>{
  const {result}=await run([identity(),Response.json({error:{code:10,message:'secret synthetic-test-token'}},{status:403})]);
  assert.equal(result.status,'error'); assert.equal(result.diagnostic.errorCode,10); assert.ok(!JSON.stringify(result).includes('synthetic-test-token'));
});

test('Instagram reports sanitized upload debug_info and does not retry or publish',async()=>{
  const {result,calls}=await run([identity(),container('https://rupload.facebook.com/ig-api-upload/456?sig=private-session'),Response.json({debug_info:{type:'ParameterValidationError',message:'secret synthetic-test-token private-session',code:123,retriable:false}},{status:400})]);
  assert.equal(result.status,'error'); assert.equal(calls.length,3);
  assert.equal(result.diagnostic.responseKind,'debug_info');
  assert.equal(result.diagnostic.uploadErrorType,'ParameterValidationError');
  assert.equal(result.diagnostic.uploadErrorCode,123); assert.equal(result.diagnostic.retriable,false);
  assert.match(result.message,/ParameterValidationError/);
  assert.ok(!JSON.stringify(result).includes('private-session')); assert.ok(!JSON.stringify(result).includes('synthetic-test-token'));
});
test('Instagram classifies non-JSON upload failures and hides unknown error labels',async()=>{
  for (const response of [new Response('secret synthetic-test-token',{status:400}),Response.json({debug_info:{type:'synthetic-test-token'}},{status:400})]) {
    const {result,calls}=await run([identity(),container(),response]);
    assert.equal(result.status,'error'); assert.equal(calls.length,3);
    assert.ok(['non_json_or_null','debug_info'].includes(result.diagnostic.responseKind));
    assert.ok(!JSON.stringify(result).includes('synthetic-test-token'));
  }
});

const processingFailed = () => Response.json({debug_info:{type:'ProcessingFailedError',retriable:false,message:'secret synthetic-test-token'}},{status:400});
test('Instagram reconciles HTTP 400 ProcessingFailedError with FINISHED and publishes same container once',async()=>{
  const {result,calls,progress}=await run([identity(),container(),processingFailed(),ok({status_code:'FINISHED'}),ok({id:'789'})]);
  assert.equal(result.status,'published'); assert.equal(result.containerId,'456'); assert.equal(result.mediaId,'789');
  assert.equal(result.uploadDiagnostic.uploadErrorType,'ProcessingFailedError');
  assert.equal(calls.filter(c=>c.url.startsWith('https://rupload.facebook.com')).length,1);
  assert.equal(calls.filter(c=>c.url.endsWith('/media_publish')).length,1);
  assert.equal(calls[4].options.body.get('creation_id'),'456');
  assert.equal(progress.find(p=>p.stage==='ig_processing').transferredBytes,0);
  assert.equal(progress.find(p=>p.stage==='ig_publish').transferredBytes,8);
  assert.ok(!JSON.stringify(result).includes('synthetic-test-token'));
});
test('Instagram reconciles pending container before publishing after upload error',async()=>{
  const {result,calls}=await run([identity(),container(),processingFailed(),ok({status_code:'IN_PROGRESS'}),ok({status_code:'FINISHED'}),ok({id:'789'})]);
  assert.equal(result.status,'published'); assert.equal(calls.length,6);
});
test('Instagram stops when upload status shows the file was not stored',async()=>{
  const {result,calls}=await run([identity(),container(),processingFailed(),ok({id:'456',status_code:'IN_PROGRESS',video_status:{uploading_phase:{status:'error',bytes_transferred:0,errors:[{code:1363008,message:'secret synthetic-test-token'}]}}})]);
  assert.equal(result.status,'error'); assert.equal(result.containerId,'456'); assert.match(result.message,/1363008/); assert.match(result.message,/0 bytes/);
  assert.equal(calls.length,4); assert.ok(!calls.some(c=>c.url.endsWith('/media_publish')));
  assert.ok(!JSON.stringify(result).includes('synthetic-test-token'));
});
test('Instagram never republishes or resends on terminal or uncertain reconciliation states',async()=>{
  for(const [states,expected] of [
    [[ok({status_code:'ERROR'})],'error'], [[ok({status_code:'EXPIRED'})],'error'],
    [[ok({status_code:'PUBLISHED'})],'unknown'], [[ok({status_code:'IN_PROGRESS'}),ok({status_code:'IN_PROGRESS'}),ok({status_code:'IN_PROGRESS'})],'processing'],
    [[Response.json({error:{code:10}},{status:403})],'unknown'], [[Error('network')],'unknown']
  ]){
    const {result,calls}=await run([identity(),container(),processingFailed(),...states]);
    assert.equal(result.status,expected); assert.equal(result.containerId,'456');
    assert.equal(calls.filter(c=>c.url.startsWith('https://rupload.facebook.com')).length,1);
    assert.ok(!calls.some(c=>c.url.endsWith('/media_publish')));
  }
});

test('Instagram feed-sharing option does not alter Reel media type',async()=>{
  // The existing default is true; direct source invocation for the false case.
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vv-ig-feed-'));
  try {
    await fs.writeFile(path.join(dir,media.filename),Buffer.alloc(media.size));
    const responses=[identity(),container(),ok({success:true}),ok({status_code:'FINISHED'}),ok({id:'789'})];
    const result=await publishInstagram({...post,instagramShareToFeed:false},{config,uploadDir:dir,fetcher:async(url,options)=>{
      if(String(url).endsWith('/media')) {assert.equal(options.body.get('media_type'),'REELS');assert.equal(options.body.get('share_to_feed'),'false');}
      return responses.shift();
    }});
    assert.equal(result.status,'published');
  } finally {await fs.rm(dir,{recursive:true,force:true});}
});

test('Instagram recovery checks exact saved ID and verifies trusted permalink',async()=>{
  const {inspectInstagram,completeInstagram}=await import('../src/services/instagram-live.js');
  let responses=[identity(),ok({id:'456',status_code:'FINISHED'})];const calls=[];
  const fetcher=async(url,options)=>{calls.push({url:String(url),options});return responses.shift();};
  const saved={containerId:'456',igUserId:'123'};
  assert.equal((await inspectInstagram(saved,{config,fetcher})).state,'FINISHED');
  responses=[ok({id:'789'}),identity(),ok({id:'789',permalink:'https://www.instagram.com/reel/abc/?secret=hidden'})];
  const result=await completeInstagram(saved,{config,fetcher});assert.equal(result.mediaId,'789');
  const checked=await inspectInstagram(result,{config,fetcher});assert.equal(checked.permalink,'https://www.instagram.com/reel/abc/');assert.equal(checked.verified,true);
  assert.equal(calls.filter(c=>c.options.method==='POST').length,1);assert.equal(calls[2].options.body.get('creation_id'),'456');
  assert.ok(calls.every(c=>c.url.startsWith('https://graph.facebook.com/')));
});

test('Instagram recovery rejects mismatched identities and unsafe permalinks',async()=>{
  const {inspectInstagram}=await import('../src/services/instagram-live.js');
  assert.equal((await inspectInstagram({containerId:'456',igUserId:'999'},{config,fetcher:()=>assert.fail('network')})).state,'unknown');
  let responses=[identity(),ok({id:'789',permalink:'https://evil.example/reel/abc/'})];
  assert.equal((await inspectInstagram({mediaId:'789'},{config,fetcher:async()=>responses.shift()})).permalink,undefined);
  responses=[identity(),ok({id:'999',status_code:'FINISHED'})];
  assert.equal((await inspectInstagram({containerId:'456'},{config,fetcher:async()=>responses.shift()})).state,'unknown');
});
