@echo off
setlocal
cd /d "%~dp0"
set "PYTHONUTF8=1"
if not exist build\venv\Scripts\python.exe uv venv build\venv --managed-python --python 3.12.13
if errorlevel 1 exit /b 1
uv pip install --python build\venv\Scripts\python.exe --only-binary :all: --link-mode copy -r requirements.txt pillow==13.0.0
if errorlevel 1 exit /b 1
build\venv\Scripts\python.exe -B -X utf8 desktop\build.py
exit /b %errorlevel%
