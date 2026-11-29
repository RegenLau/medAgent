import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Flex,
  Image,
  Input,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import {
  AlertOutlined,
  ArrowRightOutlined,
  CalculatorOutlined,
  InboxOutlined,
  LineChartOutlined,
  MedicineBoxOutlined,
  PlusOutlined,
  RobotOutlined,
  SearchOutlined,
  SwapOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { Bar, Line } from "@ant-design/plots";
import { api } from "../api";

const { Text } = Typography;

const SURGE_STEP_OPTIONS = [15, 25, 35, 50];

const SCENARIO_PRESETS = [
  { label: "常规基线", value: "baseline", defaultPct: 0 },
  { label: "秋冬呼吸道高峰", value: "winter_respiratory", defaultPct: 35 },
  { label: "寒潮慢病备药", value: "chronic_holiday", defaultPct: 25 },
  { label: "全域应急压测", value: "all_surge", defaultPct: 20 },
];

function DrugThumb({ src, alt, size = 40, token }) {
  if (src) {
    return (
      <Image
        src={src}
        alt={alt}
        width={size}
        height={size}
        style={{
          objectFit: "contain",
          borderRadius: 6,
          background: "#fff",
          border: `1px solid ${token.colorBorderSecondary}`,
          padding: 2,
          display: "block",
          flexShrink: 0,
        }}
        preview={{ zIndex: 1120 }}
      />
    );
  }
  return (
    <Flex
      align="center"
      justify="center"
      title="暂无药盒图片"
      style={{
        width: size,
        height: size,
        borderRadius: 6,
        background: token.colorFillAlter,
        border: `1px dashed ${token.colorBorderSecondary}`,
        color: token.colorTextQuaternary,
        fontSize: Math.round(size * 0.4),
        flexShrink: 0,
      }}
    >
      <MedicineBoxOutlined />
    </Flex>
  );
}

export default function InventoryForecastPanel({
  scope = "hubei",
  scopeLabel = "湖北省试点汇总",
  month = "",
  scopedOrgs = [],
  refreshKey = 0,
  isDark = false,
  mode = "commission",
  initialPillFilter = "all",
  filterSyncKey = 0,
  onOpenMonograph,
  onJumpTransfer,
  onAskAgent,
  onOpenSurplusModal,
  onOpenSurplusFromRow,
  onToast,
}) {
  const { token } = theme.useToken();
  const [scenario, setScenario] = useState("baseline");
  const [surgePct, setSurgePct] = useState(0);
  const [forecastData, setForecastData] = useState(null);
  const [loading, setLoading] = useState(false);

  const [pillFilter, setPillFilter] = useState(initialPillFilter);
  const [orgFilter, setOrgFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedItemId, setSelectedItemId] = useState(null);
  const [prevSyncKey, setPrevSyncKey] = useState(filterSyncKey);

  if (filterSyncKey !== prevSyncKey) {
    setPrevSyncKey(filterSyncKey);
    setPillFilter(initialPillFilter || "all");
  }

  useEffect(() => {
    if (orgFilter !== "all" && scopedOrgs.length > 0 && !scopedOrgs.some((o) => o.std_org_id === orgFilter)) {
      setOrgFilter("all");
    }
  }, [scopedOrgs, orgFilter]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .inventory(scope, {
        month,
        scenario,
        surgePct: scenario === "baseline" ? 0 : surgePct,
      })
      .then((res) => {
        if (!active) return;
        setForecastData(res);
      })
      .catch((err) => active && onToast?.(err.message, "error"))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [scope, month, scenario, surgePct, refreshKey, onToast]);

  const handleSelectScenario = (nextScenario) => {
    const val = String(nextScenario);
    setScenario(val);
    const preset = SCENARIO_PRESETS.find((p) => p.value === val);
    setSurgePct(preset ? preset.defaultPct : 0);
    if (val === "baseline" && pillFilter === "escalated") {
      setPillFilter("all");
    }
  };

  const handleResetScenario = () => {
    setScenario("baseline");
    setSurgePct(0);
    if (pillFilter === "escalated") {
      setPillFilter("all");
    }
  };

  const allItems = forecastData?.items || [];
  const rawSummary = forecastData?.summary;
  const summary = useMemo(() => {
    if (!rawSummary) return null;
    if (rawSummary.total_restock_qty !== undefined) return rawSummary;
    const totalRestock = allItems.reduce((acc, r) => acc + (r.recommended_restock_qty || 0), 0);
    const totalTransfer = allItems.reduce((acc, r) => acc + (r.transfer_cover_qty || 0), 0);
    const totalProcure = allItems.reduce(
      (acc, r) => acc + (r.net_procure_qty ?? Math.max(0, (r.recommended_restock_qty || 0) - (r.transfer_cover_qty || 0))),
      0
    );
    return {
      ...rawSummary,
      total_forecast_14d_qty: allItems.reduce((acc, r) => acc + (r.forecast_14d_qty || 0), 0),
      total_restock_qty: totalRestock,
      restock_variety_count: new Set(allItems.filter((r) => (r.recommended_restock_qty || 0) > 0).map((r) => r.std_drug_id)).size,
      total_transfer_cover_qty: totalTransfer,
      transfer_cover_item_count: allItems.filter((r) => (r.transfer_cover_qty || 0) > 0).length,
      transfer_cover_rate: totalRestock > 0 ? Number(((totalTransfer / totalRestock) * 100).toFixed(1)) : 0,
      total_net_procure_qty: totalProcure,
      procure_item_count: allItems.filter(
        (r) => (r.net_procure_qty ?? Math.max(0, (r.recommended_restock_qty || 0) - (r.transfer_cover_qty || 0))) > 0
      ).length,
      procure_variety_count: new Set(
        allItems
          .filter((r) => (r.net_procure_qty ?? Math.max(0, (r.recommended_restock_qty || 0) - (r.transfer_cover_qty || 0))) > 0)
          .map((r) => r.std_drug_id)
      ).size,
    };
  }, [rawSummary, allItems]);
  const snapshotAvailable = summary ? Boolean(summary.snapshot_available) : true;
  const isSimulated = scenario !== "baseline" && surgePct > 0;
  const showOrgCol = mode === "commission" && scopedOrgs.length !== 1;

  const categoryOptions = useMemo(() => {
    const cats = Array.from(new Set(allItems.map((x) => x.category_l1).filter(Boolean)));
    return [
      { value: "all", label: "全部治疗大类" },
      ...cats.map((c) => ({ value: c, label: c })),
    ];
  }, [allItems]);

  const pillOptions = useMemo(() => {
    const highCnt = allItems.filter((x) => x.risk_level === "high").length;
    const medCnt = allItems.filter((x) => x.risk_level === "medium").length;
    const escCnt = allItems.filter((x) => x.is_risk_escalated).length;
    const transCnt = allItems.filter((x) => x.transfer_cover_qty > 0).length;
    const procCnt = allItems.filter((x) => x.net_procure_qty > 0).length;
    const nearCnt = allItems.filter((x) => x.near_expiry).length;

    const opts = [
      { value: "all", label: `全部 (${allItems.length})` },
      { value: "high", label: `断货高危 (${highCnt})` },
      { value: "medium", label: `库存预警 (${medCnt})` },
    ];
    if (isSimulated && escCnt > 0) {
      opts.push({ value: "escalated", label: `情景升级 (${escCnt})` });
    }
    opts.push(
      { value: "transferable", label: `可调剂覆盖 (${transCnt})` },
      { value: "procure_needed", label: `需采购补货 (${procCnt})` },
      { value: "near_expiry", label: `临期 (${nearCnt})` }
    );
    return opts;
  }, [allItems, isSimulated]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems.filter((item) => {
      if (orgFilter !== "all" && item.std_org_id !== orgFilter) return false;
      if (categoryFilter !== "all" && item.category_l1 !== categoryFilter) return false;
      if (pillFilter === "high" && item.risk_level !== "high") return false;
      if (pillFilter === "medium" && item.risk_level !== "medium") return false;
      if (pillFilter === "escalated" && !item.is_risk_escalated) return false;
      if (pillFilter === "transferable" && !(item.transfer_cover_qty > 0)) return false;
      if (pillFilter === "procure_needed" && !(item.net_procure_qty > 0)) return false;
      if (pillFilter === "near_expiry" && !item.near_expiry) return false;
      if (q) {
        const hay = `${item.common_name || ""} ${item.trade_name || ""} ${item.spec || ""} ${item.dept_name || ""} ${item.category_l1 || ""} ${item.batch_no || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, orgFilter, categoryFilter, pillFilter, query]);

  const activeItem = useMemo(() => {
    if (filteredItems.length === 0 && allItems.length === 0) return null;
    const pool = filteredItems.length > 0 ? filteredItems : allItems;
    if (selectedItemId) {
      const exact = pool.find((x) => x.id === selectedItemId) || allItems.find((x) => x.id === selectedItemId);
      if (exact) return exact;
    }
    return pool[0] || null;
  }, [filteredItems, allItems, selectedItemId]);

  const selectItemRef = useRef((id) => setSelectedItemId(id));
  selectItemRef.current = (id) => setSelectedItemId(id);

  // 左图：重点紧缺与预警品规预计可撑天数（点击柱条联动右侧 14 天走势）
  const coverBarConfig = useMemo(() => {
    const source = (filteredItems.length > 0 ? filteredItems : allItems)
      .filter((r) => r.estimated_cover_days < 30)
      .slice(0, 8);
    if (source.length === 0) return null;
    const labelMap = new Map();
    const data = source.map((r, idx) => {
      const rowKey = String(r.id ?? `${r.std_org_id}-${r.std_drug_id}-${idx}`);
      const orgPrefix = showOrgCol ? `${r.dept_name.replace(/县|镇|社区卫生服务中心|中心卫生院|卫生院|人民医院|中心医院/g, "").slice(0, 3)}·` : "";
      const drugShort = r.common_name.length > 8 ? `${r.common_name.slice(0, 8)}…` : r.common_name;
      labelMap.set(rowKey, `${orgPrefix}${drugShort}`);
      return { ...r, rowKey };
    });

    return {
      data,
      xField: "rowKey",
      yField: "estimated_cover_days",
      height: 244,
      autoFit: true,
      paddingRight: 52,
      theme: isDark ? "classicDark" : "classic",
      legend: false,
      style: {
        maxWidth: 16,
        radiusTopLeft: 5,
        radiusTopRight: 5,
        cursor: "pointer",
        fill: (d) => {
          const isSelected = activeItem && d.id === activeItem.id;
          if (d.risk_level === "high") return isSelected ? "#B91C1C" : isDark ? "#F87171" : "#DC2626";
          if (d.risk_level === "medium") return isSelected ? "#B45309" : isDark ? "#FBBF24" : "#D97706";
          return isDark ? "#6B85FF" : "#4D6BFE";
        },
      },
      axis: {
        x: {
          title: false,
          labelFontSize: 12,
          labelAutoHide: false,
          labelFormatter: (v) => labelMap.get(String(v)) || String(v),
        },
        y: {
          title: "预计可撑（天）",
          titleFontSize: 11,
          grid: true,
          gridLineDash: [4, 4],
        },
      },
      label: {
        text: (d) => `${d.estimated_cover_days}天`,
        position: "right",
        dx: 6,
        style: {
          fontSize: 11,
          textAlign: "start",
          fill: isDark ? "#D4D4D8" : "#52525B",
        },
      },
      tooltip: {
        title: (d) => `${d.dept_name} · ${d.common_name}（${d.spec}）`,
        items: [
          (d) => ({ name: "预计可撑", value: `${d.estimated_cover_days} 天` }),
          (d) => ({ name: "当前现存", value: `${d.inventory_num} ${d.pkg_unit}` }),
          (d) => ({ name: "14天预测", value: `${d.forecast_14d_qty} ${d.pkg_unit}` }),
          (d) => ({
            name: "备药与分流",
            value:
              d.recommended_restock_qty > 0
                ? `+${d.recommended_restock_qty}（可调${d.transfer_cover_qty} / 需采${d.net_procure_qty}）`
                : "暂无需补",
          }),
        ],
      },
      onReady: ({ chart }) => {
        chart.on("element:click", (ev) => {
          const id = ev?.data?.data?.id;
          if (id) selectItemRef.current(id);
        });
      },
    };
  }, [filteredItems, allItems, activeItem, showOrgCol, isDark]);

  // 右图：选中机构品规的 Day 0 ~ Day +14 耗尽与调剂/补货推演双线图
  const projectionLineConfig = useMemo(() => {
    const pts = activeItem?.projection_14d || [];
    if (pts.length === 0) return null;
    const unit = activeItem?.pkg_unit || "盒";
    const data = [];
    for (const p of pts) {
      data.push(
        { date: p.date, series: "调剂+补货方案", stock: p.planned_stock },
        { date: p.date, series: "不新增备药", stock: p.no_action_stock },
        { date: p.date, series: "院内预警线", stock: p.threshold }
      );
    }

    const planColor = isDark ? "#6B85FF" : "#4D6BFE";
    const noActColor = isDark ? "#F87171" : "#DC2626";
    const threshColor = isDark ? "#6B7280" : "#9CA3AF";

    return {
      data,
      xField: "date",
      yField: "stock",
      colorField: "series",
      height: 244,
      autoFit: true,
      paddingTop: 14,
      theme: isDark ? "classicDark" : "classic",
      scale: {
        color: {
          domain: ["调剂+补货方案", "不新增备药", "院内预警线"],
          range: [planColor, noActColor, threshColor],
        },
        y: { domainMin: 0, nice: true },
      },
      legend: {
        color: {
          position: "bottom",
          layout: { justifyContent: "center" },
        },
      },
      style: {
        lineWidth: (items) => (items?.[0]?.series === "院内预警线" ? 1.5 : 2.2),
        lineDash: (items) => {
          const s = items?.[0]?.series;
          if (s === "院内预警线") return [4, 4];
          if (s === "不新增备药") return [6, 3];
          return undefined;
        },
      },
      axis: {
        x: {
          title: false,
          labelFontSize: 11,
          labelAutoHide: true,
        },
        y: {
          title: `库存（${unit}）`,
          titleFontSize: 11,
          grid: true,
          gridLineDash: [4, 4],
        },
      },
      tooltip: {
        items: [(d) => ({ name: d.series, value: `${d.stock} ${unit}` })],
      },
    };
  }, [activeItem, isDark]);

  const hasFilters =
    pillFilter !== "all" ||
    orgFilter !== "all" ||
    categoryFilter !== "all" ||
    Boolean(query.trim());

  const handleAskAgentPlan = () => {
    const scenText = isSimulated
      ? `在「${summary?.scenario_label || "情景推演"}（目标品类需求 +${surgePct}%）」情景下`
      : "在当前常规基线测算下";
    const prompt = `请针对 ${scopeLabel}（截至 ${forecastData?.as_of || month || "最新快照"}）${scenText}，编制未来 14 天库存断货预警与分流备药方案：1）逐项列出断货高危与风险升级品规及预计断货天数；2）明确哪些缺口优先通过跨院余量调剂覆盖（标注 2-8℃ 冷链与临期批次消化核查），哪些净缺口须启动采购补货；3）对全网紧缺品规给出药品说明书与 DDI 安全备选边界。`;
    onAskAgent?.(prompt, ["restock-dispatch", "shortage-substitution"]);
  };

  const handleAskAgentRow = (row) => {
    const scenTag = row.is_scenario_affected ? `（当前处于${summary?.scenario_label} +${surgePct}% 推演）` : "";
    const prompt = `请针对「${row.dept_name}」的「${row.common_name}（${row.spec}）」${scenTag}给出备药与调剂核查意见：当前现存 ${row.inventory_num}${row.pkg_unit}，预计可撑 ${row.estimated_cover_days} 天，14 天预测需求 ${row.forecast_14d_qty}${row.pkg_unit}，建议备药 +${row.recommended_restock_qty}${row.pkg_unit}（其中跨院可调剂覆盖 ${row.transfer_cover_qty}${row.pkg_unit}，净采购缺口 ${row.net_procure_qty}${row.pkg_unit}）。请核查冷链/效期条件、同品规调出源或临床备选红线。`;
    onAskAgent?.(prompt, ["restock-dispatch", "shortage-substitution"]);
  };

  const columns = [
    ...(showOrgCol
      ? [
          {
            title: "医疗机构",
            key: "org",
            width: 120,
            render: (_, row) => (
              <div>
                <Text strong style={{ fontSize: 12.5 }}>
                  {row.dept_name}
                </Text>
                <div style={{ marginTop: 2 }}>
                  <Tag variant="filled" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "18px" }}>
                    {row.hosp_level}
                  </Tag>
                </div>
              </div>
            ),
          },
        ]
      : []),
    {
      title: "品规与分类",
      key: "drug",
      width: 178,
      render: (_, row) => (
        <Flex gap={8} align="center">
          <DrugThumb src={row.image_url} alt={row.common_name} size={36} token={token} />
          <div style={{ minWidth: 0 }}>
            <Space size={4} wrap>
              <Button
                type="link"
                style={{ padding: 0, height: "auto", fontWeight: 600, fontSize: 13, whiteSpace: "normal", textAlign: "left" }}
                onClick={() => onOpenMonograph?.(row.std_drug_id)}
              >
                {row.common_name}
              </Button>
              {row.storage_mode === "cold_chain" && (
                <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                  冷链
                </Tag>
              )}
              {row.is_risk_escalated && (
                <Tag color="warning" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                  情景升级
                </Tag>
              )}
            </Space>
            <div style={{ fontSize: 11.5, color: token.colorTextTertiary }}>
              {row.pkg_spec} · {row.category_l1}
            </div>
          </div>
        </Flex>
      ),
    },
    {
      title: <span style={{ whiteSpace: "nowrap" }}>现存 / 阈值</span>,
      key: "stock",
      align: "right",
      width: 84,
      render: (_, row) => (
        <div className="tabular-nums" style={{ whiteSpace: "nowrap" }}>
          <Text strong={row.inventory_num === 0} type={row.inventory_num === 0 ? "danger" : undefined}>
            {row.inventory_num} {row.pkg_unit}
          </Text>
          <div style={{ fontSize: 11, color: row.approved_in_transit_qty > 0 ? token.colorPrimary : token.colorTextTertiary }}>
            {row.approved_in_transit_qty > 0 ? `在途 +${row.approved_in_transit_qty}` : `阈值 ${row.threshold_num}`}
          </div>
        </div>
      ),
    },
    {
      title: <span style={{ whiteSpace: "nowrap" }}>预计可撑</span>,
      key: "cover",
      align: "right",
      width: 78,
      render: (_, row) => {
        const tagColor = row.risk_level === "high" ? "error" : row.risk_level === "medium" ? "warning" : "default";
        const showBaseDiff =
          row.is_scenario_affected &&
          row.baseline_cover_days !== row.estimated_cover_days &&
          row.baseline_cover_days < 999;
        return (
          <div className="tabular-nums" style={{ whiteSpace: "nowrap" }}>
            <Tag color={tagColor} variant="filled" style={{ marginInlineEnd: 0 }}>
              {row.estimated_cover_days >= 999 ? "充裕" : `${row.estimated_cover_days} 天`}
            </Tag>
            {showBaseDiff && (
              <div style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 2 }}>
                基线 {row.baseline_cover_days} 天
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: <span style={{ whiteSpace: "nowrap" }}>14天预测</span>,
      key: "forecast14",
      align: "right",
      width: 82,
      render: (_, row) => (
        <div className="tabular-nums" style={{ whiteSpace: "nowrap" }}>
          <Text strong={row.is_scenario_affected}>
            {row.forecast_14d_qty} {row.pkg_unit}
          </Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {row.is_scenario_affected
              ? `基线 ${row.baseline_forecast_14d_qty}`
              : `趋势 ${row.trend_pct > 0 ? `+${row.trend_pct}%` : `${row.trend_pct}%`}`}
          </div>
        </div>
      ),
    },
    {
      title: <span style={{ whiteSpace: "nowrap" }}>备药与分流</span>,
      key: "restock_split",
      align: "right",
      width: 132,
      render: (_, row) => {
        if (row.recommended_restock_qty <= 0) {
          return (
            <Text type="secondary" className="tabular-nums" style={{ fontSize: 12.5, whiteSpace: "nowrap" }}>
              暂无需补
            </Text>
          );
        }
        return (
          <div className="tabular-nums">
            <Text strong>
              +{row.recommended_restock_qty} {row.pkg_unit}
            </Text>
            <Flex justify="flex-end" gap={4} wrap="wrap" style={{ marginTop: 3 }}>
              {row.transfer_cover_qty > 0 && (
                <Tooltip
                  title={
                    row.suggested_donor_org
                      ? `推荐由「${row.suggested_donor_org}」余量调剂覆盖`
                      : "同品规跨院余量可调剂覆盖"
                  }
                >
                  <Tag color="processing" variant="filled" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "18px" }}>
                    可调 {row.transfer_cover_qty}
                  </Tag>
                </Tooltip>
              )}
              {row.net_procure_qty > 0 && (
                <Tag color="warning" variant="filled" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "18px" }}>
                  需采 {row.net_procure_qty}
                </Tag>
              )}
            </Flex>
          </div>
        );
      },
    },
    {
      title: <span style={{ whiteSpace: "nowrap" }}>效期 / 储运</span>,
      key: "expire",
      width: 126,
      render: (_, row) => (
        <div className="tabular-nums" style={{ whiteSpace: "nowrap" }}>
          <Text type={row.near_expiry ? "warning" : undefined} style={{ fontSize: 12 }}>
            {row.expire_date}
          </Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            剩 {row.expiry_days_left} 天 · {row.storage_label}
          </div>
        </div>
      ),
    },
    {
      title: "操作",
      key: "action",
      align: "right",
      fixed: "right",
      width: 146,
      render: (_, row) => {
        const isPlotting = activeItem && activeItem.id === row.id;
        const isShortageRisk = row.risk_level === "high" || row.risk_level === "medium";
        return (
          <Space size={4}>
            <Button
              size="small"
              type={isPlotting ? "primary" : "default"}
              ghost={isPlotting}
              icon={<LineChartOutlined />}
              onClick={() => setSelectedItemId(row.id)}
            >
              {isPlotting ? "已选" : "走势"}
            </Button>
            {mode === "commission" && row.transfer_cover_qty > 0 && onJumpTransfer && (
              <Button
                size="small"
                type="primary"
                ghost
                disabled={loading || forecastData?.scope !== scope || forecastData?.as_of?.slice(0, 7) !== month ||
                  forecastData?.scenario.id !== scenario || forecastData?.scenario.surge_pct !== (scenario === "baseline" ? 0 : surgePct)}
                onClick={() => onJumpTransfer({
                  drugId: row.std_drug_id, orgId: row.std_org_id, orgName: row.dept_name, drugName: row.common_name,
                  scenario: forecastData.scenario.id, surgePct: forecastData.scenario.surge_pct,
                })}
              >
                去调剂
              </Button>
            )}
            {mode === "commission" && row.transfer_cover_qty <= 0 && row.recommended_restock_qty > 0 && onAskAgent && (
              <Button size="small" onClick={() => handleAskAgentRow(row)}>
                研判
              </Button>
            )}
            {mode === "hospital" && onOpenSurplusFromRow && (
              <Button
                size="small"
                type={isShortageRisk ? "primary" : "default"}
                ghost={isShortageRisk}
                onClick={() => onOpenSurplusFromRow(row)}
              >
                {isShortageRisk ? "报缺" : "报余"}
              </Button>
            )}
          </Space>
        );
      },
    },
  ];

  const toggleCardFilter = (target) => {
    setPillFilter((prev) => (prev === target ? "all" : target));
  };

  if (!snapshotAvailable) {
    const emptyMeta = [
      { title: "14 天断货高危品规", tone: "danger", icon: <AlertOutlined /> },
      { title: "14 天建议备药总量", tone: "blue", icon: <LineChartOutlined /> },
      { title: "跨院余量可调剂覆盖", tone: "teal", icon: <SwapOutlined /> },
      { title: "净采购补货缺口", tone: "amber", icon: <InboxOutlined /> },
    ];
    return (
      <Space orientation="vertical" size={16} style={{ width: "100%" }}>
        <Row gutter={[14, 14]}>
          {emptyMeta.map((m) => (
            <Col xs={24} sm={12} lg={6} key={m.title}>
              <Card className={`dsh-kpi-card dsh-kpi-card--${m.tone}`} size="small">
                <Flex align="flex-start" justify="space-between" gap={10}>
                  <Statistic title={m.title} value={0} formatter={() => "缺数"} />
                  <span className="dsh-kpi-icon" aria-hidden="true">{m.icon}</span>
                </Flex>
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span>当期暂无库存快照</span>
                  <span>—</span>
                </Flex>
              </Card>
            </Col>
          ))}
        </Row>
        <Card>
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={`${month || "所选期间"} 暂无 HIS 院内库存上报快照，无法测算未来 14 天库存走势`}
            style={{ padding: "36px 0" }}
          />
        </Card>
      </Space>
    );
  }

  return (
    <Space orientation="vertical" size={16} style={{ width: "100%" }}>
      {summary?.unconfirmed_count > 0 && (
        <Alert
          type="warning"
          showIcon
          title={`${summary.unconfirmed_count} 个品规存在同日多批且分摊口径待核，已暂停备药测算与调出。`}
        />
      )}

      {/* 顶部情景推演控制栏 */}
      <Flex align="center" justify="space-between" wrap="wrap" gap={10}>
        <Space size={10} wrap>
          <Segmented
            value={scenario}
            onChange={handleSelectScenario}
            options={SCENARIO_PRESETS.map((p) => ({
              label: p.value === scenario && isSimulated ? `${p.label} (+${surgePct}%)` : p.label,
              value: p.value,
            }))}
          />
          {scenario !== "baseline" && (
            <Space size={6} wrap>
              <div className="wb-filter-pills" role="group" aria-label="需求上浮幅度">
                {SURGE_STEP_OPTIONS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    className={`wb-filter-pill tabular-nums ${surgePct === pct ? "is-active" : ""}`}
                    onClick={() => setSurgePct(pct)}
                  >
                    +{pct}%
                  </button>
                ))}
              </div>
              <Button size="small" icon={<UndoOutlined />} onClick={handleResetScenario}>
                回到基线
              </Button>
            </Space>
          )}
        </Space>

        <Space size={8} wrap>
          {mode === "hospital" && onOpenSurplusModal && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => onOpenSurplusModal()}>
              新增余缺登记
            </Button>
          )}
          {onAskAgent && (
            <Button type={mode === "commission" ? "primary" : "default"} icon={<RobotOutlined />} onClick={handleAskAgentPlan}>
              智能体生成备药预案
            </Button>
          )}
        </Space>
      </Flex>

      {/* 4 张核心预测与分流指标卡 */}
      <Row gutter={[14, 14]}>
        <Col xs={24} sm={12} lg={6}>
          <Card
            className={`dsh-kpi-card dsh-kpi-card--danger is-clickable ${pillFilter === "high" || pillFilter === "escalated" ? "is-selected" : ""}`}
            size="small"
            onClick={() => toggleCardFilter(isSimulated && (summary?.escalated_count ?? 0) > 0 ? "escalated" : "high")}
          >
            <Flex align="flex-start" justify="space-between" gap={10}>
              <Statistic
                title="14 天断货高危品规"
                value={summary?.high_risk_count ?? 0}
                suffix="条"
              />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AlertOutlined />
              </span>
            </Flex>
            <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              <span>
                零库存 {summary?.zero_stock_count ?? 0} · 预警 {summary?.medium_risk_count ?? 0} 条
              </span>
              <span style={{ fontWeight: 500, color: token.colorError }}>
                {isSimulated && (summary?.escalated_count ?? 0) > 0
                  ? `风险升级 +${summary.escalated_count} 条 →`
                  : "筛选高危 →"}
              </span>
            </Flex>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card
            className={`dsh-kpi-card dsh-kpi-card--blue is-clickable ${pillFilter === "all" ? "is-selected" : ""}`}
            size="small"
            onClick={() => setPillFilter("all")}
          >
            <Flex align="flex-start" justify="space-between" gap={10}>
              <Statistic
                title="14 天建议备药总量"
                value={summary?.total_restock_qty ?? 0}
                suffix="单位"
              />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <LineChartOutlined />
              </span>
            </Flex>
            <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              <span>涉 {summary?.restock_variety_count ?? 0} 个品规</span>
              <span style={{ fontWeight: 500, color: isSimulated && (summary?.delta_restock_qty ?? 0) > 0 ? token.colorWarning : token.colorPrimary }}>
                {isSimulated && (summary?.delta_restock_qty ?? 0) > 0
                  ? `较基线 +${summary.delta_restock_qty}`
                  : `14天预测 ${summary?.total_forecast_14d_qty ?? 0}`}
              </span>
            </Flex>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card
            className={`dsh-kpi-card dsh-kpi-card--teal is-clickable ${pillFilter === "transferable" ? "is-selected" : ""}`}
            size="small"
            onClick={() => toggleCardFilter("transferable")}
          >
            <Flex align="flex-start" justify="space-between" gap={10}>
              <Statistic
                title="跨院余量可调剂覆盖"
                value={summary?.total_transfer_cover_qty ?? 0}
                suffix="单位"
              />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <SwapOutlined />
              </span>
            </Flex>
            <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              <span>占备药缺口 {summary?.transfer_cover_rate ?? 0}%</span>
              <span style={{ fontWeight: 500, color: token.colorSuccess }}>
                可调 {summary?.transfer_cover_item_count ?? 0} 条 →
              </span>
            </Flex>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card
            className={`dsh-kpi-card dsh-kpi-card--amber is-clickable ${pillFilter === "procure_needed" ? "is-selected" : ""}`}
            size="small"
            onClick={() => toggleCardFilter("procure_needed")}
          >
            <Flex align="flex-start" justify="space-between" gap={10}>
              <Statistic
                title="净采购补货缺口"
                value={summary?.total_net_procure_qty ?? 0}
                suffix="单位"
              />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <InboxOutlined />
              </span>
            </Flex>
            <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              <span>涉 {summary?.procure_variety_count ?? 0} 个品规</span>
              <span style={{ fontWeight: 500, color: token.colorWarning }}>
                需补采 {summary?.procure_item_count ?? 0} 条 →
              </span>
            </Flex>
          </Card>
        </Col>
      </Row>

      {/* 中部双栏联动：紧缺可撑排行 + 未来 14 天库存耗尽与补货推演曲线 */}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={11}>
          <Card
            size="small"
            title="紧缺与预警品规预计可撑天数"
            extra={<Tag variant="filled">点选柱条切换右侧走势</Tag>}
          >
            {coverBarConfig ? (
              <Bar key={`fc-bar-${isDark ? "dark" : "light"}-${scenario}-${surgePct}`} {...coverBarConfig} />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选下无 30 天内预警品规" style={{ padding: "48px 0" }} />
            )}
          </Card>
        </Col>

        <Col xs={24} lg={13}>
          <Card
            size="small"
            title={
              activeItem ? (
                <Space size={6} wrap>
                  <span>{showOrgCol ? `${activeItem.dept_name} · ${activeItem.common_name}` : activeItem.common_name}</span>
                  <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                    {activeItem.spec}
                  </Text>
                </Space>
              ) : (
                "未来 14 天库存走势推演"
              )
            }
            extra={
              activeItem ? (
                <Space size={6} wrap>
                  <Tag
                    color={
                      activeItem.stockout_day === 0
                        ? "error"
                        : activeItem.stockout_day !== null && activeItem.stockout_day <= 5
                        ? "error"
                        : activeItem.stockout_day !== null
                        ? "warning"
                        : "success"
                    }
                    variant="filled"
                    style={{ marginInlineEnd: 0 }}
                  >
                    {activeItem.stockout_day === 0
                      ? "当前已零库存"
                      : activeItem.stockout_day !== null
                      ? `不补货第 ${activeItem.stockout_day} 天断货`
                      : "14 天内不断货"}
                  </Tag>
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0 }}
                    onClick={() => onOpenMonograph?.(activeItem.std_drug_id)}
                  >
                    说明书 <ArrowRightOutlined />
                  </Button>
                </Space>
              ) : null
            }
          >
            {projectionLineConfig ? (
              <Line
                key={`fc-line-${isDark ? "dark" : "light"}-${activeItem?.id}-${scenario}-${surgePct}`}
                {...projectionLineConfig}
              />
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可推演品规" style={{ padding: "48px 0" }} />
            )}
          </Card>
        </Col>
      </Row>

      {/* 底部主表：库存预测与调剂/采购分流清单 */}
      <Flex align="center" justify="space-between" wrap="wrap" gap={10}>
        <div className="wb-filter-pills" role="tablist" aria-label="库存风险与分流筛选">
          {pillOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={pillFilter === opt.value}
              className={`wb-filter-pill tabular-nums ${pillFilter === opt.value ? "is-active" : ""}`}
              onClick={() => setPillFilter(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <Space size={8} wrap>
          {showOrgCol && scopedOrgs.length > 1 && (
            <Select
              size="small"
              style={{ width: 204 }}
              value={orgFilter}
              onChange={setOrgFilter}
              options={[
                { value: "all", label: "全部接入机构" },
                ...scopedOrgs.map((o) => ({ value: o.std_org_id, label: o.dept_name })),
              ]}
            />
          )}
          <Select
            size="small"
            style={{ width: 152 }}
            value={categoryFilter}
            onChange={setCategoryFilter}
            options={categoryOptions}
          />
          <Input
            size="small"
            allowClear
            prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
            placeholder="搜药名、机构或批号"
            style={{ width: 176 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {hasFilters && (
            <Button
              size="small"
              icon={<UndoOutlined />}
              onClick={() => {
                setPillFilter("all");
                setOrgFilter("all");
                setCategoryFilter("all");
                setQuery("");
              }}
            >
              重置
            </Button>
          )}
        </Space>
      </Flex>

      <Card styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={filteredItems}
          rowClassName={(row) => (activeItem?.id === row.id ? "ds-table-row-selected" : "ds-table-row-clickable")}
          onRow={(row) => ({
            onClick: (e) => {
              if (!e.target.closest("button, a, .ant-image, .ant-table-row-expand-icon")) {
                setSelectedItemId(row.id);
              }
            },
          })}
          pagination={{ pageSize: 10, showTotal: (t) => `共 ${t} 条记录`, showSizeChanger: false }}
          scroll={{ x: showOrgCol ? 930 : 800 }}
          expandable={{
            expandRowByClick: false,
            columnWidth: 68,
            expandIcon: ({ expanded, onExpand, record }) => (
              <Tooltip title="查看确定性预测与分流公式拆解">
                <Button
                  size="small"
                  type={expanded ? "primary" : "default"}
                  icon={<CalculatorOutlined />}
                  onClick={(e) => onExpand(record, e)}
                >
                  测算
                </Button>
              </Tooltip>
            ),
            expandedRowRender: (row) => (
              <div style={{ padding: "6px 12px" }}>
                <Flex align="center" justify="space-between" wrap="wrap" gap={8}>
                  <Text strong>确定性预测与分流计算拆解：</Text>
                  <Tag variant="filled">{row.confidence_note}</Tag>
                </Flex>
                <div
                  style={{
                    marginTop: 8,
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: token.colorBgContainer,
                    border: `1px solid ${token.colorBorderSecondary}`,
                    fontFamily: "monospace",
                    fontSize: 12,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {row.formula_breakdown.formula_text}
                  {row.recommended_restock_qty > 0
                    ? `；分流拆解 = 跨院可调剂(${row.transfer_cover_qty}${row.pkg_unit}${
                        row.suggested_donor_org ? `，来自${row.suggested_donor_org}` : ""
                      }) + 净采购补货(${row.net_procure_qty}${row.pkg_unit})`
                    : ""}
                </div>
                <Flex wrap="wrap" gap="6px 20px" style={{ marginTop: 8, fontSize: 12, color: token.colorTextSecondary }}>
                  <span>30天核定日均消耗：{row.formula_breakdown.base_daily_expend}/天</span>
                  <span>
                    近14天门急诊处方：{row.formula_breakdown.pres_recent_14d_qty}（前14天{" "}
                    {row.formula_breakdown.pres_prev_14d_qty}，趋势系数 ×{row.formula_breakdown.trend_multiplier}）
                  </span>
                  {row.is_scenario_affected && (
                    <span>
                      情景系数：{row.formula_breakdown.scenario_label} ×{row.formula_breakdown.scenario_multiplier}
                    </span>
                  )}
                  <span>近14天未满足缺药修正：+{row.formula_breakdown.unmet_shortage_14d}</span>
                  <span>
                    提前期 {row.formula_breakdown.lead_time_days} 天 + 复核周期 {row.formula_breakdown.review_cycle_days} 天
                  </span>
                </Flex>
              </div>
            ),
          }}
        />
      </Card>
    </Space>
  );
}
