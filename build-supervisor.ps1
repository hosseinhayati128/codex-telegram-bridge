param([string]$OutputPath = (Join-Path $PSScriptRoot 'Supervisor.exe'))
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
# Task Scheduler starts this entry point directly. A console build opens Windows Terminal.
& $compiler /nologo /optimize+ /target:winexe "/out:$OutputPath" (Join-Path $PSScriptRoot 'Supervisor.cs')
if ($LASTEXITCODE -ne 0) { throw 'Supervisor build failed' }
