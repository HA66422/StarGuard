@echo off
rem ============================================================
rem  APEX CIRCUIT launcher (fallback if the .exe is blocked)
rem  Opens the game in a Chrome/Edge app window.
rem ============================================================
setlocal
set "DIR=%~dp0"
set "URL=file:///%DIR:\=/%index.html"
set "PROFILE=%LOCALAPPDATA%\ApexCircuit\browser"
set "BROWSER="

if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BROWSER=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"

if defined BROWSER (
  start "" "%BROWSER%" --app="%URL%" --window-size=1320,812 --user-data-dir="%PROFILE%" --allow-file-access-from-files --autoplay-policy=no-user-gesture-required --no-first-run --no-default-browser-check
) else (
  echo Chrome / Edge not found, opening in the default browser...
  start "" "%URL%"
)
