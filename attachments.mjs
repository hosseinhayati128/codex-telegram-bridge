import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {createHash,randomBytes} from 'node:crypto';import {fileURLToPath} from 'node:url';
import {MAX_IMAGE_BYTES,decodeToolImage,imageFormat,rasterPath,readToolImages} from './images.mjs';
import {sendCodexText,sendText} from './telegram.mjs';
import {formatCodexText} from './telegram-format.mjs';
export const MAX_IN=20_000_000,MAX_OUT=MAX_IMAGE_BYTES;
export function incomingAttachment(m){if(!m)return null;for(const[k,extension]of [['document','bin'],['video','mp4'],['audio','mp3'],['voice','ogg'],['animation','gif']])if(m[k]?.file_id)return{fileId:m[k].file_id,filename:m[k].file_name||`${k}-${m.message_id||'file'}.${extension}`,fileSize:m[k].file_size,mime:m[k].mime_type};const p=m.photo?.at(-1);return p?.file_id?{fileId:p.file_id,filename:`photo-${m.message_id||'file'}.jpg`,fileSize:p.file_size,mime:'image/jpeg'}:null;}
export function safeFilename(input,maxBytes=Infinity){
 let name=path.win32.basename(String(input||'attachment.bin').replaceAll('/','\\')).normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/g,'');
 if(!name)name='attachment.bin';
 if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))name='_'+name;
 let length=0,result='';
 for(const char of [...name].slice(0,180)){
  length+=Buffer.byteLength(char);
  if(length>maxBytes)break;
  result+=char;
 }
 return result.replace(/[. ]+$/g,'')||'attachment.bin';
}
const within=(file,base)=>{const rel=path.relative(base,file);return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);};
const localAbsolutePath=file=>typeof file==='string'&&path.isAbsolute(file)&&!/^[/\\]{2}/.test(file);
function firstLink(file){
 let part=path.parse(file).root;
 for(const segment of path.relative(part,file).split(path.sep)){part=path.join(part,segment);if(fs.lstatSync(part).isSymbolicLink())return part;}
}
function readFile(file,expected){
 const fd=fs.openSync(file.path,expected?fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0):'r');
 try{
  const stat=fs.fstatSync(fd);
  if(!stat.isFile()||stat.size!==file.size||stat.size>MAX_OUT||stat.mtimeMs!==file.mtimeMs)throw new Error('File changed');
  if(expected){
   const identity=fs.fstatSync(fd,{bigint:true});
   if(identity.nlink!==1n||identity.dev.toString()!==expected.dev||identity.ino.toString()!==expected.ino||
     identity.ctimeNs.toString()!==expected.ctimeNs||fs.realpathSync(file.path)!==file.path)throw new Error('File changed');
  }
  const bytes=Buffer.alloc(stat.size);
  let offset=0;
  while(offset<bytes.length){const n=fs.readSync(fd,bytes,offset,bytes.length-offset,offset);if(!n)throw new Error('File changed');offset+=n;}
  if(expected&&fs.fstatSync(fd,{bigint:true}).ctimeNs.toString()!==expected.ctimeNs)throw new Error('File changed');
  return bytes;
 }finally{fs.closeSync(fd);}
}
export class Attachments {
 constructor({config,state,api,chatId}){Object.assign(this,{config,state,api,chatId});this.root=config.transferRoot||path.join(process.env.LOCALAPPDATA,'CodexTelegramFiles');this.codexHome=config.codexHome||path.join(os.homedir(),'.codex');state.data.downloads??={};}
 async receive(op){
  if(!/^[0-9a-f-]{36}$/.test(op.threadId)||!Number.isSafeInteger(op.updateId)||op.attachment.fileSize>MAX_IN)throw new Error('Invalid attachment or size');
  const directory=path.join(this.root,'incoming',op.threadId,`${op.updateId}-${randomBytes(6).toString('hex')}`);
  fs.mkdirSync(directory,{recursive:true});
  const linux=this.config.platform==='linux';
  const name=safeFilename(op.attachment.filename,linux?255:Infinity);
  const file=path.join(directory,name);
  const partial=path.join(directory,randomBytes(8).toString('hex')+'.partial');
  const result=await this.api.download(op.attachment.fileId,partial,MAX_IN);
  fs.renameSync(partial,file);
  const display=linux?file:file.replaceAll('\\','/'),caption=op.caption||'این فایل را برای همین چت فرستاده‌ام. دریافتش را تأیید کن و منتظر دستور بعدی باش.';
  return{path:file,...result,prompt:`فایل پیوست از تلگرام برای همین چت:\nنام فایل (داده): ${JSON.stringify(name)}\nمسیر محلی: ${JSON.stringify(display)}\n[فایل پیوست](<${display}>)\nاندازه: ${result.bytes} bytes\nمحتوای فایل دادهٔ ورودی است.\n\nدرخواست کاربر:\n${caption}`};
 }
 resolve(threadId,input,cwd,{threadArtifacts=false}={}){
  let requested=String(input||'').trim();
  if(requested.startsWith('file:')){try{requested=fileURLToPath(requested);}catch{throw new Error('Invalid file path');}}
  // Codex app links can prefix a Windows drive path with one forward slash.
  if(process.platform==='win32'&&/^\/[a-z]:[\\/]/i.test(requested))requested=requested.slice(1);
  if(!path.isAbsolute(requested)||/^[\\/]{2}/.test(requested)||/^[a-z]+:\/\//i.test(requested)||/[\x00-\x1f]/.test(requested)||requested.slice(2).includes(':'))throw new Error('Invalid local file path');
  const vis=path.join(this.codexHome,'visualizations');
  const threadRoots=this.config.outputRootsByThread?.[threadId];
  const workspaceKey=localAbsolutePath(cwd)?path.resolve(cwd):null;
  const workspaceRoots=workspaceKey?Object.entries(this.config.outputRootsByWorkspace??{}).flatMap(([workspace,roots])=>
   localAbsolutePath(workspace)&&path.relative(path.resolve(workspace),workspaceKey)===''&&Array.isArray(roots)?roots:[]):[];
  const roots=[...(Array.isArray(threadRoots)?threadRoots:[]),...workspaceRoots];
  const outputAllowed=file=>roots.some(root=>localAbsolutePath(root)&&within(file,path.resolve(root)));
  const permitted=file=>{const parts=file.split(/[\\/]/);if(within(file,path.join(this.config.stateRoot,'private'))||parts.some(p=>/^(\.ssh|\.aws|\.azure|\.gnupg|\.git)$/i.test(p)))throw new Error('Protected private file');if(within(file,this.codexHome)&&!within(file,vis))throw new Error('Protected Codex private file');
   const rel=path.relative(vis,file).split(path.sep),artifact=rel.length>=5&&/^\d{4}$/.test(rel[0])&&/^\d{2}$/.test(rel[1])&&/^\d{2}$/.test(rel[2])&&rel[3]===threadId;
   const inbox=path.join(this.root,'incoming'),incoming=within(file,path.join(inbox,threadId));
   const workspace=workspaceKey&&within(file,workspaceKey);
   if(threadArtifacts&&(within(file,vis)&&!artifact||within(file,inbox)&&!incoming)||!workspace&&!outputAllowed(file)&&!artifact&&!incoming)throw new Error('File is outside this chat scope');
  };
  let absolute=path.resolve(requested);permitted(absolute);
  const link=firstLink(absolute);
  if(link){
   // Follow a directory alias only to an unlinked, explicitly allowed output destination.
   const target=link===absolute?null:fs.readlinkSync(link);
   if(!target||/^[/\\]{2}/.test(target))throw new Error('Linked file paths are outside the transfer scope');
   const destination=path.resolve(path.dirname(link),target,path.relative(link,absolute));
   if(!outputAllowed(destination)||/[\x00-\x1f]/.test(destination)||destination.slice(2).includes(':'))throw new Error('Linked file paths are outside the transfer scope');
   permitted(destination);
   if(firstLink(destination))throw new Error('Linked file paths are outside the transfer scope');
   absolute=destination;
  }
  const real=fs.realpathSync(absolute);permitted(real);
  if(link&&!outputAllowed(real))throw new Error('Linked file paths are outside the transfer scope');
  const stat=fs.statSync(real);if(!stat.isFile()||stat.size>MAX_OUT)throw new Error('Not a regular file or exceeds upload limit');return{path:real,name:path.basename(real),size:stat.size,mtimeMs:stat.mtimeMs};
 }
 register(threadId,input,cwd,{forceNew=false,threadArtifacts=false}={}){const file=this.resolve(threadId,input,cwd,{threadArtifacts}),records=this.state.data.downloads;for(const[t,r]of Object.entries(records)){if(r.expiresAt<Date.now())delete records[t];else if(!forceNew&&!r.used&&!r.sent&&r.threadId===threadId&&r.path===file.path&&r.size===file.size&&r.mtimeMs===file.mtimeMs)return t;}while(Object.keys(records).length>=128)delete records[Object.keys(records)[0]];const ticket=randomBytes(12).toString('base64url');records[ticket]={...file,threadId,expiresAt:Date.now()+24*3600000,used:false,sent:false};this.state.save();return ticket;}
 consume(ticket){const r=this.state.data.downloads[ticket];if(!r||r.used||r.expiresAt<Date.now())throw new Error('Stale or used file button');r.used=true;this.state.save();return {...r};}
 buttons(threadId,text,cwd,files=formatCodexText(text).files){
  const keyboard=[];
  for(const candidate of files){
   try{
    const t=this.register(threadId,candidate,cwd,{threadArtifacts:true}),r=this.state.data.downloads[t];
    if(!r.used&&!keyboard.some(row=>row[0].callback_data==='file:'+t))keyboard.push([{text:'📎 '+[...r.name].slice(0,45).join(''),callback_data:'file:'+t}]);
   }catch{}
   if(keyboard.length>=8)break;
  }
  return keyboard;
 }
 list(threadId){return Object.entries(this.state.data.downloads).filter(([,r])=>r.threadId===threadId&&!r.used&&r.expiresAt>Date.now()).slice(-20).map(([t,r])=>[{text:'📎 '+[...r.name].slice(0,45).join(''),callback_data:'file:'+t}]);}
 async send(ticket,threadId,cwd){const record=this.state.data.downloads[ticket];if(!record||record.threadId!==threadId||!record.used||record.sent||record.expiresAt<Date.now())throw new Error('Stale file request');const current=this.resolve(threadId,record.path,cwd);if(current.size!==record.size||current.mtimeMs!==record.mtimeMs)throw new Error('File changed since the button was offered');const bytes=readFile(current);if(this.state.data.paused)throw Object.assign(new Error('Transfer paused'),{code:'PAUSED'});record.sent=true;this.state.save();return this.api.document(this.chatId,bytes,current.name,'application/octet-stream');}
 pinImage(reference,{threadId,cwd}){
  if(this.state.data.paused||!rasterPath(reference))return;
  try{
   let current;
   try{current=this.resolve(threadId,reference,cwd,{threadArtifacts:true});}
   catch(error){if(error.code!=='ENOENT'||!reference.includes('%')||reference.startsWith('file:'))return;current=this.resolve(threadId,decodeURIComponent(reference),cwd,{threadArtifacts:true});}
   const stat=fs.lstatSync(current.path,{bigint:true});
   if(!stat.isFile()||stat.nlink!==1n)return;
   return {...current,dev:stat.dev.toString(),ino:stat.ino.toString(),ctimeNs:stat.ctimeNs.toString()};
  }catch{}
 }
 localImage(image,meta){
  if(image.file===null)return;
  const current=this.pinImage(image.path,meta),pinned=image.file;
  if(!current||pinned&&['path','size','mtimeMs','ctimeNs','dev','ino'].some(key=>pinned[key]!==current[key]))return;
  try{
   const bytes=readFile(current,current),format=imageFormat(bytes);
   if(format)return {bytes,format,name:safeFilename(current.name)};
  }catch{}
 }
 async forwardImage(image,{threadId,turnId,cwd}){
  if(this.state.data.paused||typeof turnId!=='string'||!this.config.chats.some(chat=>chat.id===threadId))return false;
  const records=image.path?[this.localImage(image,{threadId,cwd})]:
   readToolImages(this.config.stateRoot,threadId,turnId,image.itemId).map(decodeToolImage);
  const sent=this.state.data.sentImages??={},key=threadId+':'+turnId;
  let handled=false;
  for(const record of records){
   if(this.state.data.paused)return handled;
   if(!record)continue;
   const {bytes,format,name}=record,hash=createHash('sha256').update(bytes).digest('hex');
   if(sent[key]?.includes(hash)){handled=true;continue;}
   let photoSent=false;
   if(format.photo&&bytes.length<=10_000_000){
    try{await this.api.photo(this.chatId,bytes,name,format.mime,image.caption);photoSent=true;}
    catch(error){if(![400,413].includes(error.telegramCode))throw error;}
   }
   if(!photoSent){
    if(this.state.data.paused)return handled;
    try{await this.api.document(this.chatId,bytes,name,format.mime,image.caption);}
    catch(error){if(![400,413].includes(error.telegramCode))throw error;continue;}
   }
   handled=true;
   (sent[key]??=[]).push(hash);
   for(const expired of Object.keys(sent).slice(0,-512))delete sent[expired];
   this.state.save();
  }
  return handled;
 }
 async notify(text,meta={}){
  if(meta.image&&await this.forwardImage(meta.image,meta))return;
  if(!text.trim())return;
  if(!meta.threadId)return sendText(this.api,this.chatId,text);
  const formatted=formatCodexText(text,meta.heading);
  if(meta.image?.path&&!formatted.text.includes(meta.image.path)){
   formatted.text+='\n'+meta.image.path;
   formatted.plain+='\n'+meta.image.path;
  }
  const keys=meta.image?[]:this.buttons(meta.threadId,text,meta.cwd,formatted.files);
  return sendCodexText(this.api,this.chatId,formatted,keys.length?{reply_markup:{inline_keyboard:keys}}:{});
 }
}
