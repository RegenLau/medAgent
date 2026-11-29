import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Col,
  Empty,
  Flex,
  Form,
  Input,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import {
  CalculatorOutlined,
  CheckCircleOutlined,
  DatabaseOutlined,
  EditOutlined,
  FileTextOutlined,
  ReadOutlined,
  SearchOutlined,
  UndoOutlined,
  UnorderedListOutlined,
} from "@ant-design/icons";
import { Bar } from "@ant-design/plots";
import { api } from "../api";
import AdminLayout from "./AdminLayout";
import AgentChatPane from "./AgentChatPane";
import DrugCatalogPanel from "./DrugCatalogPanel";
import ApprovalCard from "./governance/ApprovalCard";
import DecisionInbox from "./governance/DecisionInbox";

const { Text } = Typography;

const NAV_TITLES = {
  chat: "药事智能体",
  shortages: "缺药待办与调剂审批",
  inventory: "库存监测与 14 天智能备药",
  catalog: "37 字段说明书资料库",
};

export default function HospitalView({
  orgs = [],
  orgId,
  onChangeHospital,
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
  onDataChanged,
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
  const { notification } = AntdApp.useApp();
  const [activeNav, setActiveNav] = useState("shortages");
  const [overview, setOverview] = useState(null);
  const [shortages, setShortages] = useState([]);
  const [inventory, setInventory] = useState(null);

  const [selectedReq, setSelectedReq] = useState(null);
  const [editingResolved, setEditingResolved] = useState(false);
  const [checkResult, setCheckResult] = useState(null);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const checkKey = selectedReq && selectedReq.std_org_id === orgId ? selectedReq.id + ":" + orgId : null;
  const subCard = checkKey && checkResult?.key === checkKey ? checkResult.card : null;
  const selectedRef = useRef(null);
  const [subLoading, setSubLoading] = useState(false);

  const [verifyType, setVerifyType] = useState("临时断货");
  const [statusVal, setStatusVal] = useState("处理中");
  const [resNote, setResNote] = useState("");
  const [altDrugId, setAltDrugId] = useState("");
  const [selectedDonorOrg, setSelectedDonorOrg] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyInboxId, setBusyInboxId] = useState(null);
  const [approvalStamps, setApprovalStamps] = useState({});

  const [invQuery, setInvQuery] = useState("");
  const [riskFilter, setRiskFilter] = useState("");
  const { token } = theme.useToken();

  useEffect(() => {
    let active = true;
    Promise.all([
      api.overview(orgId, month),
      api.shortages(orgId, month),
    ])
      .then(([ov, sh]) => {
        if (!active) return;
        setOverview(ov);
        const list = sh.items || [];
        setShortages(list);
        if (list.length > 0) {
          const previous = selectedRef.current;
          const keep = list.find((x) => x.id === previous?.id);
          const next = keep || list.find((x) => ["待核实", "处理中"].includes(x.status)) || list[0];
          if (JSON.stringify(next) !== JSON.stringify(previous)) syncFormFromReq(next);
        } else {
          setSelectedReq(null);
          selectedRef.current = null;
          setCheckResult(null);
        }
      })
      .catch((e) => active && onToast?.(e.message, "error"));
    return () => { active = false; };
  }, [orgId, month, refreshKey]);

  useEffect(() => {
    let active = true;
    api.inventory(orgId, invQuery, riskFilter).then((res) => active && setInventory(res)).catch((e) => active && onToast?.(e.message, "error"));
    return () => { active = false; };
  }, [orgId, invQuery, riskFilter, refreshKey]);

  useEffect(() => {
    if (!checkKey) return;
    let active = true;
    setCheckResult(null);
    setSubLoading(true);
    setSelectedDonorOrg("");
    api
      .substitution(selectedReq.std_drug_id, orgId)
      .then((res) => {
        if (!active) return;
        setCheckResult({ key: checkKey, card: res });
      })
      .catch((e) => active && setCheckResult({ key: checkKey, error: e.message }))
      .finally(() => active && setSubLoading(false));
    return () => {
      active = false;
    };
  }, [checkKey, checkAttempt]);

  const syncFormFromReq = (r) => {
    selectedRef.current = r;
    setSelectedReq(r);
    setEditingResolved(false);
    setVerifyType(r.verify_type === "待核实" ? "临时断货" : r.verify_type);
    setStatusVal(r.status === "待核实" ? "处理中" : r.status);
    setResNote(r.resolution_note || "");
    setAltDrugId(r.alternative_drug_id || "");
  };

  // 修复手写备注吞掉调出医院的问题：同时保留跨院调剂流向与药师留言
  const handleApproveVerify = async () => {
    if (!subCard || !selectedReq || subLoading) return;
    setSaving(true);
    try {
      const donorObj = subCard?.same_drug_transfer_sources?.find((x) => x.std_org_id === selectedDonorOrg);
      const userText = resNote.trim();
      let finalNote = "";
      if (donorObj) {
        const prefix = `拟联系${donorObj.dept_name}调剂（尚未发起调拨申请）`;
        finalNote = userText
          ? userText.includes(donorObj.dept_name)
            ? userText
            : `【${prefix}】${userText}`
          : `药师复核确认「${verifyType}」，已核验说明书。${prefix}（${statusVal}）`;
      } else {
        finalNote = userText || `药师复核确认为「${verifyType}」，当前状态：${statusVal}`;
      }

      await api.updateShortage(selectedReq.id, orgId, {
        verify_type: verifyType,
        status: statusVal,
        resolution_note: finalNote,
        alternative_drug_id: altDrugId,
        pharmacist_reviewed: true,
      });

      const nowStr = new Date().toLocaleTimeString("zh-CN", { hour12: false });
      setApprovalStamps((prev) => ({
        ...prev,
        [selectedReq.id]: {
          action: `已人工批准（${statusVal}）`,
          timestamp: nowStr,
          note: finalNote,
        },
      }));
      setEditingResolved(false);
      onDataChanged?.();
      onToast?.(`缺药单 ${selectedReq.request_no} 已复核批准并同步至患者小程序。`, "success");
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setSaving(false);
    }
  };

  // 快捷发药办结：提供即时反馈与可撤销恢复能力
  const handleQuickResolve = async (item) => {
    const prevSnapshot = {
      verify_type: item.verify_type,
      status: item.status,
      resolution_note: item.resolution_note || "",
      alternative_drug_id: item.alternative_drug_id || "",
    };
    setBusyInboxId(item.id);
    try {
      const note = item.resolution_note || "药师确认到药并发药办结";
      await api.updateShortage(item.id, orgId, {
        verify_type: item.verify_type === "待核实" ? "临时断货" : item.verify_type,
        status: "已满足",
        resolution_note: note,
        alternative_drug_id: item.alternative_drug_id || "",
        pharmacist_reviewed: true,
      });
      onDataChanged?.();

      const notifKey = `undo-${item.id}-${Date.now()}`;
      notification.open({
        key: notifKey,
        message: `单据 ${item.request_no} 已标为已满足`,
        description: "患者小程序办理进度已同步更新。",
        duration: 5,
        placement: "bottomRight",
        btn: (
          <Button
            size="small"
            icon={<UndoOutlined />}
            onClick={async () => {
              notification.destroy(notifKey);
              await api.updateShortage(item.id, orgId, {
                ...prevSnapshot,
                pharmacist_reviewed: Boolean(item.pharmacist_reviewed),
              });
              onDataChanged?.();
              onToast?.(`已撤销单据 ${item.request_no} 的办结操作。`, "info");
            }}
          >
            撤销
          </Button>
        ),
      });
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setBusyInboxId(null);
    }
  };

  const approvalMeta = useMemo(() => {
    if (!selectedReq) return null;
    const target = subCard?.target_drug;
    const isColdChain = target?.storage_mode === "cold_chain";
    const hasDdi = (subCard?.target_ddi_rules?.length || 0) > 0;
    const donor = subCard?.same_drug_transfer_sources?.find((x) => x.std_org_id === selectedDonorOrg);
    const checks = [];

    if (isColdChain) {
      checks.push({
        label: `2–8℃ 冷链储运预警：${target.storage_note || "须全程冷链温控交接"}`,
        status: "warn",
      });
    } else if (target) {
      checks.push({
        label: `储运条件核对通过：${target.storage_note || "常温/阴凉保存"}`,
        status: "ok",
      });
    }

    if (donor) {
      for (const c of donor.monograph_checks || []) {
        checks.push({
          label: `${donor.dept_name}：${c}`,
          status: /冷链|临期|红线|禁止/.test(c) ? "warn" : "ok",
        });
      }
    } else if (subCard && !subCard.same_drug_transfer_sources?.length) {
      checks.push({
        label: "其他试点医院暂无高于预警线的同品规余量，建议走紧急采购或由医师评估同领域备选",
        status: "warn",
      });
    }

    if (hasDdi) {
      const topDdi = subCard.target_ddi_rules[0];
      checks.push({
        label: `相互作用提醒（${topDdi.risk_level}）：${topDdi.drug_a_common} + ${topDdi.drug_b_common}`,
        status: "warn",
      });
    }

    if (altDrugId) {
      checks.push({
        label: "已附同治疗领域备选参考，须由处方医师确认调整，系统不自动替换医嘱",
        status: "warn",
      });
    }

    const highRisk = isColdChain || hasDdi || Boolean(altDrugId);
    return {
      riskLevel: highRisk ? "high" : "medium",
      riskLabel: highRisk ? "高风险 · 双项复核" : "药师人工复核",
      checks,
      donor,
    };
  }, [selectedReq, subCard, selectedDonorOrg, altDrugId]);

  const openMonographRef = useRef(onOpenMonograph);
  openMonographRef.current = onOpenMonograph;

  // AntV Bar：医院库存预警横条图，仅筛选预计可撑 < 30 天的紧缺/预警品规，点击柱条打开 37 字段说明书
  const invChartConfig = useMemo(() => {
    const urgentRows = (inventory?.items || [])
      .filter((r) => r.estimated_cover_days < 30)
      .slice(0, 8);
    if (urgentRows.length === 0) return null;
    const labelMap = new Map();
    const data = urgentRows.map((r, idx) => {
      const rowKey = String(r.id ?? `${r.std_drug_id}-${idx}`);
      const shortName = r.common_name.length > 12 ? `${r.common_name.slice(0, 12)}…` : r.common_name;
      labelMap.set(rowKey, shortName);
      return {
        ...r,
        rowKey,
        shortName,
      };
    });
    return {
      data,
      xField: "rowKey",
      yField: "estimated_cover_days",
      height: 224,
      autoFit: true,
      paddingRight: 48,
      theme: isDark ? "classicDark" : "classic",
      legend: false,
      style: {
        maxWidth: 16,
        radiusTopLeft: 5,
        radiusTopRight: 5,
        cursor: "pointer",
        fill: (d) =>
          d.risk_level === "high"
            ? isDark
              ? "#EF4444"
              : "#DC2626"
            : d.risk_level === "medium"
            ? isDark
              ? "#F59E0B"
              : "#D97706"
            : isDark
            ? "#3B82F6"
            : "#1677FF",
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
        title: (d) => `${d.common_name}（${d.spec}）`,
        items: [
          (d) => ({
            name: "预计可撑",
            value: `${d.estimated_cover_days} 天`,
          }),
          (d) => ({
            name: "当前可用",
            value: `${d.inventory_num} ${d.pkg_unit}`,
          }),
          (d) => ({
            name: "14天预测",
            value: `${d.forecast_14d_qty} ${d.pkg_unit}`,
          }),
          (d) => ({
            name: "建议备药",
            value: d.recommended_restock_qty > 0 ? `+${d.recommended_restock_qty} ${d.pkg_unit}` : "暂无需补",
          }),
        ],
      },
      onReady: ({ chart }) => {
        chart.on("element:click", (ev) => {
          const drugId = ev?.data?.data?.std_drug_id;
          if (drugId) openMonographRef.current?.(drugId);
        });
      },
    };
  }, [inventory, isDark]);

  const currentOrg = orgs.find((o) => o.std_org_id === orgId);
  const kpi = overview?.shortage_kpi;
  const invSum = inventory?.summary;

  const navItems = [
    {
      key: "shortages",
      label: "缺药待办审批",
      icon: <UnorderedListOutlined />,
      badge: kpi?.open_requests ?? 0,
      urgent: (kpi?.open_requests ?? 0) > 0,
    },
    {
      key: "inventory",
      label: "库存与14天备药",
      icon: <DatabaseOutlined />,
      badge: invSum?.high_risk_count ?? 0,
      urgent: (invSum?.high_risk_count ?? 0) > 0,
    },
    {
      key: "catalog",
      label: "说明书资料库",
      icon: <ReadOutlined />,
    },
  ];

  const scopeGroups = useMemo(
    () => orgs.map((o) => ({ key: o.std_org_id, label: o.dept_name })),
    [orgs]
  );

  const chatScopeOptions = useMemo(
    () => orgs.map((o) => ({ value: o.std_org_id, label: o.dept_name, tag: o.hosp_level })),
    [orgs]
  );

  const inventoryColumns = [
    {
      title: "标准品规与分类",
      dataIndex: "common_name",
      key: "common_name",
      width: 260,
      render: (_, row) => (
        <div>
          <Space size={6} wrap>
            <Text strong>{row.common_name}</Text>
            {row.storage_mode === "cold_chain" && (
              <Tag color="error" style={{ marginInlineEnd: 0 }}>
                冷链
              </Tag>
            )}
          </Space>
          <div style={{ fontSize: 12, color: token.colorTextTertiary, marginTop: 2 }}>
            {row.pkg_spec} · {row.category_l1} · 修订 {row.amend_date}
          </div>
        </div>
      ),
    },
    {
      title: "可用库存",
      dataIndex: "inventory_num",
      key: "inventory_num",
      align: "right",
      width: 110,
      render: (_, row) => (
        <div className="tabular-nums">
          <Text strong={row.inventory_num === 0} type={row.inventory_num === 0 ? "danger" : undefined}>
            {row.inventory_num} {row.pkg_unit}
          </Text>
          {row.approved_in_transit_qty > 0 && (
            <div style={{ fontSize: 11, color: token.colorPrimary }}>在途 +{row.approved_in_transit_qty}</div>
          )}
        </div>
      ),
    },
    {
      title: "预计可撑",
      dataIndex: "estimated_cover_days",
      key: "estimated_cover_days",
      align: "right",
      width: 110,
      render: (_, row) => (
        <Tag
          color={row.risk_level === "high" ? "error" : undefined}
          variant="filled"
          className="tabular-nums"
          style={{ marginInlineEnd: 0 }}
        >
          {row.estimated_cover_days >= 999 ? "充裕" : `${row.estimated_cover_days} 天`}
        </Tag>
      ),
    },
    {
      title: "14天趋势",
      dataIndex: "trend_pct",
      key: "trend_pct",
      align: "right",
      width: 100,
      render: (val) => (
        <Text className="tabular-nums" type="secondary">
          {val > 0 ? `+${val}%` : `${val}%`}
        </Text>
      ),
    },
    {
      title: "14天预测",
      dataIndex: "forecast_14d_qty",
      key: "forecast_14d_qty",
      align: "right",
      width: 104,
      render: (v, row) => (
        <span className="tabular-nums">
          {v} {row.pkg_unit}
        </span>
      ),
    },
    {
      title: "建议备药量",
      dataIndex: "recommended_restock_qty",
      key: "recommended_restock_qty",
      align: "right",
      width: 120,
      render: (v, row) => (
        <Text className="tabular-nums" strong={v > 0} style={{ color: v > 0 ? token.colorText : token.colorTextTertiary }}>
          {v > 0 ? `+${v} ${row.pkg_unit}` : "暂无需补"}
        </Text>
      ),
    },
    {
      title: "效期 / 储运",
      key: "expire",
      width: 170,
      render: (_, row) => (
        <div>
          <Text type={row.near_expiry ? "warning" : undefined} style={{ fontSize: 12 }}>
            {row.expire_date}（剩 {row.expiry_days_left} 天）
          </Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{row.storage_label}</div>
        </div>
      ),
    },
    {
      title: "说明书",
      key: "action",
      align: "right",
      width: 108,
      render: (_, row) => (
        <Button type="link" size="small" icon={<FileTextOutlined />} onClick={() => onOpenMonograph(row.std_drug_id)}>
          37字段
        </Button>
      ),
    },
  ];

  const isChatView = activeNav === "chat";
  const isNewChatActive = isChatView && (!activeThread || activeThread.turns.length === 0);
  const showMonthFilter = activeNav === "shortages";

  const isSelectedResolved =
    selectedReq && (selectedReq.status === "已满足" || selectedReq.status === "未解决") && !editingResolved;

  return (
    <AdminLayout
      portal="hospital"
      actorLabel={`${currentOrg?.dept_name || "医院端"} · 药剂科`}
      orgs={orgs}
      activeScopeKey={orgId}
      navItems={navItems}
      activeNav={activeNav}
      onSelectNav={setActiveNav}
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
      pageTitle={
        isChatView
          ? activeThread?.title || "药事智能体"
          : `${currentOrg?.dept_name || "医院药师工作台"} · ${NAV_TITLES[activeNav] || ""}`
      }
      headerExtra={
        !isChatView && activeNav === "shortages" && kpi ? (
          <Space size={12} className="tabular-nums" style={{ fontSize: 12, color: token.colorTextSecondary }}>
            <span>本月登记 {kpi.registered} 笔</span>
            <span>已满足 {kpi.resolved} 笔</span>
            <span>满足率 {kpi.resolve_rate}%</span>
          </Space>
        ) : null
      }
    >
      {/* 视图 0：WorkBuddy 对话任务视图 */}
      {isChatView && (
        <AgentChatPane
          thread={activeThread}
          running={runningChat}
          skills={skills}
          scope={orgId}
          scopeOptions={chatScopeOptions}
          onChangeScope={onChangeHospital}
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

      {/* 视图 1：缺药待办与调剂审批（省去顶部无关大卡，重排右栏：先看药学核查与备选，再填单并完成首屏签批） */}
      {activeNav === "shortages" && (
        <Row gutter={[16, 16]}>
          <Col xs={24} xl={10}>
            <DecisionInbox
              items={shortages}
              selectedId={selectedReq?.id}
              busyId={busyInboxId}
              isDark={isDark}
              onSelect={syncFormFromReq}
              onQuickResolve={handleQuickResolve}
              onOpenMonograph={onOpenMonograph}
            />
          </Col>

          <Col xs={24} xl={14}>
            {selectedReq ? (
              isSelectedResolved ? (
                <Card
                  title={
                    <Flex align="center" justify="space-between" wrap="wrap" gap={8}>
                      <Space size={8} wrap>
                        <CheckCircleOutlined style={{ color: token.colorSuccess }} />
                        <span>已办结审计留痕 · {selectedReq.common_name}</span>
                        <Tag variant="filled">{selectedReq.pkg_spec}</Tag>
                      </Space>
                      <Space size={8}>
                        <Button
                          size="small"
                          icon={<FileTextOutlined />}
                          onClick={() => onOpenMonograph(selectedReq.std_drug_id)}
                        >
                          37字段说明书
                        </Button>
                        <Button size="small" icon={<EditOutlined />} onClick={() => setEditingResolved(true)}>
                          修改审批结论
                        </Button>
                      </Space>
                    </Flex>
                  }
                >
                  <Space orientation="vertical" size={10} style={{ width: "100%", fontSize: 13 }}>
                    <Flex wrap="wrap" gap="6px 20px" style={{ color: token.colorTextSecondary }}>
                      <span>单号：{selectedReq.request_no}</span>
                      <span>
                        患者：{selectedReq.patient_alias}（{selectedReq.age_group}）
                      </span>
                      <span>核实归因：{selectedReq.verify_type}</span>
                      <span>当前状态：{selectedReq.status}</span>
                    </Flex>
                    <div
                      style={{
                        padding: "10px 12px",
                        borderRadius: 8,
                        background: token.colorFillAlter,
                      }}
                    >
                      <Text strong style={{ display: "block", marginBottom: 4, fontSize: 12.5 }}>
                        药师复核与留痕说明
                      </Text>
                      <Text style={{ fontSize: 13 }}>{selectedReq.resolution_note || "已完成院内备药或调拨满足。"}</Text>
                    </div>
                  </Space>
                </Card>
              ) : (
                <Space orientation="vertical" size={12} style={{ width: "100%" }}>
                  {/* 卡片 A：单据抬头 + 临床备选参考（先核对货源与红线，再做审批决策） */}
                  <Card
                    size="small"
                    title={
                      <Flex align="center" justify="space-between" wrap="wrap" gap={8} style={{ paddingBlock: 4 }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 11.5, fontWeight: 400, color: token.colorTextTertiary }}>
                            核实单据 · {selectedReq.request_no} · 患者 {selectedReq.patient_alias}（{selectedReq.age_group}，需{" "}
                            {selectedReq.requested_qty}
                            {selectedReq.requested_unit}）
                          </div>
                          <Space size={6} wrap style={{ marginTop: 2 }}>
                            <span style={{ fontSize: 15, fontWeight: 600 }}>{selectedReq.common_name}</span>
                            <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
                              {selectedReq.pkg_spec}
                            </Tag>
                          </Space>
                        </div>
                        <Button
                          size="small"
                          icon={<FileTextOutlined />}
                          onClick={() => onOpenMonograph(selectedReq.std_drug_id)}
                        >
                          37字段说明书
                        </Button>
                      </Flex>
                    }
                  >
                    {subLoading ? (
                      <Flex align="center" gap={8} style={{ padding: "8px 0" }}>
                        <Spin size="small" />
                        <Text type="secondary" style={{ fontSize: 12.5 }}>
                          正在核对 37 字段说明书、相互作用与医共体库存...
                        </Text>
                      </Flex>
                    ) : !subCard ? (
                      <Alert type="warning" title={checkResult?.error || "当前单据的药学校验尚未完成"}
                        action={<Button size="small" onClick={() => setCheckAttempt((n) => n + 1)}>重新核查</Button>} />
                    ) : (
                      <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          同治疗领域临床备选参考（仅供医师与药师评估，不自动替代医嘱）：
                        </Text>

                        {subCard.backup_candidates.length === 0 ? (
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            当前目录暂无同组备选品规。
                          </Text>
                        ) : (
                          <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                            {subCard.backup_candidates.map((cand) => {
                              const picked = altDrugId === cand.std_drug_id;
                              return (
                                <div
                                  key={cand.std_drug_id}
                                  style={{
                                    padding: "8px 10px",
                                    borderRadius: 8,
                                    background: token.colorFillAlter,
                                    border: `1px solid ${picked ? token.colorPrimary : token.colorBorderSecondary}`,
                                  }}
                                >
                                  <Flex align="center" justify="space-between" wrap="wrap" gap={8}>
                                    <Space size={6} wrap>
                                      <Button
                                        type="link"
                                        size="small"
                                        style={{ paddingInline: 0, fontWeight: 600 }}
                                        onClick={() => onOpenMonograph(cand.std_drug_id)}
                                      >
                                        {cand.common_name}（{cand.spec}）
                                      </Button>
                                      <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
                                        {cand.relation}
                                      </Tag>
                                    </Space>

                                    <Space size={8} wrap>
                                      <span className="tabular-nums" style={{ fontSize: 12, color: token.colorTextSecondary }}>
                                        本院 {cand.in_hospital_stock}
                                        {cand.pkg_unit}
                                        {cand.alliance_backup_org
                                          ? ` · ${cand.alliance_backup_org} ${cand.alliance_backup_stock}${cand.pkg_unit}`
                                          : ""}
                                      </span>
                                      <Button
                                        size="small"
                                        type={picked ? "primary" : "default"}
                                        onClick={() => setAltDrugId(picked ? "" : cand.std_drug_id)}
                                      >
                                        {picked ? "已选备选参考" : "附入参考"}
                                      </Button>
                                    </Space>
                                  </Flex>

                                  {cand.cautions?.length > 0 && (
                                    <div style={{ marginTop: 6, fontSize: 12, color: token.colorError }}>
                                      {cand.cautions.map((w, i) => (
                                        <div key={i}>• {w}</div>
                                      ))}
                                    </div>
                                  )}

                                  {cand.ddi_alerts?.length > 0 && (
                                    <div style={{ marginTop: 4, fontSize: 12, color: token.colorWarning }}>
                                      • 相互作用提醒：{cand.ddi_alerts[0].drug_a_common} + {cand.ddi_alerts[0].drug_b_common}（
                                      {cand.ddi_alerts[0].risk_level}）— {cand.ddi_alerts[0].detail.slice(0, 58)}...
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </Space>
                        )}
                      </Space>
                    )}
                  </Card>

                  {/* 卡片 B：处置表单 + 人工审批确认合一紧凑工作区（保证首屏直接签批） */}
                  <Card size="small" title="处置归因与调剂方案">
                    <Form layout="vertical" size="middle">
                      <Row gutter={10}>
                        <Col xs={24} sm={8}>
                          <Form.Item label="核实归因" style={{ marginBottom: 10 }}>
                            <Select
                              value={verifyType}
                              onChange={setVerifyType}
                              options={[
                                { value: "临时断货", label: "临时断货（目录内）" },
                                { value: "院内未配备", label: "院内未配备" },
                                { value: "规格不符", label: "规格不符（有他规）" },
                                { value: "待核实", label: "待核实" },
                              ]}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} sm={8}>
                          <Form.Item label="处置状态" style={{ marginBottom: 10 }}>
                            <Select
                              value={statusVal}
                              onChange={setStatusVal}
                              options={[
                                { value: "待核实", label: "待核实" },
                                { value: "处理中", label: "处理中（调拨/补货）" },
                                { value: "已满足", label: "已满足（已领药）" },
                                { value: "未解决", label: "未解决" },
                              ]}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} sm={8}>
                          <Form.Item label="拟调出方（选填）" style={{ marginBottom: 10 }}>
                            <Select
                              allowClear
                              placeholder="本院自行处置"
                              disabled={!subCard?.same_drug_transfer_sources?.length}
                              value={selectedDonorOrg || undefined}
                              onChange={(v) => setSelectedDonorOrg(v || "")}
                              options={(subCard?.same_drug_transfer_sources || []).map((src) => ({
                                value: src.std_org_id,
                                label: `${src.dept_name}（余 ${src.available_surplus}）`,
                              }))}
                            />
                          </Form.Item>
                        </Col>
                      </Row>

                      <Form.Item label="给患者的反馈说明" style={{ marginBottom: 0 }}>
                        <Input
                          value={resNote}
                          onChange={(e) => setResNote(e.target.value)}
                          placeholder="选填，如：预计明日下午到药，到院后短信通知您领药..."
                        />
                      </Form.Item>
                    </Form>
                  </Card>

                  {approvalMeta && (
                    <ApprovalCard
                      key={`${checkKey}-${altDrugId}-${selectedDonorOrg}-${checkAttempt}`}
                      blocked={!subCard || subLoading}
                      blockedReason="请先完成当前单据的说明书与库存核查。"
                      title={`药师人工审批 · ${selectedReq.common_name}`}
                      riskLevel={approvalMeta.riskLevel}
                      riskLabel={approvalMeta.riskLabel}
                      summary={`归因为「${verifyType}」，状态变更为「${statusVal}」${
                        approvalMeta.donor ? `，记录拟调出方 ${approvalMeta.donor.dept_name}，尚未发起调拨申请` : ""
                      }。`}
                      checks={approvalMeta.checks}
                      approveText="批准执行并同步患者小程序"
                      rejectText="重置"
                      loading={saving}
                      resolvedStamp={approvalStamps[selectedReq.id] || null}
                      onApprove={handleApproveVerify}
                      onReject={() => syncFormFromReq(selectedReq)}
                      onReopen={() =>
                        setApprovalStamps((prev) => {
                          const copy = { ...prev };
                          delete copy[selectedReq.id];
                          return copy;
                        })
                      }
                    />
                  )}
                </Space>
              )
            ) : (
              <Card>
                <Empty description="请从左侧待办收件箱选择一条缺药登记" />
              </Card>
            )}
          </Col>
        </Row>
      )}

      {/* 视图 2：库存监测与 14 天智能备药 */}
      {activeNav === "inventory" && (
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          {invSum?.unconfirmed_count > 0 && (
            <Alert type="warning" showIcon title={`${invSum.unconfirmed_count} 个品规的批次或效期数据待核，已暂缓备药测算。`} />
          )}
          {invChartConfig && (
            <Card
              size="small"
              title="本院紧缺预警品规可撑天数（< 30 天，点击柱条打开 37 字段说明书）"
              extra={<Tag variant="filled">融合 14 天处方趋势与未满足缺药修正</Tag>}
            >
              <Bar key={`inv-${isDark ? "dark" : "light"}`} {...invChartConfig} />
            </Card>
          )}

          <Card
            title="本院全量品规库存与 14 天建议备药清单"
            extra={
              <Flex wrap="wrap" gap={10} align="center">
                <Input
                  allowClear
                  prefix={<SearchOutlined />}
                  placeholder="搜药名、规格、分类或批准文号"
                  value={invQuery}
                  onChange={(e) => setInvQuery(e.target.value)}
                  style={{ width: 240 }}
                />
                <Segmented
                  value={riskFilter}
                  onChange={(v) => setRiskFilter(String(v))}
                  options={[
                    { label: "全部", value: "" },
                    { label: "断货高危", value: "high" },
                    { label: "库存预警", value: "medium" },
                    { label: "临期(<90天)", value: "near_expiry" },
                  ]}
                />
              </Flex>
            }
            styles={{ body: { padding: 0 } }}
          >
            <Table
              rowKey="id"
              size="small"
              columns={inventoryColumns}
              dataSource={inventory?.items || []}
              pagination={{ pageSize: 10, showTotal: (t) => `共 ${t} 条品规` }}
              scroll={{ x: 960 }}
              expandable={{
                expandRowByClick: false,
                columnWidth: 92,
                expandIcon: ({ expanded, onExpand, record }) => (
                  <Tooltip title="展开确定性测算公式拆解">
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
                      <Text strong>透明预测与备药计算拆解（确定性计算）：</Text>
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
                      }}
                    >
                      {row.formula_breakdown.formula_text}
                    </div>
                    <Flex wrap="wrap" gap="6px 20px" style={{ marginTop: 8, fontSize: 12, color: token.colorTextSecondary }}>
                      <span>30天核定日均消耗：{row.formula_breakdown.base_daily_expend}/天</span>
                      <span>
                        近14天门急诊处方：{row.formula_breakdown.pres_recent_14d_qty}（前14天{" "}
                        {row.formula_breakdown.pres_prev_14d_qty}，趋势系数 ×{row.formula_breakdown.trend_multiplier}）
                      </span>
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
      )}

      {/* 视图 3：37 字段说明书资料库 */}
      {activeNav === "catalog" && <DrugCatalogPanel onOpenMonograph={onOpenMonograph} />}
    </AdminLayout>
  );
}
