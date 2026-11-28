import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runOfficialTrial} from './official-trial.mjs';
function fake(responses,opts={}){
 const calls=[];
 return {calls,getSession:async()=>({status:opts.status??'connected',sharing:opts.sharing??true}),
 listModels:async()=>[{slug:'test-model'}],
 streamResponse:async({model,input})=>{calls.push({model,input});const text=responses.shift();if(text instanceof Error)throw text;return {text};}};
}
test('official SDK adapter uses one model and validates the actual candidate',async()=>{
 const good='{"ascending":[2,5,7,9],"count":4,"sum":23}';
 const client=fake(['Plan','{"ascending":[2,5,7,9],"count":4,"sum":22}','{"decision":"accept","text":"Looks correct","evidence":"checked"}',good,'{"decision":"accept","text":"Correct","evidence":"checked again"}']);
 const result=await runOfficialTrial(client,{model:'test-model'});
 assert.equal(result.phase,'done');assert.equal(client.calls.length,5);
 assert.ok(client.calls.every(c=>c.model==='test-model'));
 assert.match(client.calls[3].input,/Independent verifier rejected/);
});
test('unconnected account or invalid model never starts inference',async()=>{
 for(const [client,model] of [[fake([],{status:'disconnected'}),'test-model'],[fake([]),'unknown']]){
  await assert.rejects(runOfficialTrial(client,{model}));
  assert.equal(client.calls.length,0);
 }
});
test('model failure stops the trial rather than retrying or switching accounts',async()=>{
 const client=fake([new Error('limit')]);
 const result=await runOfficialTrial(client,{model:'test-model'});
 assert.equal(result.phase,'plan');assert.equal(client.calls.length,1);assert.ok(result.blocker);
});
