'use strict';
// Embedded into the pinned native github-script step. Only two literal exports
// are staged. Do not scan the agent workspace or its build/cache directories.
async function redactPayload({fs,path,crypto,main,source,hostRoot,failed}) {
  const assert=require('node:assert/strict');
  const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
  assert.equal(fs.realpathSync(hostRoot),path.resolve(hostRoot),'Host root must be canonical');
  const stage=path.join(hostRoot,'g1c5-v4-agent-payload-redaction-r1');
  fs.mkdirSync(stage); // exclusive: never resume or overwrite a partial pass
  const entries=[];
  if(fs.existsSync(source)) {
    assert.equal(fs.realpathSync(source),path.resolve(source),'Export directory must be canonical');
    for(const name of ['cleanup.patch','cleanup.noop']) {
      const file=path.join(source,name);
      let st;try{st=fs.lstatSync(file);}catch(e){if(e.code==='ENOENT')continue;throw e;}
      assert(st.isFile()&&!st.isSymbolicLink(),'Export must be a regular file');assert.equal(st.nlink,1,'Export must have exactly one hard link');
      const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
      let bytes;try{const s=fs.fstatSync(fd);assert(s.isFile()&&s.dev===st.dev&&s.ino===st.ino&&s.nlink===1&&s.size<=16*1024*1024);bytes=fs.readFileSync(fd);}finally{fs.closeSync(fd);}
      fs.writeFileSync(path.join(stage,name),bytes,{flag:'wx'});
      entries.push({file,name,dev:st.dev,ino:st.ino,hash:digest(bytes)});
    }
  }
  await main({additionalDirectories:[stage]});
  assert(!failed(),'Native redaction failed; do not restore or upload payload');
  for(const e of entries) {
    assert.equal(fs.realpathSync(source),path.resolve(source));
    const clean=path.join(stage,e.name),st=fs.lstatSync(clean);
    assert(st.isFile()&&!st.isSymbolicLink()&&st.size<=16*1024*1024);
    const sourceStat=fs.lstatSync(e.file);assert(sourceStat.isFile()&&!sourceStat.isSymbolicLink()&&sourceStat.nlink===1,'Export alias changed before copyback');const bytes=fs.readFileSync(clean),fd=fs.openSync(e.file,fs.constants.O_RDWR|fs.constants.O_NOFOLLOW);
    try{const s=fs.fstatSync(fd);assert(s.isFile()&&s.dev===e.dev&&s.ino===e.ino&&s.nlink===1);assert.equal(digest(fs.readFileSync(fd)),e.hash,'Export changed during redaction');fs.writeSync(fd,bytes,0,bytes.length,0);fs.ftruncateSync(fd,bytes.length);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  }
}
module.exports={redactPayload};
