import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
test('durable live attempt, repeat request protection and uncertain outcomes',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vv-live-'));const old=process.cwd();process.chdir(dir);
 try{const {addPost,readPosts,liveOnce}=await import('../src/store.js');
 const validate=()=>null;
 for(const id of ['a','b','c'])await addPost({id,status:'ready'});
 let calls=0;const publish=async()=>{calls++;assert.equal((await readPosts()).find(p=>p.id==='a').status,'live_pending');return {status:'published',postId:'123_456'};};
 const results=await Promise.all([liveOnce('a',publish,validate),liveOnce('a',publish,validate)]);assert.equal(calls,1);assert.equal(results[0].post.status,'live_published');assert.deepEqual(results[0],results[1]);
 const unknown=await liveOnce('b',async()=>{throw Error('network');},validate);assert.equal(unknown.post.status,'live_unknown');assert.deepEqual(await liveOnce('b',()=>assert.fail('retried'),validate),unknown);
 assert.equal((await liveOnce('c',()=>assert.fail('invalid'),()=> 'invalid')).code,400);assert.equal((await readPosts()).find(p=>p.id==='c').status,'ready');
 await addPost({id:'media',status:'ready'});const accepted=await liveOnce('media',async()=>({status:'accepted',mediaId:'456'}),validate);assert.equal(accepted.post.status,'live_accepted');assert.equal(accepted.post.publishedAt,undefined);assert.deepEqual(await liveOnce('media',()=>assert.fail('retried'),validate),accepted);
 await addPost({id:'chunk',status:'ready'});const chunk=await liveOnce('chunk',async(_post,checkpoint)=>{await checkpoint({stage:'video_transfer',method:'chunked',transferredBytes:20,totalBytes:50,mediaId:'456',uploadSessionId:'987',token:'never-persist'});const saved=(await readPosts()).find(p=>p.id==='chunk');assert.equal(saved.status,'live_pending');assert.equal(saved.uploadProgress.transferredBytes,20);assert.equal(saved.uploadProgress.uploadSessionId,'987');assert.equal(saved.uploadProgress.token,undefined);return {status:'unknown',mediaId:'456'};},validate);assert.equal(chunk.post.status,'live_unknown');assert.equal(chunk.post.uploadProgress.mediaId,'456');
 await addPost({id:'interrupted',status:'live_pending'});assert.equal((await liveOnce('interrupted',()=>assert.fail('retried'),validate)).post.status,'live_pending');
 }finally{process.chdir(old);await fs.rm(dir,{recursive:true,force:true});}
});
