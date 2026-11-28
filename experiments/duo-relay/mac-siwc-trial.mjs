// Stage inside the previously installed official SIWC DevKit, next to its examples directory.
import {app,safeStorage,shell} from 'electron';
import {createChatGPT} from '@siwc/local';
import {createElectronCredentialEncryption} from '../examples/paste-perfect/electron/credential-encryption.ts';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {mkdirSync,lstatSync,writeFileSync,renameSync,mkdtempSync} from 'node:fs';
import {runOfficialTrial} from './official-trial.mjs';
const mode=process.argv[2]??'status';
if(!['status','signin','models','trial'].includes(mode)||process.env.GITHUB_ACTIONS==='true'||!process.stdin.isTTY||!process.stdout.isTTY){
  console.error('Interactive local Mac use only: status | signin | models | trial <model slug>');
  process.exit(2);
}
function privateDirectory(path){
  mkdirSync(path,{recursive:true,mode:0o700});
  const st=lstatSync(path);
  if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==process.getuid()||(st.mode&0o077)!==0)throw Error('Unsafe storage directory');
  return path;
}
try{
  const base=privateDirectory(join(homedir(),'.config','ai-free-siwc-test'));
  app.setName('AI Free SIWC Test');
  app.setPath('userData',privateDirectory(join(base,'runtime')));
  app.disableHardwareAcceleration();
  if(!app.requestSingleInstanceLock())throw Error('Another client is running');
  await app.whenReady();
  const credentialEncryption=createElectronCredentialEncryption(safeStorage,()=>app.isReady());
  if(!await credentialEncryption.isAvailable())throw Error('Protected credential storage unavailable');
  const client=createChatGPT({
    appName:'AI Free',appId:'ai-free-siwc-test',redirectPort:17843,
    storageDir:privateDirectory(join(base,'connections')),
    credentialEncryption,sendHostId:true,
    openBrowser(url){
      const parsed=new URL(url);
      if(parsed.protocol!=='https:'||parsed.hostname!=='auth.openai.com'||parsed.username||parsed.password)throw Error('Unexpected authorization origin');
      return shell.openExternal(url);
    }
  });
  const describe=s=>({status:s.status,sharing:s.sharing});
  if(mode==='signin'){
    const s=await client.signIn({label:'Technical account'});
    console.log(JSON.stringify(describe(s)));
    if(s.status!=='connected'||!s.sharing)process.exitCode=1;
  }else if(mode==='status'){
    console.log(JSON.stringify(describe(await client.getSession())));
  }else if(mode==='models'){
    const s=await client.getSession();
    if(s.status!=='connected'||!s.sharing)throw Error('Connect first');
    console.log(JSON.stringify(await client.listModels({signal:AbortSignal.timeout(30000)})));
  }else{
    if(!process.argv[3]||process.argv.length!==4)throw Error('Specify model slug');
    const dir=mkdtempSync(join(privateDirectory(join(homedir(),'.ai-free-duo')),'official-trial.'));
    const state=join(dir,'state.json');
    const persist=s=>{writeFileSync(state+'.tmp',JSON.stringify(s,null,2),{mode:0o600});renameSync(state+'.tmp',state);};
    console.log('Synthetic text-only trial; at most five model requests; one account and one model; no external tools.');
    const result=await runOfficialTrial(client,{model:process.argv[3],onState:async s=>{persist(s);console.log(JSON.stringify({version:s.version,phase:s.phase,round:s.round}));}});
    persist(result);
    console.log(JSON.stringify({phase:result.phase,blocker:result.blocker??null,turns:result.history.length,state}));
    if(result.phase!=='done')process.exitCode=1;
  }
}catch(e){
  const code=typeof e?.code==='string'&&/^[a-z0-9_]{1,80}$/i.test(e.code)?e.code:'operation_failed';
  console.error(JSON.stringify({ok:false,code}));
  process.exitCode=1;
}finally{app.exit(process.exitCode??0);}
