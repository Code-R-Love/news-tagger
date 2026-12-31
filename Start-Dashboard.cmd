@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Setting up Newsroom for the first time...
  py -3 -m venv .venv
  if errorlevel 1 goto setup_error
)
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto setup_error
echo.
echo Open http://127.0.0.1:5050 in your browser.
echo Keep this window open. Press Ctrl+C to stop the dashboard.
echo.
".venv\Scripts\python.exe" dashboard.py
pause
exit /b
:setup_error
echo Setup failed. Check that Python 3.10 or newer and internet access are available.
pause
exit /b 1
