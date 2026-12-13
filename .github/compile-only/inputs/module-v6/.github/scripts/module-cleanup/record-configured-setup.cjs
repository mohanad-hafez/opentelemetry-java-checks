'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto');
const EXPECTED=Object.freeze({MODULE_DIR:'instrumentation/apache-httpclient/apache-httpclient-4.0/javaagent',MODULE_SHORT_NAME:'apache-httpclient-4.0:javaagent',GRADLE_USER_HOME:'/tmp/gh-aw/agent/module-gradle-home'});
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function contract(workflowText,workflowFile){
 assert(/^\.github\/workflows\/integrated-module-g1c2-(original|code)\.md$/.test(workflowFile));
 const engine=workflowText.match(/^engine:\r?\n([\s\S]*?)(?=^# Disable the AWF sandbox)/m);assert(engine,'Missing frozen engine declaration');
 for(const [key,value]of Object.entries(EXPECTED)){const found=engine[1].match(new RegExp('^    '+key+': ([^\\r\\n]+)$','m'));assert(found&&found[1]===value,'Configured nonsecret input differs: '+key);}
 const start=workflowText.indexOf('  - name: Provision disposable Gradle directories'),end=workflowText.indexOf('  - name: Setup Gradle',start);assert(start>=0&&end>start);
 const setup=workflowText.slice(start,end);for(const fragment of ['test ! -e "$cache"','mkdir -p "$cache" .gradle build','mkdir -p "$parent/.gradle" "$parent/build"'])assert(setup.includes(fragment));assert(workflowText.includes('      cache-disabled: true'));
 return{schema_version:1,kind:'workflow_configuration_data',workflow_file:workflowFile,workflow_file_sha256:hash(workflowText),engine_env:{...EXPECTED},disposable_directory_configuration:{gradle_home:EXPECTED.GRADLE_USER_HOME,project_directories:['.gradle','build'],nested_project_directories:'Each directory containing build.gradle.kts has .gradle and build directories.',provisioning_step_sha256:hash(setup),preexisting_gradle_home_rejected_by_setup:true,shared_gradle_cache_restore:false}};
}
function appendRecord(before,record){
 assert(Buffer.isBuffer(before));assert(before.toString('utf8',0,100).startsWith('<system>\nImmutable security policy.'));
 assert(!before.includes(Buffer.from('<configured-workflow-setup-data>')),'Record already present');
 const suffix=Buffer.from('\n\n<configured-workflow-setup-data>\n'+JSON.stringify(record,null,2)+'\n</configured-workflow-setup-data>\n');
 const after=Buffer.concat([before,suffix]);assert.deepEqual(after.subarray(0,before.length),before);return{after,evidence:{before_sha256:hash(before),before_bytes:before.length,after_sha256:hash(after),source_and_security_prefix_byte_identical:true,record_sha256:hash(suffix)}};
}
function main(){
 const workflow=process.argv[2];assert.equal(process.argv.length,3);const text=fs.readFileSync(workflow,'utf8'),record=contract(text,workflow),workspace=fs.realpathSync('.');
 for(const relative of ['.gradle','build',EXPECTED.MODULE_DIR+'/.gradle',EXPECTED.MODULE_DIR+'/build']){const target=path.resolve(workspace,relative);assert(target.startsWith(workspace+path.sep));assert(fs.lstatSync(target).isDirectory()&&!fs.lstatSync(target).isSymbolicLink());assert.equal(fs.realpathSync(target),target);}
 const cache=EXPECTED.GRADLE_USER_HOME;assert(fs.lstatSync(cache).isDirectory()&&!fs.lstatSync(cache).isSymbolicLink());assert.equal(fs.realpathSync(cache),cache);
 const prompt='/tmp/gh-aw/aw-prompts/prompt.txt',before=fs.readFileSync(prompt),result=appendRecord(before,record),receipt='/tmp/gh-aw/agent/configuration-visibility-receipt.json';
 fs.writeFileSync(receipt,JSON.stringify({record,...result.evidence},null,2),{flag:'wx'});fs.writeFileSync(prompt+'.configuration-data.pending',result.after,{flag:'wx'});fs.renameSync(prompt+'.configuration-data.pending',prompt);process.stdout.write('G1C2_SETUP_RECEIPT '+JSON.stringify({record,...result.evidence})+'\n');
}
if(require.main===module)main();module.exports={EXPECTED,contract,appendRecord};
