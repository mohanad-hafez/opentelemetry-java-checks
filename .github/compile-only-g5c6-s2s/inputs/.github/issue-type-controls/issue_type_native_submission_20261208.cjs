'use strict';
const cp=require('node:child_process'),path=require('node:path'),readline=require('node:readline'),assert=require('node:assert/strict');
async function emitNative({actionsDir,tool,args,environment=process.env,timeoutMs=20000}){
 assert.equal(tool,'set_issue_type');assert.equal(environment.GITHUB_REPOSITORY,'mohanad-hafez/ghaw-playground');assert.equal(environment.GITHUB_RUN_ATTEMPT,'1');
 const child=cp.spawn(process.execPath,[path.join(actionsDir,'safe_outputs_mcp_server.cjs')],{env:environment,stdio:['pipe','pipe','pipe'],windowsHide:true}),pending=new Map();let next=1,stderr='';
 child.stderr.on('data',data=>{if(stderr.length<8000)stderr+=data.toString().slice(0,8000-stderr.length);});
 const reader=readline.createInterface({input:child.stdout});reader.on('line',line=>{let value;try{value=JSON.parse(line);}catch{return;}const waiter=pending.get(value.id);if(waiter){pending.delete(value.id);clearTimeout(waiter.timer);waiter.resolve(value);}});
 function rejectPending(error){for(const waiter of pending.values()){clearTimeout(waiter.timer);waiter.reject(error);}pending.clear();}
 child.on('error',error=>rejectPending(error));child.stdin.on('error',error=>rejectPending(error));child.on('exit',code=>rejectPending(Error('Native safe-output server exited before acknowledgement: '+code)));
 function request(method,params){const id=next++;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(Error('Native safe-output request timed out: '+method));},timeoutMs);pending.set(id,{timer,resolve,reject});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n',error=>{if(error){const waiter=pending.get(id);if(waiter){pending.delete(id);clearTimeout(timer);reject(error);}}});});}
 try{
  const init=await request('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'issue-type-code-controller',version:'1'}});assert(!init.error,'Native initialization failed');child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
  const list=await request('tools/list',{});assert(!list.error);const definition=list.result.tools.find(x=>x.name===tool);assert(definition,'The native source tool is not enabled');
  const response=await request('tools/call',{name:tool,arguments:args});assert(!response.error,'Native safe-output request failed');assert(response.result&&Array.isArray(response.result.content),'Native acknowledgement is incomplete');assert.equal(response.result.isError||false,false,'Native safe-output tool rejected the request');return{native_tool:tool,acknowledged:true};
 }finally{reader.close();child.stdin.end();child.kill();rejectPending(Error('Native submission transport closed'));}
}
module.exports={emitNative};
