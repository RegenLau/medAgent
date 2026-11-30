import React, { useMemo, useState } from "react";

/**
 * 14 天库存消耗与备药推演轻量 SVG 折线图。
 * 专为右侧 340–390px 详情卡设计：无 canvas 缩放抖动、支持悬停逐日读数。
 */
export default function ProjectionSparkChart({ points = [], unit = "盒", isDark = false }) {
  const [hoverIdx, setHoverIdx] = useState(null);

  const layout = useMemo(() => {
    if (!points || points.length < 2) return null;
    const width = 304;
    const height = 138;
    const padL = 32;
    const padR = 10;
    const padT = 10;
    const padB = 22;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    let maxVal = 10;
    for (const p of points) {
      maxVal = Math.max(maxVal, Number(p.planned_stock) || 0, Number(p.no_action_stock) || 0, Number(p.threshold) || 0);
    }
    const yMax = Math.ceil(maxVal * 1.12);

    const xAt = (i) => padL + (i / (points.length - 1)) * plotW;
    const yAt = (v) => padT + plotH - (Math.max(0, Number(v) || 0) / yMax) * plotH;

    const planPath = points
      .map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(p.planned_stock).toFixed(1)}`)
      .join(" ");
    const planArea = `${planPath} L${xAt(points.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

    const noActPath = points
      .map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(p.no_action_stock).toFixed(1)}`)
      .join(" ");

    const threshVal = Number(points[0]?.threshold) || 0;
    const threshY = yAt(threshVal);

    const yTicks = [0, Math.round(yMax / 2), yMax];
    const midIdx = Math.floor((points.length - 1) / 2);
    const xTicks = [0, midIdx, points.length - 1];

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      yMax,
      xAt,
      yAt,
      planPath,
      planArea,
      noActPath,
      threshVal,
      threshY,
      yTicks,
      xTicks,
    };
  }, [points]);

  if (!layout) {
    return <div className="ha-text-muted" style={{ fontSize: 12, padding: "12px 0" }}>暂无 14 天走势数据</div>;
  }

  const activePoint = hoverIdx !== null ? points[hoverIdx] : points[points.length - 1];
  const activeIdx = hoverIdx !== null ? hoverIdx : points.length - 1;
  const planColor = isDark ? "#2997ff" : "#0071e3";
  const noActColor = isDark ? "#f87171" : "#dc2626";
  const gridColor = isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.07)";
  const tickColor = isDark ? "#6e7585" : "#8b92a2";

  return (
    <div className="ha-chart-wrap" onMouseLeave={() => setHoverIdx(null)}>
      <div className="ha-chart-readout">
        <span>
          {hoverIdx !== null ? `${activePoint.date}（第 ${activePoint.day} 天）` : `第 14 天结余（${activePoint.date}）`}
        </span>
        <span>
          <strong style={{ color: planColor }}>方案 {Math.round(activePoint.planned_stock)}</strong>
          {" · "}
          <span style={{ color: noActColor }}>不补 {Math.round(activePoint.no_action_stock)}</span>
          {` ${unit}`}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        style={{ width: "100%", height: "auto", display: "block", overflow: "visible" }}
        role="img"
        aria-label="未来 14 天库存消耗与补货推演折线图"
      >
        <defs>
          <linearGradient id="haPlanFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={planColor} stopOpacity={isDark ? "0.22" : "0.14"} />
            <stop offset="100%" stopColor={planColor} stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* 水平网格与 Y 轴刻度 */}
        {layout.yTicks.map((tv) => {
          const y = layout.yAt(tv);
          return (
            <g key={tv}>
              <line
                x1={layout.padL}
                x2={layout.width - layout.padR}
                y1={y}
                y2={y}
                stroke={gridColor}
                strokeWidth="1"
              />
              <text
                x={layout.padL - 6}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill={tickColor}
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {tv}
              </text>
            </g>
          );
        })}

        {/* 预警阈值虚线 */}
        {layout.threshVal > 0 && (
          <line
            x1={layout.padL}
            x2={layout.width - layout.padR}
            y1={layout.threshY}
            y2={layout.threshY}
            stroke={tickColor}
            strokeWidth="1.2"
            strokeDasharray="2.5 3"
          />
        )}

        {/* 调剂+补货方案填充与实线 */}
        <path d={layout.planArea} fill="url(#haPlanFill)" />
        <path d={layout.noActPath} fill="none" stroke={noActColor} strokeWidth="1.8" strokeDasharray="4 3" />
        <path d={layout.planPath} fill="none" stroke={planColor} strokeWidth="2.1" strokeLinejoin="round" />

        {/* 悬停垂线与高亮点 */}
        {hoverIdx !== null && (
          <line
            x1={layout.xAt(activeIdx)}
            x2={layout.xAt(activeIdx)}
            y1={layout.padT}
            y2={layout.padT + layout.plotH}
            stroke={gridColor}
            strokeWidth="1.2"
          />
        )}
        <circle
          cx={layout.xAt(activeIdx)}
          cy={layout.yAt(activePoint.no_action_stock)}
          r="3"
          fill={noActColor}
        />
        <circle
          cx={layout.xAt(activeIdx)}
          cy={layout.yAt(activePoint.planned_stock)}
          r="3.5"
          fill={planColor}
          stroke={isDark ? "#1c1e23" : "#ffffff"}
          strokeWidth="1.5"
        />

        {/* X 轴日期刻度 */}
        {layout.xTicks.map((idx) => (
          <text
            key={idx}
            x={layout.xAt(idx)}
            y={layout.height - 5}
            textAnchor={idx === 0 ? "start" : idx === points.length - 1 ? "end" : "middle"}
            fontSize="10"
            fill={tickColor}
            style={{ fontVariantNumeric: "tabular-nums" }}
          >
            {points[idx]?.date}
          </text>
        ))}

        {/* 隐形悬停热区 */}
        {points.map((p, idx) => {
          const step = layout.plotW / Math.max(1, points.length - 1);
          const rx = Math.max(layout.padL, layout.xAt(idx) - step / 2);
          const rw = idx === 0 || idx === points.length - 1 ? step / 2 : step;
          return (
            <rect
              key={p.day}
              x={rx}
              y={layout.padT}
              width={rw}
              height={layout.plotH}
              fill="transparent"
              style={{ cursor: "crosshair" }}
              onMouseEnter={() => setHoverIdx(idx)}
            />
          );
        })}
      </svg>

      <div className="ha-chart-legend">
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
          预警线 ({layout.threshVal})
        </span>
      </div>
    </div>
  );
}
