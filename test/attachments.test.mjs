import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {incomingAttachment,safeFilename,Attachments} from '../attachments.mjs';import {TelegramApi} from '../telegram.mjs';import {State} from '../state.mjs';
const A='10000000-0000-4000-8000-000000000001';
function fixture(){const base=path.resolve(import.meta.dirname,'../private/test-attachments');fs.mkdirSync(base,{recursive:true});const root=fs.mkdtempSync(path.join(base,'case-')),cwd=path.join(root,'workspace');fs.mkdirSync(cwd);const state=new State(path.join(root,'bridge/private/state.json')),sent=[];const api={download:async(fid,dest)=>{const bytes=Buffer.from([0,255,4,13,10]);fs.writeFileSync(dest,bytes);return{bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};},document:async(chat,bytes,name)=>{sent.push({bytes,name});return{message_id:1};}};return{root,cwd,state,sent,api,files:new Attachments({config:{stateRoot:path.join(root,'bridge'),transferRoot:path.join(root,'transfers'),codexHome:path.join(root,'codex')},state,api,chatId:'owner'})};}
test('documents/media normalize without trusting file names and Windows path separators cannot escape inbox',()=>{assert.equal(incomingAttachment({document:{file_id:'f',file_name:'../../bad\\evil.txt',file_size:10}}).fileId,'f');assert.ok(safeFilename('../../bad\\evil.txt').endsWith('evil.txt'));assert.equal(/[\\/:]/.test(safeFilename('../../bad\\evil.txt')),false);assert.notEqual(safeFilename('CON'), 'CON');assert.equal(incomingAttachment({photo:[{file_id:'small'},{file_id:'large'}]}).fileId,'large');});
test('incoming attachment bytes are preserved under the frozen thread and prompt quotes data paths',async()=>{const f=fixture(),r=await f.files.receive({threadId:A,updateId:1,attachment:{fileId:'f',filename:'../../evil.txt'},caption:'بررسی کن'});assert.deepEqual([...fs.readFileSync(r.path)],[0,255,4,13,10]);assert.ok(r.path.startsWith(path.join(f.root,'transfers','incoming',A)));assert.ok(r.prompt.includes('بررسی کن'));assert.ok(r.prompt.includes(r.path.replaceAll('\\','/')));});
test('outgoing paths are real-path scoped, private state/remote URLs/directories are refused; changed ticket cannot upload',async()=>{const f=fixture(),file=path.join(f.cwd,'report.txt');fs.writeFileSync(file,'original');const ticket=f.files.register(A,file,f.cwd);assert.ok(ticket);f.files.consume(ticket);fs.writeFileSync(file,'changed content');await assert.rejects(()=>f.files.send(ticket,A,f.cwd),/changed|stale/i);assert.equal(f.sent.length,0);assert.throws(()=>f.files.register(A,'https://example.com/file',f.cwd),/path|scope/i);assert.throws(()=>f.files.register(A,f.cwd,f.cwd),/file/i);assert.throws(()=>f.files.register(A,f.state.file,path.dirname(f.state.file)),/private|protected/i);});
test('UNC paths are rejected before any filesystem/network lookup',()=>{const f=fixture(),original=fs.realpathSync;let lookedUp=false;fs.realpathSync=()=>{lookedUp=true;return f.cwd;};try{assert.throws(()=>f.files.resolve(A,'\\\\untrusted-host\\share\\file.txt',f.cwd));assert.equal(lookedUp,false);}finally{fs.realpathSync=original;}});
test('final-answer file links register only real local files, line citations/remote links are ignored, exact bytes upload once',async()=>{const f=fixture(),file=path.join(f.cwd,'result.zip');fs.writeFileSync(file,Buffer.from([0,255,1,2]));const kb=f.files.buttons(A,`[دانلود](<${file}>) [source](<${file}:12>) [web](https://example.com/f)`,f.cwd);assert.equal(kb.length,1);const token=kb[0][0].callback_data.slice(5);f.files.consume(token);await f.files.send(token,A,f.cwd);assert.deepEqual([...f.sent[0].bytes],[0,255,1,2]);assert.throws(()=>f.files.consume(token),/stale|used/i);});

