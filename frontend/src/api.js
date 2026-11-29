/** 后端 REST 与 SSE 流式 API 客户端。 */

let sessionTicket = "";

export function currentDemoTicket() {
  return sessionTicket;
}

export function setDemoTicket(ticket) {
  sessionTicket = ticket;
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-dsh-session": sessionTicket,
      ...(options.headers || {}),
    },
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

export async function downloadReport(url, title) {
  const response = await fetch(url, { headers: { "x-dsh-session": sessionTicket } });
  if (!response.ok) throw new Error("报告下载失败，请核对机构与报告生成状态。");
  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = title + ".docx";
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
}

export const api = {
  bootstrap: () => request("/api/bootstrap"),
  setSession: (scope) =>
    request("/api/session", { method: "POST", body: JSON.stringify({ scope }) }),
  resetDemo: () => request("/api/demo/reset", { method: "POST" }),

  drugs: (query = "", category = "") =>
    request(`/api/drugs?query=${encodeURIComponent(query)}&category=${encodeURIComponent(category)}`),
  monograph: (drugId) => request(`/api/monographs/${encodeURIComponent(drugId)}`),
  substitution: (drugId, orgId) =>
    request(`/api/substitution/${encodeURIComponent(drugId)}?org_id=${encodeURIComponent(orgId)}`),

  miniappRecognize: (mode) => request(`/api/miniapp/recognize?mode=${encodeURIComponent(mode)}`),
  patientProgress: (orgId) => request(`/api/miniapp/shortages?org_id=${encodeURIComponent(orgId)}`),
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
  matching: (scope, month) => request(`/api/matching?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}`),
  audit: (scope, month) =>
    request(`/api/audit?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}`),
  dataQuality: (scope, month) =>
    request(`/api/data-quality?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}`),

  reports: (scope) => request(`/api/reports?scope=${encodeURIComponent(scope)}`),
  createMonthlyReport: (payload) =>
    request("/api/reports", { method: "POST", body: JSON.stringify(payload) }),
  reportDetail: (jobId, scope, ticket = sessionTicket) =>
    request(`/api/reports/${encodeURIComponent(jobId)}?scope=${encodeURIComponent(scope)}`, { headers: { "x-dsh-session": ticket } }),
  exportTopicBrief: (payload) =>
    request("/api/reports/topic-brief", { method: "POST", body: JSON.stringify(payload) }),
  samples: () => request("/api/samples"),
};

/** 通过 fetch 读取 POST SSE 事件流（实时展示药事智能体 DSH 工具调用过程）。 */
export async function streamAgentChat(payload, onEvent, signal) {
  const res = await fetch("/api/agent/chat/stream", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "x-dsh-session": sessionTicket },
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
  let finished = false;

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
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      return;
    }
    if (event.type === "done" || event.type === "error") finished = true;
    onEvent(event);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      if (buffer.trim()) parseChunk(buffer);
      if (!finished) throw new Error("问答连接已中断，未收到最终结果。");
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
