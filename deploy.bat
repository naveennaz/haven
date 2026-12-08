@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM =============================================================================
REM Haven — production deploy (Windows -> VPS via SSH)
REM
REM Usage:
REM   deploy.bat
REM   deploy.bat --yes          Skip "push to GitHub?" prompt (no local push)
REM   deploy.bat --push         Push current branch to origin, then deploy
REM   deploy.bat --upload-env   scp local .env to the server (optional / rare)
REM   deploy.bat --help
REM
REM Flow:
REM   1) Optional local git push
REM   2) scp deploy-remote.sh (avoids cmd.exe mangling bash !, &, ||, 2>&1)
REM   3) Auto-upload local .env when remote .env is missing (or with --upload-env)
REM   4) SSH: clone/pull main, docker compose up --build -d, health on :PUBLIC_PORT
REM
REM Logging:
REM   Each run writes logs\deploy-YYYYMMDD-HHMMSS.log and updates logs\deploy-latest.log
REM   stdout/stderr from git push, ssh, scp, and remote commands are captured there.
REM
REM First-time server setup (once):
REM   - Install Docker Engine + Compose v2 plugin, and git
REM   - Keep a filled local .env (gitignored); deploy auto-uploads if remote lacks one
REM   - Open firewall / reverse proxy for PUBLIC_PORT (or 80/443 via proxy)
REM
REM Do not put R2 or admin secrets in this file.
REM =============================================================================

REM --- editable defaults ---
set "SSH_KEY=C:\Users\navee\Documents\personal\kiwinnov\hostinger\id_ed25519"
set "SSH_HOST=187.126.118.157"
set "SSH_USER=root"
set "REMOTE_DIR=/root/haven"
set "REPO_URL=https://github.com/naveennaz/haven.git"
set "BRANCH=main"
set "HEALTH_URL=http://127.0.0.1:8084/api/health"
set "PUBLIC_PORT=8084"

set "DO_PUSH=ask"
set "UPLOAD_ENV=0"
set "FAIL_CODE=0"
set "FAIL_STEP="

:parse_args
if "%~1"=="" goto after_args
if /i "%~1"=="--yes" (
  set "DO_PUSH=no"
  shift
  goto parse_args
)
if /i "%~1"=="--push" (
  set "DO_PUSH=yes"
  shift
  goto parse_args
)
if /i "%~1"=="--upload-env" (
  set "UPLOAD_ENV=1"
  shift
  goto parse_args
)
if /i "%~1"=="--help" goto usage
if /i "%~1"=="-h" goto usage
echo Unknown argument: %~1
goto usage

:after_args

REM Always run from the directory containing this script (project root)
cd /d "%~dp0" || (
  echo ERROR: Could not cd to script directory.
  exit /b 1
)

REM --- logging setup ---
set "LOG_DIR=%CD%\logs"
if not exist "%LOG_DIR%" (
  mkdir "%LOG_DIR%" 2>nul
  if errorlevel 1 (
    echo ERROR: Could not create log directory: %LOG_DIR%
    exit /b 1
  )
)

set "TS="
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set "TS=%%i"
if not defined TS (
  REM Fallback if PowerShell is unavailable
  set "TS=%DATE:~-4%%DATE:~4,2%%DATE:~7,2%-%TIME:~0,2%%TIME:~3,2%%TIME:~6,2%"
  set "TS=!TS: =0!"
  set "TS=!TS:/=!"
  set "TS=!TS::=!"
)

set "LOG=%LOG_DIR%\deploy-%TS%.log"
set "LOG_LATEST=%LOG_DIR%\deploy-latest.log"

(
  echo === Haven deploy log ===
  echo Started: %DATE% %TIME%
  echo Local:   %CD%
  echo Remote:  %SSH_USER%@%SSH_HOST%:%REMOTE_DIR%
  echo Branch:  %BRANCH%
  echo Log:     %LOG%
  echo Latest:  %LOG_LATEST%
  echo Args:    DO_PUSH=%DO_PUSH% UPLOAD_ENV=%UPLOAD_ENV%
  echo.
) > "%LOG%"

echo.
echo === Haven deploy ===
echo Local:  %CD%
echo Remote: %SSH_USER%@%SSH_HOST%:%REMOTE_DIR%
echo Branch: %BRANCH%
echo Log:    %LOG%
echo         (also: %LOG_LATEST%)
echo.

if not exist "%SSH_KEY%" (
  set "FAIL_CODE=1"
  set "FAIL_STEP=SSH key missing (%SSH_KEY%)"
  goto fail
)

