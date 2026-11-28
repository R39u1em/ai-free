import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTask, submit, promptFor} from './duo.mjs';
const task=()=>createTask('Fix sample', 'Tests pass', 3);
test('leader plans, worker reports, leader requests revision, leader accepts with evidence',()=>{
 let s=task();
 s=submit(s,{role:'leader',text:'Write and test'});
 s=submit(s,{role:'worker',text:'Implemented'});
 assert.equal(s.phase,'review');
 s=submit(s,{role:'leader',text:'Test failed',decision:'revise'});
 s=submit(s,{role:'worker',text:'Fixed test'});
 assert.throws(()=>submit(s,{role:'leader',text:'Looks good',decision:'accept'}),/evidence/);
 s=submit(s,{role:'leader',text:'I checked the test',decision:'accept',evidence:'CI run #42, success'});
 assert.equal(s.phase,'done');assert.equal(s.history.length,5);
});
test('reject out of turn, stale version, blank and post-completion messages',()=>{
 let s=task();assert.throws(()=>submit(s,{role:'worker',text:'x'}),/role/);
 assert.throws(()=>submit(s,{role:'leader',text:' '}),/text/);
 assert.throws(()=>submit(s,{role:'leader',text:'x',version:99}),/version/);
 s=submit(s,{role:'leader',text:'x'});s=submit(s,{role:'worker',text:'x'});
 s=submit(s,{role:'leader',text:'checked',decision:'accept',evidence:'manual test'});
 assert.throws(()=>submit(s,{role:'worker',text:'x'}),/terminal/);
});
test('revision cap blocks runaway loop',()=>{
 let s=createTask('x','y',1);s=submit(s,{role:'leader',text:'plan'});s=submit(s,{role:'worker',text:'report'});
 s=submit(s,{role:'leader',text:'bad',decision:'revise'});assert.equal(s.phase,'blocked');
});
test('prompt includes task, criteria, history and independent reviewer instruction',()=>{
 let s=task();s=submit(s,{role:'leader',text:'plan'});s=submit(s,{role:'worker',text:'report'});
 let p=promptFor(s);for(const x of ['Fix sample','Tests pass','report','independently'])assert.ok(p.includes(x));
});
