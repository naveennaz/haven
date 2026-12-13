#!/usr/bin/env bash
# =============================================================================
# Haven — production deploy (macOS/Linux -> VPS via SSH)
#
# Usage:
#   ./deploy.sh
#   ./deploy.sh --yes          Skip "push to GitHub?" prompt (no local push)
#   ./deploy.sh --push         Push current branch to origin, then deploy
#   ./deploy.sh --upload-env   scp local .env to the server (optional / rare)
#   ./deploy.sh --help
#
# Flow:
#   1) Optional local git push
#   2) scp deploy-remote.sh (avoids shell mangling)
#   3) Auto-upload local .env when remote .env is missing (or with --upload-env)
#   4) SSH: clone/pull main, docker compose up --build -d, health on :PUBLIC_PORT
#
# Logging:
#   Each run writes logs/deploy-YYYYMMDD-HHMMSS.log and updates logs/deploy-latest.log
#   stdout/stderr from git push, ssh, scp, and remote commands are captured there.
#
# First-time server setup (once):
#   - Install Docker Engine + Compose v2 plugin, and git
#   - Keep a filled local .env (gitignored); deploy auto-uploads if remote lacks one
#   - Open firewall / reverse proxy for PUBLIC_PORT (or 80/443 via proxy)
#
# Do not put R2 or admin secrets in this file.
# =============================================================================

set -euo pipefail

# --- editable defaults ---
SSH_KEY="${SSH_KEY:-/Users/naveennazemutheen/Documents/hostinger/ssh/id_ed25519}"
SSH_HOST="${SSH_HOST:-187.126.118.157}"
SSH_USER="${SSH_USER:-root}"
REMOTE_DIR="${REMOTE_DIR:-/root/haven}"
REPO_URL="${REPO_URL:-https://github.com/naveennaz/haven.git}"
BRANCH="${BRANCH:-main}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8084/api/health}"
PUBLIC_PORT="${PUBLIC_PORT:-8084}"

DO_PUSH="ask"
UPLOAD_ENV=0
FAIL_CODE=0
FAIL_STEP=""
LOG=""
LOG_LATEST=""

usage() {
  cat <<'EOF'

Usage: ./deploy.sh [--yes] [--push] [--upload-env]

  --yes         Do not prompt; skip local git push
  --push        git push origin HEAD, then deploy
  --upload-env  force scp local .env (also auto-uploads if remote .env missing)

Logs are written under logs/deploy-YYYYMMDD-HHMMSS.log
and copied to logs/deploy-latest.log

Edit SSH_KEY / SSH_HOST / SSH_USER / REMOTE_DIR at the top of this file.
EOF
  exit 1
}

step() {
  {
    echo
    echo "[step] $1"
  } >>"$LOG"
}

copy_latest() {
  cp -f "$LOG" "$LOG_LATEST" 2>/dev/null || true
}

fail() {
  FAIL_CODE="${FAIL_CODE:-1}"
  if [[ "$FAIL_CODE" == "0" ]]; then
    FAIL_CODE=1
  fi
  FAIL_STEP="${FAIL_STEP:-unknown step}"
  echo
  echo "ERROR: ${FAIL_STEP} failed. exit=${FAIL_CODE}"
  if [[ -n "${LOG:-}" ]]; then
    echo "See log: ${LOG}"
    {
      echo
      echo "ERROR: ${FAIL_STEP} failed. exit=${FAIL_CODE}"
      echo "See log: ${LOG}"
      echo "Finished with failure: $(date)"
    } >>"$LOG"
    copy_latest
  fi
  exit "$FAIL_CODE"
}

# --- parse args ---
while [[ $# -gt 0 ]]; do
  case "$1" in
    --yes)
      DO_PUSH="no"
      shift
      ;;
    --push)
      DO_PUSH="yes"
      shift
      ;;
    --upload-env)
      UPLOAD_ENV=1
      shift
      ;;
    --help|-h)
      usage
      ;;
    *)
      echo "Unknown argument: $1"
      usage
      ;;
  esac