where ssh >nul 2>&1
if errorlevel 1 (
  set "FAIL_CODE=1"
  set "FAIL_STEP=OpenSSH ssh not found on PATH"
  goto fail
)

call :step "Local git status"
echo --- Local git status ---
git status -sb >> "%LOG%" 2>&1
if errorlevel 1 (
  set "FAIL_CODE=!ERRORLEVEL!"
  set "FAIL_STEP=git status"
  goto fail
)
git status -sb
echo. >> "%LOG%"
echo.

if /i "%DO_PUSH%"=="ask" (
  set /p "PUSH_ANSWER=Push current branch to origin before deploy? [y/N] "
  if /i "!PUSH_ANSWER!"=="y" set "DO_PUSH=yes"
  if /i "!PUSH_ANSWER!"=="yes" set "DO_PUSH=yes"
  >> "%LOG%" echo Push prompt answer: !PUSH_ANSWER!  ^(resolved DO_PUSH=!DO_PUSH!^)
)

if /i "%DO_PUSH%"=="yes" (
  echo.
  echo --- git push origin HEAD ---
  call :step "git push origin HEAD"
  >> "%LOG%" echo --- git push origin HEAD ---
  git push origin HEAD >> "%LOG%" 2>&1
  if errorlevel 1 (
    set "FAIL_CODE=!ERRORLEVEL!"
    set "FAIL_STEP=git push origin HEAD"
    goto fail
  )
  >> "%LOG%" echo git push OK.
  echo git push OK. ^(details in log^)
) else (
  echo.
  echo Skipping local git push. Ensure origin/%BRANCH% already has the commits you want.
  >> "%LOG%" echo Skipping local git push. Ensure origin/%BRANCH% already has the commits you want.
)

where scp >nul 2>&1
if errorlevel 1 (
  set "FAIL_CODE=1"
  set "FAIL_STEP=OpenSSH scp not found on PATH"
  goto fail
)

if not exist "deploy-remote.sh" (
  set "FAIL_CODE=1"
  set "FAIL_STEP=deploy-remote.sh missing next to deploy.bat"
  goto fail
)

echo.
echo --- Preparing remote directory ---
call :step "ssh mkdir remote dir"
>> "%LOG%" echo --- ssh mkdir -p REMOTE_DIR ---
ssh -i "%SSH_KEY%" -o StrictHostKeyChecking=accept-new "%SSH_USER%@%SSH_HOST%" "mkdir -p '%REMOTE_DIR%'" >> "%LOG%" 2>&1
if errorlevel 1 (
  set "FAIL_CODE=!ERRORLEVEL!"
  set "FAIL_STEP=ssh mkdir remote dir"
  goto fail
)

REM Stage helper under /tmp so /root/haven can stay empty for git clone
set "REMOTE_SCRIPT=/tmp/haven-deploy-remote.sh"
set "REMOTE_ENV_STAGING="
call :step "scp deploy-remote.sh"
>> "%LOG%" echo --- scp deploy-remote.sh to %REMOTE_SCRIPT% ---
scp -i "%SSH_KEY%" -o StrictHostKeyChecking=accept-new "deploy-remote.sh" "%SSH_USER%@%SSH_HOST%:%REMOTE_SCRIPT%" >> "%LOG%" 2>&1
if errorlevel 1 (
  set "FAIL_CODE=!ERRORLEVEL!"
  set "FAIL_STEP=scp deploy-remote.sh"
  goto fail
)
>> "%LOG%" echo deploy-remote.sh upload OK.
echo deploy-remote.sh upload OK.

REM Decide whether to upload .env: explicit flag, or auto when remote lacks it
set "NEED_ENV_UPLOAD=%UPLOAD_ENV%"
if "%NEED_ENV_UPLOAD%"=="0" (
  call :step "check remote .env"
  >> "%LOG%" echo --- check remote .env ---
  ssh -i "%SSH_KEY%" -o StrictHostKeyChecking=accept-new "%SSH_USER%@%SSH_HOST%" "test -f '%REMOTE_DIR%/.env'" >> "%LOG%" 2>&1
  if errorlevel 1 (
    set "NEED_ENV_UPLOAD=1"
    echo Remote .env missing; will upload local .env if present.
    >> "%LOG%" echo Remote .env missing; will auto-upload local .env if present.
  ) else (
    >> "%LOG%" echo Remote .env already present.
  )
)

