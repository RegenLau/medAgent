#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"

URL="http://127.0.0.1:8916/commission"
HEALTH="http://127.0.0.1:8916/api/health"

if curl -fsS "$HEALTH" >/dev/null 2>&1; then
  echo "药事智能体 DSH 工作台已在运行，正在打开浏览器..."
  open "$URL"
  exit 0
fi

if [ ! -x ".venv/bin/python" ]; then
  echo "未找到 .venv，请先按 README.md 安装依赖。"
  read -r
  exit 1
fi

echo "正在启动湖北省药事智能体 DSH 工作台（http://127.0.0.1:8916）..."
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

exec .venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8916 --no-access-log
