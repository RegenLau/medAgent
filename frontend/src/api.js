/** 后端 REST 与 SSE 流式 API 客户端。 */

let sessionTicket = "";
let adminTicket = "";

export function currentDemoTicket() {
  return sessionTicket;
}

export function setDemoTicket(ticket) {
  sessionTicket = ticket;
}

export function setAdminTicket(ticket) {
  adminTicket = ticket || "";
}

function extractErrorMessage(data, fallback) {
  const raw = data?.detail ?? data?.message;
  if (!raw) return fallback;
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    const parts = raw
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const loc = Array.isArray(item.loc) ? item.loc.filter((seg) => seg !== "body").join(".") : "";
          const msg = item.msg || item.message || "";
          if (loc && msg) return `${loc}: ${msg}`;
          return msg || JSON.stringify(item);
        }
        return String(item);
      })
      .filter(Boolean);
    return parts.join("；") || fallback;
  }
  if (typeof raw === "object") {
    return raw.msg || raw.message || JSON.stringify(raw);
  }
  return String(raw);
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-dsh-session": sessionTicket,
      ...(adminTicket ? { "x-dsh-admin-token": adminTicket } : {}),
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
    const err = new Error(extractErrorMessage(data, `请求失败（HTTP ${res.status}）`));
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function downloadReport(url, title, ext = ".docx") {
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: { "x-dsh-session": sessionTicket },
  });
  if (!response.ok) {
    let msg = "报告下载失败，请核对机构与报告生成状态。";
    try {
      const data = await response.json();
      msg = extractErrorMessage(data, msg);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = objectUrl;
  const suffix = ext && !title.toLowerCase().endsWith(ext.toLowerCase()) ? ext : "";
  link.download = title + suffix;
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
}

export async function uploadAgentAttachment(file, scope = "") {
  const form = new FormData();
  form.append("file", file);
  if (scope) form.append("scope", scope);
  const res = await fetch("/api/agent/attachments", {
    method: "POST",
    credentials: "same-origin",
    headers: { "x-dsh-session": sessionTicket },
    body: form,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }
  if (!res.ok) {
    throw new Error(extractErrorMessage(data, `附件上传失败（HTTP ${res.status}）`));
  }
  return data?.item;
}

export const api = {
  bootstrap: () => request("/api/bootstrap"),
  setSession: (scopeOrOpts) => {
    const body =
      typeof scopeOrOpts === "string"
        ? { scope: scopeOrOpts }
        : scopeOrOpts?.accountId
          ? { account_id: scopeOrOpts.accountId }
          : { scope: scopeOrOpts?.scope || "hubei" };
    return request("/api/session", { method: "POST", body: JSON.stringify(body) });
  },
  resetDemo: () => request("/api/demo/reset", { method: "POST" }),

  adminAuthStatus: () => request("/api/admin/auth/status"),
  adminLogin: (username, password) =>
    request("/api/admin/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  adminLogout: () => request("/api/admin/auth/logout", { method: "POST" }),

  adminOverview: () => request("/api/admin/overview"),
  adminAccounts: ({ scopeId = "", roleId = "", status = "", query = "" } = {}) =>
    request(
      `/api/admin/accounts?scope_id=${encodeURIComponent(scopeId)}&role_id=${encodeURIComponent(roleId)}&status=${encodeURIComponent(status)}&query=${encodeURIComponent(query)}`
    ),
  adminCreateAccount: (payload) =>
    request("/api/admin/accounts", { method: "POST", body: JSON.stringify(payload) }),
  adminUpdateAccount: (accountId, payload) =>
    request(`/api/admin/accounts/${encodeURIComponent(accountId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  adminDeleteAccount: (accountId) =>
    request(`/api/admin/accounts/${encodeURIComponent(accountId)}`, { method: "DELETE" }),
  adminRoles: () => request("/api/admin/roles"),
  adminUpdateRole: (roleId, payload) =>
    request(`/api/admin/roles/${encodeURIComponent(roleId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  adminOrgs: () => request("/api/admin/orgs"),
  adminUpdateOrg: (orgId, payload) =>
    request(`/api/admin/orgs/${encodeURIComponent(orgId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  adminSkills: () => request("/api/admin/skills"),
  adminCreateSkill: (payload) =>
    request("/api/admin/skills", { method: "POST", body: JSON.stringify(payload) }),
  adminUpdateSkill: (skillId, payload) =>
    request(`/api/admin/skills/${encodeURIComponent(skillId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  adminResetSkill: (skillId) =>
    request(`/api/admin/skills/${encodeURIComponent(skillId)}/reset`, { method: "POST" }),
  adminDeleteSkill: (skillId) =>
    request(`/api/admin/skills/${encodeURIComponent(skillId)}`, { method: "DELETE" }),
  adminRuntime: () => request("/api/admin/runtime"),
  adminUpdateRuntime: (payload) =>
    request("/api/admin/runtime", { method: "PATCH", body: JSON.stringify(payload) }),
  adminUpdateRuntimeSecret: (apiKey) =>
    request("/api/admin/runtime/secret", { method: "PUT", body: JSON.stringify({ api_key: apiKey }) }),
  adminClearRuntimeSecret: () =>
    request("/api/admin/runtime/secret", { method: "DELETE" }),
  adminTestRuntime: () => request("/api/admin/runtime/test", { method: "POST" }),
  adminOfficeStatus: () => request("/api/admin/office/status"),
  adminInstallOffice: () => request("/api/admin/office/install", { method: "POST" }),
  adminAuditLogs: ({ category = "", result = "", query = "", limit = 120 } = {}) =>
    request(
      `/api/admin/audit-logs?category=${encodeURIComponent(category)}&result=${encodeURIComponent(result)}&query=${encodeURIComponent(query)}&limit=${encodeURIComponent(limit)}`
    ),

  drugs: (query = "", category = "", orgId = "", drugType = "") => {
    const params = new URLSearchParams();
    if (query) params.set("query", query);
    if (category) params.set("category", category);
    if (orgId) params.set("org_id", orgId);
    if (drugType) params.set("drug_type", drugType);
    const qs = params.toString();
    return request(qs ? `/api/drugs?${qs}` : "/api/drugs");
  },
  monograph: (drugId) => request(`/api/monographs/${encodeURIComponent(drugId)}`),
  substitution: (drugId, orgId) =>
    request(`/api/substitution/${encodeURIComponent(drugId)}?org_id=${encodeURIComponent(orgId)}`),

  miniappRecognize: (mode) => request(`/api/miniapp/recognize?mode=${encodeURIComponent(mode)}`),
  miniappParsePrescription: (sample = "tongji_peds", filename = "") =>
    request(
      `/api/miniapp/parse-prescription?sample=${encodeURIComponent(sample)}&filename=${encodeURIComponent(filename)}`
    ),
  miniappDdiHighlights: () => request("/api/miniapp/ddi-highlights"),
  miniappPharmacistAsk: (payload) =>
    request("/api/miniapp/pharmacist-ask", { method: "POST", body: JSON.stringify(payload) }),
  patientProgress: (orgId) => request(`/api/miniapp/shortages?org_id=${encodeURIComponent(orgId)}`),
  submitShortage: (payload) =>
    request("/api/miniapp/shortages", { method: "POST", body: JSON.stringify(payload) }),
  simulateShortageStage: (reqId, stage, customNote = "") =>
    request(`/api/miniapp/shortages/${encodeURIComponent(reqId)}/simulate-stage`, {
      method: "POST",
      body: JSON.stringify({ stage, custom_note: customNote }),
    }),
  uploadMiniappEvidence: async (file, kind = "处方单") => {
    const form = new FormData();
    form.append("file", file);
    form.append("kind", kind);
    const res = await fetch("/api/miniapp/evidence", {
      method: "POST",
      credentials: "same-origin",
      headers: { "x-dsh-session": sessionTicket },
      body: form,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { detail: text };
    }
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, `审核依据上传失败（HTTP ${res.status}）`));
    }
    return data?.item;
  },
  shortages: (scope, month = "", status = "") =>
    request(
      `/api/shortages?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}&status=${encodeURIComponent(status)}`
    ),
  patientContact: (reqId) => request(`/api/shortages/${encodeURIComponent(reqId)}/contact`),
  updateShortage: (reqId, scope, payload) =>
    request(`/api/shortages/${encodeURIComponent(reqId)}?scope=${encodeURIComponent(scope)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  surplus: (scope, month = "", documentType = "", state = "") =>
    request(
      `/api/surplus?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}&document_type=${encodeURIComponent(documentType)}&state=${encodeURIComponent(state)}`
    ),
  createSurplus: (payload) =>
    request("/api/surplus", { method: "POST", body: JSON.stringify(payload) }),
  updateSurplusState: (surplusId, scope, state) =>
    request(`/api/surplus/${encodeURIComponent(surplusId)}?scope=${encodeURIComponent(scope)}`, {
      method: "PATCH",
      body: JSON.stringify({ state }),
    }),

  overview: (scope, month) =>
    request(`/api/overview?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}`),
  deliveryPerformance: (scope, month, company = "", period = "month") =>
    request(
      `/api/delivery-performance?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}&company=${encodeURIComponent(company)}&period=${encodeURIComponent(period)}`
    ),
  deliveryDispatches: (scope) =>
    request(`/api/delivery-performance/dispatches?scope=${encodeURIComponent(scope)}`),
  createDeliveryDispatch: (payload) =>
    request("/api/delivery-performance/dispatch", { method: "POST", body: JSON.stringify(payload) }),
  shortageReserveWarning: (scope, month, { watchCategory = "", level = "county" } = {}) =>
    request(
      `/api/shortage-reserve-warning?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}&watch_category=${encodeURIComponent(watchCategory)}&level=${encodeURIComponent(level)}`
    ),
  usageAnomaly: (scope, month, category = "") =>
    request(
      `/api/usage-anomaly?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}&category=${encodeURIComponent(category)}`
    ),
  catalogGovernance: (scope, issueFilter = "") =>
    request(
      `/api/catalog-governance?scope=${encodeURIComponent(scope)}&issue_filter=${encodeURIComponent(issueFilter)}`
    ),
  prescriptionAudit: (scope, month, ruleId = "") =>
    request(
      `/api/prescription-audit?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}&rule_id=${encodeURIComponent(ruleId)}`
    ),
  prescriptionAuditList: (
    scope,
    month,
    { hospital = "", track = "all", query = "", page = 1, pageSize = 20 } = {}
  ) => {
    const params = new URLSearchParams({
      scope: scope || "",
      month: month || "",
      hospital,
      track,
      query,
      page: String(page),
      page_size: String(pageSize),
    });
    return request(`/api/prescription-audit/prescriptions?${params.toString()}`);
  },
  auditRules: () => request("/api/audit-rules"),
  createAuditRule: (payload) =>
    request("/api/audit-rules", { method: "POST", body: JSON.stringify(payload) }),
  updateAuditRule: (ruleId, payload) =>
    request(`/api/audit-rules/${encodeURIComponent(ruleId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  toggleAuditRule: (ruleId, enabled) =>
    request(`/api/audit-rules/${encodeURIComponent(ruleId)}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled: Boolean(enabled) }),
    }),
  deleteAuditRule: (ruleId) =>
    request(`/api/audit-rules/${encodeURIComponent(ruleId)}`, {
      method: "DELETE",
    }),
  previewAuditRulesImport: async ({ file = null, useDemoSample = false } = {}) => {
    const form = new FormData();
    if (file) form.append("file", file);
    if (useDemoSample) form.append("use_demo_sample", "true");
    const res = await fetch("/api/audit-rules/import/preview", {
      method: "POST",
      credentials: "same-origin",
      headers: { "x-dsh-session": sessionTicket },
      body: form,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { detail: text };
    }
    if (!res.ok) {
      throw new Error(extractErrorMessage(data, `规则文件解析失败（HTTP ${res.status}）`));
    }
    return data;
  },
  commitAuditRulesImport: (payload) =>
    request("/api/audit-rules/import/commit", { method: "POST", body: JSON.stringify(payload) }),
  syndromeWarning: (scope, month) =>
    request(`/api/syndrome-warning?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}`),
  syndromeDrugDetail: (stdDrugId, scope, month) =>
    request(
      `/api/syndrome-drug-detail?std_drug_id=${encodeURIComponent(stdDrugId)}&scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}`
    ),
  syndromeRules: () => request("/api/syndrome-rules"),
  updateSyndromeRule: (syndromeCode, payload) =>
    request(`/api/syndrome-rules/${encodeURIComponent(syndromeCode)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  resetSyndromeRules: () =>
    request("/api/syndrome-rules/reset", { method: "POST" }),
  essentialDrugs: (scope, month) =>
    request(`/api/essential-drugs?scope=${encodeURIComponent(scope)}&month=${encodeURIComponent(month)}`),
  inventory: (scope, queryOrOpts = "", riskFilter = "", category = "") => {
    if (queryOrOpts && typeof queryOrOpts === "object") {
      const {
        month = "",
        query = "",
        riskFilter: rf = "",
        category: cat = "",
        scenario = "baseline",
        surgePct,
      } = queryOrOpts;
      const params = new URLSearchParams({
        scope: scope || "",
        month,
        query,
        risk_filter: rf,
        category: cat,
        scenario,
      });
      if (surgePct !== undefined && surgePct !== null) {
        params.set("surge_pct", String(surgePct));
      }
      return request(`/api/inventory?${params.toString()}`);
    }
    return request(
      `/api/inventory?scope=${encodeURIComponent(scope)}&query=${encodeURIComponent(queryOrOpts)}&risk_filter=${encodeURIComponent(riskFilter)}&category=${encodeURIComponent(category)}`
    );
  },
  matching: (scope, month, focus) => {
    const params = new URLSearchParams({ scope, month });
    if (focus) {
      params.set("drug_id", focus.drugId);
      params.set("scenario", focus.scenario);
      params.set("surge_pct", String(focus.surgePct));
    }
    return request(`/api/matching?${params}`);
  },

  reports: (scope) => request(`/api/reports?scope=${encodeURIComponent(scope)}`),
  reportsBatchStatus: (scope) =>
    request(`/api/reports/batch-status?scope=${encodeURIComponent(scope)}`),
  ackReportNotification: (jobId, scope) =>
    request(`/api/reports/${encodeURIComponent(jobId)}/ack?scope=${encodeURIComponent(scope)}`, {
      method: "POST",
    }),
  createMonthlyReport: (payload) =>
    request("/api/reports", { method: "POST", body: JSON.stringify(payload) }),
  reportDetail: (jobId, scope, ticket = sessionTicket) =>
    request(`/api/reports/${encodeURIComponent(jobId)}?scope=${encodeURIComponent(scope)}`, { headers: { "x-dsh-session": ticket } }),
  reportPreview: (jobId, scope) =>
    request(`/api/reports/${encodeURIComponent(jobId)}/preview?scope=${encodeURIComponent(scope)}`),
  exportTopicBrief: (payload) =>
    request("/api/reports/topic-brief", { method: "POST", body: JSON.stringify(payload) }),
  samples: () => request("/api/samples"),
  samplePreview: (filename) => request(`/api/samples/${encodeURIComponent(filename)}/preview`),

  agentThreads: ({ scope = "", month = "", portal = "" } = {}) => {
    const params = new URLSearchParams();
    if (scope) params.set("scope", scope);
    if (month) params.set("month", month);
    if (portal) params.set("portal", portal);
    return request(`/api/agent/threads?${params.toString()}`);
  },
  syncAgentThreadTurn: (payload) =>
    request("/api/agent/threads/sync", { method: "POST", body: JSON.stringify(payload) }),
  deleteAgentThread: (threadId, scope = "") =>
    request(`/api/agent/threads/${encodeURIComponent(threadId)}?scope=${encodeURIComponent(scope)}`, {
      method: "DELETE",
    }),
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
    let msg = errText;
    try {
      const parsed = JSON.parse(errText);
      msg = extractErrorMessage(parsed, errText);
    } catch {
      // keep plain text
    }
    throw new Error(msg || `智能体请求失败（HTTP ${res.status}）`);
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
