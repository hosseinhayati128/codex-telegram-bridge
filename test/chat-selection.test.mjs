import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {State} from '../state.mjs';
import {Controller} from '../controller.mjs';
import {Desktop} from '../desktop.mjs';
import {Attachments} from '../attachments.mjs';

const A='10000000-0000-4000-8000-000000000001',B='10000000-0000-4000-8000-000000000002';
const message=(id,text)=>({update_id:id,message:{from:{id:1},chat:{id:1,type:'private'},date:Math.floor(Date.now()/1000),text}});
const callback=(id,data,who=1)=>({update_id:id,callback_query:{id:String(id),from:{id:who},message:{chat:{id:1,type:'private'}},data}});
const final=text=>({id:'answer',type:'agentMessage',phase:'final_answer',text});
function fixture(){
 const base=path.resolve(import.meta.dirname,'../private/test-chat-selection');
 fs.mkdirSync(base,{recursive:true});
 const root=fs.mkdtempSync(path.join(base,'case-')),state=new State(path.join(root,'bridge/private/state.json'));
 const workspaces={[A]:path.join(root,'first'),[B]:path.join(root,'second')};
 for(const dir of Object.values(workspaces))fs.mkdirSync(dir);
 const file=path.join(workspaces[B],'report.zip'),bytes=Buffer.from('exact report bytes');
 fs.writeFileSync(file,bytes);
 const chats=[{id:A,title:'First',alias:'this'},{id:B,title:'Second',alias:'second'}];
 const config={stateRoot:path.join(root,'bridge'),transferRoot:path.join(root,'transfers'),codexHome:path.join(root,'codex'),chats,callerThreadId:A};
 const sent=[],uploads=[],commands=[],reads=[],errors=new Map();
 const replies=new Map([[A,[{id:'first-turn',status:'completed',items:[final('first answer')]}]],[B,[{id:'second-turn',status:'completed',items:[final('**second answer**\n[Report](<'+file+'>)')]}]]]);
 const api={call:async(method,args)=>{sent.push({method,args});return{message_id:sent.length};},document:async(chatId,data,name)=>{uploads.push({chatId,bytes:Buffer.from(data),name});return{message_id:sent.length+uploads.length};}};
 const attachments=new Attachments({config,state,api,chatId:'1'});
 const desktop=new Desktop(config,state,(text,meta)=>attachments.notify(text,meta));
 desktop.read=async id=>{reads.push(id);if(errors.has(id))throw errors.get(id);return{thread:{id,cwd:workspaces[id]},turns:replies.get(id)??[]};};
 desktop.sendText=async(id,text)=>commands.push({id,text});
 const controller=new Controller({state,chats,desktop,attachments,api,owner:{userId:1,chatId:1},native:{prepare:()=>null,active:new Map()},status:()=> 'ready'});
 return{state,controller,desktop,attachments,sent,uploads,commands,reads,errors,replies,file,bytes,workspaces};
}
const messages=f=>f.sent.filter(s=>s.method==='sendMessage').map(s=>s.args);

for(const [label,input] of [['/use',()=>message(1,'/use second')],['button',()=>callback(1,'chat:'+B)]])
test('selecting a chat sends its latest formatted answer and file button: '+label,async()=>{
 const f=fixture(),u=input();
 await f.controller.update(u);
 const response=messages(f).find(m=>m.text.includes('second answer'));
 assert.ok(response);
 assert.equal(response.text,'Second\n\nsecond answer\nReport');
 assert.ok(response.entities.some(e=>e.type==='bold'));
 const keys=response.reply_markup.inline_keyboard.flat();
 const ticket=keys.find(k=>k.callback_data.startsWith('file:')).callback_data.slice(5);
 assert.equal(f.state.data.downloads[ticket].threadId,B);
 assert.ok(keys.some(k=>k.callback_data==='ui:home'));
 assert.deepEqual(f.reads,[B]);
 assert.deepEqual(f.uploads,[]);
 assert.deepEqual(f.commands,[]);
 assert.equal(f.state.get(1).state,'handled');
 await f.controller.update(u);
 assert.equal(messages(f).filter(m=>m.text.includes('second answer')).length,1);
});

