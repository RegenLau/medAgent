import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button,
  Card,
  Col,
  Empty,
  Flex,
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
  AuditOutlined,
  CheckCircleOutlined,
  FileTextOutlined,
  MedicineBoxOutlined,
  RadarChartOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  TruckOutlined,
} from "@ant-design/icons";
import { api } from "../api";
import AdminLayout from "./AdminLayout";
import AgentChatPane from "./AgentChatPane";
import { DeliveryLedgerPanel } from "./commission/CommissionLedgerPanels";
import {
  CatalogGovernancePanel,
  EssentialDrugPanel,
  PrescriptionAuditRulesPanel,
  SyndromeWarningPanel,
} from "./commission/CommissionGovernancePanels";

const { Text } = Typography;

const SURPLUS_STATE_META = {
  "0": { label: "待提交", color: "default" },
  "1": { label: "已提交", color: "processing" },
  "2": { label: "已上报", color: "warning" },
  "3": { label: "已撤单", color: "default" },
  "4": { label: "调拨中", color: "processing" },
  "5": { label: "已完成", color: "success" },
};

const RISK_META = {
  high: { label: "14天断货高危", color: "error" },
  medium: { label: "库存偏紧关注", color: "warning" },
  safe: { label: "库存平稳", color: "success" },
};

const FALLBACK_COMMISSION_SCOPES = [
  { id: "hubei", label: "湖北省卫健委药政处（全省试点）", short_label: "省卫健委", tier: "province", tier_label: "省级", area_prefix: "", parent_id: "" },
  { id: "CITY_4212", label: "咸宁市卫健委", short_label: "咸宁市", tier: "city", tier_label: "市州级", area_prefix: "4212", parent_id: "hubei" },
  { id: "CITY_4228", label: "恩施州卫健委", short_label: "恩施州", tier: "city", tier_label: "市州级", area_prefix: "4228", parent_id: "hubei" },
  { id: "COUNTY_421222", label: "通城县卫健局", short_label: "通城县", tier: "county", tier_label: "区县级", area_prefix: "421222", parent_id: "CITY_4212" },
  { id: "COUNTY_422828", label: "鹤峰县卫健局", short_label: "鹤峰县", tier: "county", tier_label: "区县级", area_prefix: "422828", parent_id: "CITY_4228" },
];

const GOV_AUDIT_SUBTABS = [
  { key: "governance", label: "目录治理" },
  { key: "audit", label: "处方抽查与规则" },
];

const MODULE_TITLES = {
  syndrome: "五大症候群预警",
  delivery: "供应商监测分析",
  essential: "基本药物配备使用分析",
  inventory: "重点药品库存预警",
};

