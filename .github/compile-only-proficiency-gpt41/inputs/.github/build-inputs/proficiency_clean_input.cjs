'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
function workload(snapshot){
 const {pr,files,comments,reviews}=snapshot;assert(pr&&Array.isArray(files)&&Array.isArray(comments)&&Array.isArray(reviews));assert.equal(pr.state,'open');assert.equal(pr.locked,false);assert.equal(pr.user.login,'mohanad-hafez');assert.equal(pr.base.repo.full_name,'mohanad-hafez/ghaw-playground');assert.equal(pr.head.repo.full_name,'mohanad-hafez/ghaw-playground');assert.equal(pr.comments,0);assert.equal(pr.review_comments,0);assert.equal(comments.length,0);assert.equal(reviews.length,0);assert.deepEqual(pr.labels,[]);assert.equal(files.length,pr.changed_files);assert.equal(pr.maintainer_can_modify,false);assert.equal(pr.draft,true);assert.match(pr.base.sha,/^[a-f0-9]{40}$/);assert.match(pr.head.sha,/^[a-f0-9]{40}$/);
 for(const file of files){assert.equal(typeof file.filename,'string');assert.match(file.sha,/^[a-f0-9]{40}$/);assert(file.patch===undefined||typeof file.patch==='string');}
 // A missing API patch remains explicit. Immutable base/head and file blobs bind its full bytes.
 return{title:pr.title,body:pr.body,base:pr.base.sha,head:pr.head.sha,draft:pr.draft,author:pr.user.login,maintainer_can_modify:pr.maintainer_can_modify,files:files.map(f=>({filename:f.filename,sha:f.sha,status:f.status,additions:f.additions,deletions:f.deletions,changes:f.changes,patch:f.patch??null}))};
}
function fingerprint(value){return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function assertEquivalent(snapshot,expected){const value=workload(snapshot);assert.deepEqual(value,expected,'Source PR input changed');return{sha256:fingerprint(value),value};}
module.exports={workload,fingerprint,assertEquivalent};
