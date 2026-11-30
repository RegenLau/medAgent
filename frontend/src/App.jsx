import React, { useEffect, useMemo, useRef, useState } from "react";
import { App as AntdApp } from "antd";
import antdZhCN from "antd/locale/zh_CN";
import xZhCN from "@ant-design/x/locale/zh_CN";
import { XProvider } from "@ant-design/x";
import { api, currentDemoTicket, downloadReport, streamAgentChat, setDemoTicket } from "./api";
import { buildAppTheme } from "./theme";
import MiniappView from "./components/MiniappView";
const HospitalView = React.lazy(() => import("./components/HospitalView"));
const CommissionView = React.lazy(() => import("./components/CommissionView"));
const AdminOpsView = React.lazy(() => import("./components/AdminOpsView"));
import MonographDrawer from "./components/MonographDrawer";

const MERGED_LOCALE = { ...antdZhCN, ...xZhCN };

function routeFromPath() {
  const p = window.location.pathname;
  if (p.startsWith("/miniapp")) return "miniapp";
  if (p.startsWith("/hospital")) return "hospital";
  if (p.startsWith("/admin")) return "admin";
  return "commission";
}

function WorkbenchShell({ isDark, onToggleTheme }) {
  const { message } = AntdApp.useApp();
  const [route, setRoute] = useState(routeFromPath);
  const [boot, setBoot] = useState(null);
  const [bootError, setBootError] = useState("");
  const [commissionScope, setCommissionScope] = useState("hubei");
  const [hospitalId, setHospitalId] = useState("hf_lead");
  const [activeAccountId, setActiveAccountId] = useState("");
  const [month, setMonth] = useState("2026-11");
  const [refreshKey, setRefreshKey] = useState(0);
  const [drawerDrugId, setDrawerDrugId] = useState(null);
  const [resetting, setResetting] = useState(false);

  // 全局共享多轮对话列表（左侧 Conversations 实时同步，跨视图不断线）
  const [threads, setThreads] = useState([]);
  const [activeThreadId, setActiveThreadId] = useState(null);
  const updates = useRef(null);
  useEffect(() => {
    const refresh = () => setRefreshKey((k) => k + 1);
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("dsh-data") : null;
    if (channel) channel.onmessage = ({ data }) => {
      if (data === "reset") {
        setThreads([]);
        setActiveThreadId(null);
      }
      refresh();
    };
    updates.current = channel;
    window.addEventListener("focus", refresh);
    return () => { channel?.close(); window.removeEventListener("focus", refresh); };
  }, []);
  const refreshData = (event = "updated") => {
    setRefreshKey((k) => k + 1);
    updates.current?.postMessage(event);
  };

  const showToast = (content, kind = "info") => {
    if (kind === "error") message.error(content);
    else if (kind === "success") message.success(content);
    else if (kind === "warning") message.warning(content);
    else message.info(content);
  };

  useEffect(() => {
    const onPop = () => setRoute(routeFromPath());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    const targetScope = route === "hospital" ? hospitalId : route === "admin" ? "hubei" : commissionScope;
    let active = true;
    setBootError("");
    setBoot(null);
    const setup =
      route === "miniapp"
        ? Promise.resolve({ ticket: "" })
        : activeAccountId
          ? api.setSession({ accountId: activeAccountId })
          : api.setSession({ scope: targetScope });
    setup
      .then((session) => {
        if (!active) return;
        setDemoTicket(session.ticket);
        return api.bootstrap();
      })
      .then((res) => active && setBoot(res))
      .catch((e) => {
        if (active) {
          setBootError(e.message);
          showToast(e.message, "error");
        }
      });
    return () => {
      active = false;
    };
  }, [route, hospitalId, commissionScope, activeAccountId]);

  useEffect(() => {
    if (refreshKey === 0 || route === "miniapp") return;
    let active = true;
    api
      .bootstrap()
      .then((res) => active && setBoot(res))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [refreshKey, route]);

  const navigate = (nextRoute, nextHospitalId) => {
    if (nextHospitalId) setHospitalId(nextHospitalId);
    setRoute(nextRoute);
    const path =
      nextRoute === "miniapp"
        ? "/miniapp"
        : nextRoute === "hospital"
          ? "/hospital"
          : nextRoute === "admin"
            ? "/admin"
            : "/commission";
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
  };

  const handleSwitchOrganization = (nextPortal, nextTarget) => {
    setActiveAccountId("");
    if (nextPortal === "admin") {
      setCommissionScope("hubei");
      navigate("admin");
    } else if (nextPortal === "commission") {
      if (nextTarget) setCommissionScope(nextTarget);
      navigate("commission");
    } else if (nextPortal === "hospital") {
      navigate("hospital", nextTarget || hospitalId);
    } else {
      navigate("miniapp");
    }
  };

  const handleSimulateAccount = async (account) => {
    try {
      const session = await api.setSession({ accountId: account.account_id });
      setDemoTicket(session.ticket);
      const nextBoot = await api.bootstrap();
      setBoot(nextBoot);
      setActiveAccountId(account.account_id);
      if (account.portal_type === "admin") {
        setCommissionScope("hubei");
        navigate("admin");
      } else if (account.portal_type === "hospital") {
        setHospitalId(account.scope_id);
        navigate("hospital", account.scope_id);
      } else {
        setCommissionScope(account.scope_id);
        navigate("commission");
      }
      showToast(`已切换为「${account.display_name}」（${account.role_name}）`, "success");
    } catch (e) {
      showToast(e.message, "error");
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await api.resetDemo();
      setActiveAccountId("");
      setThreads([]);
      setActiveThreadId(null);
      refreshData("reset");
      showToast("演示数据已恢复至初始状态（含 3 份预置红头样稿与默认运营配置）。", "success");
    } catch (e) {
      showToast(e.message, "error");
    } finally {
      setResetting(false);
    }
  };

  const orgs = boot?.orgs || [];
  const months = boot?.months || ["2026-11", "2026-10", "2026-09"];
  const keyConfigured = Boolean(boot?.llm?.key_configured);
  const skills = boot?.enabled_skills || boot?.dsh_skills || [];
  const officeReady = Boolean(boot?.office?.ready);
  const defaultReasoningEffort = boot?.llm?.reasoning_effort || "";
  const modelOptions = boot?.llm?.model_options || [
    { value: "deepseek-flash", label: "DeepSeek-Flash", description: "快速响应 · 默认推荐" },
    { value: "deepseek-chat", label: "DeepSeek-Chat", description: "均衡对话 · 公文与专题分析" },
    { value: "deepseek-reasoner", label: "DeepSeek-Reasoner", description: "深度推理 · 复杂药学研判" },
  ];
  const reasoningEffortOptions = boot?.llm?.reasoning_effort_options || [
    { value: "", label: "模型默认", short: "默认" },
    { value: "off", label: "关闭思考", short: "Off" },
    { value: "low", label: "轻度思考", short: "Low" },
    { value: "high", label: "深度思考", short: "High" },
    { value: "max", label: "极致思考", short: "Max" },
  ];

  const visibleScope = route === "hospital" ? hospitalId : route === "admin" ? "hubei" : commissionScope;

  // 页面加载、切换机构/月份或刷新后，从后端恢复持久化会话记录
  useEffect(() => {
    if (route !== "commission" && route !== "hospital") return;
    if (!boot || boot.current_scope !== visibleScope) return;
    let active = true;
    api
      .agentThreads({ scope: visibleScope, month, portal: route })
      .then((res) => {
        if (!active) return;
        const serverThreads = (res?.items || []).map((t) => ({
          ...t,
          turns: (t.turns || []).map((tr) => ({ ...tr, running: false, revealDone: true })),
        }));
        setThreads((prev) => {
          const runningLocal = prev.filter(
            (t) => t.scope === visibleScope && t.month === month && t.portal === route && t.turns?.some((tr) => tr.running)
          );
          const merged = [];
          const seen = new Set();
          for (const t of runningLocal) {
            seen.add(t.id);
            merged.push(t);
          }
          for (const t of serverThreads) {
            if (!seen.has(t.id)) {
              seen.add(t.id);
              merged.push(t);
            }
          }
          for (const t of prev) {
            if (!(t.scope === visibleScope && t.month === month && t.portal === route) && !seen.has(t.id)) {
              seen.add(t.id);
              merged.push(t);
            }
          }
          return merged;
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [route, visibleScope, month, boot?.current_scope, refreshKey]);

  const startNewThread = () => {
    setActiveThreadId(null);
  };

  const deleteThread = (threadId) => {
    const target = threads.find((t) => t.id === threadId);
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
    }
    api.deleteAgentThread(threadId, target?.scope || visibleScope).catch(() => {});
  };

  const updateTurnInThread = (threadId, turnId, updater) => {
    setThreads((prev) =>
      prev.map((t) => {
        if (t.id !== threadId) return t;
        return {
          ...t,
          turns: t.turns.map((tr) => (tr.id === turnId ? updater(tr) : tr)),
        };
      })
    );
  };

  const submitAgentQuestion = async ({
    question,
    skillId = "",
    skillIds = [],
    targetScope,
    startNewThread = false,
    model = null,
    reasoningEffort = null,
    attachments = [],
  }) => {
    const attList = Array.isArray(attachments) ? attachments : [];
    const rawQ = (question || "").trim();
    const cleanQ = rawQ || (attList.length > 0 ? "请查看并解读上传的图片或附件内容。" : "");
    if (!cleanQ || runningChat) return null;
    if (!keyConfigured) {
      showToast("请先在运营后台「模型与密钥配置」或项目 .env 中配置模型密钥。", "warning");
      return null;
    }

    const resolvedSkillIds = (
      Array.isArray(skillIds) && skillIds.length > 0
        ? skillIds
        : Array.isArray(skillId)
          ? skillId
          : skillId
            ? [skillId]
            : []
    ).filter(Boolean);
    const primarySkillId = resolvedSkillIds[0] || "";
    const hasImageAtt = attList.some((a) => a.kind === "image");
    const initialStatusMsg = hasImageAtt
      ? "正在查看图片并思考..."
      : attList.length > 0
        ? "正在读取附件并思考..."
        : resolvedSkillIds.length > 0
          ? "正在分析问题并按需调用只读药学工具..."
          : "正在思考...";

    const effectiveScope = targetScope || (route === "hospital" ? hospitalId : commissionScope);
    const timeLabel = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
    const turnId = `turn-${Date.now()}`;

    let threadId = startNewThread ? null : activeThreadId;
    const existing = startNewThread ? null : visibleThreads.find((t) => t.id === threadId);
    const prior = existing?.turns.findLast((t) => t.result)?.result;

    const newTurn = {
      id: turnId,
      question: cleanQ,
      skillId: primarySkillId,
      skillIds: resolvedSkillIds,
      attachments: attList,
      reasoningEffort: reasoningEffort ?? defaultReasoningEffort,
      thinkingText: "",
      running: true,
      statusMsg: initialStatusMsg,
      streamText: "",
      revealDone: false,
      toolEvents: [],
      result: null,
      error: "",
      exportedDoc: null,
      showHandoff: false,
    };

    if (!existing) {
      threadId = `th-${Date.now()}`;
      const titleSource = rawQ || (attList[0]?.filename ? `分析 ${attList[0].filename}` : cleanQ);
      const title = titleSource.length > 16 ? `${titleSource.slice(0, 16)}…` : titleSource;
      const created = {
        id: threadId,
        title,
        scope: effectiveScope,
        portal: route,
        month,
        sdk_session_ready: false,
        updatedAt: timeLabel,
        turns: [newTurn],
      };
      setThreads((prev) => [created, ...prev]);
      setActiveThreadId(threadId);
    } else {
      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadId
            ? { ...t, scope: effectiveScope, month, updatedAt: timeLabel, turns: [...t.turns, newTurn] }
            : t
        )
      );
    }

    // 仅单独调用「月度供需报告」技能（monthly-redhead-report）且无图片/文档附件时，走月度锁定快照四段公文与 .docx 生成链路
    if (resolvedSkillIds.length === 1 && primarySkillId === "monthly-redhead-report" && attList.length === 0) {
      try {
        updateTurnInThread(threadId, turnId, (tr) => ({
          ...tr,
          statusMsg: "正在锁定统计快照、执行数字白名单核验并生成 Word 报告...",
        }));
        const templateType = effectiveScope === "hubei" ? "provincial_monthly" : "hospital_monthly";
        const jobTicket = currentDemoTicket();
        const { id: jobId } = await api.createMonthlyReport({
          scope: effectiveScope,
          month,
          template_type: templateType,
          focus: cleanQ,
        });

        let det = null;
        while (true) {
          det = await api.reportDetail(jobId, effectiveScope, jobTicket);
          if (det.status === "ready" || det.status === "failed") break;
          await new Promise((r) => setTimeout(r, 1500));
        }

        if (det?.status === "failed") {
          throw new Error(det.error || "月度报告生成未完成。");
        }

        const d = det.draft || {};
        const mdAnswer = [
          `### ${det.title}`,
          `#### 一、本期药品供需监测总体情况\n${d.overview || ""}`,
          `#### 二、按治疗领域与重点人群供需分析\n${d.disease_population_analysis || ""}`,
          `#### 三、未来 14 天断货预警与跨院余缺撮合\n${d.forecast_and_matching || ""}`,
          `#### 四、临床备选核查要点与下阶段跟进清单\n${d.followup_actions || ""}`,
        ].join("\n\n");

        const toolEvents = (det.tools_used || []).map((t) => ({
          tool: t,
          label: t === "get_locked_monthly_facts" ? "读取月度锁定事实快照" : t,
          summary: "已读取统计快照，正文待人工复核",
        }));

        const completedTurn = {
          id: turnId,
          question: cleanQ,
          skillId: primarySkillId,
          skillIds: resolvedSkillIds,
          attachments: [],
          reasoningEffort: reasoningEffort ?? defaultReasoningEffort,
          thinkingText: "",
          running: false,
          statusMsg: "分析完成，正文待复核",
          streamText: mdAnswer,
          revealDone: false,
          toolEvents,
          exportedDoc: {
            id: det.id,
            title: det.title,
            download_url: `/api/reports/${det.id}/word`,
          },
          result: {
            question: cleanQ,
            skill: primarySkillId,
            skills: resolvedSkillIds,
            answer: mdAnswer,
            tools_used: det.tools_used || [],
            monograph_citations: [],
            model: det.model || boot?.llm?.model || "deepseek-flash",
            scope: effectiveScope,
            scope_name: det.facts?.scope_name || effectiveScope,
            month,
          },
          error: "",
          showHandoff: false,
        };

        updateTurnInThread(threadId, turnId, () => completedTurn);
        api
          .syncAgentThreadTurn({
            thread_id: threadId,
            scope: effectiveScope,
            portal: route,
            month,
            title: cleanQ,
            turn: { ...completedTurn, revealDone: true },
          })
          .catch(() => {});
      } catch (e) {
        updateTurnInThread(threadId, turnId, (tr) => ({
          ...tr,
          running: false,
          error: e.message,
        }));
        showToast(e.message, "error");
      }
      return threadId;
    }

    let receivedTerminal = false;
    try {
      await streamAgentChat(
        {
          thread_id: threadId,
          portal: route,
          scope: effectiveScope,
          month,
          skill_hint: primarySkillId,
          skill_hints: resolvedSkillIds,
          question: cleanQ,
          previous_turn_id: prior?.turn_id || "",
          model: model || null,
          reasoning_effort: reasoningEffort,
          attachment_ids: attList.map((a) => a.id),
        },
        (ev) => {
          if (ev.type === "status") {
            updateTurnInThread(threadId, turnId, (tr) => ({ ...tr, statusMsg: ev.message }));
          } else if (ev.type === "thinking" && ev.text) {
            updateTurnInThread(threadId, turnId, (tr) => ({
              ...tr,
              statusMsg: tr.toolEvents?.length > 0 ? "正在整理思路..." : "正在思考...",
              thinkingText: tr.thinkingText ? `${tr.thinkingText}\n\n${ev.text}` : ev.text,
            }));
          } else if (ev.type === "tool_call") {
            updateTurnInThread(threadId, turnId, (tr) => ({
              ...tr,
              statusMsg: ev.label ? `正在${ev.label}...` : `正在调用查询工具：${ev.tool}...`,
            }));
          } else if (ev.type === "tool_result") {
            updateTurnInThread(threadId, turnId, (tr) => ({
              ...tr,
              statusMsg: ev.label ? `已完成${ev.label}，正在继续分析...` : tr.statusMsg,
              toolEvents: [...tr.toolEvents, ev],
            }));
          } else if (ev.type === "token" && ev.text) {
            updateTurnInThread(threadId, turnId, (tr) => ({
              ...tr,
              statusMsg: "正在生成回答...",
              streamText: (tr.streamText || "") + ev.text,
            }));
          } else if (ev.type === "done") {
            receivedTerminal = true;
            setThreads((prev) =>
              prev.map((t) => {
                if (t.id !== threadId) return t;
                return {
                  ...t,
                  sdk_session_ready: true,
                  turns: t.turns.map((tr) =>
                    tr.id === turnId
                      ? {
                          ...tr,
                          running: false,
                          streamText: ev.result?.answer || tr.streamText,
                          thinkingText: ev.result?.thinking_text || tr.thinkingText,
                          result: ev.result,
                          statusMsg: "分析完成",
                        }
                      : tr
                  ),
                };
              })
            );
          } else if (ev.type === "error") {
            receivedTerminal = true;
            updateTurnInThread(threadId, turnId, (tr) => ({
              ...tr,
              running: false,
              error: ev.message,
            }));
            showToast(ev.message, "error");
          }
        },
      );

      if (!receivedTerminal) {
        updateTurnInThread(threadId, turnId, (tr) => ({
          ...tr,
          running: false,
          error: "流式连接意外中断，请重试。",
        }));
      }
    } catch (e) {
      if (e.name === "AbortError") {
        updateTurnInThread(threadId, turnId, (tr) => ({
          ...tr,
          running: false,
          statusMsg: "已手动停止",
          error: tr.result ? "" : "已停止本次分析。",
        }));
      } else {
        updateTurnInThread(threadId, turnId, (tr) => ({
          ...tr,
          running: false,
          error: e.message,
        }));
        showToast(e.message, "error");
      }
    }

    return threadId;
  };

  const ensureTurnDoc = async (turn) => {
    const res = turn?.result;
    if (!res) return null;
    const docScope = res.scope || visibleScope;
    if (turn.exportedDoc?.id) {
      return { doc: turn.exportedDoc, scope: docScope };
    }
    const out = await api.exportTopicBrief({
      turn_id: res.turn_id,
      scope: docScope,
      month: res.month || month,
      title: `${(res.month || month).replace("-", "年")}月药事数据分析报告`,
    });
    if (activeThreadId) {
      updateTurnInThread(activeThreadId, turn.id, (tr) => ({
        ...tr,
        exportedDoc: out,
      }));
    }
    return { doc: out, scope: docScope };
  };

  const handleExportTurnBrief = async (turn) => {
    const res = turn?.result;
    if (!res) return;
    try {
      const hadDoc = Boolean(turn.exportedDoc?.id);
      const ensured = await ensureTurnDoc(turn);
      if (!ensured) return;
      const dl = ensured.doc.download_url || `/api/reports/${ensured.doc.id}/word`;
      const sep = dl.includes("?") ? "&" : "?";
      if (!hadDoc) {
        showToast("Word 分析报告已生成并附在当前消息内，正在下载...", "success");
      }
      await downloadReport(`${dl}${sep}scope=${encodeURIComponent(ensured.scope)}`, ensured.doc.title, ".docx");
    } catch (e) {
      showToast(e.message, "error");
    }
  };

  const handleExportTurnPdf = async (turn) => {
    const res = turn?.result;
    if (!res) return;
    try {
      const ensured = await ensureTurnDoc(turn);
      if (!ensured) return;
      const pdfUrl = `/api/reports/${encodeURIComponent(ensured.doc.id)}/pdf?scope=${encodeURIComponent(ensured.scope)}`;
      showToast("正在调用本地 Office 引擎生成 PDF...", "info");
      await downloadReport(pdfUrl, ensured.doc.title, ".pdf");
      showToast("PDF 报告已导出。", "success");
    } catch (e) {
      showToast(e.message, "error");
    }
  };

  const handlePreviewTurnDoc = async (turn) => {
    const ensured = await ensureTurnDoc(turn);
    if (!ensured) return null;
    const preview = await api.reportPreview(ensured.doc.id, ensured.scope);
    return {
      ...preview,
      docxUrl: `/api/reports/${encodeURIComponent(ensured.doc.id)}/word?scope=${encodeURIComponent(ensured.scope)}`,
      pdfUrl: `/api/reports/${encodeURIComponent(ensured.doc.id)}/pdf?scope=${encodeURIComponent(ensured.scope)}`,
    };
  };

  const handleToggleTurnHandoff = (turnId) => {
    if (!activeThreadId) return;
    updateTurnInThread(activeThreadId, turnId, (tr) => ({
      ...tr,
      showHandoff: !tr.showHandoff,
    }));
  };

  const handleMarkRevealDone = (turnId) => {
    if (!activeThreadId) return;
    updateTurnInThread(activeThreadId, turnId, (tr) => (tr.revealDone ? tr : { ...tr, revealDone: true }));
  };

  const handleCancelChat = () => {
    if (runningChat) {
      setActiveThreadId(null);
      showToast("任务仍在后台运行，可在「最近」查看结果。", "info");
      return;
    }
    if (!activeThreadId) return;
    setThreads((prev) =>
      prev.map((t) =>
        t.id !== activeThreadId
          ? t
          : {
              ...t,
              turns: t.turns.map((tr) => (!tr.revealDone && tr.result ? { ...tr, revealDone: true } : tr)),
            }
      )
    );
  };

  const visibleThreads = useMemo(
    () => threads.filter((t) => t.scope === visibleScope && t.month === month && t.portal === route),
    [threads, visibleScope, month, route]
  );
  const activeThread = visibleThreads.find((t) => t.id === activeThreadId) || null;
  const runningChat = Boolean(activeThread?.turns.some((turn) => turn.running));

  const waiting = <p role="status">正在打开工作台…</p>;
  if (route !== "miniapp" && boot?.current_scope !== visibleScope) {
    return bootError ? (
      <p role="alert">
        工作台打开失败：{bootError}。
        <button onClick={() => { setActiveAccountId(""); window.location.reload(); }}>恢复默认身份重试</button>
      </p>
    ) : waiting;
  }
  return (
    <React.Suspense fallback={waiting}>
      {route === "admin" && (
        <AdminOpsView
          orgs={orgs}
          boot={boot}
          refreshKey={refreshKey}
          isDark={isDark}
          onToggleTheme={onToggleTheme}
          onSwitchPortal={(p) => navigate(p)}
          onSwitchOrganization={handleSwitchOrganization}
          onSimulateAccount={handleSimulateAccount}
          onResetDemo={handleResetDemo}
          resetting={resetting}
          onDataChanged={refreshData}
          onToast={showToast}
        />
      )}

      {route === "miniapp" && (
        <MiniappView
          orgs={orgs}
          refreshKey={refreshKey}
          isDark={isDark}
          onToggleTheme={onToggleTheme}
          onOpenMonograph={setDrawerDrugId}
          onGoHospital={(org) => navigate("hospital", org)}
          onGoCommission={() => navigate("commission")}
          onDataChanged={refreshData}
          onToast={showToast}
        />
      )}

      {route === "hospital" && (
        <HospitalView
          orgs={orgs}
          orgId={hospitalId}
          onChangeHospital={setHospitalId}
          month={month}
          months={months}
          onChangeMonth={setMonth}
          onSwitchPortal={(p) => navigate(p)}
          onSwitchOrganization={handleSwitchOrganization}
          onResetDemo={handleResetDemo}
          resetting={resetting}
          boot={boot}
          skills={skills}
          keyConfigured={keyConfigured}
          refreshKey={refreshKey}
          isDark={isDark}
          onToggleTheme={onToggleTheme}
          onOpenMonograph={setDrawerDrugId}
          onDataChanged={refreshData}
          onToast={showToast}
          threads={visibleThreads}
          activeThread={activeThread}
          activeThreadId={activeThreadId}
          runningChat={runningChat}
          onNewChat={startNewThread}
          onSelectThread={setActiveThreadId}
          onDeleteThread={deleteThread}
          onSubmitChat={(q, sk, opts = {}) =>
            submitAgentQuestion({
              question: q,
              skillIds: Array.isArray(sk) ? sk : [sk].filter(Boolean),
              targetScope: hospitalId,
              startNewThread: Boolean(opts?.startNewThread),
              model: opts?.model ?? null,
              reasoningEffort: opts?.reasoningEffort ?? null,
              attachments: opts?.attachments || [],
            })
          }
          onCancelChat={handleCancelChat}
          onExportTurnBrief={handleExportTurnBrief}
          onExportTurnPdf={handleExportTurnPdf}
          onPreviewTurnDoc={handlePreviewTurnDoc}
          officeReady={officeReady}
          modelOptions={modelOptions}
          defaultReasoningEffort={defaultReasoningEffort}
          reasoningEffortOptions={reasoningEffortOptions}
          onToggleTurnHandoff={handleToggleTurnHandoff}
          onRevealDone={handleMarkRevealDone}
        />
      )}

      {route === "commission" && (
        <CommissionView
          orgs={orgs}
          scope={commissionScope}
          onChangeScope={setCommissionScope}
          month={month}
          months={months}
          onChangeMonth={setMonth}
          onSwitchPortal={(p) => navigate(p)}
          onSwitchOrganization={handleSwitchOrganization}
          onResetDemo={handleResetDemo}
          resetting={resetting}
          boot={boot}
          skills={skills}
          keyConfigured={keyConfigured}
          refreshKey={refreshKey}
          isDark={isDark}
          onToggleTheme={onToggleTheme}
          onOpenMonograph={setDrawerDrugId}
          onToast={showToast}
          threads={visibleThreads}
          activeThread={activeThread}
          activeThreadId={activeThreadId}
          runningChat={runningChat}
          onNewChat={startNewThread}
          onSelectThread={setActiveThreadId}
          onDeleteThread={deleteThread}
          onSubmitChat={(q, sk, opts = {}) =>
            submitAgentQuestion({
              question: q,
              skillIds: Array.isArray(sk) ? sk : [sk].filter(Boolean),
              targetScope: commissionScope,
              startNewThread: Boolean(opts?.startNewThread),
              model: opts?.model ?? null,
              reasoningEffort: opts?.reasoningEffort ?? null,
              attachments: opts?.attachments || [],
            })
          }
          onCancelChat={handleCancelChat}
          onExportTurnBrief={handleExportTurnBrief}
          onExportTurnPdf={handleExportTurnPdf}
          onPreviewTurnDoc={handlePreviewTurnDoc}
          officeReady={officeReady}
          modelOptions={modelOptions}
          defaultReasoningEffort={defaultReasoningEffort}
          reasoningEffortOptions={reasoningEffortOptions}
          onToggleTurnHandoff={handleToggleTurnHandoff}
          onRevealDone={handleMarkRevealDone}
        />
      )}

      <MonographDrawer drugId={drawerDrugId} onClose={() => setDrawerDrugId(null)} />
    </React.Suspense>
  );
}

export default function App() {
  const [isDark, setIsDark] = useState(() => {
    try {
      return window.localStorage.getItem("dsh-theme") === "dark";
    } catch {
      return false;
    }
  });

  const themeConfig = useMemo(() => buildAppTheme(isDark), [isDark]);

  useEffect(() => {
    document.documentElement.style.colorScheme = isDark ? "dark" : "light";
    document.body.style.backgroundColor = isDark ? "#131418" : "#FFFFFF";
  }, [isDark]);

  const toggleTheme = () => {
    setIsDark((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("dsh-theme", next ? "dark" : "light");
      } catch {
        // 忽略存储限制
      }
      return next;
    });
  };

  // 单根 XProvider（内部已封装 AntdConfigProvider，避免双层 Provider 与 CSS-in-JS 样式丢失）
  return (
    <XProvider locale={MERGED_LOCALE} theme={themeConfig}>
      <AntdApp>
        <WorkbenchShell isDark={isDark} onToggleTheme={toggleTheme} />
      </AntdApp>
    </XProvider>
  );
}
