import React, { useEffect, useMemo, useState } from "react";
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
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  theme,
} from "antd";
import {
  ArrowRightOutlined,
  DashboardOutlined,
  MedicineBoxOutlined,
  ReadOutlined,
  SearchOutlined,
  SwapOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { Bar, DualAxes } from "@ant-design/plots";
import { api } from "../api";
import AdminLayout from "./AdminLayout";
import AgentChatPane from "./AgentChatPane";
import DrugCatalogPanel from "./DrugCatalogPanel";

const { Text } = Typography;

const NAV_TITLES = {
  chat: "药事智能体",
  overview: "供需全景",
  matching: "跨院余缺撮合调度",
  catalog: "37 字段说明书资料库",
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
  onToggleTurnHandoff,
  onRevealDone,
}) {
  // 默认打开 WorkBuddy 客户端对话首页，左侧清晰提供全部业务模块入口
  const [activeNav, setActiveNav] = useState("chat");
  const [overviewTab, setOverviewTab] = useState("overview");
  const [overview, setOverview] = useState(null);
  const [matching, setMatching] = useState(null);
  const [shortages, setShortages] = useState([]);
  const [shortageOrgFilter, setShortageOrgFilter] = useState("all");
  const [shortageStatusFilter, setShortageStatusFilter] = useState("all");
  const [shortageVerifyFilter, setShortageVerifyFilter] = useState("all");
  const [shortageQuery, setShortageQuery] = useState("");
  const { token } = theme.useToken();

  useEffect(() => {
    let active = true;
    Promise.all([api.overview(scope, month), api.matching(scope, month), api.shortages(scope, month)])
      .then(([ov, mt, sh]) => {
        if (!active) return;
        setOverview(ov);
        setMatching(mt);
        setShortages(sh?.items || []);
      })
      .catch((e) => active && onToast?.(e.message, "error"));
    return () => { active = false; };
  }, [scope, month, refreshKey]);

  const scopedOrgs = useMemo(() => {
    if (scope === "hubei") return orgs;
    if (scope.startsWith("YGT_")) return orgs.filter((o) => o.ygt_id === scope);
    return orgs.filter((o) => o.std_org_id === scope);
  }, [orgs, scope]);

  useEffect(() => {
    if (shortageOrgFilter !== "all" && !scopedOrgs.some((o) => o.std_org_id === shortageOrgFilter)) {
      setShortageOrgFilter("all");
    }
  }, [scopedOrgs, shortageOrgFilter]);

  const openShortageDetails = (targetOrgId = "all", targetStatus = "all") => {
    setShortageOrgFilter(targetOrgId);
    setShortageStatusFilter(targetStatus);
    setShortageVerifyFilter("all");
    setShortageQuery("");
    setActiveNav("overview");
    setOverviewTab("shortages");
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
    const pedColor = isDark ? "#3B82F6" : "#1677FF";
    const otherColor = isDark ? "#1E3A8A" : "#BFDBFE";
    const lineColor = isDark ? "#EF4444" : "#DC2626";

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
              ? "#3B82F6"
              : "#1677FF"
            : isDark
            ? "#1E40AF"
            : "#60A5FA",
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

  const navItems = [
    { key: "overview", label: "供需全景", icon: <DashboardOutlined /> },
    {
      key: "matching",
      label: "跨院余缺撮合",
      icon: <SwapOutlined />,
      badge: matching?.matches?.length ?? 0,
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

  const dispatchColumns = [
    {
      title: "调剂品规",
      key: "drug",
      render: (_, r) => (
        <Space size={6}>
          <Text strong>{r.common_name}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {r.spec}
          </Text>
        </Space>
      ),
    },
    { title: "调出机构", dataIndex: "donor_name", key: "donor_name" },
    { title: "接收机构", dataIndex: "receiver_name", key: "receiver_name" },
    {
      title: "调拨数量",
      key: "qty",
      align: "right",
      render: (_, r) => (
        <span className="tabular-nums" style={{ fontWeight: 600 }}>
          {r.transfer_quantity} {r.pkg_unit}
        </span>
      ),
    },
    {
      title: "当前进度",
      key: "state",
      render: (_, r) => {
        const inTransit = r.state === "2" && (r.response_state === "0" || r.response_state === "1");
        return (
          <Tag variant="filled" color={inTransit ? "processing" : "default"}>
            {inTransit ? "已核准在途" : r.response_state === "2" ? "已入库办结" : "待调出院响应"}
          </Tag>
        );
      },
    },
    {
      title: "申请时间",
      dataIndex: "submit_time",
      key: "submit_time",
      render: (v) => (
        <Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>
          {String(v || "").slice(0, 16)}
        </Text>
      ),
    },
  ];

  const isChatView = activeNav === "chat";
  const isNewChatActive = isChatView && (!activeThread || activeThread.turns.length === 0);
  const showMonthFilter = activeNav === "overview";

  const handleSelectNav = (key) => {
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
    </div>
  );

  return (
    <AdminLayout
      portal="commission"
      actorLabel={scope === "hubei" ? "省卫健委药政处" : currentScopeLabel}
      orgs={orgs}
      activeScopeKey={scope}
      navItems={navItems}
      activeNav={activeNav}
      onSelectNav={handleSelectNav}
      onNewChatTask={() => {
        onNewChat?.();
        setActiveNav("chat");
      }}
      isNewChatActive={isNewChatActive}
      threads={threads}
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
          ? activeThread?.title || "药事智能体"
          : activeNav === "overview"
            ? overviewTopbarTitle
            : `${currentScopeLabel} · ${NAV_TITLES[activeNav] || ""}`
      }
    >
      {/* 视图 0：WorkBuddy 对话任务视图（空态居中 / 对话态 Bubble.List 在上 + Sender 吸底） */}
      {isChatView && (
        <AgentChatPane
          thread={activeThread}
          running={runningChat}
          skills={skills}
          scope={scope}
          scopeOptions={chatScopeOptions}
          onChangeScope={onChangeScope}
          month={month}
          months={months}
          onChangeMonth={onChangeMonth}
          modelName={boot?.llm?.model || "deepseek-flash"}
          keyConfigured={keyConfigured}
          isDark={isDark}
          onSubmitQuestion={onSubmitChat}
          onCancelRun={onCancelChat}
          onExportTurnBrief={onExportTurnBrief}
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
                className="dsh-kpi-card is-clickable"
                size="small"
                onClick={() => openShortageDetails("all", "all")}
              >
                <Statistic title="新增患者缺药登记" value={kpi?.registered ?? 0} suffix="笔" />
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span>涉 {kpi?.varieties ?? 0} 品规</span>
                  <span style={{ color: (kpi?.pending ?? 0) > 0 ? token.colorError : token.colorPrimary }}>
                    {(kpi?.pending ?? 0) > 0 ? `未满足 ${kpi.pending} 笔 →` : "查看明细 →"}
                  </span>
                </Flex>
              </Card>
            </Col>

            <Col xs={24} sm={12} lg={6}>
              <Card
                className="dsh-kpi-card is-clickable"
                size="small"
                onClick={() => setActiveNav("matching")}
              >
                <Statistic
                  title="14 天断货高危品规"
                  value={inv?.high_risk_count ?? 0}
                  formatter={inv?.snapshot_available ? undefined : () => "缺数"}
                  suffix={inv?.snapshot_available ? "条" : undefined}
                />
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span>零库存 {inv?.snapshot_available ? inv.zero_stock_count : "—"} 条</span>
                  <span>预警 {inv?.snapshot_available ? inv.medium_risk_count : "—"} 条</span>
                </Flex>
              </Card>
            </Col>

            <Col xs={24} sm={12} lg={6}>
              <Card
                className="dsh-kpi-card is-clickable"
                size="small"
                onClick={() => setActiveNav("matching")}
              >
                <Statistic
                  title="近效期预警批次"
                  value={inv?.near_expiry_count ?? 0}
                  formatter={inv?.snapshot_available ? undefined : () => "缺数"}
                  suffix={inv?.snapshot_available ? "批" : undefined}
                />
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span>冷链风险 {inv?.snapshot_available ? inv.cold_chain_alert_count : "—"} 条</span>
                  <span style={{ color: token.colorPrimary }}>临期优先周转 →</span>
                </Flex>
              </Card>
            </Col>

            <Col xs={24} sm={12} lg={6}>
              <Card
                className="dsh-kpi-card is-clickable"
                size="small"
                onClick={() => setActiveNav("matching")}
              >
                <Statistic
                  title="跨院可撮合调剂"
                  value={matching?.matches?.length ?? 0}
                  formatter={inv?.snapshot_available ? undefined : () => "缺数"}
                  suffix={inv?.snapshot_available ? "组" : undefined}
                />
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span>在途调拨 {matching?.active_dispatches?.length ?? 0} 单</span>
                  <span style={{ color: token.colorPrimary }}>查看调剂建议 →</span>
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

      {/* 视图 1B：缺药登记明细（顶部 Tab「缺药登记」，省端/医共体只读督办台账） */}
      {activeNav === "overview" && overviewTab === "shortages" && (
        <Space orientation="vertical" size={14} style={{ width: "100%" }}>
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
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选条件下暂无缺药登记记录" style={{ padding: "36px 0" }} />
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
        </Space>
      )}

      {/* 视图 2：跨院余缺撮合调度（补齐在途调拨跟踪表与进入接收院处置动作） */}
      {activeNav === "matching" && matching && (
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          {matching.spec_conversion_alerts?.length > 0 && (
            <Alert
              type="warning"
              showIcon
              title="规格换算与剂型红线提示"
              description={`${matching.spec_conversion_alerts[0].donor_org}现存临期 ${matching.spec_conversion_alerts[0].drug}（${matching.spec_conversion_alerts[0].inventory_num} 盒）。${matching.spec_conversion_alerts[0].warning}`}
            />
          )}

          <Card
            title="跨院余缺智能撮合建议（含 37 字段说明书核查）"
            extra={<Tag variant="filled">可撮合 {matching.matches.length} 组</Tag>}
          >
            <Row gutter={[14, 14]}>
              {matching.matches.map((m) => (
                <Col xs={24} md={12} key={m.match_id}>
                  <Card size="small" style={{ height: "100%" }}>
                    <Flex align="flex-start" justify="space-between" gap={10}>
                      <div style={{ minWidth: 0 }}>
                        <Button
                          type="link"
                          style={{ padding: 0, height: "auto", fontSize: 14.5, fontWeight: 600 }}
                          onClick={() => onOpenMonograph(m.std_drug_id)}
                        >
                          {m.common_name}（{m.spec}）
                        </Button>
                        <div style={{ marginTop: 6 }}>
                          <Space size={[6, 6]} wrap>
                            <Tag variant="filled">{m.channel_label}</Tag>
                            {m.storage_mode === "cold_chain" && <Tag color="error">2-8℃ 冷链</Tag>}
                            {m.donor_near_expiry && <Tag variant="filled">临期优先周转</Tag>}
                          </Space>
                        </div>
                      </div>
                      <div style={{ textAlign: "right", flexShrink: 0 }} className="tabular-nums">
                        <Text type="secondary" style={{ fontSize: 11 }}>
                          建议调拨
                        </Text>
                        <div style={{ fontSize: 18, fontWeight: 700 }}>
                          {m.suggested_transfer_qty} {m.pkg_unit}
                        </div>
                      </div>
                    </Flex>

                    <Flex
                      align="center"
                      justify="space-between"
                      style={{
                        marginTop: 10,
                        padding: "7px 10px",
                        borderRadius: 8,
                        background: token.colorFillAlter,
                        fontSize: 12,
                      }}
                    >
                      <span>
                        <Text type="secondary">调出：</Text>
                        <Text strong>{m.donor_org}</Text>（余 {m.donor_surplus}）
                      </span>
                      <ArrowRightOutlined style={{ color: token.colorTextTertiary }} />
                      <span>
                        <Text type="secondary">接收：</Text>
                        <Text strong>{m.receiver_org}</Text>（现 {m.receiver_stock}）
                      </span>
                    </Flex>

                    <Space orientation="vertical" size={3} style={{ width: "100%", marginTop: 8, fontSize: 12 }}>
                      {m.monograph_checks.map((chk, idx) => (
                        <Text key={idx} type="secondary" style={{ fontSize: 12 }}>
                          • {chk}
                        </Text>
                      ))}
                    </Space>

                    <Flex justify="flex-end" style={{ marginTop: 10 }}>
                      <Button
                        size="small"
                        icon={<ArrowRightOutlined />}
                        iconPlacement="end"
                        onClick={() => openShortageDetails(m.receiver_org_id, "all")}
                      >
                        查看该院缺药
                      </Button>
                    </Flex>
                  </Card>
                </Col>
              ))}
            </Row>
          </Card>

          {matching.active_dispatches?.length > 0 && (
            <Card
              title="医共体调拨单在途与履约跟踪（云药房 2.5 台账）"
              styles={{ body: { padding: 0 } }}
            >
              <Table
                rowKey="id"
                size="small"
                columns={dispatchColumns}
                dataSource={matching.active_dispatches}
                pagination={false}
                scroll={{ x: 680 }}
              />
            </Card>
          )}
        </Space>
      )}

      {/* 视图 3：37 字段说明书资料库 */}
      {activeNav === "catalog" && <DrugCatalogPanel onOpenMonograph={onOpenMonograph} />}
    </AdminLayout>
  );
}
