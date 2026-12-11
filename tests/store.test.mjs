import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
test('serialized writes and repeated simulation requests',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vv-test-'));const old=process.cwd();process.chdir(dir);
 try {const {addPost,readPosts,simulateOnce}=await import('../src/store.js');
 await Promise.all([addPost({id:'a',status:'ready'}),addPost({id:'b',status:'draft'}),addPost({id:'c',status:'ready'})]);assert.equal((await readPosts()).length,3);
 let calls=0;const run=async()=>{calls++;return [{status:'dry-run'}]};
 const results=await Promise.all([simulateOnce('a',run),simulateOnce('a',run)]);assert.equal(calls,1);assert.equal(results[0].post.status,'simulated');assert.deepEqual(results[0],results[1]);
 assert.equal((await simulateOnce('b',run)).code,409);assert.equal((await simulateOnce('missing',run)).code,404);
 assert.equal((await simulateOnce('c',async()=>[{status:'error'}])).post.status,'simulation_failed');
 }finally{process.chdir(old);await fs.rm(dir,{recursive:true,force:true});}
});