done

# Always run from the directory containing this script (project root)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR" || {
  echo "ERROR: Could not cd to script directory."
  exit 1
}

# --- logging setup ---
LOG_DIR="${SCRIPT_DIR}/logs"
mkdir -p "$LOG_DIR" || {
  echo "ERROR: Could not create log directory: ${LOG_DIR}"
  exit 1
}

TS="$(date +%Y%m%d-%H%M%S)"
LOG="${LOG_DIR}/deploy-${TS}.log"
LOG_LATEST="${LOG_DIR}/deploy-latest.log"

{
  echo "=== Haven deploy log ==="
  echo "Started: $(date)"
  echo "Local:   ${SCRIPT_DIR}"
  echo "Remote:  ${SSH_USER}@${SSH_HOST}:${REMOTE_DIR}"
  echo "Branch:  ${BRANCH}"
  echo "Log:     ${LOG}"
  echo "Latest:  ${LOG_LATEST}"
  echo "Args:    DO_PUSH=${DO_PUSH} UPLOAD_ENV=${UPLOAD_ENV}"
  echo
} >"$LOG"

echo
echo "=== Haven deploy ==="
echo "Local:  ${SCRIPT_DIR}"
echo "Remote: ${SSH_USER}@${SSH_HOST}:${REMOTE_DIR}"
echo "Branch: ${BRANCH}"
echo "Log:    ${LOG}"
echo "        (also: ${LOG_LATEST})"
echo

if [[ ! -f "$SSH_KEY" ]]; then
  FAIL_CODE=1
  FAIL_STEP="SSH key missing (${SSH_KEY})"
  fail
fi

if ! command -v ssh >/dev/null 2>&1; then
  FAIL_CODE=1
  FAIL_STEP="ssh not found on PATH"
  fail
fi

step "Local git status"
echo "--- Local git status ---"
if ! git status -sb >>"$LOG" 2>&1; then
  FAIL_CODE=$?
  FAIL_STEP="git status"
  fail
fi
git status -sb
echo >>"$LOG"
echo

if [[ "$DO_PUSH" == "ask" ]]; then
  read -r -p "Push current branch to origin before deploy? [y/N] " PUSH_ANSWER || PUSH_ANSWER=""
  case "${PUSH_ANSWER}" in
    y|Y|yes|YES)
      DO_PUSH="yes"
      ;;
  esac
  echo "Push prompt answer: ${PUSH_ANSWER} (resolved DO_PUSH=${DO_PUSH})" >>"$LOG"
fi

if [[ "$DO_PUSH" == "yes" ]]; then
  echo
  echo "--- git push origin HEAD ---"
  step "git push origin HEAD"
  echo "--- git push origin HEAD ---" >>"$LOG"
  if ! git push origin HEAD >>"$LOG" 2>&1; then
    FAIL_CODE=$?
    FAIL_STEP="git push origin HEAD"
    fail
  fi
  echo "git push OK." >>"$LOG"
  echo "git push OK. (details in log)"
else
  echo
  echo "Skipping local git push. Ensure origin/${BRANCH} already has the commits you want."
  echo "Skipping local git push. Ensure origin/${BRANCH} already has the commits you want." >>"$LOG"
fi

if ! command -v scp >/dev/null 2>&1; then
  FAIL_CODE=1
  FAIL_STEP="scp not found on PATH"
  fail
fi

if [[ ! -f "deploy-remote.sh" ]]; then
  FAIL_CODE=1
  FAIL_STEP="deploy-remote.sh missing next to deploy.sh"
  fail
fi

