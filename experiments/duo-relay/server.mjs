import {createServer} from 'node:http';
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
const allowed=new Set(['127.0.0.1:'+port,'localhost:'+port]);
createServer(async(req,res)=>{
 try{
  if(!allowed.has(req.headers.host)|| (req.headers.origin&&!allowed.has(req.headers.origin.replace(/^http:\/\//,''))))return respond(res,403,{error:'loopback only'});
  if(req.method==='GET'&&req.url==='/health')return respond(res,200,{ok:true,transport:'manual'});
  if(req.method==='GET'&&(req.url==='/'||req.url==='/task'))return respond(res,200,snapshot());
  if(req.method==='POST'&&req.url==='/task'){const b=await body(req);if(state&&nextRole(state))throw Error('active task exists');save(createTask(b.goal,b.criteria,b.maxRounds));return respond(res,201,snapshot());}
  if(req.method==='POST'&&req.url==='/turn'){const b=await body(req);if(!state)throw Error('no task');if(!Number.isInteger(b.version))throw Error('version required');save(submit(state,b));return respond(res,200,snapshot());}
  return respond(res,404,{error:'not found'});
 }catch(e){if(!res.headersSent)respond(res,400,{error:e.message});}
}).listen(port,'127.0.0.1',()=>console.log('Duo relay http://127.0.0.1:'+port+' (manual transport)'));