test('slash-prefixed Windows app links offer canonical downloads for each chat', {skip:process.platform!=='win32'}, async()=>{
 const f=fixture();
 for(const thread of [A,'10000000-0000-4000-8000-000000000002']){
  const directory=path.join(f.files.codexHome,'visualizations/2026/12/16',thread),file=path.join(directory,'backup (1).zip'),bytes=Buffer.from([80,75,3,4,0,255]);
  fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(file,bytes);
  const published='/'+file.replaceAll('\\','/');
  const buttons=f.files.buttons(thread,`[backup](<${published}>)`,f.cwd);
  assert.equal(buttons.length,1);
  const ticket=buttons[0][0].callback_data.slice(5);
  assert.equal(f.files.buttons(thread,`[backup](<${published}>) [same](<${file}>)`,f.cwd).length,1);
  assert.equal(f.state.data.downloads[ticket].path,fs.realpathSync(file));
  assert.equal(f.files.resolve(thread,published,f.cwd).path,fs.realpathSync(file));
  f.files.consume(ticket);await f.files.send(ticket,thread,f.cwd);
  assert.deepEqual(f.sent.at(-1).bytes,bytes);
 }
});

test('slash-prefixed Windows app links retain private-file and other-chat restrictions', {skip:process.platform!=='win32'}, ()=>{
 const f=fixture(),published=file=>'/'+file.replaceAll('\\','/');
 assert.throws(()=>f.files.resolve(A,published(f.state.file),f.cwd),/protected|private/i);
 const directory=path.join(f.files.codexHome,'visualizations/2026/12/16','10000000-0000-4000-8000-000000000002'),file=path.join(directory,'other.zip');
 fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(file,'other chat');
 f.files.config.outputRootsByWorkspace={[f.cwd]:[f.root]};
 assert.throws(()=>f.files.resolve(A,published(file),f.cwd,{threadArtifacts:true}),/scope/i);
 for(const invalid of ['//C:/workspace/report.zip','/C:relative.zip',published(file)+':stream'])assert.throws(()=>f.files.resolve(A,invalid,f.cwd),/path/i);
});

test('Windows app drive prefixes do not become local drive paths on Linux', {skip:process.platform!=='linux'}, ()=>{
 const f=fixture();
 assert.throws(()=>f.files.resolve(A,'/C:/workspace/report.zip',f.cwd),/path/i);
});

test('a configured output directory offers downloadable files only to its own chat',async()=>{
 const f=fixture(),directory=path.join(f.root,'external-reports'),file=path.join(directory,'report.pdf');
 fs.mkdirSync(directory);
 fs.writeFileSync(file,'%PDF-external-report');
 const link=`[PDF](<${file}>)`;
 assert.equal(f.files.buttons(A,link,f.cwd).length,0);
 f.files.config.outputRootsByThread={[A]:[directory]};
 const buttons=f.files.buttons(A,link,f.cwd);
 assert.equal(buttons.length,1);
 const ticket=buttons[0][0].callback_data.slice(5);
 f.files.consume(ticket);
 await f.files.send(ticket,A,f.cwd);
 assert.equal(f.sent[0].bytes.toString(),'%PDF-external-report');
 assert.throws(()=>f.files.register('10000000-0000-4000-8000-000000000002',file,f.cwd),/scope/i);
 const sibling=path.join(f.root,'external-reports-other');
 fs.mkdirSync(sibling);
 fs.writeFileSync(path.join(sibling,'other.pdf'),'private');
 assert.throws(()=>f.files.register(A,path.join(sibling,'other.pdf'),f.cwd),/scope/i);
});

test('configured output roots cannot grant private, relative, or network file access',()=>{
 const f=fixture(),directory=path.join(f.root,'external'),file=path.join(directory,'report.pdf');
 fs.mkdirSync(directory);
 fs.writeFileSync(file,'%PDF-fixture');
 for(const roots of [['external'],['\\\\server\\share'],[null],directory]){
  f.files.config.outputRootsByThread={[A]:roots};
  assert.throws(()=>f.files.register(A,file,f.cwd),/scope/i);
 }
 f.files.config.outputRootsByThread={[A]:[f.root]};
 assert.throws(()=>f.files.register(A,f.state.file,f.cwd),/private|protected/i);
});

