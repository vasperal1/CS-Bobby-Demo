@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"
if errorlevel 1 goto failed
if not exist ".bobby-venv\Scripts\python.exe" (
  where py >nul 2>nul
  if errorlevel 1 (
    echo Install Python 3.12 ^(64-bit^) with the Windows launcher, then try again.
    goto failed
  )
  py -3.12 -m venv ".bobby-venv"
  if errorlevel 1 goto failed
)
if not exist ".bobby-venv\beta-dependencies-v1" (
  echo Installing Bobby's parser dependencies. This requires internet on the first run.
  ".bobby-venv\Scripts\python.exe" -m pip install --only-binary=:all: -r "requirements-beta.txt"
  if errorlevel 1 goto failed
  type nul > ".bobby-venv\beta-dependencies-v1"
  if errorlevel 1 goto failed
)
set "PYTHONPATH=%CD%\src"
echo Open http://127.0.0.1:8765 in Chrome or Edge. Keep this window open while using Bobby.
".bobby-venv\Scripts\python.exe" -m bobby.scout_server --port 8765
if errorlevel 1 goto failed
exit /b 0
:failed
echo Bobby did not start. See the error above.
pause
exit /b 1
