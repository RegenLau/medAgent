import React, { useEffect, useMemo, useRef, useState } from "react";
import { App as AntdApp } from "antd";
import antdZhCN from "antd/locale/zh_CN";
import xZhCN from "@ant-design/x/locale/zh_CN";
import { XProvider } from "@ant-design/x";
import { api, streamAgentChat } from "./api";
import { buildAppTheme } from "./theme";
import MiniappView from "./components/MiniappView";
import HospitalView from "./components/HospitalView";
import CommissionView from "./components/CommissionView";
import MonographDrawer from "./components/MonographDrawer";

const MERGED_LOCALE = { ...antdZhCN, ...xZhCN };

function routeFromPath() {
  const p = window.location.pathname;
  if (p.startsWith("/miniapp")) return "miniapp";
  if (p.startsWith("/hospital")) return "hospital";
  return "commission";
}

function WorkbenchShell({ isDark, onToggleTheme }) {
  const { message } = AntdApp.useApp();
  const [route, setRoute] = useState(routeFromPath);
  const [boot, setBoot] = useState(null);
  const [commissionScope, setCommissionScope] = useState("hubei");
  const [hospitalId, setHospitalId] = useState("hf_lead");
  const [month, setMonth] = useState("2026-11");
  const [refreshKey, setRefreshKey] = useState(0);
  const [drawerDrugId, setDrawerDrugId] = useState(null);
  const [resetting, setResetting] = useState(false);

  // 全局共享多轮对话列表（左侧 Conversations 实时同步，跨视图不断线）
  const [threads, setThreads] = useState([]);
  const [activeThreadId, setActiveThreadId] = useState(null);
  const [runningChat, setRunningChat] = useState(false);
  const abortRef = useRef(null);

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
    const targetScope = route === "hospital" ? hospitalId : commissionScope;
    api
      .setSession(targetScope)
      .then(() => api.bootstrap(targetScope))
      .then((res) => setBoot(res))
      .catch((e) => showToast(e.message, "error"));
  }, [route, hospitalId, commissionScope]);

  const navigate = (nextRoute, nextHospitalId) => {
    if (nextHospitalId) setHospitalId(nextHospitalId);
    setRoute(nextRoute);
    const path =
      nextRoute === "miniapp" ? "/miniapp" : nextRoute === "hospital" ? "/hospital" : "/commission";
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
  };

  const handleSwitchOrganization = (nextPortal, nextTarget) => {
    if (nextPortal === "commission") {
      if (nextTarget) setCommissionScope(nextTarget);
      navigate("commission");
    } else if (nextPortal === "hospital") {
      navigate("hospital", nextTarget || hospitalId);
    } else {
      navigate("miniapp");
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await api.resetDemo();
      setRefreshKey((k) => k + 1);
      showToast("演示数据已恢复至初始状态（含 3 份预置红头样稿）。", "success");
    } catch (e) {
      showToast(e.message, "error");
    } finally {
      setResetting(false);
    }
  };

  const orgs = boot?.orgs || [];
  const months = boot?.months || ["2026-11", "2026-10", "2026-09"];
  const keyConfigured = Boolean(boot?.llm?.key_configured);
  const skills = boot?.dsh_skills || [];

  const startNewThread = () => {
    setActiveThreadId(null);
  };

  const deleteThread = (threadId) => {
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
    }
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

  const submitAgentQuestion = async ({ question, skillId = "adhoc-topic-report", targetScope }) => {
    const cleanQ = (question || "").trim();
    if (!cleanQ || runningChat) return null;
    if (!keyConfigured) {
      showToast("请先在项目 .env 配置 DEEPSEEK_API_KEY。", "warning");
      return null;
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const effectiveScope = targetScope || (route === "hospital" ? hospitalId : commissionScope);
    const timeLabel = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
    const turnId = `turn-${Date.now()}`;

    let threadId = activeThreadId;
    let prevContext = "";
    const existing = threads.find((t) => t.id === threadId);
    if (existing && existing.turns.length > 0) {
      const lastQ = existing.turns[existing.turns.length - 1].question;
      prevContext = `（承接上文问题：${lastQ.slice(0, 80)}）`;
    }

    const newTurn = {
      id: turnId,
      question: cleanQ,
      skillId,
      running: true,
      statusMsg: "正在规划只读药学工具...",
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
      const title = cleanQ.length > 16 ? `${cleanQ.slice(0, 16)}…` : cleanQ;
      const created = {
        id: threadId,
        title,
        scope: effectiveScope,
        month,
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

    const wireQuestion = prevContext
      ? `${prevContext} ${cleanQ}`.slice(0, 580)
      : cleanQ.slice(0, 580);

    setRunningChat(true);

    // 当调用「月度供需报告」技能（monthly-redhead-report）时，直接在当前智能体会话流内生成五段报告并挂载普通 Word 版 .docx
    if (skillId === "monthly-redhead-report") {
      try {
        updateTurnInThread(threadId, turnId, (tr) => ({
          ...tr,
          statusMsg: "正在锁定统计快照、执行数字白名单核验并生成 Word 报告...",
        }));
        const templateType = effectiveScope === "hubei" ? "provincial_monthly" : "hospital_monthly";
        const { id: jobId } = await api.createMonthlyReport({
          scope: effectiveScope,
          month,
          template_type: templateType,
        });

        let det = null;
        while (!ctrl.signal.aborted) {
          det = await api.reportDetail(jobId, effectiveScope);
          if (det.status === "ready" || det.status === "failed") break;
          await new Promise((r) => setTimeout(r, 1500));
        }

        if (ctrl.signal.aborted) {
          updateTurnInThread(threadId, turnId, (tr) => ({
            ...tr,
            running: false,
            error: "已停止本次报告生成。",
          }));
          return threadId;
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
          `#### 四、审方高风险警示复核与说明书溯源\n${d.audit_and_safety || ""}`,
          `#### 五、数据质量体检与下阶段跟进清单\n${d.followup_actions || ""}`,
        ].join("\n\n");

        const toolEvents = (det.tools_used || ["get_locked_monthly_facts"]).map((t) => ({
          tool: t,
          label: "读取并核验月度锁定事实快照",
          summary: "数字白名单与去标识化口径核验通过",
        }));

        updateTurnInThread(threadId, turnId, (tr) => ({
          ...tr,
          running: false,
          statusMsg: "核验完成",
          toolEvents,
          exportedDoc: {
            id: det.id,
            title: det.title,
            download_url: `/api/reports/${det.id}/word`,
          },
          result: {
            question: cleanQ,
            skill: skillId,
            answer: mdAnswer,
            tools_used: det.tools_used || ["get_locked_monthly_facts"],
            monograph_citations: [],
            model: det.model || boot?.llm?.model || "deepseek-flash",
            scope: effectiveScope,
            scope_name: det.facts?.scope_name || effectiveScope,
            month,
          },
        }));
      } catch (e) {
        updateTurnInThread(threadId, turnId, (tr) => ({
          ...tr,
          running: false,
          error: e.message,
        }));
        showToast(e.message, "error");
      } finally {
        setRunningChat(false);
      }
      return threadId;
    }

    let receivedTerminal = false;
    try {
      await streamAgentChat(
        { scope: effectiveScope, month, skill_hint: skillId, question: wireQuestion },
        (ev) => {
          if (ev.type === "status") {
            updateTurnInThread(threadId, turnId, (tr) => ({ ...tr, statusMsg: ev.message }));
          } else if (ev.type === "tool_call") {
            updateTurnInThread(threadId, turnId, (tr) => ({
              ...tr,
              statusMsg: `正在调用只读药学工具：${ev.tool}...`,
            }));
          } else if (ev.type === "tool_result") {
            updateTurnInThread(threadId, turnId, (tr) => ({
              ...tr,
              toolEvents: [...tr.toolEvents, ev],
            }));
          } else if (ev.type === "token" && ev.text) {
            updateTurnInThread(threadId, turnId, (tr) => ({
              ...tr,
              streamText: (tr.streamText || "") + ev.text,
            }));
          } else if (ev.type === "done") {
            receivedTerminal = true;
            updateTurnInThread(threadId, turnId, (tr) => ({
              ...tr,
              running: false,
              result: ev.result,
              statusMsg: "核验完成",
            }));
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
        ctrl.signal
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
    } finally {
      setRunningChat(false);
    }

    return threadId;
  };

  const handleExportTurnBrief = async (turn) => {
    const res = turn?.result;
    if (!res) return;
    if (turn.exportedDoc?.download_url) {
      const dl = turn.exportedDoc.download_url;
      const sep = dl.includes("?") ? "&" : "?";
      window.location.href = `${dl}${sep}scope=${encodeURIComponent(res.scope || commissionScope)}`;
      return;
    }
    try {
      const out = await api.exportTopicBrief({
        scope: res.scope || commissionScope,
        month: res.month || month,
        title: `${(res.month || month).replace("-", "年")}月药事数据分析报告`,
        question: turn.question,
        answer: res.answer,
        tools_used: res.tools_used,
        monograph_citations: res.monograph_citations,
      });
      if (activeThreadId) {
        updateTurnInThread(activeThreadId, turn.id, (tr) => ({
          ...tr,
          exportedDoc: out,
        }));
      }
      showToast("Word 分析报告已生成并附在当前消息内，正在下载...", "success");
      window.location.href = `${out.download_url}?scope=${encodeURIComponent(res.scope || commissionScope)}`;
    } catch (e) {
      showToast(e.message, "error");
    }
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
    abortRef.current?.abort();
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

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) || null,
    [threads, activeThreadId]
  );

  return (
    <>
      {route === "miniapp" && (
        <MiniappView
          orgs={orgs}
          refreshKey={refreshKey}
          resetting={resetting}
          isDark={isDark}
          onToggleTheme={onToggleTheme}
          onResetDemo={handleResetDemo}
          onOpenMonograph={setDrawerDrugId}
          onGoHospital={(org) => navigate("hospital", org)}
          onGoCommission={() => navigate("commission")}
          onDataChanged={() => setRefreshKey((k) => k + 1)}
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
          onDataChanged={() => setRefreshKey((k) => k + 1)}
          onToast={showToast}
          threads={threads}
          activeThread={activeThread}
          activeThreadId={activeThreadId}
          runningChat={runningChat}
          onNewChat={startNewThread}
          onSelectThread={setActiveThreadId}
          onDeleteThread={deleteThread}
          onSubmitChat={(q, sk) => submitAgentQuestion({ question: q, skillId: sk, targetScope: hospitalId })}
          onCancelChat={handleCancelChat}
          onExportTurnBrief={handleExportTurnBrief}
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
          onDrillHospital={(org) => navigate("hospital", org)}
          onToast={showToast}
          threads={threads}
          activeThread={activeThread}
          activeThreadId={activeThreadId}
          runningChat={runningChat}
          onNewChat={startNewThread}
          onSelectThread={setActiveThreadId}
          onDeleteThread={deleteThread}
          onSubmitChat={(q, sk) => submitAgentQuestion({ question: q, skillId: sk, targetScope: commissionScope })}
          onCancelChat={handleCancelChat}
          onExportTurnBrief={handleExportTurnBrief}
          onToggleTurnHandoff={handleToggleTurnHandoff}
          onRevealDone={handleMarkRevealDone}
        />
      )}

      <MonographDrawer drugId={drawerDrugId} onClose={() => setDrawerDrugId(null)} />
    </>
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
    document.body.style.backgroundColor = isDark ? "#18181B" : "#FFFFFF";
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
