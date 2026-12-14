'use strict';
const fs=require('fs'),assert=require('assert/strict');
function inspect(text){const values=Object.fromEntries(text.split('\n').map(l=>l.split(/:\s*/)).filter(x=>['CapEff','CapBnd','NoNewPrivs'].includes(x[0])));assert.equal(values.NoNewPrivs,'1','Native no-new-privileges missing');for(const name of ['CapEff','CapBnd']){assert.match(values[name]||'',/^[a-f0-9]+$/i);const caps=BigInt('0x'+values[name]);for(const bit of [12n,18n,21n])assert.equal(caps&(1n<<bit),0n,'Privileged namespace/network capability exposed');}return values;}
if(require.main===module)console.log(JSON.stringify(inspect(fs.readFileSync('/proc/self/status','utf8'))));module.exports={inspect};
