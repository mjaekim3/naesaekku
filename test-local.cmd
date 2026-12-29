@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0" || exit /b 1
rem Keep the existing isolated profile so its saved pets are not lost.
set "ONGI_DATA_DIR=%LOCALAPPDATA%\Naesaekku-Cloudflare-Test"
set "OPENAI_API_KEY="
set "ELECTRON_RUN_AS_NODE="
if not exist "%ONGI_DATA_DIR%\" mkdir "%ONGI_DATA_DIR%"
if not exist "%ONGI_DATA_DIR%\" goto fail
echo Naesaekku - isolated test profile
echo [1] Build and open registration (default, no Git update)
echo [2] Update work/cloudflare-free and launch
echo [3] Run automated tests and build only
choice /C 123 /T 8 /D 1 /M "Select"
if errorlevel 4 goto fail
if errorlevel 3 goto tests
if errorlevel 2 goto update
goto launch

:update
node -e "const git=(...args)=>require('node:child_process').execFileSync('git',args,{encoding:'utf8'}).trim();const branch='work/cloudflare-free';if(git('branch','--show-current')!==branch||git('status','--porcelain')||!['https://github.com/mjaekim3/naesaekku.git','https://github.com/mjaekim3/naesaekku','git@github.com:mjaekim3/naesaekku.git'].includes(git('remote','get-url','origin')))throw Error('Update stopped. Check branch, remote and local edits.')" || goto fail
git fetch --no-tags origin work/cloudflare-free || goto fail
git merge --ff-only FETCH_HEAD || goto fail
goto launch

:deps
if exist "node_modules\.bin\vite.cmd" if exist "node_modules\electron\dist\electron.exe" if exist "node_modules\.bin\vitest.cmd" exit /b 0
call npm.cmd install --no-audit --no-fund --no-save
exit /b %errorlevel%

:tests
call :deps || goto fail
call npm.cmd test -- --maxWorkers=2 || goto fail
call npm.cmd run build || goto fail
echo Tests and build passed.
pause
exit /b 0

:launch
call :deps || goto fail
call npm.cmd run build || goto fail
call npm.cmd run studio || goto fail
exit /b 0

:fail
echo Stopped. Check the error above. No reset or automatic retry.
pause
exit /b 1
