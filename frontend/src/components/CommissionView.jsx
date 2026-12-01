import React, { useEffect, useMemo, useState } from "react";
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
  CheckCircleOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  MedicineBoxOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import { api } from "../api";
import AdminLayout from "./AdminLayout";
import AgentChatPane from "./AgentChatPane";
import { DeliveryLedgerPanel, UsageAnomalyLedgerPanel } from "./commission/CommissionLedgerPanels";

const { Text } = Typography;

const SURPLUS_STATE_META = {
  "0": { label: "待提交", color: "default" },
  "1": { label: "已提交", color: "processing" },
  "2": { label: "已上报", color: "warning" },
  "3": { label: "已撤单", color: "default" },
  "4": { label: "调拨中", color: "processing" },
  "5": { label: "已完成", color: "success" },
};

const FALLBACK_COMMISSION_SCOPES = [
  { id: "hubei", label: "湖北省卫健委药政处（全省试点）", short_label: "省卫健委", tier: "province", tier_label: "省级", area_prefix: "", parent_id: "" },
  { id: "CITY_4212", label: "咸宁市卫健委", short_label: "咸宁市", tier: "city", tier_label: "市州级", area_prefix: "4212", parent_id: "hubei" },
  { id: "CITY_4228", label: "恩施州卫健委", short_label: "恩施州", tier: "city", tier_label: "市州级", area_prefix: "4228", parent_id: "hubei" },
  { id: "COUNTY_421222", label: "通城县卫健局", short_label: "通城县", tier: "county", tier_label: "区县级", area_prefix: "421222", parent_id: "CITY_4212" },
  { id: "COUNTY_422828", label: "鹤峰县卫健局", short_label: "鹤峰县", tier: "county", tier_label: "区县级", area_prefix: "422828", parent_id: "CITY_4228" },
];

