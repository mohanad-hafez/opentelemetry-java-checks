'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const {redactPayload}=require('./payload-redaction.cjs');
const id='redact_agent_payload_v4_r1';
function apply(graph){
 const g=structuredClone(graph),s=g.jobs.agent.steps,native=s.find(x=>x.id==='redact_secrets');
 assert(native&&s.find(x=>x.id==='validate_final_recovery_envelopes'));assert(!s.some(x=>x.id===id));
 const step=structuredClone(native);step.name='Redact cleanup export files';step.id=id;
 step.if="always() && steps.redact_secrets.outcome == 'success' && steps.validate_recovery_envelopes.outcome == 'success'";
 step.with.script=native.with.script.replace('await main();',`const fs = require('node:fs');\nconst crypto = require('node:crypto');\nconst redactPayload = ${redactPayload.toString()};\nawait redactPayload({fs,path,crypto,main,source:'/tmp/gh-aw/agent',hostRoot:path.join(process.env.RUNNER_TEMP,'gh-aw'),failed:()=>!!process.exitCode});`);
 assert(step.with.script.includes('additionalDirectories:[stage]'));
 s.splice(s.findIndex(x=>x.id==='validate_final_recovery_envelopes'),0,step);
 for(const u of s.filter(x=>x.uses?.startsWith('actions/upload-artifact')&&['agent','validated-cleanup-v4'].includes(x.with?.name)))u.if+=` && steps.${id}.outcome == 'success'`;
 return g;
}
if(require.main===module){
 const yaml=require('./vendor/yaml-2.8.1/dist/index.js');
 const [input,output]=process.argv.slice(2);assert.equal(process.argv.length,4);
 const raw=fs.readFileSync(input,'utf8'),comments=raw.split(/\r?\n/).filter(l=>l.startsWith('# gh-aw-'));
 assert(comments.some(l=>l.startsWith('# gh-aw-metadata: '))&&comments.some(l=>l.startsWith('# gh-aw-manifest: ')));
 fs.writeFileSync(output,comments.join('\n')+'\n# Explicit G1C5 V4 payload redaction correction R1.\n'+yaml.stringify(apply(yaml.parse(raw)),{lineWidth:0}),{flag:'wx'});
}
module.exports={apply,id};
