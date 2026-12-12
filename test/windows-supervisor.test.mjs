import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

test('Windows supervisor builds as a background application without a console', {skip:process.platform!=='win32'}, t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-supervisor-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const output=path.join(dir,'Supervisor.exe');
 const build=spawnSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
  ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.resolve(import.meta.dirname,'../build-supervisor.ps1'),'-OutputPath',output],
  {windowsHide:true,encoding:'utf8',timeout:30000});
 assert.equal(build.status,0,build.stderr||build.stdout);
 const bytes=fs.readFileSync(output),pe=bytes.readUInt32LE(60);
 assert.equal(bytes.readUInt16LE(pe+24+68),2,'IMAGE_SUBSYSTEM_WINDOWS_GUI prevents a startup console');
});
