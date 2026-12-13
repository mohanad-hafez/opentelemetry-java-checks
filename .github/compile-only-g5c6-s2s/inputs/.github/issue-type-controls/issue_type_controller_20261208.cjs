'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const SOURCE='8805b9536a58137b1b722ae4598631040e4760c4',REPOSITORY='mohanad-hafez/ghaw-playground';
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function planType({queue,activation,mainExitCode}){
 assert.equal(mainExitCode,0);assert.equal(activation.repository,REPOSITORY);assert.equal(activation.source_commit,SOURCE);assert.equal(activation.passed,true);assert(Number.isSafeInteger(activation.run_id)&&activation.run_id>0);assert(Number.isSafeInteger(activation.issue_number)&&activation.issue_number>0);assert.match(activation.input_sha256,/^[a-f0-9]{64}$/);assert.equal(typeof queue,'string');
 const messages=queue.trim()?queue.trim().split(/\r?\n/).map(JSON.parse):[],allowed=new Set(['record_type_proposal','add_labels','set_issue_field','noop','missing_tool','missing_data','report_incomplete']);
 for(const item of messages){assert(item&&typeof item==='object'&&!Array.isArray(item));assert(allowed.has(item.type),'Unexpected or model-published issue type requires inspection');if(item.repo!==undefined)assert.equal(item.repo,REPOSITORY);if(item.issue_number!==undefined)assert.equal(String(item.issue_number),String(activation.issue_number));assert(!Object.hasOwn(item,'issue_id'));}
 const drafts=messages.filter(x=>x.type==='record_type_proposal');assert.equal(drafts.length,1,'Exactly one explicit classification result is required');assert.equal(typeof drafts[0].proposal_json,'string');assert(drafts[0].proposal_json.length<=1000);
 const draft=JSON.parse(drafts[0].proposal_json);assert(draft&&typeof draft==='object'&&!Array.isArray(draft));assert.equal(typeof draft.propose,'boolean');assert.equal(typeof draft.rationale,'string');assert(draft.rationale.trim().length>0&&draft.rationale.length<=280);
 const allowedKeys=draft.propose?['propose','issue_type','rationale','confidence','suggest']:['propose','rationale'];assert(Object.keys(draft).every(k=>allowedKeys.includes(k)),'Unknown classification field');
 let args=null;if(draft.propose){assert(['Bug','Feature','Task'].includes(draft.issue_type));assert(['LOW','MEDIUM','HIGH'].includes(draft.confidence));if(draft.suggest!==undefined)assert.equal(draft.suggest,true,'Source forbids explicit direct application');
  args={issue_type:draft.issue_type,rationale:draft.rationale,confidence:draft.confidence,...(draft.suggest===true?{suggest:true}:{})};}
 return{repository:REPOSITORY,source_commit:SOURCE,run_id:activation.run_id,issue_number:activation.issue_number,input_sha256:activation.input_sha256,prior_queue_sha256:hash(queue),classification:draft,tool:args?'set_issue_type':null,args,
  source_native_intent_validation_security_and_publication_pending:true,other_queue_messages_preserved:true};
}
async function queueType(options){assert.equal(options.priorReceipt,null,'Do not replay an earlier or uncertain intent');const intent=planType(options);
 if(!intent.tool){await options.journal({...intent,state:'no_type_proposal'});return intent;}
 await options.journal({...intent,state:'intent_pending'});try{await options.emit(intent.tool,intent.args);}catch(error){await options.journal({...intent,state:'intent_delivery_uncertain',error:String(error.message).slice(0,500)});throw error;}
 await options.journal({...intent,state:'intent_emitted'});return intent;
}
function nativeCLIArgs(args){return Object.fromEntries(Object.entries(args).map(([key,value])=>{assert(['string','boolean'].includes(typeof value));return[key,typeof value==='boolean'?String(value):value];}));}
module.exports={SOURCE,REPOSITORY,hash,planType,queueType,nativeCLIArgs};
