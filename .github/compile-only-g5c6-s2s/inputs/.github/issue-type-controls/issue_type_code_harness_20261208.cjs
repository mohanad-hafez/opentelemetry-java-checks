'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {queueType,hash}=require('./issue_type_controller_20261208.cjs'),{emitNative}=require('./issue_type_native_submission_20261208.cjs');
async function main(){
 assert.equal(process.env.GITHUB_REPOSITORY,'mohanad-hafez/ghaw-playground');assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');
 const input=JSON.parse(fs.readFileSync(path.join(__dirname,'issue-type-runtime-input.json')));assert.equal(input.commit,process.env.GITHUB_SHA);assert.equal(input.activation.run_id,Number(process.env.GITHUB_RUN_ID));assert.equal(input.activation.repository,process.env.GITHUB_REPOSITORY);
 const output=process.env.GH_AW_SAFE_OUTPUTS;assert(output);const directory='/tmp/gh-aw/sandbox/agent/logs/issue-type-controller',receipt=path.join(directory,'intent.json');assert(!fs.existsSync(directory));
 const result=cp.spawnSync(process.execPath,[path.join(__dirname,'integrated_auto_harness.cjs'),...process.argv.slice(2)],{stdio:'inherit',env:process.env});assert(!result.error,result.error?.message);assert.equal(result.status,0,'Do not queue a type after a failed main session');
 assert(!fs.existsSync(directory));fs.mkdirSync(directory,{recursive:true});const before=fs.existsSync(output)?fs.readFileSync(output,'utf8'):'';fs.writeFileSync(path.join(directory,'queue-before.jsonl'),before,{flag:'wx'});
 const nativeEvent=path.join(process.env.RUNNER_TEMP,'gh-aw/safeoutputs/github_event.json');assert(fs.existsSync(nativeEvent),'The native gateway event copy is unavailable');assert(!fs.lstatSync(nativeEvent).isSymbolicLink());
 const eventBytes=fs.readFileSync(nativeEvent),event=JSON.parse(eventBytes);assert.equal(event.repository.full_name,process.env.GITHUB_REPOSITORY);const caller=JSON.parse(event.inputs.aw_context);assert.equal(caller.repo,process.env.GITHUB_REPOSITORY);assert.equal(caller.item_type,'issue');assert.equal(String(caller.item_number),String(input.activation.issue_number));
 const environment={...process.env,GITHUB_EVENT_PATH:nativeEvent};fs.writeFileSync(path.join(directory,'EVENT-BINDING.json'),JSON.stringify({run_id:input.activation.run_id,issue_number:input.activation.issue_number,native_event_sha256:hash(eventBytes),native_gateway_event_copy_used:true},null,2),{flag:'wx'});
 const intent=await queueType({queue:before,activation:input.activation,mainExitCode:result.status,priorReceipt:null,
  emit:(tool,args)=>emitNative({actionsDir:__dirname,tool,args,environment}),
  journal:async value=>{const temporary=receipt+'.pending';fs.writeFileSync(temporary,JSON.stringify({...value,commit:input.commit},null,2),{flag:'wx'});fs.renameSync(temporary,receipt);}});
 const after=fs.readFileSync(output,'utf8');assert(after.startsWith(before),'Native submission changed prior agent outputs');const extra=after.slice(before.length).trim();
 if(intent.tool){const appended=extra.split(/\r?\n/).map(JSON.parse);assert.equal(appended.length,1);assert.equal(appended[0].type,'set_issue_type');for(const [name,value]of Object.entries(intent.args))assert.deepEqual(appended[0][name],value,'Native queue changed selected intent metadata');}
 else assert.equal(extra,'','No-proposal classification unexpectedly appended a type');
 fs.writeFileSync(path.join(directory,'QUEUE-READBACK.json'),JSON.stringify({run_id:input.activation.run_id,commit:input.commit,prior_queue_sha256:hash(before),final_queue_sha256:hash(after),prior_queue_prefix_preserved:true,appended_type_messages:intent.tool?1:0,native_cli_proxy_remained_disabled:true},null,2),{flag:'wx'});
}
if(require.main===module)main().catch(error=>{process.stderr.write('issue-type-controller: '+error.message+'\n');process.exitCode=1;});module.exports={main};
