@echo off
setlocal
pushd "%~dp0" || exit /b 1
py -3.12 -V >nul 2>&1
if not errorlevel 1 (
  py -3.12 -X utf8 scripts\launch.py %*
) else (
  python -X utf8 scripts\launch.py %*
)
set "result=%errorlevel%"
if not "%result%"=="0" (
  echo Shunlu could not start. Check Python 3.12 x64 and README.md.
  if "%~1"=="" pause
)
popd
exit /b %result%
