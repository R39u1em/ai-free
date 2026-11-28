'use strict';
const $=id=>document.getElementById(id);
let task=null,detail=null,packet=null,busy=false,hasProject=false;
const roles={leader:'Руководитель',worker:'Исполнитель'};
const states={active:'Активна',paused:'Пауза',planned:'Запланирована',started:'Запущена',waiting:'Ожидает результата',unknown:'Неопределённая',completed:'Выполнена',verified:'Проверена',cancelled:'Отменена',open:'Открыт',accepted:'Принят'};
const transitions={planned:['started','cancelled'],started:['waiting','completed','unknown'],waiting:['completed','unknown'],unknown:['completed','cancelled'],completed:['verified','unknown']};
function elem(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function link(url,label){const n=elem('a',label);const u=new URL(url);if(u.origin!=='https://chatgpt.com')throw Error('Недопустимая ссылка');n.href=u.href;n.target='_blank';n.rel='noopener noreferrer';return n;}
function notice(text,error=false){$('notice').textContent=text;$('notice').classList.toggle('error',error);}
async function call(command,args=[]){const res=await fetch('/registry/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command,args})});const data=await res.json();if(!res.ok)throw Error(data.error||'Ошибка запроса');return data.result;}
async function act(fn){if(busy)return;busy=true;document.querySelectorAll('button').forEach(n=>n.disabled=true);try{await fn();notice('Состояние синхронизировано с локальной базой.');}catch(e){notice(e.message,true);}finally{busy=false;document.querySelectorAll('button').forEach(n=>n.disabled=false);controls();}}
function controls(){$('taskForm').querySelector('button').disabled=busy||!hasProject;const paused=detail?.task.state==='paused';$('snapshotForm').querySelector('button').disabled=busy||paused||!packet?.chat;
 for(const id of ['chatForm','operationForm','checkpointForm','acceptForm'])$(id).querySelector('button').disabled=busy||paused;
 $('acceptForm').querySelector('button').disabled=busy||paused||!$('checkpointSelect').value;
 $('transitionForm').querySelector('button').disabled=busy||!$('transitionSelect').value;
 $('copy').disabled=busy||!packet;}
function row(container,title,extra){const r=elem('div',undefined,'item');r.append(elem('span',title));if(extra)r.append(extra);container.append(r);}
function options(select,items){select.replaceChildren(...items.map(([v,t])=>{const o=elem('option',t);o.value=v;return o;}));}
function transitionOptions(){const op=detail?.operations.find(o=>o.key===$('operationSelect').value);options($('transitionSelect'),(transitions[op?.state]||[]).filter(s=>!(detail.task.state==='paused'&&op.state==='planned'&&s==='started')).map(s=>[s,states[s]]));controls();}
async function refresh(){const data=await call('overview');hasProject=!!data.project;$('projectView').replaceChildren();$('projectForm').hidden=!!data.project;$('taskForm').querySelector('button').disabled=!data.project;
 if(data.project)$('projectView').append(link(data.project.url,data.project.name));
 else $('projectView').textContent='Добавьте ссылку на созданный проект.';
 if(!data.tasks.some(t=>t.id===task))task=data.tasks[0]?.id||null;
 $('tasks').replaceChildren();
 for(const t of data.tasks){const b=elem('button',t.goal+' · '+states[t.state],'task'+(t.id===task?' active':''));b.type='button';b.onclick=()=>act(async()=>{task=t.id;await refresh();});$('tasks').append(b);}
 $('workspace').hidden=!task;
 if(!task){detail=null;packet=null;return;}
 detail=await call('status',[task]);
 $('taskTitle').textContent=detail.task.goal;$('pause').textContent=detail.task.state==='paused'?'Возобновить':'Приостановить';
 $('requirements').textContent='Критерии: '+detail.task.criteria+'\nОграничения: '+detail.task.constraints;
 $('chats').replaceChildren();
 for(const role of Object.keys(roles)){
  const list=detail.chats.filter(c=>c.role===role);
  if(!list.length)row($('chats'),roles[role]+' — нет диалога');
  list.forEach((c,i)=>row($('chats'),roles[role]+' '+String(i+1).padStart(3,'0')+' · '+(c.active?'Активный':'Архив'),link(c.url,'Открыть')));
 }
 $('operations').replaceChildren();
 detail.operations.forEach(o=>row($('operations'),o.key+' · '+o.description+' · '+states[o.state]+(o.evidence?' · '+o.evidence:'')));
 options($('operationSelect'),detail.operations.filter(o=>transitions[o.state]).map(o=>[o.key,o.key]));
 transitionOptions();
 $('checkpoints').replaceChildren();detail.checkpoints.forEach(c=>row($('checkpoints'),c.key+' · '+c.criteria+' · '+states[c.state]+(c.evidence?' · '+c.evidence:'')));
 options($('checkpointSelect'),detail.checkpoints.filter(c=>c.state==='open').map(c=>[c.key,c.key]));
 $('events').textContent=JSON.stringify(detail.events,null,2);$('snapshots').textContent=JSON.stringify(detail.snapshots,null,2);
 await loadPacket();
}
async function loadPacket(){packet=await call('resume',[task,$('role').value]);$('version').textContent='Версия '+packet.version+(packet.chat?' · активный диалог':' · зарегистрируйте диалог');
 $('packet').value=JSON.stringify(packet,null,2);
 const f=$('snapshotForm');f.elements.next.value=packet.context.next||'';
 for(const key of ['facts','hypotheses'])f.elements[key].value=Array.isArray(packet.context[key])?packet.context[key].map(v=>typeof v==='string'?v:JSON.stringify(v)).join('\n'):'';
 controls();
}
function bind(id,fn){$(id).addEventListener('submit',e=>{e.preventDefault();const form=e.currentTarget;const d=Object.fromEntries(new FormData(form));act(async()=>{await fn(d);if(!['projectForm','snapshotForm'].includes(id))form.reset();await refresh();});});}
bind('projectForm',d=>call('project',[d.name,d.url]));
bind('taskForm',async d=>{task=await call('task',[d.goal,d.criteria,d.constraints]);});
bind('chatForm',async d=>{await call('chat',[task,d.role,d.url]);$('role').value=d.role;});
bind('snapshotForm',d=>{if(!packet?.chat)throw Error('Нет активного диалога');const lines=s=>String(s||'').split('\n').map(x=>x.trim()).filter(Boolean);return call('snapshot',[task,packet.role,packet.chat.id,packet.version,{...packet.context,next:d.next,facts:lines(d.facts),hypotheses:lines(d.hypotheses)},crypto.randomUUID()]);});
bind('operationForm',d=>call('operation',[task,d.key,d.description]));
bind('transitionForm',d=>{const o=detail.operations.find(o=>o.key===d.key);return call('transition',[task,d.key,o.state,d.state,d.evidence||null]);});
bind('checkpointForm',d=>call('checkpoint',[task,d.key,d.criteria]));
bind('acceptForm',d=>call('accept',[task,d.key,d.evidence,d.independent==='on']));
$('role').onchange=()=>act(loadPacket);
$('operationSelect').onchange=transitionOptions;
$('pause').onclick=()=>act(async()=>{await call('pause',[task,detail.task.state!=='paused']);await refresh();});
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('packet').value);notice('Пакет скопирован. Вставьте его в выбранный чат вручную.');}catch{$('packet').focus();$('packet').select();notice('Выделен пакет для ручного копирования.');}};
act(refresh);