const directoryAlias=(target,alias)=>fs.symlinkSync(target,alias,process.platform==='win32'?'junction':'dir');

test('workspace output roots serve current and future chats without per-chat grants',async()=>{
 const f=fixture(),output=path.join(f.root,'shared-output'),alias=path.join(f.cwd,'output');
 fs.mkdirSync(output);directoryAlias(output,alias);
 f.files.config.outputRootsByWorkspace={[f.cwd]:[output]};
 const ids=[A,'10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003'];
 for(const [index,thread] of ids.entries()){
  const file=path.join(output,'report-'+index+'.pdf'),published=path.join(alias,path.basename(file)),bytes=Buffer.from('%PDF-report-'+index);
  fs.writeFileSync(file,bytes);
  const buttons=f.files.buttons(thread,`[report](<${published}>)`,f.cwd);
  assert.equal(buttons.length,1);
  const ticket=buttons[0][0].callback_data.slice(5);
  f.files.consume(ticket);await f.files.send(ticket,thread,f.cwd);
  assert.deepEqual(f.sent.at(-1).bytes,bytes);
 }
});

test('a shared output grant belongs to the exact workspace rather than the chat ID or a path prefix',()=>{
 const f=fixture(),output=path.join(f.root,'shared-output'),file=path.join(output,'report.pdf');
 fs.mkdirSync(output);fs.writeFileSync(file,'report');
 f.files.config.outputRootsByWorkspace={[f.cwd]:[output]};
 assert.equal(f.files.resolve(A,file,f.cwd).name,'report.pdf');
 for(const cwd of [f.cwd+'-other',path.join(f.cwd,'nested-project'),path.join(f.root,'different-workspace'),undefined])assert.throws(()=>f.files.resolve(A,file,cwd),/scope/i);
});

test('workspace keys accept normalized local paths and ignore malformed or network grants',()=>{
 const f=fixture(),output=path.join(f.root,'shared-output'),file=path.join(output,'report.pdf');
 fs.mkdirSync(output);fs.writeFileSync(file,'report');
 const key=(process.platform==='win32'?f.cwd.toUpperCase():f.cwd)+path.sep+'.'+path.sep;
 f.files.config.outputRootsByWorkspace={[key]:[output]};
 assert.equal(f.files.resolve(A,file,f.cwd).name,'report.pdf');
 for(const grants of [{'relative-workspace':[output]},{'\\\\server\\workspace':[output]},{[f.cwd]:output},{[f.cwd]:['relative-output','\\\\server\\output',null]}]){
  f.files.config.outputRootsByWorkspace=grants;
  assert.throws(()=>f.files.resolve(A,file,f.cwd),/scope/i);
 }
});

test('per-chat output exceptions remain additional to shared workspace exports',()=>{
 const f=fixture(),shared=path.join(f.root,'shared-output'),extra=path.join(f.root,'one-chat-output'),other='10000000-0000-4000-8000-000000000002';
 fs.mkdirSync(shared);fs.mkdirSync(extra);fs.writeFileSync(path.join(shared,'shared.pdf'),'shared');fs.writeFileSync(path.join(extra,'extra.pdf'),'extra');
 f.files.config.outputRootsByWorkspace={[f.cwd]:[shared]};f.files.config.outputRootsByThread={[A]:[extra]};
 assert.equal(f.files.resolve(other,path.join(shared,'shared.pdf'),f.cwd).name,'shared.pdf');
 assert.equal(f.files.resolve(A,path.join(extra,'extra.pdf'),f.cwd).name,'extra.pdf');
 assert.throws(()=>f.files.resolve(other,path.join(extra,'extra.pdf'),f.cwd),/scope/i);
});

