#!/usr/bin/env bash
# Haven — remote deploy steps (run on the VPS via deploy.bat)
set -euo pipefail

REMOTE_DIR="${REMOTE_DIR:-/root/haven}"
REPO_URL="${REPO_URL:-https://github.com/naveennaz/haven.git}"
BRANCH="${BRANCH:-main}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8084/api/health}"
ENV_STAGING="${ENV_STAGING:-}"

echo "[remote] starting deploy"
echo "[remote] dir=${REMOTE_DIR} branch=${BRANCH}"

mkdir -p "${REMOTE_DIR}"

if [ ! -d "${REMOTE_DIR}/.git" ]; then
  echo "[remote] cloning ${REPO_URL} into ${REMOTE_DIR}"
  if [ -z "$(ls -A "${REMOTE_DIR}" 2>/dev/null || true)" ]; then
    git clone "${REPO_URL}" "${REMOTE_DIR}"
  else
    echo "[remote] ${REMOTE_DIR} is non-empty without .git; cloning via temp dir"
    TMP="$(mktemp -d)"
    git clone "${REPO_URL}" "${TMP}/repo"
    cp -a "${TMP}/repo/." "${REMOTE_DIR}/"
    rm -rf "${TMP}"
  fi
fi

cd "${REMOTE_DIR}"
echo "[remote] git pull origin ${BRANCH}"
git fetch origin "${BRANCH}"
git checkout "${BRANCH}"
git pull --ff-only origin "${BRANCH}"

if [ -n "${ENV_STAGING}" ] && [ -f "${ENV_STAGING}" ]; then
  echo "[remote] installing staged .env"
  cp -f "${ENV_STAGING}" "${REMOTE_DIR}/.env"
  rm -f "${ENV_STAGING}"
fi

if [ ! -f .env ]; then
  echo "ERROR: .env missing at ${REMOTE_DIR}/.env"
  echo "Create it on the server from .env.example, or re-run: deploy.bat --upload-env"
  exit 1
fi

echo "[remote] docker compose up --build -d"
docker compose up --build -d

echo
echo "[remote] docker compose ps"
docker compose ps

echo
echo "[remote] health check ${HEALTH_URL}"
set +e
if command -v curl >/dev/null 2>&1; then
  curl -fsS "${HEALTH_URL}"
  HEALTH_RC=$?
elif command -v wget >/dev/null 2>&1; then
  wget -qO- "${HEALTH_URL}"
  HEALTH_RC=$?
else
  echo "(curl/wget not installed; skip health)"
  HEALTH_RC=0
fi
set -e
echo
if [ "${HEALTH_RC}" -ne 0 ]; then
  echo "WARNING: health check failed (exit ${HEALTH_RC}); containers may still be starting"
fi
echo "[remote] deploy finished."