echo
echo "--- Preparing remote directory ---"
step "ssh mkdir remote dir"
echo "--- ssh mkdir -p REMOTE_DIR ---" >>"$LOG"
if ! ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new \
  "${SSH_USER}@${SSH_HOST}" "mkdir -p '${REMOTE_DIR}'" >>"$LOG" 2>&1; then
  FAIL_CODE=$?
  FAIL_STEP="ssh mkdir remote dir"
  fail
fi

# Stage helper under /tmp so /root/haven can stay empty for git clone
REMOTE_SCRIPT="/tmp/haven-deploy-remote.sh"
REMOTE_ENV_STAGING=""
step "scp deploy-remote.sh"
echo "--- scp deploy-remote.sh to ${REMOTE_SCRIPT} ---" >>"$LOG"
if ! scp -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new \
  "deploy-remote.sh" "${SSH_USER}@${SSH_HOST}:${REMOTE_SCRIPT}" >>"$LOG" 2>&1; then
  FAIL_CODE=$?
  FAIL_STEP="scp deploy-remote.sh"
  fail
fi
echo "deploy-remote.sh upload OK." >>"$LOG"
echo "deploy-remote.sh upload OK."

# Decide whether to upload .env: explicit flag, or auto when remote lacks it
NEED_ENV_UPLOAD="$UPLOAD_ENV"
if [[ "$NEED_ENV_UPLOAD" == "0" ]]; then
  step "check remote .env"
  echo "--- check remote .env ---" >>"$LOG"
  if ! ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new \
    "${SSH_USER}@${SSH_HOST}" "test -f '${REMOTE_DIR}/.env'" >>"$LOG" 2>&1; then
    NEED_ENV_UPLOAD=1
    echo "Remote .env missing; will upload local .env if present."
    echo "Remote .env missing; will auto-upload local .env if present." >>"$LOG"
  else
    echo "Remote .env already present." >>"$LOG"
  fi
fi

if [[ "$NEED_ENV_UPLOAD" == "1" ]]; then
  if [[ ! -f ".env" ]]; then
    FAIL_CODE=1
    FAIL_STEP=".env required on server but local .env is missing"
    fail
  fi
  REMOTE_ENV_STAGING="/tmp/haven.env.staging"
  echo
  echo "--- Uploading local .env to server ---"
  step "scp .env"
  echo "--- scp .env to staging ---" >>"$LOG"
  if ! scp -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new \
    ".env" "${SSH_USER}@${SSH_HOST}:${REMOTE_ENV_STAGING}" >>"$LOG" 2>&1; then
    FAIL_CODE=$?
    FAIL_STEP="scp .env"
    fail
  fi
  echo ".env upload OK." >>"$LOG"
  echo ".env upload OK. (details in log)"
fi

echo
echo "--- SSH: pull + docker compose ---"
echo "    (remote stdout/stderr -> log; see ${LOG})"
step "SSH remote deploy"
echo "--- SSH: pull + docker compose ---" >>"$LOG"

if ! ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new \
  "${SSH_USER}@${SSH_HOST}" \
  "REMOTE_DIR='${REMOTE_DIR}' REPO_URL='${REPO_URL}' BRANCH='${BRANCH}' HEALTH_URL='${HEALTH_URL}' ENV_STAGING='${REMOTE_ENV_STAGING}' bash '${REMOTE_SCRIPT}'" \
  >>"$LOG" 2>&1; then
  FAIL_CODE=$?
  FAIL_STEP="SSH remote deploy"
  fail
fi

{
  echo
  echo "=== Deploy complete ==="
  echo "Finished: $(date)"
} >>"$LOG"
copy_latest

echo
echo "=== Deploy complete ==="
echo "App (if port ${PUBLIC_PORT} is open): http://${SSH_HOST}:${PUBLIC_PORT}/"
echo "Admin:                     http://${SSH_HOST}:${PUBLIC_PORT}/admin"
echo "Health:                    http://${SSH_HOST}:${PUBLIC_PORT}/api/health"
echo "Log:                       ${LOG}"
echo
exit 0