/**
 * 卫健委数字药政智能体工作台（方案 A）：
 * - 默认首页：数字药政智能体（对话问数 + 固定格式报告 Skill + Word/PDF 预览下载）；
 * - 辅助页签：数据台账（只读核对表：配送履约 / 用量异动 / 供需缺药），与智能体 MCP 工具共用同一数据源。
 * - 仅面向省卫健委 → 市州卫健委 → 区县卫健局三级监管层级，不包含数据驾驶舱、独立说明书库和医院智能库管。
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
  const [ledgerTab, setLedgerTab] = useState("delivery");
  const canView = Boolean(boot?.actor?.permissions?.includes("view_overview"));
  const activeNav = canView ? requestedNav : "chat";

  const [deliveryData, setDeliveryData] = useState(null);
  const [anomalyData, setAnomalyData] = useState(null);
  const [overview, setOverview] = useState(null);
  const [shortages, setShortages] = useState([]);
  const [surplusReports, setSurplusReports] = useState([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  const [shortageSource, setShortageSource] = useState("patient");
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

  // 拉取数据台账只读数据（仅在查看数据台账或已切换范围/月份时同步，保证智能体首屏轻快）
  useEffect(() => {
    let active = true;
    if (!canView) return;
    setLedgerLoading(true);
    Promise.all([
      api.deliveryPerformance(scope, month),
      api.usageAnomaly(scope, month),
      api.overview(scope, month),
      api.shortages(scope, month),
      api.surplus(scope, month),
    ])
      .then(([dlv, anm, ov, sh, sp]) => {
        if (!active) return;
        setDeliveryData(dlv);
        setAnomalyData(anm);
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

  // 严格按当前登录卫健委层级构造智能体可切换的监管视角（省 -> 市州 -> 区县）
  const chatScopeOptions = useMemo(() => {
    const actorScope = boot?.actor?.is_simulated_account ? boot.actor.scope : scope;
    const isSimulated = Boolean(boot?.actor?.is_simulated_account);

    if (!isSimulated) {
      return commissionScopes.map((s) => ({
        value: s.id,
        label: s.label,
        tag: s.tier_label,
      }));
    }

    if (actorScope === "hubei") {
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

  const triggerAgentReport = (skillId, question) => {
    setActiveNav("chat");
    onSubmitChat?.(question, [skillId], { startNewThread: true });
  };

  const navItems = [
    {
      key: "ledger",
      label: "数据台账",
      icon: <DatabaseOutlined />,
    },
  ];

  const kpi = overview?.shortage_kpi;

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

  const ledgerTopbarTitle = (
    <div className="wb-header-tabs" role="tablist" aria-label="卫健委只读数据台账切换">
      <button
        type="button"
        role="tab"
        aria-selected={ledgerTab === "delivery"}
        className={`wb-header-tab ${ledgerTab === "delivery" ? "is-active" : ""}`}
        onClick={() => setLedgerTab("delivery")}
      >
        配送履约
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={ledgerTab === "anomaly"}
        className={`wb-header-tab ${ledgerTab === "anomaly" ? "is-active" : ""}`}
        onClick={() => setLedgerTab("anomaly")}
      >
        用量异动
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={ledgerTab === "shortages"}
        className={`wb-header-tab ${ledgerTab === "shortages" ? "is-active" : ""}`}
        onClick={() => setLedgerTab("shortages")}
      >
        供需缺药
      </button>
    </div>
  );

  return (
    <AdminLayout
      portal="commission"
      serviceMode={serviceMode}
      peerUrls={peerUrls}
      brandTitle="湖北省数字药政智能体"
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
      showMonthFilter={activeNav === "ledger"}
      onSwitchPortal={onSwitchPortal}
      onSwitchOrganization={onSwitchOrganization}
      onQuickSearchDrugs={null}
      onResetDemo={onResetDemo}
      resetting={resetting}
      boot={boot}
      isDark={isDark}
      onToggleTheme={onToggleTheme}
      isChatView={isChatView}
      scrollResetKey={ledgerTab}
      pageTitle={
        isChatView
          ? (canView && activeThread?.title) || "数字药政智能体"
          : ledgerTopbarTitle
      }
      headerExtra={
        <Space size={8}>
          {activeNav === "ledger" && (
            <Tag variant="filled" style={{ margin: 0 }}>
              {currentScopeLabel}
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

      {/* 视图 0：数字药政智能体主工作台 */}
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

      {/* 视图 1：只读数据台账（配送履约 / 用量异动 / 供需缺药） */}
      {activeNav === "ledger" && canView && ledgerTab === "delivery" && (
        <DeliveryLedgerPanel
          data={deliveryData}
          loading={ledgerLoading && !deliveryData}
          onAskReport={() =>
            triggerAgentReport(
              "delivery-performance-report",
              `按固定报告模板编制${currentScopeLabel} ${month} 月企业配送履约考核报告，给出企业排名、区域对比、近三月走势及重点超期督办清单。`
            )
          }
        />
      )}

      {activeNav === "ledger" && canView && ledgerTab === "anomaly" && (
        <UsageAnomalyLedgerPanel
          data={anomalyData}
          loading={ledgerLoading && !anomalyData}
          onOpenMonograph={onOpenMonograph}
          onAskReport={() =>
            triggerAgentReport(
              "usage-anomaly-report",
              `按固定报告模板编制${currentScopeLabel} ${month} 月药品用量同环比异动监测报告，结合药品说明书药理分类列出飙升大类、单品解读及下月预测。`
            )
          }
        />
      )}

      {activeNav === "ledger" && canView && ledgerTab === "shortages" && (
        <Space orientation="vertical" size={14} style={{ width: "100%" }}>
          <Row gutter={[14, 14]}>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card dsh-kpi-card--blue" size="small">
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="患者缺药登记" value={kpi?.registered ?? shortages.length} suffix="笔" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <MedicineBoxOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  涉及 {kpi?.varieties ?? 0} 个品规
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card dsh-kpi-card--danger" size="small">
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="待处理 / 未满足" value={kpi?.pending ?? 0} suffix="笔" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <AlertOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  儿童 {kpi?.pediatric_requests ?? 0} · 老年 {kpi?.elderly_requests ?? 0}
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
                  已满足 {kpi?.resolved ?? 0} 笔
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
                  value={shortageSource}
                  onChange={setShortageSource}
                  options={[
                    { value: "patient", label: `患者缺药登记 (${shortages.length})` },
                    { value: "surplus", label: `医院余缺上报 (${surplusReports.length})` },
                  ]}
                />
              </Flex>
            }
            extra={
              <Button
                type="primary"
                size="small"
                icon={<FileTextOutlined />}
                onClick={() =>
                  triggerAgentReport(
                    "monthly-redhead-report",
                    `编制${currentScopeLabel} ${month} 月药品供需监测、断货预警与患者缺药保供月度分析报告。`
                  )
                }
              >
                让智能体生成供需月报
              </Button>
            }
          >
            {shortageSource === "patient" ? (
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
