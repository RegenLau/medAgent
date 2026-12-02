import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  App as AntdApp,
  Button,
  Col,
  Dropdown,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popover,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  theme,
} from "antd";
import {
  BarChartOutlined,
  CheckOutlined,
  DownOutlined,
  EditOutlined,
  FileTextOutlined,
  FilterOutlined,
  LeftOutlined,
  PlusOutlined,
  RightOutlined,
  SearchOutlined,
  UndoOutlined,
  UnorderedListOutlined,
} from "@ant-design/icons";
import { api } from "../api";
import HospitalHomeView from "./hospital/HospitalHomeView";
import HospitalSidebar from "./hospital/HospitalSidebar";
import InventoryAnalyticsBoard from "./hospital/InventoryAnalyticsBoard";
import ProjectionSparkChart from "./hospital/ProjectionSparkChart";
import "./hospital-apple.css";

const { Text } = Typography;

const SCENARIO_PRESETS = [
  { label: "常规基线", value: "baseline", defaultPct: 0 },
  { label: "秋冬高峰", value: "winter_respiratory", defaultPct: 35 },
  { label: "寒潮慢病", value: "chronic_holiday", defaultPct: 25 },
  { label: "应急压测", value: "all_surge", defaultPct: 20 },
];

const SURGE_STEP_OPTIONS = [15, 25, 35, 50];

const SURPLUS_STATE_META = {
  "0": { label: "待提交", tone: "muted" },
  "1": { label: "已提交", tone: "blue" },
  "2": { label: "已上报", tone: "amber" },
  "3": { label: "已撤单", tone: "muted" },
  "4": { label: "调拨中", tone: "blue" },
  "5": { label: "已完成", tone: "green" },
};

const SHORTAGE_STATUS_ORDER = ["待核实", "处理中", "已满足", "未解决"];

function shortOrgLabel(deptName = "") {
  if (!deptName) return "";
  return deptName
    .replace(/^(通城县|鹤峰县)/, "")
    .replace(/社区卫生服务中心$/, "")
    .replace(/中心卫生院$/, "")
    .replace(/卫生院$/, "") || deptName;
}

function formatExpiryShort(row) {
  const days = Number(row.expiry_days_left);
  if (Number.isNaN(days)) return row.expire_date || "—";
  if (days <= 0) return "已过期";
  if (days <= 90 || row.near_expiry) return `剩 ${days} 天`;
  const months = Math.max(1, Math.round(days / 30));
  return months >= 12 ? `约 ${(months / 12).toFixed(1).replace(/\.0$/, "")} 年` : `约 ${months} 个月`;
}

function PatientCallback({ requestId, onToast }) {
  const [phone, setPhone] = useState(undefined);
  const [loading, setLoading] = useState(false);

  if (phone === null) {
    return <span className="ha-text-muted" style={{ fontSize: 12 }}>未留手机号</span>;
  }
  if (phone) {
    return (
      <a href={`tel:${phone}`} className="ha-text-blue" style={{ fontSize: 12.5, textDecoration: "none" }}>
        回电 {phone}
      </a>
    );
  }
  const readContact = async () => {
    setLoading(true);
    try {
      const result = await api.patientContact(requestId);
      setPhone(result.phone);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setLoading(false);
    }
  };
  return (
    <button type="button" className="ha-pill-btn ha-pill-btn--sm" disabled={loading} onClick={readContact}>
      {loading ? "查询中…" : "查看回电号码"}
    </button>
  );
}

function TablePagination({ total, unitLabel = "条", page, pageSize, onPageChange, onPageSizeChange }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const pages = useMemo(() => {
    if (totalPages <= 5) return Array.from({ length: totalPages }, (_, i) => i + 1);
    const set = new Set([1, totalPages, page, Math.max(1, page - 1), Math.min(totalPages, page + 1)]);
    const sorted = Array.from(set).sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < sorted.length; i += 1) {
      if (i > 0 && sorted[i] - sorted[i - 1] > 1) out.push(`dots-${i}`);
      out.push(sorted[i]);
    }
    return out;
  }, [totalPages, page]);

  const pageSizeItems = [10, 20, 50].map((n) => ({ key: String(n), label: `每页 ${n} 行` }));

  return (
    <div className="ha-table-footer">
      <div className="ha-footer-left">
        <span className="tabular-nums">共 {total} {unitLabel}</span>
        <Dropdown
          menu={{ items: pageSizeItems, onClick: ({ key }) => onPageSizeChange(Number(key)) }}
          trigger={["click"]}
          placement="topLeft"
        >
          <button type="button" className="ha-pagesize-btn" aria-label="每页显示行数">
            <span>每页 {pageSize} 行</span>
            <DownOutlined style={{ fontSize: 9, opacity: 0.65 }} />
          </button>
        </Dropdown>
      </div>
      <div className="ha-pagination">
        <button
          type="button"
          className="ha-page-btn"
          aria-label="上一页"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <LeftOutlined style={{ fontSize: 10 }} />
        </button>
        {pages.map((p) =>
          typeof p === "string" ? (
            <span key={p} style={{ padding: "0 4px", color: "var(--ha-text-3)" }}>
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              className={`ha-page-btn ${p === page ? "is-active" : ""}`}
              onClick={() => onPageChange(p)}
            >
              {p}
            </button>
          )
        )}
        <button
          type="button"
          className="ha-page-btn"
          aria-label="下一页"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          <RightOutlined style={{ fontSize: 10 }} />
        </button>
      </div>
    </div>
  );
}

