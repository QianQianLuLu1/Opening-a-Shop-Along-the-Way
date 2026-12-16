@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
if exist "PORTABLE.txt" goto embedded
if exist "runtime\" goto embedded
py -3.12 -V >nul 2>&1
if errorlevel 1 goto system
py -3.12 -X utf8 scripts\launch.py %*
goto done
:system
python -X utf8 scripts\launch.py %*
goto done
:embedded
if not exist "scripts\launch.py" goto incomplete
if not exist "runtime\python.exe" goto incomplete
if not exist "runtime\python312.dll" goto incomplete
if not exist "runtime\python312._pth" goto incomplete
if not exist "runtime\python312.zip" goto incomplete
".\runtime\python.exe" -I -B -X utf8 "scripts\launch.py" %*
goto done
:incomplete
echo The portable package is incomplete. Extract the entire ZIP into a new folder.
set "result=1"
goto failure
:done
set "result=%errorlevel%"
if "%result%"=="0" goto finish
:failure
echo Shunlu could not start. See PORTABLE.txt or README.md.
if "%~1"=="" pause
:finish
popd
exit /b %result%
