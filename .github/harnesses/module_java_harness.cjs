'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const SOURCE='8b26b1cd2ee1941dfd1f7c78a8229a3d808895c1',TRUST='/tmp/gh-aw/agent/module-java-readiness/cacerts',hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function javaEnvironment(env,input,trustBytes){
 assert.equal(env.GITHUB_REPOSITORY,'mohanad-hafez/opentelemetry-java-checks');assert.equal(input.source_ref,SOURCE);assert.equal(input.trust_path,TRUST);assert.equal(hash(trustBytes),input.trust_sha256);assert(trustBytes.length>1000);assert.equal(env.GRADLE_USER_HOME,'/tmp/gh-aw/agent/module-gradle-home');
 return{...env,JAVA_TOOL_OPTIONS:(env.JAVA_TOOL_OPTIONS||'')+' -Djavax.net.ssl.trustStore='+TRUST+' -Djavax.net.ssl.trustStorePassword=changeit'};
}
function main(){assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');const dir='/tmp/gh-aw/agent/module-java-readiness',input=JSON.parse(fs.readFileSync(dir+'/input.json')),env=javaEnvironment(process.env,input,fs.readFileSync(TRUST));
 const receipt={source_ref:SOURCE,trust_path:TRUST,trust_sha256:input.trust_sha256,proxy_options_preserved:true,run_id:process.env.GITHUB_RUN_ID,commit:process.env.GITHUB_SHA};fs.writeFileSync(dir+'/HARNESS-ENVIRONMENT.json',JSON.stringify(receipt,null,2),{flag:'wx'});
 const r=cp.spawnSync(process.execPath,[path.join(__dirname,'integrated_auto_harness.cjs'),...process.argv.slice(2)],{env,stdio:'inherit',timeout:1800000});if(r.error)throw r.error;process.exitCode=r.status??1;
}
if(require.main===module)try{main()}catch(e){process.stderr.write('module-java-harness: '+e.message+'\n');process.exitCode=1}
module.exports={javaEnvironment,SOURCE,TRUST};