test('a preview download stays bound to its chat after another chat is selected and can be requested again',async()=>{
 const f=fixture();
 await f.controller.update(message(1,'/use second'));
 const preview=messages(f).find(m=>m.text.includes('second answer'));
 assert.ok(preview);
 const ticket=preview.reply_markup.inline_keyboard.flat().find(k=>k.callback_data.startsWith('file:')).callback_data;
 await f.controller.update(message(2,'/use this'));
 await f.controller.update(callback(3,ticket));
 await f.controller.drainFiles();
 assert.equal(f.state.data.selected,'this');
 assert.equal(f.state.get(3).state,'submitted');
 assert.deepEqual(f.uploads.map(u=>u.bytes),[f.bytes]);
 await f.controller.update(message(4,'/use second'));
 const fresh=messages(f).at(-1).reply_markup.inline_keyboard.flat().find(k=>k.callback_data.startsWith('file:')).callback_data;
 assert.notEqual(fresh,ticket);
});

test('selection is durable before a slow preview and another selection cannot retarget its reply',async()=>{
 const f=fixture(),read=f.desktop.read.bind(f.desktop);
 let release,started,readStarted=false;
 const gate=new Promise(r=>release=r),reading=new Promise(r=>started=r);
 f.desktop.read=async id=>{if(id===A){readStarted=true;started();await gate;}return read(id);};
 const pending=f.controller.update(message(1,'/use this'));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(readStarted,true);
 await reading;
 const saved=JSON.parse(fs.readFileSync(f.state.file,'utf8'));
 assert.equal(saved.selected,'this');
 assert.equal(saved.journal['1'].state,'handled');
 await f.controller.update(message(2,'/use second'));
 release();
 await pending;
 assert.equal(f.state.data.selected,'second');
 assert.ok(messages(f).at(-1).text.startsWith('First\n\nfirst answer'));
 assert.ok(messages(f).some(m=>m.text.startsWith('Second\n\nsecond answer')));
});

test('a failed preview preserves the selected chat and next instruction target',async()=>{
 for(const code of ['CODEX_READ_RATE_LIMITED','APP_TOOLS_UNAVAILABLE']){
  const f=fixture();
  f.state.data.botLanguage='en';
  f.errors.set(B,Object.assign(new Error('offline'),{code}));
  await f.controller.update(message(1,'/use second'));
  assert.equal(f.state.data.selected,'second');
  assert.equal(JSON.parse(fs.readFileSync(f.state.file,'utf8')).selected,'second');
  assert.equal(f.state.get(1).state,'handled');
  assert.equal(f.state.get(1).errorCode,code);
  assert.ok(messages(f).at(-1).text.startsWith('Second\n\n'));
  assert.match(messages(f).at(-1).text,code==='CODEX_READ_RATE_LIMITED'?/rate limited/:/latest reply/);
  await f.controller.update(message(2,'continue here'));
  assert.deepEqual(f.commands,[{id:B,text:'continue here'}]);
 }
});

test('/last uses the same answer and file buttons, while foreign file links remain blocked',async()=>{
 const f=fixture();
 await f.controller.update(message(1,'/use second'));
 const selected=messages(f).at(-1);
 await f.controller.update(message(2,'/last'));
 assert.equal(messages(f).at(-1).text,selected.text);
 assert.deepEqual(messages(f).at(-1).reply_markup,selected.reply_markup);
 f.replies.set(A,[{id:'unsafe',status:'completed',items:[final('[foreign file](<'+f.file+'>)')]}]);
 await f.controller.update(message(3,'/use this'));
 assert.ok(messages(f).at(-1).reply_markup.inline_keyboard.flat().every(k=>!k.callback_data.startsWith('file:')));
});

test('latest-reply context skips an unfinished draft and empty chats explain that no final answer exists',async()=>{
 const f=fixture();
 f.replies.set(A,[{id:'draft',status:'inProgress',items:[final('PRIVATE DRAFT')]},{id:'completed',status:'completed',items:[final('complete reply')]}]);
 const reply=await f.desktop.lastReply(A);
 assert.equal(reply.text,'complete reply');
 assert.equal(reply.cwd,f.workspaces[A]);
 assert.equal(await f.desktop.lastAnswer(A),'complete reply');
 f.replies.set(B,[]);
 await f.controller.update(message(1,'/use second'));
 assert.match(messages(f).at(-1).text,/هنوز پاسخ نهایی/);
 assert.equal(f.state.get(1).state,'handled');
});

test('foreign or forged selections cannot fetch a chat preview',async()=>{
 const f=fixture();
 await f.controller.update(callback(1,'chat:'+B,2));
 await f.controller.update(callback(2,'chat:10000000-0000-4000-8000-000000000099'));
 assert.deepEqual(f.reads,[]);
 assert.equal(f.state.data.selected,'this');
});
