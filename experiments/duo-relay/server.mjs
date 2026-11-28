import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFileSync,writeFileSync,mkdirSync,renameSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,dirname} from 'node:path';
import {createTask,submit,nextRole,promptFor} from './duo.mjs';
const port=Number(process.env.DUO_PORT||18765);
if(!Number.isInteger(port)||port<1024||port>65535) throw Error('invalid DUO_PORT');
const file=process.env.DUO_STATE||join(homedir(),'.ai-free-duo','state.json');
let state=null;
try {state=JSON.parse(readFileSync(file,'utf8'));} catch(e){if(e.code!=='ENOENT')throw e;}
function save(next){mkdirSync(dirname(file),{recursive:true,mode:0o700});writeFileSync(file+'.tmp',JSON.stringify(next),{mode:0o600});renameSync(file+'.tmp',file);state=next;}
function snapshot(){return {transport:'manual',state,nextRole:state?nextRole(state):null,prompt:state?promptFor(state):''};}
function respond(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
async function body(req){if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw Error('JSON required');let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>300000)throw Error('body too large');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
const registryFile=process.env.DUO_REGISTRY||join(homedir(),'.ai-free-duo','registry.sqlite');
const registryCLI=fileURLToPath(new URL('./registry.py',import.meta.url));
const registryCommands=new Set(['overview','project','task','chat','snapshot','operation','transition','checkpoint','accept','pause','status','resume']);
function registry(command,args){
 if(!registryCommands.has(command)||!Array.isArray(args))throw Error('unknown registry command or invalid arguments');
 return new Promise((resolve,reject)=>{
  const child=spawn(process.env.DUO_PYTHON||'python3',[registryCLI,'--db',registryFile,command,'-'],{stdio:['pipe','pipe','pipe']});
  let stdout=[],stderr=[],size=0,settled=false;
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value);};
  const timer=setTimeout(()=>{child.kill();finish(Error('registry request timed out'));},12000);
  child.on('error',()=>finish(Error('registry unavailable')));
  child.stdin.on('error',()=>{});
  const collect=(dest,chunk)=>{size+=chunk.length;if(size>8*1024*1024){child.kill();finish(Error('registry response too large'));return;}dest.push(chunk);};
  child.stdout.on('data',c=>collect(stdout,c));child.stderr.on('data',c=>collect(stderr,c));
  child.on('close',code=>{
   if(code!==0)return finish(Error(Buffer.concat(stderr).toString('utf8').trim().slice(0,500)||'registry command failed'));
   try{finish(null,JSON.parse(Buffer.concat(stdout).toString('utf8')));}catch{finish(Error('invalid registry response'));}
  });
  child.stdin.end(JSON.stringify(args));
 });
}
const assets=new Map([['/registry',['dashboard.html','text/html']],['/registry/ui.js',['dashboard.js','text/javascript']],['/registry/ui.css',['dashboard.css','text/css']]]);
function asset(res,name,type){
 const data=readFileSync(new URL('./'+name,import.meta.url));
 res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",'Referrer-Policy':'no-referrer'});
 res.end(data);
}
const allowed=new Set(['127.0.0.1:'+port,'localhost:'+port]);
createServer(async(req,res)=>{
 try{
  if(!allowed.has(req.headers.host)|| (req.headers.origin&&!allowed.has(req.headers.origin.replace(/^http:\/\//,''))))return respond(res,403,{error:'loopback only'});
  if(req.method==='GET'&&assets.has(req.url))return asset(res,...assets.get(req.url));
  if(req.method==='POST'&&req.url==='/registry/api'){
   if(req.headers.origin!=='http://'+req.headers.host)return respond(res,403,{error:'same-origin request required'});
   const b=await body(req);
   return respond(res,200,{result:await registry(b.command,b.args)});
  }
  if(req.method==='GET'&&req.url==='/health')return respond(res,200,{ok:true,transport:'manual'});
  if(req.method==='GET'&&(req.url==='/'||req.url==='/task'))return respond(res,200,snapshot());
  if(req.method==='POST'&&req.url==='/task'){const b=await body(req);if(state&&nextRole(state))throw Error('active task exists');save(createTask(b.goal,b.criteria,b.maxRounds));return respond(res,201,snapshot());}
  if(req.method==='POST'&&req.url==='/turn'){const b=await body(req);if(!state)throw Error('no task');if(!Number.isInteger(b.version))throw Error('version required');save(submit(state,b));return respond(res,200,snapshot());}
  return respond(res,404,{error:'not found'});
 }catch(e){if(!res.headersSent)respond(res,400,{error:e.message});}
}).listen(port,'127.0.0.1',()=>console.log('Duo relay http://127.0.0.1:'+port+' (manual transport)'));
