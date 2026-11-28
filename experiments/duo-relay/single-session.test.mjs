import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTask} from './duo.mjs';
import {runDuo} from './single-session.mjs';
test('one connection alternates roles and accepts only after independent verification',async()=>{
 const responses=['plan','first draft',JSON.stringify({decision:'revise',text:'fix it'}),'second draft',JSON.stringify({decision:'accept',text:'checked',evidence:'reviewed candidate'})];
 const roles=[],states=[];
 const result=await runDuo(createTask('draft','correct answer'),{ask:async ({role})=>{roles.push(role);return responses.shift();},verify:async ({candidate})=>({ok:candidate==='second draft',evidence:'fixture check'}),onState:async s=>states.push(s)});
 assert.deepEqual(roles,['leader','worker','leader','worker','leader']);
 assert.equal(result.phase,'done');assert.equal(states.length,5);
});
test('failed independent verification cannot mark done',async()=>{
 const responses=['plan','wrong',JSON.stringify({decision:'accept',text:'looks right',evidence:'claim'})];
 const result=await runDuo(createTask('draft','correct answer',1),{ask:async()=>responses.shift(),verify:async()=>({ok:false,evidence:'wrong result'})});
 assert.equal(result.phase,'blocked');
});
test('malformed review or model error stops without another request',async()=>{
 let calls=0;
 const result=await runDuo(createTask('draft','correct answer'),{ask:async()=>['plan','draft','not json'][calls++],verify:async()=>({ok:true,evidence:'test'})});
 assert.equal(result.phase,'review');assert.equal(calls,3);
 assert.match(result.blocker,/review/i);
 calls=0;
 const denied=await runDuo(createTask('draft','correct answer'),{ask:async()=>{calls++;throw Error('rate limit');},verify:async()=>({ok:true,evidence:'test'})});
 assert.equal(calls,1);assert.equal(denied.phase,'plan');assert.ok(denied.blocker);
});
test('resume uses next role and requires a verifier',async()=>{
 await assert.rejects(runDuo(createTask('x','y'),{ask:async()=>''}),/verifier/);
});
