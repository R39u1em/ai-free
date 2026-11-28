import {createTask} from './duo.mjs';
import {runDuo} from './single-session.mjs';

export async function runOfficialTrial(client,{model,onState}={}){
  const session=await client.getSession();
  if(session.status!=='connected'||!session.sharing)throw Error('An authorized ChatGPT plan connection is required');
  const models=await client.listModels({signal:AbortSignal.timeout(30000)});
  if(typeof model!=='string'||!models.some(m=>m.slug===model))throw Error('Select an available model');
  const task=createTask('For the input numbers [9,2,7,5], return exactly a JSON object with ascending (the sorted array), count (number of entries) and sum (sum of entries). The worker must output only the JSON object without markdown.','The array is sorted numerically, all four entries are preserved, and count and sum are mathematically correct.',2);
  return runDuo(task,{
    ask:async({prompt})=>{
      const response=await client.streamResponse({model,input:prompt,signal:AbortSignal.timeout(90000)});
      return response.text;
    },
    verify:async({candidate})=>{
      let value;
      try{value=JSON.parse(candidate);}catch{return {ok:false,evidence:'Candidate is not a JSON object'};}
      const input=[9,2,7,5];
      const sorted=input.slice().sort((a,b)=>a-b);
      const sum=input.reduce((a,b)=>a+b,0);
      const ok=!!value&&typeof value==='object'&&Object.keys(value).length===3&&
        JSON.stringify(value.ascending)===JSON.stringify(sorted)&&value.count===input.length&&value.sum===sum;
      return {ok,evidence:ok?'Local calculation verifies array, count and sum':'Local calculation found an incorrect array, count or sum'};
    },
    onState
  });
}
