import React, { useMemo, useState } from "react";
import { Empty, Flex, Typography, theme } from "antd";

const { Text } = Typography;

/**
 * 药政看板通用交互式 SVG 多折线趋势图（轻量零外部图表依赖，支持深浅色、面积渐变与悬停读数）
 * - data: [{ label: "2026-09", [seriesKey]: number, _forecast?: boolean, ... }]
 * - series: [{ key, label, color, unit?, area? }]
 */
export function MultiLineTrendChart({
  data = [],
  series = [],
  height = 200,
  valueFormatter,
  yMaxOverride = null,
  yMinOverride = 0,
  emptyText = "暂无趋势数据",
}) {
  const { token } = theme.useToken();
  const [hoverIdx, setHoverIdx] = useState(null);

  const chart = useMemo(() => {
    if (!data.length || !series.length) return null;
    const width = 560;
    const padL = 44;
    const padR = 22;
    const padT = 16;
    const padB = 28;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    let maxV = 10;
    let minV = yMinOverride != null ? yMinOverride : Infinity;
    for (const row of data) {
      for (const s of series) {
        const val = Number(row[s.key]);
        if (!Number.isNaN(val)) {
          maxV = Math.max(maxV, val);
          minV = Math.min(minV, val);
        }
      }
    }
    if (minV === Infinity) minV = 0;
    if (yMinOverride != null) minV = yMinOverride;

    let yMax = yMaxOverride != null ? yMaxOverride : maxV * 1.16;
    if (yMax <= minV) yMax = minV + 10;
    const span = yMax - minV;
    const niceStep = span <= 20 ? 5 : span <= 100 ? 25 : span <= 500 ? 100 : Math.pow(10, Math.floor(Math.log10(span))) / 2;
    if (yMaxOverride == null) {
      yMax = Math.ceil(yMax / niceStep) * niceStep;
    }

    const xAt = (i) => (data.length === 1 ? padL + plotW / 2 : padL + (i / (data.length - 1)) * plotW);
    const yAt = (v) => padT + plotH - ((Math.max(minV, Number(v) || 0) - minV) / Math.max(1e-6, yMax - minV)) * plotH;

    const midTick = Math.round((minV + yMax) / 2);
    const yTicks = [Math.round(minV), midTick, Math.round(yMax)];

    const builtSeries = series.map((s) => {
      const pts = data.map((row, idx) => ({
        idx,
        x: xAt(idx),
        y: yAt(row[s.key]),
        val: Number(row[s.key]) || 0,
        isForecast: Boolean(row._forecast),
      }));

      // 将实测点与末尾预测段分开，预测段以虚线呈现
      const solidPts = pts.filter((p) => !p.isForecast);
      const solidPath = solidPts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
      const forecastStart = solidPts.length > 0 ? solidPts[solidPts.length - 1] : null;
      const forecastPts = pts.filter((p) => p.isForecast);
      const dashedPath =
        forecastStart && forecastPts.length > 0
          ? [forecastStart, ...forecastPts]
              .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
              .join(" ")
          : "";
      const areaPath =
        s.area && solidPts.length >= 2
          ? `${solidPath} L${solidPts[solidPts.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${solidPts[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
          : "";

      return { ...s, pts, solidPath, dashedPath, areaPath };
    });

    return { width, height, padL, padR, padT, padB, plotW, plotH, xAt, yAt, yTicks, builtSeries };
  }, [data, series, height, yMaxOverride, yMinOverride]);

  if (!chart) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />;
  }

  const activeIdx = hoverIdx !== null && hoverIdx < data.length ? hoverIdx : data.length - 1;
  const activeRow = data[activeIdx] || {};
  const gridColor = token.colorBorderSecondary;
  const tickColor = token.colorTextTertiary;
  const fmt = (val, s) => (valueFormatter ? valueFormatter(val, s) : `${val}${s.unit || ""}`);

  return (
    <div onMouseLeave={() => setHoverIdx(null)}>
      <Flex justify="space-between" align="center" wrap="wrap" gap={8} style={{ marginBottom: 8 }}>
        <div className="wb-chart-legend">
          {series.map((s) => (
            <span key={s.key} className="wb-chart-legend-item">
              <span className="wb-chart-legend-dot" style={{ background: s.color }} />
              <span>{s.label}</span>
              <strong className="tabular-nums" style={{ color: token.colorText }}>
                {fmt(activeRow[s.key] ?? 0, s)}
              </strong>
            </span>
          ))}
        </div>
        <Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>
          {activeRow.label}
          {activeRow._forecast ? "（预测）" : ""}
        </Text>
      </Flex>

      <svg
        viewBox={`0 0 ${chart.width} ${chart.height}`}
        style={{ width: "100%", height: "auto", display: "block", overflow: "visible" }}
        role="img"
        aria-label="趋势折线图"
      >
        <defs>
          {chart.builtSeries.map(
            (s) =>
              s.area && (
                <linearGradient key={s.key} id={`wbGrad_${s.key}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={s.color} stopOpacity="0.18" />
                  <stop offset="100%" stopColor={s.color} stopOpacity="0" />
                </linearGradient>
              )
          )}
        </defs>

        {chart.yTicks.map((tv) => {
          const y = chart.yAt(tv);
          return (
            <g key={tv}>
              <line
                x1={chart.padL}
                x2={chart.width - chart.padR}
                y1={y}
                y2={y}
                stroke={gridColor}
                strokeWidth="1"
              />
              <text
                x={chart.padL - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10.5"
                fill={tickColor}
                className="tabular-nums"
              >
                {tv}
              </text>
            </g>
          );
        })}

        <line
          x1={chart.xAt(activeIdx)}
          x2={chart.xAt(activeIdx)}
          y1={chart.padT}
          y2={chart.padT + chart.plotH}
          stroke={gridColor}
          strokeWidth="1.2"
          strokeDasharray="3 3"
        />

        {chart.builtSeries.map((s) => (
          <g key={s.key} style={{ opacity: s.dimmed ? 0.24 : 1, transition: "opacity 0.16s ease" }}>
            {s.areaPath && <path d={s.areaPath} fill={`url(#wbGrad_${s.key})`} />}
            {s.solidPath && (
              <path
                d={s.solidPath}
                fill="none"
                stroke={s.color}
                strokeWidth={s.dimmed ? 1.6 : s.strokeWidth || 2.3}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
            {s.dashedPath && (
              <path
                d={s.dashedPath}
                fill="none"
                stroke={s.color}
                strokeWidth={s.dimmed ? 1.4 : 2}
                strokeDasharray="5 4"
                strokeLinecap="round"
              />
            )}
            {s.pts.map((p) => {
              const isAct = p.idx === activeIdx;
              return (
                <circle
                  key={p.idx}
                  cx={p.x}
                  cy={p.y}
                  r={isAct ? 4.5 : 3}
                  fill={p.isForecast ? token.colorBgContainer : s.color}
                  stroke={p.isForecast ? s.color : token.colorBgContainer}
                  strokeWidth={isAct ? 2 : 1.5}
                />
              );
            })}
          </g>
        ))}

        {data.map((row, idx) => {
          const x = chart.xAt(idx);
          const step = chart.plotW / Math.max(1, data.length - 1);
          const rx = idx === 0 ? chart.padL - 10 : x - step / 2;
          const rw = idx === 0 || idx === data.length - 1 ? step / 2 + 10 : step;
          return (
            <g key={row.label || idx}>
              <text
                x={x}
                y={chart.height - 6}
                textAnchor={idx === 0 ? "start" : idx === data.length - 1 ? "end" : "middle"}
                fontSize="11"
                fontWeight={idx === activeIdx ? 600 : 400}
                fill={idx === activeIdx ? token.colorText : tickColor}
                className="tabular-nums"
              >
                {row.label}
                {row._forecast ? "预测" : ""}
              </text>
              <rect
                x={rx}
                y={chart.padT}
                width={Math.max(20, rw)}
                height={chart.plotH}
                fill="transparent"
                style={{ cursor: "pointer" }}
                onMouseEnter={() => setHoverIdx(idx)}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * 水平比例堆叠条 + 清晰图例读数（用于风险级别、双轨拦截来源、库存结构等）
 */
export function StackedCompositionBar({ segments = [], totalLabel = "" }) {
  const { token } = theme.useToken();
  const total = segments.reduce((s, item) => s + (Number(item.value) || 0), 0);
  if (total <= 0) {
    return <Text type="secondary" style={{ fontSize: 12 }}>暂无构成数据</Text>;
  }

  return (
    <div>
      <div className="wb-stack-track" role="img" aria-label={totalLabel || "结构分布条"}>
        {segments
          .filter((s) => (Number(s.value) || 0) > 0)
          .map((s) => {
            const pct = Math.max(4, (Number(s.value) / total) * 100);
            return (
              <div
                key={s.key || s.label}
                className="wb-stack-seg"
                style={{ width: `${pct}%`, background: s.color }}
                title={`${s.label}：${s.value}${s.unit || ""}（${Math.round((s.value / total) * 100)}%）`}
              />
            );
          })}
      </div>
      <Flex gap={14} wrap="wrap" style={{ marginTop: 10 }}>
        {segments.map((s) => {
          const pct = Math.round(((Number(s.value) || 0) / total) * 100);
          return (
            <Flex key={s.key || s.label} align="center" gap={6} style={{ fontSize: 12.5 }}>
              <span className="wb-chart-legend-dot" style={{ background: s.color }} />
              <span style={{ color: token.colorTextSecondary }}>{s.label}</span>
              <Text strong className="tabular-nums">
                {s.value}
                {s.unit || ""}
              </Text>
              {s.unit !== "%" && (
                <Text type="secondary" className="tabular-nums" style={{ fontSize: 11.5 }}>
                  {pct}%
                </Text>
              )}
            </Flex>
          );
        })}
      </Flex>
    </div>
  );
}

/**
 * 统一的卡片标题（左侧浅色圆角语义图标徽章 + 简洁标题文字）
 */
export function SectionTitle({ icon, tone = "blue", children }) {
  return (
    <span className="wb-card-title">
      {icon && (
        <span className={`wb-card-title-icon is-${tone}`} aria-hidden="true">
          {icon}
        </span>
      )}
      <span>{children}</span>
    </span>
  );
}

/**
 * 警示红目标基准线图例标签
 */
export function TargetLegend({ text }) {
  return (
    <span className="wb-target-legend">
      <span className="wb-target-legend-tick" aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}

/**
 * 带可选国家目标基准线的进度条
 */
export function TargetBar({ value = 0, max = 100, target = null, tone = "blue" }) {
  const pct = Math.max(0, Math.min(100, (Number(value) / Math.max(1e-6, max)) * 100));
  const targetPct = target != null ? Math.max(0, Math.min(100, (Number(target) / Math.max(1e-6, max)) * 100)) : null;

  return (
    <div className="wb-bar-track">
      <div className={`wb-bar-fill is-${tone}`} style={{ width: `${Math.max(value > 0 ? 3 : 0, pct)}%` }} />
      {targetPct != null && (
        <span
          className="wb-bar-target-mark"
          style={{ left: `calc(${targetPct}% - 1px)` }}
          title={`目标基准线：${target}%`}
        />
      )}
    </div>
  );
}