test('sharing project exports cannot use another chat download ticket',async()=>{
 const f=fixture(),output=path.join(f.root,'shared-output'),file=path.join(output,'report.pdf'),other='10000000-0000-4000-8000-000000000002';
 fs.mkdirSync(output);fs.writeFileSync(file,'shared report');
 f.files.config.outputRootsByWorkspace={[f.cwd]:[output]};
 const ticket=f.files.register(A,file,f.cwd);f.files.consume(ticket);
 await assert.rejects(()=>f.files.send(ticket,other,f.cwd),/stale/i);assert.equal(f.sent.length,0);
 await f.files.send(ticket,A,f.cwd);assert.equal(f.sent[0].bytes.toString(),'shared report');
});

test('workspace export roots cannot expose private state or another chat artifacts',()=>{
 const f=fixture(),other='10000000-0000-4000-8000-000000000002';
 f.files.config.outputRootsByWorkspace={[f.cwd]:[f.root]};
 assert.throws(()=>f.files.resolve(A,f.state.file,f.cwd,{threadArtifacts:true}),/private|protected/i);
 const directory=path.join(f.files.codexHome,'visualizations/2026/12/15',other),file=path.join(directory,'report.pdf');
 fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(file,'other chat');
 assert.throws(()=>f.files.resolve(A,file,f.cwd,{threadArtifacts:true}),/scope/i);
});

test('a workspace directory alias downloads only from its chat-approved physical output root',async()=>{
 const f=fixture(),output=path.join(f.root,'output'),pdf=path.join(output,'pdf'),alias=path.join(f.cwd,'output');
 fs.mkdirSync(pdf,{recursive:true});
 const file=path.join(pdf,'report.pdf'),bytes=Buffer.from('%PDF-exact-report');
 fs.writeFileSync(file,bytes);
 directoryAlias(output,alias);
 const linked=path.join(alias,'pdf/report.pdf'),text=`[report](<${linked}>)`;
 assert.equal(f.files.buttons(A,text,f.cwd).length,0);
 f.files.config.outputRootsByThread={[A]:[pdf]};
 const buttons=f.files.buttons(A,text,f.cwd);
 assert.equal(buttons.length,1);
 assert.equal(f.files.buttons(A,text+` [same report](<${file}>)`,f.cwd).length,1);
 const ticket=buttons[0][0].callback_data.slice(5);
 assert.equal(f.state.data.downloads[ticket].path,fs.realpathSync(file));
 f.files.consume(ticket);
 await f.files.send(ticket,A,f.cwd);
 assert.deepEqual(f.sent.map(s=>s.bytes),[bytes]);
 assert.throws(()=>f.files.register('10000000-0000-4000-8000-000000000002',linked,f.cwd),/scope|linked/i);
 fs.writeFileSync(path.join(output,'outside.pdf'),'outside');
 assert.throws(()=>f.files.register(A,path.join(alias,'outside.pdf'),f.cwd),/scope|linked/i);
});

test('approved output roots cannot follow a directory alias into private state',()=>{
 const f=fixture(),alias=path.join(f.cwd,'private-copy');
 directoryAlias(path.dirname(f.state.file),alias);
 f.files.config.outputRootsByThread={[A]:[f.root]};
 assert.throws(()=>f.files.register(A,path.join(alias,path.basename(f.state.file)),f.cwd),/private|protected|linked/i);
});

test('an output directory alias cannot redirect through another directory link',()=>{
 const f=fixture(),output=path.join(f.root,'output'),elsewhere=path.join(f.root,'elsewhere'),alias=path.join(f.cwd,'output');
 fs.mkdirSync(output);fs.mkdirSync(elsewhere);fs.writeFileSync(path.join(elsewhere,'report.pdf'),'elsewhere');
 directoryAlias(elsewhere,path.join(output,'nested'));
 directoryAlias(output,alias);
 f.files.config.outputRootsByThread={[A]:[output]};
 assert.throws(()=>f.files.register(A,path.join(alias,'nested/report.pdf'),f.cwd),/scope|linked/i);
});

