import React from "react";
import { Flex, Typography, theme } from "antd";
import { BarChartOutlined, LineChartOutlined, PieChartOutlined } from "@ant-design/icons";
import { MultiLineTrendChart, StackedCompositionBar, TargetBar } from "./commission/CommissionCharts";

const { Text } = Typography;

function ThresholdTrack({ value = 0, max = 100, color = "#0071e3", thresholds = [] }) {
  const safeMax = Math.max(1, Number(max) || 100);
  const pct = Math.max(0, Math.min(100, (Number(value) / safeMax) * 100));

  return (
    <div className="wb-chat-bar-track">
      <div
        className="wb-chat-bar-fill"
        style={{ width: `${pct}%`, background: color }}
      />
      {(thresholds || []).map((th) => {
        const tPct = Math.max(0, Math.min(100, (Number(th.value) / safeMax) * 100));
        return (
          <span
            key={`${th.label}-${th.value}`}
            className="wb-chat-bar-mark"
            style={{ left: `${tPct}%`, background: th.color || "#dc2626" }}
            title={th.label || String(th.value)}
          />
        );
      })}
    </div>
  );
}

function ReportBarChart({ chart }) {
  const { token } = theme.useToken();
  const items = chart.items || [];
  const thresholds = chart.thresholds || [];
  const maxVal = chart.max || Math.max(1, ...items.map((it) => Number(it.value) || 0));

  return (
    <div className="wb-chat-bar-list">
      {thresholds.length > 0 && (
        <Flex gap={12} wrap="wrap" style={{ marginBottom: 4 }}>
          {thresholds.map((th) => (
            <span key={th.label} className="wb-chat-mini-legend">
              <span className="wb-chat-mini-tick" style={{ background: th.color || "#dc2626" }} />
              <span>{th.label}</span>
            </span>
          ))}
        </Flex>
      )}
      {items.map((it, idx) => (
        <div key={`${it.label}-${idx}`} className="wb-chat-bar-item">
          <div className="wb-chat-bar-head">
            <span className="wb-chat-bar-label" title={it.label}>
              {it.label}
            </span>
            <span className="wb-chat-bar-val tabular-nums" style={{ color: it.color || token.colorText }}>
              {it.display || `${it.value}${chart.unit || ""}`}
            </span>
          </div>
          <ThresholdTrack value={it.value} max={maxVal} color={it.color || "#0071e3"} thresholds={thresholds} />
          {it.sub && <div className="wb-chat-bar-sub">{it.sub}</div>}
        </div>
      ))}
    </div>
  );
}

function ReportGroupedBarChart({ chart }) {
  const { token } = theme.useToken();
  const items = chart.items || [];
  const series = chart.series || [
    { key: "a", label: "指标A", color: "#059669" },
    { key: "b", label: "指标B", color: "#0071e3" },
  ];
  const sA = series[0];
  const sB = series[1];
  const maxVal = chart.max || 100;
  const unit = chart.unit || "";

  return (
    <div className="wb-chat-bar-list">
      <Flex justify="space-between" align="center" wrap="wrap" gap={8} style={{ marginBottom: 4 }}>
        <Flex gap={12} wrap="wrap">
          {series.map((s) => (
            <span key={s.key} className="wb-chat-mini-legend">
              <span className="wb-chart-legend-dot" style={{ background: s.color }} />
              <span>{s.label}</span>
            </span>
          ))}
        </Flex>
        <span className="wb-chat-mini-legend">
          <span className="wb-chat-mini-tick" style={{ background: "#dc2626" }} />
          <span>考核目标线</span>
        </span>
      </Flex>

      {items.map((it, idx) => {
        const valA = Number(it[sA.key]) || 0;
        const valB = Number(it[sB.key]) || 0;
        return (
          <div key={`${it.label}-${idx}`} className="wb-chat-bar-item">
            <div className="wb-chat-bar-head">
              <span className="wb-chat-bar-label" title={it.label}>
                {it.short_label || it.label}
              </span>
              <span className="wb-chat-grouped-vals tabular-nums">
                <strong style={{ color: sA.color }}>
                  {valA}
                  {unit}
                </strong>
                <span style={{ color: token.colorTextQuaternary }}>/</span>
                <strong style={{ color: sB.color }}>
                  {valB}
                  {unit}
                </strong>
              </span>
            </div>
            <div className="wb-chat-dual-bars">
              <TargetBar
                value={valA}
                max={maxVal}
                target={it.target_a != null ? Number(it.target_a) : null}
                tone={sA.color === "#059669" ? "green" : "blue"}
              />
              <TargetBar
                value={valB}
                max={maxVal}
                target={it.target_b != null ? Number(it.target_b) : null}
                tone={sB.color === "#059669" ? "green" : "blue"}
              />
            </div>
            {it.sub && <div className="wb-chat-bar-sub">{it.sub}</div>}
          </div>
        );
      })}
    </div>
  );
}

