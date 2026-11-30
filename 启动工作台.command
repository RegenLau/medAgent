#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"

SHORTAGE_PORT="${SHORTAGE_PORT:-8916}"
AGENT_PORT="${AGENT_PORT:-8917}"
SHORTAGE_URL="http://127.0.0.1:${SHORTAGE_PORT}/hospital"
AGENT_URL="http://127.0.0.1:${AGENT_PORT}/commission"

if [ ! -x ".venv/bin/python" ]; then
  echo "未找到 .venv，请先按 README.md 安装依赖。"
  read -r
  exit 1
fi

PIDS=()
cleanup() {
  for pid in "${PIDS[@]}"; do
    kill "$pid" >/dev/null 2>&1 || true
  done
}
trap cleanup INT TERM EXIT

if ! curl -fsS "http://127.0.0.1:${SHORTAGE_PORT}/api/health" >/dev/null 2>&1; then
  echo "启动缺药登记与医院药学服务（http://127.0.0.1:${SHORTAGE_PORT}）..."
  .venv/bin/python -m uvicorn backend.shortage_app:app --host 127.0.0.1 --port "$SHORTAGE_PORT" --no-access-log &
  PIDS+=($!)
fi

if ! curl -fsS "http://127.0.0.1:${AGENT_PORT}/api/health" >/dev/null 2>&1; then
  echo "启动卫健委数字药政智能体服务（http://127.0.0.1:${AGENT_PORT}）..."
  .venv/bin/python -m uvicorn backend.agent_app:app --host 127.0.0.1 --port "$AGENT_PORT" --no-access-log &
  PIDS+=($!)
fi

for _ in {1..40}; do
  if curl -fsS "http://127.0.0.1:${SHORTAGE_PORT}/api/health" >/dev/null 2>&1 && \
     curl -fsS "http://127.0.0.1:${AGENT_PORT}/api/health" >/dev/null 2>&1; then
    open "$SHORTAGE_URL"
    open "$AGENT_URL"
    break
  fi
  sleep 0.5
done

echo "两套独立服务均已就绪："
echo "  1) 缺药登记与医院服务：http://127.0.0.1:${SHORTAGE_PORT}/hospital （小程序 /miniapp）"
echo "  2) 卫健委数字药政智能体：http://127.0.0.1:${AGENT_PORT}/commission"
echo "保持此窗口开启即可使用；按 Control+C 停止全部服务。"

if [ "${#PIDS[@]}" -gt 0 ]; then
  wait "${PIDS[@]}"
fi
