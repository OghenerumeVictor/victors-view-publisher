import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
test('status refresh persists confirmation, retains pending on failed check, and never republishes',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vv-status-'));const old=process.cwd();process.chdir(dir);
 try {
  const {addPost,refreshAcceptedMedia,liveOnce,readPosts}=await import('../src/store.js');
  const r={platform:'facebook',kind:'video',mediaId:'456',status:'accepted'};
  await addPost({id:'a',status:'live_accepted',publishResults:[r]});
  let check=await refreshAcceptedMedia('a',async()=>({state:'unavailable',message:'temporarily unavailable'}));
  assert.equal(check.post.status,'live_accepted');assert.equal(check.post.publishedAt,undefined);
  check=await refreshAcceptedMedia('a',async()=>({state:'pending',message:'processing'}));assert.equal(check.post.status,'live_accepted');
  check=await refreshAcceptedMedia('a',async()=>({state:'published',message:'confirmed'}));assert.equal(check.post.status,'live_published');assert.equal(check.post.publishResults[0].mediaId,'456');
  assert.equal((await readPosts())[0].publishResults[0].status,'published');
  assert.equal((await liveOnce('a',()=>assert.fail('republish'),()=>null)).post.status,'live_published');
  assert.equal((await refreshAcceptedMedia('a',()=>assert.fail('repeat'))).code,409);
  await addPost({id:'b',status:'live_accepted',publishResults:[r]});
  assert.equal((await refreshAcceptedMedia('b',async()=>({state:'failed',message:'processing error'}))).post.status,'live_failed');
 }finally{process.chdir(old);await fs.rm(dir,{recursive:true,force:true});}
});
