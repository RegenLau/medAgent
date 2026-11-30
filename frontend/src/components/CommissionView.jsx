import React, { useEffect, useMemo, useState } from "react";
import {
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
  Typography,
  theme,
} from "antd";
import {
  AlertOutlined,
  ArrowRightOutlined,
  ClockCircleOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  MedicineBoxOutlined,
  RadarChartOutlined,
  ReadOutlined,
  SearchOutlined,
  SwapOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { Bar, DualAxes } from "@ant-design/plots";
import { api } from "../api";
import AdminLayout from "./AdminLayout";
import AgentChatPane from "./AgentChatPane";
import CockpitView from "./CockpitView";
import DrugCatalogPanel from "./DrugCatalogPanel";
import InventoryForecastPanel from "./InventoryForecastPanel";
import TransferDispatchPanel from "./TransferDispatchPanel";

const { Text } = Typography;

const NAV_TITLES = {
  chat: "药事智能体",
  overview: "供需全景",
  inventory: "智能库管",
  catalog: "说明书资料库",
};

const SURPLUS_STATE_META = {
  "0": { label: "待提交", color: "default" },
  "1": { label: "已提交", color: "processing" },
  "2": { label: "已上报", color: "warning" },
  "3": { label: "已撤单", color: "default" },
  "4": { label: "调拨中", color: "processing" },
  "5": { label: "已完成", color: "success" },
};

export default function CommissionView({
  orgs = [],
  scope = "hubei",
  onChangeScope,
  month,
  months = [],
  onChangeMonth,
  onSwitchPortal,
  onSwitchOrganization,
  onResetDemo,
  resetting,
  boot,
  skills = [],
  keyConfigured,
  refreshKey,
  isDark,
  onToggleTheme,
  onOpenMonograph,
  onToast,
  threads = [],
  activeThread = null,
  activeThreadId = null,
  runningChat = false,
  onNewChat,
  onSelectThread,
  onDeleteThread,
  onSubmitChat,
  onCancelChat,
  onExportTurnBrief,
  onExportTurnPdf,
  onPreviewTurnDoc,
  officeReady = false,
  modelOptions = [],
  defaultReasoningEffort = "",
  reasoningEffortOptions = [],
  onToggleTurnHandoff,
  onRevealDone,
  serviceMode = "all",
  peerUrls = null,
}) {
  // 默认打开 WorkBuddy 客户端对话首页，左侧清晰提供全部业务模块入口
  const [requestedNav, setActiveNav] = useState("chat");
  const canView = Boolean(boot?.actor?.permissions?.includes("view_overview"));
  const activeNav = canView ? requestedNav : "chat";
  const [cockpitOpen, setCockpitOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get("view") === "cockpit";
    } catch {
      return false;
    }
  });
  const [overviewTab, setOverviewTab] = useState("overview");
  const [overview, setOverview] = useState(null);
  const [matching, setMatching] = useState(null);
  const [shortages, setShortages] = useState([]);
  const [surplusReports, setSurplusReports] = useState([]);
  const [shortageSource, setShortageSource] = useState("patient");
  const [shortageOrgFilter, setShortageOrgFilter] = useState("all");
  const [shortageStatusFilter, setShortageStatusFilter] = useState("all");
  const [shortageVerifyFilter, setShortageVerifyFilter] = useState("all");
  const [shortageQuery, setShortageQuery] = useState("");
  const [surplusOrgFilter, setSurplusOrgFilter] = useState("all");
  const [surplusTypeFilter, setSurplusTypeFilter] = useState("all");
  const [surplusStateFilter, setSurplusStateFilter] = useState("all");
  const [surplusQuery, setSurplusQuery] = useState("");
  const [forecastInit, setForecastInit] = useState({ filter: "all", key: 0 });
  const [transferInit, setTransferInit] = useState({ view: "priority", subFilter: "all", query: "", key: 0 });
  const { token } = theme.useToken();

  useEffect(() => {
    let active = true;
    if (!canView) return;
    Promise.all([
      api.overview(scope, month),
      api.matching(scope, month),
      api.shortages(scope, month),
      api.surplus(scope, month),
    ])
      .then(([ov, mt, sh, sp]) => {
        if (!active) return;
        setOverview(ov);
        setMatching(mt);
        setShortages(sh?.items || []);
        setSurplusReports(sp?.items || []);
      })
      .catch((e) => active && onToast?.(e.message, "error"));
    return () => { active = false; };
  }, [scope, month, refreshKey, canView]);

  const scopedOrgs = useMemo(() => {
    if (scope === "hubei") return orgs;
    if (scope.startsWith("YGT_")) return orgs.filter((o) => o.ygt_id === scope);
    return orgs.filter((o) => o.std_org_id === scope);
  }, [orgs, scope]);

  useEffect(() => {
    if (shortageOrgFilter !== "all" && !scopedOrgs.some((o) => o.std_org_id === shortageOrgFilter)) {
      setShortageOrgFilter("all");
    }
    if (surplusOrgFilter !== "all" && !scopedOrgs.some((o) => o.std_org_id === surplusOrgFilter)) {
      setSurplusOrgFilter("all");
    }
  }, [scopedOrgs, shortageOrgFilter, surplusOrgFilter]);

  const syncCockpitUrl = (open) => {
    try {
      const url = new URL(window.location.href);
      if (open) url.searchParams.set("view", "cockpit");
      else url.searchParams.delete("view");
      window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // 忽略受限历史 API 环境
    }
  };

  const openCockpit = () => {
    setCockpitOpen(true);
    syncCockpitUrl(true);
  };

  const closeCockpit = () => {
    setCockpitOpen(false);
    syncCockpitUrl(false);
  };

  const openShortageDetails = (targetOrgId = "all", targetStatus = "all", targetSource = "patient") => {
    closeCockpit();
    setShortageSource(targetSource);
    if (targetSource === "hospital") {
      setSurplusOrgFilter(targetOrgId);
      setSurplusTypeFilter("all");
      setSurplusStateFilter("all");
      setSurplusQuery("");
    } else {
      setShortageOrgFilter(targetOrgId);
      setShortageStatusFilter(targetStatus);
      setShortageVerifyFilter("all");
      setShortageQuery("");
    }
    setActiveNav("overview");
    setOverviewTab("shortages");
  };

  const openInventoryNav = (pillFilter = "all") => {
    closeCockpit();
    setForecastInit((prev) => ({ filter: pillFilter, key: prev.key + 1 }));
    setActiveNav("inventory");
  };
  const openForecastTab = openInventoryNav;

  const openTransferTab = (view = "priority", subFilter = "all", queryText = "", focus = null) => {
    closeCockpit();
    setTransferInit((prev) => ({ view, subFilter, query: queryText, focus, key: prev.key + 1 }));
    setActiveNav("overview");
    setOverviewTab("transfer");
  };

  const transferFocus = transferInit.focus?.scope === scope && transferInit.focus.month === month ? transferInit.focus : null;
  const [focusedResult, setFocusedResult] = useState(null);
  useEffect(() => {
    if (!canView || !transferFocus) return;
    let active = true;
    api.matching(transferFocus.orgId, month, transferFocus)
      .then(data => active && setFocusedResult({ focus: transferFocus, data }))
      .catch(err => active && setFocusedResult({ focus: transferFocus, error: err.message }));
    return () => { active = false; };
  }, [transferFocus, month, canView, refreshKey]);
  const transferData = transferFocus ? (focusedResult?.focus === transferFocus ? focusedResult.data : null) : matching;

  const handleAskAgentFromTransfer = (prompt, skillIds = ["restock-dispatch", "shortage-substitution"]) => {
    closeCockpit();
    setActiveNav("chat");
    onSubmitChat?.(prompt, skillIds, { startNewThread: true });
  };

  // 组装「省—医共体—单院」范围选项（复用后端原生支持的 scope 体系）
  const scopeGroups = useMemo(() => {
    const ygts = [];
    const seen = new Set();
    for (const o of orgs) {
      if (o.ygt_id && !seen.has(o.ygt_id)) {
        seen.add(o.ygt_id);
        ygts.push({ key: o.ygt_id, label: o.ygt_name, tag: "医共体" });
      }
    }
    return [{ key: "hubei", label: "湖北省试点汇总", tag: "省级" }, ...ygts];
  }, [orgs]);

  const chatScopeOptions = useMemo(
    () => [
      ...scopeGroups.map((g) => ({ value: g.key, label: g.label, tag: g.tag })),
      ...orgs.map((o) => ({ value: o.std_org_id, label: o.dept_name, tag: o.hosp_level })),
    ],
    [scopeGroups, orgs]
  );

  const currentScopeLabel = useMemo(() => {
    const found = chatScopeOptions.find((x) => x.value === scope);
    return found ? found.label : "湖北省试点汇总";
  }, [chatScopeOptions, scope]);

  // AntV DualAxes：近三月门急诊用药趋势与缺药联动（统一同色系明度阶梯，底部图例）
  const trendChartConfig = useMemo(() => {
    const pres = overview?.monthly_pres_trend || [];
    const short = overview?.monthly_shortage_trend || [];
    if (pres.length === 0) return null;
    const barData = [];
    const lineData = [];
    for (const p of pres) {
      barData.push(
        { month: p.month, type: "儿童用药发药量", qty: p.pediatric_disp_qty },
        {
          month: p.month,
          type: "其他人群发药量",
          qty: Math.max(0, p.total_disp_qty - p.pediatric_disp_qty),
        }
      );
      lineData.push({
        month: p.month,
        series: "患者缺药登记",
        shortageCount: short.find((s) => s.month === p.month)?.registered ?? 0,
      });
    }
    const pedColor = isDark ? "#6B85FF" : "#4D6BFE";
    const otherColor = isDark ? "#2F3966" : "#C7D2FE";
    const lineColor = isDark ? "#F87171" : "#DC2626";

    return {
      xField: "month",
      height: 268,
      autoFit: true,
      paddingTop: 18,
      theme: isDark ? "classicDark" : "classic",
      scale: {
        color: {
          domain: ["儿童用药发药量", "其他人群发药量", "患者缺药登记"],
          range: [pedColor, otherColor, lineColor],
        },
      },
      legend: {
        shape: false,
        color: {
          position: "bottom",
          layout: { justifyContent: "center" },
        },
      },
      children: [
        {
          type: "interval",
          data: barData,
          yField: "qty",
          colorField: "type",
          stack: true,
          scale: { y: { key: "presScale", independent: true, nice: true } },
          style: {
            maxWidth: 34,
            radiusTopLeft: (d) => (d.type === "其他人群发药量" ? 5 : 0),
            radiusTopRight: (d) => (d.type === "其他人群发药量" ? 5 : 0),
          },
          axis: {
            x: { title: false },
            y: {
              title: "发药量",
              titleSpacing: 6,
              grid: true,
              gridLineDash: [4, 4],
            },
          },
          tooltip: {
            items: [(d) => ({ name: d.type, value: `${d.qty} 单位` })],
          },
        },
        {
          type: "line",
          data: lineData,
          yField: "shortageCount",
          colorField: "series",
          shape: "smooth",
          scale: { y: { key: "shortageScale", independent: true, nice: true, domainMin: 0 } },
          style: { lineWidth: 2 },
          axis: {
            y: {
              position: "right",
              title: "缺药登记(笔)",
              titleSpacing: 6,
              grid: false,
            },
          },
          label: {
            text: (d) => `${d.shortageCount}笔`,
            style: {
              fill: lineColor,
              stroke: isDark ? "#1F1F23" : "#FFFFFF",
              lineWidth: 3,
              fontWeight: 600,
              fontSize: 12,
              textAlign: "center",
              textBaseline: "bottom",
              dy: -8,
            },
          },
          tooltip: {
            items: [(d) => ({ name: "患者缺药登记", value: `${d.shortageCount} 笔` })],
          },
        },
        {
          type: "point",
          data: lineData,
          yField: "shortageCount",
          colorField: "series",
          scale: { y: { key: "shortageScale", independent: true, nice: true, domainMin: 0 } },
          axis: { y: false },
          style: {
            r: 4,
            fill: lineColor,
            stroke: isDark ? "#1F1F23" : "#FFFFFF",
            lineWidth: 1.5,
          },
          tooltip: false,
        },
      ],
    };
  }, [overview, isDark]);

  // AntV Bar：14 西药 + 11 中成药单归属治疗领域处方分布（统一品牌蓝色阶，不再将正常榜首涂成报错红）
  const categoryChartConfig = useMemo(() => {
    const cats = overview?.pres_by_category || [];
    if (cats.length === 0) return null;
    const maxVal = Math.max(...cats.map((c) => c.disp_qty), 1);
    const data = cats.map((c) => ({
      category: c.category_l1,
      disp_qty: c.disp_qty,
      isTop: c.disp_qty === maxVal,
    }));
    return {
      data,
      xField: "category",
      yField: "disp_qty",
      height: 268,
      autoFit: true,
      paddingRight: 44,
      theme: isDark ? "classicDark" : "classic",
      legend: false,
      style: {
        maxWidth: 16,
        radiusTopLeft: 5,
        radiusTopRight: 5,
        fill: (d) =>
          d.isTop
            ? isDark
              ? "#6B85FF"
              : "#4D6BFE"
            : isDark
            ? "#3D4E9E"
            : "#8EA4FE",
      },
      axis: {
        x: {
          title: false,
          labelFontSize: 12,
          labelAutoHide: false,
          labelAutoEllipsis: true,
        },
        y: {
          title: false,
          grid: true,
          gridLineDash: [4, 4],
        },
      },
      label: {
        text: (d) => `${d.disp_qty}`,
        position: "right",
        dx: 6,
        style: {
          fontSize: 11,
          textAlign: "start",
          fill: isDark ? "#D4D4D8" : "#52525B",
        },
      },
      tooltip: {
        title: (d) => d.category,
        items: [
          {
            channel: "y",
            name: "发药量",
            valueFormatter: (v) => `${v} 单位（单归属不重复累加）`,
          },
        ],
      },
    };
  }, [overview, isDark]);

  // 处方诊断标签严格按展示的处方张数降序排列，保持视觉顺序与数字一致
  const sortedDiagnoses = useMemo(() => {
    return [...(overview?.top_diagnoses || [])].sort((a, b) => b.pres_count - a.pres_count).slice(0, 4);
  }, [overview]);

  const kpi = overview?.shortage_kpi;
  const inv = overview?.inventory_summary;
  const highRiskBadge = inv?.snapshot_available ? (inv?.high_risk_count ?? 0) : 0;

  const navItems = [
    { key: "cockpit", label: "数据驾驶舱", icon: <RadarChartOutlined /> },
    { key: "overview", label: "供需全景", icon: <DashboardOutlined /> },
    {
      key: "inventory",
      label: "智能库管",
      icon: <DatabaseOutlined />,
      badge: highRiskBadge,
      urgent: highRiskBadge > 0,
    },
    { key: "catalog", label: "说明书资料库", icon: <ReadOutlined /> },
  ];

  const coverageColumns = [
    {
      title: "医疗机构",
      dataIndex: "hospital",
      key: "hospital",
      render: (t) => <Text strong>{t}</Text>,
    },
    { title: "所属医共体", dataIndex: "ygt_name", key: "ygt_name" },
    {
      title: "等级",
      dataIndex: "hosp_level",
      key: "hosp_level",
      render: (v) => <Tag variant="filled">{v}</Tag>,
    },
    {
      title: "新增登记",
      dataIndex: "registered",
      key: "registered",
      align: "right",
      render: (v) => <span className="tabular-nums">{v} 笔</span>,
    },
    {
      title: "已满足",
      dataIndex: "resolved",
      key: "resolved",
      align: "right",
      render: (v) => <span className="tabular-nums">{v} 笔</span>,
    },
    {
      title: "未满足",
      dataIndex: "pending",
      key: "pending",
      align: "right",
      render: (v) => (
        <Text strong={v > 0} type={v > 0 ? "danger" : undefined} className="tabular-nums">
          {v} 笔
        </Text>
      ),
    },
    {
      title: "满足率",
      dataIndex: "resolve_rate",
      key: "resolve_rate",
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "最新登记",
      dataIndex: "latest_created_at",
      key: "latest_created_at",
      align: "right",
      render: (v) => (
        <Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>
          {v ? String(v).slice(5, 16) : "—"}
        </Text>
      ),
    },
    {
      title: "操作",
      key: "op",
      align: "right",
      render: (_, row) => (
        <Button
          size="small"
          icon={<ArrowRightOutlined />}
          iconPlacement="end"
          onClick={() => openShortageDetails(row.org_id, "all")}
        >
          查看明细
        </Button>
      ),
    },
  ];

  const recentActiveCoverage = useMemo(() => {
    if (Array.isArray(overview?.recent_active_coverage)) {
      return overview.recent_active_coverage;
    }
    return [...(overview?.coverage || [])]
      .filter((row) => row.registered > 0)
      .sort((a, b) => String(b.latest_created_at || "").localeCompare(String(a.latest_created_at || "")))
      .slice(0, 5);
  }, [overview]);

  const asOfCutoff = overview?.as_of || "9999-12-31";
  const isResolvedByCutoff = (r) =>
    r.status === "已满足" && (!r.resolved_at || String(r.resolved_at).slice(0, 10) <= asOfCutoff);

  const filteredShortages = useMemo(() => {
    const q = shortageQuery.trim().toLowerCase();
    return shortages.filter((r) => {
      if (shortageOrgFilter !== "all" && r.std_org_id !== shortageOrgFilter) return false;
      if (shortageStatusFilter === "unmet") {
        if (isResolvedByCutoff(r)) return false;
      } else if (shortageStatusFilter !== "all" && r.status !== shortageStatusFilter) {
        return false;
      }
      if (shortageVerifyFilter !== "all" && r.verify_type !== shortageVerifyFilter) return false;
      if (q) {
        const hay = `${r.request_no || ""} ${r.common_name || ""} ${r.trade_name || ""} ${r.dept_name || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [shortages, shortageOrgFilter, shortageStatusFilter, shortageVerifyFilter, shortageQuery, asOfCutoff]);

  const hasShortageFilters =
    shortageOrgFilter !== "all" ||
    shortageStatusFilter !== "all" ||
    shortageVerifyFilter !== "all" ||
    Boolean(shortageQuery.trim());

  const shortageColumns = [
    {
      title: "登记单号 / 时间",
      key: "req",
      width: 156,
      render: (_, r) => (
        <div>
          <Text strong className="tabular-nums" style={{ fontSize: 12.5 }}>
            {r.request_no}
          </Text>
          <div className="tabular-nums" style={{ fontSize: 11.5, color: token.colorTextTertiary }}>
            {String(r.created_at || "").slice(0, 16)}
          </div>
        </div>
      ),
    },
    {
      title: "医疗机构",
      key: "org",
      width: 188,
      render: (_, r) => (
        <Space size={6} wrap>
          <Text strong>{r.dept_name}</Text>
          <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
            {r.hosp_level}
          </Tag>
        </Space>
      ),
    },
    {
      title: "药品图片",
      dataIndex: "image_url",
      key: "image_url",
      width: 82,
      align: "center",
      render: (url, r) =>
        url ? (
          <Image
            src={url}
            alt={r.common_name}
            width={44}
            height={44}
            style={{
              objectFit: "contain",
              borderRadius: 6,
              background: "#fff",
              border: `1px solid ${token.colorBorderSecondary}`,
              padding: 2,
              display: "block",
            }}
            preview={{ zIndex: 1090 }}
          />
        ) : (
          <Flex
            align="center"
            justify="center"
            title="暂无药盒图片"
            style={{
              width: 44,
              height: 44,
              margin: "0 auto",
              borderRadius: 6,
              background: token.colorFillAlter,
              border: `1px dashed ${token.colorBorderSecondary}`,
              color: token.colorTextQuaternary,
              fontSize: 16,
            }}
          >
            <MedicineBoxOutlined />
          </Flex>
        ),
    },
    {
      title: "登记品规",
      key: "drug",
      width: 196,
      render: (_, r) => (
        <div>
          <Button
            type="link"
            style={{ padding: 0, height: "auto", fontWeight: 600, whiteSpace: "normal", textAlign: "left" }}
            onClick={() => onOpenMonograph(r.std_drug_id)}
          >
            {r.common_name}
          </Button>
          <div style={{ fontSize: 12, color: token.colorTextTertiary }}>{r.spec}</div>
        </div>
      ),
    },
    {
      title: "数量 / 人群",
      key: "qty_age",
      width: 126,
      render: (_, r) => (
        <Space size={6}>
          <span className="tabular-nums" style={{ fontWeight: 600 }}>
            {r.requested_qty} {r.requested_unit}
          </span>
          <Tag color={r.age_group === "儿童" ? "processing" : "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
            {r.age_group}
          </Tag>
        </Space>
      ),
    },
    {
      title: "来源渠道",
      dataIndex: "source_channel",
      key: "source_channel",
      width: 110,
      render: (v) => <Tag variant="filled">{v}</Tag>,
    },
    {
      title: "医院核实情况",
      key: "verify",
      width: 156,
      render: (_, r) => (
        <div>
          <Text style={{ fontSize: 13 }}>{r.verify_type}</Text>
          {r.alternative_drug_name && (
            <div style={{ fontSize: 11.5, color: token.colorTextTertiary }}>
              备选评估：{r.alternative_drug_name}
            </div>
          )}
        </div>
      ),
    },
    {
      title: "办理进度",
      key: "status",
      width: 96,
      render: (_, r) => {
        const colorMap = {
          已满足: "success",
          处理中: "processing",
          待核实: "warning",
          未解决: "error",
        };
        return (
          <Tag color={colorMap[r.status] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
            {r.status}
          </Tag>
        );
      },
    },
  ];

  const isChatView = activeNav === "chat";
  const isNewChatActive = isChatView && (!activeThread || activeThread.turns.length === 0);
  const showMonthFilter = activeNav === "overview" || activeNav === "inventory";

  const handleSelectNav = (key) => {
    if (key === "cockpit") {
      openCockpit();
      return;
    }
    if (key === "overview") {
      setOverviewTab("overview");
    }
    setActiveNav(key);
  };

  const statusPillOptions = useMemo(() => {
    const counts = { 待核实: 0, 处理中: 0, 已满足: 0, 未解决: 0 };
    for (const r of shortages) {
      if (counts[r.status] !== undefined) counts[r.status] += 1;
    }
    return [
      { value: "all", label: `全部 (${shortages.length})` },
      { value: "unmet", label: `未满足 (${kpi?.pending ?? 0})` },
      { value: "待核实", label: `待核实 (${counts["待核实"]})` },
      { value: "处理中", label: `处理中 (${counts["处理中"]})` },
      { value: "已满足", label: `已满足 (${counts["已满足"]})` },
      { value: "未解决", label: `未解决 (${counts["未解决"]})` },
    ];
  }, [shortages, kpi]);

  const surplusTypePillOptions = useMemo(() => {
    let shortage = 0;
    let overstock = 0;
    for (const r of surplusReports) {
      if (r.document_type === "2") shortage += 1;
      else if (r.document_type === "1") overstock += 1;
    }
    return [
      { value: "all", label: `全部 (${surplusReports.length})` },
      { value: "2", label: `短缺报缺 (${shortage})` },
      { value: "1", label: `积压余量 (${overstock})` },
    ];
  }, [surplusReports]);

  const filteredSurplusReports = useMemo(() => {
    const q = surplusQuery.trim().toLowerCase();
    return surplusReports.filter((r) => {
      if (surplusOrgFilter !== "all" && r.std_org_id !== surplusOrgFilter) return false;
      if (surplusTypeFilter !== "all" && r.document_type !== surplusTypeFilter) return false;
      if (surplusStateFilter !== "all" && r.state !== surplusStateFilter) return false;
      if (q) {
        const hay = `${r.apply_no || ""} ${r.common_name || ""} ${r.trade_name || ""} ${r.dept_name || ""} ${r.batch_no || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [surplusReports, surplusOrgFilter, surplusTypeFilter, surplusStateFilter, surplusQuery]);

  const hasSurplusFilters =
    surplusOrgFilter !== "all" ||
    surplusTypeFilter !== "all" ||
    surplusStateFilter !== "all" ||
    Boolean(surplusQuery.trim());

  const surplusColumns = [
    {
      title: "本院可用库存", dataIndex: "current_stock", width: 108,
      render: (qty, row) => qty == null ? "缺少库存快照" : `${qty} ${row.pkg_unit}`,
    },
    {
      title: "单号 / 时间",
      key: "apply",
      width: 136,
      render: (_, r) => (
        <div>
          <Text strong className="tabular-nums" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
            {r.apply_no}
          </Text>
          <div className="tabular-nums" style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>
            {String(r.r_add_time || "").slice(0, 16)}
          </div>
        </div>
      ),
    },
    {
      title: "医疗机构",
      key: "org",
      width: 158,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 12.5 }}>
            {r.dept_name}
          </Text>
          <div style={{ marginTop: 2 }}>
            <Tag variant="filled" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "18px" }}>
              {r.hosp_level}
            </Tag>
          </div>
        </div>
      ),
    },
    {
      title: "类型",
      dataIndex: "document_type",
      key: "document_type",
      width: 82,
      render: (v) => (
        <Tag color={v === "2" ? "error" : "processing"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v === "2" ? "短缺报缺" : "积压余量"}
        </Tag>
      ),
    },
    {
      title: "药品图片",
      dataIndex: "image_url",
      key: "image_url",
      width: 80,
      align: "center",
      render: (url, r) =>
        url ? (
          <Image
            src={url}
            alt={r.common_name}
            width={40}
            height={40}
            style={{
              objectFit: "contain",
              borderRadius: 6,
              background: "#fff",
              border: `1px solid ${token.colorBorderSecondary}`,
              padding: 2,
              display: "block",
            }}
            preview={{ zIndex: 1090 }}
          />
        ) : (
          <Flex
            align="center"
            justify="center"
            title="暂无药盒图片"
            style={{
              width: 40,
              height: 40,
              margin: "0 auto",
              borderRadius: 6,
              background: token.colorFillAlter,
              border: `1px dashed ${token.colorBorderSecondary}`,
              color: token.colorTextQuaternary,
              fontSize: 15,
            }}
          >
            <MedicineBoxOutlined />
          </Flex>
        ),
    },
    {
      title: "登记品规",
      key: "drug",
      width: 162,
      render: (_, r) => (
        <div>
          <Space size={4} wrap>
            <Button
              type="link"
              style={{ padding: 0, height: "auto", fontWeight: 600, fontSize: 13, whiteSpace: "normal", textAlign: "left" }}
              onClick={() => onOpenMonograph(r.std_drug_id)}
            >
              {r.common_name}
            </Button>
            {r.storage_mode === "cold_chain" && (
              <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                冷链
              </Tag>
            )}
          </Space>
          <div style={{ fontSize: 11.5, color: token.colorTextTertiary }}>{r.spec}</div>
        </div>
      ),
    },
    {
      title: "批号 / 效期",
      key: "batch",
      width: 104,
      render: (_, r) => (
        <div className="tabular-nums">
          <div style={{ fontSize: 12 }}>{r.batch_no || "—"}</div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.expire_date || "—"}</div>
        </div>
      ),
    },
    {
      title: "上报 / 调拨",
      key: "qty",
      width: 146,
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong style={{ fontSize: 12.5 }}>
            {r.report_quantity} {r.pkg_unit}
          </Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>
            可调{r.kdb_quantity} · 在途{r.dbz_quantity} · 已调{r.ydb_quantity}
          </div>
        </div>
      ),
    },
    {
      title: "联系人",
      key: "contact",
      width: 108,
      render: (_, r) => (
        <div>
          <div style={{ fontSize: 12 }}>{r.contact_person || "—"}</div>
          <div className="tabular-nums" style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>
            {r.contact_phone || ""}
          </div>
        </div>
      ),
    },
    {
      title: "状态",
      dataIndex: "state",
      key: "state",
      width: 74,
      render: (v, r) => {
        const meta = SURPLUS_STATE_META[v] || { label: r.state_label || v, color: "default" };
        return (
          <Tag color={meta.color} variant="filled" style={{ marginInlineEnd: 0 }}>
            {meta.label}
          </Tag>
        );
      },
    },
  ];

  const overviewTopbarTitle = (
    <div className="wb-header-tabs" role="tablist" aria-label="供需监测视图切换">
      <button
        type="button"
        role="tab"
        aria-selected={overviewTab === "overview"}
        className={`wb-header-tab ${overviewTab === "overview" ? "is-active" : ""}`}
        onClick={() => setOverviewTab("overview")}
      >
        供需全景
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={overviewTab === "shortages"}
        className={`wb-header-tab ${overviewTab === "shortages" ? "is-active" : ""}`}
        onClick={() => setOverviewTab("shortages")}
      >
        缺药登记
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={overviewTab === "transfer"}
        className={`wb-header-tab ${overviewTab === "transfer" ? "is-active" : ""}`}
        onClick={() => setOverviewTab("transfer")}
      >
        跨院调剂
      </button>
    </div>
  );

  if (canView && cockpitOpen) {
    return (
      <CockpitView
        orgs={orgs}
        scope={scope}
        onChangeScope={onChangeScope}
        month={month}
        months={months}
        onChangeMonth={onChangeMonth}
        overview={overview}
        matching={matching}
        shortages={shortages}
        surplusReports={surplusReports}
        refreshKey={refreshKey}
        onClose={closeCockpit}
        onOpenMonograph={onOpenMonograph}
        onDrillShortages={(orgId, source) => openShortageDetails(orgId, "all", source)}
        onDrillForecast={(filter) => openForecastTab(filter)}
        onDrillTransfer={(view, subFilter) => openTransferTab(view, subFilter)}
        onAskAgent={handleAskAgentFromTransfer}
      />
    );
  }

  return (
    <AdminLayout
      portal="commission"
      serviceMode={serviceMode}
      peerUrls={peerUrls}
      brandTitle={serviceMode === "agent" ? "湖北省数字药政智能体" : "湖北省药事工作台"}
      actorLabel={scope === "hubei" ? "省卫健委药政处" : currentScopeLabel}
      orgs={orgs}
      activeScopeKey={scope}
      navItems={canView ? navItems : []}
      activeNav={activeNav}
      onSelectNav={handleSelectNav}
      onNewChatTask={() => {
        onNewChat?.();
        setActiveNav("chat");
      }}
      isNewChatActive={isNewChatActive}
      threads={canView ? threads : []}
      activeThreadId={activeThreadId}
      onSelectThread={(id) => {
        onSelectThread?.(id);
        setActiveNav("chat");
      }}
      onDeleteThread={onDeleteThread}
      month={month}
      months={months}
      onChangeMonth={onChangeMonth}
      showMonthFilter={showMonthFilter}
      onSwitchPortal={onSwitchPortal}
      onSwitchOrganization={onSwitchOrganization}
      onQuickSearchDrugs={() => setActiveNav("catalog")}
      onResetDemo={onResetDemo}
      resetting={resetting}
      boot={boot}
      isDark={isDark}
      onToggleTheme={onToggleTheme}
      isChatView={isChatView}
      scrollResetKey={overviewTab}
      pageTitle={
        isChatView
          ? (canView && activeThread?.title) || "药事智能体"
          : activeNav === "overview"
            ? overviewTopbarTitle
            : `${currentScopeLabel} · ${NAV_TITLES[activeNav] || ""}`
      }
      headerExtra={
        <Space size={8}>
          {activeNav === "overview" && (
            <button type="button" className="wb-cockpit-entry" onClick={openCockpit} title="进入深色科技感数据驾驶舱">
              <span className="wb-cockpit-dot" />
              <RadarChartOutlined style={{ fontSize: 13 }} />
              <span>数据驾驶舱</span>
            </button>
          )}
          {boot?.actor?.is_simulated_account && (
            <>
              <Tag color="orange" style={{ margin: 0 }}>
                模拟账号 · {boot.actor.role_name}
              </Tag>
              <Button size="small" onClick={() => onSwitchOrganization?.("admin", "hubei")}>
                返回运营后台
              </Button>
            </>
          )}
        </Space>
      }
    >
      {/* 视图 0：WorkBuddy 对话任务视图（空态居中 / 对话态 Bubble.List 在上 + Sender 吸底） */}
      {boot?.actor && !canView && <Empty description="当前角色没有查看供需全景与库存的权限" />}
      {isChatView && canView && (
        <AgentChatPane
          thread={activeThread}
          running={runningChat}
          skills={skills}
          strictSkills={Boolean(boot?.enabled_skills)}
          actor={boot?.actor}
          scope={scope}
          scopeOptions={chatScopeOptions}
          onChangeScope={onChangeScope}
          month={month}
          months={months}
          onChangeMonth={onChangeMonth}
          modelName={boot?.llm?.model || "deepseek-flash"}
          modelOptions={modelOptions}
          defaultReasoningEffort={defaultReasoningEffort}
          reasoningEffortOptions={reasoningEffortOptions}
          officeReady={officeReady}
          keyConfigured={keyConfigured}
          isDark={isDark}
          onSubmitQuestion={onSubmitChat}
          onCancelRun={onCancelChat}
          onExportTurnBrief={onExportTurnBrief}
          onExportTurnPdf={onExportTurnPdf}
          onPreviewTurnDoc={onPreviewTurnDoc}
          onToggleTurnHandoff={onToggleTurnHandoff}
          onRevealDone={onRevealDone}
          onOpenMonograph={onOpenMonograph}
          onToast={onToast}
        />
      )}

      {/* 视图 1A：省级 / 医共体供需全景（顶部 Tab「供需全景」） */}
      {activeNav === "overview" && overviewTab === "overview" && overview && (
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <Row gutter={[14, 14]}>
            <Col xs={24} sm={12} lg={6}>
              <Card
                className="dsh-kpi-card dsh-kpi-card--blue is-clickable"
                size="small"
                onClick={() => openShortageDetails("all", "all")}
              >
                <Flex align="flex-start" justify="space-between" gap={10}>
                  <Statistic title="新增患者缺药登记" value={kpi?.registered ?? 0} suffix="笔" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <MedicineBoxOutlined />
                  </span>
                </Flex>
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span>涉 {kpi?.varieties ?? 0} 品规</span>
                  <span style={{ fontWeight: 500, color: (kpi?.pending ?? 0) > 0 ? token.colorError : token.colorPrimary }}>
                    {(kpi?.pending ?? 0) > 0 ? `未满足 ${kpi.pending} 笔 →` : "查看明细 →"}
                  </span>
                </Flex>
              </Card>
            </Col>

            <Col xs={24} sm={12} lg={6}>
              <Card
                className="dsh-kpi-card dsh-kpi-card--danger is-clickable"
                size="small"
                onClick={() => openInventoryNav("high")}
              >
                <Flex align="flex-start" justify="space-between" gap={10}>
                  <Statistic
                    title="14 天断货高危品规"
                    value={inv?.high_risk_count ?? 0}
                    formatter={inv?.snapshot_available ? undefined : () => "缺数"}
                    suffix={inv?.snapshot_available ? "条" : undefined}
                  />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <AlertOutlined />
                  </span>
                </Flex>
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span>零库存 {inv?.snapshot_available ? inv.zero_stock_count : "—"} 条</span>
                  <span style={{ fontWeight: 500, color: (inv?.high_risk_count ?? 0) > 0 ? token.colorError : token.colorTextSecondary }}>
                    智能库管 →
                  </span>
                </Flex>
              </Card>
            </Col>

            <Col xs={24} sm={12} lg={6}>
              <Card
                className="dsh-kpi-card dsh-kpi-card--amber is-clickable"
                size="small"
                onClick={() => openTransferTab("priority", "cold_near")}
              >
                <Flex align="flex-start" justify="space-between" gap={10}>
                  <Statistic
                    title="近效期预警批次"
                    value={inv?.near_expiry_count ?? 0}
                    formatter={inv?.snapshot_available ? undefined : () => "缺数"}
                    suffix={inv?.snapshot_available ? "批" : undefined}
                  />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <ClockCircleOutlined />
                  </span>
                </Flex>
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span>冷链风险 {inv?.snapshot_available ? inv.cold_chain_alert_count : "—"} 条</span>
                  <span style={{ fontWeight: 500, color: token.colorTextSecondary }}>冷链/临期把关 →</span>
                </Flex>
              </Card>
            </Col>

            <Col xs={24} sm={12} lg={6}>
              <Card
                className="dsh-kpi-card dsh-kpi-card--teal is-clickable"
                size="small"
                onClick={() => openTransferTab("priority", "all")}
              >
                <Flex align="flex-start" justify="space-between" gap={10}>
                  <Statistic
                    title="跨院可调剂建议"
                    value={matching?.matches?.length ?? 0}
                    formatter={inv?.snapshot_available ? undefined : () => "缺数"}
                    suffix={inv?.snapshot_available ? "组" : undefined}
                  />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <SwapOutlined />
                  </span>
                </Flex>
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span>在途调拨 {matching?.active_dispatches?.length ?? 0} 单</span>
                  <span style={{ fontWeight: 500, color: token.colorPrimary }}>进入跨院调剂 →</span>
                </Flex>
              </Card>
            </Col>
          </Row>

          <Row gutter={[16, 16]}>
            <Col xs={24} lg={12}>
              <Card
                title="近三月门急诊用药趋势与患者缺药联动"
                extra={<Tag variant="filled">处方消耗（T+1 脱敏）</Tag>}
              >
                {trendChartConfig && (
                  <DualAxes key={`trend-${isDark ? "dark" : "light"}`} {...trendChartConfig} />
                )}
                <Text type="secondary" style={{ display: "block", marginTop: 8, fontSize: 12 }}>
                  {overview?.as_of && `截至 ${overview.as_of}，柱形按发药包装数量汇总，折线按患者登记笔数汇总。`}
                </Text>
              </Card>
            </Col>

            <Col xs={24} lg={12}>
              <Card
                title="各治疗领域发药量（包装单位）"
                extra={<Tag variant="filled">单归属不重复累加</Tag>}
              >
                {categoryChartConfig && (
                  <Bar key={`category-${isDark ? "dark" : "light"}`} {...categoryChartConfig} />
                )}
                <Flex wrap="wrap" gap={6} align="center" style={{ marginTop: 8 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    处方关联诊断（按张数降序，≠发病率）：
                  </Text>
                  {sortedDiagnoses.map((d) => (
                    <Tag key={d.diag_name} variant="filled" style={{ marginInlineEnd: 0 }}>
                      {d.diag_name}（{d.pres_count}张）
                    </Tag>
                  ))}
                </Flex>
              </Card>
            </Col>
          </Row>

          <Card
            title="各医疗机构缺药办结汇总"
            extra={
              <Space size={8}>
                <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
                  最新有记录 {recentActiveCoverage.length} 家（共接入 {overview.hospital_count} 家）
                </Tag>
                <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openShortageDetails("all", "all")}>
                  全部明细 →
                </Button>
              </Space>
            }
            styles={{ body: { padding: 0 } }}
          >
            {recentActiveCoverage.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="本期暂无缺药登记记录" style={{ padding: "28px 0" }} />
            ) : (
              <Table
                rowKey="org_id"
                size="small"
                columns={coverageColumns}
                dataSource={recentActiveCoverage}
                pagination={false}
                scroll={{ x: 800 }}
              />
            )}
          </Card>
        </Space>
      )}

      {/* 视图 1B：缺药登记明细（顶部 Tab「缺药登记」，区分患者登记与医院余缺登记两本独立台账） */}
      {activeNav === "overview" && overviewTab === "shortages" && (
        <Space orientation="vertical" size={14} style={{ width: "100%" }}>
          <Flex align="center" justify="space-between" wrap="wrap" gap={10}>
            <Segmented
              key={`src-${shortages.length}-${surplusReports.length}`}
              value={shortageSource}
              onChange={(v) => setShortageSource(String(v))}
              options={[
                { label: `患者登记 (${shortages.length})`, value: "patient" },
                { label: `医院余缺登记 (${surplusReports.length})`, value: "hospital" },
              ]}
            />
            {shortageSource === "hospital" && (
              <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
                云药房 2.4 机构台账 · 与患者登记独立统计
              </Tag>
            )}
          </Flex>

          {shortageSource === "patient" ? (
            <>
              <Flex align="center" justify="space-between" wrap="wrap" gap={10}>
                <div className="wb-filter-pills" role="tablist" aria-label="办理进度筛选">
                  {statusPillOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="tab"
                      aria-selected={shortageStatusFilter === opt.value}
                      className={`wb-filter-pill tabular-nums ${shortageStatusFilter === opt.value ? "is-active" : ""}`}
                      onClick={() => setShortageStatusFilter(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <Space size={8} wrap>
                  {scopedOrgs.length > 1 && (
                    <Select
                      size="small"
                      style={{ width: 210 }}
                      value={shortageOrgFilter}
                      onChange={setShortageOrgFilter}
                      options={[
                        { value: "all", label: "全部接入机构" },
                        ...scopedOrgs.map((o) => ({ value: o.std_org_id, label: o.dept_name })),
                      ]}
                    />
                  )}
                  <Select
                    size="small"
                    style={{ width: 132 }}
                    value={shortageVerifyFilter}
                    onChange={setShortageVerifyFilter}
                    options={[
                      { value: "all", label: "全部核实原因" },
                      { value: "待核实", label: "待核实" },
                      { value: "临时断货", label: "临时断货" },
                      { value: "院内未配备", label: "院内未配备" },
                      { value: "规格不符", label: "规格不符" },
                    ]}
                  />
                  <Input
                    size="small"
                    allowClear
                    prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                    placeholder="搜药名或单号"
                    style={{ width: 168 }}
                    value={shortageQuery}
                    onChange={(e) => setShortageQuery(e.target.value)}
                  />
                  {hasShortageFilters && (
                    <Button
                      size="small"
                      icon={<UndoOutlined />}
                      onClick={() => {
                        setShortageOrgFilter("all");
                        setShortageStatusFilter("all");
                        setShortageVerifyFilter("all");
                        setShortageQuery("");
                      }}
                    >
                      重置
                    </Button>
                  )}
                </Space>
              </Flex>

              <Card styles={{ body: { padding: 0 } }}>
                {filteredShortages.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选条件下暂无患者缺药登记记录" style={{ padding: "36px 0" }} />
                ) : (
                  <Table
                    rowKey="id"
                    size="small"
                    columns={shortageColumns}
                    dataSource={filteredShortages}
                    pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
                    scroll={{ x: 1100 }}
                  />
                )}
              </Card>
            </>
          ) : (
            <>
              <Flex align="center" justify="space-between" wrap="wrap" gap={10}>
                <div className="wb-filter-pills" role="tablist" aria-label="医院余缺类型筛选">
                  {surplusTypePillOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="tab"
                      aria-selected={surplusTypeFilter === opt.value}
                      className={`wb-filter-pill tabular-nums ${surplusTypeFilter === opt.value ? "is-active" : ""}`}
                      onClick={() => setSurplusTypeFilter(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <Space size={8} wrap>
                  {scopedOrgs.length > 1 && (
                    <Select
                      size="small"
                      style={{ width: 210 }}
                      value={surplusOrgFilter}
                      onChange={setSurplusOrgFilter}
                      options={[
                        { value: "all", label: "全部接入机构" },
                        ...scopedOrgs.map((o) => ({ value: o.std_org_id, label: o.dept_name })),
                      ]}
                    />
                  )}
                  <Select
                    size="small"
                    style={{ width: 120 }}
                    value={surplusStateFilter}
                    onChange={setSurplusStateFilter}
                    options={[
                      { value: "all", label: "全部状态" },
                      { value: "0", label: "待提交" },
                      { value: "1", label: "已提交" },
                      { value: "2", label: "已上报" },
                      { value: "4", label: "调拨中" },
                      { value: "5", label: "已完成" },
                      { value: "3", label: "已撤单" },
                    ]}
                  />
                  <Input
                    size="small"
                    allowClear
                    prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                    placeholder="搜药名、单号或批号"
                    style={{ width: 176 }}
                    value={surplusQuery}
                    onChange={(e) => setSurplusQuery(e.target.value)}
                  />
                  {hasSurplusFilters && (
                    <Button
                      size="small"
                      icon={<UndoOutlined />}
                      onClick={() => {
                        setSurplusOrgFilter("all");
                        setSurplusTypeFilter("all");
                        setSurplusStateFilter("all");
                        setSurplusQuery("");
                      }}
                    >
                      重置
                    </Button>
                  )}
                </Space>
              </Flex>

              <Card styles={{ body: { padding: 0 } }}>
                {filteredSurplusReports.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选条件下暂无医院余缺登记记录" style={{ padding: "36px 0" }} />
                ) : (
                  <Table
                    rowKey="id"
                    size="small"
                    columns={surplusColumns}
                    dataSource={filteredSurplusReports}
                    pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
                    scroll={{ x: 1020 }}
                  />
                )}
              </Card>
            </>
          )}
        </Space>
      )}

      {/* 视图 1C：跨院调剂（顶部 Tab「跨院调剂」，集成 AI 数智人药师把关与双端用药交代） */}
      {activeNav === "overview" && overviewTab === "transfer" && !transferData && (
        <Card loading={!transferFocus || focusedResult?.focus !== transferFocus}>
          {focusedResult?.error && <Empty description={focusedResult.error}>
            <Button onClick={() => openTransferTab(transferInit.view, transferInit.subFilter, transferInit.query, { ...transferFocus })}>重试</Button>
          </Empty>}
        </Card>
      )}
      {activeNav === "overview" && overviewTab === "transfer" && transferData && (
        <TransferDispatchPanel
          matching={transferData}
          focus={transferFocus}
          onClearFocus={() => openTransferTab("all")}
          scopeLabel={currentScopeLabel}
          month={month}
          initialView={transferInit.view}
          initialSubFilter={transferInit.subFilter}
          initialQuery={transferInit.query}
          viewSyncKey={transferInit.key}
          onOpenMonograph={onOpenMonograph}
          onOpenShortages={(orgId) => openShortageDetails(orgId, "all")}
          onAskAgent={handleAskAgentFromTransfer}
          onToast={onToast}
        />
      )}

      {/* 视图 2：智能库管（省级 / 医共体库存水位、多情景推演与分流备药） */}
      {activeNav === "inventory" && (
        <InventoryForecastPanel
          mode="commission"
          scope={scope}
          scopeLabel={currentScopeLabel}
          month={month}
          scopedOrgs={scopedOrgs}
          refreshKey={refreshKey}
          isDark={isDark}
          initialPillFilter={forecastInit.filter}
          filterSyncKey={forecastInit.key}
          onOpenMonograph={onOpenMonograph}
          onJumpTransfer={(focus) => openTransferTab("all", "all", "", { ...focus, scope, month })}
          onAskAgent={handleAskAgentFromTransfer}
          onToast={onToast}
        />
      )}

      {/* 视图 2：说明书资料库 */}
      {activeNav === "catalog" && <DrugCatalogPanel onOpenMonograph={onOpenMonograph} />}
    </AdminLayout>
  );
}