function ReportStackChart({ chart }) {
  const groups = chart.groups || [];
  return (
    <div className="wb-chat-stack-list">
      {groups.map((g, idx) => (
        <div key={`${g.label}-${idx}`} className="wb-chat-stack-group">
          <div className="wb-chat-stack-title">{g.label}</div>
          <StackedCompositionBar segments={g.segments || []} totalLabel={g.label} />
        </div>
      ))}
    </div>
  );
}

function chartTypeIcon(type) {
  if (type === "line") return <LineChartOutlined />;
  if (type === "stack") return <PieChartOutlined />;
  return <BarChartOutlined />;
}

/**
 * 智能体报告正文内联可视化图表组（支持随对应章节内联嵌图与 Word/PDF 300 DPI 同源序号）
 */
export default function AgentReportCharts({ charts = [], inline = false }) {
  const { token } = theme.useToken();
  if (!Array.isArray(charts) || charts.length === 0) return null;

  const isSingle = charts.length === 1;

  return (
    <section
      className={`wb-chat-charts-wrap wb-fade-in ${inline ? "is-inline" : ""} ${isSingle ? "is-single-chart" : ""}`}
      aria-label="报告可视化图表"
    >
      {!inline && (
        <Flex align="center" justify="space-between" gap={8} style={{ marginBottom: 10 }}>
          <Flex align="center" gap={6}>
            <span className="wb-chat-charts-badge">
              <BarChartOutlined />
            </span>
            <Text strong style={{ fontSize: 13 }}>
              可视化数据图表
            </Text>
          </Flex>
          <Text type="secondary" style={{ fontSize: 11.5 }}>
            基于实时监测数据确定性生成 · 导出 Word / PDF 同步嵌入高清插图
          </Text>
        </Flex>
      )}

      <div className={`wb-chat-charts-grid ${isSingle ? "is-single" : ""}`}>
        {charts.map((chart, idx) => {
          const isWide = Boolean(chart.wide) || isSingle || (charts.length % 2 === 1 && idx === charts.length - 1);
          const unit = chart.unit || "";
          const figLabel = chart.figure_index ? `图 ${chart.figure_index}` : "";
          return (
            <div
              key={chart.id || idx}
              className={`wb-chat-chart-card ${isWide ? "is-wide" : ""} ${chart.type === "line" ? "is-line" : ""}`}
            >
              <div className="wb-chat-chart-head">
                <div className="wb-chat-chart-title">
                  {figLabel ? (
                    <span className="wb-chat-fig-pill">{figLabel}</span>
                  ) : (
                    <span className="wb-chat-chart-icon">{chartTypeIcon(chart.type)}</span>
                  )}
                  <span>{chart.title}</span>
                </div>
                {chart.subtitle && (
                  <div className="wb-chat-chart-sub" style={{ color: token.colorTextTertiary }}>
                    {chart.subtitle}
                  </div>
                )}
              </div>

              <div className="wb-chat-chart-body">
                {chart.type === "line" ? (
                  <MultiLineTrendChart
                    data={chart.data || []}
                    series={chart.series || []}
                    height={isWide ? 190 : 210}
                    yMinOverride={chart.y_min != null ? Number(chart.y_min) : 0}
                    yMaxOverride={chart.y_max != null ? Number(chart.y_max) : null}
                    valueFormatter={(v, s) => `${v}${s.unit || unit}`}
                  />
                ) : chart.type === "grouped_bar" ? (
                  <ReportGroupedBarChart chart={chart} />
                ) : chart.type === "stack" ? (
                  <ReportStackChart chart={chart} />
                ) : (
                  <ReportBarChart chart={chart} />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
