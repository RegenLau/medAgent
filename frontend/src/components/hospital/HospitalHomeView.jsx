import React, { useMemo } from "react";
import { RightOutlined } from "@ant-design/icons";

function shortOrgLabel(deptName = "") {
  if (!deptName) return "";
  return (
    deptName
      .replace(/^(通城县|鹤峰县)/, "")
      .replace(/社区卫生服务中心$/, "")
      .replace(/中心卫生院$/, "")
      .replace(/卫生院$/, "") || deptName
  );
}

function formatExpiryShort(row) {
  const days = Number(row.expiry_days_left);
  if (Number.isNaN(days)) return row.expire_date || "—";
  if (days <= 0) return "已过期";
  if (days <= 90 || row.near_expiry) return `剩 ${days} 天`;
  const months = Math.max(1, Math.round(days / 30));
  return months >= 12 ? `约 ${(months / 12).toFixed(1).replace(/\.0$/, "")} 年` : `约 ${months} 个月`;
}

/**
 * 一码管药事台 · 工作台首页（左区：4 张独立白底 KPI 卡 + 2 张独立白底待办表卡；右区：协同概览白卡）。
 * 每张 KPI 卡与表格行均可一键直达目标模块的对应筛选或详情检查器。
 */
export default function HospitalHomeView({
  orgId,
  month,
  isLeadReview,
  isMemberDispenseOnly,
  leadOrgName,
  shortages = [],
  patientStats,
  surplusStats,
  invItems = [],
  invStats,
  invSummary,
  onJumpShortages,
  onOpenShortageItem,
  onJumpInventory,
  onOpenInventoryItem,
  onOpenSurplusFromRow,
}) {
  // 优先缺药清单：牵头院优先展示「待核实」与「处理中」；成员院优先展示可立即「确认发药」的已审单据
  const priorityShortages = useMemo(() => {
    const rank = (r) => {
      if (isMemberDispenseOnly) {
        if (r.status === "处理中" && Boolean(r.pharmacist_reviewed)) return 0;
        if (r.status === "待核实") return 1;
        return 2;
      }
      if (r.status === "待核实") return 0;
      if (r.status === "处理中") return 1;
      return 2;
    };
    return [...shortages]
      .filter((r) => r.status === "待核实" || r.status === "处理中")
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          String(b.submitted_at || b.created_at || "").localeCompare(String(a.submitted_at || a.created_at || ""))
      )
      .slice(0, 3);
  }, [shortages, isMemberDispenseOnly]);

  // 优先库存与临期预警：统计全量风险品规数用于标题角标，按紧迫度取前 3 条
  const { priorityInventory, urgentInventoryCount } = useMemo(() => {
    const urgent = invItems.filter(
      (r) => r.risk_level === "high" || r.risk_level === "medium" || r.near_expiry || (r.recommended_restock_qty || 0) > 0
    );
    const pool = urgent.length > 0 ? urgent : invItems;
    const sorted = [...pool]
      .sort((a, b) => {
        const ra = a.risk_level === "high" ? 0 : a.risk_level === "medium" ? 1 : a.near_expiry ? 2 : 3;
        const rb = b.risk_level === "high" ? 0 : b.risk_level === "medium" ? 1 : b.near_expiry ? 2 : 3;
        if (ra !== rb) return ra - rb;
        return (a.estimated_cover_days ?? 999) - (b.estimated_cover_days ?? 999);
      })
      .slice(0, 3);
    return { priorityInventory: sorted, urgentInventoryCount: urgent.length };
  }, [invItems]);

  const kpiCards = isMemberDispenseOnly
    ? [
        {
          key: "dispense",
          label: "待本院发药确认",
          value: patientStats.dispenseReady,
          unit: "笔",
          sub: "中心药房已审通过",
          tone: patientStats.dispenseReady > 0 ? "blue" : "default",
          onClick: () => onJumpShortages({ status: "处理中" }),
        },
        {
          key: "waiting",
          label: "待中心药房审核",
          value: patientStats.byStatus["待核实"] || 0,
          unit: "笔",
          sub: `${shortOrgLabel(leadOrgName) || leadOrgName}统筹审核`,
          tone: (patientStats.byStatus["待核实"] || 0) > 0 ? "amber" : "default",
          onClick: () => onJumpShortages({ status: "待核实" }),
        },
        {
          key: "low",
          label: "本院低库存预警",
          value: invStats.alertCount,
          unit: "种",
          sub: `共 ${invStats.total} 种在库品规`,
          tone: invStats.alertCount > 0 ? "amber" : "default",
          onClick: () => onJumpInventory({ viewMode: "list", risk: "alert" }),
        },
        {
          key: "near",
          label: "90 天内临期",
          value: invStats.nearExpiry,
          unit: "种",
          sub: "建议优先消耗或报余",
          tone: invStats.nearExpiry > 0 ? "amber" : "default",
          onClick: () => onJumpInventory({ viewMode: "list", risk: "near_expiry" }),
        },
      ]
    : [
        {
          key: "unverified",
          label: "医共体待审缺药",
          value: patientStats.byStatus["待核实"] || 0,
          unit: "笔",
          sub: `本月累计 ${patientStats.total} 笔`,
          tone: (patientStats.byStatus["待核实"] || 0) > 0 ? "amber" : "default",
          onClick: () => onJumpShortages({ status: "待核实" }),
        },
        {
          key: "inprog",
          label: "处理中待办结",
          value: patientStats.byStatus["处理中"] || 0,
          unit: "笔",
          sub: "可跟进调拨或办结",
          tone: (patientStats.byStatus["处理中"] || 0) > 0 ? "blue" : "default",
          onClick: () => onJumpShortages({ status: "处理中" }),
        },
        {
          key: "low",
          label: "本院低库存预警",
          value: invStats.alertCount,
          unit: "种",
          sub: `需补货 ${invStats.restockCount} 种品规`,
          tone: invStats.alertCount > 0 ? "amber" : "default",
          onClick: () => onJumpInventory({ viewMode: "list", risk: "alert" }),
        },
        {
          key: "near",
          label: "90 天内临期",
          value: invStats.nearExpiry,
          unit: "种",
          sub: `在库合计 ${invStats.totalUnits.toLocaleString()} 件`,
          tone: invStats.nearExpiry > 0 ? "amber" : "default",
          onClick: () => onJumpInventory({ viewMode: "list", risk: "near_expiry" }),
        },
      ];

  const totalRestock = invSummary?.total_restock_qty || 0;
  const totalTransfer = invSummary?.total_transfer_cover_qty || 0;
  const totalProcure = invSummary?.total_net_procure_qty || 0;
  const transPct = totalRestock > 0 ? Math.round((totalTransfer / totalRestock) * 100) : 0;
  const procPct = totalRestock > 0 ? Math.max(0, 100 - transPct) : 0;

  return (
    <div className="ha-workspace">
      {/* ==================== 左区：独立白底 KPI 卡 + 两张独立白底待办表卡 ==================== */}
      <div className="ha-home-col" aria-label="工作台待办与指标">
        {/* 顶部 4 张独立白底行动指标卡 */}
        <div className="ha-home-kpis">
          {kpiCards.map((c) => (
            <button key={c.key} type="button" className="ha-home-kpi" onClick={c.onClick}>
              <div className="ha-board-kpi-label">{c.label}</div>
              <div
                className={`ha-board-kpi-val tabular-nums ${
                  c.tone === "amber" ? "ha-text-amber" : c.tone === "blue" ? "ha-text-blue" : ""
                }`}
              >
                {c.value}
                <span className="ha-board-kpi-unit">{c.unit}</span>
              </div>
              <div className="ha-board-kpi-sub">{c.sub}</div>
            </button>
          ))}
        </div>

        {/* 独立白卡 1：待办缺药审批 / 本院缺药办理进度 */}
        <section className="ha-card ha-home-card" aria-label="待办缺药列表">
          <div className="ha-home-card-head">
            <h2 className="ha-home-card-title">
              <span>{isMemberDispenseOnly ? "本院缺药办理进度" : "医共体待办缺药审批"}</span>
              <span className="ha-home-section-count tabular-nums">{patientStats.open}</span>
            </h2>
            <button type="button" className="ha-link-btn" style={{ fontSize: 12.5 }} onClick={() => onJumpShortages({})}>
              <span>全部 ({patientStats.total})</span>
              <RightOutlined style={{ fontSize: 10 }} />
            </button>
          </div>

          <div className="ha-home-table-wrap">
            {priorityShortages.length === 0 ? (
              <div className="ha-home-empty">当前暂无待处理的患者缺药登记</div>
            ) : (
              <table className="ha-home-table">
                <colgroup>
                  <col />
                  <col style={{ width: 96 }} />
                  <col style={{ width: 64 }} />
                  <col style={{ width: 88 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>药品与需求</th>
                    <th className="is-num">现存</th>
                    <th className="is-num">状态</th>
                    <th className="is-num">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {priorityShortages.map((item) => {
                    const isFromMember = isLeadReview && item.std_org_id !== orgId;
                    const canDispense = item.status === "处理中" && Boolean(item.pharmacist_reviewed);
                    const isLive = item.id?.startsWith("PR-LIVE-");
                    return (
                      <tr key={item.id} onClick={() => onOpenShortageItem(item)}>
                        <td>
                          <div className="ha-cell-title">
                            <span className="ha-home-row-name">
                              {item.common_name} {item.spec}
                            </span>
                            {isFromMember && <span className="ha-chip ha-chip--blue">{shortOrgLabel(item.dept_name)}</span>}
                            {isLive && <span className="ha-chip ha-chip--red">新提交</span>}
                            {item.storage_mode === "cold_chain" && <span className="ha-chip ha-chip--amber">冷链</span>}
                          </div>
                          <div className="ha-home-row-sub">
                            {item.age_group ? `${item.patient_alias}（${item.age_group}）` : item.patient_alias} · 需 {item.requested_qty}{item.requested_unit}
                          </div>
                        </td>
                        <td className="is-num tabular-nums">
                          <div className={item.current_stock === 0 ? "ha-text-red" : "ha-home-num"}>
                            {isFromMember ? "院 " : ""}
                            {item.current_stock == null ? "—" : `${item.current_stock}${item.pkg_unit}`}
                          </div>
                          {isFromMember && item.lead_stock != null && (
                            <div className="ha-home-row-sub">中心 {item.lead_stock}{item.pkg_unit}</div>
                          )}
                        </td>
                        <td className="is-num">
                          <span
                            className={
                              item.status === "待核实"
                                ? "ha-text-amber"
                                : item.status === "处理中"
                                  ? "ha-text-blue"
                                  : "ha-text-muted"
                            }
                            style={{ fontSize: 12.5, whiteSpace: "nowrap" }}
                          >
                            {item.status}
                          </span>
                        </td>
                        <td className="is-num">
                          <button
                            type="button"
                            className="ha-row-action"
                            style={
                              isMemberDispenseOnly && canDispense
                                ? { background: "var(--ha-blue-soft)", color: "var(--ha-blue)" }
                                : undefined
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenShortageItem(item);
                            }}
                          >
                            {isMemberDispenseOnly
                              ? canDispense
                                ? "确认发药"
                                : "查看"
                              : canDispense
                                ? "去办结"
                                : "去核查"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* 独立白卡 2：库存预警与临期提醒 */}
        <section className="ha-card ha-home-card" aria-label="库存预警与临期提醒列表">
          <div className="ha-home-card-head">
            <h2 className="ha-home-card-title">
              <span>库存预警与临期提醒</span>
              <span className="ha-home-section-count tabular-nums">{urgentInventoryCount}</span>
            </h2>
            <button
              type="button"
              className="ha-link-btn"
              style={{ fontSize: 12.5 }}
              onClick={() => onJumpInventory({ viewMode: "analytics" })}
            >
              <span>进入分析看板</span>
              <RightOutlined style={{ fontSize: 10 }} />
            </button>
          </div>

          <div className="ha-home-table-wrap">
            {priorityInventory.length === 0 ? (
              <div className="ha-home-empty">当前库存平稳，暂无紧缺或临期预警</div>
            ) : (
              <table className="ha-home-table">
                <colgroup>
                  <col />
                  <col style={{ width: 118 }} />
                  <col style={{ width: 92 }} />
                  <col style={{ width: 126 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>药品</th>
                    <th className="is-num">现存 / 14天需</th>
                    <th className="is-num">可撑 / 效期</th>
                    <th className="is-num">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {priorityInventory.map((row) => {
                    const isShortageRisk = row.risk_level === "high" || row.risk_level === "medium";
                    return (
                      <tr key={row.id} onClick={() => onOpenInventoryItem(row.id)}>
                        <td>
                          <div className="ha-cell-title">
                            <span className="ha-home-row-name">
                              {row.common_name} {row.spec}
                            </span>
                            {isShortageRisk && <span className="ha-chip ha-chip--amber">低库存</span>}
                            {row.near_expiry && <span className="ha-chip ha-chip--amber">临期</span>}
                            {row.storage_mode === "cold_chain" && <span className="ha-chip">冷链</span>}
                          </div>
                          <div className="ha-home-row-sub">{row.category_l1}</div>
                        </td>
                        <td className="is-num tabular-nums">
                          <div className="ha-home-num">
                            {row.inventory_num} / {row.forecast_14d_qty}{row.pkg_unit}
                          </div>
                          {row.recommended_restock_qty > 0 && (
                            <div className="ha-home-row-sub">建议补 +{row.recommended_restock_qty}</div>
                          )}
                        </td>
                        <td className="is-num tabular-nums">
                          <div
                            className={
                              row.risk_level === "high"
                                ? "ha-text-red"
                                : isShortageRisk
                                  ? "ha-text-amber"
                                  : "ha-home-num"
                            }
                            style={{ fontSize: 12.5, whiteSpace: "nowrap" }}
                          >
                            {row.estimated_cover_days >= 999 ? "充裕" : `可撑 ${row.estimated_cover_days} 天`}
                          </div>
                          <div className={row.near_expiry ? "ha-text-amber" : "ha-home-row-sub"} style={{ fontSize: 11.5 }}>
                            {formatExpiryShort(row)}
                          </div>
                        </td>
                        <td className="is-num">
                          <div className="ha-home-actions">
                            <button
                              type="button"
                              className="ha-row-action"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenInventoryItem(row.id);
                              }}
                            >
                              看走势
                            </button>
                            {isShortageRisk && (
                              <button
                                type="button"
                                className="ha-row-action"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenSurplusFromRow(row);
                                }}
                              >
                                报缺
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {/* ==================== 右侧协同概览白卡 ==================== */}
      <aside className="ha-card" aria-label="医共体协同概览">
        <div className="ha-overview-body">
          <div className="ha-overview-head">
            <span className="ha-overview-label ha-overview-label--home">
              {isLeadReview ? "医共体运转概览" : "本院协同状态"}
            </span>
            <span className="ha-overview-meta">{month}</span>
          </div>

          <div className="ha-hero-metric">
            <span className="ha-hero-num">{patientStats.resolveRate}%</span>
            <span className="ha-hero-unit">缺药满足率</span>
          </div>

          <div className="ha-split-bar" style={{ marginTop: 10 }} aria-label="本月缺药办理进度">
            <div
              className="ha-split-seg ha-split-seg--ok"
              style={{ width: `${Math.min(100, patientStats.resolveRate)}%` }}
            />
            {patientStats.open > 0 && patientStats.total > 0 && (
              <div
                className="ha-split-seg ha-split-seg--procure"
                style={{ width: `${Math.min(100 - patientStats.resolveRate, Math.round((patientStats.open / patientStats.total) * 100))}%` }}
              />
            )}
          </div>

          <div className="ha-hero-substats" style={{ marginTop: 10 }}>
            <span>
              <strong style={{ color: "var(--ha-text)" }}>{patientStats.byStatus["已满足"] || 0}</strong> 已满足
            </span>
            <span className="ha-sep-dot">·</span>
            <span className="ha-text-blue">{patientStats.byStatus["处理中"] || 0} 处理中</span>
            <span className="ha-sep-dot">·</span>
            <span className="ha-text-amber">{patientStats.byStatus["待核实"] || 0} 待核实</span>
          </div>

          <div className="ha-hr" />

          {isLeadReview ? (
            <>
              <div className="ha-section-title">
                <span>医共体各院待办</span>
                <span>点机构直达</span>
              </div>
              <div className="ha-cat-list">
                {patientStats.byOrg.map((o) => (
                  <button
                    key={o.orgId}
                    type="button"
                    className="ha-cat-row"
                    onClick={() => onJumpShortages({ org: o.orgId })}
                  >
                    <span className="ha-cat-left">
                      <span className="ha-cat-name">
                        {o.orgId === orgId ? `${o.deptName}（本院）` : shortOrgLabel(o.deptName)}
                      </span>
                      {o.open > 0 && <span className="ha-cat-warn">{o.open} 待办</span>}
                    </span>
                    <span className="ha-cat-count">{o.total}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="ha-subcard" style={{ marginTop: 0 }}>
              <div className="ha-subcard-head">
                <span className="ha-subcard-title">与中心药房联动</span>
                <span className="ha-chip ha-chip--blue">成员院</span>
              </div>
              <div className="ha-subcard-row">
                <span>审核中心</span>
                <strong style={{ color: "var(--ha-text)" }}>{leadOrgName}中心药房</strong>
              </div>
              <div className="ha-subcard-row">
                <span>待中心审核</span>
                <span className="ha-text-amber tabular-nums">{patientStats.byStatus["待核实"] || 0} 笔</span>
              </div>
              <div className="ha-subcard-row">
                <span>已审待发药</span>
                <span className="ha-text-blue tabular-nums">{patientStats.dispenseReady} 笔</span>
              </div>
            </div>
          )}

          <div className="ha-hr" />

          <div className="ha-section-title">
            <span>未来 14 天备药分流</span>
            <button
              type="button"
              className="ha-esc-btn"
              onClick={() => onJumpInventory({ viewMode: "analytics" })}
            >
              看看板 ›
            </button>
          </div>
          <div
            className="ha-subcard ha-subcard--click"
            style={{ marginTop: 0, padding: "11px 13px" }}
            onClick={() => onJumpInventory({ viewMode: "analytics" })}
          >
            <div className="ha-subcard-row" style={{ marginTop: 0 }}>
              <span style={{ fontWeight: 500, color: "var(--ha-text)" }}>建议备药总量</span>
              <strong className="tabular-nums" style={{ color: "var(--ha-text)" }}>
                {totalRestock > 0 ? `+${totalRestock} 单位` : "库存充裕"}
              </strong>
            </div>
            <div className="ha-split-bar">
              {totalRestock <= 0 ? (
                <div className="ha-split-seg ha-split-seg--ok" style={{ width: "100%" }} />
              ) : (
                <>
                  {transPct > 0 && <div className="ha-split-seg ha-split-seg--transfer" style={{ width: `${transPct}%` }} />}
                  {procPct > 0 && <div className="ha-split-seg ha-split-seg--procure" style={{ width: `${procPct}%` }} />}
                </>
              )}
            </div>
            <div className="ha-split-legend">
              <span>
                <span className="ha-dot-inline" style={{ background: "var(--ha-blue)" }} />
                跨院可调 {totalTransfer}
              </span>
              <span>
                <span className="ha-dot-inline" style={{ background: "var(--ha-amber)" }} />
                需采购 {totalProcure}
              </span>
            </div>
          </div>

          <div className="ha-hr" />

          <div className="ha-section-title">
            <span>院内余缺台账</span>
            <button type="button" className="ha-esc-btn" onClick={() => onJumpShortages({ tab: "surplus" })}>
              查看 ›
            </button>
          </div>
          <div className="ha-hero-substats" style={{ marginTop: 4 }}>
            <span className="ha-text-amber">{surplusStats.shortage} 短缺报缺</span>
            <span className="ha-sep-dot">·</span>
            <span>
              <strong style={{ color: "var(--ha-text)" }}>{surplusStats.overstock}</strong> 积压余量
            </span>
          </div>
        </div>

        <div className="ha-inspector-footer">
          <span>点击任意事项直达办理</span>
          <span className="ha-kbd">⌘K 搜索</span>
        </div>
      </aside>
    </div>
  );
}
