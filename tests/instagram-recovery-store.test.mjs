import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('Instagram persistent recovery: legacy processing, readiness, duplicate prevention, terminal states and uncertain attempts',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vv-ig-recovery-'));const old=process.cwd();process.chdir(dir);
  try {
    const {addPost,readPosts,recoverInstagram,liveOnce}=await import('../src/store.js');
    const legacy=(id,extra={})=>({id,status:'live_failed',platforms:['instagram'],publishResults:[{platform:'instagram',containerId:'456',status:'error',message:'Instagram processing did not finish within the polling window. No publication request was sent. Container ID retained.'}],uploadProgress:{stage:'ig_processing',method:'instagram_resumable',uploadSessionId:'456'},...extra});
    const accountId='123';const check=state=>async()=>({state,message:state});
    const never=()=>assert.fail('unexpected publication');
    await addPost(legacy('a'));
    let r=await recoverInstagram('a',{accountId,check:check('IN_PROGRESS'),publish:never});assert.equal(r.post.status,'live_processing');assert.equal(r.post.instagramCanComplete,false);
    assert.equal((await liveOnce('a',never,()=>null)).post.status,'live_processing');
    r=await recoverInstagram('a',{accountId,check:check('FINISHED'),publish:never});assert.equal(r.post.status,'live_ready');assert.equal(r.post.instagramCanComplete,true);
    let count=0;
    const opts={accountId,complete:true,check:async saved=>saved.mediaId?{state:'PUBLISHED',verified:true,permalink:'https://www.instagram.com/reel/abc/'}:{state:'FINISHED'},publish:async saved=>{
      count++;assert.equal(saved.containerId,'456');const durable=(await readPosts()).find(p=>p.id==='a');assert.ok(durable.instagramPublishIntentAt);assert.equal(durable.instagramCanComplete,false);return {status:'published',mediaId:'789'};
    }};
    const both=await Promise.all([recoverInstagram('a',opts),recoverInstagram('a',opts)]);assert.equal(count,1);assert.equal(both[0].post.status,'live_published');assert.equal(both[0].post.publishResults[0].verified,true);assert.equal(both[1].code,409);
    for(const state of ['ERROR','EXPIRED','PUBLISHED','IN_PROGRESS','unknown']){
      await addPost(legacy(state));r=await recoverInstagram(state,{accountId,complete:true,check:check(state),publish:never});assert.equal(r.post.instagramCanComplete,false);
      if(['ERROR','EXPIRED'].includes(state))assert.equal(r.post.status,'live_failed');if(state==='PUBLISHED')assert.equal(r.post.status,'live_published');
    }
    await addPost(legacy('uncertain'));
    r=await recoverInstagram('uncertain',{accountId,complete:true,check:check('FINISHED'),publish:async()=>{throw Error('network');}});assert.equal(r.post.status,'live_unknown');
    assert.equal((await recoverInstagram('uncertain',{accountId,complete:true,check:check('FINISHED'),publish:never})).code,409);
    await addPost(legacy('interrupted',{status:'live_pending',publishResults:[],uploadProgress:{stage:'ig_processing',method:'instagram_resumable',uploadSessionId:'456',igUserId:accountId}}));
    assert.equal((await recoverInstagram('interrupted',{accountId,check:check('FINISHED'),publish:never})).post.status,'live_ready');
    await addPost(legacy('publish-started',{uploadProgress:{stage:'ig_publish',method:'instagram_resumable',uploadSessionId:'456'}}));
    assert.equal((await recoverInstagram('publish-started',{accountId,complete:true,check:check('FINISHED'),publish:never})).code,409);
    await addPost(legacy('wrong-account',{uploadProgress:{stage:'ig_processing',method:'instagram_resumable',uploadSessionId:'456',igUserId:'999'}}));
    assert.equal((await recoverInstagram('wrong-account',{accountId,check:()=>assert.fail('network'),publish:never})).code,409);
    await addPost(legacy('no-evidence',{uploadProgress:undefined,publishResults:[{platform:'instagram',containerId:'456',status:'unknown'}]}));
    assert.equal((await recoverInstagram('no-evidence',{accountId,check:check('FINISHED'),publish:never})).post.instagramCanComplete,false);
    assert.equal((await recoverInstagram('no-evidence',{accountId,check:check('FINISHED'),publish:never})).post.instagramCanComplete,false);
    await addPost({id:'one-button',status:'live_pending',platforms:['instagram','facebook','tiktok','youtube'],publishPlan:[{platform:'instagram'},{platform:'facebook'},{platform:'tiktok'},{platform:'youtube'}],publishResults:[],uploadProgress:{stage:'ig_processing',method:'instagram_resumable',uploadSessionId:'456',igUserId:accountId}});
    r=await recoverInstagram('one-button',{accountId,check:check('ERROR'),publish:never});
    assert.equal(r.post.status,'live_failed');
    assert.equal(r.post.publishResults.length,1);
    assert.equal(r.post.publishResults[0].platform,'instagram');
    assert.equal(r.post.publishResults[0].publicationAttempted,false);
  } finally {process.chdir(old);await fs.rm(dir,{recursive:true,force:true});}
});
