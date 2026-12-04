import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Space,
  Tabs,
  Tag,
  Typography,
  theme,
} from "antd";
import {
  AlertOutlined,
  AuditOutlined,
  CloudServerOutlined,
  DatabaseOutlined,
  DownloadOutlined,
  FileTextOutlined,
  RadarChartOutlined,
  SafetyCertificateOutlined,
  TruckOutlined,
} from "@ant-design/icons";
import { api, downloadReport } from "../api";
import AdminLayout from "./AdminLayout";
import AgentChatPane from "./AgentChatPane";
import { DeliveryLedgerPanel } from "./commission/CommissionLedgerPanels";
import ShortageReservePanel from "./commission/ShortageReservePanel";
import {
  AuditRulesPanel,
  CatalogGovernancePanel,
  EssentialDrugPanel,
  PrescriptionAuditPanel,
  SyndromeWarningPanel,
} from "./commission/CommissionGovernancePanels";

const { Text } = Typography;

const FALLBACK_COMMISSION_SCOPES = [
  { id: "hubei", label: "湖北省卫健委药政处（全省试点）", short_label: "省卫健委", tier: "province", tier_label: "省级", area_prefix: "", parent_id: "" },
  { id: "CITY_4212", label: "咸宁市卫健委", short_label: "咸宁市", tier: "city", tier_label: "市州级", area_prefix: "4212", parent_id: "hubei" },
  { id: "CITY_4228", label: "恩施州卫健委", short_label: "恩施州", tier: "city", tier_label: "市州级", area_prefix: "4228", parent_id: "hubei" },
  { id: "COUNTY_421222", label: "通城县卫健局", short_label: "通城县", tier: "county", tier_label: "区县级", area_prefix: "421222", parent_id: "CITY_4212" },
  { id: "COUNTY_422828", label: "鹤峰县卫健局", short_label: "鹤峰县", tier: "county", tier_label: "区县级", area_prefix: "422828", parent_id: "CITY_4228" },
];

const MODULE_TITLES = {
  catalog: "目录清洗",
  audit: "处方抽查",
  syndrome: "五大症候群预警",
  essential: "基本药物分析",
  delivery: "配送企业监管",
  "shortage-reserve": "短缺药储备预警",
};

