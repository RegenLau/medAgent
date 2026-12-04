import React, { useEffect, useMemo, useRef } from "react";
import * as echarts from "echarts/core";
import { MapChart } from "echarts/charts";
import { TooltipComponent, VisualMapComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { theme } from "antd";
import hubeiGeo from "../../data/hubeiGeo.json";

echarts.use([MapChart, TooltipComponent, VisualMapComponent, CanvasRenderer]);

let hubeiRegistered = false;
function ensureHubeiMapRegistered() {
  if (!hubeiRegistered) {
    echarts.registerMap("hubei", hubeiGeo);
    hubeiRegistered = true;
  }
}

function escapeHtml(raw) {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function shortCityMapLabel(name) {
  if (!name) return "";
  if (name.startsWith("恩施")) return "恩施州";
  if (name === "神农架林区") return "神农架";
  return name.replace(/市$/, "");
}

function fmtSigned(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  return `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
}

/**
 * 湖北省 17 市州五大症候群预警热力地图（ECharts + 离线标准 GeoJSON）。
 * 按红/橙/绿预警级别填色，支持悬浮查看指标及点击地市下钻县区/乡镇预警。
 */
export default function HubeiSyndromeMap({
  cities = [],
  syndromeName = "发热呼吸道症候群",
  selectedCityName = "",
  onSelectCity,
  height = 380,
}) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const onSelectRef = useRef(onSelectCity);
  const { token } = theme.useToken();

  useEffect(() => {
    onSelectRef.current = onSelectCity;
  }, [onSelectCity]);

  const isDark = token.colorBgContainer && /^#(0|1|2)/.test(String(token.colorBgContainer).toLowerCase());

  const seriesData = useMemo(
    () =>
      (cities || []).map((c) => ({
        name: c.name,
        value: c.severity_score ?? 1,
        selected: Boolean(selectedCityName && c.name === selectedCityName),
        meta: c,
      })),
    [cities, selectedCityName]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    ensureHubeiMapRegistered();
    const chart = echarts.init(el);
    chartRef.current = chart;

    const handleClick = (params) => {
      if (params?.name) {
        onSelectRef.current?.(params.name);
      }
    };
    chart.on("click", handleClick);

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.off("click", handleClick);
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const borderColor = isDark ? "#334155" : "#ffffff";
    const labelColor = isDark ? "#e2e8f0" : "#1e293b";
    const greenFill = isDark ? "#134e3a" : "#dcfce7";
    const amberFill = isDark ? "#b45309" : "#fbbf24";
    const redFill = isDark ? "#dc2626" : "#ef4444";
    const pausedFill = isDark ? "#334155" : "#e2e8f0";

    chart.setOption(
      {
        tooltip: {
          trigger: "item",
          confine: true,
          backgroundColor: isDark ? "rgba(15,23,42,0.96)" : "rgba(255,255,255,0.98)",
          borderColor: isDark ? "#334155" : "#e2e8f0",
          borderWidth: 1,
          textStyle: {
            color: isDark ? "#f1f5f9" : "#0f172a",
            fontSize: 12.5,
          },
          formatter: (params) => {
            const m = params?.data?.meta;
            if (!m) {
              return `<strong>${escapeHtml(params?.name || "")}</strong><br/>暂无本期监测数据`;
            }
            const badgeColor =
              m.alert_level === "red"
                ? "#dc2626"
                : m.alert_level === "amber"
                  ? "#d97706"
                  : m.alert_level === "paused"
                    ? "#64748b"
                    : "#16a34a";
            const topCounty = (m.counties || [])[0];
            const countyLine = topCounty
              ? `<div style="margin-top:6px;padding-top:6px;border-top:1px dashed ${isDark ? "#334155" : "#e2e8f0"};font-size:11.5px;max-width:260px;white-space:normal;">
                   重点监测：<strong>${escapeHtml(topCounty.county)}</strong>（${escapeHtml(topCounty.town)}）<br/>
                   同比 <strong style="color:${badgeColor}">${escapeHtml(fmtSigned(topCounty.yoy_pct))}</strong> · ${escapeHtml(topCounty.driver || "")}
                 </div>`
              : "";
            return `
              <div style="min-width:190px;line-height:1.55;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px;">
                  <strong style="font-size:13.5px;">${escapeHtml(m.name)}</strong>
                  <span style="padding:1px 6px;border-radius:4px;font-size:11px;font-weight:600;color:#fff;background:${badgeColor};">
                    ${escapeHtml(m.alert_label)}
                  </span>
                </div>
                <div style="font-size:12px;opacity:0.85;">${escapeHtml(syndromeName)} · ${escapeHtml(m.source_tag || "")}</div>
                <div style="margin-top:4px;">当月哨点量：<strong>${escapeHtml(m.qty)}</strong></div>
                <div>同比增长：<strong style="color:${badgeColor}">${escapeHtml(fmtSigned(m.yoy_pct))}</strong>　环比：<strong>${escapeHtml(fmtSigned(m.mom_pct))}</strong></div>
                ${countyLine}
                <div style="margin-top:5px;font-size:11px;opacity:0.65;">点击地市查看县/乡镇预警下钻</div>
              </div>
            `;
          },
        },
        visualMap: {
          type: "piecewise",
          orient: "horizontal",
          left: "center",
          bottom: 4,
          itemWidth: 14,
          itemHeight: 10,
          itemGap: 14,
          textStyle: { color: labelColor, fontSize: 12 },
          pieces: [
            { value: 3, label: "红色高预警", color: redFill },
            { value: 2, label: "橙色关注", color: amberFill },
            { value: 1, label: "绿色平稳", color: greenFill },
            { value: 0, label: "已暂停监测", color: pausedFill },
          ],
        },
        series: [
          {
            name: syndromeName,
            type: "map",
            map: "hubei",
            roam: false,
            zoom: 1.18,
            layoutCenter: ["50%", "47%"],
            layoutSize: "96%",
            selectedMode: "single",
            label: {
              show: true,
              color: labelColor,
              fontSize: 11,
              formatter: (p) => shortCityMapLabel(p.name),
            },
            itemStyle: {
              borderColor,
              borderWidth: 1.2,
              areaColor: greenFill,
            },
            emphasis: {
              label: {
                show: true,
                color: "#ffffff",
                fontWeight: 600,
              },
              itemStyle: {
                areaColor: "#2563eb",
                borderColor: "#ffffff",
                borderWidth: 1.6,
              },
            },
            select: {
              label: {
                show: true,
                color: "#ffffff",
                fontWeight: 700,
              },
              itemStyle: {
                areaColor: "#1d4ed8",
                borderColor: "#ffffff",
                borderWidth: 2,
              },
            },
            data: seriesData,
          },
        ],
      },
      true
    );
  }, [seriesData, syndromeName, isDark]);

  return (
    <div
      ref={containerRef}
      style={{
        width: "100%",
        height,
        minHeight: 320,
      }}
      aria-label={`湖北省${syndromeName}预警热力地图`}
    />
  );
}
