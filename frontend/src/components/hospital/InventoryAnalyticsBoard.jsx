import React, { useMemo, useState } from "react";

/**
 * 智能库管 · 全院趋势分析看板（内置于左侧白卡「分析看板」视图）。
 * 100% 基于 /api/inventory 实时数据与情景推演结果渲染，无重型第三方图表包依赖。
 */
export default function InventoryAnalyticsBoard({
  items = [],
  summary = null,
  isSimulated = false,
  surgePct = 0,
  isDark = false,
  selectedInvId = null,
  onSelectDrug,
  onFilterCategory,
  onFilterExpiry,
}) {
  const [hoverDay, setHoverDay] = useState(null);

  // 1. 聚合全院 14 天每日库存结余（按建议方案 vs 不新增备药 vs 预警阈值合计）
  const aggCurve = useMemo(() => {
    if (!items.length) return null;
    const byDay = new Map();
    for (const row of items) {
      const pts = row.projection_14d || [];
      for (const p of pts) {
        const cur = byDay.get(p.day) || {
          day: p.day,
          date: p.date,
          planned: 0,
          noAction: 0,
          threshold: 0,
        };
        cur.planned += Number(p.planned_stock) || 0;
        cur.noAction += Number(p.no_action_stock) || 0;
        cur.threshold += Number(p.threshold) || 0;
        byDay.set(p.day, cur);
      }
    }
    const points = Array.from(byDay.values()).sort((a, b) => a.day - b.day);
    if (points.length < 2) return null;

    const width = 620;
    const height = 172;
    const padL = 46;
    const padR = 16;
    const padT = 12;
    const padB = 24;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    let maxVal = 100;
    for (const p of points) {
      maxVal = Math.max(maxVal, p.planned, p.noAction, p.threshold);
    }
    const yMax = Math.ceil((maxVal * 1.1) / 50) * 50;

    const xAt = (i) => padL + (i / (points.length - 1)) * plotW;
    const yAt = (v) => padT + plotH - (Math.max(0, v) / yMax) * plotH;

    const planPath = points.map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(p.planned).toFixed(1)}`).join(" ");
    const planArea = `${planPath} L${xAt(points.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
    const noActPath = points.map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(p.noAction).toFixed(1)}`).join(" ");
    const threshY = yAt(points[0].threshold);

    const yTicks = [0, Math.round(yMax / 2), yMax];
    const xTicks = [0, 3, 7, 10, points.length - 1].filter((i) => i < points.length);

    return {
      points,
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      xAt,
      yAt,
      planPath,
      planArea,
      noActPath,
      threshY,
      threshVal: Math.round(points[0].threshold),
      yTicks,
      xTicks,
    };
  }, [items]);

  // 2. 四档效期结构分桶
  const expiryBuckets = useMemo(() => {
    const defs = [
      { key: "near", label: "≤90天", sub: "临期", tone: "amber", count: 0, filterable: true },
      { key: "half", label: "3–6月", sub: "关注", tone: "blue", count: 0, filterable: false },
      { key: "year", label: "6–12月", sub: "正常", tone: "slate", count: 0, filterable: false },
      { key: "long", label: "1年以上", sub: "充裕", tone: "muted", count: 0, filterable: false },
    ];
    for (const r of items) {
      const days = Number(r.expiry_days_left);
      if (Number.isNaN(days) || days <= 90 || r.near_expiry) defs[0].count += 1;
      else if (days <= 180) defs[1].count += 1;
      else if (days <= 365) defs[2].count += 1;
      else defs[3].count += 1;
    }
    const maxCount = Math.max(1, ...defs.map((d) => d.count));
    return defs.map((d) => ({ ...d, pct: Math.round((d.count / Math.max(1, items.length)) * 100), barPct: Math.round((d.count / maxCount) * 100) }));
  }, [items]);

  // 3. 治疗大类 14 天预测需求排行
  const categoryDemand = useMemo(() => {
    const map = new Map();
    for (const r of items) {
      const name = r.category_l1 || "其他";
      const cur = map.get(name) || { name, forecast: 0, restock: 0, low: 0, count: 0 };
      cur.forecast += Number(r.forecast_14d_qty) || 0;
      cur.restock += Number(r.recommended_restock_qty) || 0;
      if (r.risk_level === "high" || r.risk_level === "medium") cur.low += 1;
      cur.count += 1;
      map.set(name, cur);
    }
    const list = Array.from(map.values())
      .sort((a, b) => b.forecast - a.forecast)
      .slice(0, 6);
    const maxF = Math.max(1, ...list.map((c) => c.forecast));
    return list.map((c) => ({ ...c, barPct: Math.max(8, Math.round((c.forecast / maxF) * 100)) }));
  }, [items]);

  // 4. 重点关注清单（预计可撑天数最短的前 5 个品规）
  const watchList = useMemo(
    () => [...items].sort((a, b) => (a.estimated_cover_days ?? 999) - (b.estimated_cover_days ?? 999)).slice(0, 5),
    [items]
  );

  const metrics = useMemo(() => {
    const totalForecast = summary?.total_forecast_14d_qty ?? items.reduce((s, r) => s + (r.forecast_14d_qty || 0), 0);
    const baseForecast = items.reduce((s, r) => s + (r.baseline_forecast_14d_qty || r.forecast_14d_qty || 0), 0);
    const totalDaily = items.reduce((s, r) => s + (Number(r.daily_demand) || 0), 0);
    const totalRestock = summary?.total_restock_qty ?? items.reduce((s, r) => s + (r.recommended_restock_qty || 0), 0);
    const restockVarieties = summary?.restock_variety_count ?? items.filter((r) => (r.recommended_restock_qty || 0) > 0).length;
    const totalTransfer = summary?.total_transfer_cover_qty ?? items.reduce((s, r) => s + (r.transfer_cover_qty || 0), 0);
    const totalProcure = summary?.total_net_procure_qty ?? items.reduce((s, r) => s + (r.net_procure_qty || 0), 0);
    const transferRate = totalRestock > 0 ? Math.round((totalTransfer / totalRestock) * 100) : 0;
    const coldChainCount = items.filter((r) => r.storage_mode === "cold_chain").length;
    const nearCount = items.filter((r) => r.near_expiry).length;
    const deltaForecastPct = baseForecast > 0 ? Math.round(((totalForecast - baseForecast) / baseForecast) * 100) : 0;
    return {
      totalForecast,
      deltaForecastPct,
      totalDaily: Number(totalDaily.toFixed(1)),
      totalRestock,
      restockVarieties,
      totalTransfer,
      transferRate,
      totalProcure,
      coldChainCount,
      nearCount,
    };
  }, [items, summary]);

  const planColor = isDark ? "#2997ff" : "#0071e3";
  const noActColor = isDark ? "#f87171" : "#dc2626";
  const gridColor = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.07)";
  const tickColor = isDark ? "#6e7585" : "#8b92a2";

  const activePt = aggCurve ? aggCurve.points[hoverDay ?? aggCurve.points.length - 1] : null;
  const activeIdx = aggCurve ? (hoverDay ?? aggCurve.points.length - 1) : 0;

  return (
    <div className="ha-board-scroll">
      {/* 顶部 4 枚精炼决策指标卡 */}
      <div className="ha-board-kpis">
        <div className="ha-board-kpi">
          <div className="ha-board-kpi-label">14天预测总消耗</div>
          <div className="ha-board-kpi-val tabular-nums">
            {metrics.totalForecast.toLocaleString()}
            <span className="ha-board-kpi-unit">单位</span>
          </div>
          <div className="ha-board-kpi-sub tabular-nums">
            {isSimulated && metrics.deltaForecastPct > 0 ? (
              <span className="ha-text-amber">较基线 +{metrics.deltaForecastPct}%</span>
            ) : (
              <span>日均耗 {metrics.totalDaily} 单位</span>
            )}
          </div>
        </div>

        <div className="ha-board-kpi">
          <div className="ha-board-kpi-label">建议备药总量</div>
          <div className="ha-board-kpi-val tabular-nums">
            +{metrics.totalRestock.toLocaleString()}
            <span className="ha-board-kpi-unit">单位</span>
          </div>
          <div className="ha-board-kpi-sub tabular-nums">涉及 {metrics.restockVarieties} 个待补品规</div>
        </div>

        <div className="ha-board-kpi">
          <div className="ha-board-kpi-label">跨院余量可调覆盖</div>
          <div className="ha-board-kpi-val tabular-nums">
            {metrics.totalTransfer.toLocaleString()}
            <span className="ha-board-kpi-unit">单位</span>
          </div>
          <div className="ha-board-kpi-sub tabular-nums">占备药缺口 {metrics.transferRate}%</div>
        </div>

        <div className="ha-board-kpi">
          <div className="ha-board-kpi-label">净采购缺口</div>
          <div className={`ha-board-kpi-val tabular-nums ${metrics.totalProcure > 0 ? "ha-text-amber" : ""}`}>
            {metrics.totalProcure.toLocaleString()}
            <span className="ha-board-kpi-unit">单位</span>
          </div>
          <div className="ha-board-kpi-sub tabular-nums">
            临期 {metrics.nearCount} 种 · 冷链 {metrics.coldChainCount} 种
          </div>
        </div>
      </div>

      {/* 主图 A：全院 14 天总库存耗尽与备药对比曲线 */}
      {aggCurve && (
        <div className="ha-board-panel" onMouseLeave={() => setHoverDay(null)}>
          <div className="ha-board-panel-head">
            <div>
              <div className="ha-board-panel-title">全院 14 天总库存消耗与补货推演</div>
              <div className="ha-board-panel-sub">
                {hoverDay !== null ? `${activePt.date}（第 ${activePt.day} 天）` : `截至第 14 天（${activePt.date}）`}
                {" · "}
                <strong style={{ color: planColor }}>方案结余 {Math.round(activePt.planned).toLocaleString()}</strong>
                {" · "}
                <span style={{ color: noActColor }}>不补结余 {Math.round(activePt.noAction).toLocaleString()}</span>
                {Math.round(activePt.planned - activePt.noAction) > 0 && (
                  <span className="ha-text-green">
                    {" "}
                    （净增保障 +{Math.round(activePt.planned - activePt.noAction).toLocaleString()}）
                  </span>
                )}
              </div>
            </div>
            <div className="ha-chart-legend" style={{ marginTop: 0 }}>
              <span className="ha-chart-legend-item">
                <span className="ha-legend-line ha-legend-line--plan" />
                调剂+补货
              </span>
              <span className="ha-chart-legend-item">
                <span className="ha-legend-line ha-legend-line--noact" />
                不新增备药
              </span>
              <span className="ha-chart-legend-item">
                <span className="ha-legend-line ha-legend-line--thresh" />
                预警合计 ({aggCurve.threshVal})
              </span>
            </div>
          </div>

          <svg
            viewBox={`0 0 ${aggCurve.width} ${aggCurve.height}`}
            style={{ width: "100%", height: "auto", display: "block", overflow: "visible", marginTop: 8 }}
            role="img"
            aria-label="全院 14 天总库存耗尽与补货推演汇总图"
          >
            <defs>
              <linearGradient id="haAggFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={planColor} stopOpacity={isDark ? "0.2" : "0.13"} />
                <stop offset="100%" stopColor={planColor} stopOpacity="0" />
              </linearGradient>
            </defs>

            {aggCurve.yTicks.map((tv) => {
              const y = aggCurve.yAt(tv);
              return (
                <g key={tv}>
                  <line x1={aggCurve.padL} x2={aggCurve.width - aggCurve.padR} y1={y} y2={y} stroke={gridColor} strokeWidth="1" />
                  <text x={aggCurve.padL - 8} y={y + 3.5} textAnchor="end" fontSize="10.5" fill={tickColor} className="tabular-nums">
                    {tv}
                  </text>
                </g>
              );
            })}

            <line
              x1={aggCurve.padL}
              x2={aggCurve.width - aggCurve.padR}
              y1={aggCurve.threshY}
              y2={aggCurve.threshY}
              stroke={tickColor}
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />

            <path d={aggCurve.planArea} fill="url(#haAggFill)" />
            <path d={aggCurve.noActPath} fill="none" stroke={noActColor} strokeWidth="1.9" strokeDasharray="5 3" />
            <path d={aggCurve.planPath} fill="none" stroke={planColor} strokeWidth="2.2" strokeLinejoin="round" />

            {hoverDay !== null && (
              <line
                x1={aggCurve.xAt(activeIdx)}
                x2={aggCurve.xAt(activeIdx)}
                y1={aggCurve.padT}
                y2={aggCurve.padT + aggCurve.plotH}
                stroke={gridColor}
                strokeWidth="1.2"
              />
            )}
            <circle cx={aggCurve.xAt(activeIdx)} cy={aggCurve.yAt(activePt.noAction)} r="3.2" fill={noActColor} />
            <circle
              cx={aggCurve.xAt(activeIdx)}
              cy={aggCurve.yAt(activePt.planned)}
              r="3.8"
              fill={planColor}
              stroke={isDark ? "#1c1e23" : "#ffffff"}
              strokeWidth="1.6"
            />

            {aggCurve.xTicks.map((idx) => (
              <text
                key={idx}
                x={aggCurve.xAt(idx)}
                y={aggCurve.height - 5}
                textAnchor={idx === 0 ? "start" : idx === aggCurve.points.length - 1 ? "end" : "middle"}
                fontSize="10.5"
                fill={tickColor}
                className="tabular-nums"
              >
                {aggCurve.points[idx]?.date}
              </text>
            ))}

            {aggCurve.points.map((p, idx) => {
              const step = aggCurve.plotW / Math.max(1, aggCurve.points.length - 1);
              const rx = Math.max(aggCurve.padL, aggCurve.xAt(idx) - step / 2);
              const rw = idx === 0 || idx === aggCurve.points.length - 1 ? step / 2 : step;
              return (
                <rect
                  key={p.day}
                  x={rx}
                  y={aggCurve.padT}
                  width={rw}
                  height={aggCurve.plotH}
                  fill="transparent"
                  style={{ cursor: "crosshair" }}
                  onMouseEnter={() => setHoverDay(idx)}
                />
              );
            })}
          </svg>
        </div>
      )}

      {/* 双列分析：治疗大类 14 天消耗排行 + 效期结构分布 */}
      <div className="ha-board-grid-2">
        <div className="ha-board-panel">
          <div className="ha-board-panel-head">
            <div className="ha-board-panel-title">治疗大类 14 天预测消耗</div>
            <span className="ha-board-panel-sub">点击切至明细</span>
          </div>
          <div className="ha-hbar-list">
            {categoryDemand.map((cat) => (
              <button
                key={cat.name}
                type="button"
                className="ha-hbar-row"
                onClick={() => onFilterCategory?.(cat.name)}
              >
                <div className="ha-hbar-top">
                  <span className="ha-hbar-name">
                    {cat.name}
                    {cat.restock > 0 && <span className="ha-cat-warn" style={{ marginLeft: 6 }}>需补 +{cat.restock}</span>}
                  </span>
                  <span className="ha-hbar-val tabular-nums">{cat.forecast}</span>
                </div>
                <div className="ha-hbar-track">
                  <div
                    className={`ha-hbar-fill ${cat.low > 0 ? "is-amber" : "is-blue"}`}
                    style={{ width: `${cat.barPct}%` }}
                  />
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="ha-board-panel">
          <div className="ha-board-panel-head">
            <div className="ha-board-panel-title">在库药品效期结构</div>
            <span className="ha-board-panel-sub">共 {items.length} 种</span>
          </div>
          <div className="ha-expiry-bars">
            {expiryBuckets.map((b) => (
              <button
                key={b.key}
                type="button"
                className={`ha-expiry-col ${b.filterable ? "is-clickable" : ""}`}
                onClick={() => b.filterable && onFilterExpiry?.()}
                disabled={!b.filterable}
                title={b.filterable ? "点击在明细表筛选临期药品" : `${b.label}：${b.count} 种`}
              >
                <div className="ha-expiry-count tabular-nums">{b.count}</div>
                <div className="ha-expiry-track">
                  <div
                    className={`ha-expiry-fill is-${b.tone}`}
                    style={{ height: `${Math.max(b.count > 0 ? 14 : 4, b.barPct)}%` }}
                  />
                </div>
                <div className="ha-expiry-label">{b.label}</div>
                <div className="ha-expiry-sub">{b.sub}</div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 底部：优先关注清单（点击直达右侧单品 14 天走势） */}
      <div className="ha-board-panel">
        <div className="ha-board-panel-head">
          <div className="ha-board-panel-title">优先关注品规（按预计可撑天数排序）</div>
          <span className="ha-board-panel-sub">点击右侧查看单品 14 天曲线</span>
        </div>
        <div className="ha-watch-list">
          {watchList.map((row) => {
            const selected = selectedInvId === row.id;
            return (
              <button
                key={row.id}
                type="button"
                className={`ha-watch-row ${selected ? "is-selected" : ""}`}
                onClick={() => onSelectDrug?.(row.id)}
              >
                <div className="ha-watch-left">
                  <span className="ha-cell-name" style={{ fontSize: 13 }}>
                    {row.common_name} {row.spec}
                  </span>
                  <span className="ha-text-muted" style={{ fontSize: 11.5 }}>
                    {row.category_l1} · 现存 {row.inventory_num}{row.pkg_unit}
                  </span>
                </div>
                <div className="ha-watch-right tabular-nums">
                  <span
                    className={
                      row.risk_level === "high"
                        ? "ha-text-red"
                        : row.risk_level === "medium"
                          ? "ha-text-amber"
                          : "ha-text-muted"
                    }
                    style={{ fontSize: 12.5 }}
                  >
                    {row.estimated_cover_days >= 999 ? "充裕" : `剩 ${row.estimated_cover_days} 天`}
                  </span>
                  <span className="ha-watch-restock">
                    {row.recommended_restock_qty > 0 ? `补 +${row.recommended_restock_qty}` : "暂无需补"}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