test('a directory alias with a network target is refused before resolving it',t=>{
 const f=fixture(),output=path.join(f.root,'output'),alias=path.join(f.cwd,'output');
 fs.mkdirSync(output);fs.writeFileSync(path.join(output,'report.pdf'),'report');
 directoryAlias(output,alias);
 f.files.config.outputRootsByThread={[A]:[f.root]};
 let followed=false;
 t.mock.method(fs,'readlinkSync',()=>String.raw`\\server\share`);
 t.mock.method(fs,'realpathSync',()=>{followed=true;throw new Error('Unexpected network lookup');});
 assert.throws(()=>f.files.resolve(A,path.join(alias,'report.pdf'),f.cwd),/scope|linked/i);
 assert.equal(followed,false);
});

test('an approved output root does not authorize a final file symlink',t=>{
 const f=fixture(),file=path.join(f.cwd,'report.pdf'),lstat=fs.lstatSync;
 fs.writeFileSync(file,'report');
 f.files.config.outputRootsByThread={[A]:[f.cwd]};
 t.mock.method(fs,'lstatSync',function(candidate,...args){return candidate===file?{isSymbolicLink:()=>true}:lstat(candidate,...args);});
 assert.throws(()=>f.files.resolve(A,file,f.cwd),/linked/i);
});

test('republishing a downloaded file offers a fresh usable button',async()=>{
 const f=fixture(),file=path.join(f.cwd,'report.pdf'),bytes=Buffer.from('%PDF-fixture');
 fs.writeFileSync(file,bytes);
 const link=`[PDF](<${file}>)`;
 const old=f.files.buttons(A,link,f.cwd)[0][0].callback_data.slice(5);
 f.files.consume(old);
 await f.files.send(old,A,f.cwd);
 const buttons=f.files.buttons(A,link,f.cwd);
 assert.equal(buttons.length,1);
 const fresh=buttons[0][0].callback_data.slice(5);
 assert.notEqual(fresh,old);
 assert.equal(f.files.buttons(A,link,f.cwd)[0][0].callback_data,'file:'+fresh);
 assert.throws(()=>f.files.consume(old),/stale|used/i);
 f.files.consume(fresh);
 await f.files.send(fresh,A,f.cwd);
 assert.deepEqual(f.sent.map(x=>x.bytes),[bytes,bytes]);
});

test('an uncertain upload can be requested again without reopening its old ticket',async()=>{
 const f=fixture(),file=path.join(f.cwd,'report.pdf');
 fs.writeFileSync(file,'%PDF-fixture');
 const link=`[PDF](<${file}>)`;
 const old=f.files.buttons(A,link,f.cwd)[0][0].callback_data.slice(5),send=f.api.document;
 f.api.document=async()=>{throw new Error('Upload acknowledgement lost');};
 f.files.consume(old);
 await assert.rejects(()=>f.files.send(old,A,f.cwd),/acknowledgement/);
 const buttons=f.files.buttons(A,link,f.cwd);
 assert.equal(buttons.length,1);
 const fresh=buttons[0][0].callback_data.slice(5);
 assert.notEqual(fresh,old);
 await assert.rejects(()=>f.files.send(old,A,f.cwd),/stale/i);
 f.api.document=send;
 f.files.consume(fresh);
 await f.files.send(fresh,A,f.cwd);
 assert.equal(f.sent.length,1);
});

test('Telegram getFile download is bounded and connection errors do not reveal tokens',async()=>{const token='123456:abcdefghijklmnopqrstuvwxyz_123456789',root=path.resolve(import.meta.dirname,'../private/test-telegram-files');fs.mkdirSync(root,{recursive:true});const dest=path.join(fs.mkdtempSync(path.join(root,'case-')),'x');let calls=0;const api=new TelegramApi(token,async()=>++calls===1?new Response(JSON.stringify({ok:true,result:{file_path:'documents/file_1.bin',file_size:5}})):new Response(new Uint8Array([1,2,3,4,5])));const result=await api.download('file-id',dest,10);assert.equal(result.bytes,5);assert.deepEqual([...fs.readFileSync(dest)],[1,2,3,4,5]);const broken=new TelegramApi(token,async()=>{throw Error('https://api.telegram.org/bot'+token);});await assert.rejects(()=>broken.download('f',dest+'2',10),e=>!e.message.includes(token));});
