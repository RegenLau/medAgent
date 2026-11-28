/** 后端 REST 与 SSE 流式 API 客户端。 */

async function request(url, options = {}) {
  const res = await fetch(url, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }
  if (!res.ok) {
    throw new Error(data?.detail || data?.message || `请求失败（HTTP ${res.status}）`);
  }
  return data;
}

export const api = {
  bootstrap: (scope) =>
    request("/api/bootstrap", { headers: scope ? { "x-dsh-scope": scope } : {} }),
  setSession: (scope) =>
    request("/api/session", { method: "POST", body: JSON.stringify({ scope }) }),
  resetDemo: () => request("/api/demo/reset", { method: "POST" }),

  drugs: (query = "", category = "") =>
    request(`/api/drugs?query=${encodeURIComponent(query)}&category=${encodeURIComponent(category)}`),
  monograph: (drugId) => request(`/api/monographs/${encodeURIComponent(drugId)}`),
  substitution: (drugId, orgId) =>
    request(`/api/substitution/${encodeURIComponent(drugId)}?org_id=${encodeURIComponent(orgId)}`),

  miniappRecognize: (mode) => request(`/api/miniapp/recognize?mode=${encodeURIComponent(mode)}`),
  submitShortage: (payload) =>
    request("/api/miniapp/shortages", { method: "POST", body: JSON.stringify(payload) }),
  shortages: (scope, month = "", status = "") =>
    request(
      `/api/shortages?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}&status=${encodeURIComponent(status)}`
    ),
  updateShortage: (reqId, scope, payload) =>
    request(`/api/shortages/${encodeURIComponent(reqId)}?scope=${encodeURIComponent(scope)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  overview: (scope, month) =>
    request(`/api/overview?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}`),
  inventory: (scope, query = "", riskFilter = "", category = "") =>
    request(
      `/api/inventory?scope=${encodeURIComponent(scope)}&query=${encodeURIComponent(query)}&risk_filter=${encodeURIComponent(riskFilter)}&category=${encodeURIComponent(category)}`
    ),
  matching: (scope) => request(`/api/matching?scope=${encodeURIComponent(scope)}`),
  audit: (scope, month) =>
    request(`/api/audit?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}`),
  dataQuality: (scope, month) =>
    request(`/api/data-quality?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}`),

  reports: (scope) => request(`/api/reports?scope=${encodeURIComponent(scope)}`),
  createMonthlyReport: (payload) =>
    request("/api/reports", { method: "POST", body: JSON.stringify(payload) }),
  reportDetail: (jobId, scope) =>
    request(`/api/reports/${encodeURIComponent(jobId)}?scope=${encodeURIComponent(scope)}`),
  exportTopicBrief: (payload) =>
    request("/api/reports/topic-brief", { method: "POST", body: JSON.stringify(payload) }),
  samples: () => request("/api/samples"),
};

/** 通过 fetch 读取 POST SSE 事件流（实时展示药事智能体 DSH 工具调用过程）。 */
export async function streamAgentChat(payload, onEvent, signal) {
  const res = await fetch("/api/agent/chat/stream", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `智能体请求失败（HTTP ${res.status}）`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const parseChunk = (chunk) => {
    const dataLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const raw = dataLines.join("\n").trim();
    if (!raw) return;
    try {
      onEvent(JSON.parse(raw));
    } catch {
      // 忽略非 JSON 心跳行
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      if (buffer.trim()) parseChunk(buffer);
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split(/\r?\n\r?\n/);
    buffer = chunks.pop() || "";
    for (const chunk of chunks) {
      parseChunk(chunk);
    }
  }
}
