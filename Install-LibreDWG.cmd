@echo off
setlocal
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (
 ".venv\Scripts\python.exe" -B install_dwg.py %*
) else (
 uv run --no-project --python 3.12 python -B install_dwg.py %*
)
if errorlevel 1 (
 echo Install failed. DXF is still available.
 pause
 exit /b 1
)
echo Done. Reload your PDF or JSON to enable DWG.
pause
