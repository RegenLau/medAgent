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
  Image,
  Input,
  InputNumber,
  Modal,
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
  MedicineBoxOutlined,
  PlusOutlined,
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

const SURPLUS_STATE_META = {
  "0": { label: "待提交", color: "default" },
  "1": { label: "已提交", color: "processing" },
  "2": { label: "已上报", color: "warning" },
  "3": { label: "已撤单", color: "default" },
  "4": { label: "调拨中", color: "processing" },
  "5": { label: "已完成", color: "success" },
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
  const [shortageTab, setShortageTab] = useState("patient");
  const [overview, setOverview] = useState(null);
  const [shortages, setShortages] = useState([]);
  const [surplusList, setSurplusList] = useState([]);
  const [drugCatalog, setDrugCatalog] = useState([]);
  const [orgInventoryBase, setOrgInventoryBase] = useState([]);
  const [inventory, setInventory] = useState(null);

  const [surplusTypeFilter, setSurplusTypeFilter] = useState("all");
  const [surplusStateFilter, setSurplusStateFilter] = useState("all");
  const [surplusQuery, setSurplusQuery] = useState("");
  const [busySurplusId, setBusySurplusId] = useState(null);

  const [surplusModalOpen, setSurplusModalOpen] = useState(false);
  const [surplusSubmitting, setSurplusSubmitting] = useState(false);
  const [surplusForm, setSurplusForm] = useState({
    document_type: "2",
    std_drug_id: "",
    report_quantity: 20,
    batch_no: "",
    expire_date: "",
    contact_person: "",
    contact_phone: "",
    state: "2",
  });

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
    api
      .drugs()
      .then((res) => active && setDrugCatalog(res?.items || []))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.overview(orgId, month),
      api.shortages(orgId, month),
      api.surplus(orgId, month),
      api.inventory(orgId),
    ])
      .then(([ov, sh, sp, baseInv]) => {
        if (!active) return;
        setOverview(ov);
        setSurplusList(sp?.items || []);
        setOrgInventoryBase(baseInv?.items || []);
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
      title: "操作",
      key: "action",
      align: "right",
      width: 158,
      render: (_, row) => {
        const isShortageRisk = row.risk_level === "high" || row.risk_level === "medium";
        return (
          <Space size={4}>
            <Button
              size="small"
              type={isShortageRisk ? "primary" : "default"}
              ghost={isShortageRisk}
              onClick={() => openSurplusModalFromInventory(row)}
            >
              {isShortageRisk ? "报缺" : "报余"}
            </Button>
            <Button type="link" size="small" icon={<FileTextOutlined />} onClick={() => onOpenMonograph(row.std_drug_id)}>
              说明书
            </Button>
          </Space>
        );
      },
    },
  ];

  const orgInventoryByDrug = useMemo(() => {
    const map = new Map();
    for (const item of orgInventoryBase) {
      map.set(item.std_drug_id, item);
    }
    return map;
  }, [orgInventoryBase]);

  const drugById = useMemo(() => {
    const map = new Map();
    for (const d of drugCatalog) {
      map.set(d.std_drug_id, d);
    }
    return map;
  }, [drugCatalog]);

  const suggestQtyForDrug = (drugId, docType) => {
    const invRow = orgInventoryByDrug.get(drugId);
    if (!invRow) return 20;
    if (docType === "2") {
      return Math.max(1, invRow.recommended_restock_qty || invRow.forecast_14d_qty || 20);
    }
    const stock = Number(invRow.inventory_num || 0);
    if (stock <= 0) return 10;
    return Math.max(1, Math.min(stock, Math.ceil(stock * 0.5)));
  };

  const openSurplusModal = (preset = {}) => {
    const docType = preset.document_type || "2";
    const drugId = preset.std_drug_id || "";
    const invRow = drugId ? orgInventoryByDrug.get(drugId) : null;
    setSurplusForm({
      document_type: docType,
      std_drug_id: drugId,
      report_quantity: preset.report_quantity ?? (drugId ? suggestQtyForDrug(drugId, docType) : 20),
      batch_no: preset.batch_no ?? (invRow?.batch_no || ""),
      expire_date: preset.expire_date ?? (invRow?.expire_date || ""),
      contact_person: currentOrg?.leader || "",
      contact_phone: currentOrg?.phone || "",
      state: "2",
    });
    setSurplusModalOpen(true);
  };

  const openSurplusModalFromInventory = (row) => {
    const docType = row.risk_level === "high" || row.risk_level === "medium" ? "2" : "1";
    const qty =
      docType === "2"
        ? Math.max(1, row.recommended_restock_qty || row.forecast_14d_qty || 20)
        : Math.max(1, Math.min(Number(row.inventory_num || 20), Math.ceil(Number(row.inventory_num || 20) * 0.5)));
    openSurplusModal({
      document_type: docType,
      std_drug_id: row.std_drug_id,
      report_quantity: qty,
      batch_no: row.batch_no || "",
      expire_date: row.expire_date || "",
    });
  };

  const handleSurplusDrugChange = (drugId) => {
    const invRow = orgInventoryByDrug.get(drugId);
    setSurplusForm((prev) => ({
      ...prev,
      std_drug_id: drugId,
      report_quantity: suggestQtyForDrug(drugId, prev.document_type),
      batch_no: invRow?.batch_no || "",
      expire_date: invRow?.expire_date || "",
    }));
  };

  const handleSurplusDocTypeChange = (docType) => {
    setSurplusForm((prev) => ({
      ...prev,
      document_type: docType,
      report_quantity: prev.std_drug_id ? suggestQtyForDrug(prev.std_drug_id, docType) : prev.report_quantity,
    }));
  };

  const handleSubmitSurplus = async () => {
    if (!surplusForm.std_drug_id) {
      onToast?.("请先选择登记药品。", "warning");
      return;
    }
    const qty = Number(surplusForm.report_quantity || 0);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10000) {
      onToast?.("上报数量须为 1 至 10000 的整数。", "warning");
      return;
    }
    if (surplusForm.document_type === "1" && (!surplusForm.batch_no.trim() || !surplusForm.expire_date.trim())) {
      onToast?.("积压余量登记须填写药品批号和有效期至。", "warning");
      return;
    }
    setSurplusSubmitting(true);
    try {
      const res = await api.createSurplus({
        std_org_id: orgId,
        std_drug_id: surplusForm.std_drug_id,
        document_type: surplusForm.document_type,
        report_quantity: qty,
        batch_no: surplusForm.batch_no.trim(),
        expire_date: surplusForm.expire_date.trim(),
        contact_person: surplusForm.contact_person.trim(),
        contact_phone: surplusForm.contact_phone.trim(),
        state: surplusForm.state,
      });
      const created = res?.item;
      setSurplusModalOpen(false);
      onDataChanged?.();
      const typeLabel = surplusForm.document_type === "2" ? "短缺报缺" : "积压余量";
      if (activeNav === "inventory") {
        const key = `surplus-created-${Date.now()}`;
        notification.open({
          key,
          message: `已登记院内${typeLabel}（${created?.apply_no || ""}）`,
          description: `${created?.common_name || ""} ${qty}${created?.pkg_unit || ""} 已写入云药房 2.4 台账并同步省端。`,
          duration: 5,
          placement: "bottomRight",
          btn: (
            <Button
              size="small"
              type="primary"
              onClick={() => {
                notification.destroy(key);
                setActiveNav("shortages");
                setShortageTab("surplus");
              }}
            >
              查看台账
            </Button>
          ),
        });
      } else {
        onToast?.(`已登记院内${typeLabel}单 ${created?.apply_no || ""}，并同步省端台账。`, "success");
      }
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setSurplusSubmitting(false);
    }
  };

  const handleUpdateSurplusState = async (row, nextState) => {
    const prevState = row.state;
    setBusySurplusId(row.id);
    try {
      await api.updateSurplusState(row.id, orgId, nextState);
      onDataChanged?.();
      const nextLabel = SURPLUS_STATE_META[nextState]?.label || nextState;
      const notifKey = `undo-surplus-${row.id}-${Date.now()}`;
      notification.open({
        key: notifKey,
        message: `单据 ${row.apply_no} 已更新为「${nextLabel}」`,
        description: `${row.common_name}（${row.document_type_label} ${row.report_quantity}${row.pkg_unit}）状态已同步。`,
        duration: 5,
        placement: "bottomRight",
        btn: (
          <Button
            size="small"
            icon={<UndoOutlined />}
            onClick={async () => {
              notification.destroy(notifKey);
              try {
                await api.updateSurplusState(row.id, orgId, prevState);
                onDataChanged?.();
                onToast?.(`已撤销单据 ${row.apply_no} 的状态变更。`, "info");
              } catch (e) {
                onToast?.(e.message, "error");
              }
            }}
          >
            撤销
          </Button>
        ),
      });
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setBusySurplusId(null);
    }
  };

  const surplusSummary = useMemo(() => {
    let shortage = 0;
    let overstock = 0;
    for (const r of surplusList) {
      if (r.document_type === "2") shortage += 1;
      else if (r.document_type === "1") overstock += 1;
    }
    return { total: surplusList.length, shortage, overstock };
  }, [surplusList]);

  const surplusPillOptions = useMemo(
    () => [
      { value: "all", label: `全部 (${surplusSummary.total})` },
      { value: "2", label: `短缺报缺 (${surplusSummary.shortage})` },
      { value: "1", label: `积压余量 (${surplusSummary.overstock})` },
    ],
    [surplusSummary]
  );

  const filteredSurplus = useMemo(() => {
    const q = surplusQuery.trim().toLowerCase();
    return surplusList.filter((r) => {
      if (surplusTypeFilter !== "all" && r.document_type !== surplusTypeFilter) return false;
      if (surplusStateFilter !== "all" && r.state !== surplusStateFilter) return false;
      if (q) {
        const hay = `${r.apply_no || ""} ${r.common_name || ""} ${r.trade_name || ""} ${r.batch_no || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [surplusList, surplusTypeFilter, surplusStateFilter, surplusQuery]);

  const hasSurplusFilters =
    surplusTypeFilter !== "all" || surplusStateFilter !== "all" || Boolean(surplusQuery.trim());

  const surplusColumns = [
    {
      title: "单号 / 时间",
      key: "apply",
      width: 138,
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
      title: "类型",
      dataIndex: "document_type",
      key: "document_type",
      width: 84,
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
      title: "品规",
      key: "drug",
      width: 184,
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
      width: 108,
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
      width: 148,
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
      width: 112,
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
    {
      title: "操作",
      key: "op",
      align: "right",
      width: 104,
      render: (_, r) => {
        const busy = busySurplusId === r.id;
        return (
          <Space size={2}>
            {r.state === "0" && (
              <Button size="small" type="link" style={{ paddingInline: 4 }} loading={busy} onClick={() => handleUpdateSurplusState(r, "2")}>
                上报
              </Button>
            )}
            {(r.state === "1" || r.state === "2" || r.state === "4") && (
              <Button size="small" type="link" style={{ paddingInline: 4 }} loading={busy} onClick={() => handleUpdateSurplusState(r, "5")}>
                办结
              </Button>
            )}
            {(r.state === "0" || r.state === "1" || r.state === "2") && (
              <Button
                size="small"
                type="link"
                danger
                style={{ paddingInline: 4 }}
                loading={busy}
                onClick={() => handleUpdateSurplusState(r, "3")}
              >
                撤单
              </Button>
            )}
            {(r.state === "3" || r.state === "5") && (
              <Button size="small" type="link" style={{ paddingInline: 4 }} loading={busy} onClick={() => handleUpdateSurplusState(r, "2")}>
                重报
              </Button>
            )}
          </Space>
        );
      },
    },
  ];

  const selectedModalDrug = surplusForm.std_drug_id ? drugById.get(surplusForm.std_drug_id) : null;
  const selectedModalInv = surplusForm.std_drug_id ? orgInventoryByDrug.get(surplusForm.std_drug_id) : null;

  const isChatView = activeNav === "chat";
  const isNewChatActive = isChatView && (!activeThread || activeThread.turns.length === 0);
  const showMonthFilter = activeNav === "shortages";

  const isSelectedResolved =
    selectedReq && (selectedReq.status === "已满足" || selectedReq.status === "未解决") && !editingResolved;

  const shortageTopbarTitle = (
    <div className="wb-header-tabs" role="tablist" aria-label="缺药与余缺登记视图切换">
      <button
        type="button"
        role="tab"
        aria-selected={shortageTab === "patient"}
        className={`wb-header-tab ${shortageTab === "patient" ? "is-active" : ""}`}
        onClick={() => setShortageTab("patient")}
      >
        患者缺药待办
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={shortageTab === "surplus"}
        className={`wb-header-tab ${shortageTab === "surplus" ? "is-active" : ""}`}
        onClick={() => setShortageTab("surplus")}
      >
        院内余缺登记
      </button>
    </div>
  );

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
      scrollResetKey={shortageTab}
      pageTitle={
        isChatView
          ? activeThread?.title || "药事智能体"
          : activeNav === "shortages"
            ? shortageTopbarTitle
            : `${currentOrg?.dept_name || "医院药师工作台"} · ${NAV_TITLES[activeNav] || ""}`
      }
      headerExtra={
        <Space size={10} wrap>
          {boot?.actor?.is_simulated_account && (
            <Space size={6}>
              <Tag color="orange" style={{ margin: 0 }}>
                模拟账号 · {boot.actor.role_name}
              </Tag>
              <Button size="small" onClick={() => onSwitchOrganization?.("admin", "hubei")}>
                返回运营后台
              </Button>
            </Space>
          )}
          {!isChatView && activeNav === "shortages" && shortageTab === "patient" && kpi ? (
            <Space size={12} className="tabular-nums" style={{ fontSize: 12, color: token.colorTextSecondary }}>
              <span>本月登记 {kpi.registered} 笔</span>
              <span>已满足 {kpi.resolved} 笔</span>
              <span>满足率 {kpi.resolve_rate}%</span>
            </Space>
          ) : null}
          {!isChatView && activeNav === "shortages" && shortageTab === "surplus" ? (
            <Space size={12} className="tabular-nums" style={{ fontSize: 12, color: token.colorTextSecondary }}>
              <span>短缺报缺 {surplusSummary.shortage} 单</span>
              <span>积压余量 {surplusSummary.overstock} 单</span>
            </Space>
          ) : null}
        </Space>
      }
    >
      {/* 视图 0：WorkBuddy 对话任务视图 */}
      {isChatView && (
        <AgentChatPane
          thread={activeThread}
          running={runningChat}
          skills={skills}
          strictSkills={Boolean(boot?.enabled_skills)}
          actor={boot?.actor}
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
        <Flex vertical gap={12}>
          {boot?.actor && !(boot.actor.permissions || []).includes("approve_shortage") && (
            <Alert
              type="warning"
              showIcon
              title={`当前角色「${boot.actor.role_name}」仅具备查看权限，缺少缺药核查审批授权；点击批准或快捷处置将触发服务端权限拦截并写入审计留痕。`}
              action={
                <Button size="small" onClick={() => onSwitchOrganization?.("admin", "hubei")}>
                  去运营后台调整权限
                </Button>
              }
            />
          )}
          {shortageTab === "patient" && (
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

          {shortageTab === "surplus" && (
            <Space orientation="vertical" size={14} style={{ width: "100%" }}>
              <Flex align="center" justify="space-between" wrap="wrap" gap={10}>
                <div className="wb-filter-pills" role="tablist" aria-label="院内余缺类型筛选">
                  {surplusPillOptions.map((opt) => (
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
                  <Select
                    size="small"
                    style={{ width: 118 }}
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
                        setSurplusTypeFilter("all");
                        setSurplusStateFilter("all");
                        setSurplusQuery("");
                      }}
                    >
                      重置
                    </Button>
                  )}
                  <Button
                    type="primary"
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() => openSurplusModal({ document_type: surplusTypeFilter === "1" ? "1" : "2" })}
                  >
                    新增余缺登记
                  </Button>
                </Space>
              </Flex>

              <Card styles={{ body: { padding: 0 } }}>
                {filteredSurplus.length === 0 ? (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="本期暂无院内余缺登记记录"
                    style={{ padding: "36px 0" }}
                  >
                    <Button type="primary" icon={<PlusOutlined />} onClick={() => openSurplusModal()}>
                      新增院内余缺登记
                    </Button>
                  </Empty>
                ) : (
                  <Table
                    rowKey="id"
                    size="small"
                    columns={surplusColumns}
                    dataSource={filteredSurplus}
                    pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
                    scroll={{ x: 1020 }}
                  />
                )}
              </Card>
            </Space>
          )}
        </Flex>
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
                <Button type="primary" icon={<PlusOutlined />} onClick={() => openSurplusModal()}>
                  新增余缺登记
                </Button>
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

      <Modal
        open={surplusModalOpen}
        title="院内余缺药品登记（云药房 2.4）"
        width={560}
        onCancel={() => setSurplusModalOpen(false)}
        onOk={handleSubmitSurplus}
        okText={surplusForm.state === "0" ? "保存待提交草稿" : "提交并上报省平台"}
        cancelText="取消"
        confirmLoading={surplusSubmitting}
      >
        <Form layout="vertical" style={{ marginTop: 12 }}>
          <Form.Item label="单据类型" required style={{ marginBottom: 14 }}>
            <Segmented
              block
              value={surplusForm.document_type}
              onChange={(v) => handleSurplusDocTypeChange(String(v))}
              options={[
                { label: "短缺报缺（申请外部调剂/补货）", value: "2" },
                { label: "积压余量（提供院内可调余量）", value: "1" },
              ]}
            />
          </Form.Item>

          <Form.Item label="登记品规" required style={{ marginBottom: 10 }}>
            <Select
              showSearch
              optionFilterProp="searchText"
              placeholder="输入通用名、商品名、规格或批准文号搜索"
              value={surplusForm.std_drug_id || undefined}
              onChange={handleSurplusDrugChange}
              options={drugCatalog.map((d) => {
                const invRow = orgInventoryByDrug.get(d.std_drug_id);
                const stockTxt = invRow ? `现存 ${invRow.inventory_num}${d.pkg_unit}` : "未建账";
                return {
                  value: d.std_drug_id,
                  label: `${d.common_name}（${d.spec}）· ${stockTxt}`,
                  searchText: `${d.common_name} ${d.trade_name} ${d.spec} ${d.license_info} ${d.std_drug_id}`,
                };
              })}
            />
          </Form.Item>

          {selectedModalDrug && (
            <Flex
              align="center"
              justify="space-between"
              wrap="wrap"
              gap={8}
              style={{
                marginBottom: 14,
                padding: "8px 12px",
                borderRadius: 8,
                background: token.colorFillAlter,
                fontSize: 12,
              }}
            >
              <Space size={8} wrap className="tabular-nums">
                <span>
                  本院库存：
                  <Text strong type={selectedModalInv?.inventory_num === 0 ? "danger" : undefined}>
                    {selectedModalInv ? `${selectedModalInv.inventory_num} ${selectedModalDrug.pkg_unit}` : "暂无快照"}
                  </Text>
                </span>
                {selectedModalInv && (
                  <span>
                    可撑：
                    <Text strong>
                      {selectedModalInv.estimated_cover_days >= 999 ? "充裕" : `${selectedModalInv.estimated_cover_days} 天`}
                    </Text>
                  </span>
                )}
                {selectedModalDrug.storage_mode === "cold_chain" && (
                  <Tag color="error" style={{ marginInlineEnd: 0 }}>
                    2-8℃冷链
                  </Tag>
                )}
              </Space>
              <Button
                type="link"
                size="small"
                style={{ padding: 0, height: "auto" }}
                onClick={() => onOpenMonograph(selectedModalDrug.std_drug_id)}
              >
                查说明书
              </Button>
            </Flex>
          )}

          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item
                label={surplusForm.document_type === "2" ? "短缺上报数量" : "可调积压数量"}
                required
                style={{ marginBottom: 14 }}
              >
                <Space.Compact style={{ width: "100%" }}>
                  <InputNumber
                    min={1}
                    max={10000}
                    precision={0}
                    style={{ width: "100%" }}
                    value={surplusForm.report_quantity}
                    onChange={(v) => setSurplusForm((prev) => ({ ...prev, report_quantity: v ?? 1 }))}
                  />
                  <Button disabled style={{ color: token.colorTextSecondary }}>
                    {selectedModalDrug?.pkg_unit || "盒"}
                  </Button>
                </Space.Compact>
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item label="上报状态" style={{ marginBottom: 14 }}>
                <Select
                  value={surplusForm.state}
                  onChange={(v) => setSurplusForm((prev) => ({ ...prev, state: v }))}
                  options={[
                    { value: "2", label: "已上报（立即进入省平台台账）" },
                    { value: "1", label: "已提交（待院内审核）" },
                    { value: "0", label: "待提交（存为草稿）" },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item
                label="药品批号"
                required={surplusForm.document_type === "1"}
                style={{ marginBottom: 14 }}
              >
                <Input
                  placeholder={surplusForm.document_type === "1" ? "必填，如 B20260301" : "选填，默认带出 HIS 最近批号"}
                  value={surplusForm.batch_no}
                  onChange={(e) => setSurplusForm((prev) => ({ ...prev, batch_no: e.target.value }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item
                label="有效期至"
                required={surplusForm.document_type === "1"}
                style={{ marginBottom: 14 }}
              >
                <Input
                  type="date"
                  value={surplusForm.expire_date}
                  onChange={(e) => setSurplusForm((prev) => ({ ...prev, expire_date: e.target.value }))}
                />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item label="机构联系人" style={{ marginBottom: 0 }}>
                <Input
                  placeholder="默认取本院药剂科负责人"
                  value={surplusForm.contact_person}
                  onChange={(e) => setSurplusForm((prev) => ({ ...prev, contact_person: e.target.value }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item label="联系电话" style={{ marginBottom: 0 }}>
                <Input
                  placeholder="默认取本院联系电话"
                  value={surplusForm.contact_phone}
                  onChange={(e) => setSurplusForm((prev) => ({ ...prev, contact_phone: e.target.value }))}
                />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>
    </AdminLayout>
  );
}
