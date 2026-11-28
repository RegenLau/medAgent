import React, { useEffect, useRef, useState } from "react";
import {
  RiAlertFill,
  RiAlertLine,
  RiArrowRightLine,
  RiChatAiLine,
  RiCheckboxCircleLine,
  RiDashboardLine,
  RiDownload2Line,
  RiExchangeLine,
  RiFileList3Fill,
  RiFileTextLine,
  RiGovernmentLine,
  RiSendPlane2Line,
  RiShieldCheckFill,
  RiShieldCheckLine,
  RiSnowflakeLine,
  RiSparkling2Line,
  RiToolsLine,
} from "@remixicon/react";
import { AgentThinking } from "@/components/application/agent-thinking/agent-thinking";
import { ComposerLoader } from "@/components/application/composer-loader/composer-loader";
import { StatCards } from "@/components/application/dashboard/stat-cards";
import { Chip } from "@/components/base/badges/chip";
import { StatusDot } from "@/components/base/badges/status-dot";
import { Button } from "@/components/base/buttons/button";
import { api, streamAgentChat } from "../api";
import AdminLayout from "./AdminLayout";
import RedheadReportPanel from "./RedheadReportPanel";

function renderInline(text) {
  const segs = String(text || "").split(/(\*\*.*?\*\*|`[^`]+`|<br\s*\/?>)/gi);
  return segs.map((seg, idx) => {
    if (!seg) return null;
    if (/^<br\s*\/?>$/i.test(seg)) return <br key={idx} />;
    if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-text-primary">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    if (seg.startsWith("`") && seg.endsWith("`") && seg.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-background-secondary-default px-1.5 py-0.5 font-mono text-[11px] text-accent-500"
        >
          {seg.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{seg}</React.Fragment>;
  });
}

function isTableSep(line) {
  return /^\|?[\s:-]+\|[\s|:-]*$/.test(line.trim());
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/** 安全 Markdown 渲染（对齐 BoardUI `.bui-table` 与语义字色，无危险 innerHTML）。 */
function FormattedAnswer({ text }) {
  const lines = String(text || "").split("\n");
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    if (/^-{3,}$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-separator-border" />);
      i += 1;
      continue;
    }
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes("|") && !isTableSep(lines[i])) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          className="my-3 overflow-x-auto rounded-xl border border-separator-border bg-background-primary-default"
        >
          <table className="bui-table bui-table-sm">
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{renderInline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="align-top">
                  {headers.map((_, ci) => (
                    <td key={ci} className="leading-relaxed">
                      {renderInline(r[ci] || "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }
    if (trimmed.startsWith("### ")) {
      blocks.push(
        <h4 key={`h4-${i}`} className="pt-2 text-body-semibold text-accent-500">
          {renderInline(trimmed.slice(4))}
        </h4>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith("## ") || trimmed.startsWith("# ")) {
      blocks.push(
        <h3 key={`h3-${i}`} className="pt-2.5 text-headline-semibold text-text-primary">
          {renderInline(trimmed.replace(/^#+\s*/, ""))}
        </h3>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith("> ")) {
      blocks.push(
        <div
          key={`q-${i}`}
          className="my-1.5 border-s-2 border-accent-500 bg-background-secondary-default px-3 py-1.5 text-caption-1-regular text-text-secondary"
        >
          {renderInline(trimmed.slice(2))}
        </div>
      );
      i += 1;
      continue;
    }
    const isBullet = /^[-•*]\s+/.test(trimmed);
    blocks.push(
      <p key={`p-${i}`} className={isBullet ? "ps-3" : ""}>
        {isBullet ? "• " : ""}
        {renderInline(isBullet ? trimmed.replace(/^[-•*]\s+/, "") : trimmed)}
      </p>
    );
    i += 1;
  }

  return <div className="space-y-1.5 text-body-2-regular leading-relaxed text-text-secondary">{blocks}</div>;
}

const NAV_TITLES = {
  overview: "省级 / 医共体供需全景",
  matching: "跨院余缺撮合调度",
  audit: "审方复核与数据质量体检",
  agent: "药事智能体 DSH（问数与专题）",
  report: "红头报告中心（导出清稿）",
};

export default function CommissionView({
  orgs,
  month,
  months,
  onChangeMonth,
  onSwitchPortal,
  onResetDemo,
  resetting,
  boot,
  skills,
  keyConfigured,
  refreshKey,
  onOpenMonograph,
  onDrillHospital,
  onToast,
}) {
  const [activeNav, setActiveNav] = useState("overview");
  const [overview, setOverview] = useState(null);
  const [matching, setMatching] = useState(null);

  // 药事智能体 DSH 状态
  const [question, setQuestion] = useState("");
  const [selectedSkill, setSelectedSkill] = useState("adhoc-topic-report");
  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [toolEvents, setToolEvents] = useState([]);
  const [chatResult, setChatResult] = useState(null);
  const [exporting, setExporting] = useState(false);
  const abortRef = useRef(null);

  useEffect(() => {
    Promise.all([api.overview("hubei", month), api.matching("hubei")])
      .then(([ov, mt]) => {
        setOverview(ov);
        setMatching(mt);
      })
      .catch((e) => onToast?.(e.message, "error"));
  }, [month, refreshKey]);

  const runAgent = async (qText, skillId = selectedSkill) => {
    const cleanQ = (qText || question).trim();
    if (!cleanQ) return;
    if (!keyConfigured) {
      onToast?.("请先在项目 .env 配置 DEEPSEEK_API_KEY。", "error");
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setQuestion(cleanQ);
    setSelectedSkill(skillId);
    setRunning(true);
    setStatusMsg("药事智能体 DSH 正在解析问题并规划只读药学工具...");
    setToolEvents([]);
    setChatResult(null);

    let receivedTerminal = false;
    try {
      await streamAgentChat(
        { scope: "hubei", month, skill_hint: skillId, question: cleanQ },
        (ev) => {
          if (ev.type === "status") {
            setStatusMsg(ev.message);
          } else if (ev.type === "tool_call") {
            setStatusMsg(`正在调用只读工具：${ev.tool}...`);
          } else if (ev.type === "tool_result") {
            setToolEvents((prev) => [...prev, ev]);
          } else if (ev.type === "done") {
            receivedTerminal = true;
            setChatResult(ev.result);
            setStatusMsg("分析完成，全部数据均来自只读药学工具计算与 37 字段说明书库。");
          } else if (ev.type === "error") {
            receivedTerminal = true;
            onToast?.(ev.message, "error");
            setStatusMsg(ev.message);
          }
        },
        ctrl.signal
      );
      if (!receivedTerminal) {
        const msg = "智能体流式连接意外中断，请重试。";
        setStatusMsg(msg);
        onToast?.(msg, "error");
      }
    } catch (e) {
      if (e.name !== "AbortError") {
        onToast?.(e.message, "error");
        setStatusMsg(e.message);
      }
    } finally {
      setRunning(false);
    }
  };

  const handleExportBrief = async () => {
    if (!chatResult) return;
    setExporting(true);
    try {
      const res = await api.exportTopicBrief({
        scope: "hubei",
        month,
        title: `${month.replace("-", "年")}月药事专题研判简报`,
        question: chatResult.question,
        answer: chatResult.answer,
        tools_used: chatResult.tools_used,
        monograph_citations: chatResult.monograph_citations,
      });
      onToast?.("红头专报 .docx 已渲染完成，正在触发下载...", "success");
      window.location.href = `${res.download_url}?scope=hubei`;
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      setExporting(false);
    }
  };

  const kpi = overview?.shortage_kpi;
  const inv = overview?.inventory_summary;
  const audit = overview?.audit_kpis;
  const dq = overview?.data_quality;
  const maxCatQty = Math.max(...(overview?.pres_by_category || []).map((c) => c.disp_qty), 1);

  const navGroups = [
    {
      title: "省级监测与调度",
      items: [
        { key: "overview", label: "省级供需全景", icon: RiDashboardLine },
        { key: "matching", label: "跨院余缺撮合", icon: RiExchangeLine, badge: matching?.matches?.length ?? 0 },
        { key: "audit", label: "审方与数据体检", icon: RiShieldCheckLine, badge: dq?.issue_count ?? 0 },
      ],
    },
    {
      title: "智能体与红头出稿",
      items: [
        { key: "agent", label: "药事智能体 DSH", icon: RiChatAiLine, badge: "6技能" },
        { key: "report", label: "红头报告中心", icon: RiFileTextLine },
      ],
    },
  ];

  const stats = [
    {
      icon: RiFileList3Fill,
      label: "试点 4 院新增患者缺药",
      value: `${kpi?.registered ?? 0} 笔`,
      delta: `待处理 ${kpi?.pending ?? 0} 笔`,
      deltaColor: (kpi?.pending ?? 0) > 0 ? "rose" : "lime",
      tone: "blue",
      caption: `涉 ${kpi?.varieties ?? 0} 种标准品规 · 儿童 ${kpi?.pediatric_requests ?? 0} 笔`,
      hint: "仅统计试点接入的 4 家医院（鹤峰医共体 2 院 + 通城医共体 2 院）跨院去重品规数。",
    },
    {
      icon: RiAlertFill,
      label: "14 天断货高危 & 临期",
      value: `${inv?.high_risk_count ?? 0} 条`,
      delta: `临期 ${inv?.near_expiry_count ?? 0} 批`,
      deltaColor: "rose",
      tone: "pink",
      caption: `可自动撮合调剂 ${matching?.matches?.length ?? 0} 组`,
      hint: "预计可撑不足 5 天列为高危；自动优先推荐同医共体与临期余量批次调剂。",
    },
    {
      icon: RiShieldCheckFill,
      label: "审方中心重算合格率",
      value: `${audit?.ok_rate ?? 0}%`,
      delta: `干预有效 ${audit?.phar_fix_ok_rate ?? 0}%`,
      deltaColor: "lime",
      tone: "emerald",
      caption: `总处方 ${audit?.total_cnt ?? 0} 张 · 不合理率 ${audit?.sys_bad_rate ?? 0}%`,
      hint: "审方 2.2 平台不复算，省级统计已按原始分子分母汇总重算，绝不直接平均医院百分比。",
    },
    {
      icon: RiSparkling2Line,
      label: "8 表数据质量与脱敏",
      value: `${dq?.issue_count ?? 0} 项异常`,
      delta: "已自动兜底",
      deltaColor: (dq?.issue_count ?? 0) > 0 ? "neutral" : "lime",
      tone: "purple",
      caption: "身份证全量脱敏 · 37 字段映射 100%",
      hint: "出稿前自动检出审方 23 个 1 假医保码与日报率值勾稽偏差。",
    },
  ];

  return (
    <AdminLayout
      portal="commission"
      portalTitle="湖北省卫健委后台"
      portalSubtitle="药事智能体 DSH 监管端"
      navGroups={navGroups}
      activeNav={activeNav}
      onSelectNav={setActiveNav}
      orgs={orgs}
      hospitalId=""
      onChangeHospital={() => {}}
      month={month}
      months={months}
      onChangeMonth={onChangeMonth}
      onSwitchPortal={onSwitchPortal}
      onResetDemo={onResetDemo}
      resetting={resetting}
      boot={boot}
      pageTitle={NAV_TITLES[activeNav]}
      breadcrumbTrail={[
        { label: "湖北省卫健委监管", icon: RiGovernmentLine, onClick: () => setActiveNav("overview") },
        { label: NAV_TITLES[activeNav] },
      ]}
      headerActions={
        activeNav !== "agent" ? (
          <Button
            variant="primary"
            size="small"
            leadingIcon={RiChatAiLine}
            onClick={() => setActiveNav("agent")}
          >
            唤起药事智能体 DSH
          </Button>
        ) : null
      }
    >
      {/* 仅在监管总览、撮合与审方页展示顶部 4 张 KPI 指标卡；智能体和报告页直入工作区 */}
      {activeNav !== "agent" && activeNav !== "report" && <StatCards variant="footer" stats={stats} />}

      {/* 模块 1：省级/医共体供需全景 */}
      {activeNav === "overview" && overview && (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* 近三月门急诊处方与缺药联动 */}
            <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card lg:col-span-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-body-semibold text-text-primary">近三月门急诊用药趋势与患者缺药联动</h2>
                <Chip variant="caption" color="soft">审方2.1（T+1脱敏）</Chip>
              </div>
              <div className="mt-4 space-y-4 tabular-nums">
                {overview.monthly_pres_trend.map((pt) => {
                  const st = overview.monthly_shortage_trend.find((s) => s.month === pt.month);
                  const maxPres = Math.max(...overview.monthly_pres_trend.map((x) => x.total_disp_qty), 1);
                  const widthPct = Math.round((pt.total_disp_qty / maxPres) * 100);
                  const pedPct = Math.round((pt.pediatric_disp_qty / Math.max(1, pt.total_disp_qty)) * 100);
                  return (
                    <div key={pt.month} className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-body-2-medium">
                        <span className="text-text-primary">{pt.month}</span>
                        <span className="text-caption-1-regular text-text-secondary">
                          总开药 <strong className="text-text-primary">{pt.total_disp_qty}</strong>（儿童{" "}
                          <strong className="text-accent-500">{pt.pediatric_disp_qty}</strong>） · 缺药{" "}
                          <strong className="text-status-rose-text">{st?.registered ?? 0} 笔</strong>
                        </span>
                      </div>
                      <div className="h-3 w-full overflow-hidden rounded-full bg-background-tertiary-default">
                        <div className="flex h-full rounded-full bg-blue-400/75" style={{ width: `${widthPct}%` }}>
                          <div className="h-full bg-accent-600" style={{ width: `${pedPct}%` }} />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="mt-4 text-caption-1-regular text-text-tertiary">
                深蓝段为儿童用药门急诊处方占比；11 月较 9 月儿童处方量翻倍，直接驱动儿科退热与呼吸品种缺药抬升。
              </p>
            </section>

            {/* 按 14 西药/11 中成药单归属大类 */}
            <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card lg:col-span-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-body-semibold text-text-primary">按治疗领域（14+11分类）处方分布</h2>
                <Chip variant="caption" color="soft">单归属不重复累加</Chip>
              </div>
              <div className="mt-4 space-y-3 tabular-nums">
                {overview.pres_by_category.map((c, idx) => (
                  <div key={c.category_l1} className="flex items-center gap-3 text-caption-1-medium">
                    <span className="w-28 shrink-0 truncate text-text-secondary">{c.category_l1}</span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-background-tertiary-default">
                      <div
                        className={`h-full rounded-full ${idx === 0 ? "bg-rose-500" : "bg-accent-500"}`}
                        style={{ width: `${Math.round((c.disp_qty / maxCatQty) * 100)}%` }}
                      />
                    </div>
                    <span className="w-12 text-right text-text-primary">{c.disp_qty}</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-separator-border pt-3">
                <span className="text-caption-1-regular text-text-tertiary">Top 真实诊断处方（≠发病率）：</span>
                {overview.top_diagnoses.slice(0, 4).map((d) => (
                  <Chip key={d.diag_name} variant="caption" color="soft">
                    {d.diag_name}（{d.pres_count}张）
                  </Chip>
                ))}
              </div>
            </section>
          </div>

          {/* 4 院缺药闭环对照 B 端表格 */}
          <section className="overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
              <div>
                <h2 className="text-body-semibold text-text-primary">试点医共体与成员机构缺药闭环对照表</h2>
                <p className="text-caption-1-regular text-text-tertiary">
                  数据覆盖当前接入的 4 家试点样本医院，点击右侧按钮可直接钻取单院工作台
                </p>
              </div>
              <Chip variant="caption" color="blue">覆盖 {overview.hospital_count} 家机构</Chip>
            </div>
            <div className="w-full overflow-x-auto">
              <table className="bui-table bui-table-sm tabular-nums">
                <thead>
                  <tr>
                    <th>医疗机构</th>
                    <th>所属医共体</th>
                    <th>等级</th>
                    <th className="text-right">新增登记</th>
                    <th className="text-right">已满足</th>
                    <th className="text-right">待处理</th>
                    <th className="text-right">满足率</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.coverage.map((c) => (
                    <tr key={c.org_id} className="hover:bg-background-primary-hover">
                      <td className="font-semibold text-text-primary">{c.hospital}</td>
                      <td className="text-text-secondary">{c.ygt_name}</td>
                      <td>
                        <Chip variant="caption" color="soft">{c.hosp_level}</Chip>
                      </td>
                      <td className="text-right font-semibold">{c.registered} 笔</td>
                      <td className="text-right text-status-lime-text">{c.resolved} 笔</td>
                      <td className="text-right font-semibold text-status-rose-text">{c.pending} 笔</td>
                      <td className="text-right">{c.resolve_rate}%</td>
                      <td className="text-right">
                        <Button
                          variant="secondary"
                          size="xs"
                          trailingIcon={RiArrowRightLine}
                          onClick={() => onDrillHospital(c.org_id)}
                        >
                          进入本院
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* 模块 2：跨院余缺撮合调度 */}
      {activeNav === "matching" && matching && (
        <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-headline-semibold text-text-primary">
                跨院余缺智能撮合清单（含 37 字段说明书 4 重核查）
              </h2>
              <p className="mt-0.5 text-caption-1-regular text-text-tertiary">
                优先医共体内调剂、其次跨医共体省级协调；近效期余量优先周转，冷链品种强制提示温控核查
              </p>
            </div>
            <Chip variant="caption" color="blue">共撮合 {matching.matches.length} 组</Chip>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {matching.matches.map((m) => (
              <div
                key={m.match_id}
                className="flex flex-col justify-between rounded-2xl border border-separator-border bg-background-secondary-default p-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenMonograph(m.std_drug_id)}
                        className="cursor-pointer text-body-semibold text-accent-500 hover:underline"
                      >
                        {m.common_name}（{m.spec}）
                      </button>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <Chip variant="caption" color={m.same_alliance ? "cyan" : "blue"}>
                          {m.channel_label}
                        </Chip>
                        {m.storage_mode === "cold_chain" && (
                          <Chip variant="caption" color="rose" className="gap-1">
                            <RiSnowflakeLine className="size-3.5" /> 2-8℃ 冷链
                          </Chip>
                        )}
                        {m.donor_near_expiry && (
                          <Chip variant="caption" color="orange">临期优先消化</Chip>
                        )}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-caption-2-regular text-text-tertiary">建议调剂</div>
                      <div className="text-headline-semibold text-status-rose-text">
                        {m.suggested_transfer_qty} {m.pkg_unit}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between rounded-xl border border-separator-border bg-background-primary-default px-3 py-2 text-caption-1-medium">
                    <div>
                      <span className="text-text-tertiary">调出：</span>
                      <span className="text-text-primary">{m.donor_org}</span>
                      <span className="text-text-tertiary">（余 {m.donor_surplus}）</span>
                    </div>
                    <span className="text-text-tertiary">→</span>
                    <div>
                      <span className="text-text-tertiary">接收：</span>
                      <span className="text-status-rose-text">{m.receiver_org}</span>
                      <span className="text-text-tertiary">（现 {m.receiver_stock}）</span>
                    </div>
                  </div>

                  <ul className="mt-2.5 space-y-1 text-caption-1-regular text-text-secondary">
                    {m.monograph_checks.map((chk, idx) => (
                      <li key={idx}>• {chk}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ))}
          </div>

          {matching.spec_conversion_alerts?.length > 0 && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-status-rose-background px-4 py-3 text-caption-1-regular text-status-rose-text">
              <RiAlertLine className="mt-0.5 size-4 shrink-0" />
              <div>
                <strong>规格换算与剂型红线提示：</strong>
                {matching.spec_conversion_alerts[0].donor_org}存在临期 {matching.spec_conversion_alerts[0].drug}（
                {matching.spec_conversion_alerts[0].inventory_num} 盒）。
                {matching.spec_conversion_alerts[0].warning}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 模块 3：审方复核与数据质量体检 */}
      {activeNav === "audit" && overview && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card xl:col-span-7">
            <h2 className="text-headline-semibold text-text-primary">审方高风险警示与 37 字段说明书证据复核</h2>
            <p className="mt-1 text-caption-1-regular text-text-tertiary">
              系统初次警示仅为复核线索，自动挂载 AI 数智人药师说明书原文修订条款供药师核查
            </p>
            <div className="mt-4 space-y-3">
              {overview.warning_evidence_cases.map((w, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-separator-border bg-background-secondary-default p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Chip
                        variant="caption"
                        color={w.drug_warn_level === "禁用" ? "rose" : w.drug_warn_level === "不推荐" ? "orange" : "yellow"}
                      >
                        {w.drug_warn_level}
                      </Chip>
                      <button
                        type="button"
                        onClick={() => onOpenMonograph(w.std_drug_id)}
                        className="cursor-pointer text-body-2-semibold text-accent-500 hover:underline"
                      >
                        {w.common_name}
                      </button>
                      <span className="text-caption-1-regular text-text-tertiary">{w.dept_name}</span>
                    </div>
                    <Chip variant="caption" color="soft" className="tabular-nums">
                      {w.hit_count} 次
                    </Chip>
                  </div>
                  <div className="mt-1.5 text-body-2-medium text-text-primary">
                    问题类型：{w.drug_prob_type}（{w.phar_status}）
                  </div>
                  <div className="mt-1 text-caption-1-regular leading-relaxed text-text-secondary">
                    说明书依据：{w.monograph_evidence}（修订 {w.amendDate}）
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card xl:col-span-5">
            <div className="flex items-center gap-2 text-headline-semibold text-text-primary">
              <RiShieldCheckLine className="size-5 text-accent-500" />
              出稿前 8 表数据质量体检
            </div>
            <div className="mt-4 space-y-3">
              {dq?.issues?.map((issue) => (
                <div
                  key={issue.code}
                  className="rounded-xl bg-status-yellow-background p-3.5 text-caption-1-regular text-status-yellow-text"
                >
                  <div className="text-body-2-semibold">{issue.title}</div>
                  <div className="mt-1 leading-relaxed">{issue.detail}</div>
                  <div className="mt-1.5 font-medium">整改建议：{issue.suggestion}</div>
                </div>
              ))}
              <div className="rounded-xl bg-status-lime-background p-3.5">
                <div className="text-body-2-semibold text-status-lime-text">已通过合规与口径校验：</div>
                <ul className="mt-2 space-y-1.5 text-caption-1-regular text-status-lime-text">
                  {dq?.passed_checks?.map((p, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <RiCheckboxCircleLine className="mt-0.5 size-4 shrink-0" />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* 模块 4：药事智能体 DSH 工作区（BoardUI ComposerLoader + AgentThinking + 实时工具轨迹） */}
      {activeNav === "agent" && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* 左：5 大高频技能快捷指令 + 安全沙箱锁说明 */}
          <div className="flex flex-col gap-4 xl:col-span-4">
            <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
              <div className="flex items-center gap-2 text-body-semibold text-text-primary">
                <RiSparkling2Line className="size-5 text-accent-500" />
                药事智能体 DSH · 快捷技能指令
              </div>
              <p className="mt-1 text-caption-1-regular text-text-tertiary">
                点击任意高频场景，现场观看智能体自主调用 5 个只读 MCP 工具、检索 37 字段说明书并一键导出红头专报。
              </p>
              <div className="mt-3.5 flex flex-col gap-2">
                {skills.map((sk) => {
                  const active = selectedSkill === sk.id;
                  return (
                    <button
                      key={sk.id}
                      type="button"
                      disabled={running}
                      onClick={() => runAgent(sk.prompt, sk.id)}
                      className={`w-full cursor-pointer rounded-xl border p-3 text-start transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        active
                          ? "border-accent-500 bg-accent-500/8"
                          : "border-separator-border bg-background-secondary-default hover:bg-background-secondary-hover"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-body-2-semibold text-text-primary">{sk.name}</span>
                        <code className="font-mono text-[10px] text-text-tertiary">/{sk.id}</code>
                      </div>
                      <p className="mt-1 line-clamp-2 text-caption-1-regular leading-relaxed text-text-secondary">
                        {sk.prompt}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="rounded-2xl border border-separator-border bg-background-secondary-default p-4">
              <div className="flex items-center gap-1.5 text-body-2-semibold text-text-primary">
                <StatusDot color="lime" /> 三道只读安全沙箱锁已启用
              </div>
              <ul className="mt-2 space-y-1 text-caption-1-regular text-text-secondary">
                <li>• 只读药学 MCP 工具箱（禁用 bash / 文件写 / 公网搜索）</li>
                <li>• 审方身份证号入分析层前已不可逆脱敏</li>
                <li>• 红头公文走专属套版工具，不让模型手画 Word</li>
              </ul>
            </section>
          </div>

          {/* 右：BoardUI ComposerLoader 问数框 + AgentThinking 轨迹 + 研判卡片 */}
          <div className="flex flex-col gap-4 xl:col-span-8">
            <ComposerLoader active={running} radius={18}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runAgent(question, selectedSkill);
                }}
                className="flex items-center gap-2 rounded-[18px] border border-separator-border bg-transparent p-2.5"
              >
                <input
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="向「药事智能体 DSH」提问，例如：分析 11 月儿科呼吸道缺药趋势及跨院调剂建议..."
                  className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-body-regular text-text-primary outline-none placeholder:text-text-tertiary"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="medium"
                  leadingIcon={RiSendPlane2Line}
                  disabled={running || !question.trim()}
                >
                  {running ? "分析中" : "发送"}
                </Button>
              </form>
            </ComposerLoader>

            {/* 实时工具调用轨迹 */}
            {(running || toolEvents.length > 0 || statusMsg) && (
              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator-border pb-3">
                  {running ? (
                    <AgentThinking variant="wave" tone="accent" label={statusMsg || "药事智能体 DSH 正在推理"} showTimer />
                  ) : (
                    <div className="flex items-center gap-2 text-body-2-medium text-text-primary">
                      <RiCheckboxCircleLine className="size-4 text-status-lime-text" />
                      <span>{statusMsg || "执行完成"}</span>
                    </div>
                  )}
                  <Chip variant="caption" color="soft" className="tabular-nums">
                    已调用 {toolEvents.length} 次只读工具
                  </Chip>
                </div>

                {toolEvents.length > 0 && (
                  <div className="mt-3 flex flex-col gap-2">
                    {toolEvents.map((ev, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-2.5 rounded-xl border border-separator-border bg-background-secondary-default px-3.5 py-2.5"
                      >
                        <RiToolsLine className="mt-0.5 size-4 shrink-0 text-accent-500" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-body-2-medium text-text-primary">{ev.label}</span>
                            <code className="rounded bg-background-primary-default px-1.5 py-0.5 font-mono text-[10px] text-text-tertiary">
                              {ev.tool}
                            </code>
                          </div>
                          <div className="mt-0.5 text-caption-1-regular text-text-secondary">{ev.summary}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* 专题研判结果 + 说明书引用芯片 + 一键转红头专报 */}
            {chatResult && (
              <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator-border pb-3.5">
                  <div>
                    <div className="text-headline-semibold text-text-primary">药事智能体 DSH 专题研判结果</div>
                    <div className="mt-0.5 text-caption-1-regular text-text-tertiary">
                      模型：{chatResult.model} · 范围：{chatResult.scope_name}（{chatResult.month}）
                    </div>
                  </div>
                  <Button
                    variant="danger"
                    size="small"
                    leadingIcon={RiDownload2Line}
                    disabled={exporting}
                    onClick={handleExportBrief}
                  >
                    {exporting ? "渲染中..." : "一键转为红头专报 Word 导出"}
                  </Button>
                </div>

                <div className="mt-4">
                  <FormattedAnswer text={chatResult.answer} />
                </div>

                {chatResult.monograph_citations?.length > 0 && (
                  <div className="mt-5 border-t border-separator-border pt-4">
                    <div className="mb-2 text-caption-1-semibold text-text-secondary">
                      引用的 AI 数智人药师 37 字段说明书（点击右侧滑出核验原文）：
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {chatResult.monograph_citations.map((c) => (
                        <Button
                          key={c.std_drug_id}
                          variant="secondary"
                          size="small"
                          leadingIcon={RiFileTextLine}
                          onClick={() => onOpenMonograph(c.std_drug_id)}
                        >
                          {c.common_name}（修订 {c.amend_date}）
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {!running && !chatResult && toolEvents.length === 0 && (
              <div className="rounded-2xl border border-dashed border-separator-border bg-background-secondary-default p-12 text-center">
                <RiChatAiLine className="mx-auto size-10 text-accent-500/70" />
                <h3 className="mt-3 text-headline-semibold text-text-primary">点击左侧任意技能，体验「药事智能体 DSH」</h3>
                <p className="mx-auto mt-1.5 max-w-md text-body-2-regular text-text-tertiary">
                  支持跨云药房 6 表、脱敏审方 2 表与 AI 数智人药师 37 字段说明书联合推理，并一键调用专属红头工具导出可清稿 Word。
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 模块 5：红头报告中心 */}
      {activeNav === "report" && (
        <RedheadReportPanel
          scope="hubei"
          month={month}
          templateType="provincial_monthly"
          overview={overview}
          keyConfigured={keyConfigured}
          onToast={onToast}
        />
      )}
    </AdminLayout>
  );
}
