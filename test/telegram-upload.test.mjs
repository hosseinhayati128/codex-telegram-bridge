import test from 'node:test';
import assert from 'node:assert/strict';
import {TelegramApi} from '../telegram.mjs';

const token='123456:abcdefghijklmnopqrstuvwxyz_123456789';
function connection(t,delay){
 t.mock.timers.enable({apis:['setTimeout']});
 t.mock.method(AbortSignal,'timeout',ms=>{
  const controller=new AbortController();
  setTimeout(()=>controller.abort(new Error('timeout')),ms);
  return controller.signal;
 });
 let attempts=0;
 const api=new TelegramApi(token,async(_url,{signal})=>{
  attempts++;
  return new Promise((resolve,reject)=>{
   signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
   setTimeout(()=>resolve({status:200,json:async()=>({ok:true,result:{message_id:42}})}),delay);
  });
 });
 return{api,attempts:()=>attempts};
}

for(const method of ['document','photo'])
test(`a ${method} upload can finish on a connection that takes longer than twenty seconds`,async t=>{
 const f=connection(t,25000);
 const pending=f.api[method]('1',Buffer.from('media'),method==='photo'?'image.png':'backup.zip',method==='photo'?'image/png':'application/octet-stream');
 pending.catch(()=>{});
 t.mock.timers.tick(25000);
 assert.deepEqual(await pending,{message_id:42});
 assert.equal(f.attempts(),1);
});

test('a stalled media upload stays bounded and is never automatically retried',async t=>{
 const f=connection(t,120000);
 const pending=assert.rejects(f.api.document('1',Buffer.from('archive'),'backup.zip'),error=>/write was not retried/.test(error.message)&&!error.message.includes(token));
 t.mock.timers.tick(90000);
 await pending;
 assert.equal(f.attempts(),1);
});

test('ordinary bot messages keep their shorter connection deadline',async t=>{
 const f=connection(t,25000);
 const pending=assert.rejects(f.api.call('sendMessage',{chat_id:'1',text:'notice'}),/write was not retried/);
 t.mock.timers.tick(20000);
 await pending;
 assert.equal(f.attempts(),1);
});