if "%NEED_ENV_UPLOAD%"=="1" (
  if not exist ".env" (
    set "FAIL_CODE=1"
    set "FAIL_STEP=.env required on server but local .env is missing"
    goto fail
  )
  set "REMOTE_ENV_STAGING=/tmp/haven.env.staging"
  echo.
  echo --- Uploading local .env to server ---
  call :step "scp .env"
  >> "%LOG%" echo --- scp .env to staging ---
  scp -i "%SSH_KEY%" -o StrictHostKeyChecking=accept-new ".env" "%SSH_USER%@%SSH_HOST%:!REMOTE_ENV_STAGING!" >> "%LOG%" 2>&1
  if errorlevel 1 (
    set "FAIL_CODE=!ERRORLEVEL!"
    set "FAIL_STEP=scp .env"
    goto fail
  )
  >> "%LOG%" echo .env upload OK.
  echo .env upload OK. ^(details in log^)
)

echo.
echo --- SSH: pull + docker compose ---
echo     (remote stdout/stderr -^> log; see %LOG%)
call :step "SSH remote deploy"
>> "%LOG%" echo --- SSH: pull + docker compose ---

REM Run staged script with env vars. No bash metacharacters for cmd to mangle.
if defined REMOTE_ENV_STAGING if not "!REMOTE_ENV_STAGING!"=="" (
  ssh -i "%SSH_KEY%" -o StrictHostKeyChecking=accept-new "%SSH_USER%@%SSH_HOST%" "REMOTE_DIR='%REMOTE_DIR%' REPO_URL='%REPO_URL%' BRANCH='%BRANCH%' HEALTH_URL='%HEALTH_URL%' ENV_STAGING='!REMOTE_ENV_STAGING!' bash '%REMOTE_SCRIPT%'" >> "%LOG%" 2>&1
) else (
  ssh -i "%SSH_KEY%" -o StrictHostKeyChecking=accept-new "%SSH_USER%@%SSH_HOST%" "REMOTE_DIR='%REMOTE_DIR%' REPO_URL='%REPO_URL%' BRANCH='%BRANCH%' HEALTH_URL='%HEALTH_URL%' bash '%REMOTE_SCRIPT%'" >> "%LOG%" 2>&1
)

if errorlevel 1 (
  set "FAIL_CODE=!ERRORLEVEL!"
  set "FAIL_STEP=SSH remote deploy"
  goto fail
)

>> "%LOG%" echo.
>> "%LOG%" echo === Deploy complete ===
>> "%LOG%" echo Finished: %DATE% %TIME%
call :copy_latest

echo.
echo === Deploy complete ===
echo App (if port %PUBLIC_PORT% is open): http://%SSH_HOST%:%PUBLIC_PORT%/
echo Admin:                     http://%SSH_HOST%:%PUBLIC_PORT%/admin
echo Health:                    http://%SSH_HOST%:%PUBLIC_PORT%/api/health
echo Log:                       %LOG%
echo.
exit /b 0

REM ---------------------------------------------------------------------------
REM Helpers
REM ---------------------------------------------------------------------------

:step
>> "%LOG%" echo.
>> "%LOG%" echo [step] %~1
goto :eof

:copy_latest
copy /y "%LOG%" "%LOG_LATEST%" >nul 2>&1
goto :eof

:fail
if "%FAIL_CODE%"=="" set "FAIL_CODE=1"
if "%FAIL_CODE%"=="0" set "FAIL_CODE=1"
if not defined FAIL_STEP set "FAIL_STEP=unknown step"
echo.
echo ERROR: !FAIL_STEP! failed. ERRORLEVEL=!FAIL_CODE!
echo See log: %LOG%
if defined LOG (
  >> "%LOG%" echo.
  >> "%LOG%" echo ERROR: !FAIL_STEP! failed. ERRORLEVEL=!FAIL_CODE!
  >> "%LOG%" echo See log: %LOG%
  >> "%LOG%" echo Finished with failure: %DATE% %TIME%
  call :copy_latest
)
exit /b !FAIL_CODE!

:usage
echo.
echo Usage: deploy.bat [--yes] [--push] [--upload-env]
echo.
echo   --yes         Do not prompt; skip local git push
echo   --push        git push origin HEAD, then deploy
echo   --upload-env  force scp local .env ^(also auto-uploads if remote .env missing^)
echo.
echo Logs are written under logs\deploy-YYYYMMDD-HHMMSS.log
echo and copied to logs\deploy-latest.log
echo.
echo Edit SSH_KEY / SSH_HOST / SSH_USER / REMOTE_DIR at the top of this file.
exit /b 1
