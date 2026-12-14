'use strict';
const assert=require('node:assert/strict'),{assertEquivalent,fingerprint}=require('./proficiency_clean_input.cjs');
function bind({manifest,repository,category,arm,inputs,attempt}){
 assert.equal(repository,'mohanad-hafez/ghaw-playground');assert.equal(manifest.repository,repository);assert.equal(attempt,1,'Rerun requires separate review');assert.equal(fingerprint(manifest.expected_workload),manifest.workload_sha256);
 assert(inputs&&typeof inputs.trial_id==='string'&&typeof inputs['pr-number']==='string');
 const matches=manifest.cases.filter(x=>x.category===category&&x.trial===inputs.trial_id);assert.equal(matches.length,1,'Missing or repeated planned trial');const row=matches[0];assert.equal(row.arm,arm,'Wrong variant for this input');assert.equal(row.state,'verified_unused_input');assert.equal(String(row.pr_number),inputs['pr-number'],'Wrong output destination');assert.equal(row.workload_sha256,manifest.workload_sha256);
 return row;
}
async function verifyLive({github,context,manifest,category,arm,attempt}){
 assert.equal(context.eventName,'workflow_dispatch');const row=bind({manifest,repository:context.repo.owner+'/'+context.repo.repo,category,arm,inputs:context.payload.inputs,attempt}),scope={...context.repo,pull_number:row.pr_number};
 const {data:pr}=await github.rest.pulls.get(scope);assert.equal(pr.number,row.pr_number);assert.equal(pr.head.sha,manifest.expected_workload.head);assert.equal(pr.base.sha,manifest.expected_workload.base);if(pr.labels.some(x=>x.name==='human-review'))return{category,trial:row.trial,arm,pr_number:row.pr_number,source_pause:true};const files=await github.paginate(github.rest.pulls.listFiles,{...scope,per_page:100}),comments=await github.paginate(github.rest.issues.listComments,{...context.repo,issue_number:row.pr_number,per_page:100}),reviews=await github.paginate(github.rest.pulls.listReviews,{...scope,per_page:100});
 assert.equal(pr.number,row.pr_number);assert.equal(pr.base.ref,manifest.base_branch);assert.equal(pr.head.ref,row.head_branch);const verified=assertEquivalent({pr,files,comments,reviews},manifest.expected_workload);
 return{category,trial:row.trial,arm,pr_number:row.pr_number,head:pr.head.sha,base:pr.base.sha,workload_sha256:verified.sha256,previous_comments:0,previous_reviews:0,source_inputs_verified:true};
}
module.exports={bind,verifyLive};
