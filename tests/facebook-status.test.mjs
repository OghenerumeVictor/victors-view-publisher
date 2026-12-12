import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyFacebook} from '../src/services/facebook-live.js';
import {checkFacebookMedia} from '../src/services/facebook-status.js';
const config={enabled:true,pageId:'123',token:'fake-secret'};
const media={platform:'facebook',kind:'reel',mediaId:'456'};
const identity=()=>Response.json({id:'123',name:'Page'});
function mockStatus(status){let n=0;return async(url,options)=>{
 assert.equal(options.method,undefined);assert.equal(options.redirect,'error');
 if(++n===1)return identity();
 assert.equal(url,'https://graph.facebook.com/v25.0/456?fields=status');
 assert.equal(options.headers.Authorization,'Bearer fake-secret');
 return Response.json({id:'456',status});
};}
test('expired authorization shows safe actionable diagnostic',async()=>{
 const r=await verifyFacebook({config,fetcher:async()=>Response.json({error:{code:190,error_subcode:463,message:config.token}},{status:401})});
 assert.equal(r.reason,'expired');assert.equal(r.errorSubcode,463);assert.equal(r.connected,false);assert.ok(!JSON.stringify(r).includes(config.token));
});
test('wrong Page identity distinguished from permission failure',async()=>{
 assert.equal((await verifyFacebook({config,fetcher:async()=>Response.json({id:'456'})})).reason,'page_mismatch');
 assert.equal((await verifyFacebook({config,fetcher:async()=>Response.json({error:{code:200}},{status:403})})).reason,'permission');
});
test('video processing complete alone never means published',async()=>{
 assert.equal((await checkFacebookMedia(media,{config,fetcher:mockStatus({video_status:'ready',processing_phase:{status:'complete'}})})).state,'pending');
});
test('explicit completed publication is confirmed by read-only request',async()=>{
 assert.equal((await checkFacebookMedia(media,{config,fetcher:mockStatus({publishing_phase:{status:'complete',publish_status:'published'}})})).state,'published');
});
test('processing error is distinguished from unavailable status',async()=>{
 assert.equal((await checkFacebookMedia(media,{config,fetcher:mockStatus({processing_phase:{status:'error'}})})).state,'failed');
 let n=0;const r=await checkFacebookMedia(media,{config,fetcher:async()=>++n===1?identity():Response.json({error:{message:config.token}},{status:503})});
 assert.equal(r.state,'unavailable');assert.ok(!JSON.stringify(r).includes(config.token));
});
test('invalid media ID cannot cause a request',async()=>{
 assert.equal((await checkFacebookMedia({...media,mediaId:'../wrong'},{config,fetcher:()=>assert.fail('network')})).state,'unavailable');
});
