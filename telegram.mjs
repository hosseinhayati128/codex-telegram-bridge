import fs from 'node:fs';import {createHash} from 'node:crypto';import {Readable,Transform} from 'node:stream';import {pipeline} from 'node:stream/promises';
export class TelegramApi {
 constructor(token,fetchImpl=fetch){if(!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token))throw new Error('Invalid local bot credential');this.token=token;this.fetch=fetchImpl;}
 async request(method,body,headers){let result;try{const response=await this.fetch(`https://api.telegram.org/bot${this.token}/${method}`,{method:'POST',redirect:'error',headers,body,signal:AbortSignal.timeout(method==='getUpdates'?14000:['sendPhoto','sendDocument'].includes(method)?90000:20000)});result=[400,413].includes(response.status)&&['sendPhoto','sendDocument'].includes(method)?{ok:false,error_code:response.status}:await response.json();}catch{throw new Error('Telegram connection failed; write was not retried');}if(!result.ok){const telegramCode=Number(result.error_code)||0;throw Object.assign(new Error(`Telegram request rejected (${telegramCode}); write was not retried`),{telegramCode,notModified:/^Bad Request: message is not modified\b/i.test(result.description||'')});}return result.result;}
 call(method,params={}){if(!['getMe','getWebhookInfo','getUpdates','getFile','sendMessage','answerCallbackQuery','editMessageReplyMarkup','editMessageText','setMyCommands','getMyCommands'].includes(method))throw new Error('Unsupported Telegram method');return this.request(method,JSON.stringify(params),{'content-type':'application/json'});}
 upload(method,field,chatId,data,name,mime,caption){const form=new FormData();form.set('chat_id',chatId);form.set(field,new Blob([data],{type:mime}),name);if(caption)form.set('caption',caption);return this.request(method,form);}
 document(chatId,data,name='codex-request.txt',mime='text/plain;charset=utf-8',caption){return this.upload('sendDocument','document',chatId,data,name,mime,caption);}
 photo(chatId,data,name,mime,caption){return this.upload('sendPhoto','photo',chatId,data,name,mime,caption);}
 async download(fileId,destination,maxBytes=20_000_000){try{
  const file=await this.call('getFile',{file_id:fileId});if(file.file_size>maxBytes)throw new Error('size');
  if(typeof file.file_path!=='string'||file.file_path.startsWith('/')||file.file_path.split('/').some(s=>!/^[-A-Za-z0-9_.]+$/.test(s)||s==='.'||s==='..'))throw new Error('path');
  const response=await this.fetch(`https://api.telegram.org/file/bot${this.token}/${file.file_path}`,{redirect:'error',signal:AbortSignal.timeout(90000)});if(!response.ok||!response.body||Number(response.headers.get('content-length')||0)>maxBytes)throw new Error('download');
  let bytes=0;const hash=createHash('sha256'),meter=new Transform({transform(chunk,encoding,done){bytes+=chunk.length;if(bytes>maxBytes)return done(new Error('size'));hash.update(chunk);done(null,chunk);}});
  await pipeline(Readable.fromWeb(response.body),meter,fs.createWriteStream(destination,{flags:'wx',flush:true}));return{bytes,sha256:hash.digest('hex')};
 }catch{throw new Error('Telegram file download failed or exceeded the size limit; no action retried');}}
}
export function isOwner(update,owner,{allowForwardedMedia=false}={}){const cb=update.callback_query,m=cb?.message||update.message,from=cb?.from||m?.from;return !!m&&m.chat?.type==='private'&&String(from?.id)===String(owner.userId)&&String(m.chat.id)===String(owner.chatId)&&!from.is_bot&&(allowForwardedMedia||(!m.forward_origin&&!m.forward_from))&&!m.via_bot&&!m.is_automatic_forward;}
export async function sendText(api,chatId,text,extra={}){const chars=[...String(text)];if(chars.length<=3800)return api.call('sendMessage',{chat_id:chatId,text:String(text),...extra});await api.document(chatId,String(text),'codex-message.txt');return api.call('sendMessage',{chat_id:chatId,text:'متن کامل در فایل بالا آمده است.',...extra});}
export async function sendCodexText(api,chatId,{text,plain,entities},extra={}){
 if(!text.trim())return;
 const options={...extra,link_preview_options:{is_disabled:true}};
 if(text.length>3800)return sendText(api,chatId,plain,options);
 if(!entities.length)return sendText(api,chatId,text,options);
 try{return await api.call('sendMessage',{chat_id:chatId,text,entities,...options});}
 catch(error){if(error.telegramCode!==400)throw error;return sendText(api,chatId,plain,options);}
}
