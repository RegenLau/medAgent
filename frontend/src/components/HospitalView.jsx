import React, { useEffect, useState } from "react";
import {
  RiAlertFill,
  RiBox3Line,
  RiCalculatorLine,
  RiCheckboxCircleFill,
  RiCheckboxCircleLine,
  RiFileList3Fill,
  RiFileList3Line,
  RiFileTextLine,
  RiHospitalLine,
  RiShieldCheckFill,
  RiShieldFlashLine,
  RiSnowflakeLine,
  RiTruckLine,
} from "@remixicon/react";
import { StatCards } from "@/components/application/dashboard/stat-cards";
import { Chip } from "@/components/base/badges/chip";
import { StatusDot } from "@/components/base/badges/status-dot";
import { Button } from "@/components/base/buttons/button";
import { SearchField } from "@/components/base/search-field/search-field";
import { Select, SelectItem } from "@/components/base/select/select";
import { api } from "../api";
import AdminLayout from "./AdminLayout";
import RedheadReportPanel from "./RedheadReportPanel";

const STATUS_CHIP = {
  待核实: "rose",
  处理中: "blue",
  已满足: "lime",
  未解决: "neutral",
};

const RISK_CHIP = {
  high: "rose",
  medium: "orange",
  safe: "lime",
};

const NAV_TITLES = {
  shortages: "缺药受理与替代核查",
  inventory: "库存监测与 14 天智能备药",
  report: "院级红头月报",
};

