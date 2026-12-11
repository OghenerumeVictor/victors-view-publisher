import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulateFacebook, facebookStatus } from '../src/services/facebook.js';
test('no live connection claimed', () => assert.equal(facebookStatus().connected,false));
for (const [kind, media] of [['text',null],['image',{mimetype:'image/png',size:100}],['video',{mimetype:'video/mp4',size:2*1024**3}]]) test(kind, async()=>{const r=await simulateFacebook({caption:'test',media}); assert.equal(r.status,'dry-run'); assert.equal(r.kind,kind);});
test('optimized copy selected',async()=>{const r=await simulateFacebook({media:{size:1000,mimetype:'video/quicktime',optimized:{size:500,mimetype:'video/mp4'}}});assert.equal(r.mediaSize,500);assert.equal(r.optimized,true);});
test('reject unsupported or missing content',async()=>{assert.equal((await simulateFacebook({})).status,'error');assert.equal((await simulateFacebook({media:{size:100,mimetype:'application/pdf'}})).status,'error');});

test('mock rejection',async()=>assert.equal((await simulateFacebook({caption:'test'},{transport:async()=>({ok:false})})).status,'error'));
test('mock timeout',async()=>assert.equal((await simulateFacebook({caption:'test'},{transport:async()=>{throw Error('timeout')}})).status,'error'));
test('invalid optimized media falls back to original',async()=>{const r=await simulateFacebook({media:{size:1000,mimetype:'video/mp4',optimized:{size:0,mimetype:'video/mp4'}}});assert.equal(r.mediaSize,1000);assert.equal(r.optimized,false)});
