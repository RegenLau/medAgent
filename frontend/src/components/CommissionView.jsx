import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Input,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  theme,
} from "antd";
import {
  AlertOutlined,
  AuditOutlined,
  FileTextOutlined,
  RadarChartOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  TruckOutlined,
} from "@ant-design/icons";
import { api } from "../api";
import AdminLayout from "./AdminLayout";
import AgentChatPane from "./AgentChatPane";
import { DeliveryLedgerPanel } from "./commission/CommissionLedgerPanels";
import {
  AuditRulesPanel,
  CatalogGovernancePanel,
  EssentialDrugPanel,
  PrescriptionAuditPanel,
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

const MODULE_TITLES = {
  "gov-audit": "目录与处方抽查",
  syndrome: "五大症候群预警",
  essential: "基本药物分析",
  delivery: "供应商监测",
  inventory: "库存预警",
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
  const [navResetSeq, setNavResetSeq] = useState(0);
  const [govSubTab, setGovSubTab] = useState("governance");
  const [syndromeTab, setSyndromeTab] = useState("analysis");
  const [essentialTab, setEssentialTab] = useState("analysis");
  const [deliveryTab, setDeliveryTab] = useState("analysis");
  const canView = Boolean(boot?.actor?.permissions?.includes("view_overview"));
  const activeNav = canView ? requestedNav : "chat";

  useEffect(() => {
    setNavResetSeq((n) => n + 1);
  }, [scope]);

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
  const [mutatingSyndromeCode, setMutatingSyndromeCode] = useState("");

  const [inventorySubTab, setInventorySubTab] = useState("alerts");
  const [invRiskFilter, setInvRiskFilter] = useState("alert");
  const [invOrgFilter, setInvOrgFilter] = useState("");
  const [invQuery, setInvQuery] = useState("");
  const [shortageOrgFilter, setShortageOrgFilter] = useState("all");
  const [shortageStatusFilter, setShortageStatusFilter] = useState("all");
  const [shortageQuery, setShortageQuery] = useState("");
  const [surplusOrgFilter, setSurplusOrgFilter] = useState("all");
  const [surplusTypeFilter, setSurplusTypeFilter] = useState("all");
  const [surplusQuery, setSurplusQuery] = useState("");
  const [selectedInvDetail, setSelectedInvDetail] = useState(null);
  const [selectedShortageDetail, setSelectedShortageDetail] = useState(null);
  const [selectedSurplusDetail, setSelectedSurplusDetail] = useState(null);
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
          `规则 ${res?.item?.rule_code || ""} 已${enabled ? "启动" : "暂停"}，处方抽查命中数已实时重算。`,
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

  const handleUpdateAuditRule = useCallback(
    async (ruleId, payload) => {
      setMutatingRuleId(ruleId);
      try {
        const res = await api.updateAuditRule(ruleId, payload);
        await refreshAuditNow();
        onToast?.(
          `规则「${res?.item?.rule_code || ""} ${res?.item?.rule_name || ""}」已更新，处方抽查已即时重算。`,
          "success"
        );
      } catch (e) {
        onToast?.(e.message, "error");
        throw e;
      } finally {
        setMutatingRuleId("");
      }
    },
    [refreshAuditNow, onToast]
  );

  const handleDeleteAuditRule = useCallback(
    async (ruleId) => {
      setMutatingRuleId(ruleId);
      try {
        const res = await api.deleteAuditRule(ruleId);
        await refreshAuditNow();
        onToast?.(
          `已删除自定义规则「${res?.item?.rule_code || ""} ${res?.item?.rule_name || ""}」，处方抽查已重算。`,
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

  const refreshSyndromeNow = useCallback(async () => {
    try {
      const syn = await api.syndromeWarning(scope, month);
      setSyndromeData(syn);
    } catch (e) {
      onToast?.(e.message, "error");
    }
  }, [scope, month, onToast]);

  const handleUpdateSyndromeRule = useCallback(
    async (syndromeCode, payload) => {
      setMutatingSyndromeCode(syndromeCode);
      try {
        const res = await api.updateSyndromeRule(syndromeCode, payload);
        await refreshSyndromeNow();
        const item = res?.item;
        const msg =
          Object.keys(payload || {}).length === 1 && "enabled" in payload
            ? `「${item?.syndrome_name || syndromeCode}」监测已${payload.enabled ? "启动" : "暂停"}，看板已实时重算。`
            : `「${item?.syndrome_name || syndromeCode}」监测规则已保存，五大症候群预警等级已实时重算。`;
        onToast?.(msg, "success");
      } catch (e) {
        onToast?.(e.message, "error");
        throw e;
      } finally {
        setMutatingSyndromeCode("");
      }
    },
    [refreshSyndromeNow, onToast]
  );

  const handleResetSyndromeRules = useCallback(async () => {
    setMutatingSyndromeCode("__reset__");
    try {
      await api.resetSyndromeRules();
      await refreshSyndromeNow();
      onToast?.("已恢复湖北省五大症候群默认监测规则并重算预警。", "success");
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      setMutatingSyndromeCode("");
    }
  }, [refreshSyndromeNow, onToast]);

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
      key: "essential",
      label: "基本药物分析",
      icon: <SafetyCertificateOutlined />,
    },
    {
      key: "delivery",
      label: "供应商监测",
      icon: <TruckOutlined />,
    },
    {
      key: "inventory",
      label: "库存预警",
      icon: <AlertOutlined />,
      badge: invSummary.high_risk_count || 0,
      urgent: true,
    },
  ];

  const invOrgOptions = useMemo(() => {
    const names = Array.from(new Set(invItems.map((r) => r.dept_name).filter(Boolean)));
    return [{ value: "", label: "全部医疗机构" }, ...names.map((n) => ({ value: n, label: n }))];
  }, [invItems]);

  const filteredInvItems = useMemo(() => {
    const q = invQuery.trim().toLowerCase();
    return invItems.filter((r) => {
      if (invOrgFilter && r.dept_name !== invOrgFilter) return false;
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
  }, [invItems, invOrgFilter, invRiskFilter, invQuery]);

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
      width: 214,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.dept_name}>{r.dept_name}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>{r.ygt_name}</div>
        </div>
      ),
    },
    {
      title: "预警药品（点药名查说明书）",
      key: "drug",
      width: 224,
      render: (_, r) => (
        <div>
          <button
            type="button"
            className="wb-drug-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMonograph?.(r.std_drug_id);
            }}
          >
            {r.common_name}
          </button>
          <Flex align="center" gap={5} wrap="wrap" style={{ marginTop: 3 }}>
            {r.storage_mode === "cold_chain" && (
              <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "16px", padding: "0 5px" }}>
                冷链
              </Tag>
            )}
            {r.near_expiry && (
              <Tag color="warning" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "16px", padding: "0 5px" }}>
                近效期
              </Tag>
            )}
            <span style={{ fontSize: 11.5, color: token.colorTextTertiary }}>
              {r.spec} · {r.category_l1}
            </span>
          </Flex>
        </div>
      ),
    },
    {
      title: "预警级别",
      dataIndex: "risk_level",
      key: "risk_level",
      width: 112,
      render: (v) => {
        const meta = RISK_META[v] || { label: v, color: "default" };
        return <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>{meta.label}</Tag>;
      },
    },
    {
      title: "现存 / 阈值",
      key: "stock",
      width: 108,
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
      title: "可撑",
      dataIndex: "estimated_cover_days",
      key: "cover",
      width: 72,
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
      width: 170,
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
    {
      title: "",
      key: "detail",
      width: 56,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const shortageColumns = [
    {
      title: "单号 / 时间",
      key: "req",
      width: 218,
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong className="wb-code-nowrap" style={{ fontSize: 12 }}>{r.request_no}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>
            {String(r.created_at || "").slice(0, 16)}
          </div>
        </div>
      ),
    },
    {
      title: "医疗机构",
      key: "org",
      width: 226,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.dept_name}>{r.dept_name}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>{r.ygt_name}</div>
        </div>
      ),
    },
    {
      title: "登记品规（点药名查说明书）",
      key: "drug",
      width: 230,
      render: (_, r) => (
        <div>
          <button
            type="button"
            className="wb-drug-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMonograph?.(r.std_drug_id);
            }}
          >
            {r.common_name}
          </button>
          <Flex align="center" gap={5} wrap="wrap" style={{ marginTop: 3 }}>
            {r.storage_mode === "cold_chain" && (
              <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "16px", padding: "0 5px" }}>
                冷链
              </Tag>
            )}
            <span style={{ fontSize: 11.5, color: token.colorTextTertiary }}>{r.spec}</span>
          </Flex>
        </div>
      ),
    },
    {
      title: "需求 / 人群",
      key: "qty_age",
      width: 116,
      render: (_, r) => (
        <span className="tabular-nums">
          {r.requested_qty}{r.requested_unit}{r.age_group ? ` · ${r.age_group}` : ""}
        </span>
      ),
    },
    {
      title: "核实分类",
      dataIndex: "verify_type",
      key: "verify_type",
      width: 102,
      render: (v) => <Tag style={{ marginInlineEnd: 0 }}>{v || "待核实"}</Tag>,
    },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      width: 84,
      render: (v) => (
        <Tag
          color={v === "已满足" ? "success" : v === "处理中" ? "processing" : v === "待核实" ? "warning" : "error"}
         
          style={{ marginInlineEnd: 0 }}
        >
          {v}
        </Tag>
      ),
    },
    {
      title: "",
      key: "detail",
      width: 68,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const surplusColumns = [
    {
      title: "单号 / 时间",
      key: "apply",
      width: 162,
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong className="wb-code-nowrap" style={{ fontSize: 12 }}>{r.apply_no}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>
            {String(r.r_add_time || "").slice(0, 16)}
          </div>
        </div>
      ),
    },
    {
      title: "医疗机构",
      dataIndex: "dept_name",
      key: "dept_name",
      width: 226,
      render: (v) => <span className="wb-hosp-name" title={v}>{v}</span>,
    },
    {
      title: "类型",
      dataIndex: "document_type",
      key: "document_type",
      width: 92,
      render: (v) => (
        <Tag color={v === "2" ? "error" : "processing"} style={{ marginInlineEnd: 0 }}>
          {v === "2" ? "短缺报缺" : "积压余量"}
        </Tag>
      ),
    },
    {
      title: "登记品规",
      key: "drug",
      width: 215,
      render: (_, r) => (
        <div>
          <button
            type="button"
            className="wb-drug-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMonograph?.(r.std_drug_id);
            }}
          >
            {r.common_name}
          </button>
          <div style={{ fontSize: 11.5, color: token.colorTextTertiary }}>{r.spec}</div>
        </div>
      ),
    },
    {
      title: "上报量 / 批号",
      key: "qty",
      width: 146,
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
      width: 88,
      render: (v, r) => {
        const meta = SURPLUS_STATE_META[v] || { label: r.state_label || v, color: "default" };
        return (
          <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: "",
      key: "detail",
      width: 68,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const isChatView = activeNav === "chat";
  const isNewChatActive = isChatView && (!activeThread || activeThread.turns.length === 0);

  const activePageTabs = useMemo(() => {
    if (!canView || isChatView) return null;
    if (activeNav === "gov-audit") {
      return (
        <Tabs
          className="wb-page-tabs"
          activeKey={govSubTab}
          onChange={setGovSubTab}
          items={[
            {
              key: "governance",
              label: (
                <span>
                  目录治理
                  <span className="wb-tab-count">{governanceData?.summary?.total_records ?? 0}</span>
                </span>
              ),
            },
            {
              key: "audit",
              label: (
                <span>
                  处方抽查
                  <span className="wb-tab-count">{auditData?.flagged_prescriptions?.length ?? 0}</span>
                </span>
              ),
            },
            {
              key: "rules",
              label: (
                <span>
                  省审方规则库
                  <span className="wb-tab-count">{auditData?.provincial_rules?.length ?? 0}</span>
                </span>
              ),
            },
          ]}
        />
      );
    }
    if (activeNav === "syndrome") {
      return (
        <Tabs
          className="wb-page-tabs"
          activeKey={syndromeTab}
          onChange={setSyndromeTab}
          items={[
            { key: "analysis", label: "可视化分析" },
            { key: "detail", label: "预警与驱动明细" },
            {
              key: "rules",
              label: (
                <span>
                  监测规则配置
                  <span className="wb-tab-count">{syndromeData?.monitoring_rules?.length ?? 5}</span>
                </span>
              ),
            },
          ]}
        />
      );
    }
    if (activeNav === "essential") {
      return (
        <Tabs
          className="wb-page-tabs"
          activeKey={essentialTab}
          onChange={setEssentialTab}
          items={[
            { key: "analysis", label: "可视化分析" },
            { key: "detail", label: "达标考核明细" },
          ]}
        />
      );
    }
    if (activeNav === "delivery") {
      return (
        <Tabs
          className="wb-page-tabs"
          activeKey={deliveryTab}
          onChange={setDeliveryTab}
          items={[
            { key: "analysis", label: "可视化分析" },
            { key: "detail", label: "企业与督办明细" },
          ]}
        />
      );
    }
    if (activeNav === "inventory") {
      return (
        <Tabs
          className="wb-page-tabs"
          activeKey={inventorySubTab}
          onChange={setInventorySubTab}
          items={[
            {
              key: "alerts",
              label: (
                <span>
                  重点药品库存预警
                  <span className="wb-tab-count">{invSummary.alert_count ?? 0}</span>
                </span>
              ),
            },
            {
              key: "patient",
              label: (
                <span>
                  患者缺药登记
                  <span className="wb-tab-count">{shortages.length}</span>
                </span>
              ),
            },
            {
              key: "surplus",
              label: (
                <span>
                  医院余缺上报
                  <span className="wb-tab-count">{surplusReports.length}</span>
                </span>
              ),
            },
          ]}
        />
      );
    }
    return null;
  }, [
    canView,
    isChatView,
    activeNav,
    govSubTab,
    syndromeTab,
    essentialTab,
    deliveryTab,
    inventorySubTab,
    governanceData?.summary?.total_records,
    auditData?.flagged_prescriptions?.length,
    auditData?.provincial_rules?.length,
    syndromeData?.monitoring_rules?.length,
    invSummary.alert_count,
    shortages.length,
    surplusReports.length,
  ]);

  const moduleReportAction = useMemo(() => {
    if (isChatView || !canView) return null;
    if (activeNav === "gov-audit" && govSubTab === "governance") {
      return {
        label: "生成目录治理报告",
        icon: <FileTextOutlined />,
        onClick: () =>
          triggerAgentReport(
            "catalog-governance-check",
            `核查${currentScopeLabel}医疗机构药品目录数据治理情况，列出各院清洗率、典型脏数据对照与待复核项。`
          ),
      };
    }
    if (activeNav === "gov-audit" && (govSubTab === "audit" || govSubTab === "rules")) {
      return {
        label: "生成处方抽查报告",
        icon: <FileTextOutlined />,
        onClick: () =>
          triggerAgentReport(
            "prescription-audit-check",
            `结合药品说明书与湖北省自定义审核规则库，抽查${currentScopeLabel} ${month} 月医共体处方问题并探查基层审方中心规则缺陷。`
          ),
      };
    }
    if (activeNav === "syndrome") {
      return {
        label: "生成症候群预警报告",
        icon: <RadarChartOutlined />,
        onClick: () =>
          triggerAgentReport(
            "syndrome-warning-report",
            `聚焦退烧药、抗病毒药、止泻药等必需对症用药异动编制${currentScopeLabel} ${month} 月五大症候群预警报告，列出各症候群等级、三类适应症用药走势、基层处方诊断辅助核验、区域分化与下月预测。`
          ),
      };
    }
    if (activeNav === "essential") {
      return {
        label: "生成基药分析报告",
        icon: <FileTextOutlined />,
        onClick: () =>
          triggerAgentReport(
            "essential-drug-report",
            `按固定模板编制${currentScopeLabel} ${month} 月基本药物配备使用情况分析报告，核查各级别医院配备率、处方量与金额占比达标情况。`
          ),
      };
    }
    if (activeNav === "delivery") {
      return {
        label: "生成供应商监测报告",
        icon: <FileTextOutlined />,
        onClick: () =>
          triggerAgentReport(
            "delivery-performance-report",
            `按固定模板编制${currentScopeLabel} ${month} 月供应商监测分析报告，给出企业排名、区域对比、近三月走势及重点超期督办清单。`
          ),
      };
    }
    if (activeNav === "inventory") {
      return {
        label: "生成库存预警报告",
        icon: <AlertOutlined />,
        onClick: () =>
          triggerAgentReport(
            "restock-dispatch",
            `生成${currentScopeLabel} ${month} 月重点药品库存预警与跨院余缺调剂建议单，重点标注 14 天断货高危品规、冷链与临期批次。`
          ),
      };
    }
    return null;
  }, [isChatView, canView, activeNav, govSubTab, currentScopeLabel, month]);

  const resolvedPageTitle = isChatView
    ? (canView && activeThread?.title) || "数智药政智能体"
    : MODULE_TITLES[activeNav] || "数智药政智能体";

  return (
    <AdminLayout
      portal="commission"
      serviceMode={serviceMode}
      peerUrls={peerUrls}
      brandTitle="数智药政智能体"
      actorLabel={currentScopeLabel}
      orgs={orgs}
      activeScopeKey={scope}
      navItems={canView ? navItems : []}
      activeNav={activeNav}
      onSelectNav={(key) => {
        setActiveNav(key);
        setNavResetSeq((n) => n + 1);
      }}
      onNewChatTask={() => {
        onNewChat?.();
        setActiveNav("chat");
        setNavResetSeq((n) => n + 1);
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
      scrollResetKey={`${activeNav}-${govSubTab}-${syndromeTab}-${essentialTab}-${deliveryTab}-${inventorySubTab}`}
      navResetSeq={navResetSeq}
      pageTitle={resolvedPageTitle}
      pageTabs={activePageTabs}
      headerExtra={
        <Space size={8}>
          {!isChatView && (
            <Tag color="blue" style={{ margin: 0 }}>
              {currentScopeShort}
            </Tag>
          )}
          {boot?.actor?.is_simulated_account && (
            <>
              <Tag color="orange" style={{ margin: 0 }}>
                模拟账号 · {boot.actor.role_name}
              </Tag>
              <Button onClick={() => onSwitchOrganization?.("admin", "hubei")}>
                返回运营后台
              </Button>
            </>
          )}
        </Space>
      }
      headerPrimaryAction={
        moduleReportAction ? (
          <Button type="primary" icon={moduleReportAction.icon} onClick={moduleReportAction.onClick}>
            {moduleReportAction.label}
          </Button>
        ) : null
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

      {/* 模块 1：目录与处方抽查（页头 Tabs 切换：目录治理 / 处方抽查 / 省审方规则库） */}
      {activeNav === "gov-audit" && canView && govSubTab === "governance" && (
        <CatalogGovernancePanel
          data={governanceData}
          loading={ledgerLoading && !governanceData}
          onOpenMonograph={onOpenMonograph}
        />
      )}

      {activeNav === "gov-audit" && canView && govSubTab === "audit" && (
        <PrescriptionAuditPanel
          data={auditData}
          scope={scope}
          month={month}
          loading={ledgerLoading && !auditData}
          onOpenMonograph={onOpenMonograph}
          onToast={onToast}
        />
      )}

      {activeNav === "gov-audit" && canView && govSubTab === "rules" && (
        <AuditRulesPanel
          data={auditData}
          loading={ledgerLoading && !auditData}
          mutatingRuleId={mutatingRuleId}
          canManageRules={!boot?.actor?.scope || boot.actor.scope === "hubei"}
          onToggleRule={handleToggleAuditRule}
          onCreateRule={handleCreateAuditRule}
          onUpdateRule={handleUpdateAuditRule}
          onDeleteRule={handleDeleteAuditRule}
          onOpenMonograph={onOpenMonograph}
        />
      )}

      {/* 模块 2：五大症候群预警（页头 Tabs 切换：可视化分析 / 预警与驱动明细 / 监测规则配置） */}
      {activeNav === "syndrome" && canView && (
        <SyndromeWarningPanel
          data={syndromeData}
          scope={scope}
          month={month}
          loading={ledgerLoading && !syndromeData}
          activeTab={syndromeTab}
          onSwitchTab={setSyndromeTab}
          mutatingRuleCode={mutatingSyndromeCode}
          canManageRules={!boot?.actor?.scope || boot.actor.scope === "hubei"}
          onUpdateRule={handleUpdateSyndromeRule}
          onResetRules={handleResetSyndromeRules}
          onOpenMonograph={onOpenMonograph}
          onAskReport={(focusSyndrome) =>
            triggerAgentReport(
              "syndrome-warning-report",
              focusSyndrome
                ? `重点针对${currentScopeLabel} ${month} 月「${focusSyndrome.syndrome_name}」（当月哨点用药量 ${focusSyndrome.current_qty}，同比 ${focusSyndrome.yoy_pct ?? "—"}%）开展专项监测研判，结合退烧/抗病毒/止泻对症用药异动与基层处方诊断核验，列出分院异动、驱动品规与下月备药建议。`
                : `聚焦退烧药、抗病毒药、止泻药等必需对症用药异动编制${currentScopeLabel} ${month} 月五大症候群预警报告，列出各症候群等级、三类适应症用药走势、基层处方诊断辅助核验、区域分化与下月预测。`
            )
          }
        />
      )}

      {/* 模块 3：供应商监测（页头 Tabs 切换：可视化分析 / 企业与督办明细） */}
      {activeNav === "delivery" && canView && (
        <DeliveryLedgerPanel
          data={deliveryData}
          loading={ledgerLoading && !deliveryData}
          activeTab={deliveryTab}
          onSwitchTab={setDeliveryTab}
          onAskReport={() =>
            triggerAgentReport(
              "delivery-performance-report",
              `按固定模板编制${currentScopeLabel} ${month} 月供应商监测分析报告，给出企业排名、区域对比、近三月走势及重点超期督办清单。`
            )
          }
        />
      )}

      {/* 模块 4：基本药物分析（页头 Tabs 切换：可视化分析 / 达标考核明细） */}
      {activeNav === "essential" && canView && (
        <EssentialDrugPanel
          data={essentialData}
          loading={ledgerLoading && !essentialData}
          activeTab={essentialTab}
          onSwitchTab={setEssentialTab}
          onOpenMonograph={onOpenMonograph}
          onAskReport={() =>
            triggerAgentReport(
              "essential-drug-report",
              `按固定模板编制${currentScopeLabel} ${month} 月基本药物配备使用情况分析报告，核查各级别医院配备率、处方量与金额占比达标情况。`
            )
          }
        />
      )}

      {/* 模块 5：库存预警（标准 Ant Design Pro 查询列表页：指标带 + 查询表单卡 + 全宽数据表格卡） */}
      {activeNav === "inventory" && canView && (
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <div className="wb-kpi-strip">
            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${inventorySubTab === "alerts" && invRiskFilter === "high" ? "is-selected" : ""}`}
              onClick={() => {
                setInventorySubTab("alerts");
                setInvRiskFilter("high");
              }}
            >
              <div className="wb-kpi-cell-head">
                <span>14天断货高危品规</span>
                <span className="wb-kpi-cell-action">筛选 ›</span>
              </div>
              <div className="wb-kpi-cell-val is-danger">
                <span>{invSummary.high_risk_count ?? 0}</span>
                <span className="wb-kpi-cell-unit">项</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>偏紧关注 {invSummary.medium_risk_count ?? 0} 项 · 监测 {invSummary.total_records ?? 0} 项</span>
              </div>
            </button>

            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${inventorySubTab === "patient" && shortageStatusFilter !== "已满足" ? "is-selected" : ""}`}
              onClick={() => {
                setInventorySubTab("patient");
                setShortageStatusFilter("all");
              }}
            >
              <div className="wb-kpi-cell-head">
                <span>患者缺药登记</span>
                <span className="wb-kpi-cell-action">台账 ›</span>
              </div>
              <div className="wb-kpi-cell-val is-blue">
                <span>{kpi?.registered ?? shortages.length}</span>
                <span className="wb-kpi-cell-unit">笔</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>未满足 {kpi?.pending ?? 0} 笔 · 涉及 {kpi?.varieties ?? 0} 品规</span>
              </div>
            </button>

            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${inventorySubTab === "patient" && shortageStatusFilter === "已满足" ? "is-selected" : ""}`}
              onClick={() => {
                setInventorySubTab("patient");
                setShortageStatusFilter("已满足");
              }}
            >
              <div className="wb-kpi-cell-head">
                <span>缺药满足率</span>
                <span className="wb-kpi-cell-action">已满足 ›</span>
              </div>
              <div className="wb-kpi-cell-val">
                <span>{kpi?.resolve_rate ?? 0}</span>
                <span className="wb-kpi-cell-unit">%</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>已满足 {kpi?.resolved ?? 0} 笔（儿童 {kpi?.pediatric_requests ?? 0} · 老年 {kpi?.elderly_requests ?? 0}）</span>
              </div>
            </button>

            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${inventorySubTab === "surplus" ? "is-selected" : ""}`}
              onClick={() => setInventorySubTab("surplus")}
            >
              <div className="wb-kpi-cell-head">
                <span>医院余缺上报</span>
                <span className="wb-kpi-cell-action">上报 ›</span>
              </div>
              <div className="wb-kpi-cell-val">
                <span>{surplusReports.length}</span>
                <span className="wb-kpi-cell-unit">条</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>覆盖 {scopedOrgs.length} 家医疗机构</span>
              </div>
            </button>
          </div>

          {inventorySubTab === "alerts" && (
            <>
              <Card className="wb-query-card">
                <div className="wb-query-grid">
                  <div className="wb-query-fields">
                    <div className="wb-query-item">
                      <span className="wb-query-label">医疗机构</span>
                      <Select
                        style={{ width: 200 }}
                        value={invOrgFilter}
                        onChange={setInvOrgFilter}
                        options={invOrgOptions}
                      />
                    </div>
                    <div className="wb-query-item">
                      <span className="wb-query-label">预警级别</span>
                      <Select
                        style={{ width: 196 }}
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
                    </div>
                    <div className="wb-query-item">
                      <span className="wb-query-label">关键词</span>
                      <Input
                        allowClear
                        prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                        placeholder="医院 / 药品 / 药理大类"
                        style={{ width: 220 }}
                        value={invQuery}
                        onChange={(e) => setInvQuery(e.target.value)}
                      />
                    </div>
                  </div>
                  <Button
                    onClick={() => {
                      setInvOrgFilter("");
                      setInvRiskFilter("alert");
                      setInvQuery("");
                    }}
                  >
                    重置
                  </Button>
                </div>
              </Card>

              <Card>
                <div className="wb-table-toolbar">
                  <Text strong style={{ fontSize: 15 }}>重点药品库存预警列表</Text>
                  <Text type="secondary" className="tabular-nums" style={{ fontSize: 13 }}>
                    共 {filteredInvItems.length} 项 · 点击行查看补货与跨院调剂方案
                  </Text>
                </div>
                <Table
                  size="middle"
                  rowKey={(r) => `${r.std_org_id}-${r.std_drug_id}`}
                  columns={inventoryColumns}
                  dataSource={filteredInvItems}
                  loading={ledgerLoading && invItems.length === 0}
                  pagination={{
                    pageSize: 10,
                    showSizeChanger: true,
                    showTotal: (t) => `共 ${t} 条记录`,
                  }}
                  scroll={{ x: 960 }}
                  rowClassName={() => "ds-table-row-clickable"}
                  onRow={(record) => ({
                    onClick: () => setSelectedInvDetail(record),
                  })}
                />
              </Card>
            </>
          )}

          {inventorySubTab === "patient" && (
            <>
              <Card className="wb-query-card">
                <div className="wb-query-grid">
                  <div className="wb-query-fields">
                    <div className="wb-query-item">
                      <span className="wb-query-label">医疗机构</span>
                      <Select
                        style={{ width: 210 }}
                        value={shortageOrgFilter}
                        onChange={setShortageOrgFilter}
                        options={[
                          { value: "all", label: "全部辖区医院" },
                          ...scopedOrgs.map((o) => ({ value: o.std_org_id, label: o.dept_name })),
                        ]}
                      />
                    </div>
                    <div className="wb-query-item">
                      <span className="wb-query-label">处理状态</span>
                      <Select
                        style={{ width: 140 }}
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
                    </div>
                    <div className="wb-query-item">
                      <span className="wb-query-label">关键词</span>
                      <Input
                        allowClear
                        prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                        placeholder="单号 / 药品 / 医院"
                        style={{ width: 220 }}
                        value={shortageQuery}
                        onChange={(e) => setShortageQuery(e.target.value)}
                      />
                    </div>
                  </div>
                  <Button
                    onClick={() => {
                      setShortageOrgFilter("all");
                      setShortageStatusFilter("all");
                      setShortageQuery("");
                    }}
                  >
                    重置
                  </Button>
                </div>
              </Card>

              <Card>
                <div className="wb-table-toolbar">
                  <Text strong style={{ fontSize: 15 }}>患者缺药登记台账</Text>
                  <Text type="secondary" className="tabular-nums" style={{ fontSize: 13 }}>
                    共 {filteredShortages.length} 笔 · 点击行查看登记与核实详情
                  </Text>
                </div>
                <Table
                  size="middle"
                  rowKey="id"
                  columns={shortageColumns}
                  dataSource={filteredShortages}
                  loading={ledgerLoading && shortages.length === 0}
                  pagination={{
                    pageSize: 10,
                    showSizeChanger: true,
                    showTotal: (t) => `共 ${t} 条记录`,
                  }}
                  scroll={{ x: 1050 }}
                  rowClassName={() => "ds-table-row-clickable"}
                  onRow={(record) => ({
                    onClick: () => setSelectedShortageDetail(record),
                  })}
                />
              </Card>
            </>
          )}

          {inventorySubTab === "surplus" && (
            <>
              <Card className="wb-query-card">
                <div className="wb-query-grid">
                  <div className="wb-query-fields">
                    <div className="wb-query-item">
                      <span className="wb-query-label">医疗机构</span>
                      <Select
                        style={{ width: 210 }}
                        value={surplusOrgFilter}
                        onChange={setSurplusOrgFilter}
                        options={[
                          { value: "all", label: "全部辖区医院" },
                          ...scopedOrgs.map((o) => ({ value: o.std_org_id, label: o.dept_name })),
                        ]}
                      />
                    </div>
                    <div className="wb-query-item">
                      <span className="wb-query-label">上报类型</span>
                      <Select
                        style={{ width: 140 }}
                        value={surplusTypeFilter}
                        onChange={setSurplusTypeFilter}
                        options={[
                          { value: "all", label: "全部类型" },
                          { value: "2", label: "短缺报缺" },
                          { value: "1", label: "积压余量" },
                        ]}
                      />
                    </div>
                    <div className="wb-query-item">
                      <span className="wb-query-label">关键词</span>
                      <Input
                        allowClear
                        prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                        placeholder="单号 / 药品 / 批号"
                        style={{ width: 220 }}
                        value={surplusQuery}
                        onChange={(e) => setSurplusQuery(e.target.value)}
                      />
                    </div>
                  </div>
                  <Button
                    onClick={() => {
                      setSurplusOrgFilter("all");
                      setSurplusTypeFilter("all");
                      setSurplusQuery("");
                    }}
                  >
                    重置
                  </Button>
                </div>
              </Card>

              <Card>
                <div className="wb-table-toolbar">
                  <Text strong style={{ fontSize: 15 }}>医院余缺上报台账</Text>
                  <Text type="secondary" className="tabular-nums" style={{ fontSize: 13 }}>
                    共 {filteredSurplus.length} 条 · 点击行查看上报明细
                  </Text>
                </div>
                <Table
                  size="middle"
                  rowKey="id"
                  columns={surplusColumns}
                  dataSource={filteredSurplus}
                  loading={ledgerLoading && surplusReports.length === 0}
                  pagination={{
                    pageSize: 10,
                    showSizeChanger: true,
                    showTotal: (t) => `共 ${t} 条记录`,
                  }}
                  scroll={{ x: 990 }}
                  rowClassName={() => "ds-table-row-clickable"}
                  onRow={(record) => ({
                    onClick: () => setSelectedSurplusDetail(record),
                  })}
                />
              </Card>
            </>
          )}

          <Drawer
            title={selectedInvDetail ? `库存预警明细 · ${selectedInvDetail.common_name}` : "库存预警明细"}
            open={Boolean(selectedInvDetail)}
            onClose={() => setSelectedInvDetail(null)}
            styles={{ wrapper: { width: 560 } }}
            extra={
              selectedInvDetail?.std_drug_id && (
                <Button size="small" type="primary" onClick={() => onOpenMonograph?.(selectedInvDetail.std_drug_id)}>
                  查看药品说明书
                </Button>
              )
            }
          >
            {selectedInvDetail && (
              <Space orientation="vertical" size={14} style={{ width: "100%" }}>
                <Flex gap={8} wrap="wrap" align="center">
                  <Tag color={(RISK_META[selectedInvDetail.risk_level] || {}).color || "default"}>
                    {(RISK_META[selectedInvDetail.risk_level] || {}).label || selectedInvDetail.risk_level}
                  </Tag>
                  {selectedInvDetail.storage_mode === "cold_chain" && <Tag color="error">冷链 2–8℃</Tag>}
                  {selectedInvDetail.near_expiry && <Tag color="warning">近效期（≤90天）</Tag>}
                  {selectedInvDetail.is_essential_drug && <Tag color="success">国家基药</Tag>}
                </Flex>
                <Descriptions size="small" column={2} bordered>
                  <Descriptions.Item label="医疗机构" span={2}>{selectedInvDetail.dept_name}（{selectedInvDetail.ygt_name}）</Descriptions.Item>
                  <Descriptions.Item label="药品规格" span={2}>{selectedInvDetail.common_name} · {selectedInvDetail.spec}</Descriptions.Item>
                  <Descriptions.Item label="药理大类">{selectedInvDetail.category_l1 || "—"}</Descriptions.Item>
                  <Descriptions.Item label="现存 / 安全阈值">
                    <Text strong style={{ color: selectedInvDetail.risk_level === "high" ? token.colorError : token.colorText }}>
                      {selectedInvDetail.inventory_num}
                    </Text>{" "}
                    / {selectedInvDetail.threshold_num} {selectedInvDetail.pkg_unit}
                  </Descriptions.Item>
                  <Descriptions.Item label="预计可撑">
                    <Text strong style={{ color: (selectedInvDetail.estimated_cover_days ?? 999) <= 7 ? token.colorError : token.colorWarning }}>
                      {selectedInvDetail.estimated_cover_days >= 999 ? "充裕" : `${selectedInvDetail.estimated_cover_days} 天`}
                    </Text>
                  </Descriptions.Item>
                  <Descriptions.Item label="14天预测消耗">
                    {selectedInvDetail.forecast_14d_qty ?? "—"} {selectedInvDetail.pkg_unit}
                  </Descriptions.Item>
                  <Descriptions.Item label="建议补货量">
                    <Text strong>{selectedInvDetail.recommended_restock_qty ?? 0} {selectedInvDetail.pkg_unit}</Text>
                  </Descriptions.Item>
                  <Descriptions.Item label="可跨院调入">
                    {selectedInvDetail.transfer_cover_qty > 0
                      ? `${selectedInvDetail.suggested_donor_org}（${selectedInvDetail.transfer_cover_qty}${selectedInvDetail.pkg_unit}）`
                      : "需直采补库"}
                  </Descriptions.Item>
                  <Descriptions.Item label="最近效期 / 剩余天数" span={2}>
                    {selectedInvDetail.nearest_expiry_date || "—"}{selectedInvDetail.expiry_days_left != null ? `（剩余 ${selectedInvDetail.expiry_days_left} 天）` : ""}
                  </Descriptions.Item>
                </Descriptions>
              </Space>
            )}
          </Drawer>

          <Drawer
            title={selectedShortageDetail ? `患者缺药单明细 · ${selectedShortageDetail.request_no}` : "患者缺药单明细"}
            open={Boolean(selectedShortageDetail)}
            onClose={() => setSelectedShortageDetail(null)}
            styles={{ wrapper: { width: 540 } }}
            extra={
              selectedShortageDetail?.std_drug_id && (
                <Button size="small" type="primary" onClick={() => onOpenMonograph?.(selectedShortageDetail.std_drug_id)}>
                  查看药品说明书
                </Button>
              )
            }
          >
            {selectedShortageDetail && (
              <Descriptions size="small" column={2} bordered>
                <Descriptions.Item label="登记单号">{selectedShortageDetail.request_no}</Descriptions.Item>
                <Descriptions.Item label="当前状态">
                  <Tag
                    color={
                      selectedShortageDetail.status === "已满足"
                        ? "success"
                        : selectedShortageDetail.status === "处理中"
                          ? "processing"
                          : "warning"
                    }
                   
                  >
                    {selectedShortageDetail.status}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="医疗机构" span={2}>{selectedShortageDetail.dept_name}（{selectedShortageDetail.ygt_name}）</Descriptions.Item>
                <Descriptions.Item label="登记药品" span={2}>{selectedShortageDetail.common_name} · {selectedShortageDetail.spec}</Descriptions.Item>
                <Descriptions.Item label="需求数量">{selectedShortageDetail.requested_qty}{selectedShortageDetail.requested_unit}</Descriptions.Item>
                <Descriptions.Item label="患者人群">{selectedShortageDetail.age_group || "—"}</Descriptions.Item>
                <Descriptions.Item label="核实分类">{selectedShortageDetail.verify_type || "待核实"}</Descriptions.Item>
                <Descriptions.Item label="登记时间">{String(selectedShortageDetail.created_at || "").slice(0, 16)}</Descriptions.Item>
                <Descriptions.Item label="处置与说明" span={2}>
                  {selectedShortageDetail.resolution_note || selectedShortageDetail.remark || "暂未录入补充处置意见"}
                </Descriptions.Item>
              </Descriptions>
            )}
          </Drawer>

          <Drawer
            title={selectedSurplusDetail ? `医院余缺上报明细 · ${selectedSurplusDetail.apply_no}` : "医院余缺上报明细"}
            open={Boolean(selectedSurplusDetail)}
            onClose={() => setSelectedSurplusDetail(null)}
            styles={{ wrapper: { width: 540 } }}
            extra={
              selectedSurplusDetail?.std_drug_id && (
                <Button size="small" type="primary" onClick={() => onOpenMonograph?.(selectedSurplusDetail.std_drug_id)}>
                  查看药品说明书
                </Button>
              )
            }
          >
            {selectedSurplusDetail && (
              <Descriptions size="small" column={2} bordered>
                <Descriptions.Item label="上报单号">{selectedSurplusDetail.apply_no}</Descriptions.Item>
                <Descriptions.Item label="上报类型">
                  <Tag color={selectedSurplusDetail.document_type === "2" ? "error" : "processing"}>
                    {selectedSurplusDetail.document_type === "2" ? "短缺报缺" : "积压余量"}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="医疗机构" span={2}>{selectedSurplusDetail.dept_name}</Descriptions.Item>
                <Descriptions.Item label="药品规格" span={2}>{selectedSurplusDetail.common_name} · {selectedSurplusDetail.spec}</Descriptions.Item>
                <Descriptions.Item label="上报数量">{selectedSurplusDetail.report_quantity} {selectedSurplusDetail.pkg_unit}</Descriptions.Item>
                <Descriptions.Item label="当前状态">
                  <Tag color={(SURPLUS_STATE_META[selectedSurplusDetail.state] || {}).color || "default"}>
                    {(SURPLUS_STATE_META[selectedSurplusDetail.state] || {}).label || selectedSurplusDetail.state_label || selectedSurplusDetail.state}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="批号">{selectedSurplusDetail.batch_no || "—"}</Descriptions.Item>
                <Descriptions.Item label="效期">{selectedSurplusDetail.expiry_date || "—"}</Descriptions.Item>
                <Descriptions.Item label="上报时间" span={2}>{String(selectedSurplusDetail.r_add_time || "").slice(0, 16)}</Descriptions.Item>
                <Descriptions.Item label="说明备注" span={2}>{selectedSurplusDetail.remark || "无"}</Descriptions.Item>
              </Descriptions>
            )}
          </Drawer>
        </Space>
      )}
    </AdminLayout>
  );
}