/**
 * 湖北省数智药政智能体工作台：
 * - 默认首页：数智药政智能体（覆盖 6 大药政模块快捷问数、自然语言专题报告、政务精简/可视化双版式导出）；
 * - 侧边栏 6 个独立一级业务入口：目录清洗、处方抽查（含省审方规则库与文件批量导入）、五大症候群预警（湖北省热力地图）、
 *   基本药物分析、配送企业监管（招采直连 + 季度推送）、短缺药储备预警（省—市—县宏观大盘）。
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
  const [auditSubTab, setAuditSubTab] = useState("audit");
  const [syndromeTab, setSyndromeTab] = useState("analysis");
  const [syndromeFocusJump, setSyndromeFocusJump] = useState("");
  const [essentialTab, setEssentialTab] = useState("analysis");
  const [deliveryTab, setDeliveryTab] = useState("analysis");
  const [deliveryPeriod, setDeliveryPeriod] = useState("month");
  const [reserveLevel, setReserveLevel] = useState("county");
  const [reserveWatchCat, setReserveWatchCat] = useState("");
  const [batchStatus, setBatchStatus] = useState(null);
  const [batchDrawerOpen, setBatchDrawerOpen] = useState(false);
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
  const [reserveData, setReserveData] = useState(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [mutatingRuleId, setMutatingRuleId] = useState("");
  const [mutatingSyndromeCode, setMutatingSyndromeCode] = useState("");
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
      api.deliveryPerformance(scope, month, "", deliveryPeriod),
      api.essentialDrugs(scope, month),
      api.shortageReserveWarning(scope, month, { watchCategory: reserveWatchCat, level: reserveLevel }),
      api.reportsBatchStatus(scope).catch(() => null),
    ])
      .then(([gov, aud, syn, dlv, ess, resv, batch]) => {
        if (!active) return;
        setGovernanceData(gov);
        setAuditData(aud);
        setSyndromeData(syn);
        setDeliveryData(dlv);
        setEssentialData(ess);
        setReserveData(resv);
        if (batch) setBatchStatus(batch);
      })
      .catch((e) => active && onToast?.(e.message, "error"))
      .finally(() => {
        if (active) setLedgerLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scope, month, refreshKey, canView, deliveryPeriod, reserveLevel, reserveWatchCat]);

  const refreshBatchStatus = useCallback(async () => {
    try {
      const st = await api.reportsBatchStatus(scope);
      if (st) setBatchStatus(st);
    } catch {
      // ignore
    }
  }, [scope]);

  const handleAckJob = useCallback(
    async (jobId) => {
      try {
        await api.ackReportNotification(jobId, scope);
        await refreshBatchStatus();
      } catch {
        // ignore
      }
    },
    [scope, refreshBatchStatus]
  );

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

  const navItems = [
    {
      key: "catalog",
      label: "目录清洗",
      icon: <DatabaseOutlined />,
    },
    {
      key: "audit",
      label: "处方抽查",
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
      label: "配送企业监管",
      icon: <TruckOutlined />,
    },
    {
      key: "shortage-reserve",
      label: "短缺药储备预警",
      icon: <AlertOutlined />,
      badge: reserveData?.summary?.red_count || 0,
      urgent: true,
    },
  ];

  const isChatView = activeNav === "chat";
  const isNewChatActive = isChatView && (!activeThread || activeThread.turns.length === 0);

  const activePageTabs = useMemo(() => {
    if (!canView || isChatView) return null;
    if (activeNav === "audit") {
      return (
        <Tabs
          className="wb-page-tabs"
          activeKey={auditSubTab}
          onChange={setAuditSubTab}
          items={[
            {
              key: "audit",
              label: (
                <span>
                  处方抽查
                  <span className="wb-tab-count">{auditData?.summary?.flagged_total ?? auditData?.flagged_prescriptions?.length ?? 0}</span>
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
            { key: "analysis", label: "地区热力预警" },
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
    return null;
  }, [
    canView,
    isChatView,
    activeNav,
    auditSubTab,
    syndromeTab,
    essentialTab,
    deliveryTab,
    auditData?.summary?.flagged_total,
    auditData?.flagged_prescriptions?.length,
    auditData?.provincial_rules?.length,
    syndromeData?.monitoring_rules?.length,
  ]);

  const moduleReportAction = useMemo(() => {
    if (isChatView || !canView) return null;
    if (activeNav === "catalog") {
      return {
        label: "生成目录清洗报告",
        icon: <FileTextOutlined />,
        onClick: () =>
          triggerAgentReport(
            "catalog-governance-check",
            `核查${currentScopeLabel}医疗机构药品目录清洗与 AI 说明书疾病/症候群打标情况，列出各院清洗率、典型脏数据对照与支撑下游预警的打标分布。`
          ),
      };
    }
    if (activeNav === "audit") {
      return {
        label: "生成处方抽查督办报告",
        icon: <FileTextOutlined />,
        onClick: () =>
          triggerAgentReport(
            "prescription-audit-check",
            `请站在省级管理部门视角，编制${currentScopeLabel} ${month} 月处方抽查汇总与规则趋同督办报告：涵盖全省抽查总数、合格率、不合理大类分布、分市州合格率排名及“区域初审放行 · 省标复核检出”规则差异督办清单。`
          ),
      };
    }
    if (activeNav === "syndrome") {
      return {
        label: "生成地区预警专报",
        icon: <RadarChartOutlined />,
        onClick: () =>
          triggerAgentReport(
            "syndrome-warning-report",
            `聚焦湖北省红/橙异常上升地区与退烧药、抗病毒药、止泻药等对症用药异动，编制${currentScopeLabel} ${month} 月五大症候群地区预警报告，列出重点市州及县/乡镇预警、传染病线索佐证与备药建议。`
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
        label: "生成配送企业监管报告",
        icon: <FileTextOutlined />,
        onClick: () =>
          triggerAgentReport(
            "delivery-performance-report",
            `基于湖北省医药招采子系统数据，按固定模板编制${currentScopeLabel} ${deliveryPeriod === "quarter" ? "季度" : `${month} 月`}配送企业监管分析报告，给出企业排名、区域对比、走势及超期督办清单，供向医保与药监推送。`
          ),
      };
    }
    if (activeNav === "shortage-reserve") {
      return {
        label: "生成短缺药储备预警报告",
        icon: <AlertOutlined />,
        onClick: () =>
          triggerAgentReport(
            "restock-dispatch",
            `聚焦易短缺药品目录、急抢救关键药品与季节性重点药品，编制${currentScopeLabel} ${month} 月省—市—县宏观短缺药储备预警与跨市县保供建议单。`
          ),
      };
    }
    return null;
  }, [isChatView, canView, activeNav, currentScopeLabel, month, deliveryPeriod]);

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
      scrollResetKey={`${activeNav}-${auditSubTab}-${syndromeTab}-${essentialTab}-${deliveryTab}`}
      navResetSeq={navResetSeq}
      pageTitle={resolvedPageTitle}
      pageTabs={activePageTabs}
      headerExtra={
        <Space size={8}>
          {canView && (
            <Badge count={batchStatus?.unread_ready_count || 0} size="small">
              <Button
                size="small"
                icon={<CloudServerOutlined />}
                onClick={() => {
                  refreshBatchStatus();
                  setBatchDrawerOpen(true);
                }}
              >
                专网跑批与任务
              </Button>
            </Badge>
          )}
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

      {/* 模块 1：目录清洗（AI 说明书知识库清洗 + 疾病/症候群标签串联下游预警） */}
      {activeNav === "catalog" && canView && (
        <CatalogGovernancePanel
          data={governanceData}
          loading={ledgerLoading && !governanceData}
          onOpenMonograph={onOpenMonograph}
          onJumpToSyndrome={(synCode) => {
            setSyndromeFocusJump(synCode || "respiratory_fever");
            setSyndromeTab("analysis");
            setActiveNav("syndrome");
          }}
        />
      )}

      {/* 模块 2：处方抽查（页头 Tabs 切换：处方抽查 / 省审方规则库） */}
      {activeNav === "audit" && canView && auditSubTab === "audit" && (
        <PrescriptionAuditPanel
          data={auditData}
          scope={scope}
          month={month}
          loading={ledgerLoading && !auditData}
          onOpenMonograph={onOpenMonograph}
          onToast={onToast}
          onAskReport={(q) => triggerAgentReport("prescription-audit-check", q)}
        />
      )}

      {activeNav === "audit" && canView && auditSubTab === "rules" && (
        <AuditRulesPanel
          data={auditData}
          loading={ledgerLoading && !auditData}
          mutatingRuleId={mutatingRuleId}
          canManageRules={!boot?.actor?.scope || boot.actor.scope === "hubei"}
          onToggleRule={handleToggleAuditRule}
          onCreateRule={handleCreateAuditRule}
          onUpdateRule={handleUpdateAuditRule}
          onDeleteRule={handleDeleteAuditRule}
          onImportCompleted={refreshAuditNow}
          onOpenMonograph={onOpenMonograph}
          onToast={onToast}
        />
      )}

      {/* 模块 3：五大症候群预警（湖北省热力地图 + 地区主动预警） */}
      {activeNav === "syndrome" && canView && (
        <SyndromeWarningPanel
          data={syndromeData}
          scope={scope}
          month={month}
          initialFocusCode={syndromeFocusJump}
          loading={ledgerLoading && !syndromeData}
          activeTab={syndromeTab}
          onSwitchTab={setSyndromeTab}
          mutatingRuleCode={mutatingSyndromeCode}
          canManageRules={!boot?.actor?.scope || boot.actor.scope === "hubei"}
          onUpdateRule={handleUpdateSyndromeRule}
          onResetRules={handleResetSyndromeRules}
          onOpenMonograph={onOpenMonograph}
          onAskReport={(focusArg) =>
            triggerAgentReport(
              "syndrome-warning-report",
              typeof focusArg === "string"
                ? focusArg
                : focusArg
                  ? `重点针对${currentScopeLabel} ${month} 月「${focusArg.syndrome_name}」（当月哨点用药量 ${focusArg.current_qty}，同比 ${focusArg.yoy_pct ?? "—"}%）开展地区监测研判，列出湖北省红/橙预警市州与重点县/乡镇异常、驱动品规与备药建议。`
                  : `聚焦湖北省地区主动预警与退烧药、抗病毒药、止泻药异动，编制${currentScopeLabel} ${month} 月五大症候群预警报告。`
            )
          }
        />
      )}

      {/* 模块 4：基本药物分析 */}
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

      {/* 模块 5：配送企业监管（招采直连溯源 + 月度/季度切换 + 医保/药监邮件直推） */}
      {activeNav === "delivery" && canView && (
        <DeliveryLedgerPanel
          data={deliveryData}
          scope={scope}
          period={deliveryPeriod}
          onChangePeriod={setDeliveryPeriod}
          loading={ledgerLoading && !deliveryData}
          activeTab={deliveryTab}
          onSwitchTab={setDeliveryTab}
          onToast={onToast}
        />
      )}

      {/* 模块 6：短缺药储备预警（易短缺 / 急抢救 / 季节性重点药品 × 省—市—县宏观大盘） */}
      {activeNav === "shortage-reserve" && canView && (
        <ShortageReservePanel
          data={reserveData}
          loading={ledgerLoading && !reserveData}
          level={reserveLevel}
          onChangeLevel={setReserveLevel}
          watchCategory={reserveWatchCat}
          onChangeWatchCategory={setReserveWatchCat}
          onOpenMonograph={onOpenMonograph}
          onAskReport={(q) => triggerAgentReport("restock-dispatch", q)}
        />
      )}

      <Drawer
        open={batchDrawerOpen}
        onClose={() => setBatchDrawerOpen(false)}
        width={520}
        title="卫生专网离线跑批与后台报告任务中心"
      >
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <Alert
            type="success"
            showIcon
            title={batchStatus?.offline_warehouse?.mode || "T+1 夜间离线预聚合（每日 02:00 自动跑批）"}
            description={
              batchStatus?.offline_warehouse?.deployment_note ||
              "卫生专网内网运行 · 算力与模型对接湖北省数据集团 · 原始大表明细离线预聚合，不直传大模型。"
            }
          />
          <Descriptions bordered size="small" column={2}>
            <Descriptions.Item label="最近离线跑批">
              {batchStatus?.offline_warehouse?.last_run_at || "今日 02:00:18"}
            </Descriptions.Item>
            <Descriptions.Item label="引擎状态">
              <Tag color="success" style={{ marginInlineEnd: 0 }}>
                {batchStatus?.offline_warehouse?.status || "已就绪"}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="已预聚合处方">
              {(batchStatus?.offline_warehouse?.indexed_prescriptions ?? 0).toLocaleString()} 条
            </Descriptions.Item>
            <Descriptions.Item label="已预聚合招采单">
              {(batchStatus?.offline_warehouse?.indexed_delivery_orders ?? 0).toLocaleString()} 笔
            </Descriptions.Item>
          </Descriptions>

          <Card size="small" title={`后台异步报告任务（运行中 ${batchStatus?.running_count ?? 0} · 待查阅 ${batchStatus?.unread_ready_count ?? 0}）`}>
            {(batchStatus?.recent_jobs || []).length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无后台导出的报告任务，生成报告后即使离开页面也可在此直接下载" />
            ) : (
              <Flex vertical gap={10}>
                {(batchStatus?.recent_jobs || []).map((job) => (
                  <div
                    key={job.id}
                    style={{
                      padding: "10px 12px",
                      borderRadius: 8,
                      border: `1px solid ${!job.read_notified && job.status === "ready" ? token.colorPrimaryBorder : token.colorBorderSecondary}`,
                      background: !job.read_notified && job.status === "ready" ? token.colorPrimaryBg : token.colorBgContainer,
                    }}
                  >
                    <Flex justify="space-between" align="flex-start" gap={8}>
                      <div style={{ minWidth: 0 }}>
                        <Flex gap={6} align="center" wrap="wrap">
                          <Text strong style={{ fontSize: 13 }}>{job.title}</Text>
                          <Tag color={job.report_style === "gov_brief" ? "volcano" : "blue"} style={{ marginInlineEnd: 0, fontSize: 10.5 }}>
                            {job.report_style === "gov_brief" ? "政务通报版" : "可视化研判版"}
                          </Tag>
                          <Tag color={job.status === "ready" ? "success" : job.status === "failed" ? "error" : "processing"} style={{ marginInlineEnd: 0, fontSize: 10.5 }}>
                            {job.status === "ready" ? "已生成" : job.status === "failed" ? "失败" : "后台生成中"}
                          </Tag>
                        </Flex>
                        <div style={{ fontSize: 11.5, color: token.colorTextTertiary, marginTop: 4 }}>
                          {job.month} · {String(job.created_at || "").slice(0, 19).replace("T", " ")}
                        </div>
                      </div>
                      {job.status === "ready" && (
                        <Space size={6}>
                          <Button
                            size="small"
                            type="primary"
                            ghost
                            icon={<DownloadOutlined />}
                            onClick={() => {
                              handleAckJob(job.id);
                              downloadReport(`/api/reports/${encodeURIComponent(job.id)}/word?scope=${encodeURIComponent(scope)}`, job.title, ".docx").catch(
                                (e) => onToast?.(e.message, "error")
                              );
                            }}
                          >
                            Word
                          </Button>
                          {!job.read_notified && (
                            <Button size="small" onClick={() => handleAckJob(job.id)}>
                              标为已读
                            </Button>
                          )}
                        </Space>
                      )}
                    </Flex>
                  </div>
                ))}
              </Flex>
            )}
          </Card>
        </Space>
      </Drawer>
    </AdminLayout>
  );
}
