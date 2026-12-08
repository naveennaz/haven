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
REM   1) Reminder: push local commits to GitHub first (git push), then server git pull
REM   2) SSH with the key below (StrictHostKeyChecking=accept-new)
REM   3) On server: clone if needed, git pull origin main, require .env,
REM      docker compose up --build -d, show ps + curl health on :8080
REM
REM First-time server setup (once):
REM   - Install Docker Engine + Compose v2 plugin, and git
REM   - Create %REMOTE_DIR%/.env from .env.example (R2_* + ADMIN_*)
REM     Or run: deploy.bat --upload-env  (after filling local .env)
REM   - Open firewall / reverse proxy for port 8080 (or 80/443 via proxy)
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
set "HEALTH_URL=http://127.0.0.1:8080/api/health"

set "DO_PUSH=ask"
set "UPLOAD_ENV=0"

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

echo.
echo === Haven deploy ===
echo Local:  %CD%
echo Remote: %SSH_USER%@%SSH_HOST%:%REMOTE_DIR%
echo Branch: %BRANCH%
echo.

if not exist "%SSH_KEY%" (
  echo ERROR: SSH key not found: %SSH_KEY%
  exit /b 1
)

where ssh >nul 2>&1
if errorlevel 1 (
  echo ERROR: OpenSSH "ssh" not found on PATH. Install OpenSSH Client.
  exit /b 1
)

echo --- Local git status ---
git status -sb
if errorlevel 1 (
  echo ERROR: git status failed. Is this a git repo?
  exit /b 1
)
echo.

if /i "%DO_PUSH%"=="ask" (
  set /p "PUSH_ANSWER=Push current branch to origin before deploy? [y/N] "
  if /i "!PUSH_ANSWER!"=="y" set "DO_PUSH=yes"
  if /i "!PUSH_ANSWER!"=="yes" set "DO_PUSH=yes"
)

if /i "%DO_PUSH%"=="yes" (
  echo.
  echo --- git push origin HEAD ---
  git push origin HEAD
  if errorlevel 1 (
    echo ERROR: git push failed. Fix remotes/auth, then re-run deploy.bat
    exit /b 1
  )
) else (
  echo.
  echo Skipping local git push. Ensure origin/%BRANCH% already has the commits you want.
)

if "%UPLOAD_ENV%"=="1" (
  if not exist ".env" (
    echo ERROR: --upload-env set but local .env is missing.
    exit /b 1
  )
  where scp >nul 2>&1
  if errorlevel 1 (
    echo ERROR: OpenSSH "scp" not found on PATH.
    exit /b 1
  )
  echo.
  echo --- Uploading local .env to server ---
  ssh -i "%SSH_KEY%" -o StrictHostKeyChecking=accept-new "%SSH_USER%@%SSH_HOST%" "mkdir -p '%REMOTE_DIR%'"
  if errorlevel 1 (
    echo ERROR: Could not ensure remote directory exists.
    exit /b 1
  )
  scp -i "%SSH_KEY%" -o StrictHostKeyChecking=accept-new ".env" "%SSH_USER%@%SSH_HOST%:%REMOTE_DIR%/.env"
  if errorlevel 1 (
    echo ERROR: scp of .env failed.
    exit /b 1
  )
)

echo.
echo --- SSH: pull + docker compose ---

REM One remote bash -lc script. CMD expands %VAR%; remote bash gets literal paths.
REM Avoid ! inside this string (delayed expansion is on).
ssh -i "%SSH_KEY%" -o StrictHostKeyChecking=accept-new "%SSH_USER%@%SSH_HOST%" "bash -lc \"set -euo pipefail; echo '[remote] starting deploy'; if [ ! -d '%REMOTE_DIR%/.git' ]; then echo '[remote] cloning %REPO_URL% into %REMOTE_DIR%'; git clone '%REPO_URL%' '%REMOTE_DIR%'; fi; cd '%REMOTE_DIR%'; echo '[remote] git pull origin %BRANCH%'; git fetch origin '%BRANCH%'; git checkout '%BRANCH%'; git pull --ff-only origin '%BRANCH%'; if [ ! -f .env ]; then echo 'ERROR: .env missing at %REMOTE_DIR%/.env'; echo 'Create it once on the server from .env.example (R2_* and ADMIN_*). Or re-run: deploy.bat --upload-env'; exit 1; fi; echo '[remote] docker compose up --build -d'; docker compose up --build -d; echo; echo '[remote] docker compose ps'; docker compose ps; echo; echo '[remote] health check %HEALTH_URL%'; if command -v curl >/dev/null 2>&1; then curl -fsS '%HEALTH_URL%' || true; elif command -v wget >/dev/null 2>&1; then wget -qO- '%HEALTH_URL%' || true; else echo '(curl/wget not installed; skip health)'; fi; echo; echo '[remote] deploy finished.'\""

if errorlevel 1 (
  echo.
  echo ERROR: Remote deploy failed. See SSH output above.
  exit /b 1
)

echo.
echo === Deploy complete ===
echo App (if port 8080 is open): http://%SSH_HOST%:8080/
echo Admin:                     http://%SSH_HOST%:8080/admin
echo Health:                    http://%SSH_HOST%:8080/api/health
echo.
exit /b 0

:usage
echo.
echo Usage: deploy.bat [--yes] [--push] [--upload-env]
echo.
echo   --yes         Do not prompt; skip local git push
echo   --push        git push origin HEAD, then deploy
echo   --upload-env  scp local .env to remote before deploy
echo.
echo Edit SSH_KEY / SSH_HOST / SSH_USER / REMOTE_DIR at the top of this file.
exit /b 1