export default function HospitalView({
  orgs = [],
  orgId,
  month,
  months = [],
  onChangeMonth,
  onSwitchPortal,
  onSwitchOrganization,
  onResetDemo,
  resetting,
  boot,
  refreshKey,
  isDark,
  onToggleTheme,
  onOpenMonograph,
  onDataChanged,
  onToast,
  serviceMode = "all",
  peerUrls = null,
}) {
  const { notification } = AntdApp.useApp();
  const { token } = theme.useToken();
  const canView = Boolean(boot?.actor?.permissions?.includes("view_overview"));
  const canApprove = Boolean(boot?.actor?.permissions?.includes("approve_shortage"));

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeNav, setActiveNav] = useState("home");
  const [shortageTab, setShortageTab] = useState("patient");
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [quickSearchQuery, setQuickSearchQuery] = useState("");

  // 核心业务数据
  const [overview, setOverview] = useState(null);
  const [shortages, setShortages] = useState([]);
  const [shortageMeta, setShortageMeta] = useState({
    reviewMode: "alliance_lead",
    leadOrgId: "",
    leadOrgName: "",
    allianceOrgs: [],
  });
  const [surplusList, setSurplusList] = useState([]);
  const [drugCatalog, setDrugCatalog] = useState([]);
  const [orgInventoryBase, setOrgInventoryBase] = useState([]);

  // 智能库管情景数据与视图模式（默认展示分析看板，支持切换明细列表）
  const [invViewMode, setInvViewMode] = useState("analytics");
  const [scenario, setScenario] = useState("baseline");
  const [surgePct, setSurgePct] = useState(0);
  const [invData, setInvData] = useState(null);
  const [invLoading, setInvLoading] = useState(false);

  // 列表筛选与分页状态
  const [patientOrgFilter, setPatientOrgFilter] = useState("all");
  const [patientStatusFilter, setPatientStatusFilter] = useState("all");
  const [patientVerifyFilter, setPatientVerifyFilter] = useState("all");
  const [patientQuery, setPatientQuery] = useState("");
  const [patientPage, setPatientPage] = useState(1);

  const [surplusTypeFilter, setSurplusTypeFilter] = useState("all");
  const [surplusStateFilter, setSurplusStateFilter] = useState("all");
  const [surplusQuery, setSurplusQuery] = useState("");
  const [surplusPage, setSurplusPage] = useState(1);

  const [invCategoryFilter, setInvCategoryFilter] = useState("all");
  const [invRiskFilter, setInvRiskFilter] = useState("all");
  const [invQuery, setInvQuery] = useState("");
  const [invPage, setInvPage] = useState(1);
  const [invFilterPlacement, setInvFilterPlacement] = useState("bottom");
  const [pageSize, setPageSize] = useState(10);

  // 右侧详情选中态（默认 null -> 展示右侧概览大数字卡，点击任意行切换为详情检查器）
  const [selectedReqId, setSelectedReqId] = useState(null);
  const [selectedSurplusId, setSelectedSurplusId] = useState(null);
  const [selectedInvId, setSelectedInvId] = useState(null);

  // 缺药审批表单与临床校验状态
  const [editingResolved, setEditingResolved] = useState(false);
  const [checkResult, setCheckResult] = useState(null);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [subLoading, setSubLoading] = useState(false);
  const [verifyType, setVerifyType] = useState("临时断货");
  const [statusVal, setStatusVal] = useState("处理中");
  const [resNote, setResNote] = useState("");
  const [altDrugId, setAltDrugId] = useState("");
  const [selectedDonorOrg, setSelectedDonorOrg] = useState("");
  const [approveChecked, setApproveChecked] = useState(false);
  const [dispenseNote, setDispenseNote] = useState("");
  const [dispenseChecked, setDispenseChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyInboxId, setBusyInboxId] = useState(null);
  const [busySurplusId, setBusySurplusId] = useState(null);
  const [approvalStamps, setApprovalStamps] = useState({});

  // 新增余缺登记弹窗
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

  const quickInputRef = useRef(null);
  const invFilterBtnRef = useRef(null);
  const syncInvFilterPlacement = () => {
    const btn = invFilterBtnRef.current;
    const card = btn?.closest(".ha-card");
    if (!btn || !card) return;
    const leftSpace = btn.getBoundingClientRect().left - card.getBoundingClientRect().left;
    setInvFilterPlacement(leftSpace < 190 ? "bottomLeft" : "bottom");
  };
  const currentOrg = orgs.find((o) => o.std_org_id === orgId);
  const isMemberDispenseOnly =
    shortageMeta.reviewMode === "member_dispense_only" ||
    (shortageMeta.reviewMode !== "alliance_lead" && currentOrg?.is_ld_org === "0");
  const isLeadReview = !isMemberDispenseOnly && (shortageMeta.reviewMode === "alliance_lead" || currentOrg?.is_ld_org === "1");
  const leadOrgName = shortageMeta.leadOrgName || currentOrg?.dept_name || "牵头医院";
  const leadOrgId = shortageMeta.leadOrgId || orgId;

  // 切换机构时重置选中与筛选，保持开屏回到概览态
  useEffect(() => {
    setSelectedReqId(null);
    setSelectedSurplusId(null);
    setSelectedInvId(null);
    setPatientOrgFilter("all");
    setPatientStatusFilter("all");
    setPatientVerifyFilter("all");
    setPatientPage(1);
    setSurplusPage(1);
    setInvPage(1);
    setInvCategoryFilter("all");
    setInvRiskFilter("all");
  }, [orgId]);

  // 全局快捷键：⌘K / Ctrl+K 打开快速搜索；Esc 返回右侧概览态
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setQuickSearchOpen((open) => !open);
        return;
      }
      if (e.key === "Escape") {
        if (surplusModalOpen || quickSearchOpen) return;
        const hasOpenOverlay = document.querySelector(".ant-drawer-open, .ant-modal-wrap");
        if (hasOpenOverlay) return;
        if (activeNav === "shortages" && shortageTab === "patient" && selectedReqId) {
          setSelectedReqId(null);
        } else if (activeNav === "shortages" && shortageTab === "surplus" && selectedSurplusId) {
          setSelectedSurplusId(null);
        } else if (activeNav === "inventory" && selectedInvId) {
          setSelectedInvId(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeNav, shortageTab, selectedReqId, selectedSurplusId, selectedInvId, surplusModalOpen, quickSearchOpen]);

  useEffect(() => {
    if (quickSearchOpen) {
      setTimeout(() => quickInputRef.current?.focus(), 60);
    } else {
      setQuickSearchQuery("");
    }
  }, [quickSearchOpen]);

  // 拉取药品目录（供余缺登记表单使用）
  useEffect(() => {
    let active = true;
    if (!canView) return;
    api
      .drugs("", "", orgId)
      .then((res) => active && setDrugCatalog(res?.items || []))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [orgId, refreshKey, canView]);

  // 拉取缺药概览、患者缺药、院内余缺及基线库存
  useEffect(() => {
    let active = true;
    if (!canView) return;
    Promise.all([
      api.overview(orgId, month),
      api.shortages(orgId, month),
      api.surplus(orgId, month),
      api.inventory(orgId),
    ])
      .then(([ov, sh, sp, baseInv]) => {
        if (!active) return;
        setOverview(ov);
        setShortages(sh?.items || []);
        setShortageMeta({
          reviewMode: sh?.review_mode || (currentOrg?.is_ld_org === "0" ? "member_dispense_only" : "alliance_lead"),
          leadOrgId: sh?.lead_org_id || "",
          leadOrgName: sh?.lead_org_name || "",
          allianceOrgs: sh?.alliance_orgs || [],
        });
        setSurplusList(sp?.items || []);
        setOrgInventoryBase(baseInv?.items || []);
        if (scenario === "baseline") {
          setInvData(baseInv);
        }
      })
      .catch((e) => active && onToast?.(e.message, "error"));
    return () => {
      active = false;
    };
  }, [orgId, month, refreshKey, canView]);

  // 智能库管多情景预测拉取
  useEffect(() => {
    let active = true;
    if (!canView) return;
    setInvLoading(true);
    api
      .inventory(orgId, {
        month: "",
        scenario,
        surgePct: scenario === "baseline" ? 0 : surgePct,
      })
      .then((res) => active && setInvData(res))
      .catch((e) => active && onToast?.(e.message, "error"))
      .finally(() => active && setInvLoading(false));
    return () => {
      active = false;
    };
  }, [orgId, scenario, surgePct, refreshKey, canView]);

  const selectedReq = useMemo(
    () => (selectedReqId ? shortages.find((x) => x.id === selectedReqId) || null : null),
    [shortages, selectedReqId]
  );

  const selectedSurplus = useMemo(
    () => (selectedSurplusId ? surplusList.find((x) => x.id === selectedSurplusId) || null : null),
    [surplusList, selectedSurplusId]
  );

  const invItems = invData?.items || orgInventoryBase || [];
  const invSummary = invData?.summary || null;

  const selectedInv = useMemo(
    () => (selectedInvId ? invItems.find((x) => x.id === selectedInvId) || null : null),
    [invItems, selectedInvId]
  );

  const syncFormFromReq = (r) => {
    setSelectedReqId(r.id);
    setEditingResolved(false);
    setVerifyType(r.verify_type === "待核实" ? "临时断货" : r.verify_type);
    setStatusVal(r.status === "待核实" ? "处理中" : r.status);
    setResNote(r.resolution_note || "");
    setAltDrugId(r.alternative_drug_id || "");
    setSelectedDonorOrg("");
    setApproveChecked(false);
    setDispenseNote("");
    setDispenseChecked(false);
  };

  // 选中患者缺药单时（仅牵头院审核态），按登记医院拉取临床校验与医共体调出源
  const checkKey = selectedReq && !isMemberDispenseOnly ? `${selectedReq.id}:${selectedReq.std_org_id}` : null;
  const subCard = checkKey && checkResult?.key === checkKey ? checkResult.card : null;

  useEffect(() => {
    if (!canView || !checkKey || !selectedReq) return;
    let active = true;
    setCheckResult(null);
    setSubLoading(true);
    setSelectedDonorOrg("");
    api
      .substitution(selectedReq.std_drug_id, selectedReq.std_org_id)
      .then((res) => active && setCheckResult({ key: checkKey, card: res }))
      .catch((e) => active && setCheckResult({ key: checkKey, error: e.message }))
      .finally(() => active && setSubLoading(false));
    return () => {
      active = false;
    };
  }, [canView, checkKey, checkAttempt]);

  // 当审批关键参数变更时重置复核勾选，确保人工明确确认
  useEffect(() => {
    setApproveChecked(false);
  }, [selectedReqId, verifyType, statusVal, altDrugId, selectedDonorOrg]);

  const approvalChecks = useMemo(() => {
    if (!selectedReq || !subCard) return [];
    const target = subCard.target_drug;
    const isColdChain = target?.storage_mode === "cold_chain";
    const hasDdi = (subCard.target_ddi_rules?.length || 0) > 0;
    const donor = subCard.same_drug_transfer_sources?.find((x) => x.std_org_id === selectedDonorOrg);
    const list = [];

    if (isColdChain) {
      list.push({ status: "warn", label: `2–8℃ 冷链储运：${target.storage_note || "须全程冷链交接"}` });
    } else if (target) {
      list.push({ status: "ok", label: `储运核对通过：${target.storage_note || "常温/阴凉保存"}` });
    }
    if (donor) {
      for (const c of donor.monograph_checks || []) {
        list.push({ status: /冷链|临期|红线|禁止/.test(c) ? "warn" : "ok", label: `${donor.dept_name}：${c}` });
      }
    } else if (!subCard.same_drug_transfer_sources?.length) {
      list.push({ status: "warn", label: "医共体暂无高于预警线的同品规余量，建议紧急采购或评估临床备选" });
    }
    if (hasDdi) {
      const topDdi = subCard.target_ddi_rules[0];
      list.push({
        status: "warn",
        label: `相互作用（${topDdi.risk_level}）：${topDdi.drug_a_common} + ${topDdi.drug_b_common}`,
      });
    }
    if (altDrugId) {
      list.push({ status: "warn", label: "已附同领域备选参考，须由处方医师确认调整" });
    }
    return list;
  }, [selectedReq, subCard, selectedDonorOrg, altDrugId]);

  const handleApproveVerify = async () => {
    if (!subCard || !selectedReq || subLoading || !approveChecked || isMemberDispenseOnly) return;
    setSaving(true);
    try {
      const donorObj = subCard?.same_drug_transfer_sources?.find((x) => x.std_org_id === selectedDonorOrg);
      const userText = resNote.trim();
      const isMemberReq = selectedReq.std_org_id !== orgId;
      const reviewPrefix = isMemberReq ? `${currentOrg?.dept_name || "牵头院"}中心药房复核` : "药师复核";
      let finalNote = "";
      if (donorObj) {
        const prefix = `拟联系${donorObj.dept_name}调剂（尚未发起调拨申请）`;
        finalNote = userText
          ? userText.includes(donorObj.dept_name)
            ? userText
            : `【${prefix}】${userText}`
          : `${reviewPrefix}确认「${verifyType}」，已核验说明书。${prefix}（${statusVal}）`;
      } else {
        finalNote =
          userText ||
          (isMemberReq
            ? `${reviewPrefix}确认「${verifyType}」，统筹保障${selectedReq.dept_name}用药（${statusVal}）`
            : `${reviewPrefix}确认为「${verifyType}」，当前状态：${statusVal}`);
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
        [selectedReq.id]: { action: `已批准（${statusVal}）`, timestamp: nowStr, note: finalNote },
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

  const handleConfirmMemberDispense = async () => {
    if (!selectedReq || !dispenseChecked) return;
    setSaving(true);
    try {
      const extra = dispenseNote.trim() || `${currentOrg?.dept_name || "本院"}已到药并完成发药办结`;
      const baseNote = (selectedReq.resolution_note || "").trim();
      const mergedNote = baseNote ? `${baseNote}；${extra}` : extra;
      await api.updateShortage(selectedReq.id, orgId, {
        verify_type: selectedReq.verify_type,
        status: "已满足",
        resolution_note: mergedNote.slice(0, 300),
        alternative_drug_id: selectedReq.alternative_drug_id || "",
        pharmacist_reviewed: true,
      });
      setDispenseNote("");
      setDispenseChecked(false);
      onDataChanged?.();
      onToast?.(`单据 ${selectedReq.request_no} 已由本院确认发药办结并同步至患者小程序。`, "success");
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setSaving(false);
    }
  };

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

  // 余缺登记表单辅助逻辑（保留完整业务校验与自动带出）
  const orgInventoryByDrug = useMemo(() => {
    const map = new Map();
    for (const item of orgInventoryBase) map.set(item.std_drug_id, item);
    return map;
  }, [orgInventoryBase]);

  const drugById = useMemo(() => {
    const map = new Map();
    for (const d of drugCatalog) map.set(d.std_drug_id, d);
    return map;
  }, [drugCatalog]);

  const suggestQtyForDrug = (drugId, docType) => {
    if (docType === "1") {
      const limit = drugById.get(drugId)?.reportable_surplus_qty || 0;
      return limit > 0 ? Math.min(10000, Math.ceil(limit / 2)) : null;
    }
    const invRow = orgInventoryByDrug.get(drugId);
    return Math.max(1, invRow?.recommended_restock_qty || invRow?.forecast_14d_qty || 20);
  };

  const openSurplusModal = (preset = {}) => {
    const docType = preset.document_type || "2";
    const drugId = preset.std_drug_id || "";
    const invRow = drugById.get(drugId);
    setSurplusForm({
      document_type: docType,
      std_drug_id: drugId,
      report_quantity: preset.report_quantity ?? suggestQtyForDrug(drugId, docType),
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
    openSurplusModal({
      document_type: docType,
      std_drug_id: row.std_drug_id,
      report_quantity: docType === "2" ? row.recommended_restock_qty || row.forecast_14d_qty || 20 : null,
      batch_no: row.batch_no || "",
      expire_date: row.expire_date || "",
    });
  };

  const handleSurplusDrugChange = (drugId) => {
    const invRow = drugById.get(drugId);
    setSurplusForm((prev) => ({
      ...prev,
      std_drug_id: drugId,
      report_quantity: suggestQtyForDrug(drugId, prev.document_type),
      batch_no: invRow?.batch_no || "",
      expire_date: invRow?.expire_date || "",
    }));
  };

  const handleSurplusDocTypeChange = (docType) => {
    setSurplusForm((prev) => {
      const stock = drugById.get(prev.std_drug_id);
      return {
        ...prev,
        document_type: docType,
        report_quantity: suggestQtyForDrug(prev.std_drug_id, docType),
        batch_no: docType === "1" ? stock?.batch_no || "" : prev.batch_no,
        expire_date: docType === "1" ? stock?.expire_date || "" : prev.expire_date,
      };
    });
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
      onToast?.(`已登记院内${typeLabel}单 ${created?.apply_no || ""}，并同步省端台账。`, "success");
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

  // =========================================================================
  // 统计汇总与筛选结果（用于右侧概览大数字卡 & 左侧主表）
  // =========================================================================
  const patientStats = useMemo(() => {
    const byStatus = { 待核实: 0, 处理中: 0, 已满足: 0, 未解决: 0 };
    const zeroByStatus = { 待核实: 0, 处理中: 0, 已满足: 0, 未解决: 0 };
    const byVerify = new Map();
    const byOrgMap = new Map();
    for (const o of shortageMeta.allianceOrgs || []) {
      byOrgMap.set(o.std_org_id, {
        orgId: o.std_org_id,
        deptName: o.dept_name,
        isLead: o.is_ld_org === "1",
        total: 0,
        open: 0,
      });
    }
    let dispenseReady = 0;
    for (const r of shortages) {
      byStatus[r.status] = (byStatus[r.status] || 0) + 1;
      if (r.current_stock === 0) {
        zeroByStatus[r.status] = (zeroByStatus[r.status] || 0) + 1;
      }
      if (r.status === "处理中" && Boolean(r.pharmacist_reviewed)) {
        dispenseReady += 1;
      }
      const vt = r.verify_type || "待核实";
      byVerify.set(vt, (byVerify.get(vt) || 0) + 1);
      const entry = byOrgMap.get(r.std_org_id) || {
        orgId: r.std_org_id,
        deptName: r.dept_name,
        isLead: r.is_ld_org === "1",
        total: 0,
        open: 0,
      };
      entry.total += 1;
      if (r.status === "待核实" || r.status === "处理中") entry.open += 1;
      byOrgMap.set(r.std_org_id, entry);
    }
    const open = (byStatus["待核实"] || 0) + (byStatus["处理中"] || 0);
    const resolved = byStatus["已满足"] || 0;
    const resolveRate = shortages.length > 0 ? Number(((resolved / shortages.length) * 100).toFixed(1)) : 0;
    return {
      total: shortages.length,
      open,
      dispenseReady,
      resolveRate,
      byStatus,
      zeroByStatus,
      byOrg: Array.from(byOrgMap.values()),
      byVerify: Array.from(byVerify.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [shortages, shortageMeta.allianceOrgs]);

  const filteredShortages = useMemo(() => {
    const q = patientQuery.trim().toLowerCase();
    return shortages.filter((r) => {
      if (patientOrgFilter !== "all" && r.std_org_id !== patientOrgFilter) return false;
      if (patientStatusFilter !== "all" && r.status !== patientStatusFilter) return false;
      if (patientVerifyFilter !== "all" && (r.verify_type || "待核实") !== patientVerifyFilter) return false;
      if (q) {
        const hay = `${r.common_name || ""} ${r.trade_name || ""} ${r.spec || ""} ${r.request_no || ""} ${r.patient_alias || ""} ${r.dept_name || ""} ${r.category_l1 || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [shortages, patientOrgFilter, patientStatusFilter, patientVerifyFilter, patientQuery]);

  const pagedShortages = useMemo(() => {
    const start = (patientPage - 1) * pageSize;
    return filteredShortages.slice(start, start + pageSize);
  }, [filteredShortages, patientPage, pageSize]);

  const surplusStats = useMemo(() => {
    let shortage = 0;
    let overstock = 0;
    const byState = new Map();
    for (const r of surplusList) {
      if (r.document_type === "2") shortage += 1;
      else if (r.document_type === "1") overstock += 1;
      byState.set(r.state, (byState.get(r.state) || 0) + 1);
    }
    return {
      total: surplusList.length,
      shortage,
      overstock,
      byState,
    };
  }, [surplusList]);

  const filteredSurplus = useMemo(() => {
    const q = surplusQuery.trim().toLowerCase();
    return surplusList.filter((r) => {
      if (surplusTypeFilter !== "all" && r.document_type !== surplusTypeFilter) return false;
      if (surplusStateFilter !== "all" && r.state !== surplusStateFilter) return false;
      if (q) {
        const hay = `${r.apply_no || ""} ${r.common_name || ""} ${r.trade_name || ""} ${r.batch_no || ""} ${r.contact_person || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [surplusList, surplusTypeFilter, surplusStateFilter, surplusQuery]);

  const pagedSurplus = useMemo(() => {
    const start = (surplusPage - 1) * pageSize;
    return filteredSurplus.slice(start, start + pageSize);
  }, [filteredSurplus, surplusPage, pageSize]);

  const invStats = useMemo(() => {
    let totalUnits = 0;
    let highCount = 0;
    let medCount = 0;
    let nearExpiry = 0;
    let restockCount = 0;
    const catMap = new Map();

    for (const item of invItems) {
      totalUnits += Number(item.inventory_num) || 0;
      const isLow = item.risk_level === "high" || item.risk_level === "medium";
      if (item.risk_level === "high") highCount += 1;
      if (item.risk_level === "medium") medCount += 1;
      if (item.near_expiry) nearExpiry += 1;
      if ((item.recommended_restock_qty || 0) > 0) restockCount += 1;

      const cat = item.category_l1 || "其他";
      const cur = catMap.get(cat) || { name: cat, total: 0, low: 0, near: 0 };
      cur.total += 1;
      if (isLow) cur.low += 1;
      if (item.near_expiry) cur.near += 1;
      catMap.set(cat, cur);
    }

    const categories = Array.from(catMap.values()).sort((a, b) => b.total - a.total || b.low - a.low);
    const topUrgent = [...invItems]
      .sort((a, b) => (a.estimated_cover_days ?? 999) - (b.estimated_cover_days ?? 999))
      .slice(0, 5);
    return {
      total: invItems.length,
      totalUnits: Math.round(totalUnits),
      highCount,
      medCount,
      alertCount: highCount + medCount,
      nearExpiry,
      restockCount,
      categories,
      topUrgent,
    };
  }, [invItems]);

  const filteredInv = useMemo(() => {
    const q = invQuery.trim().toLowerCase();
    return invItems.filter((item) => {
      if (invCategoryFilter !== "all" && (item.category_l1 || "其他") !== invCategoryFilter) return false;
      if (invRiskFilter === "alert" && item.risk_level !== "high" && item.risk_level !== "medium") return false;
      if (invRiskFilter === "high" && item.risk_level !== "high") return false;
      if (invRiskFilter === "near_expiry" && !item.near_expiry) return false;
      if (invRiskFilter === "restock" && !(item.recommended_restock_qty > 0)) return false;
      if (q) {
        const hay = `${item.common_name || ""} ${item.trade_name || ""} ${item.spec || ""} ${item.category_l1 || ""} ${item.batch_no || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [invItems, invCategoryFilter, invRiskFilter, invQuery]);

  const pagedInv = useMemo(() => {
    const start = (invPage - 1) * pageSize;
    return filteredInv.slice(start, start + pageSize);
  }, [filteredInv, invPage, pageSize]);

  // ⌘K 全局快速搜索命中列表
  const quickMatches = useMemo(() => {
    const q = quickSearchQuery.trim().toLowerCase();
    const out = [];
    for (const r of shortages) {
      const text = `${r.common_name} ${r.spec} ${r.request_no} ${r.patient_alias}`.toLowerCase();
      if (!q || text.includes(q)) {
        out.push({
          key: `sh:${r.id}`,
          kind: "患者缺药",
          title: `${r.common_name} ${r.spec}`,
          meta: `${r.request_no} · ${r.patient_alias} · ${r.status}`,
          onPick: () => {
            setActiveNav("shortages");
            setShortageTab("patient");
            syncFormFromReq(r);
            setQuickSearchOpen(false);
          },
        });
      }
    }
    for (const r of surplusList) {
      const text = `${r.common_name} ${r.spec} ${r.apply_no} ${r.batch_no}`.toLowerCase();
      if (!q || text.includes(q)) {
        out.push({
          key: `sp:${r.id}`,
          kind: "院内余缺",
          title: `${r.common_name} ${r.spec}`,
          meta: `${r.apply_no} · ${r.document_type_label} ${r.report_quantity}${r.pkg_unit}`,
          onPick: () => {
            setActiveNav("shortages");
            setShortageTab("surplus");
            setSelectedSurplusId(r.id);
            setQuickSearchOpen(false);
          },
        });
      }
    }
    for (const item of invItems) {
      const text = `${item.common_name} ${item.spec} ${item.category_l1} ${item.batch_no}`.toLowerCase();
      if (!q || text.includes(q)) {
        out.push({
          key: `inv:${item.id}`,
          kind: "智能库管",
          title: `${item.common_name} ${item.spec}`,
          meta: `${item.category_l1} · 现存 ${item.inventory_num}${item.pkg_unit} · 可撑 ${item.estimated_cover_days >= 999 ? "充裕" : `${item.estimated_cover_days} 天`}`,
          onPick: () => {
            setActiveNav("inventory");
            setSelectedInvId(item.id);
            setQuickSearchOpen(false);
          },
        });
      }
    }
    return out.slice(0, 12);
  }, [quickSearchQuery, shortages, surplusList, invItems]);

  const handleSelectScenario = (nextVal) => {
    setScenario(nextVal);
    const preset = SCENARIO_PRESETS.find((p) => p.value === nextVal);
    setSurgePct(preset ? preset.defaultPct : 0);
    setInvPage(1);
  };

  const handleNavChange = (nextNav) => {
    setActiveNav(nextNav);
    setSelectedReqId(null);
    setSelectedSurplusId(null);
    setSelectedInvId(null);
  };

  const handleShortageTabChange = (nextTab) => {
    setShortageTab(nextTab);
    setSelectedReqId(null);
    setSelectedSurplusId(null);
  };

  const isSelectedResolved =
    selectedReq && (selectedReq.status === "已满足" || selectedReq.status === "未解决") && !editingResolved;

  const canReadCallback = Boolean(
    selectedReq &&
      (selectedReq.std_org_id === orgId || isLeadReview) &&
      boot?.actor?.scope === orgId &&
      boot.actor.portal_type === "hospital" &&
      boot.actor.role_id === "hospital_pharmacist" &&
      boot.actor.permissions?.includes("approve_shortage")
  );

  const selectedModalDrug = surplusForm.std_drug_id ? drugById.get(surplusForm.std_drug_id) : null;
  const selectedModalInv = surplusForm.std_drug_id ? orgInventoryByDrug.get(surplusForm.std_drug_id) : null;
  const reportingSurplus = surplusForm.document_type === "1";
  const surplusLimit = Math.min(10000, selectedModalDrug?.reportable_surplus_qty || 0);

  const isSimulated = scenario !== "baseline" && surgePct > 0;
  const hasPatientFilter = patientOrgFilter !== "all" || patientStatusFilter !== "all" || patientVerifyFilter !== "all";
  const hasSurplusFilter = surplusTypeFilter !== "all" || surplusStateFilter !== "all";
  const hasInvFilter = invCategoryFilter !== "all" || invRiskFilter !== "all";

  const popClass = `ha-filter-pop ${isDark ? "ha-dark-pop" : ""}`;

  // 筛选 Popover 内容
  const patientFilterContent = (
    <div className={popClass}>
      {isLeadReview && shortageMeta.allianceOrgs.length > 1 && (
        <>
          <div className="ha-filter-section-title">登记机构</div>
          <div className="ha-filter-chips" style={{ marginBottom: 12 }}>
            <button
              type="button"
              className={`ha-filter-chip ${patientOrgFilter === "all" ? "is-active" : ""}`}
              onClick={() => {
                setPatientOrgFilter("all");
                setPatientPage(1);
              }}
            >
              全部医共体
            </button>
            {shortageMeta.allianceOrgs.map((o) => (
              <button
                key={o.std_org_id}
                type="button"
                className={`ha-filter-chip ${patientOrgFilter === o.std_org_id ? "is-active" : ""}`}
                onClick={() => {
                  setPatientOrgFilter(o.std_org_id);
                  setPatientPage(1);
                }}
              >
                {o.std_org_id === orgId ? "本院" : shortOrgLabel(o.dept_name)}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="ha-filter-section-title">办理状态</div>
      <div className="ha-filter-chips">
        {["all", ...SHORTAGE_STATUS_ORDER].map((st) => (
          <button
            key={st}
            type="button"
            className={`ha-filter-chip ${patientStatusFilter === st ? "is-active" : ""}`}
            onClick={() => {
              setPatientStatusFilter(st);
              setPatientPage(1);
            }}
          >
            {st === "all" ? "全部" : st}
          </button>
        ))}
      </div>
      <div className="ha-filter-section-title" style={{ marginTop: 12 }}>核实归因</div>
      <div className="ha-filter-chips">
        {["all", "待核实", "临时断货", "院内未配备", "规格不符"].map((vt) => (
          <button
            key={vt}
            type="button"
            className={`ha-filter-chip ${patientVerifyFilter === vt ? "is-active" : ""}`}
            onClick={() => {
              setPatientVerifyFilter(vt);
              setPatientPage(1);
            }}
          >
            {vt === "all" ? "全部" : vt}
          </button>
        ))}
      </div>
      {hasPatientFilter && (
        <div style={{ marginTop: 12, textAlign: "right" }}>
          <Button
            size="small"
            type="link"
            onClick={() => {
              setPatientOrgFilter("all");
              setPatientStatusFilter("all");
              setPatientVerifyFilter("all");
              setPatientPage(1);
            }}
          >
            重置筛选
          </Button>
        </div>
      )}
    </div>
  );

  const surplusFilterContent = (
    <div className={popClass}>
      <div className="ha-filter-section-title">登记类型</div>
      <div className="ha-filter-chips">
        {[
          { value: "all", label: "全部" },
          { value: "2", label: "短缺报缺" },
          { value: "1", label: "积压余量" },
        ].map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`ha-filter-chip ${surplusTypeFilter === opt.value ? "is-active" : ""}`}
            onClick={() => {
              setSurplusTypeFilter(opt.value);
              setSurplusPage(1);
            }}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <div className="ha-filter-section-title" style={{ marginTop: 12 }}>单据状态</div>
      <div className="ha-filter-chips">
        {[
          { value: "all", label: "全部" },
          { value: "2", label: "已上报" },
          { value: "4", label: "调拨中" },
          { value: "5", label: "已完成" },
          { value: "0", label: "待提交" },
          { value: "3", label: "已撤单" },
        ].map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`ha-filter-chip ${surplusStateFilter === opt.value ? "is-active" : ""}`}
            onClick={() => {
              setSurplusStateFilter(opt.value);
              setSurplusPage(1);
            }}
          >
            {opt.label}
          </button>
        ))}
      </div>
      {hasSurplusFilter && (
        <div style={{ marginTop: 12, textAlign: "right" }}>
          <Button
            size="small"
            type="link"
            onClick={() => {
              setSurplusTypeFilter("all");
              setSurplusStateFilter("all");
              setSurplusPage(1);
            }}
          >
            重置筛选
          </Button>
        </div>
      )}
    </div>
  );

  const invFilterContent = (
    <div className={`${popClass} ha-filter-pop--wide`}>
      <div className="ha-filter-section-title">风险与状态</div>
      <div className="ha-filter-chips">
        {[
          { value: "all", label: "全部" },
          { value: "alert", label: "高危/预警" },
          { value: "near_expiry", label: "临期药品" },
          { value: "restock", label: "建议补货" },
        ].map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`ha-filter-chip ${invRiskFilter === opt.value ? "is-active" : ""}`}
            onClick={() => {
              setInvRiskFilter(opt.value);
              setInvPage(1);
            }}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <div className="ha-filter-section-title" style={{ marginTop: 12 }}>治疗大类</div>
      <div className="ha-filter-chips">
        <button
          type="button"
          className={`ha-filter-chip ${invCategoryFilter === "all" ? "is-active" : ""}`}
          onClick={() => {
            setInvCategoryFilter("all");
            setInvPage(1);
          }}
        >
          全部大类
        </button>
        {invStats.categories.map((c) => (
          <button
            key={c.name}
            type="button"
            className={`ha-filter-chip ${invCategoryFilter === c.name ? "is-active" : ""}`}
            onClick={() => {
              setInvCategoryFilter(c.name);
              setInvPage(1);
            }}
          >
            {c.name}
          </button>
        ))}
      </div>
      {hasInvFilter && (
        <div style={{ marginTop: 12, textAlign: "right" }}>
          <Button
            size="small"
            type="link"
            onClick={() => {
              setInvCategoryFilter("all");
              setInvRiskFilter("all");
              setInvPage(1);
            }}
          >
            重置筛选
          </Button>
        </div>
      )}
    </div>
  );

  const monthMenuItems = months.map((m) => ({ key: m, label: m }));
  const surgeMenuItems = SURGE_STEP_OPTIONS.map((pct) => ({ key: String(pct), label: `需求上浮 +${pct}%` }));

  return (
    <div className={`ha-shell ${isDark ? "ha-dark" : ""}`}>
      <HospitalSidebar
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((c) => !c)}
        activeNav={activeNav}
        onSelectNav={handleNavChange}
        shortageCount={isMemberDispenseOnly ? patientStats.dispenseReady : patientStats.open}
        inventoryAlertCount={invStats.alertCount}
        onOpenQuickSearch={() => setQuickSearchOpen(true)}
        orgs={orgs}
        currentOrg={currentOrg}
        orgId={orgId}
        onSwitchOrganization={onSwitchOrganization}
        onSwitchPortal={onSwitchPortal}
        onResetDemo={onResetDemo}
        resetting={resetting}
        serviceMode={serviceMode}
        peerUrls={peerUrls}
        isDark={isDark}
        onToggleTheme={onToggleTheme}
      />

      <main className="ha-main">
        {/* 悬浮页头：左侧简洁粗体标题，右侧极简药丸次操作 + 唯一蓝色主操作 */}
        <header className="ha-topbar">
          <div className="ha-title-group">
            <h1 className="ha-page-title">
              {activeNav === "home" ? "工作台" : activeNav === "shortages" ? "缺药审批" : "智能库管"}
            </h1>
            {activeNav === "home" && currentOrg?.dept_name && (
              <span className="ha-page-subtitle">
                {currentOrg.ygt_name ? `${currentOrg.ygt_name} · ` : ""}
                {isMemberDispenseOnly ? `${currentOrg.dept_name}（成员院）` : `${currentOrg.dept_name}（中心药房）`}
              </span>
            )}
          </div>

          <div className="ha-topbar-actions">
            {boot?.actor?.is_simulated_account && serviceMode !== "shortage" && (
              <button
                type="button"
                className="ha-pill-btn"
                onClick={() => onSwitchOrganization?.("admin", "hubei")}
              >
                模拟 · {boot.actor.role_name} · 返回运营后台
              </button>
            )}

            {(activeNav === "home" || activeNav === "shortages") && months.length > 0 && (
              <Dropdown
                menu={{ items: monthMenuItems, onClick: ({ key }) => onChangeMonth?.(key) }}
                trigger={["click"]}
              >
                <button type="button" className="ha-pill-btn tabular-nums" aria-label="切换统计月份">
                  <span>{month}</span>
                  <DownOutlined style={{ fontSize: 10, opacity: 0.65 }} />
                </button>
              </Dropdown>
            )}

            {activeNav === "inventory" && isSimulated && (
              <>
                <Dropdown
                  menu={{ items: surgeMenuItems, onClick: ({ key }) => setSurgePct(Number(key)) }}
                  trigger={["click"]}
                >
                  <button type="button" className="ha-pill-btn is-active tabular-nums">
                    <span>上浮 +{surgePct}%</span>
                    <DownOutlined style={{ fontSize: 10 }} />
                  </button>
                </Dropdown>
                <button
                  type="button"
                  className="ha-pill-btn"
                  onClick={() => handleSelectScenario("baseline")}
                >
                  回到基线
                </button>
              </>
            )}

            {activeNav === "inventory" && (
              <>
                <div className="ha-view-switch" role="tablist" aria-label="智能库管视图切换">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={invViewMode === "analytics"}
                    className={`ha-view-switch-btn ${invViewMode === "analytics" ? "is-active" : ""}`}
                    onClick={() => setInvViewMode("analytics")}
                  >
                    <BarChartOutlined className="ha-view-switch-icon" style={{ fontSize: 12.5 }} />
                    <span>分析看板</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={invViewMode === "list"}
                    className={`ha-view-switch-btn ${invViewMode === "list" ? "is-active" : ""}`}
                    onClick={() => setInvViewMode("list")}
                  >
                    <UnorderedListOutlined className="ha-view-switch-icon" style={{ fontSize: 12.5 }} />
                    <span>明细列表</span>
                  </button>
                </div>
                <span className="ha-topbar-divider" aria-hidden="true" />
              </>
            )}

            <button
              type="button"
              className="ha-primary-btn"
              onClick={() =>
                openSurplusModal({
                  document_type: activeNav === "shortages" && shortageTab === "surplus" && surplusTypeFilter === "1" ? "1" : "2",
                })
              }
            >
              <PlusOutlined style={{ fontSize: 13 }} />
              <span>新增余缺登记</span>
            </button>
          </div>
        </header>

        {boot?.actor && !canView && (
          <div className="ha-card" style={{ flex: 1, justifyContent: "center" }}>
            <div className="ha-empty-state">当前角色没有查看缺药与库存的权限</div>
          </div>
        )}

        {canView && activeNav === "shortages" && shortageTab === "patient" && isMemberDispenseOnly && (
          <div className="ha-alliance-banner">
            <span>
              医共体成员机构视角：本院患者缺药单由 <strong>{leadOrgName}中心药房</strong> 统一核查审批，本院仅查看进度并在到药后确认发药办结。
            </span>
          </div>
        )}

        {canView && activeNav === "shortages" && boot?.actor && !canApprove && (
          <div className="ha-rbac-banner">
            <span>
              当前角色「{boot.actor.role_name}」仅具备查看权限，缺少缺药核查审批授权；提交审批将触发服务端权限拦截并记录审计。
            </span>
            {serviceMode !== "shortage" && (
              <button type="button" className="ha-pill-btn ha-pill-btn--sm" onClick={() => onSwitchOrganization?.("admin", "hubei")}>
                去运营后台调整
              </button>
            )}
          </div>
        )}

        {/* 视图 0：工作台首页（今日优先处理行动流 + 医共体协同概览） */}
        {canView && activeNav === "home" && (
          <HospitalHomeView
            orgId={orgId}
            currentOrg={currentOrg}
            month={month}
            isLeadReview={isLeadReview}
            isMemberDispenseOnly={isMemberDispenseOnly}
            leadOrgName={leadOrgName}
            shortages={shortages}
            patientStats={patientStats}
            surplusStats={surplusStats}
            invItems={invItems}
            invStats={invStats}
            invSummary={invSummary}
            onJumpShortages={({ tab = "patient", status = "all", org = "all" } = {}) => {
              setActiveNav("shortages");
              setShortageTab(tab);
              setSelectedReqId(null);
              setSelectedSurplusId(null);
              setPatientStatusFilter(status);
              setPatientOrgFilter(org);
              setPatientVerifyFilter("all");
              setPatientQuery("");
              setPatientPage(1);
            }}
            onOpenShortageItem={(item) => {
              setActiveNav("shortages");
              setShortageTab("patient");
              setPatientStatusFilter("all");
              setPatientOrgFilter("all");
              setPatientVerifyFilter("all");
              setPatientQuery("");
              setPatientPage(1);
              syncFormFromReq(item);
            }}
            onJumpInventory={({ viewMode = "analytics", risk = "all", category = "all" } = {}) => {
              setActiveNav("inventory");
              setInvViewMode(viewMode);
              setSelectedInvId(null);
              setInvRiskFilter(risk);
              setInvCategoryFilter(category);
              setInvQuery("");
              setInvPage(1);
            }}
            onOpenInventoryItem={(id) => {
              setActiveNav("inventory");
              setInvViewMode("list");
              setInvRiskFilter("all");
              setInvCategoryFilter("all");
              setInvQuery("");
              setInvPage(1);
              setSelectedInvId(id);
            }}
            onOpenSurplusFromRow={openSurplusModalFromInventory}
          />
        )}

        {/* 双浮卡工作区：左主表白卡 (~70%) + 右概览/详情白卡 (~30%) */}
        {canView && activeNav !== "home" && (
          <div className="ha-workspace">
            {/* ==================== 左侧主表白卡 ==================== */}
            <section className="ha-card" aria-label={activeNav === "shortages" ? "缺药记录列表" : "医院库存列表"}>
              {/* 工具栏：分段切换 + 筛选 + 胶囊搜索框 */}
              <div className="ha-card-toolbar">
                {activeNav === "shortages" ? (
                  <div className="ha-seg-group" role="tablist" aria-label="缺药审批子视图">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={shortageTab === "patient"}
                      className={`ha-seg-btn ${shortageTab === "patient" ? "is-active" : ""}`}
                      onClick={() => handleShortageTabChange("patient")}
                    >
                      患者缺药
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={shortageTab === "surplus"}
                      className={`ha-seg-btn ${shortageTab === "surplus" ? "is-active" : ""}`}
                      onClick={() => handleShortageTabChange("surplus")}
                    >
                      院内余缺
                    </button>
                  </div>
                ) : (
                  <div className="ha-seg-group" role="tablist" aria-label="智能库管情景推演">
                    {SCENARIO_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        role="tab"
                        aria-selected={scenario === p.value}
                        className={`ha-seg-btn ${scenario === p.value ? "is-active" : ""}`}
                        onClick={() => handleSelectScenario(p.value)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="ha-toolbar-right">
                  {activeNav === "shortages" && shortageTab === "patient" && (
                    <>
                      <Popover content={patientFilterContent} trigger="click" placement="bottomRight">
                        <button type="button" className={`ha-pill-btn ha-pill-btn--sm ${hasPatientFilter ? "is-active" : ""}`}>
                          <FilterOutlined style={{ fontSize: 12 }} />
                          <span>筛选</span>
                          {hasPatientFilter && <span className="ha-filter-dot" />}
                        </button>
                      </Popover>
                      <div className="ha-search-box">
                        <SearchOutlined style={{ fontSize: 13, color: "var(--ha-text-3)" }} />
                        <input
                          type="text"
                          value={patientQuery}
                          onChange={(e) => {
                            setPatientQuery(e.target.value);
                            setPatientPage(1);
                          }}
                          placeholder="药名、单号或患者"
                          aria-label="搜索患者缺药记录"
                        />
                        {patientQuery && (
                          <button type="button" className="ha-search-clear" onClick={() => setPatientQuery("")} aria-label="清空搜索">
                            ×
                          </button>
                        )}
                      </div>
                    </>
                  )}

                  {activeNav === "shortages" && shortageTab === "surplus" && (
                    <>
                      <Popover content={surplusFilterContent} trigger="click" placement="bottomRight">
                        <button type="button" className={`ha-pill-btn ha-pill-btn--sm ${hasSurplusFilter ? "is-active" : ""}`}>
                          <FilterOutlined style={{ fontSize: 12 }} />
                          <span>筛选</span>
                          {hasSurplusFilter && <span className="ha-filter-dot" />}
                        </button>
                      </Popover>
                      <div className="ha-search-box">
                        <SearchOutlined style={{ fontSize: 13, color: "var(--ha-text-3)" }} />
                        <input
                          type="text"
                          value={surplusQuery}
                          onChange={(e) => {
                            setSurplusQuery(e.target.value);
                            setSurplusPage(1);
                          }}
                          placeholder="药名、单号或批号"
                          aria-label="搜索院内余缺记录"
                        />
                        {surplusQuery && (
                          <button type="button" className="ha-search-clear" onClick={() => setSurplusQuery("")} aria-label="清空搜索">
                            ×
                          </button>
                        )}
                      </div>
                    </>
                  )}

                  {activeNav === "inventory" && invViewMode === "list" && (
                    <>
                      <Popover
                        content={invFilterContent}
                        trigger="click"
                        placement={invFilterPlacement}
                        onOpenChange={(open) => {
                          if (open) syncInvFilterPlacement();
                        }}
                      >
                        <button
                          ref={invFilterBtnRef}
                          type="button"
                          className={`ha-pill-btn ha-pill-btn--sm ${hasInvFilter ? "is-active" : ""}`}
                          onMouseDown={syncInvFilterPlacement}
                          onFocus={syncInvFilterPlacement}
                        >
                          <FilterOutlined style={{ fontSize: 12 }} />
                          <span>筛选</span>
                          {hasInvFilter && <span className="ha-filter-dot" />}
                        </button>
                      </Popover>
                      <div className="ha-search-box">
                        <SearchOutlined style={{ fontSize: 13, color: "var(--ha-text-3)" }} />
                        <input
                          type="text"
                          value={invQuery}
                          onChange={(e) => {
                            setInvQuery(e.target.value);
                            setInvPage(1);
                          }}
                          placeholder="药品、分类或批号"
                          aria-label="搜索医院库存"
                        />
                        {invQuery && (
                          <button type="button" className="ha-search-clear" onClick={() => setInvQuery("")} aria-label="清空搜索">
                            ×
                          </button>
                        )}
                      </div>
                    </>
                  )}

                  {activeNav === "inventory" && invViewMode === "analytics" && (
                    <span className="ha-overview-meta">
                      快照截至 {invData?.as_of || "2026-11-28"} · {invItems.length} 种在库
                    </span>
                  )}
                </div>
              </div>

              {/* 表体：无框呼吸感极简表格 */}
              <div className="ha-table-scroll">
                {/* 表格 1：患者缺药 */}
                {activeNav === "shortages" && shortageTab === "patient" && (
                  filteredShortages.length === 0 ? (
                    <div className="ha-empty-state">
                      <span>当前筛选下暂无患者缺药登记</span>
                      {(hasPatientFilter || patientQuery) && (
                        <button
                          type="button"
                          className="ha-pill-btn ha-pill-btn--sm"
                          onClick={() => {
                            setPatientOrgFilter("all");
                            setPatientStatusFilter("all");
                            setPatientVerifyFilter("all");
                            setPatientQuery("");
                          }}
                        >
                          清空筛选
                        </button>
                      )}
                    </div>
                  ) : (
                    <table className="ha-table">
                      <colgroup>
                        <col />
                        <col style={{ width: 112 }} />
                        <col style={{ width: 108 }} />
                        <col style={{ width: 100 }} />
                        <col style={{ width: 92 }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th>药品与患者</th>
                          <th className="is-right">{isLeadReview ? "登记院 / 中心" : "本院现存"}</th>
                          <th>归因</th>
                          <th>状态</th>
                          <th className="is-right" />
                        </tr>
                      </thead>
                      <tbody>
                        {pagedShortages.map((item) => {
                          const isSelected = selectedReqId === item.id;
                          const isLive = item.id?.startsWith("PR-LIVE-");
                          const isFromMember = isLeadReview && item.std_org_id !== orgId;
                          const canQuick = item.status === "处理中" && Boolean(item.pharmacist_reviewed);
                          const isDone = item.status === "已满足" || item.status === "未解决";
                          return (
                            <tr
                              key={item.id}
                              className={isSelected ? "is-selected" : ""}
                              onClick={() => syncFormFromReq(item)}
                            >
                              <td>
                                <div className="ha-cell-title">
                                  <span className="ha-cell-name">
                                    {item.common_name} {item.spec}
                                  </span>
                                  {isFromMember && <span className="ha-chip ha-chip--blue">{shortOrgLabel(item.dept_name)}</span>}
                                  {isLive && <span className="ha-chip ha-chip--red">新提交</span>}
                                  {item.storage_mode === "cold_chain" && <span className="ha-chip ha-chip--amber">冷链</span>}
                                </div>
                                <div className="ha-cell-sub">
                                  {item.age_group ? `${item.patient_alias}（${item.age_group}）` : item.patient_alias} · 需 {item.requested_qty}{item.requested_unit} · {item.request_no}
                                </div>
                              </td>
                              <td className="is-right tabular-nums">
                                <div className={item.current_stock === 0 ? "ha-text-red" : "ha-num-strong"}>
                                  {item.current_stock == null ? "—" : `${item.current_stock} ${item.pkg_unit}`}
                                </div>
                                <div className="ha-cell-sub">
                                  {isFromMember
                                    ? `中心 ${item.lead_stock == null ? "—" : `${item.lead_stock}${item.pkg_unit}`}`
                                    : item.source_channel || "小程序"}
                                </div>
                              </td>
                              <td>
                                <div style={{ color: "var(--ha-text)" }}>{item.verify_type || "待核实"}</div>
                                <div className="ha-cell-sub">{item.category_l1 || "基本药物"}</div>
                              </td>
                              <td>
                                <div
                                  className={
                                    item.status === "待核实"
                                      ? "ha-text-amber"
                                      : item.status === "已满足"
                                        ? "ha-text-green"
                                        : item.status === "处理中"
                                          ? "ha-text-blue"
                                          : "ha-text-muted"
                                  }
                                >
                                  {item.status}
                                </div>
                                <div className="ha-cell-sub">
                                  {String(item.submitted_at || item.created_at || "").slice(5, 16)}
                                </div>
                              </td>
                              <td className="is-right">
                                {isMemberDispenseOnly ? (
                                  <button
                                    type="button"
                                    className="ha-row-action"
                                    style={canQuick ? { background: "var(--ha-blue-soft)", color: "var(--ha-blue)" } : undefined}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      syncFormFromReq(item);
                                    }}
                                  >
                                    {canQuick ? "确认发药" : "查看"}
                                  </button>
                                ) : canQuick ? (
                                  <button
                                    type="button"
                                    className="ha-row-action"
                                    disabled={busyInboxId === item.id}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleQuickResolve(item);
                                    }}
                                  >
                                    {busyInboxId === item.id ? "处理中" : "办结"}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="ha-row-action"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      syncFormFromReq(item);
                                    }}
                                  >
                                    {isDone ? "详情" : "核查"}
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )
                )}

                {/* 表格 2：院内余缺 */}
                {activeNav === "shortages" && shortageTab === "surplus" && (
                  filteredSurplus.length === 0 ? (
                    <div className="ha-empty-state">
                      <span>本期暂无院内余缺登记记录</span>
                      <button type="button" className="ha-primary-btn" onClick={() => openSurplusModal()}>
                        <PlusOutlined />
                        <span>新增余缺登记</span>
                      </button>
                    </div>
                  ) : (
                    <table className="ha-table">
                      <colgroup>
                        <col />
                        <col style={{ width: 102 }} />
                        <col style={{ width: 112 }} />
                        <col style={{ width: 88 }} />
                        <col style={{ width: 88 }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th>药品与单号</th>
                          <th className="is-right">上报数量</th>
                          <th>效期 / 批号</th>
                          <th>状态</th>
                          <th className="is-right" />
                        </tr>
                      </thead>
                      <tbody>
                        {pagedSurplus.map((r) => {
                          const isSelected = selectedSurplusId === r.id;
                          const stMeta = SURPLUS_STATE_META[r.state] || { label: r.state_label || r.state, tone: "muted" };
                          const busy = busySurplusId === r.id;
                          const nextAction =
                            r.state === "0"
                              ? { label: "上报", nextState: "2" }
                              : r.state === "1" || r.state === "2" || r.state === "4"
                                ? { label: "办结", nextState: "5" }
                                : { label: "重报", nextState: "2" };
                          return (
                            <tr
                              key={r.id}
                              className={isSelected ? "is-selected" : ""}
                              onClick={() => setSelectedSurplusId(r.id)}
                            >
                              <td>
                                <div className="ha-cell-title">
                                  <span className="ha-cell-name">
                                    {r.common_name} {r.spec}
                                  </span>
                                  <span className={`ha-chip ${r.document_type === "2" ? "ha-chip--amber" : ""}`}>
                                    {r.document_type === "2" ? "短缺报缺" : "积压余量"}
                                  </span>
                                </div>
                                <div className="ha-cell-sub">
                                  {r.apply_no} · {String(r.r_add_time || "").slice(0, 16)}
                                </div>
                              </td>
                              <td className="is-right tabular-nums">
                                <div className="ha-num-strong">
                                  {r.report_quantity} {r.pkg_unit}
                                </div>
                                <div className="ha-cell-sub">
                                  本院 {r.current_stock == null ? "—" : `${r.current_stock}${r.pkg_unit}`}
                                </div>
                              </td>
                              <td className="tabular-nums">
                                <div style={{ color: "var(--ha-text)" }}>{r.expire_date || "—"}</div>
                                <div className="ha-cell-sub">{r.batch_no || "—"}</div>
                              </td>
                              <td>
                                <div className={`ha-text-${stMeta.tone}`}>{stMeta.label}</div>
                                <div className="ha-cell-sub">{r.contact_person || "—"}</div>
                              </td>
                              <td className="is-right">
                                <button
                                  type="button"
                                  className="ha-row-action"
                                  disabled={busy}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleUpdateSurplusState(r, nextAction.nextState);
                                  }}
                                >
                                  {busy ? "处理中" : nextAction.label}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )
                )}

                {/* 视图 3：智能库管（支持「明细列表」智能决策列 与「分析看板」全院可视化切换） */}
                {activeNav === "inventory" && invViewMode === "analytics" && (
                  invLoading && invItems.length === 0 ? (
                    <div className="ha-empty-state">
                      <Spin />
                      <span>正在生成全院 14 天库存趋势分析…</span>
                    </div>
                  ) : (
                    <InventoryAnalyticsBoard
                      items={invItems}
                      summary={invSummary}
                      isSimulated={isSimulated}
                      surgePct={surgePct}
                      isDark={isDark}
                      selectedInvId={selectedInvId}
                      onSelectDrug={(id) => setSelectedInvId(id)}
                      onFilterCategory={(cat) => {
                        setInvCategoryFilter(cat);
                        setInvPage(1);
                        setInvViewMode("list");
                      }}
                      onFilterExpiry={() => {
                        setInvRiskFilter("near_expiry");
                        setInvPage(1);
                        setInvViewMode("list");
                      }}
                    />
                  )
                )}

                {activeNav === "inventory" && invViewMode === "list" && (
                  invLoading && invItems.length === 0 ? (
                    <div className="ha-empty-state">
                      <Spin />
                      <span>正在加载院内库存与 14 天预测…</span>
                    </div>
                  ) : filteredInv.length === 0 ? (
                    <div className="ha-empty-state">
                      <span>当前筛选下暂无药品库存记录</span>
                      {(hasInvFilter || invQuery) && (
                        <button
                          type="button"
                          className="ha-pill-btn ha-pill-btn--sm"
                          onClick={() => {
                            setInvCategoryFilter("all");
                            setInvRiskFilter("all");
                            setInvQuery("");
                          }}
                        >
                          清空筛选
                        </button>
                      )}
                    </div>
                  ) : (
                    <table className="ha-table ha-table--inv">
                      <colgroup>
                        <col />
                        <col style={{ width: 78 }} />
                        <col style={{ width: 78 }} />
                        <col style={{ width: 92 }} />
                        <col style={{ width: 88 }} />
                        <col style={{ width: 80 }} />
                        <col style={{ width: 68 }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th>药品</th>
                          <th className="is-right">现存</th>
                          <th className="is-right">预计可撑</th>
                          <th className="is-right">14天预测</th>
                          <th className="is-right">建议备药</th>
                          <th>效期</th>
                          <th className="is-right" />
                        </tr>
                      </thead>
                      <tbody>
                        {pagedInv.map((row) => {
                          const isSelected = selectedInvId === row.id;
                          const isShortageRisk = row.risk_level === "high" || row.risk_level === "medium";
                          const trendVal = Number(row.trend_pct) || 0;
                          const showBaseCover =
                            row.is_scenario_affected &&
                            row.baseline_cover_days !== row.estimated_cover_days &&
                            row.baseline_cover_days < 999;
                          return (
                            <tr
                              key={row.id}
                              className={isSelected ? "is-selected" : ""}
                              onClick={() => setSelectedInvId(row.id)}
                            >
                              <td>
                                <div className="ha-cell-title">
                                  <span className="ha-cell-name">
                                    {row.common_name} {row.spec}
                                  </span>
                                  {row.storage_mode === "cold_chain" && <span className="ha-chip">冷链</span>}
                                  {row.is_risk_escalated && <span className="ha-chip ha-chip--amber">升级</span>}
                                </div>
                                <div className="ha-cell-sub">
                                  {row.category_l1} · {row.batch_no || "默认批次"}
                                </div>
                              </td>
                              <td className="is-right tabular-nums">
                                <div className={row.inventory_num === 0 ? "ha-text-red" : "ha-num-strong"}>
                                  {row.inventory_num} {row.pkg_unit}
                                </div>
                                <div className="ha-cell-sub">
                                  {row.approved_in_transit_qty > 0 ? (
                                    <span className="ha-text-blue">在途 +{row.approved_in_transit_qty}</span>
                                  ) : (
                                    `阈值 ${row.threshold_num}`
                                  )}
                                </div>
                              </td>
                              <td className="is-right tabular-nums">
                                <div
                                  className={
                                    row.risk_level === "high"
                                      ? "ha-text-red"
                                      : row.risk_level === "medium"
                                        ? "ha-text-amber"
                                        : ""
                                  }
                                >
                                  {row.estimated_cover_days >= 999
                                    ? "充裕"
                                    : row.estimated_cover_days <= 0
                                      ? "已断货"
                                      : `${row.estimated_cover_days} 天`}
                                </div>
                                <div className="ha-cell-sub">
                                  {showBaseCover
                                    ? `基线 ${row.baseline_cover_days}天`
                                    : `日均 ${row.daily_demand ?? "—"}`}
                                </div>
                              </td>
                              <td className="is-right tabular-nums">
                                <div className="ha-num-strong">
                                  {row.forecast_14d_qty}
                                  <span
                                    style={{ marginLeft: 4, fontSize: 11, fontWeight: 500 }}
                                    className={trendVal > 10 ? "ha-text-amber" : trendVal < 0 ? "ha-text-green" : "ha-text-muted"}
                                  >
                                    {trendVal > 0 ? `↑${trendVal}%` : trendVal < 0 ? `↓${Math.abs(trendVal)}%` : "0%"}
                                  </span>
                                </div>
                                <div className="ha-cell-sub">
                                  {row.is_scenario_affected
                                    ? `基线 ${row.baseline_forecast_14d_qty}`
                                    : `30天耗 ${row.expend_30d}`}
                                </div>
                              </td>
                              <td className="is-right tabular-nums">
                                {row.recommended_restock_qty > 0 ? (
                                  <>
                                    <div className="ha-num-strong">+{row.recommended_restock_qty}</div>
                                    <div className="ha-cell-sub">
                                      调{row.transfer_cover_qty || 0} ·{" "}
                                      <span className={row.net_procure_qty > 0 ? "ha-text-amber" : ""}>
                                        采{row.net_procure_qty || 0}
                                      </span>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div className="ha-text-muted" style={{ fontSize: 12 }}>无需补</div>
                                    <div className="ha-cell-sub">库存平稳</div>
                                  </>
                                )}
                              </td>
                              <td className="tabular-nums">
                                <div className={row.near_expiry ? "ha-text-amber" : ""}>{formatExpiryShort(row)}</div>
                                <div className="ha-cell-sub">{String(row.expire_date || "—").slice(2)}</div>
                              </td>
                              <td className="is-right">
                                <button
                                  type="button"
                                  className="ha-row-action"
                                  style={{ padding: "0 10px" }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openSurplusModalFromInventory(row);
                                  }}
                                >
                                  {isShortageRisk ? "报缺" : "报余"}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )
                )}
              </div>

              {/* 底部极简分页栏 */}
              {activeNav === "shortages" && shortageTab === "patient" && (
                <TablePagination
                  total={filteredShortages.length}
                  unitLabel="条"
                  page={patientPage}
                  pageSize={pageSize}
                  onPageChange={setPatientPage}
                  onPageSizeChange={(n) => {
                    setPageSize(n);
                    setPatientPage(1);
                  }}
                />
              )}
              {activeNav === "shortages" && shortageTab === "surplus" && (
                <TablePagination
                  total={filteredSurplus.length}
                  unitLabel="单"
                  page={surplusPage}
                  pageSize={pageSize}
                  onPageChange={setSurplusPage}
                  onPageSizeChange={(n) => {
                    setPageSize(n);
                    setSurplusPage(1);
                  }}
                />
              )}
              {activeNav === "inventory" && invViewMode === "list" && (
                <TablePagination
                  total={filteredInv.length}
                  unitLabel="种"
                  page={invPage}
                  pageSize={pageSize}
                  onPageChange={setInvPage}
                  onPageSizeChange={(n) => {
                    setPageSize(n);
                    setInvPage(1);
                  }}
                />
              )}
            </section>

            {/* ==================== 右侧动态白卡（默认概览 / 选中详情） ==================== */}
            <aside className="ha-card" aria-label="概览与详情检查器">
              {/* ---------- 1A. 患者缺药：默认概览（图 1） ---------- */}
              {activeNav === "shortages" && shortageTab === "patient" && !selectedReq && (
                <>
                  <div className="ha-overview-body">
                    <div className="ha-overview-head">
                      <span className="ha-overview-label">
                        {isLeadReview ? "医共体全部缺药" : "本院患者缺药"}
                      </span>
                      <span className="ha-overview-meta">
                        {isMemberDispenseOnly ? `${shortOrgLabel(leadOrgName) || leadOrgName}统一审核` : `本月登记 ${patientStats.total} 笔`}
                      </span>
                    </div>
                    <div className="ha-hero-metric">
                      <span className="ha-hero-num">
                        {isMemberDispenseOnly ? patientStats.dispenseReady : patientStats.open}
                      </span>
                      <span className="ha-hero-unit">
                        {isMemberDispenseOnly ? "笔待发药确认" : "笔待审核处理"}
                      </span>
                    </div>
                    <div className="ha-hero-substats">
                      <span className="ha-text-amber">
                        {patientStats.byStatus["待核实"] || 0} {isMemberDispenseOnly ? "待中心审核" : "待核实"}
                      </span>
                      <span className="ha-sep-dot">·</span>
                      <span>
                        <strong style={{ color: "var(--ha-text)" }}>{patientStats.byStatus["已满足"] || 0}</strong> 已满足
                      </span>
                      <span className="ha-sep-dot">·</span>
                      <span>满足率 {patientStats.resolveRate}%</span>
                    </div>

                    {isLeadReview && patientStats.byOrg.length > 1 && (
                      <>
                        <div className="ha-hr" />
                        <div className="ha-section-title">
                          <span>按登记机构</span>
                          {patientOrgFilter !== "all" && (
                            <button
                              type="button"
                              className="ha-esc-btn"
                              onClick={() => {
                                setPatientOrgFilter("all");
                                setPatientPage(1);
                              }}
                            >
                              清除
                            </button>
                          )}
                        </div>
                        <div className="ha-cat-list">
                          {patientStats.byOrg.map((o) => {
                            const active = patientOrgFilter === o.orgId;
                            return (
                              <button
                                key={o.orgId}
                                type="button"
                                className={`ha-cat-row ${active ? "is-active" : ""}`}
                                onClick={() => {
                                  setPatientOrgFilter(active ? "all" : o.orgId);
                                  setPatientPage(1);
                                }}
                              >
                                <span className="ha-cat-left">
                                  <span className="ha-cat-name">
                                    {o.orgId === orgId ? `${o.deptName}（本院）` : shortOrgLabel(o.deptName)}
                                  </span>
                                  {o.open > 0 && <span className="ha-cat-warn">{o.open} 待办</span>}
                                </span>
                                <span className="ha-cat-count">{o.total}</span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}

                    <div className="ha-hr" />

                    <div className="ha-section-title">
                      <span>按状态筛选</span>
                      {patientStatusFilter !== "all" && (
                        <button
                          type="button"
                          className="ha-esc-btn"
                          onClick={() => {
                            setPatientStatusFilter("all");
                            setPatientPage(1);
                          }}
                        >
                          清除
                        </button>
                      )}
                    </div>
                    <div className="ha-cat-list">
                      {SHORTAGE_STATUS_ORDER.map((st) => {
                        const cnt = patientStats.byStatus[st] || 0;
                        const zeroCnt = patientStats.zeroByStatus[st] || 0;
                        const active = patientStatusFilter === st;
                        return (
                          <button
                            key={st}
                            type="button"
                            className={`ha-cat-row ${active ? "is-active" : ""}`}
                            onClick={() => {
                              setPatientStatusFilter(active ? "all" : st);
                              setPatientPage(1);
                            }}
                          >
                            <span className="ha-cat-left">
                              <span className="ha-cat-name">{st}</span>
                              {zeroCnt > 0 && <span className="ha-cat-warn">{zeroCnt} 零库存</span>}
                            </span>
                            <span className="ha-cat-count">{cnt}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="ha-hr" />

                    <div className="ha-section-title">
                      <span>缺药归因</span>
                      {patientVerifyFilter !== "all" && (
                        <button
                          type="button"
                          className="ha-esc-btn"
                          onClick={() => {
                            setPatientVerifyFilter("all");
                            setPatientPage(1);
                          }}
                        >
                          清除
                        </button>
                      )}
                    </div>
                    <div className="ha-cat-list">
                      {patientStats.byVerify.map(([vt, cnt]) => {
                        const active = patientVerifyFilter === vt;
                        return (
                          <button
                            key={vt}
                            type="button"
                            className={`ha-cat-row ${active ? "is-active" : ""}`}
                            onClick={() => {
                              setPatientVerifyFilter(active ? "all" : vt);
                              setPatientPage(1);
                            }}
                          >
                            <span className="ha-cat-left">
                              <span className="ha-cat-name">{vt}</span>
                            </span>
                            <span className="ha-cat-count">{cnt}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="ha-inspector-footer">
                    <span>{isMemberDispenseOnly ? "点击列表项查看进度或确认发药" : "点击左侧列表项开始核查审批"}</span>
                    <span className="ha-kbd">⌘K 搜索</span>
                  </div>
                </>
              )}

              {/* ---------- 1B. 患者缺药：选中单据详情与签批（图 2） ---------- */}
              {activeNav === "shortages" && shortageTab === "patient" && selectedReq && (
                <>
                  <div className="ha-inspector-head">
                    <button type="button" className="ha-back-btn" onClick={() => setSelectedReqId(null)}>
                      <LeftOutlined style={{ fontSize: 11 }} />
                      <span>{isLeadReview ? "医共体全部缺药" : "本院患者缺药"}</span>
                    </button>
                  </div>

                  <div className="ha-inspector-body">
                    <div className="ha-detail-title-row">
                      <div className="ha-detail-title">
                        {selectedReq.common_name} {selectedReq.spec}
                      </div>
                      <button
                        type="button"
                        className="ha-doc-pill"
                        onClick={() => onOpenMonograph?.(selectedReq.std_drug_id)}
                      >
                        <FileTextOutlined style={{ fontSize: 11.5 }} />
                        <span>说明书</span>
                      </button>
                    </div>
                    <div className="ha-detail-meta">
                      <span>{selectedReq.dept_name}</span>
                      <span>·</span>
                      <span>
                        {selectedReq.age_group ? `${selectedReq.patient_alias}（${selectedReq.age_group}）` : selectedReq.patient_alias}
                      </span>
                      {selectedReq.storage_mode === "cold_chain" && <span className="ha-chip ha-chip--amber">2-8℃冷链</span>}
                    </div>
                    <div className="ha-detail-meta" style={{ marginTop: 3 }}>
                      <span>{selectedReq.request_no}</span>
                      <span>·</span>
                      <span>期望领药 {selectedReq.expected_date || "尽快"}</span>
                    </div>

                    <div className="ha-detail-kpi-row">
                      <div className="ha-detail-kpi-main">
                        <span className="ha-detail-kpi-num">{selectedReq.requested_qty}</span>
                        <span className="ha-detail-kpi-unit">{selectedReq.requested_unit}需求</span>
                      </div>
                      <div className="ha-detail-kpi-side">
                        <div className={selectedReq.current_stock === 0 ? "ha-text-red" : ""}>
                          {isLeadReview && selectedReq.std_org_id !== orgId ? "登记院现存" : "本院现存"}{" "}
                          <strong>
                            {selectedReq.current_stock == null ? "无快照" : `${selectedReq.current_stock} ${selectedReq.pkg_unit}`}
                          </strong>
                        </div>
                        {isLeadReview && selectedReq.std_org_id !== orgId && (
                          <div style={{ fontSize: 12, color: "var(--ha-blue)", marginTop: 2 }}>
                            中心药房现存{" "}
                            <strong>
                              {selectedReq.lead_stock == null ? "—" : `${selectedReq.lead_stock} ${selectedReq.pkg_unit}`}
                            </strong>
                          </div>
                        )}
                      </div>
                    </div>

                    {canReadCallback && (
                      <div className="ha-subcard-row" style={{ marginTop: 10 }}>
                        <span className="ha-text-muted">患者回电</span>
                        <PatientCallback key={`${boot.actor.account_id}-${selectedReq.id}`} requestId={selectedReq.id} onToast={onToast} />
                      </div>
                    )}

                    {/* 成员卫生院视角：仅查看进度 & 对牵头院已审单据确认发药办结（不可代审） */}
                    {isMemberDispenseOnly ? (
                      selectedReq.status === "已满足" || selectedReq.status === "未解决" ? (
                        <div className="ha-subcard">
                          <div className="ha-subcard-head">
                            <span className="ha-subcard-title">已办结留痕</span>
                            <span className={`ha-chip ${selectedReq.status === "已满足" ? "ha-chip--green" : ""}`}>
                              {selectedReq.status}
                            </span>
                          </div>
                          <div className="ha-subcard-row">
                            <span>核实归因</span>
                            <strong style={{ color: "var(--ha-text)" }}>{selectedReq.verify_type}</strong>
                          </div>
                          <div style={{ marginTop: 10, fontSize: 12.5, lineHeight: 1.55, color: "var(--ha-text-2)" }}>
                            {selectedReq.resolution_note || "已完成院内备药或发药办结。"}
                          </div>
                        </div>
                      ) : selectedReq.status === "处理中" && Boolean(selectedReq.pharmacist_reviewed) ? (
                        <>
                          <div className="ha-subcard">
                            <div className="ha-subcard-head">
                              <span className="ha-subcard-title">中心药房审核结论</span>
                              <span className="ha-chip ha-chip--blue">已审 · 待发药</span>
                            </div>
                            <div className="ha-subcard-row">
                              <span>审核机构</span>
                              <strong style={{ color: "var(--ha-text)" }}>{leadOrgName}中心药房</strong>
                            </div>
                            <div className="ha-subcard-row">
                              <span>核实归因</span>
                              <strong style={{ color: "var(--ha-text)" }}>{selectedReq.verify_type}</strong>
                            </div>
                            {selectedReq.alternative_drug_name && (
                              <div className="ha-subcard-row">
                                <span>备选参考</span>
                                <span style={{ color: "var(--ha-text)" }}>{selectedReq.alternative_drug_name}</span>
                              </div>
                            )}
                            {selectedReq.resolution_note && (
                              <div style={{ marginTop: 8, fontSize: 12.5, lineHeight: 1.5, color: "var(--ha-text-2)" }}>
                                {selectedReq.resolution_note}
                              </div>
                            )}
                          </div>

                          <div className="ha-subcard">
                            <div className="ha-subcard-head">
                              <span className="ha-subcard-title">本院到药发药确认</span>
                            </div>
                            <div style={{ marginTop: 4 }}>
                              <label className="ha-field-label">发药备注（选填）</label>
                              <Input
                                size="small"
                                value={dispenseNote}
                                onChange={(e) => setDispenseNote(e.target.value)}
                                placeholder="如：患者已持处方到本院药房领药"
                              />
                            </div>
                            <label className="ha-confirm-box">
                              <input
                                type="checkbox"
                                checked={dispenseChecked}
                                onChange={(e) => setDispenseChecked(e.target.checked)}
                              />
                              <span>我已核对患者信息与药品，确认本院已完成发药办结</span>
                            </label>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12 }}>
                              <button
                                type="button"
                                className="ha-primary-btn"
                                style={{ flex: 1, height: 34, fontSize: 13 }}
                                disabled={!dispenseChecked || saving}
                                onClick={handleConfirmMemberDispense}
                              >
                                <CheckOutlined style={{ fontSize: 12 }} />
                                <span>{saving ? "提交中…" : "确认发药并同步小程序"}</span>
                              </button>
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="ha-subcard">
                          <div className="ha-subcard-head">
                            <span className="ha-subcard-title">等待牵头医院审核</span>
                            <span className="ha-chip ha-chip--amber">{selectedReq.status}</span>
                          </div>
                          <div style={{ fontSize: 12.5, lineHeight: 1.6, color: "var(--ha-text-2)" }}>
                            该单据已自动汇聚至 <strong>{leadOrgName}中心药房</strong> 缺药审批待办。成员卫生院不可代审；待中心药房核查通过并进入「处理中」后，本院可在此确认发药办结。
                          </div>
                        </div>
                      )
                    ) : isSelectedResolved ? (
                      <div className="ha-subcard">
                        <div className="ha-subcard-head">
                          <span className="ha-subcard-title">已办结留痕</span>
                          <span className="ha-chip ha-chip--green">{selectedReq.status}</span>
                        </div>
                        <div className="ha-subcard-row">
                          <span>核实归因</span>
                          <strong style={{ color: "var(--ha-text)" }}>{selectedReq.verify_type}</strong>
                        </div>
                        <div style={{ marginTop: 10, fontSize: 12.5, lineHeight: 1.55, color: "var(--ha-text-2)" }}>
                          {selectedReq.resolution_note || "已完成院内备药或调拨满足。"}
                        </div>
                        <div style={{ marginTop: 12 }}>
                          <button
                            type="button"
                            className="ha-pill-btn ha-pill-btn--sm"
                            onClick={() => setEditingResolved(true)}
                          >
                            <EditOutlined style={{ fontSize: 12 }} />
                            <span>修改审批结论</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* 子卡 A：药学校验与临床备选 */}
                        <div className="ha-subcard">
                          <div className="ha-subcard-head">
                            <span className="ha-subcard-title">药学校验与备选参考</span>
                            {subLoading && <Spin size="small" />}
                          </div>

                          {subLoading ? (
                            <div className="ha-text-muted" style={{ fontSize: 12 }}>
                              正在核对说明书红线、相互作用与医共体库存…
                            </div>
                          ) : !subCard ? (
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                              <span className="ha-text-amber" style={{ fontSize: 12 }}>
                                {checkResult?.error || "药学校验暂未返回"}
                              </span>
                              <button
                                type="button"
                                className="ha-pill-btn ha-pill-btn--sm"
                                onClick={() => setCheckAttempt((n) => n + 1)}
                              >
                                重试
                              </button>
                            </div>
                          ) : (
                            <>
                              {approvalChecks.length > 0 && (
                                <div className="ha-check-list">
                                  {approvalChecks.map((chk, idx) => (
                                    <div key={idx} className="ha-check-item">
                                      <span className={`ha-check-dot ha-check-dot--${chk.status === "ok" ? "ok" : "warn"}`} />
                                      <span>{chk.label}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {subCard.backup_candidates?.length > 0 && (
                                <div style={{ marginTop: 10 }}>
                                  <div className="ha-subcard-meta" style={{ marginBottom: 4 }}>
                                    同治疗领域备选（仅供医师评估）
                                  </div>
                                  {subCard.backup_candidates.map((cand) => {
                                    const picked = altDrugId === cand.std_drug_id;
                                    return (
                                      <div key={cand.std_drug_id} className={`ha-cand-item ${picked ? "is-picked" : ""}`}>
                                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                                          <button
                                            type="button"
                                            className="ha-link-btn"
                                            style={{ padding: 0, margin: 0, fontSize: 12.5, textAlign: "left" }}
                                            onClick={() => onOpenMonograph?.(cand.std_drug_id)}
                                          >
                                            {cand.common_name}（{cand.spec}）
                                          </button>
                                          <button
                                            type="button"
                                            className={`ha-pill-btn ha-pill-btn--sm ${picked ? "is-active" : ""}`}
                                            style={{ height: 24, padding: "0 9px", fontSize: 11.5 }}
                                            onClick={() => setAltDrugId(picked ? "" : cand.std_drug_id)}
                                          >
                                            {picked ? "已选参考" : "附入参考"}
                                          </button>
                                        </div>
                                        <div className="ha-cell-sub" style={{ marginTop: 3 }}>
                                          {cand.relation} · 本院 {cand.in_hospital_stock}{cand.pkg_unit}
                                          {cand.alliance_backup_org ? ` · ${cand.alliance_backup_org} ${cand.alliance_backup_stock}` : ""}
                                        </div>
                                        {cand.cautions?.length > 0 && (
                                          <div className="ha-text-red" style={{ fontSize: 11.5, marginTop: 4, fontWeight: 400 }}>
                                            {cand.cautions[0]}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </>
                          )}
                        </div>

                        {/* 子卡 B：审批处置表单 */}
                        <div className="ha-subcard">
                          <div className="ha-subcard-head">
                            <span className="ha-subcard-title">核查审批</span>
                            {approvalStamps[selectedReq.id] && (
                              <span className="ha-chip ha-chip--green">{approvalStamps[selectedReq.id].action}</span>
                            )}
                          </div>

                          <div className="ha-form-grid">
                            <div>
                              <label className="ha-field-label">核实归因</label>
                              <Select
                                size="small"
                                style={{ width: "100%" }}
                                value={verifyType}
                                onChange={setVerifyType}
                                options={[
                                  { value: "临时断货", label: "临时断货" },
                                  { value: "院内未配备", label: "院内未配备" },
                                  { value: "规格不符", label: "规格不符" },
                                  { value: "待核实", label: "待核实" },
                                ]}
                              />
                            </div>
                            <div>
                              <label className="ha-field-label">处置状态</label>
                              <Select
                                size="small"
                                style={{ width: "100%" }}
                                value={statusVal}
                                onChange={setStatusVal}
                                options={[
                                  { value: "待核实", label: "待核实" },
                                  { value: "处理中", label: "处理中" },
                                  { value: "已满足", label: "已满足" },
                                  { value: "未解决", label: "未解决" },
                                ]}
                              />
                            </div>
                          </div>

                          {subCard?.same_drug_transfer_sources?.length > 0 && (
                            <div style={{ marginTop: 9 }}>
                              <label className="ha-field-label">拟调出方（选填）</label>
                              <Select
                                size="small"
                                allowClear
                                style={{ width: "100%" }}
                                placeholder="本院自行处置"
                                value={selectedDonorOrg || undefined}
                                onChange={(v) => setSelectedDonorOrg(v || "")}
                                options={subCard.same_drug_transfer_sources.map((src) => ({
                                  value: src.std_org_id,
                                  label: `${src.dept_name}（余 ${src.available_surplus}）`,
                                }))}
                              />
                            </div>
                          )}

                          <div style={{ marginTop: 9 }}>
                            <label className="ha-field-label">给患者的反馈说明</label>
                            <Input
                              size="small"
                              value={resNote}
                              onChange={(e) => setResNote(e.target.value)}
                              placeholder="如：预计明日下午到药，到院后短信通知"
                            />
                          </div>

                          <label className="ha-confirm-box">
                            <input
                              type="checkbox"
                              checked={approveChecked}
                              onChange={(e) => setApproveChecked(e.target.checked)}
                            />
                            <span>我已核对说明书红线与库存校验，确认人工批准执行</span>
                          </label>

                          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12 }}>
                            <button
                              type="button"
                              className="ha-primary-btn"
                              style={{ flex: 1, height: 34, fontSize: 13 }}
                              disabled={!approveChecked || !subCard || subLoading || saving}
                              onClick={handleApproveVerify}
                            >
                              <CheckOutlined style={{ fontSize: 12 }} />
                              <span>{saving ? "提交中…" : "批准并同步小程序"}</span>
                            </button>
                            <button
                              type="button"
                              className="ha-pill-btn ha-pill-btn--sm"
                              disabled={saving}
                              onClick={() => syncFormFromReq(selectedReq)}
                            >
                              重置
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="ha-inspector-footer">
                    <span>点击左侧列表切换单据</span>
                    <button type="button" className="ha-esc-btn" onClick={() => setSelectedReqId(null)}>
                      Esc 返回概览
                    </button>
                  </div>
                </>
              )}

              {/* ---------- 2A. 院内余缺：默认概览 ---------- */}
              {activeNav === "shortages" && shortageTab === "surplus" && !selectedSurplus && (
                <>
                  <div className="ha-overview-body">
                    <div className="ha-overview-head">
                      <span className="ha-overview-label">全部院内余缺</span>
                      <span className="ha-overview-meta">本月台账</span>
                    </div>
                    <div className="ha-hero-metric">
                      <span className="ha-hero-num">{surplusStats.total}</span>
                      <span className="ha-hero-unit">单登记</span>
                    </div>
                    <div className="ha-hero-substats">
                      <span className="ha-text-amber">{surplusStats.shortage} 短缺报缺</span>
                      <span className="ha-sep-dot">·</span>
                      <span>
                        <strong style={{ color: "var(--ha-text)" }}>{surplusStats.overstock}</strong> 积压余量
                      </span>
                    </div>

                    <div className="ha-hr" />

                    <div className="ha-section-title">
                      <span>按类型筛选</span>
                      {surplusTypeFilter !== "all" && (
                        <button type="button" className="ha-esc-btn" onClick={() => setSurplusTypeFilter("all")}>
                          清除
                        </button>
                      )}
                    </div>
                    <div className="ha-cat-list">
                      {[
                        { value: "2", name: "短缺报缺", count: surplusStats.shortage },
                        { value: "1", name: "积压余量", count: surplusStats.overstock },
                      ].map((row) => {
                        const active = surplusTypeFilter === row.value;
                        return (
                          <button
                            key={row.value}
                            type="button"
                            className={`ha-cat-row ${active ? "is-active" : ""}`}
                            onClick={() => {
                              setSurplusTypeFilter(active ? "all" : row.value);
                              setSurplusPage(1);
                            }}
                          >
                            <span className="ha-cat-name">{row.name}</span>
                            <span className="ha-cat-count">{row.count}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="ha-hr" />

                    <div className="ha-section-title">单据状态</div>
                    <div className="ha-cat-list">
                      {["2", "4", "5", "0", "3"].map((code) => {
                        const cnt = surplusStats.byState.get(code) || 0;
                        const active = surplusStateFilter === code;
                        return (
                          <button
                            key={code}
                            type="button"
                            className={`ha-cat-row ${active ? "is-active" : ""}`}
                            onClick={() => {
                              setSurplusStateFilter(active ? "all" : code);
                              setSurplusPage(1);
                            }}
                          >
                            <span className="ha-cat-name">{SURPLUS_STATE_META[code]?.label}</span>
                            <span className="ha-cat-count">{cnt}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="ha-inspector-footer">
                    <span>点击左侧余缺单查看调拨详情</span>
                    <span className="ha-kbd">云药房 2.4</span>
                  </div>
                </>
              )}

              {/* ---------- 2B. 院内余缺：选中单据详情 ---------- */}
              {activeNav === "shortages" && shortageTab === "surplus" && selectedSurplus && (
                <>
                  <div className="ha-inspector-head">
                    <button type="button" className="ha-back-btn" onClick={() => setSelectedSurplusId(null)}>
                      <LeftOutlined style={{ fontSize: 11 }} />
                      <span>全部院内余缺</span>
                    </button>
                  </div>

                  <div className="ha-inspector-body">
                    <div className="ha-detail-title-row">
                      <div className="ha-detail-title">
                        {selectedSurplus.common_name} {selectedSurplus.spec}
                      </div>
                      <button
                        type="button"
                        className="ha-doc-pill"
                        onClick={() => onOpenMonograph?.(selectedSurplus.std_drug_id)}
                      >
                        <FileTextOutlined style={{ fontSize: 11.5 }} />
                        <span>说明书</span>
                      </button>
                    </div>
                    <div className="ha-detail-meta">
                      <span>{selectedSurplus.apply_no}</span>
                      <span className={`ha-chip ${selectedSurplus.document_type === "2" ? "ha-chip--amber" : ""}`}>
                        {selectedSurplus.document_type_label}
                      </span>
                      <span>{SURPLUS_STATE_META[selectedSurplus.state]?.label || selectedSurplus.state_label}</span>
                    </div>

                    <div className="ha-detail-kpi-row">
                      <div className="ha-detail-kpi-main">
                        <span className="ha-detail-kpi-num">{selectedSurplus.report_quantity}</span>
                        <span className="ha-detail-kpi-unit">{selectedSurplus.pkg_unit}上报</span>
                      </div>
                      <div className="ha-detail-kpi-side">
                        <div>
                          本院现存{" "}
                          <strong>
                            {selectedSurplus.current_stock == null
                              ? "—"
                              : `${selectedSurplus.current_stock} ${selectedSurplus.pkg_unit}`}
                          </strong>
                        </div>
                        <div style={{ fontSize: 11.5, color: "var(--ha-text-3)", marginTop: 2 }}>
                          {String(selectedSurplus.r_add_time || "").slice(0, 16)}
                        </div>
                      </div>
                    </div>

                    <div className="ha-subcard">
                      <div className="ha-subcard-head">
                        <span className="ha-subcard-title">批次与效期</span>
                        <span className="ha-subcard-meta">{selectedSurplus.storage_label || "常温"}</span>
                      </div>
                      <div className="ha-subcard-row">
                        <span>批号</span>
                        <strong className="tabular-nums" style={{ color: "var(--ha-text)" }}>
                          {selectedSurplus.batch_no || "—"}
                        </strong>
                      </div>
                      <div className="ha-subcard-row">
                        <span>有效期至</span>
                        <strong className="tabular-nums" style={{ color: "var(--ha-text)" }}>
                          {selectedSurplus.expire_date || "—"}
                        </strong>
                      </div>
                      <div className="ha-subcard-row">
                        <span>联系人</span>
                        <span className="tabular-nums">
                          {selectedSurplus.contact_person || "—"} {selectedSurplus.contact_phone || ""}
                        </span>
                      </div>
                    </div>

                    <div className="ha-subcard">
                      <div className="ha-subcard-head">
                        <span className="ha-subcard-title">省平台调拨进度</span>
                      </div>
                      <div className="ha-mini-stats-3" style={{ marginTop: 0, paddingTop: 0, borderTop: 0 }}>
                        <div>
                          <div className="ha-mini-stat-label">可调余量</div>
                          <div className="ha-mini-stat-val">{selectedSurplus.kdb_quantity}</div>
                        </div>
                        <div>
                          <div className="ha-mini-stat-label">调拨在途</div>
                          <div className="ha-mini-stat-val">{selectedSurplus.dbz_quantity}</div>
                        </div>
                        <div>
                          <div className="ha-mini-stat-label">已调完成</div>
                          <div className="ha-mini-stat-val">{selectedSurplus.ydb_quantity}</div>
                        </div>
                      </div>

                      <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
                        {selectedSurplus.state === "0" && (
                          <button
                            type="button"
                            className="ha-primary-btn"
                            style={{ flex: 1, height: 34, fontSize: 13 }}
                            disabled={busySurplusId === selectedSurplus.id}
                            onClick={() => handleUpdateSurplusState(selectedSurplus, "2")}
                          >
                            立即上报省平台
                          </button>
                        )}
                        {(selectedSurplus.state === "1" || selectedSurplus.state === "2" || selectedSurplus.state === "4") && (
                          <button
                            type="button"
                            className="ha-primary-btn"
                            style={{ flex: 1, height: 34, fontSize: 13 }}
                            disabled={busySurplusId === selectedSurplus.id}
                            onClick={() => handleUpdateSurplusState(selectedSurplus, "5")}
                          >
                            确认办结
                          </button>
                        )}
                        {(selectedSurplus.state === "0" || selectedSurplus.state === "1" || selectedSurplus.state === "2") && (
                          <button
                            type="button"
                            className="ha-pill-btn ha-pill-btn--sm"
                            style={{ height: 34 }}
                            disabled={busySurplusId === selectedSurplus.id}
                            onClick={() => handleUpdateSurplusState(selectedSurplus, "3")}
                          >
                            撤单
                          </button>
                        )}
                        {(selectedSurplus.state === "3" || selectedSurplus.state === "5") && (
                          <button
                            type="button"
                            className="ha-primary-btn"
                            style={{ flex: 1, height: 34, fontSize: 13 }}
                            disabled={busySurplusId === selectedSurplus.id}
                            onClick={() => handleUpdateSurplusState(selectedSurplus, "2")}
                          >
                            重新上报
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="ha-inspector-footer">
                    <span>点击左侧列表切换单据</span>
                    <button type="button" className="ha-esc-btn" onClick={() => setSelectedSurplusId(null)}>
                      Esc 返回概览
                    </button>
                  </div>
                </>
              )}

              {/* ---------- 3A. 智能库管：默认概览（精准复刻图 1 右卡） ---------- */}
              {activeNav === "inventory" && !selectedInv && (
                <>
                  <div className="ha-overview-body">
                    <div className="ha-overview-head">
                      <span className="ha-overview-label">
                        {isSimulated ? `${invSummary?.scenario_label || "情景推演"} +${surgePct}%` : "全部库存"}
                      </span>
                      <span className="ha-overview-meta">在库 {invStats.totalUnits.toLocaleString()} 件</span>
                    </div>

                    <div className="ha-hero-metric">
                      <span className="ha-hero-num">{invStats.total}</span>
                      <span className="ha-hero-unit">种药品</span>
                    </div>

                    <div className="ha-hero-substats">
                      <button
                        type="button"
                        className="ha-esc-btn"
                        style={{ padding: 0, fontSize: 13 }}
                        onClick={() => {
                          setInvRiskFilter(invRiskFilter === "alert" ? "all" : "alert");
                          setInvPage(1);
                        }}
                      >
                        <span className="ha-text-amber">{invStats.alertCount} 低库存</span>
                      </button>
                      <span className="ha-sep-dot">·</span>
                      <button
                        type="button"
                        className="ha-esc-btn"
                        style={{ padding: 0, fontSize: 13 }}
                        onClick={() => {
                          setInvRiskFilter(invRiskFilter === "near_expiry" ? "all" : "near_expiry");
                          setInvPage(1);
                        }}
                      >
                        <strong style={{ color: "var(--ha-text)" }}>{invStats.nearExpiry}</strong> 临期
                      </button>
                      {invStats.restockCount > 0 && (
                        <>
                          <span className="ha-sep-dot">·</span>
                          <button
                            type="button"
                            className="ha-esc-btn"
                            style={{ padding: 0, fontSize: 13 }}
                            onClick={() => {
                              setInvRiskFilter(invRiskFilter === "restock" ? "all" : "restock");
                              setInvPage(1);
                            }}
                          >
                            <strong style={{ color: "var(--ha-text)" }}>{invStats.restockCount}</strong> 需补货
                          </button>
                        </>
                      )}
                    </div>

                    {/* 14 天备药分流分段条（跨院可调 vs 净需采购） */}
                    {invSummary && (
                      <div className="ha-subcard" style={{ marginTop: 14, padding: "11px 13px" }}>
                        <div className="ha-subcard-row" style={{ marginTop: 0 }}>
                          <span style={{ fontWeight: 500, color: "var(--ha-text)" }}>14天建议备药</span>
                          <strong className="tabular-nums" style={{ color: "var(--ha-text)" }}>
                            {invSummary.total_restock_qty > 0 ? `+${invSummary.total_restock_qty} 单位` : "库存充裕"}
                          </strong>
                        </div>
                        {(() => {
                          const total = invSummary.total_restock_qty || 0;
                          const trans = invSummary.total_transfer_cover_qty || 0;
                          const proc = invSummary.total_net_procure_qty || 0;
                          const transPct = total > 0 ? Math.round((trans / total) * 100) : 0;
                          const procPct = total > 0 ? Math.max(0, 100 - transPct) : 0;
                          return (
                            <>
                              <div className="ha-split-bar" aria-label="备药分流比例条">
                                {total <= 0 ? (
                                  <div className="ha-split-seg ha-split-seg--ok" style={{ width: "100%" }} />
                                ) : (
                                  <>
                                    {transPct > 0 && (
                                      <div className="ha-split-seg ha-split-seg--transfer" style={{ width: `${transPct}%` }} />
                                    )}
                                    {procPct > 0 && (
                                      <div className="ha-split-seg ha-split-seg--procure" style={{ width: `${procPct}%` }} />
                                    )}
                                  </>
                                )}
                              </div>
                              <div className="ha-split-legend">
                                <span>
                                  <span className="ha-dot-inline" style={{ background: "var(--ha-blue)" }} />
                                  跨院可调 {trans}
                                </span>
                                <span>
                                  <span className="ha-dot-inline" style={{ background: "var(--ha-amber)" }} />
                                  需采购 {proc}
                                </span>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    )}

                    {/* Top 5 紧缺预警：预计可撑天数微横条图（点柱条直达单品 14 天曲线） */}
                    {invStats.topUrgent.length > 0 && (
                      <>
                        <div className="ha-hr" />
                        <div className="ha-section-title">
                          <span>预计可撑最短 Top 5</span>
                          <span>虚线 14 天</span>
                        </div>
                        <div className="ha-cover-mini-list">
                          {(() => {
                            const maxDays = Math.max(
                              30,
                              ...invStats.topUrgent.map((r) => Math.min(60, Number(r.estimated_cover_days) || 0))
                            );
                            const safePct = Math.min(92, Math.round((14 / maxDays) * 100));
                            return invStats.topUrgent.map((row) => {
                              const days = Number(row.estimated_cover_days) || 0;
                              const barPct = days >= 999 ? 100 : Math.max(4, Math.min(100, Math.round((days / maxDays) * 100)));
                              const barTone =
                                row.risk_level === "high"
                                  ? "is-red"
                                  : row.risk_level === "medium" || days < 14
                                    ? "is-amber"
                                    : "is-blue";
                              return (
                                <button
                                  key={row.id}
                                  type="button"
                                  className="ha-cover-mini-row"
                                  onClick={() => setSelectedInvId(row.id)}
                                >
                                  <div className="ha-hbar-top">
                                    <span className="ha-hbar-name">{row.common_name}</span>
                                    <span
                                      className={`ha-hbar-val tabular-nums ${
                                        row.risk_level === "high"
                                          ? "ha-text-red"
                                          : row.risk_level === "medium" || days < 14
                                            ? "ha-text-amber"
                                            : ""
                                      }`}
                                    >
                                      {days >= 999 ? "充裕" : days <= 0 ? "断货" : `${days} 天`}
                                    </span>
                                  </div>
                                  <div className="ha-cover-mini-track">
                                    <div className={`ha-hbar-fill ${barTone}`} style={{ width: `${barPct}%` }} />
                                    <span className="ha-cover-safe-line" style={{ left: `${safePct}%` }} title="14天安全线" />
                                  </div>
                                </button>
                              );
                            });
                          })()}
                        </div>
                      </>
                    )}

                    <div className="ha-hr" />

                    <div className="ha-section-title">
                      <span>分类</span>
                      {invCategoryFilter !== "all" && (
                        <button
                          type="button"
                          className="ha-esc-btn"
                          onClick={() => {
                            setInvCategoryFilter("all");
                            setInvPage(1);
                          }}
                        >
                          清除
                        </button>
                      )}
                    </div>
                    <div className="ha-cat-list">
                      {invStats.categories.map((cat) => {
                        const active = invCategoryFilter === cat.name;
                        return (
                          <button
                            key={cat.name}
                            type="button"
                            className={`ha-cat-row ${active ? "is-active" : ""}`}
                            onClick={() => {
                              setInvCategoryFilter(active ? "all" : cat.name);
                              setInvPage(1);
                              if (invViewMode === "analytics") setInvViewMode("list");
                            }}
                          >
                            <span className="ha-cat-left">
                              <span className="ha-cat-name">{cat.name}</span>
                              {cat.low > 0 && <span className="ha-cat-warn">{cat.low} 低库存</span>}
                              {cat.low === 0 && cat.near > 0 && <span className="ha-cat-warn">{cat.near} 临期</span>}
                            </span>
                            <span className="ha-cat-count">{cat.total}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="ha-inspector-footer">
                    <span>点击柱条或列表查看 14 天走势</span>
                    <span className="ha-kbd">⌘K 搜索</span>
                  </div>
                </>
              )}

              {/* ---------- 3B. 智能库管：选中药品详情（精准复刻图 2 + 14 天曲线） ---------- */}
              {activeNav === "inventory" && selectedInv && (
                <>
                  <div className="ha-inspector-head">
                    <button type="button" className="ha-back-btn" onClick={() => setSelectedInvId(null)}>
                      <LeftOutlined style={{ fontSize: 11 }} />
                      <span>全部库存</span>
                    </button>
                  </div>

                  <div className="ha-inspector-body">
                    <div className="ha-detail-title-row">
                      <div className="ha-detail-title">
                        {selectedInv.common_name} {selectedInv.spec}
                      </div>
                      <button
                        type="button"
                        className="ha-doc-pill"
                        onClick={() => onOpenMonograph?.(selectedInv.std_drug_id)}
                      >
                        <FileTextOutlined style={{ fontSize: 11.5 }} />
                        <span>说明书</span>
                      </button>
                    </div>
                    <div className="ha-detail-meta">
                      <span>{selectedInv.category_l1}</span>
                      {selectedInv.storage_mode === "cold_chain" && <span className="ha-chip ha-chip--amber">2-8℃冷链</span>}
                      {selectedInv.is_risk_escalated && <span className="ha-chip ha-chip--amber">情景升级</span>}
                      <span>{selectedInv.pkg_spec}</span>
                    </div>

                    <div className="ha-detail-kpi-row">
                      <div className="ha-detail-kpi-main">
                        <span className={`ha-detail-kpi-num ${selectedInv.inventory_num === 0 ? "ha-text-red" : ""}`}>
                          {selectedInv.inventory_num}
                        </span>
                        <span className="ha-detail-kpi-unit">{selectedInv.pkg_unit}可用</span>
                      </div>
                      <div className="ha-detail-kpi-side">
                        <div>
                          {selectedInv.approved_in_transit_qty > 0
                            ? `在途 +${selectedInv.approved_in_transit_qty} ${selectedInv.pkg_unit}`
                            : `预警线 ${selectedInv.threshold_num} ${selectedInv.pkg_unit}`}
                        </div>
                        <div
                          className={
                            selectedInv.risk_level === "high"
                              ? "ha-text-red"
                              : selectedInv.risk_level === "medium"
                                ? "ha-text-amber"
                                : "ha-text-muted"
                          }
                          style={{ fontSize: 12, marginTop: 2 }}
                        >
                          预计可撑 {selectedInv.estimated_cover_days >= 999 ? "充裕" : `${selectedInv.estimated_cover_days} 天`}
                        </div>
                      </div>
                    </div>

                    {/* 子卡 1：14 天耗尽与补货推演曲线（用户确认迁入右侧详情卡） */}
                    <div className="ha-subcard">
                      <div className="ha-subcard-head">
                        <span className="ha-subcard-title">未来 14 天消耗推演</span>
                        <span className="ha-subcard-meta">
                          14天预测 {selectedInv.forecast_14d_qty}{selectedInv.pkg_unit}
                        </span>
                      </div>

                      <ProjectionSparkChart
                        points={selectedInv.projection_14d || []}
                        unit={selectedInv.pkg_unit || "盒"}
                        isDark={isDark}
                      />

                      <div className="ha-mini-stats-3">
                        <div>
                          <div className="ha-mini-stat-label">建议备药</div>
                          <div className="ha-mini-stat-val">
                            {selectedInv.recommended_restock_qty > 0
                              ? `+${selectedInv.recommended_restock_qty}`
                              : "暂无需补"}
                          </div>
                        </div>
                        <div>
                          <div className="ha-mini-stat-label">跨院可调</div>
                          <div className="ha-mini-stat-val">{selectedInv.transfer_cover_qty || 0}</div>
                        </div>
                        <div>
                          <div className="ha-mini-stat-label">需采缺口</div>
                          <div className={`ha-mini-stat-val ${selectedInv.net_procure_qty > 0 ? "ha-text-amber" : ""}`}>
                            {selectedInv.net_procure_qty || 0}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* 子卡 2：当前效期批次卡（复刻图 2 批次卡片样式） */}
                    <div className="ha-subcard">
                      <div className="ha-subcard-head">
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span className="ha-subcard-title tabular-nums">{selectedInv.batch_no || "HIS 默认批次"}</span>
                          {selectedInv.near_expiry && <span className="ha-chip ha-chip--amber">优先消耗</span>}
                        </div>
                        <span className="ha-num-strong">
                          {selectedInv.inventory_num} {selectedInv.pkg_unit}
                        </span>
                      </div>
                      <div className="ha-subcard-row">
                        <span>{selectedInv.storage_label || "常温保存"}</span>
                        <span className="ha-text-muted tabular-nums">近30天耗 {selectedInv.expend_30d}</span>
                      </div>
                      <div className="ha-subcard-row" style={{ marginTop: 10 }}>
                        <span className={selectedInv.near_expiry ? "ha-text-amber tabular-nums" : "ha-text-muted tabular-nums"}>
                          {formatExpiryShort(selectedInv)}（{selectedInv.expire_date || "—"}）
                        </span>
                        <button
                          type="button"
                          className="ha-row-action"
                          style={{ background: "var(--ha-surface)" }}
                          onClick={() => openSurplusModalFromInventory(selectedInv)}
                        >
                          {selectedInv.risk_level === "high" || selectedInv.risk_level === "medium" ? "报缺" : "报余"}
                        </button>
                      </div>
                    </div>

                    {/* 子卡 3：跨院调出推荐（存在时显示） */}
                    {selectedInv.suggested_donor_org && (
                      <div className="ha-subcard">
                        <div className="ha-subcard-head">
                          <span className="ha-subcard-title">推荐跨院调出源</span>
                          <span className="ha-chip ha-chip--blue">可调 {selectedInv.transfer_cover_qty}</span>
                        </div>
                        <div className="ha-subcard-row" style={{ marginTop: 2 }}>
                          <span style={{ color: "var(--ha-text)" }}>{selectedInv.suggested_donor_org}</span>
                          <button
                            type="button"
                            className="ha-row-action"
                            style={{ background: "var(--ha-surface)" }}
                            onClick={() => openSurplusModalFromInventory(selectedInv)}
                          >
                            登记调剂
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="ha-inspector-footer">
                    <span>点击左侧药品切换曲线</span>
                    <button type="button" className="ha-esc-btn" onClick={() => setSelectedInvId(null)}>
                      Esc 返回概览
                    </button>
                  </div>
                </>
              )}
            </aside>
          </div>
        )}
      </main>

      {/* ==================== ⌘K 快速搜索弹窗 ==================== */}
      <Modal
        open={quickSearchOpen}
        footer={null}
        closable={false}
        width={520}
        onCancel={() => setQuickSearchOpen(false)}
        styles={{ body: { padding: "14px 16px 12px" } }}
      >
        <Input
          ref={quickInputRef}
          size="large"
          variant="borderless"
          prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
          placeholder="搜索患者缺药单、院内余缺或医院库存药品…"
          value={quickSearchQuery}
          onChange={(e) => setQuickSearchQuery(e.target.value)}
          onPressEnter={() => {
            if (quickMatches[0]) quickMatches[0].onPick();
          }}
        />
        <div style={{ height: 1, background: token.colorBorderSecondary, margin: "6px -16px 10px" }} />
        <div className={isDark ? "ha-dark-pop" : ""} style={{ maxHeight: 320, overflowY: "auto" }}>
          {quickMatches.length === 0 ? (
            <div style={{ padding: "24px 0", textAlign: "center", color: token.colorTextTertiary, fontSize: 13 }}>
              没有匹配的药品或单据
            </div>
          ) : (
            quickMatches.map((m) => (
              <button key={m.key} type="button" className="ha-quick-item" onClick={m.onPick}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: token.colorText }}>{m.title}</div>
                  <div style={{ fontSize: 12, color: token.colorTextTertiary, marginTop: 2 }}>{m.meta}</div>
                </div>
                <Tag variant="filled" style={{ marginInlineEnd: 0, flexShrink: 0 }}>
                  {m.kind}
                </Tag>
              </button>
            ))
          )}
        </div>
      </Modal>

      {/* ==================== 院内余缺药品登记弹窗（云药房 2.4） ==================== */}
      <Modal
        open={surplusModalOpen}
        title="院内余缺药品登记（云药房 2.4）"
        width={560}
        onCancel={() => setSurplusModalOpen(false)}
        onOk={handleSubmitSurplus}
        okText={surplusForm.state === "0" ? "保存待提交草稿" : "提交并上报省平台"}
        cancelText="取消"
        confirmLoading={surplusSubmitting}
        okButtonProps={{
          disabled: reportingSurplus && !(surplusForm.report_quantity > 0 && surplusForm.report_quantity <= surplusLimit),
        }}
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
                onClick={() => onOpenMonograph?.(selectedModalDrug.std_drug_id)}
              >
                查说明书
              </Button>
            </Flex>
          )}

          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item
                label={surplusForm.document_type === "2" ? "短缺上报数量" : "可调积压数量"}
                extra={
                  reportingSurplus && selectedModalDrug
                    ? `本批次可登记 ${selectedModalDrug.reportable_surplus_qty ?? 0} ${selectedModalDrug.pkg_unit}`
                    : null
                }
                required
                style={{ marginBottom: 14 }}
              >
                <Space.Compact style={{ width: "100%" }}>
                  <InputNumber
                    min={1}
                    max={reportingSurplus && surplusLimit > 0 ? surplusLimit : 10000}
                    disabled={reportingSurplus && !surplusLimit}
                    precision={0}
                    style={{ width: "100%" }}
                    value={surplusForm.report_quantity}
                    onChange={(v) => setSurplusForm((prev) => ({ ...prev, report_quantity: v }))}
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
              <Form.Item label="药品批号" required={surplusForm.document_type === "1"} style={{ marginBottom: 14 }}>
                <Input
                  placeholder={reportingSurplus ? "由本院库存带出" : "选填，默认带出 HIS 最近批号"}
                  readOnly={reportingSurplus}
                  value={surplusForm.batch_no}
                  onChange={(e) => setSurplusForm((prev) => ({ ...prev, batch_no: e.target.value }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item label="有效期至" required={surplusForm.document_type === "1"} style={{ marginBottom: 14 }}>
                <Input
                  type="date"
                  readOnly={reportingSurplus}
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
    </div>
  );
}
