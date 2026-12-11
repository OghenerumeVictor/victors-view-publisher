import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFacebookRequest } from '../src/services/facebook-requests.js';
import { simulateFacebook, facebookStatus } from '../src/services/facebook.js';
for (const kind of ['text','image','video']) test(`mock request contract: ${kind}`, async () => {
  let request;
  const media = kind === 'text' ? null : {mimetype: kind+'/mp4', size: 100};
  const result = await simulateFacebook({caption:'global',platformCaptions:{facebook:'custom'},hashtags:'#test',media},{transport: async r => {request=r;return {ok:true};}});
  assert.equal(result.status,'dry-run');
  assert.deepEqual(request,{operation:kind,kind,caption:'custom\n#test',mediaSize:media?.size||0,mode:'simulation'});
});
test('local reel request contract only',()=>assert.equal(buildFacebookRequest({kind:'video',format:'reel'}).operation,'reel'));
test('hanging mock times out and receives abort signal',async()=>{
  let signal;
  const result=await simulateFacebook({caption:'test'},{timeoutMs:20,transport:(_,opts)=>{signal=opts.signal;return new Promise(()=>{});}});
  assert.equal(result.status,'error');assert.equal(signal.aborted,true);
});
test('live mode remains disabled',()=>assert.equal(facebookStatus().liveEnabled,false));
