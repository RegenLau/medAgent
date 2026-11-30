#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"

PORT="${SHORTAGE_PORT:-8916}"
URL="http://127.0.0.1:${PORT}/hospital"
HEALTH="http://127.0.0.1:${PORT}/api/health"

if curl -fsS "$HEALTH" >/dev/null 2>&1; then
  echo "缺药登记与医院端服务已在运行（端口 ${PORT}），正在打开浏览器..."
  open "$URL"
  exit 0
fi

if [ ! -x ".venv/bin/python" ]; then
  echo "未找到 .venv，请先按 README.md 安装依赖。"
  read -r
  exit 1
fi

echo "正在启动缺药登记与医院药学服务（http://127.0.0.1:${PORT}）..."
echo "  · 医院缺药后台：http://127.0.0.1:${PORT}/hospital"
echo "  · 患者小程序：  http://127.0.0.1:${PORT}/miniapp"
echo "保持此窗口开启即可使用；按 Control+C 停止服务。"

(
  for _ in {1..30}; do
    if curl -fsS "$HEALTH" >/dev/null 2>&1; then
      open "$URL"
      break
    fi
    sleep 0.5
  done
) &

exec .venv/bin/python -m uvicorn backend.shortage_app:app --host 127.0.0.1 --port "$PORT" --no-access-log
