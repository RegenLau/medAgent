#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"

PORT="${AGENT_PORT:-8917}"
URL="http://127.0.0.1:${PORT}/commission"
HEALTH="http://127.0.0.1:${PORT}/api/health"

if curl -fsS "$HEALTH" >/dev/null 2>&1; then
  echo "数字药政智能体服务已在运行（端口 ${PORT}），正在打开浏览器..."
  open "$URL"
  exit 0
fi

if [ ! -x ".venv/bin/python" ]; then
  echo "未找到 .venv，请先按 README.md 安装依赖。"
  read -r
  exit 1
fi

echo "正在启动湖北省卫健委 · 数字药政智能体服务（http://127.0.0.1:${PORT}）..."
echo "  · 卫健委智能体：http://127.0.0.1:${PORT}/commission"
echo "  · 运营与技能台：http://127.0.0.1:${PORT}/admin"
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

exec .venv/bin/python -m uvicorn backend.agent_app:app --host 127.0.0.1 --port "$PORT" --no-access-log