/**
 * 湖北省数智药政智能体工作台：
 * - 默认首页：数智药政智能体（覆盖 5 大药政模块快捷问数与自然语言自定主题报告）；
 * - 侧边栏 5 个独立业务入口：目录与处方抽查（目录治理 / 处方抽查与规则）、五大症候群预警、供应商监测、基本药物分析、库存预警，
 *   与智能体 MCP 只读工具共用同一数据源，并支持省级自定义审核规则现场启停与新增即时生效。
 */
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
  const [requestedNav, setActiveNav] = useState("chat");
  const [govSubTab, setGovSubTab] = useState("governance");
  const canView = Boolean(boot?.actor?.permissions?.includes("view_overview"));
  const activeNav = canView ? requestedNav : "chat";

  const [governanceData, setGovernanceData] = useState(null);
  const [auditData, setAuditData] = useState(null);
  const [syndromeData, setSyndromeData] = useState(null);
  const [deliveryData, setDeliveryData] = useState(null);
  const [essentialData, setEssentialData] = useState(null);
  const [inventoryData, setInventoryData] = useState(null);
  const [overview, setOverview] = useState(null);
  const [shortages, setShortages] = useState([]);
  const [surplusReports, setSurplusReports] = useState([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [mutatingRuleId, setMutatingRuleId] = useState("");

  const [inventorySubTab, setInventorySubTab] = useState("alerts");
  const [invRiskFilter, setInvRiskFilter] = useState("alert");
  const [invQuery, setInvQuery] = useState("");
  const [shortageOrgFilter, setShortageOrgFilter] = useState("all");
  const [shortageStatusFilter, setShortageStatusFilter] = useState("all");
  const [shortageQuery, setShortageQuery] = useState("");
  const [surplusOrgFilter, setSurplusOrgFilter] = useState("all");
  const [surplusTypeFilter, setSurplusTypeFilter] = useState("all");
  const [surplusQuery, setSurplusQuery] = useState("");
  const { token } = theme.useToken();

  const commissionScopes = useMemo(
    () => (boot?.commission_scopes?.length > 0 ? boot.commission_scopes : FALLBACK_COMMISSION_SCOPES),
    [boot?.commission_scopes]
  );

  // 拉取 6 大台账与智能体同源数据
  useEffect(() => {
    let active = true;
    if (!canView) return;
    setLedgerLoading(true);
    Promise.all([
      api.catalogGovernance(scope),
      api.prescriptionAudit(scope, month),
      api.syndromeWarning(scope, month),
      api.deliveryPerformance(scope, month),
      api.essentialDrugs(scope, month),
      api.inventory(scope, { month }),
      api.overview(scope, month),
      api.shortages(scope, month),
      api.surplus(scope, month),
    ])
      .then(([gov, aud, syn, dlv, ess, inv, ov, sh, sp]) => {
        if (!active) return;
        setGovernanceData(gov);
        setAuditData(aud);
        setSyndromeData(syn);
        setDeliveryData(dlv);
        setEssentialData(ess);
        setInventoryData(inv);
        setOverview(ov);
        setShortages(sh?.items || []);
        setSurplusReports(sp?.items || []);
      })
      .catch((e) => active && onToast?.(e.message, "error"))
      .finally(() => {
        if (active) setLedgerLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scope, month, refreshKey, canView]);

  const refreshAuditNow = useCallback(async () => {
    try {
      const aud = await api.prescriptionAudit(scope, month);
      setAuditData(aud);
    } catch (e) {
      onToast?.(e.message, "error");
    }
  }, [scope, month, onToast]);

  const handleToggleAuditRule = useCallback(
    async (ruleId, enabled) => {
      setMutatingRuleId(ruleId);
      try {
        const res = await api.toggleAuditRule(ruleId, enabled);
        await refreshAuditNow();
        onToast?.(
          `规则 ${res?.item?.rule_code || ""} 已${enabled ? "启用" : "停用"}，处方抽查命中数已实时重算。`,
          "success"
        );
      } catch (e) {
        onToast?.(e.message, "error");
      } finally {
        setMutatingRuleId("");
      }
    },
    [refreshAuditNow, onToast]
  );

  const handleCreateAuditRule = useCallback(
    async (payload) => {
      try {
        const res = await api.createAuditRule(payload);
        await refreshAuditNow();
        onToast?.(
          `已新增省级规则「${res?.item?.rule_code || ""} ${res?.item?.rule_name || ""}」，处方抽查与智能体工具已同步生效。`,
          "success"
        );
      } catch (e) {
        onToast?.(e.message, "error");
        throw e;
      }
    },
    [refreshAuditNow, onToast]
  );

  const scopedOrgs = useMemo(() => {
    if (scope === "hubei") return orgs;
    const adminMeta = commissionScopes.find((s) => s.id === scope);
    if (adminMeta?.area_prefix) {
      return orgs.filter((o) => String(o.area_code || "").startsWith(adminMeta.area_prefix));
    }
    if (scope.startsWith("YGT_")) return orgs.filter((o) => o.ygt_id === scope);
    return orgs.filter((o) => o.std_org_id === scope);
  }, [orgs, scope, commissionScopes]);

  useEffect(() => {
    if (shortageOrgFilter !== "all" && !scopedOrgs.some((o) => o.std_org_id === shortageOrgFilter)) {
      setShortageOrgFilter("all");
    }
    if (surplusOrgFilter !== "all" && !scopedOrgs.some((o) => o.std_org_id === surplusOrgFilter)) {
      setSurplusOrgFilter("all");
    }
  }, [scopedOrgs, shortageOrgFilter, surplusOrgFilter]);

  const chatScopeOptions = useMemo(() => {
    const actorScope = boot?.actor?.is_simulated_account ? boot.actor.scope : scope;
    const isSimulated = Boolean(boot?.actor?.is_simulated_account);

    if (!isSimulated || actorScope === "hubei") {
      return commissionScopes.map((s) => ({
        value: s.id,
        label: s.label,
        tag: s.tier_label,
      }));
    }

    const actorMeta = commissionScopes.find((s) => s.id === actorScope);
    if (actorMeta?.tier === "city") {
      return commissionScopes
        .filter((s) => s.id === actorScope || s.parent_id === actorScope)
        .map((s) => ({ value: s.id, label: s.label, tag: s.tier_label }));
    }
    if (actorMeta?.tier === "county") {
      return [{ value: actorMeta.id, label: actorMeta.label, tag: actorMeta.tier_label }];
    }
    const foundOrg = orgs.find((o) => o.ygt_id === actorScope || o.std_org_id === actorScope);
    return [
      {
        value: actorScope,
        label: foundOrg ? (actorScope.startsWith("YGT_") ? foundOrg.ygt_name : foundOrg.dept_name) : actorScope,
        tag: "本级",
      },
    ];
  }, [boot?.actor, commissionScopes, orgs, scope]);

  const currentScopeLabel = useMemo(() => {
    const adminMeta = commissionScopes.find((s) => s.id === scope);
    if (adminMeta) return adminMeta.label;
    const foundYgt = orgs.find((o) => o.ygt_id === scope);
    if (foundYgt) return foundYgt.ygt_name;
    const foundOrg = orgs.find((o) => o.std_org_id === scope);
    return foundOrg ? foundOrg.dept_name : "湖北省卫健委药政处";
  }, [commissionScopes, orgs, scope]);

  const currentScopeShort = useMemo(() => {
    const adminMeta = commissionScopes.find((s) => s.id === scope);
    if (adminMeta?.short_label) return adminMeta.short_label;
    return currentScopeLabel.replace(/（.*?）/g, "");
  }, [commissionScopes, scope, currentScopeLabel]);

  const triggerAgentReport = (skillId, question) => {
    setActiveNav("chat");
    onSubmitChat?.(question, [skillId], { startNewThread: true });
  };

  const kpi = overview?.shortage_kpi;
  const invSummary = inventoryData?.summary || {};
  const invItems = inventoryData?.items || [];

  const navItems = [
    {
      key: "gov-audit",
      label: "目录与处方抽查",
      icon: <AuditOutlined />,
    },
    {
      key: "syndrome",
      label: "五大症候群预警",
      icon: <RadarChartOutlined />,
    },
    {
      key: "delivery",
      label: "供应商监测",
      icon: <TruckOutlined />,
    },
    {
      key: "essential",
      label: "基本药物分析",
      icon: <SafetyCertificateOutlined />,
    },
    {
      key: "inventory",
      label: "库存预警",
      icon: <AlertOutlined />,
      badge: invSummary.high_risk_count || 0,
      urgent: true,
    },
  ];

  const filteredInvItems = useMemo(() => {
    const q = invQuery.trim().toLowerCase();
    return invItems.filter((r) => {
      if (invRiskFilter === "alert" && r.risk_level === "safe" && !r.near_expiry) return false;
      if (invRiskFilter === "high" && r.risk_level !== "high") return false;
      if (invRiskFilter === "near_expiry" && !r.near_expiry) return false;
      if (invRiskFilter === "cold_chain" && r.storage_mode !== "cold_chain") return false;
      if (q) {
        const hay = `${r.dept_name || ""} ${r.common_name || ""} ${r.spec || ""} ${r.category_l1 || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [invItems, invRiskFilter, invQuery]);

  const filteredShortages = useMemo(() => {
    const q = shortageQuery.trim().toLowerCase();
    return shortages.filter((r) => {
      if (shortageOrgFilter !== "all" && r.std_org_id !== shortageOrgFilter) return false;
      if (shortageStatusFilter === "unmet" && r.status === "已满足") return false;
      if (shortageStatusFilter !== "all" && shortageStatusFilter !== "unmet" && r.status !== shortageStatusFilter) return false;
      if (q) {
        const hay = `${r.request_no || ""} ${r.common_name || ""} ${r.spec || ""} ${r.dept_name || ""} ${r.patient_alias || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [shortages, shortageOrgFilter, shortageStatusFilter, shortageQuery]);

  const filteredSurplus = useMemo(() => {
    const q = surplusQuery.trim().toLowerCase();
    return surplusReports.filter((r) => {
      if (surplusOrgFilter !== "all" && r.std_org_id !== surplusOrgFilter) return false;
      if (surplusTypeFilter !== "all" && r.document_type !== surplusTypeFilter) return false;
      if (q) {
        const hay = `${r.apply_no || ""} ${r.common_name || ""} ${r.dept_name || ""} ${r.batch_no || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [surplusReports, surplusOrgFilter, surplusTypeFilter, surplusQuery]);

  const inventoryColumns = [
    {
      title: "医疗机构",
      key: "org",
      width: 175,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 12.5 }}>{r.dept_name}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.ygt_name}</div>
        </div>
      ),
    },
    {
      title: "预警药品（点药名查说明书）",
      key: "drug",
      width: 215,
      render: (_, r) => (
        <div>
          <Space size={4} wrap>
            <Button
              type="link"
              style={{ padding: 0, height: "auto", fontWeight: 600, fontSize: 13 }}
              onClick={() => onOpenMonograph?.(r.std_drug_id)}
            >
              {r.common_name}
            </Button>
            {r.storage_mode === "cold_chain" && <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11 }}>冷链</Tag>}
            {r.near_expiry && <Tag color="warning" style={{ marginInlineEnd: 0, fontSize: 11 }}>近效期</Tag>}
          </Space>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.spec} · {r.category_l1}</div>
        </div>
      ),
    },
    {
      title: "预警级别",
      dataIndex: "risk_level",
      key: "risk_level",
      width: 118,
      render: (v) => {
        const meta = RISK_META[v] || { label: v, color: "default" };
        return <Tag color={meta.color} variant="filled" style={{ marginInlineEnd: 0 }}>{meta.label}</Tag>;
      },
    },
    {
      title: "现存 / 安全阈值",
      key: "stock",
      width: 128,
      align: "right",
      render: (_, r) => (
        <span className="tabular-nums">
          <Text strong style={{ color: r.risk_level === "high" ? token.colorError : token.colorText }}>
            {r.inventory_num}
          </Text>
          <Text type="secondary"> / {r.threshold_num} {r.pkg_unit}</Text>
        </span>
      ),
    },
    {
      title: "预计可撑",
      dataIndex: "estimated_cover_days",
      key: "cover",
      width: 90,
      align: "right",
      render: (v) => (
        <Text strong className="tabular-nums" style={{ color: v <= 7 ? token.colorError : v <= 14 ? token.colorWarning : token.colorText }}>
          {v >= 999 ? "充裕" : `${v} 天`}
        </Text>
      ),
    },
    {
      title: "建议补货 / 调剂",
      key: "action",
      width: 185,
      render: (_, r) => (
        <div className="tabular-nums" style={{ fontSize: 12 }}>
          <div>建议备药 <strong>{r.recommended_restock_qty}</strong> {r.pkg_unit}</div>
          {r.transfer_cover_qty > 0 && (
            <div style={{ fontSize: 11, color: token.colorPrimary }}>
              可从 {r.suggested_donor_org} 调入 {r.transfer_cover_qty}{r.pkg_unit}
            </div>
          )}
        </div>
      ),
    },
  ];

  const shortageColumns = [
    {
      title: "单号 / 时间",
      key: "req",
      width: 152,
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong style={{ fontSize: 12 }}>{r.request_no}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{String(r.created_at || "").slice(0, 16)}</div>
        </div>
      ),
    },
    {
      title: "医疗机构",
      key: "org",
      width: 172,
      render: (_, r) => (
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 500 }}>{r.dept_name}</div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.ygt_name}</div>
        </div>
      ),
    },
    {
      title: "登记品规（点药名查说明书）",
      key: "drug",
      width: 210,
      render: (_, r) => (
        <div>
          <Space size={4} wrap>
            <Button
              type="link"
              style={{ padding: 0, height: "auto", fontWeight: 600, fontSize: 13 }}
              onClick={() => onOpenMonograph?.(r.std_drug_id)}
            >
              {r.common_name}
            </Button>
            {r.storage_mode === "cold_chain" && <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11 }}>冷链</Tag>}
          </Space>
          <div style={{ fontSize: 11.5, color: token.colorTextTertiary }}>{r.spec}</div>
        </div>
      ),
    },
    {
      title: "需求 / 人群",
      key: "qty_age",
      width: 112,
      render: (_, r) => (
        <span className="tabular-nums">
          {r.requested_qty}{r.requested_unit} · {r.age_group}
        </span>
      ),
    },
    {
      title: "核实分类",
      dataIndex: "verify_type",
      key: "verify_type",
      width: 98,
      render: (v) => <Tag variant="filled" style={{ marginInlineEnd: 0 }}>{v || "待核实"}</Tag>,
    },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      width: 82,
      render: (v) => (
        <Tag
          color={v === "已满足" ? "success" : v === "处理中" ? "processing" : v === "待核实" ? "warning" : "error"}
          variant="filled"
          style={{ marginInlineEnd: 0 }}
        >
          {v}
        </Tag>
      ),
    },
  ];

  const surplusColumns = [
    {
      title: "单号 / 时间",
      key: "apply",
      width: 148,
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong style={{ fontSize: 12 }}>{r.apply_no}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{String(r.r_add_time || "").slice(0, 16)}</div>
        </div>
      ),
    },
    { title: "医疗机构", dataIndex: "dept_name", key: "dept_name", width: 170 },
    {
      title: "类型",
      dataIndex: "document_type",
      key: "document_type",
      width: 88,
      render: (v) => (
        <Tag color={v === "2" ? "error" : "processing"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v === "2" ? "短缺报缺" : "积压余量"}
        </Tag>
      ),
    },
    {
      title: "登记品规",
      key: "drug",
      width: 200,
      render: (_, r) => (
        <div>
          <Button
            type="link"
            style={{ padding: 0, height: "auto", fontWeight: 600, fontSize: 13 }}
            onClick={() => onOpenMonograph?.(r.std_drug_id)}
          >
            {r.common_name}
          </Button>
          <div style={{ fontSize: 11.5, color: token.colorTextTertiary }}>{r.spec}</div>
        </div>
      ),
    },
    {
      title: "上报量 / 批号",
      key: "qty",
      width: 142,
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong>{r.report_quantity} {r.pkg_unit}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.batch_no || "—"}</div>
        </div>
      ),
    },
    {
      title: "状态",
      dataIndex: "state",
      key: "state",
      width: 84,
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

  const isChatView = activeNav === "chat";
  const isNewChatActive = isChatView && (!activeThread || activeThread.turns.length === 0);

  const govSubTabBar = (
    <div className="wb-header-tabs" role="tablist" aria-label="目录与处方抽查切换">
      {GOV_AUDIT_SUBTABS.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={govSubTab === t.key}
          className={`wb-header-tab ${govSubTab === t.key ? "is-active" : ""}`}
          onClick={() => setGovSubTab(t.key)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );

  const resolvedPageTitle = isChatView
    ? (canView && activeThread?.title) || "数智药政智能体"
    : activeNav === "gov-audit"
      ? govSubTabBar
      : MODULE_TITLES[activeNav] || "数智药政智能体";

  return (
    <AdminLayout
      portal="commission"
      serviceMode={serviceMode}
      peerUrls={peerUrls}
      brandTitle="湖北省数智药政智能体"
      actorLabel={currentScopeLabel}
      orgs={orgs}
      activeScopeKey={scope}
      navItems={canView ? navItems : []}
      activeNav={activeNav}
      onSelectNav={(key) => setActiveNav(key)}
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
      showMonthFilter={!isChatView}
      onSwitchPortal={onSwitchPortal}
      onSwitchOrganization={onSwitchOrganization}
      onQuickSearchDrugs={null}
      onResetDemo={onResetDemo}
      resetting={resetting}
      boot={boot}
      isDark={isDark}
      onToggleTheme={onToggleTheme}
      isChatView={isChatView}
      scrollResetKey={`${activeNav}-${govSubTab}`}
      pageTitle={resolvedPageTitle}
      headerExtra={
        <Space size={8}>
          {!isChatView && (
            <Tag variant="filled" style={{ margin: 0 }}>
              {currentScopeShort}
            </Tag>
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
      {boot?.actor && !canView && <Empty description="当前角色没有查看药政监测数据的权限" />}

      {/* 视图 0：数智药政智能体主工作台 */}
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

      {/* 模块 1：目录与处方抽查（目录治理 / 处方抽查与规则） */}
      {activeNav === "gov-audit" && canView && govSubTab === "governance" && (
        <CatalogGovernancePanel
          data={governanceData}
          loading={ledgerLoading && !governanceData}
          onOpenMonograph={onOpenMonograph}
          onAskReport={() =>
            triggerAgentReport(
              "catalog-governance-check",
              `核查${currentScopeLabel}医疗机构药品目录数据治理情况，列出各院清洗率、典型脏数据对照与待复核项。`
            )
          }
        />
      )}

      {activeNav === "gov-audit" && canView && govSubTab === "audit" && (
        <PrescriptionAuditRulesPanel
          data={auditData}
          loading={ledgerLoading && !auditData}
          mutatingRuleId={mutatingRuleId}
          canManageRules={!boot?.actor?.scope || boot.actor.scope === "hubei"}
          onToggleRule={handleToggleAuditRule}
          onCreateRule={handleCreateAuditRule}
          onOpenMonograph={onOpenMonograph}
          onAskReport={() =>
            triggerAgentReport(
              "prescription-audit-check",
              `结合药品说明书与湖北省自定义审核规则库，抽查${currentScopeLabel} ${month} 月医共体处方问题并探查基层审方中心规则缺陷。`
            )
          }
        />
      )}

      {/* 模块 2：五大症候群预警 */}
      {activeNav === "syndrome" && canView && (
        <SyndromeWarningPanel
          data={syndromeData}
          loading={ledgerLoading && !syndromeData}
          onOpenMonograph={onOpenMonograph}
          onAskReport={() =>
            triggerAgentReport(
              "syndrome-warning-report",
              `根据${currentScopeLabel} ${month} 月药品异动编制五大症候群预警报告，列出各症候群预警等级、核心驱动药品、区域分化与下月预测。`
            )
          }
        />
      )}

      {/* 模块 3：供应商监测 */}
      {activeNav === "delivery" && canView && (
        <DeliveryLedgerPanel
          data={deliveryData}
          loading={ledgerLoading && !deliveryData}
          onAskReport={() =>
            triggerAgentReport(
              "delivery-performance-report",
              `按固定模板编制${currentScopeLabel} ${month} 月供应商监测分析报告，给出企业排名、区域对比、近三月走势及重点超期督办清单。`
            )
          }
        />
      )}

      {/* 模块 4：基本药物分析 */}
      {activeNav === "essential" && canView && (
        <EssentialDrugPanel
          data={essentialData}
          loading={ledgerLoading && !essentialData}
          onOpenMonograph={onOpenMonograph}
          onAskReport={() =>
            triggerAgentReport(
              "essential-drug-report",
              `按固定模板编制${currentScopeLabel} ${month} 月基本药物配备使用情况分析报告，核查各级别医院配备率、处方量与金额占比达标情况。`
            )
          }
        />
      )}

      {/* 模块 5：库存预警 */}
      {activeNav === "inventory" && canView && (
        <Space orientation="vertical" size={14} style={{ width: "100%" }}>
          <Row gutter={[14, 14]}>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card dsh-kpi-card--danger" size="small">
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="14天断货高危品规" value={invSummary.high_risk_count ?? 0} suffix="项" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <AlertOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  库存偏紧关注 {invSummary.medium_risk_count ?? 0} 项 · 监测 {invSummary.total_records ?? 0} 项
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card dsh-kpi-card--blue" size="small">
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="患者缺药登记" value={kpi?.registered ?? shortages.length} suffix="笔" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <MedicineBoxOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  未满足 {kpi?.pending ?? 0} 笔 · 涉及 {kpi?.varieties ?? 0} 个品规
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card" size="small">
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="缺药满足率" value={kpi?.resolve_rate ?? 0} suffix="%" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <CheckCircleOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  已满足 {kpi?.resolved ?? 0} 笔（儿童 {kpi?.pediatric_requests ?? 0} · 老年 {kpi?.elderly_requests ?? 0}）
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card" size="small">
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="医院余缺上报" value={surplusReports.length} suffix="条" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <FileTextOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  覆盖 {scopedOrgs.length} 家医疗机构
                </div>
              </Card>
            </Col>
          </Row>

          <Card
            size="small"
            title={
              <Flex align="center" gap={12} wrap="wrap">
                <Segmented
                  size="small"
                  value={inventorySubTab}
                  onChange={setInventorySubTab}
                  options={[
                    { value: "alerts", label: `重点药品库存预警 (${invSummary.alert_count ?? 0})` },
                    { value: "patient", label: `患者缺药登记 (${shortages.length})` },
                    { value: "surplus", label: `医院余缺上报 (${surplusReports.length})` },
                  ]}
                />
              </Flex>
            }
            extra={
              <Space size={8}>
                <Button
                  type="primary"
                  size="small"
                  icon={<AlertOutlined />}
                  onClick={() =>
                    triggerAgentReport(
                      "restock-dispatch",
                      `生成${currentScopeLabel} ${month} 月重点药品库存预警与跨院余缺调剂建议单，重点标注 14 天断货高危品规、冷链与临期批次。`
                    )
                  }
                >
                  让智能体生成库存预警报告
                </Button>
              </Space>
            }
          >
            {inventorySubTab === "alerts" ? (
              <Space orientation="vertical" size={12} style={{ width: "100%" }}>
                <Flex gap={8} wrap="wrap" align="center">
                  <Select
                    size="small"
                    style={{ width: 150 }}
                    value={invRiskFilter}
                    onChange={setInvRiskFilter}
                    options={[
                      { value: "alert", label: "全部预警（高危/偏紧/临期）" },
                      { value: "high", label: "仅看 14 天断货高危" },
                      { value: "cold_chain", label: "仅看冷链药品" },
                      { value: "near_expiry", label: "仅看近效期（90天内）" },
                      { value: "all", label: "全部库存台账" },
                    ]}
                  />
                  <Input
                    size="small"
                    allowClear
                    prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                    placeholder="搜医院 / 药品 / 药理大类"
                    style={{ width: 220 }}
                    value={invQuery}
                    onChange={(e) => setInvQuery(e.target.value)}
                  />
                </Flex>
                <Table
                  size="small"
                  rowKey={(r) => `${r.std_org_id}-${r.std_drug_id}`}
                  columns={inventoryColumns}
                  dataSource={filteredInvItems}
                  loading={ledgerLoading && invItems.length === 0}
                  pagination={{ pageSize: 10, hideOnSinglePage: true }}
                  scroll={{ x: 920 }}
                />
              </Space>
            ) : inventorySubTab === "patient" ? (
              <Space orientation="vertical" size={12} style={{ width: "100%" }}>
                <Flex gap={8} wrap="wrap" align="center">
                  <Select
                    size="small"
                    style={{ width: 200 }}
                    value={shortageOrgFilter}
                    onChange={setShortageOrgFilter}
                    options={[
                      { value: "all", label: "全部辖区医院" },
                      ...scopedOrgs.map((o) => ({ value: o.std_org_id, label: o.dept_name })),
                    ]}
                  />
                  <Select
                    size="small"
                    style={{ width: 130 }}
                    value={shortageStatusFilter}
                    onChange={setShortageStatusFilter}
                    options={[
                      { value: "all", label: "全部状态" },
                      { value: "unmet", label: "未满足" },
                      { value: "待核实", label: "待核实" },
                      { value: "处理中", label: "处理中" },
                      { value: "已满足", label: "已满足" },
                    ]}
                  />
                  <Input
                    size="small"
                    allowClear
                    prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                    placeholder="搜单号 / 药品 / 医院"
                    style={{ width: 220 }}
                    value={shortageQuery}
                    onChange={(e) => setShortageQuery(e.target.value)}
                  />
                </Flex>
                <Table
                  size="small"
                  rowKey="id"
                  columns={shortageColumns}
                  dataSource={filteredShortages}
                  loading={ledgerLoading && shortages.length === 0}
                  pagination={{ pageSize: 10, hideOnSinglePage: true }}
                  scroll={{ x: 860 }}
                />
              </Space>
            ) : (
              <Space orientation="vertical" size={12} style={{ width: "100%" }}>
                <Flex gap={8} wrap="wrap" align="center">
                  <Select
                    size="small"
                    style={{ width: 200 }}
                    value={surplusOrgFilter}
                    onChange={setSurplusOrgFilter}
                    options={[
                      { value: "all", label: "全部辖区医院" },
                      ...scopedOrgs.map((o) => ({ value: o.std_org_id, label: o.dept_name })),
                    ]}
                  />
                  <Select
                    size="small"
                    style={{ width: 130 }}
                    value={surplusTypeFilter}
                    onChange={setSurplusTypeFilter}
                    options={[
                      { value: "all", label: "全部类型" },
                      { value: "2", label: "短缺报缺" },
                      { value: "1", label: "积压余量" },
                    ]}
                  />
                  <Input
                    size="small"
                    allowClear
                    prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                    placeholder="搜单号 / 药品 / 批号"
                    style={{ width: 220 }}
                    value={surplusQuery}
                    onChange={(e) => setSurplusQuery(e.target.value)}
                  />
                </Flex>
                <Table
                  size="small"
                  rowKey="id"
                  columns={surplusColumns}
                  dataSource={filteredSurplus}
                  loading={ledgerLoading && surplusReports.length === 0}
                  pagination={{ pageSize: 10, hideOnSinglePage: true }}
                  scroll={{ x: 840 }}
                />
              </Space>
            )}
          </Card>
        </Space>
      )}
    </AdminLayout>
  );
}
