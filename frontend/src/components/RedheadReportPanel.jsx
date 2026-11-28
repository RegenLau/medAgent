import React, { useEffect, useState } from "react";
import {
  RiAlertLine,
  RiCheckboxCircleLine,
  RiDownload2Line,
  RiFileCheckLine,
  RiFileWord2Line,
  RiSparkling2Line,
} from "@remixicon/react";
import { Chip } from "@/components/base/badges/chip";
import { Button, ButtonLink } from "@/components/base/buttons/button";
import { Spinner } from "@/components/base/spinner/spinner";
import { AgentThinking } from "@/components/application/agent-thinking/agent-thinking";
import { api } from "../api";

export default function RedheadReportPanel({ scope, month, templateType, overview, keyConfigured, onToast }) {
  const [reports, setReports] = useState([]);
  const [samples, setSamples] = useState([]);
  const [activeJob, setActiveJob] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const loadList = async () => {
    try {
      const [rRes, sRes] = await Promise.all([api.reports(scope), api.samples()]);
      setReports(rRes.items || []);
      setSamples(sRes.items || []);
      const ready = (rRes.items || []).find((x) => x.status === "ready" && x.month === month);
      if (ready && (!activeJob || activeJob.scope !== scope || activeJob.month !== month)) {
        const det = await api.reportDetail(ready.id, scope);
        setActiveJob(det);
      }
    } catch {
      // 忽略瞬态错误
    }
  };

  useEffect(() => {
    setActiveJob(null);
    loadList();
  }, [scope, month]);

  useEffect(() => {
    if (!activeJob || !["queued", "running"].includes(activeJob.status)) return;
    const timer = setInterval(async () => {
      try {
        const det = await api.reportDetail(activeJob.id, scope);
        setActiveJob(det);
        if (det.status === "ready" || det.status === "failed") {
          loadList();
          if (det.status === "ready") {
            onToast?.("红头公文 Word 已由药事智能体 DSH 核验出稿，可直接下载清稿。", "success");
          }
        }
      } catch {
        clearInterval(timer);
      }
    }, 1800);
    return () => clearInterval(timer);
  }, [activeJob?.id, activeJob?.status, scope]);

  const handleGenerate = async () => {
    setSubmitting(true);
    try {
      const { id } = await api.createMonthlyReport({
        scope,
        month,
        template_type: templateType,
      });
      const det = await api.reportDetail(id, scope);
      setActiveJob(det);
      loadList();
      onToast?.("已触发药事智能体 DSH 定期红头月报技能，正在核对快照并排版...", "info");
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const isProv = templateType === "provincial_monthly";
  const [yr, mo] = (month || "2026-11").split("-");
  const masthead = isProv ? "湖北省药品供需监测与智能分析简报" : `${overview?.scope_name || ""}药品供需监测简报`;
  const kpi = overview?.shortage_kpi;
  const audit = overview?.audit_kpis;
  const inv = overview?.inventory_summary;
  const draft = activeJob?.status === "ready" ? activeJob.draft : null;
  const isBusy = submitting || ["queued", "running"].includes(activeJob?.status);

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* 左：仿真 A4 红头公文实时预览 */}
      <section className="overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card xl:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator-border bg-background-secondary-default px-5 py-3">
          <div className="flex items-center gap-2 text-body-2-medium text-text-secondary">
            <RiFileWord2Line className="size-4 text-status-rose-text" />
            <span>红头公文 Word 在线预览（GB/T 9704 规范排版 · 导出即可清稿）</span>
          </div>
          <div className="flex items-center gap-2">
            {activeJob?.status === "ready" && (
              <>
                <Chip variant="caption" color="lime" className="gap-1">
                  <RiCheckboxCircleLine className="size-3.5" /> 数字白名单已核验
                </Chip>
                <ButtonLink
                  variant="danger"
                  size="small"
                  leadingIcon={RiDownload2Line}
                  href={`/api/reports/${activeJob.id}/word?scope=${encodeURIComponent(scope)}`}
                >
                  下载 .docx 清稿
                </ButtonLink>
              </>
            )}
          </div>
        </div>

        <div className="bg-background-tertiary-default/50 p-4 sm:p-6">
          <div className="redhead-paper mx-auto max-w-[760px] rounded-lg border border-black/10 px-7 py-8 shadow-md sm:px-12">
            <div className="text-right text-xs text-[#C00000]">试点模拟数据 · 药师复核清稿版</div>
            <div className="redhead-title mt-2 text-center text-2xl font-bold tracking-wider text-[#C00000] sm:text-3xl">
              {masthead}
            </div>
            <div className="mt-4 flex items-center justify-between text-xs text-slate-700">
              <span>{isProv ? `期号：鄂药监〔${yr}〕第 ${Number(mo)} 期` : `院内简报：${yr}年第 ${Number(mo)} 期`}</span>
              <span>统计截止：{overview?.as_of || "2026-11-28"}</span>
            </div>
            <div className="redhead-double-rule mt-2 mb-6" />

            <h2 className="redhead-title text-center text-xl font-bold text-slate-900">
              {isProv
                ? `${yr}年${Number(mo)}月湖北省试点医共体药品供需监测与智能分析月报`
                : `${overview?.scope_name || ""}${yr}年${Number(mo)}月缺药监测与智能备药月报`}
            </h2>
            <p className="mt-2 text-center text-xs text-slate-500">
              统计期间：{overview?.period_start} 至 {overview?.as_of} ｜ 监测机构：{overview?.hospital_count || 1} 家
            </p>

            <div className="mt-6 space-y-4 text-[14px] leading-7 text-slate-800">
              <h3 className="redhead-h1 text-base font-bold text-slate-900">一、本期药品供需监测总体情况</h3>
              <p className="indent-7">
                {draft?.overview ||
                  (kpi
                    ? `${overview.period_start} 至 ${overview.as_of}，本次纳入监测的 ${overview.hospital_count} 家机构共新增患者缺药登记 ${kpi.registered} 笔（涉及 ${kpi.varieties} 个标准品规），已满足 ${kpi.resolved} 笔（满足率 ${kpi.resolve_rate}%），待处理 ${kpi.pending} 笔；其中儿童用药需求 ${kpi.pediatric_requests} 笔、老年用药需求 ${kpi.elderly_requests} 笔。点击右侧按钮可由「药事智能体 DSH」现场起草完整五段公文分析并内嵌 3 张 300 DPI 高清图表。`
                    : "正在读取快照数据...")}
              </p>

              {kpi && audit && inv && (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse border-y-2 border-[#1E3A5F] text-xs tabular-nums">
                    <thead>
                      <tr className="bg-slate-100 text-slate-800">
                        <th className="border-b border-slate-300 px-3 py-2 text-left">监测维度</th>
                        <th className="border-b border-slate-300 px-3 py-2 text-left">核心指标</th>
                        <th className="border-b border-slate-300 px-3 py-2 text-right">本期数值</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      <tr>
                        <td className="px-3 py-2 font-medium">患者缺药闭环</td>
                        <td className="px-3 py-2 text-slate-600">新增登记 / 已满足 / 待处理</td>
                        <td className="px-3 py-2 text-right font-semibold">
                          {kpi.registered} / {kpi.resolved} / {kpi.pending} 笔（{kpi.resolve_rate}%）
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3 py-2 font-medium">库存与效期风险</td>
                        <td className="px-3 py-2 text-slate-600">断货高危 / 预警 / 临期批次</td>
                        <td className="px-3 py-2 text-right font-semibold text-[#C00000]">
                          {inv.high_risk_count} / {inv.medium_risk_count} / {inv.near_expiry_count} 条
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3 py-2 font-medium">审方中心重算</td>
                        <td className="px-3 py-2 text-slate-600">门急诊总处方 / 合格率 / 干预有效率</td>
                        <td className="px-3 py-2 text-right font-semibold">
                          {audit.total_cnt} 张 / {audit.ok_rate}% / {audit.phar_fix_ok_rate}%
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {draft && (
                <>
                  <h3 className="redhead-h1 pt-2 text-base font-bold text-slate-900">二、按治疗领域与重点人群供需分析</h3>
                  <p className="indent-7">{draft.disease_population_analysis}</p>
                  <h3 className="redhead-h1 pt-2 text-base font-bold text-slate-900">三、未来 14 天断货预警与跨院余缺撮合</h3>
                  <p className="indent-7">{draft.forecast_and_matching}</p>
                  <h3 className="redhead-h1 pt-2 text-base font-bold text-slate-900">四、审方高风险警示复核与说明书溯源</h3>
                  <p className="indent-7">{draft.audit_and_safety}</p>
                  <h3 className="redhead-h1 pt-2 text-base font-bold text-slate-900">五、数据质量体检与下阶段跟进清单</h3>
                  <p className="indent-7">{draft.followup_actions}</p>
                </>
              )}

              <div className="mt-4 border-l-4 border-[#C00000] bg-red-50/70 px-4 py-2.5 text-xs leading-relaxed text-slate-700">
                <strong className="text-[#C00000]">药学口径与脱敏声明：</strong>
                导出 Word 内置 3 张 300 DPI 高清趋势与结构图表及 2 张跨页附表；审方身份证号已去标识化；诊断处方变化不等同于地区发病率；临床备选及调剂建议须经医师与药师评估确认。
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 右：药事智能体 DSH 出稿操作 + 历史记录 + 3 份预置样稿 */}
      <div className="flex flex-col gap-5 xl:col-span-4">
        <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
          <div className="flex items-center gap-2 text-headline-semibold text-text-primary">
            <RiSparkling2Line className="size-5 text-accent-500" />
            药事智能体 DSH · 红头出稿
          </div>
          <p className="mt-1.5 text-body-2-regular leading-relaxed text-text-secondary">
            触发 <code className="rounded bg-background-secondary-default px-1.5 py-0.5 font-mono text-caption-1-regular">/monthly-redhead-report</code> 技能：读取锁定快照 → 起草 5 段公文 → 数字白名单硬校验 → 调用专属红头工具生成带图表 `.docx`。
          </p>

          <div className="mt-4">
            <Button
              variant="primary"
              size="medium"
              leadingIcon={RiFileCheckLine}
              disabled={isBusy || !keyConfigured}
              onClick={handleGenerate}
              className="w-full"
            >
              {isBusy ? "正在核对数据并渲染红头 Word..." : `生成 ${yr}年${Number(mo)}月 红头 Word`}
            </Button>
          </div>

          {isBusy && (
            <div className="mt-3 rounded-xl bg-background-secondary-default px-3.5 py-2.5">
              <AgentThinking variant="wave" tone="accent" label="药事智能体 DSH 正在核对快照并排版" showTimer />
            </div>
          )}

          {!keyConfigured && (
            <div className="mt-3 flex items-start gap-2 rounded-xl bg-status-yellow-background p-3 text-caption-1-regular text-status-yellow-text">
              <RiAlertLine className="mt-0.5 size-4 shrink-0" />
              未配置 DEEPSEEK_API_KEY，请在 .env 中填写后生成动态研判稿（下方预置样稿可直接下载）。
            </div>
          )}

          {activeJob?.status === "failed" && (
            <div className="mt-3 rounded-xl bg-status-rose-background p-3 text-caption-1-medium text-status-rose-text">
              生成失败：{activeJob.error}
            </div>
          )}
        </section>

        {/* 本会话生成记录 */}
        <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
          <h3 className="text-body-semibold text-text-primary">已生成红头报告记录（{reports.length}）</h3>
          <div className="mt-3 flex flex-col gap-2">
            {reports.length === 0 ? (
              <p className="text-caption-1-regular text-text-tertiary">
                当前范围尚未新生成报告，点击上方按钮即可现场生成，或直接下载下方 3 份预置样稿。
              </p>
            ) : (
              reports.slice(0, 6).map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-separator-border bg-background-secondary-default px-3 py-2.5"
                >
                  <button
                    type="button"
                    onClick={async () => setActiveJob(await api.reportDetail(r.id, scope))}
                    className="min-w-0 flex-1 cursor-pointer text-start"
                  >
                    <div className="truncate text-body-2-medium text-text-primary">{r.title}</div>
                    <div className="mt-0.5 text-caption-2-regular text-text-tertiary">
                      {r.created_at.slice(5, 16).replace("T", " ")} ·{" "}
                      {r.status === "ready" ? "已核验就绪" : r.status === "running" ? "生成中" : r.status}
                    </div>
                  </button>
                  {r.status === "ready" ? (
                    <ButtonLink
                      variant="secondary"
                      size="xs"
                      leadingIcon={RiDownload2Line}
                      href={`/api/reports/${r.id}/word?scope=${encodeURIComponent(scope)}`}
                    >
                      下载
                    </ButtonLink>
                  ) : r.status === "running" ? (
                    <Spinner size="sm" />
                  ) : null}
                </div>
              ))
            )}
          </div>
        </section>

        {/* 3 份可带走演示样稿 */}
        <section className="rounded-2xl border border-separator-border bg-background-secondary-default p-5 shadow-card">
          <div className="flex items-center gap-2 text-body-semibold text-text-primary">
            <RiDownload2Line className="size-4 text-status-rose-text" />
            可带走红头 Word 样稿（3 份预置）
          </div>
          <p className="mt-1 text-caption-1-regular text-text-tertiary">
            现场可直接用 Word / WPS 打开核对公文红头版式与 300 DPI 内嵌图表。
          </p>
          <div className="mt-3 flex flex-col gap-2">
            {samples.map((s) => (
              <a
                key={s.filename}
                href={s.download_url}
                className="flex items-center justify-between gap-2 rounded-xl border border-separator-border bg-background-primary-default px-3 py-2.5 text-caption-1-medium text-text-primary transition-colors hover:bg-background-primary-hover"
              >
                <span className="truncate">{s.filename}</span>
                <Chip variant="caption" color="rose" className="shrink-0 tabular-nums">
                  {s.size_kb} KB ↓
                </Chip>
              </a>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
