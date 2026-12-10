import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {Controller} from '../controller.mjs';import {State} from '../state.mjs';
const A='10000000-0000-4000-8000-000000000001',B='10000000-0000-4000-8000-000000000002';
function fixture(){const root=path.resolve(import.meta.dirname,'../private/test-file-routing');fs.mkdirSync(root,{recursive:true});const state=new State(path.join(fs.mkdtempSync(path.join(root,'case-')),'state.json')),sent=[],calls=[],received=[];let release;const pending=new Promise(r=>release=r);const files={receive:async op=>{received.push(op);await pending;return{path:'C:/inbox/x.txt',prompt:'attached file',bytes:3};}};const c=new Controller({state,chats:[{id:A,title:'A',alias:'this'},{id:B,title:'B',alias:'sogeking'}],owner:{userId:1,chatId:1},api:{call:async(m,a)=>{sent.push(a);return{message_id:sent.length};}},desktop:{lastReply:async()=>({text:'done'}),sendText:async(id,text,options)=>calls.push({id,text,options})},attachments:files,native:{prepare:()=>null,active:new Map()},status:()=> 'ready'});return{state,c,sent,calls,received,release};}
const text=(n,t)=>({update_id:n,message:{from:{id:1},chat:{id:1,type:'private'},date:Math.floor(Date.now()/1000),text:t}});
const upload=(n,extra={})=>({update_id:n,message:{from:{id:1},chat:{id:1,type:'private'},date:Math.floor(Date.now()/1000),document:{file_id:'f',file_name:'x.txt',file_size:3},caption:'caption',...extra}});
test('file download does not block selection, target and effort freeze before background transfer',async()=>{const f=fixture();await f.c.update(text(1,'/effort high'));await f.c.update(upload(2));await f.c.update(text(3,'/use sogeking'));assert.equal(f.calls.length,0);f.release();await f.c.drainFiles();assert.equal(f.received[0].threadId,A);assert.equal(f.calls[0].id,A);assert.equal(f.calls[0].options.thinking,'high');assert.equal(f.state.get(2).state,'submitted');await f.c.update(upload(2));assert.equal(f.received.length,1);});
test('forwarded owner file is data, forwarded text/wrong sender/creation replies do not dispatch commands',async()=>{const f=fixture();await f.c.update(upload(1,{forward_origin:{type:'user'}}));await f.c.update(text(2,'/use sogeking'));f.release();await f.c.drainFiles();assert.equal(f.received.length,1);assert.equal(f.received[0].caption,'');await f.c.update(upload(3,{from:{id:2}}));await f.c.update(upload(4,{reply_to_message:{message_id:9}}));assert.equal(f.received.length,1);});
test('queued transfer after process loss is uncertain and never automatically replayed',()=>{const f=fixture();f.state.begin(1,{kind:'incoming-file',threadId:A});f.state.finish(1,'queued');const restored=new State(f.state.file);assert.equal(restored.get(1).state,'uncertain');});
test('/pause during a download preserves received bytes but prevents the subsequent native write',async()=>{const f=fixture();await f.c.update(upload(1));await f.c.update(text(2,'/pause'));f.release();await f.c.drainFiles();assert.equal(f.state.data.paused,true);assert.equal(f.calls.length,0);assert.equal(f.state.get(1).state,'failed');assert.equal(f.state.get(1).localFile,'C:/inbox/x.txt');});

test('a throttled file preflight preserves received bytes and unused download buttons without replaying',async()=>{
 const rateLimit=()=>Object.assign(new Error('throttled'),{code:'CODEX_READ_RATE_LIMITED'});
 const incoming=fixture();
 incoming.c.desktop.sendText=async()=>{throw rateLimit();};
 await incoming.c.update(upload(1));
 incoming.release();
 await incoming.c.drainFiles();
 assert.equal(incoming.state.get(1).state,'failed');
 assert.equal(incoming.state.get(1).localFile,'C:/inbox/x.txt');
 assert.match(incoming.sent.at(-1).text,/محدود/);
 const outgoing=fixture(),ticket='AAAAAAAAAAAAAAAA';
 const record={threadId:A,used:false,sent:false,expiresAt:Date.now()+60000};
 outgoing.state.data.downloads={[ticket]:record};
 outgoing.c.attachments.consume=()=>{record.used=true;};
 outgoing.c.attachments.send=async()=>assert.fail('A throttled read cannot upload');
 outgoing.c.desktop.read=async()=>{throw rateLimit();};
 await outgoing.c.update({update_id:1,callback_query:{id:'1',from:{id:1},message:{chat:{id:1,type:'private'}},data:'file:'+ticket}});
 await outgoing.c.drainFiles();
 assert.equal(outgoing.state.get(1).state,'failed');
 assert.equal(record.used,false);
 assert.equal(record.sent,false);
 assert.match(outgoing.sent.at(-1).text,/محدود/);
});
