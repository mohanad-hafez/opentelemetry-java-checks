'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function configuredEnvironment(env){
 assert(['original','code'].includes(env.GHAW_RIKSDAG_ARM),'Explicit source arm required');
 if(env.GHAW_RIKSDAG_ARM==='original')return env;
 const script=path.join(env.GITHUB_WORKSPACE,'scripts/mcp-setup.sh');
 assert.equal(hash(fs.readFileSync(script)),'ea538b8c8189043f0079a79981fb2e56bec622d120368dddb35e7cc00b3f952b');
 // The ephemeral gateway key travels only through a private process pipe and environment.
 // Do not print it or save the returned JSON in evidence.
 const r=cp.spawnSync('/bin/bash',['-c','set -euo pipefail; source "$1"; "$2" -e \'process.stdout.write(JSON.stringify({MCP_SERVER_URL:process.env.MCP_SERVER_URL,MCP_AUTH_TOKEN:process.env.MCP_AUTH_TOKEN,MCP_CLIENT_TIMEOUT_MS:process.env.MCP_CLIENT_TIMEOUT_MS}))\' >&3','riksdag-native-setup',script,process.execPath],{env,stdio:['ignore','inherit','inherit','pipe'],encoding:'utf8',maxBuffer:1024*1024,timeout:30000});
 assert.equal(r.status,0,'Native source environment setup failed');
 const delta=JSON.parse(r.output[3]);assert.equal(delta.MCP_SERVER_URL,'http://awmg-mcpg:8080/mcp/riksdag-regering');assert.equal(delta.MCP_CLIENT_TIMEOUT_MS,'90000');
 return {...env,...delta};
}
function main(){
 require(path.join(process.env.RUNNER_TEMP,'gh-aw/riksdag-trusted-v221/trusted-stage.cjs')).assertProtectedFromAgent(process.env);
 const native=path.join(__dirname,'copilot_harness.cjs');assert.equal(hash(fs.readFileSync(native)),'d2fb9894d0ec0b7ab70880a455491b3a2bfa64fb81f01ed02de0fba3112bb2b6');
 const env=configuredEnvironment(process.env);
 const result=cp.spawnSync(process.execPath,[native,...process.argv.slice(2)],{env,stdio:'inherit'});
 if(result.error)throw result.error;process.exitCode=result.status??1;
}
if(require.main===module)try{main()}catch(e){process.stderr.write('Riksdag setup harness: '+e.message+'\n');process.exitCode=1;}
module.exports={configuredEnvironment};
