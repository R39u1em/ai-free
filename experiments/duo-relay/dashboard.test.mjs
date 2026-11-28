import {test} from 'node:test';
import {request} from 'node:http';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {once} from 'node:events';

test('local dashboard supports project, task, chat rotation and durable resume', async()=>{
 const dir=await mkdtemp(join(tmpdir(),'duo-dashboard-'));
 const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
 const port=probe.address().port;await new Promise(r=>probe.close(r));
 const base='http://127.0.0.1:'+port;
 let child;
 async function start(){
  child=spawn(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...process.env,DUO_PORT:String(port),DUO_STATE:join(dir,'legacy.json'),DUO_REGISTRY:join(dir,'registry.sqlite')},stdio:'ignore'});
  for(let i=0;i<100;i++){try{if((await fetch(base+'/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,50));}
  throw Error('server startup failed');
 }
 async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit');}}
 async function call(command,args=[],expected=200,extra={}){
  const res=await fetch(base+'/registry/api',{method:'POST',headers:{'Content-Type':'application/json',Origin:base,...extra},body:JSON.stringify({command,args})});
  assert.equal(res.status,expected);return res.json();
 }
 try{
  await start();
  const page=await fetch(base+'/registry');
  assert.equal(page.status,200);assert.match(await page.text(),/Автономный кодер/);
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal((await fetch(base+'/registry/ui.js')).status,200);
  assert.deepEqual((await call('overview')).result,{project:null,tasks:[]});
  await call('project',['Автономный кодер','https://chatgpt.com/g/g-p-example/project']);
  const task=(await call('task',['Goal','Tests pass','No network changes'])).result;
  const c=(await call('chat',[task,'leader','https://chatgpt.com/c/abc'])).result;
  await call('snapshot',[task,'leader',c,0,{next:'Review test'},'event-1']);
  await call('operation',[task,'op1','CI']);
  await call('transition',[task,'op1','planned','started']);
  const c2=(await call('chat',[task,'leader','https://chatgpt.com/c/def'])).result;
  await stop();await start();
  const resume=(await call('resume',[task,'leader'])).result;
  assert.equal(resume.chat.id,c2);assert.equal(resume.chat.previous_id,c);
  assert.equal(resume.context.next,'Review test');assert.equal(resume.unresolved_operations[0].state,'started');
  assert.equal((await call('overview')).result.tasks[0].id,task);
  await call('backup',[join(dir,'untrusted.sqlite')],400);
  await call('status',[task],403,{Origin:'https://example.com'});
  const cross=await fetch(base+'/registry/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command:'overview',args:[]})});
  assert.equal(cross.status,403);
  // Fetch may replace the Host header. Use a raw HTTP request to exercise the actual guard.
  const hostile=await new Promise((resolve,reject)=>{
   const payload=JSON.stringify({command:'overview',args:[]});
   const req=request({hostname:'127.0.0.1',port,path:'/registry/api',method:'POST',headers:{Host:'attacker.example',Origin:base,'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}},res=>{res.resume();resolve(res.statusCode);});
   req.on('error',reject);req.end(payload);
  });
  assert.equal(hostile,403);
 }finally{await stop();await rm(dir,{recursive:true,force:true});}
});
