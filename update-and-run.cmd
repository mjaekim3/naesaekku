@echo off
setlocal DisableDelayedExpansion
title Naesaekku - local development update
rem Run from the downloaded file (e.g. Desktop) or from the repository root.
set "PROJECT=C:\MJ_Coding_Lab_Mobile\naesaekku"
if exist "%~dp0.git" set "PROJECT=%~dp0"
cd /d "%PROJECT%" 2>nul || goto missing

where git >nul 2>&1 || goto missingtools
where node >nul 2>&1 || goto missingtools
where npm.cmd >nul 2>&1 || goto missingtools
rem Preserve the profile used by test-local.cmd. Never touch the installed app's profile.
set "ONGI_DATA_DIR=%LOCALAPPDATA%\Naesaekku-Cloudflare-Test"
set "OPENAI_API_KEY="
set "ELECTRON_RUN_AS_NODE="
if not exist "%ONGI_DATA_DIR%\" mkdir "%ONGI_DATA_DIR%"
if not exist "%ONGI_DATA_DIR%\" goto fail

echo Naesaekku - update and run
echo Close the previous development app from its tray menu before continuing.
echo Your existing test pets and settings will be preserved.
echo.
choice /C YN /N /M "Continue? [Y/N] "
if errorlevel 2 exit /b 0
if errorlevel 1 goto check
goto fail

:check
echo [1/4] Checking branch and local edits...
node -e "const cp=require('node:child_process'),p=require('node:path');const git=(...a)=>cp.execFileSync('git',a,{encoding:'utf8'}).trim();const url=git('remote','get-url','origin');if(p.resolve(git('rev-parse','--show-toplevel')).toLowerCase()!==p.resolve(process.cwd()).toLowerCase()||git('branch','--show-current')!=='work/cloudflare-free'||!['https://github.com/mjaekim3/naesaekku.git','https://github.com/mjaekim3/naesaekku','git@github.com:mjaekim3/naesaekku.git'].includes(url)||git('status','--porcelain','--untracked-files=all')){console.error('Update stopped: unexpected repository, branch, or local edits. Nothing overwritten.');process.exit(1)}" || goto fail
echo [2/4] Fetching the development branch...
git fetch --no-tags origin refs/heads/work/cloudflare-free || goto fail
git merge-base --is-ancestor HEAD FETCH_HEAD || goto diverged
rem Recheck the worktree after fetching, before the fast-forward.
node -e "const cp=require('node:child_process');if(cp.execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim()!=='work/cloudflare-free'||cp.execFileSync('git',['status','--porcelain','--untracked-files=all'],{encoding:'utf8'}).trim())process.exit(1)" || goto fail
git merge --ff-only FETCH_HEAD || goto fail
echo [3/4] Checking dependencies...
node -e "const fs=require('node:fs'),c=require('node:crypto');const flag='node_modules/.naesaekku-deps.sha256';const hash=c.createHash('sha256').update(fs.readFileSync('package-lock.json')).update(fs.readFileSync('package.json')).update(process.version+process.platform+process.arch).digest('hex');if(!fs.existsSync(flag)||fs.readFileSync(flag,'utf8')!==hash||!['node_modules/.bin/vite.cmd','node_modules/.bin/vitest.cmd','node_modules/.bin/electron.cmd'].every(p=>fs.existsSync(p)))process.exit(1)"
if errorlevel 1 goto install
goto runtime

:install
echo Dependency versions changed or are not installed.
call npm.cmd ci --no-audit --no-fund || goto fail
node -e "const fs=require('node:fs'),c=require('node:crypto');if(!['node_modules/.bin/vite.cmd','node_modules/.bin/vitest.cmd','node_modules/.bin/electron.cmd'].every(p=>fs.existsSync(p)))process.exit(1);fs.writeFileSync('node_modules/.naesaekku-deps.sha256',c.createHash('sha256').update(fs.readFileSync('package-lock.json')).update(fs.readFileSync('package.json')).update(process.version+process.platform+process.arch).digest('hex'))" || goto fail

:runtime
rem Electron 44 installs its binary lazily on the first CLI invocation.
echo Preparing Electron runtime (first launch may download it)...
call node_modules\.bin\electron.cmd --version || goto fail

:build
echo [4/4] Building the local app...
call npm.cmd run build || goto fail
node -p "'Launching v'+require('./package.json').version"
call npm.cmd start || goto fail
exit /b 0

:missing
echo Project not found: "%PROJECT%"
goto fail
:missingtools
echo Git, Node.js and npm must be installed and on PATH.
goto fail
:diverged
echo Update stopped: local commits are not in the remote development branch.
goto fail
:fail
echo.
echo Stopped. Check the message above. No reset, stash, push or forced merge was performed.
pause
exit /b 1
