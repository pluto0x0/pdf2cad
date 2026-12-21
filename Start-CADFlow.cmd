@echo off
setlocal
title CADFlow - Local PDF workspace
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "PYTHONDONTWRITEBYTECODE=1"
set "PY=.venv\Scripts\python.exe"
if exist ".venv\cadflow-slvs-33-siwc-ready" if exist "%PY%" goto run
where uv >nul 2>nul
if errorlevel 1 (
 echo Install uv for Windows, then run this file again.
 echo https://docs.astral.sh/uv/getting-started/installation/
 goto fail
)
if not exist "%PY%" uv venv .venv --python 3.12
if not exist "%PY%" goto fail
uv pip install --python "%PY%" -r requirements.txt --link-mode copy
if errorlevel 1 goto fail
echo ok > ".venv\cadflow-slvs-33-siwc-ready"
:run
set "OPT=--open"
if /i "%~1"=="--no-open" set "OPT="
"%PY%" -B server.py %OPT%
if errorlevel 1 goto fail
exit /b 0
:fail
echo Could not start CADFlow. Check the message above.
pause
exit /b 1