export default function HospitalView({
  orgs,
  orgId,
  onChangeHospital,
  month,
  months,
  onChangeMonth,
  onSwitchPortal,
  onResetDemo,
  resetting,
  boot,
  keyConfigured,
  refreshKey,
  onOpenMonograph,
  onDataChanged,
  onToast,
}) {
  const [activeNav, setActiveNav] = useState("shortages");
  const [overview, setOverview] = useState(null);
  const [shortages, setShortages] = useState([]);
  const [inventory, setInventory] = useState(null);

  const [selectedReq, setSelectedReq] = useState(null);
  const [subCard, setSubCard] = useState(null);
  const [subLoading, setSubLoading] = useState(false);

  const [verifyType, setVerifyType] = useState("临时断货");
  const [statusVal, setStatusVal] = useState("处理中");
  const [resNote, setResNote] = useState("");
  const [altDrugId, setAltDrugId] = useState("");
  const [saving, setSaving] = useState(false);

  const [invQuery, setInvQuery] = useState("");
  const [riskFilter, setRiskFilter] = useState("");
  const [expandedFormulaId, setExpandedFormulaId] = useState(null);

  useEffect(() => {
    Promise.all([
      api.overview(orgId, month),
      api.shortages(orgId, month),
      api.inventory(orgId, invQuery, riskFilter),
    ])
      .then(([ov, sh, inv]) => {
        setOverview(ov);
        const list = sh.items || [];
        setShortages(list);
        setInventory(inv);
        if (list.length > 0) {
          const keep = selectedReq && list.find((x) => x.id === selectedReq.id);
          const next = keep || list[0];
          setSelectedReq(next);
          setVerifyType(next.verify_type === "待核实" ? "临时断货" : next.verify_type);
          setStatusVal(next.status === "待核实" ? "处理中" : next.status);
          setResNote(next.resolution_note || "");
          setAltDrugId(next.alternative_drug_id || "");
        } else {
          setSelectedReq(null);
          setSubCard(null);
        }
      })
      .catch((e) => onToast?.(e.message, "error"));
  }, [orgId, month, refreshKey]);

  useEffect(() => {
    api.inventory(orgId, invQuery, riskFilter).then(setInventory).catch(() => {});
  }, [orgId, invQuery, riskFilter]);

  useEffect(() => {
    if (!selectedReq) return;
    let active = true;
    setSubLoading(true);
    api
      .substitution(selectedReq.std_drug_id, orgId)
      .then((res) => active && setSubCard(res))
      .catch(() => active && setSubCard(null))
      .finally(() => active && setSubLoading(false));
    return () => {
      active = false;
    };
  }, [selectedReq?.id, selectedReq?.std_drug_id, orgId]);

  const selectRow = (r) => {
    setSelectedReq(r);
    setVerifyType(r.verify_type === "待核实" ? "临时断货" : r.verify_type);
    setStatusVal(r.status === "待核实" ? "处理中" : r.status);
    setResNote(r.resolution_note || "");
    setAltDrugId(r.alternative_drug_id || "");
  };

  const handleSaveVerify = async (e) => {
    e.preventDefault();
    if (!selectedReq) return;
    setSaving(true);
    try {
      await api.updateShortage(selectedReq.id, orgId, {
        verify_type: verifyType,
        status: statusVal,
        resolution_note: resNote || `药师已复核确认为「${verifyType}」，当前状态：${statusVal}`,
        alternative_drug_id: altDrugId,
        pharmacist_reviewed: true,
      });
      onDataChanged?.();
      onToast?.(`缺药单 ${selectedReq.request_no} 已更新为「${statusVal}」，患者小程序进度已同步。`, "success");
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setSaving(false);
    }
  };

  const currentOrg = orgs.find((o) => o.std_org_id === orgId);
  const kpi = overview?.shortage_kpi;
  const invSum = inventory?.summary;

  const navGroups = [
    {
      title: "院内药事闭环",
      items: [
        { key: "shortages", label: "缺药受理与替代核查", icon: RiFileList3Line, badge: kpi?.pending ?? 0 },
        { key: "inventory", label: "库存监测与14天备药", icon: RiBox3Line, badge: invSum?.high_risk_count ?? 0 },
        { key: "report", label: "院级红头月报", icon: RiFileTextLine },
      ],
    },
  ];

  const stats = [
    {
      icon: RiFileList3Fill,
      label: "本月患者缺药登记",
      value: `${kpi?.registered ?? 0} 笔`,
      delta: `涉 ${kpi?.varieties ?? 0} 品规`,
      deltaColor: "neutral",
      tone: "blue",
      caption: `儿童 ${kpi?.pediatric_requests ?? 0} 笔 · 老年 ${kpi?.elderly_requests ?? 0} 笔`,
      hint: "仅统计本月通过患者小程序新增的有效需求，与云药房 2.4 机构报缺独立建账不重复相加。",
    },
    {
      icon: RiAlertFill,
      label: "待核实 / 处理中",
      value: `${kpi?.pending ?? 0} 笔`,
      delta: `满足率 ${kpi?.resolve_rate ?? 0}%`,
      deltaColor: (kpi?.pending ?? 0) > 0 ? "rose" : "lime",
      tone: "pink",
      caption: `截至截止日已满足 ${kpi?.resolved ?? 0} 笔`,
      hint: "患者端实时提交后此计数立即 +1，药师核实并办结后同步更新患者小程序进度。",
    },
    {
      icon: RiBox3Line,
      label: "14 天断货高危品规",
      value: `${invSum?.high_risk_count ?? 0} 条`,
      delta: `预警 ${invSum?.medium_risk_count ?? 0} 条`,
      deltaColor: (invSum?.high_risk_count ?? 0) > 0 ? "rose" : "lime",
      tone: "orange",
      caption: `零库存 ${invSum?.zero_stock_count ?? 0} · 临期 ${invSum?.near_expiry_count ?? 0} 批`,
      hint: "融合近 14 天门急诊处方趋势、30 天核定消耗与缺药修正测算预计可撑天数，不足 5 天列为高危。",
    },
    {
      icon: RiShieldCheckFill,
      label: "本院重算审方合格率",
      value: `${overview?.audit_kpis?.ok_rate ?? 0}%`,
      delta: `干预有效 ${overview?.audit_kpis?.phar_fix_ok_rate ?? 0}%`,
      deltaColor: "lime",
      tone: "emerald",
      caption: `门急诊总处方 ${overview?.audit_kpis?.total_cnt ?? 0} 张`,
      hint: "全部率值按原始分子分母汇总重算；处方明细身份证号已执行不可逆脱敏。",
    },
  ];

  return (
    <AdminLayout
      portal="hospital"
      portalTitle="医院药师工作台"
      portalSubtitle={currentOrg?.ygt_name || "医共体药事协同"}
      navGroups={navGroups}
      activeNav={activeNav}
      onSelectNav={setActiveNav}
      orgs={orgs}
      hospitalId={orgId}
      onChangeHospital={onChangeHospital}
      month={month}
      months={months}
      onChangeMonth={onChangeMonth}
      onSwitchPortal={onSwitchPortal}
      onResetDemo={onResetDemo}
      resetting={resetting}
      boot={boot}
      pageTitle={`${currentOrg?.dept_name || "医院药师工作台"} · ${NAV_TITLES[activeNav]}`}
      breadcrumbTrail={[
        { label: "药事智能体 DSH", icon: RiHospitalLine, onClick: () => setActiveNav("shortages") },
        { label: currentOrg?.dept_name || "医院端" },
        { label: NAV_TITLES[activeNav] },
      ]}
    >
      {/* BoardUI 官方 Footer 风格 KPI StatCards */}
      <StatCards variant="footer" stats={stats} />

      {/* 模块 1：缺药受理与替代核查 */}
      {activeNav === "shortages" && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* 左：患者缺药登记台账 */}
          <section className="overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card xl:col-span-6">
            <div className="flex items-center justify-between border-b border-separator-border bg-background-secondary-default px-5 py-3.5">
              <div>
                <h2 className="text-body-semibold text-text-primary">患者缺药登记受理台账（{shortages.length} 笔）</h2>
                <p className="text-caption-1-regular text-text-tertiary">选中任意记录开展原因核实与 37 字段说明书备选核查</p>
              </div>
              <Chip variant="caption" color="blue">独立建账</Chip>
            </div>
            <div className="max-h-[680px] divide-y divide-separator-border overflow-y-auto">
              {shortages.map((r) => {
                const active = selectedReq?.id === r.id;
                const isLive = r.id.startsWith("PR-LIVE-");
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => selectRow(r)}
                    className={`w-full cursor-pointer px-5 py-3.5 text-start transition-colors ${
                      active
                        ? "bg-accent-500/8 ring-1 ring-inset ring-accent-500/35"
                        : "hover:bg-background-primary-hover"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-body-medium text-text-primary">{r.common_name}</span>
                        <span className="text-caption-1-regular text-text-tertiary">{r.spec}</span>
                        {isLive && <Chip variant="caption" color="rose">新提交</Chip>}
                      </div>
                      <Chip variant="caption" color={STATUS_CHIP[r.status] || "neutral"}>
                        {r.status}
                      </Chip>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption-1-regular text-text-tertiary tabular-nums">
                      <span className="font-mono">{r.request_no}</span>
                      <span>患者 {r.patient_alias}（{r.age_group}）</span>
                      <span>需求 {r.requested_qty}{r.requested_unit}</span>
                      <span>{r.source_channel}</span>
                      <span className={r.current_stock === 0 ? "font-medium text-status-rose-text" : "text-text-secondary"}>
                        本院现存 {r.current_stock}{r.pkg_unit}
                      </span>
                    </div>
                    {r.resolution_note && (
                      <div className="mt-1.5 truncate text-caption-1-regular text-text-secondary">
                        处置说明：{r.resolution_note}
                      </div>
                    )}
                  </button>
                );
              })}
              {shortages.length === 0 && (
                <div className="p-10 text-center text-body-2-regular text-text-tertiary">该院本月暂无缺药登记记录。</div>
              )}
            </div>
          </section>

          {/* 右：核实处置表单 + AI 数智人药师备选与调剂核查 */}
          <div className="flex flex-col gap-5 xl:col-span-6">
            {selectedReq ? (
              <>
                <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-caption-1-regular text-text-tertiary">当前核实单据 · {selectedReq.request_no}</div>
                      <h3 className="mt-0.5 text-headline-semibold text-text-primary">
                        {selectedReq.common_name}（{selectedReq.pkg_spec}）
                      </h3>
                    </div>
                    <Button
                      variant="secondary"
                      size="small"
                      leadingIcon={RiFileTextLine}
                      onClick={() => onOpenMonograph(selectedReq.std_drug_id)}
                    >
                      37 字段说明书
                    </Button>
                  </div>

                  <form onSubmit={handleSaveVerify} className="mt-4 space-y-3.5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Select
                        label="医院核实归因"
                        size="sm"
                        selectedKey={verifyType}
                        onSelectionChange={(k) => k && setVerifyType(String(k))}
                      >
                        <SelectItem id="临时断货" textValue="临时断货">临时断货（目录内缺货）</SelectItem>
                        <SelectItem id="院内未配备" textValue="院内未配备">院内未配备（目录外需求）</SelectItem>
                        <SelectItem id="规格不符" textValue="规格不符">规格不符（院内有他规）</SelectItem>
                        <SelectItem id="待核实" textValue="待核实">待核实</SelectItem>
                      </Select>

                      <Select
                        label="闭环处置状态"
                        size="sm"
                        selectedKey={statusVal}
                        onSelectionChange={(k) => k && setStatusVal(String(k))}
                      >
                        <SelectItem id="待核实" textValue="待核实">待核实</SelectItem>
                        <SelectItem id="处理中" textValue="处理中">处理中（调拨/补货中）</SelectItem>
                        <SelectItem id="已满足" textValue="已满足">已满足（患者已领药）</SelectItem>
                        <SelectItem id="未解决" textValue="未解决">未解决</SelectItem>
                      </Select>
                    </div>

                    <label className="block">
                      <span className="text-body-2-medium text-text-secondary">药师处置与患者反馈说明</span>
                      <textarea
                        rows={2}
                        value={resNote}
                        onChange={(e) => setResNote(e.target.value)}
                        placeholder="如：已发起医共体余缺调拨；或经医师评估换用同治疗领域备选品种..."
                        className="mt-1.5 w-full rounded-2lg border border-border-button-default bg-background-primary-default px-3 py-2 text-body-2-regular text-text-primary outline-none focus:ring-2 focus:ring-border-focus-ring"
                      />
                    </label>

                    <Button
                      type="submit"
                      variant="primary"
                      size="small"
                      leadingIcon={RiCheckboxCircleLine}
                      disabled={saving}
                    >
                      {saving ? "保存中..." : "药师复核确认并同步患者端"}
                    </Button>
                  </form>
                </section>

                <section className="rounded-2xl border border-separator-border bg-background-primary-default p-5 shadow-card">
                  <div className="flex items-center gap-2 text-body-semibold text-text-primary">
                    <RiShieldFlashLine className="size-5 text-accent-500" />
                    临床备选参考与医共体可调剂核查（AI 数智人药师）
                  </div>
                  {subLoading && <p className="mt-3 text-caption-1-regular text-text-tertiary">正在检索 37 字段说明书、DDI 与跨院库存...</p>}
                  {subCard && !subLoading && (
                    <div className="mt-3 space-y-4">
                      <div className="rounded-xl bg-status-yellow-background px-3.5 py-2.5 text-caption-1-regular leading-relaxed text-status-yellow-text">
                        <strong>合规红线：</strong>{subCard.clinical_disclaimer}
                      </div>

                      <div>
                        <div className="mb-2 flex items-center gap-1.5 text-body-2-medium text-text-secondary">
                          <RiTruckLine className="size-4 text-foreground-icon-secondary" />
                          同品规可调剂余量医院（{subCard.same_drug_transfer_sources.length}）
                        </div>
                        {subCard.same_drug_transfer_sources.length === 0 ? (
                          <p className="text-caption-1-regular text-text-tertiary">试点四院当前无高于预警线的同品规余量，建议紧急采购。</p>
                        ) : (
                          <div className="space-y-2">
                            {subCard.same_drug_transfer_sources.map((src) => (
                              <div
                                key={src.std_org_id}
                                className="rounded-xl border border-separator-border bg-background-secondary-default p-3"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 text-body-2-medium text-text-primary">
                                    <span>{src.dept_name}</span>
                                    <Chip variant="caption" color={src.same_alliance ? "cyan" : "blue"}>
                                      {src.same_alliance ? "同医共体优先" : "跨医共体协调"}
                                    </Chip>
                                  </div>
                                  <span className="text-body-2-semibold tabular-nums text-status-lime-text">
                                    可调余量 {src.available_surplus}
                                  </span>
                                </div>
                                <ul className="mt-1.5 space-y-0.5 text-caption-1-regular text-text-secondary">
                                  {src.monograph_checks.map((c, idx) => (
                                    <li key={idx}>• {c}</li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="mb-2 text-body-2-medium text-text-secondary">
                          院内/医共体同治疗领域备选目录参考（{subCard.backup_candidates.length}）
                        </div>
                        {subCard.backup_candidates.length === 0 ? (
                          <p className="text-caption-1-regular text-text-tertiary">该品规在当前目录中无同组备选。</p>
                        ) : (
                          <div className="space-y-2">
                            {subCard.backup_candidates.map((cand) => (
                              <div
                                key={cand.std_drug_id}
                                className="rounded-xl border border-separator-border bg-background-primary-default p-3"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => onOpenMonograph(cand.std_drug_id)}
                                      className="cursor-pointer text-body-2-semibold text-accent-500 hover:underline"
                                    >
                                      {cand.common_name}（{cand.spec}）
                                    </button>
                                    <Chip variant="caption" color="soft">{cand.relation}</Chip>
                                  </div>
                                  <span className="text-caption-1-medium tabular-nums text-text-primary">
                                    本院现存 {cand.in_hospital_stock}{cand.pkg_unit}
                                  </span>
                                </div>
                                {cand.cautions.length > 0 && (
                                  <div className="mt-2 space-y-1">
                                    {cand.cautions.map((w, i) => (
                                      <div
                                        key={i}
                                        className="rounded-lg bg-status-rose-background px-2.5 py-1.5 text-caption-1-regular text-status-rose-text"
                                      >
                                        {w}
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {cand.ddi_alerts.length > 0 && (
                                  <div className="mt-1.5 rounded-lg bg-status-orange-background px-2.5 py-1.5 text-caption-1-regular text-status-orange-text">
                                    DDI 提醒：{cand.ddi_alerts[0].drug_a_common} + {cand.ddi_alerts[0].drug_b_common}（{cand.ddi_alerts[0].risk_level}）— {cand.ddi_alerts[0].detail.slice(0, 60)}...
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              </>
            ) : (
              <div className="rounded-2xl border border-separator-border bg-background-primary-default p-12 text-center text-body-2-regular text-text-tertiary">
                请从左侧选择一条缺药登记查看核实操作与临床备选核查。
              </div>
            )}
          </div>
        </div>
      )}

      {/* 模块 2：库存监测与 14 天智能备药（BoardUI 标准 B 端表格风格） */}
      {activeNav === "inventory" && (
        <section className="overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div className="w-full max-w-xs">
              <SearchField
                size="small"
                placeholder="搜药名、规格、分类或批准文号..."
                value={invQuery}
                onChange={setInvQuery}
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: "", label: "全部品规" },
                { id: "high", label: "断货高危（<5天）" },
                { id: "medium", label: "库存预警（<14天）" },
                { id: "near_expiry", label: "临期批次（<90天）" },
              ].map((f) => (
                <Button
                  key={f.id}
                  size="small"
                  variant={riskFilter === f.id ? "primary" : "secondary"}
                  onClick={() => setRiskFilter(f.id)}
                >
                  {f.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="bui-table bui-table-sm tabular-nums">
              <thead>
                <tr>
                  <th>标准品规与 14/11 分类</th>
                  <th className="text-right">可用库存</th>
                  <th className="text-right">预计可撑</th>
                  <th className="text-right">14天趋势</th>
                  <th className="text-right">14天预测</th>
                  <th className="text-right">建议备药量</th>
                  <th>效期 / 储运</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {(inventory?.items || []).map((row) => (
                  <React.Fragment key={row.id}>
                    <tr className="hover:bg-background-primary-hover">
                      <td>
                        <div className="flex items-center gap-2">
                          <StatusDot color={row.risk_level === "high" ? "rose" : row.risk_level === "medium" ? "yellow" : "lime"} />
                          <span className="text-body-2-semibold text-text-primary">{row.common_name}</span>
                          {row.storage_mode === "cold_chain" && (
                            <Chip variant="caption" color="rose" className="gap-0.5">
                              <RiSnowflakeLine className="size-3" /> 冷链
                            </Chip>
                          )}
                        </div>
                        <div className="mt-0.5 ps-4 text-caption-1-regular text-text-tertiary">
                          {row.pkg_spec} · {row.category_l1} · 修订 {row.amend_date}
                        </div>
                      </td>
                      <td className="text-right">
                        <span className={row.inventory_num === 0 ? "font-semibold text-status-rose-text" : "text-text-primary"}>
                          {row.inventory_num} {row.pkg_unit}
                        </span>
                        {row.approved_in_transit_qty > 0 && (
                          <div className="text-caption-2-regular text-accent-500">在途 +{row.approved_in_transit_qty}</div>
                        )}
                      </td>
                      <td className="text-right">
                        <Chip variant="caption" color={RISK_CHIP[row.risk_level]}>
                          {row.estimated_cover_days >= 999 ? "充裕" : `${row.estimated_cover_days} 天`}
                        </Chip>
                      </td>
                      <td className="text-right">
                        <span className={row.trend_pct > 10 ? "font-semibold text-status-rose-text" : "text-text-secondary"}>
                          {row.trend_pct > 0 ? `+${row.trend_pct}%` : `${row.trend_pct}%`}
                        </span>
                      </td>
                      <td className="text-right text-text-secondary">{row.forecast_14d_qty} {row.pkg_unit}</td>
                      <td className="text-right font-semibold text-accent-500">
                        {row.recommended_restock_qty > 0 ? `+${row.recommended_restock_qty} ${row.pkg_unit}` : "暂无需补"}
                      </td>
                      <td>
                        <div className={row.near_expiry ? "text-status-orange-text font-medium" : "text-text-secondary"}>
                          {row.expire_date}（剩 {row.expiry_days_left} 天）
                        </div>
                        <div className="text-caption-2-regular text-text-tertiary">{row.storage_label}</div>
                      </td>
                      <td className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            variant="secondary"
                            size="xs"
                            leadingIcon={RiCalculatorLine}
                            onClick={() => setExpandedFormulaId(expandedFormulaId === row.id ? null : row.id)}
                          >
                            测算依据
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => onOpenMonograph(row.std_drug_id)}
                          >
                            37字段说明书
                          </Button>
                        </div>
                      </td>
                    </tr>
                    {expandedFormulaId === row.id && (
                      <tr className="bg-background-secondary-default">
                        <td colSpan={8} className="px-5 py-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-body-2-semibold text-accent-500">透明预测与备药计算拆解（纯程序确定性计算）：</span>
                            <Chip variant="caption" color="yellow">{row.confidence_note}</Chip>
                          </div>
                          <p className="mt-1.5 font-mono text-caption-1-regular text-text-primary">
                            {row.formula_breakdown.formula_text}
                          </p>
                          <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-caption-1-regular text-text-tertiary">
                            <span>30天核定日均消耗：{row.formula_breakdown.base_daily_expend}/天</span>
                            <span>
                              近14天门急诊处方：{row.formula_breakdown.pres_recent_14d_qty}（前14天 {row.formula_breakdown.pres_prev_14d_qty}，趋势系数 ×{row.formula_breakdown.trend_multiplier}）
                            </span>
                            <span>近14天未满足缺药修正：+{row.formula_breakdown.unmet_shortage_14d}</span>
                            <span>提前期 {row.formula_breakdown.lead_time_days} 天 + 复核周期 {row.formula_breakdown.review_cycle_days} 天</span>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 模块 3：院级红头月报 */}
      {activeNav === "report" && (
        <RedheadReportPanel
          scope={orgId}
          month={month}
          templateType="hospital_monthly"
          overview={overview}
          keyConfigured={keyConfigured}
          onToast={onToast}
        />
      )}
    </AdminLayout>
  );
}
