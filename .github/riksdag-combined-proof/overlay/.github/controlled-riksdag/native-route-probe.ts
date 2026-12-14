import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {MCPClient} from '../../scripts/mcp-client.js';
const require=createRequire(import.meta.url),{configuredEnvironment}=require('./setup-env-harness.cjs');
const out='/tmp/gh-aw/riksdag-native-route-proof';assert(!fs.existsSync(out));fs.mkdirSync(out,{recursive:true});
const script=path.join(process.env.GITHUB_WORKSPACE!,'scripts/mcp-setup.sh');
const original=cp.spawnSync('/bin/bash',['-c','set -euo pipefail; source "$1"; "$2" -e \'process.stdout.write(JSON.stringify({MCP_SERVER_URL:process.env.MCP_SERVER_URL,MCP_AUTH_TOKEN:process.env.MCP_AUTH_TOKEN,MCP_CLIENT_TIMEOUT_MS:process.env.MCP_CLIENT_TIMEOUT_MS}))\' >&3','source-original-setup',script,process.execPath],{env:process.env,stdio:['ignore','inherit','inherit','pipe'],encoding:'utf8',timeout:30000});
assert.equal(original.status,0,'Source setup failed');const a=JSON.parse(original.output[3] as string),b=configuredEnvironment({...process.env,GHAW_RIKSDAG_ARM:'code'});
for(const key of ['MCP_SERVER_URL','MCP_AUTH_TOKEN','MCP_CLIENT_TIMEOUT_MS'])assert(a[key]===b[key],'Original/code setup value differs');
assert.equal(a.MCP_SERVER_URL,'http://awmg-mcpg:8080/mcp/riksdag-regering');assert.equal(a.MCP_CLIENT_TIMEOUT_MS,'90000');assert(typeof a.MCP_AUTH_TOKEN==='string'&&a.MCP_AUTH_TOKEN.length>0,'Native gateway authentication missing');
const configFile=process.env.GH_AW_MCP_CONFIG||'/home/runner/.copilot/mcp-config.json',config=JSON.parse(fs.readFileSync(configFile,'utf8'));assert(config.gateway?.apiKey||config.mcpServers?.['riksdag-regering']?.headers?.Authorization,'Native source-supported config key shape missing');
// Keys and configuration values are never stored or printed.
const client=new MCPClient({baseURL:a.MCP_SERVER_URL,authToken:a.MCP_AUTH_TOKEN,timeout:90000,maxRetries:0});
const start=Date.now(),sync=await client.request('get_sync_status',{}),end=Date.now();assert.equal(sync.status,'live');assert.deepEqual(sync.sources,{riksdagen:'data.riksdagen.se',regeringen:'g0v.se'});const stamp=Date.parse(sync.generated_at as string);assert(Number.isFinite(stamp)&&stamp>=start-1000&&stamp<=end+1000);assert(!Object.hasOwn(sync,'last_updated'));
fs.writeFileSync(out+'/SOURCE-NATIVE-SYNC.json',JSON.stringify(sync,null,2)+'\n',{flag:'wx'});
function jsonReply(text:string){const trimmed=text.trim();if(trimmed.startsWith('{'))return JSON.parse(trimmed);const lines=trimmed.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trim()).filter(x=>x&&x!=='[DONE]');assert.equal(lines.length,1);return JSON.parse(lines[0]);}
const headers:Record<string,string>={'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:a.MCP_AUTH_TOKEN};if(client.sessionId)headers['Mcp-Session-Id']=client.sessionId;
const response=await fetch(a.MCP_SERVER_URL,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:500,method:'tools/list',params:{}}),signal:AbortSignal.timeout(90000)});assert.equal(response.status,200);const tools=jsonReply(await response.text());assert(!tools.error);const names=(tools.result.tools as Array<{name:string}>).map(x=>x.name.replace(/^riksdag-regering--/,''));const expected=JSON.parse(fs.readFileSync('.github/controlled-riksdag/EXPECTED-TOOLS.json','utf8')) as string[];assert.deepEqual([...names].sort(),[...expected].sort());
fs.writeFileSync(out+'/NATIVE-TOOLS.json',JSON.stringify({tool_names:names,count:names.length},null,2)+'\n',{flag:'wx'});
const query=await client.request('get_interpellationer',{limit:1});assert(Array.isArray(query.dokument),'Native real public query did not return document records');assert((query.dokument as unknown[]).length<=1);assert(!Object.hasOwn(query,'error'));
fs.writeFileSync(out+'/SOURCE-PUBLIC-QUERY.json',JSON.stringify({request:{name:'get_interpellationer',arguments:{limit:1}},response:query},null,2)+'\n',{flag:'wx'});
fs.writeFileSync(out+'/RESULT.json',JSON.stringify({at:new Date().toISOString(),native_tools:32,source_MCP_client_used:true,original_and_code_setup_values_identical:true,native_config_key_shape_verified:true,authenticated_gateway_route_verified:true,generated_at_is_only_clock_metadata:true,data_freshness_claim:false,real_public_query_count:1,models:0,source_task_or_publication_accepted:false},null,2)+'\n',{flag:'wx'});
