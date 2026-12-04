import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, Col, Flex, Row, Select, Space, Statistic, Tag, Tooltip, Typography, theme } from "antd";
import {
  BankOutlined,
  BarcodeOutlined,
  CameraOutlined,
  CheckOutlined,
  CloseOutlined,
  EllipsisOutlined,
  FileTextOutlined,
  LeftOutlined,
  MedicineBoxOutlined,
  MinusOutlined,
  MoonOutlined,
  PictureOutlined,
  PlusOutlined,
  RightOutlined,
  SearchOutlined,
  SunOutlined,
  UploadOutlined,
  ZoomInOutlined,
} from "@ant-design/icons";
import { api } from "../api";
import OneCodePortalScreen from "./miniapp/OneCodePortalScreen";
import AiPharmacistScreen from "./miniapp/AiPharmacistScreen";
import AiCameraScreen from "./miniapp/AiCameraScreen";
import PrescriptionParseSheet from "./miniapp/PrescriptionParseSheet";
import "./miniapp.css";

const { Text, Title } = Typography;

const MAX_DRUGS = 5;
const MAX_EVIDENCE = 3;
const PICKUP_METHODS = [
  { value: "村卫生室取药", label: "村卫生室取药" },
  { value: "乡镇卫生院取药", label: "乡镇卫生院取药" },
  { value: "邮寄上门", label: "邮寄上门" },
];
const DEMO_EVIDENCE_PRESETS = [
  { kind: "处方单", name: "门诊处方笺（演示）.svg", url: "/api/miniapp/evidence/demo/rx" },
  { kind: "医生诊断", name: "疾病诊断证明（演示）.svg", url: "/api/miniapp/evidence/demo/diagnosis" },
  { kind: "病历资料", name: "门急诊病历摘要（演示）.svg", url: "/api/miniapp/evidence/demo/record" },
];
const SIMULATE_STAGE_ACTIONS = [
  { stage: "submitted", label: "1. 待牵头单位审核", tag: "待核实" },
  { stage: "lead_approved_transfer", label: "2A. 审核通过 · 医共体调拨出库", tag: "医共体可供" },
  { stage: "lead_approved_procure", label: "2B. 审核通过 · 招采子系统采购", tag: "转招采补货" },
  { stage: "grassroots_in_stock", label: "3. 基层端已调拨入库", tag: "村医同步可见" },
  { stage: "ready_notify", label: "4. 已通知取药 / 邮寄送达", tag: "闭环办结" },
  { stage: "rejected", label: "审核不通过（结束）", tag: "驳回", danger: true },
];
const CONTACT_CACHE_KEY = "dsh-miniapp-contact-map";
const PHONE_SHELL_WIDTH = 414;
const PHONE_SHELL_HEIGHT = 868;
const VALID_VIEWS = new Set(["portal", "ai_home", "ai_drug", "register", "progress", "camera"]);

function initialPhoneView() {
  try {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab && VALID_VIEWS.has(tab)) return tab;
  } catch {
    // 忽略受限 URL 解析环境
  }
  return "portal";
}

function computePhoneScale() {
  if (typeof window === "undefined") return 0.82;
  if (window.innerWidth <= 460) return 1;
  const availH = Math.max(520, window.innerHeight - 94);
  const availW = Math.max(300, window.innerWidth - 36);
  const byHeight = availH / PHONE_SHELL_HEIGHT;
  const byWidth = availW / PHONE_SHELL_WIDTH;
  return Math.max(0.64, Math.min(0.84, byHeight, byWidth));
}

function maskPhone(raw) {
  const clean = String(raw || "").trim();
  if (/^1\d{10}$/.test(clean)) {
    return `${clean.slice(0, 3)}****${clean.slice(7)}`;
  }
  return clean;
}

function isValidContact(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return false;
  return /^1[3-9][0-9]{9}$/.test(clean);
}

function readContactCache() {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(CONTACT_CACHE_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeContactCache(nextMap) {
  try {
    window.sessionStorage.setItem(CONTACT_CACHE_KEY, JSON.stringify(nextMap));
  } catch {
    // 忽略存储限制
  }
}

const DEMO_PATHS = [
  {
    key: "rx_tongji",
    action: "rx_shortage",
    orgId: "hf_lead",
    rxSample: "tongji_peds",
    title: "拍同济医院外院处方 → 勾选缺药登记（鹤峰中心医院）",
    desc: "模拟患者在外院开方后回乡镇购药，拍处方自动解析 3 个药品并勾选缺货项带入登记单。",
  },
  {
    key: "ai_selected_drug",
    action: "ai_drug",
    orgId: "tc_lead",
    targetDrugId: "YP-1012",
    title: "选药后问 AI 数智人药师（格华止XR 二甲双胍缓释片）",
    desc: "从缺药药品卡片或办理进度直入附图 4 选药咨询态，查说明书、用法用量与漏服处理。",
  },
  {
    key: "insulin_barcode",
    action: "barcode_shortage",
    orgId: "hf_rm",
    mode: "barcode",
    title: "扫 69 码登记「诺和灵 30R 胰岛素」→ 容美镇中心卫生院",
    desc: "提交后医院药师端待办 +1，展示医院端冷链储运核查与牵头院余量调剂。",
  },
  {
    key: "ai_general",
    action: "ai_home",
    orgId: "tc_lead",
    title: "AI 数智人药师通用入口（备查演示 · 通城县人民医院）",
    desc: "按需单独展示通用问药入口、四种识药方式、用药科普与 DDI 相互作用核查。",
  },
];

function formatDrugTitle(drug) {
  if (!drug) return "";
  return drug.trade_name ? `${drug.trade_name} · ${drug.common_name}` : drug.common_name;
}

function statusPillClass(status) {
  if (status === "已满足") return "ma-status-pill is-done";
  if (status === "处理中") return "ma-status-pill is-processing";
  if (status === "未解决") return "ma-status-pill is-closed";
  return "ma-status-pill is-pending";
}

function receiptDisplayTime(req) {
  return String(req?.submitted_at || req?.created_at || "");
}

// 同一轮表单提交会按序写入 1–5 条缺药单，按真实提交时间倒序将 15 秒内的连续提交归为同一批次展示
function groupReceiptsByBatch(items) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const sorted = [...items].sort((a, b) =>
    receiptDisplayTime(b).localeCompare(receiptDisplayTime(a))
  );
  const batches = [];
  for (const req of sorted) {
    const raw = receiptDisplayTime(req);
    const ts = Date.parse(raw.replace(" ", "T"));
    const minuteKey = raw.slice(0, 16);
    const last = batches[batches.length - 1];
    const sameBatch =
      last &&
      last.items.length < MAX_DRUGS &&
      (Number.isFinite(ts) && Number.isFinite(last.lastTs)
        ? Math.abs(last.lastTs - ts) <= 15000
        : last.minuteKey === minuteKey);
    if (sameBatch) {
      last.items.push(req);
      if (Number.isFinite(ts)) last.lastTs = ts;
    } else {
      batches.push({
        key: `${raw}-${req.id}`,
        minuteKey,
        lastTs: ts,
        timeLabel: minuteKey ? minuteKey.replaceAll("-", ".") : "刚刚提交",
        items: [req],
      });
    }
  }
  return batches;
}

function currentClockText() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function StatusBarIcons({ light = false }) {
  return (
    <span className={`ma-status-icons ${light ? "is-light" : ""}`} aria-hidden="true">
      <svg width="16" height="11" viewBox="0 0 16 11" fill="currentColor">
        <rect x="0" y="7" width="2.6" height="4" rx="0.8" />
        <rect x="4.2" y="5" width="2.6" height="6" rx="0.8" />
        <rect x="8.4" y="2.8" width="2.6" height="8.2" rx="0.8" />
        <rect x="12.6" y="0.5" width="2.6" height="10.5" rx="0.8" />
      </svg>
      <svg width="15" height="11" viewBox="0 0 16 12" fill="none">
        <path d="M1.4 4.2C5.1 1 10.9 1 14.6 4.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M3.9 7C6.2 5 9.8 5 12.1 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="8" cy="10" r="1.4" fill="currentColor" />
      </svg>
      <span className="ma-battery">
        <span className="ma-battery-body">100</span>
        <span className="ma-battery-cap" />
      </span>
    </span>
  );
}

function WxTargetIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="8" r="2.3" fill="currentColor" />
    </svg>
  );
}

export default function MiniappView({
  orgs,
  onOpenMonograph,
  onGoHospital,
  onGoCommission,
  isDark,
  onToggleTheme,
  onToast,
  refreshKey,
  onDataChanged,
  serviceMode = "all",
  peerUrls = null,
}) {
  const { token } = theme.useToken();

  const [clock, setClock] = useState(currentClockText);
  const [phoneScale, setPhoneScale] = useState(computePhoneScale);
  const [selectedOrg, setSelectedOrg] = useState("tc_lead");
  const [phoneView, setPhoneView] = useState(initialPhoneView);
  const [aiDrugReturnView, setAiDrugReturnView] = useState("ai_home");
  const [aiHomeReturnView, setAiHomeReturnView] = useState("portal");
  const [addMethodSheetOpen, setAddMethodSheetOpen] = useState(false);
  const [cameraConfig, setCameraConfig] = useState({
    mode: "rx",
    purpose: "shortage",
    returnView: "register",
    rxSample: "tongji_peds",
    replaceList: false,
  });
  const [drugSheetOpen, setDrugSheetOpen] = useState(false);
  const [drugSheetPurpose, setDrugSheetPurpose] = useState("shortage"); // "shortage" | "consult"
  const [orgSheetOpen, setOrgSheetOpen] = useState(false);
  const [rxSheetOpen, setRxSheetOpen] = useState(false);
  const [rxSheetMode, setRxSheetMode] = useState("shortage"); // "shortage" | "consult"
  const [rxInitialSample, setRxInitialSample] = useState("tongji_peds");
  const [rxInitialFilename, setRxInitialFilename] = useState("");

  const [allDrugs, setAllDrugs] = useState([]);
  const [consultDrug, setConsultDrug] = useState(null);
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [drugResults, setDrugResults] = useState([]);
  const [loadingDrugs, setLoadingDrugs] = useState(false);

  const [selectedDrugs, setSelectedDrugs] = useState([]);
  const [recognizingMode, setRecognizingMode] = useState(null);

  const [patientAlias, setPatientAlias] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactByReqNo, setContactByReqNo] = useState(readContactCache);
  const [expectedDate, setExpectedDate] = useState("");
  const [pickupMethod, setPickupMethod] = useState("乡镇卫生院取药");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [evidenceFiles, setEvidenceFiles] = useState([]);
  const [uploadingEvidence, setUploadingEvidence] = useState(false);
  const [previewEvidence, setPreviewEvidence] = useState(null);
  const [simTargetReqId, setSimTargetReqId] = useState("");
  const [simulatingStage, setSimulatingStage] = useState("");
  const evidenceInputRef = useRef(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const confirmedDrugs = useRef([]);
  const [submissionNotice, setSubmissionNotice] = useState("");

  const [progress, setProgress] = useState(null);
  const [innerToast, setInnerToast] = useState("");
  const [elderlyMode, setElderlyMode] = useState(false);
  const [zoomDrug, setZoomDrug] = useState(null);
  const toastTimerRef = useRef(null);
  const mountedRef = useRef(true);

  const resolveFullDrug = (item) => {
    if (!item) return null;
    const matched = allDrugs.find((d) => d.std_drug_id === item.std_drug_id);
    const merged = matched
      ? {
          ...matched,
          ...item,
          indication_short: item.indication_short || matched.indication_short,
          dosage_short: item.dosage_short || matched.dosage_short,
          storage_note: item.storage_note || matched.storage_note,
          storage_mode: item.storage_mode || matched.storage_mode,
          license_info: item.license_info || matched.license_info,
          manufacturer: item.manufacturer || matched.manufacturer,
          spec: item.spec || matched.spec,
          pkg_spec: item.pkg_spec || matched.pkg_spec,
          image_url: item.image_url || matched.image_url,
          is_essential_drug: item.is_essential_drug ?? matched.is_essential_drug,
        }
      : item;
    return {
      ...merged,
      is_cold_chain: merged.storage_mode === "cold_chain" || Boolean(merged.cold_chain),
    };
  };

  const receiptReady = progress?.org === selectedOrg;
  const myRequests = receiptReady ? progress.items : [];
  const receiptBatches = useMemo(() => groupReceiptsByBatch(myRequests), [myRequests]);
  const pendingCount = myRequests.filter((r) => ["待核实", "处理中"].includes(r.status)).length;
  const activeSimRequest = useMemo(
    () => myRequests.find((r) => r.id === simTargetReqId) || myRequests[0] || null,
    [myRequests, simTargetReqId]
  );

  const currentOrgObj = useMemo(
    () => orgs.find((o) => o.std_org_id === selectedOrg) || orgs[0] || null,
    [orgs, selectedOrg]
  );

  const groupedOrgs = useMemo(() => {
    const groups = [];
    const map = new Map();
    for (const org of orgs) {
      const key = org.ygt_name || "医共体单位";
      if (!map.has(key)) {
        const group = { name: key, items: [] };
        map.set(key, group);
        groups.push(group);
      }
      map.get(key).items.push(org);
    }
    return groups;
  }, [orgs]);

  const showInnerToast = (msg) => {
    setInnerToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setInnerToast("");
    }, 2400);
  };

  useEffect(() => {
    mountedRef.current = true;
    const timer = setInterval(() => setClock(currentClockText()), 30000);
    const onResize = () => setPhoneScale(computePhoneScale());
    window.addEventListener("resize", onResize);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
      window.removeEventListener("resize", onResize);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let active = true;
    api
      .drugs("")
      .then((res) => {
        if (!active) return;
        const list = res.items || [];
        setAllDrugs(list);
        setDrugResults(list);
        setConsultDrug((prev) => prev || list.find((d) => d.std_drug_id === "YP-1012") || list[0] || null);
      })
      .catch(() => {
        if (active) {
          setAllDrugs([]);
          setDrugResults([]);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingDrugs(true);
    api
      .drugs(searchQuery)
      .then((res) => active && setDrugResults(res.items || []))
      .catch(() => active && setDrugResults([]))
      .finally(() => active && setLoadingDrugs(false));
    return () => {
      active = false;
    };
  }, [searchQuery]);

  useEffect(() => {
    let active = true;
    api
      .patientProgress(selectedOrg)
      .then((res) => active && setProgress({ org: selectedOrg, items: res.items || [] }))
      .catch((e) => active && onToast?.(e.message, "error"));
    return () => {
      active = false;
    };
  }, [selectedOrg, refreshKey]);

  useEffect(() => {
    if (!zoomDrug && !addMethodSheetOpen && !drugSheetOpen && !orgSheetOpen && !rxSheetOpen && phoneView !== "camera") {
      return;
    }
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (zoomDrug) {
          setZoomDrug(null);
          return;
        }
        setAddMethodSheetOpen(false);
        setDrugSheetOpen(false);
        setOrgSheetOpen(false);
        setRxSheetOpen(false);
        if (phoneView === "camera") {
          setPhoneView(cameraConfig.returnView || "register");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomDrug, addMethodSheetOpen, drugSheetOpen, orgSheetOpen, rxSheetOpen, phoneView, cameraConfig.returnView]);

  const openAiDrugConsult = (drug, returnTo = "ai_home") => {
    if (drug) setConsultDrug(drug);
    setAiDrugReturnView(returnTo);
    setPhoneView("ai_drug");
  };

  const openAiHome = (returnTo = "portal") => {
    setAiHomeReturnView(returnTo);
    setPhoneView("ai_home");
  };

  const openCamera = ({
    mode = "rx",
    purpose = "shortage",
    returnView = "register",
    rxSample = "tongji_peds",
    replaceList = false,
  } = {}) => {
    if (purpose === "shortage" && !replaceList && selectedDrugs.length >= MAX_DRUGS) {
      showInnerToast(`单次最多添加 ${MAX_DRUGS} 个药品`);
      return;
    }
    setAddMethodSheetOpen(false);
    setDrugSheetOpen(false);
    setRxSheetOpen(false);
    setOrgSheetOpen(false);
    setCameraConfig({ mode, purpose, returnView, rxSample, replaceList });
    setPhoneView("camera");
  };

  const handleOpenAddMethodSheet = () => {
    if (selectedDrugs.length >= MAX_DRUGS) {
      showInnerToast(`最多可添加 ${MAX_DRUGS} 个药品`);
      return;
    }
    setAddMethodSheetOpen(true);
  };

  const addDrugEntry = (drug, { sourceChannel, qty = 1, recNote = "", rxSig = "", closeSheet = true } = {}) => {
    if (!drug) return false;
    const exists = selectedDrugs.some((item) => item.drug.std_drug_id === drug.std_drug_id);
    if (exists) {
      showInnerToast(`「${drug.common_name}」已在登记清单中`);
      if (closeSheet) setDrugSheetOpen(false);
      return false;
    }
    if (selectedDrugs.length >= MAX_DRUGS) {
      showInnerToast(`单次最多添加 ${MAX_DRUGS} 个药品`);
      return false;
    }
    if (!selectedDrugs.length) {
      confirmedDrugs.current = [];
      setSubmissionNotice("");
    }
    const nextEntry = {
      requestId: crypto.randomUUID(),
      drug,
      qty: Math.max(1, Math.min(20, Number(qty || 1))),
      sourceChannel: sourceChannel || "搜索选药",
      recNote,
      rxSig,
    };
    setSelectedDrugs((prev) => [...prev, nextEntry]);
    if (closeSheet) setDrugSheetOpen(false);
    return true;
  };

  const handleRecognize = async (
    mode,
    { replaceList = false, forConsult = false, consultReturnTo = "ai_home" } = {}
  ) => {
    if (!forConsult && !replaceList && selectedDrugs.length >= MAX_DRUGS) {
      showInnerToast(`单次最多添加 ${MAX_DRUGS} 个药品`);
      return;
    }
    setRecognizingMode(mode);
    try {
      const res = await api.miniappRecognize(mode);
      if (!mountedRef.current) return;
      if (forConsult) {
        setDrugSheetOpen(false);
        openAiDrugConsult(res.drug, consultReturnTo);
        showInnerToast(`已识别：${formatDrugTitle(res.drug)}`);
        return;
      }
      if (replaceList) {
        setSelectedDrugs([
          {
            requestId: crypto.randomUUID(),
            drug: res.drug,
            qty: 1,
            sourceChannel: res.source_channel,
            recNote: res.recognition_note,
          },
        ]);
        setDrugSheetOpen(false);
        showInnerToast(`已识别：${formatDrugTitle(res.drug)}`);
      } else {
        const added = addDrugEntry(res.drug, {
          sourceChannel: res.source_channel,
          recNote: res.recognition_note,
          closeSheet: true,
        });
        if (added) showInnerToast(`已识别：${formatDrugTitle(res.drug)}`);
      }
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      if (mountedRef.current) setRecognizingMode(null);
    }
  };

  const handleCameraRecognized = async (result) => {
    const returnView = cameraConfig.returnView || "register";
    const isConsult = cameraConfig.purpose === "consult";
    if (result?.kind === "rx") {
      setRxSheetMode(isConsult ? "consult" : "shortage");
      setRxInitialSample(result.sample || "tongji_peds");
      setRxInitialFilename(result.filename || "");
      setPhoneView(returnView);
      setRxSheetOpen(true);
      return;
    }
    if (result?.kind === "drug") {
      const targetView = isConsult ? "ai_drug" : returnView;
      const nextReturn = returnView === "ai_drug" ? aiDrugReturnView : "ai_home";
      setPhoneView(targetView);
      await handleRecognize(result.recognizeMode || "box_ocr", {
        forConsult: isConsult,
        consultReturnTo: nextReturn,
        replaceList: Boolean(cameraConfig.replaceList),
      });
    }
  };

  const handleConfirmPrescriptionShortage = ({ items, sourceChannel }) => {
    if (!items?.length) return;
    setSelectedDrugs((prev) => {
      const existing = new Set(prev.map((x) => x.drug.std_drug_id));
      const next = [...prev];
      for (const entry of items) {
        if (next.length >= MAX_DRUGS) break;
        if (existing.has(entry.drug.std_drug_id)) continue;
        existing.add(entry.drug.std_drug_id);
        next.push({
          requestId: crypto.randomUUID(),
          drug: entry.drug,
          qty: Math.max(1, Math.min(20, Number(entry.qty || 1))),
          sourceChannel: sourceChannel || "拍处方解析",
          recNote: entry.sig || "",
          rxSig: entry.sig || "",
        });
      }
      return next;
    });
    setEvidenceFiles((prev) => {
      if (prev.length >= MAX_EVIDENCE || prev.some((e) => e.url === "/api/miniapp/evidence/demo/rx")) {
        return prev;
      }
      return [
        ...prev,
        {
          id: `rx-${Date.now()}`,
          kind: "处方单",
          name: "拍处方识别原图（演示）.svg",
          url: "/api/miniapp/evidence/demo/rx",
        },
      ];
    });
    setRxSheetOpen(false);
    setDrugSheetOpen(false);
    setPhoneView("register");
    showInnerToast(`已从处方带入 ${items.length} 个药品并附带处方凭证`);
  };

  const handleAddDemoEvidence = (preset) => {
    setEvidenceFiles((prev) => {
      if (prev.length >= MAX_EVIDENCE) {
        showInnerToast(`最多上传 ${MAX_EVIDENCE} 张审核依据`);
        return prev;
      }
      if (prev.some((e) => e.url === preset.url)) {
        showInnerToast(`已添加${preset.kind}`);
        return prev;
      }
      return [...prev, { id: `demo-${Date.now()}-${prev.length}`, ...preset }];
    });
  };

  const handleEvidenceFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (evidenceFiles.length >= MAX_EVIDENCE) {
      showInnerToast(`最多上传 ${MAX_EVIDENCE} 张审核依据`);
      return;
    }
    setUploadingEvidence(true);
    try {
      const uploaded = await api.uploadMiniappEvidence(file, "处方单");
      if (uploaded) {
        setEvidenceFiles((prev) => [...prev.slice(0, MAX_EVIDENCE - 1), uploaded]);
        showInnerToast("审核依据已上传");
      }
    } catch (err) {
      showInnerToast(err.message || "图片上传失败");
    } finally {
      setUploadingEvidence(false);
    }
  };

  const handleSimulateStage = async (stage) => {
    if (!activeSimRequest) {
      showInnerToast("请先提交一笔缺药登记，再模拟状态回传");
      return;
    }
    setSimulatingStage(stage);
    try {
      const res = await api.simulateShortageStage(activeSimRequest.id, stage);
      if (res?.item) {
        setProgress((prev) => {
          if (!prev || prev.org !== selectedOrg) return prev;
          return {
            ...prev,
            items: prev.items.map((it) => (it.id === res.item.id ? res.item : it)),
          };
        });
        setPhoneView("progress");
        const act = SIMULATE_STAGE_ACTIONS.find((a) => a.stage === stage);
        onToast?.(`已模拟回传：${res.item.common_name} → ${act?.label || stage}`, "success");
        onDataChanged?.();
      }
    } catch (err) {
      onToast?.(err.message || "状态模拟回传失败", "error");
    } finally {
      setSimulatingStage("");
    }
  };

  const handleQuickDemoSubmit = async () => {
    if (submittingRef.current || !selectedOrg) return;
    const targetDrug = allDrugs.find((d) => d.std_drug_id === "YP-1001") || allDrugs[0];
    if (!targetDrug) return;
    setSubmitting(true);
    submittingRef.current = true;
    try {
      const { item } = await api.submitShortage({
        std_org_id: selectedOrg,
        std_drug_id: targetDrug.std_drug_id,
        patient_alias: "张**",
        source_channel: "拍处方解析",
        requested_qty: 1,
        expected_date: "2026-11-30",
        contact_phone: "13800138000",
        pickup_method: "村卫生室取药",
        delivery_address: "城北村卫生室",
        evidence_files: [DEMO_EVIDENCE_PRESETS[0]],
        client_request_id: crypto.randomUUID(),
      });
      setSimTargetReqId(item.id);
      setPhoneView("progress");
      onToast?.(`已生成演示缺药单 ${item.request_no}，可点击下方状态按钮切换流转进度。`, "success");
      onDataChanged?.();
    } catch (err) {
      onToast?.(err.message || "快速提交失败", "error");
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleJumpToShortageWithDrug = (drug, extra = {}) => {
    if (!drug) return;
    setRxSheetOpen(false);
    setDrugSheetOpen(false);
    setPhoneView("register");
    const added = addDrugEntry(drug, {
      sourceChannel: extra.sourceChannel || "搜索选药",
      qty: extra.qty || 1,
      rxSig: extra.sig || "",
      briefCard: extra.briefCard || null,
      closeSheet: true,
    });
    if (added) {
      showInnerToast(`已带入「${drug.common_name}」，补充联系方式即可提交`);
    }
  };

  const handleApplyDemoPath = async (demo) => {
    if (submittingRef.current) return;
    confirmedDrugs.current = [];
    setSubmissionNotice("");
    if (demo.orgId) setSelectedOrg(demo.orgId);
    setOrgSheetOpen(false);
    setDrugSheetOpen(false);
    setRxSheetOpen(false);

    if (demo.action === "rx_shortage") {
      openCamera({
        mode: "rx",
        purpose: "shortage",
        returnView: "register",
        rxSample: demo.rxSample || "tongji_peds",
      });
      return;
    }

    if (demo.action === "ai_home") {
      openAiHome("portal");
      return;
    }

    if (demo.action === "ai_drug") {
      const target =
        allDrugs.find((d) => d.std_drug_id === demo.targetDrugId) || consultDrug || allDrugs[0];
      openAiDrugConsult(target, "register");
      return;
    }

    if (demo.action === "barcode_shortage") {
      openCamera({
        mode: demo.mode || "barcode",
        purpose: "shortage",
        returnView: "register",
        replaceList: true,
      });
    }
  };

  const handleRemoveDrug = (drugId) => {
    setSelectedDrugs((prev) => prev.filter((item) => item.drug.std_drug_id !== drugId));
  };

  const handleAdjustQty = (drugId, delta) => {
    setSelectedDrugs((prev) =>
      prev.map((item) => {
        if (item.drug.std_drug_id !== drugId) return item;
        const next = Math.max(1, Math.min(20, item.qty + delta));
        return { ...item, qty: next };
      })
    );
  };

  const formReady = Boolean(
    selectedOrg &&
      patientAlias.trim() &&
      isValidContact(contactPhone) &&
      expectedDate &&
      (pickupMethod !== "邮寄上门" || deliveryAddress.trim()) &&
      selectedDrugs.length > 0 &&
      receiptReady
  );

  const handleSubmit = async (e) => {
    e?.preventDefault();
    if (submittingRef.current) return;
    if (!selectedOrg) {
      showInnerToast("未获取到就诊医院，请返回上一页重新进入");
      return;
    }
    if (!patientAlias.trim()) {
      showInnerToast("请填写患者姓名");
      return;
    }
    if (!contactPhone.trim()) {
      showInnerToast("请填写联系号码");
      return;
    }
    if (!isValidContact(contactPhone)) {
      showInnerToast("请填写正确的联系号码（如 11 位手机号）");
      return;
    }
    if (!expectedDate) {
      showInnerToast("请选择期望领药日期");
      return;
    }
    if (pickupMethod === "邮寄上门" && !deliveryAddress.trim()) {
      showInnerToast("请填写邮寄收货地址");
      return;
    }
    if (selectedDrugs.length === 0) {
      showInnerToast("请先添加缺药药品");
      setAddMethodSheetOpen(true);
      return;
    }
    if (!receiptReady) {
      showInnerToast("正在同步本院登记状态，请稍候");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setSubmissionNotice("");
    const createdItems = [];
    const maskedPhone = maskPhone(contactPhone);
    try {
      for (const entry of selectedDrugs) {
        const payload = {
          std_org_id: selectedOrg,
          std_drug_id: entry.drug.std_drug_id,
          patient_alias: patientAlias.trim(),
          source_channel: entry.sourceChannel,
          requested_qty: Number(entry.qty || 1),
          expected_date: expectedDate,
          contact_phone: contactPhone.trim(),
          pickup_method: pickupMethod,
          delivery_address: deliveryAddress.trim(),
          evidence_files: evidenceFiles.map(({ id, kind, name, url }) => ({ id, kind, name, url })),
        };
        const { item } = await api.submitShortage({ ...payload, client_request_id: entry.requestId });
        confirmedDrugs.current.push(formatDrugTitle(item));
        createdItems.push(item);
        setSelectedDrugs((prev) => prev.filter((selected) => selected.requestId !== entry.requestId));
      }
      confirmedDrugs.current = [];
      if (createdItems[0]?.id) setSimTargetReqId(createdItems[0].id);
      setEvidenceFiles([]);
      setPhoneView("progress");
      const first = createdItems[0];
      if (createdItems.length === 1) {
        onToast?.(`缺药单 ${first.request_no} 已提交至${first.dept_name}，可在右侧模拟中心药房状态回传。`, "success");
        showInnerToast("提交成功，可在办理进度查看实时流转");
      } else {
        onToast?.(
          `已向${first.dept_name}提交 ${createdItems.length} 笔缺药登记（首单 ${first.request_no}），可在右侧模拟状态回传。`,
          "success"
        );
        showInnerToast(`已提交 ${createdItems.length} 个药品缺药登记`);
      }
    } catch (err) {
      const done = confirmedDrugs.current.join("、");
      setSubmissionNotice(
        (done ? `已登记：${done}。` : "") +
          `请重试清单中剩余的 ${selectedDrugs.length - createdItems.length} 项。${err.message || ""}`
      );
    } finally {
      if (createdItems.length) {
        setContactByReqNo((prev) => {
          const next = { ...prev };
          for (const item of createdItems) next[item.request_no] = maskedPhone;
          writeContactCache(next);
          return next;
        });
        onDataChanged?.();
      }
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleOpenShortageDrugSheet = () => {
    if (selectedDrugs.length >= MAX_DRUGS) {
      showInnerToast(`最多可添加 ${MAX_DRUGS} 个药品`);
      return;
    }
    setDrugSheetPurpose("shortage");
    setDrugSheetOpen(true);
  };

  const handleOpenConsultDrugSheet = () => {
    setDrugSheetPurpose("consult");
    setDrugSheetOpen(true);
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setSearchQuery(searchInput.trim());
  };

  const handleSearchChange = (val) => {
    setSearchInput(val);
    setSearchQuery(val.trim());
  };

  const selectedDrugIds = useMemo(
    () => new Set(selectedDrugs.map((item) => item.drug.std_drug_id)),
    [selectedDrugs]
  );

  const remainingShortageSlots = Math.max(0, MAX_DRUGS - selectedDrugs.length);

  return (
    <div
      className={`ma-page ${isDark ? "is-dark" : ""}`}
      style={{ background: isDark ? "#141418" : "#F3F4F8", color: token.colorText }}
    >
      <header
        className="ma-header"
        style={{
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
          background: token.colorBgContainer,
        }}
      >
        <Flex align="center" gap={8}>
          <img
            src="/icons/agent-icon.png"
            alt="药事智能体"
            width={24}
            height={24}
            style={{ display: "block", borderRadius: 6 }}
          />
          <Text strong style={{ fontSize: 14 }}>
            一码管医疗 · 缺药登记与 AI 数智人药师联动演示
          </Text>
        </Flex>

        <Space size={8} wrap>
          {(serviceMode !== "shortage" || peerUrls?.agent) && (
            <Button
              size="small"
              icon={<BankOutlined />}
              onClick={() => {
                if (serviceMode === "shortage" && peerUrls?.agent) {
                  window.open(`${peerUrls.agent}/commission`, "_blank", "noopener,noreferrer");
                } else {
                  onGoCommission?.();
                }
              }}
            >
              {serviceMode === "shortage" ? "数智药政智能体 ↗" : "卫健委智能体端"}
            </Button>
          )}
          <Tooltip title={isDark ? "切换浅色模式" : "切换深色模式"}>
            <Button size="small" icon={isDark ? <SunOutlined /> : <MoonOutlined />} onClick={onToggleTheme} />
          </Tooltip>
        </Space>
      </header>

      <div className="ma-stage">
        <div className="ma-layout">
          <div className="ma-phone-col">
            <div
              className="ma-phone-frame"
              style={{
                width: Math.round(PHONE_SHELL_WIDTH * phoneScale),
                height: Math.round(PHONE_SHELL_HEIGHT * phoneScale),
              }}
            >
              <div
                className="ma-phone-shell"
                style={{
                  transform: `scale(${phoneScale})`,
                }}
              >
                <div className={`ma-screen ${phoneView === "portal" ? "is-portal" : ""} ${elderlyMode ? "is-elderly" : ""}`}>
                  {/* 视图 1：一码管医疗原生首页（附图 1 & 附图 2） */}
                  {phoneView === "portal" && (
                    <OneCodePortalScreen
                      clock={clock}
                      statusBarIcons={<StatusBarIcons light />}
                      currentOrg={currentOrgObj}
                      onOpenOrgPicker={() => setOrgSheetOpen(true)}
                      onEnterShortage={() => setPhoneView("register")}
                      onNotify={showInnerToast}
                    />
                  )}

                  {/* 视图 2 & 3：AI 数智人药师（附图 3 通用入口 / 附图 4 选药咨询入口） */}
                  {(phoneView === "ai_home" || phoneView === "ai_drug") && (
                    <AiPharmacistScreen
                      clock={clock}
                      statusBarIcons={<StatusBarIcons />}
                      wxTargetIcon={<WxTargetIcon />}
                      mode={phoneView === "ai_drug" ? "drug" : "general"}
                      returnSource={aiDrugReturnView}
                      homeReturnSource={aiHomeReturnView}
                      currentOrg={currentOrgObj}
                      consultDrug={consultDrug}
                      allDrugs={allDrugs}
                      onBackToPortal={() => setPhoneView(aiHomeReturnView || "portal")}
                      onBackFromDrug={() => setPhoneView(aiDrugReturnView || "ai_home")}
                      onOpenOrgPicker={() => setOrgSheetOpen(true)}
                      onOpenDrugPicker={handleOpenConsultDrugSheet}
                      onTriggerScan={(m) =>
                        openCamera({
                          mode: m === "barcode" ? "barcode" : "box",
                          purpose: "consult",
                          returnView: phoneView,
                        })
                      }
                      onOpenRxSheet={() =>
                        openCamera({
                          mode: "rx",
                          purpose: "consult",
                          returnView: phoneView,
                        })
                      }
                      onSelectConsultDrug={(drug) => openAiDrugConsult(drug, "ai_home")}
                      onOpenMonograph={onOpenMonograph}
                      onJumpToShortageWithDrug={(drug) => handleJumpToShortageWithDrug(drug)}
                      onNotify={showInnerToast}
                    />
                  )}

                  {/* 视图 6：全屏 AI 拍照识别页（拍处方 / 拍药盒 / 扫码识别，还原 Figma 5221:12061） */}
                  {phoneView === "camera" && (
                    <AiCameraScreen
                      clock={clock}
                      statusBarIcons={<StatusBarIcons />}
                      wxTargetIcon={<WxTargetIcon />}
                      initialMode={cameraConfig.mode}
                      initialRxSample={cameraConfig.rxSample}
                      onClose={() => setPhoneView(cameraConfig.returnView || "register")}
                      onRecognized={handleCameraRecognized}
                    />
                  )}

                  {/* 视图 4 & 5：缺药登记与办理进度 */}
                  {(phoneView === "register" || phoneView === "progress") && (
                    <>
                      <div className="ma-topbar">
                        <div className="ma-statusbar tabular-nums">
                          <span>{clock}</span>
                          <StatusBarIcons />
                        </div>

                        <div className="ma-navbar">
                          <div className="ma-nav-left">
                            <button
                              type="button"
                              className="ma-nav-back"
                              aria-label={phoneView === "progress" ? "返回缺药登记" : "返回一码管医疗"}
                              title={phoneView === "progress" ? "返回缺药登记" : "返回一码管医疗"}
                              onClick={() => {
                                if (phoneView === "progress") {
                                  setPhoneView("register");
                                } else {
                                  setPhoneView("portal");
                                }
                              }}
                            >
                              <LeftOutlined style={{ fontSize: 17 }} />
                            </button>

                            <button
                              type="button"
                              className={`ma-elderly-toggle ${elderlyMode ? "is-active" : ""}`}
                              aria-pressed={elderlyMode}
                              onClick={() => {
                                setElderlyMode((v) => {
                                  const next = !v;
                                  showInnerToast(next ? "已开启老年人关怀大字版" : "已切回标准字号");
                                  return next;
                                });
                              }}
                            >
                              {elderlyMode ? "标准字" : "大字版"}
                            </button>
                          </div>

                          <span className="ma-nav-title">
                            {phoneView === "register" ? "缺药登记" : "办理进度"}
                          </span>

                          <div className="ma-wx-capsule" aria-label="小程序操作胶囊">
                            <button
                              type="button"
                              className="ma-wx-capsule-btn"
                              aria-label={phoneView === "register" ? "查看办理进度" : "返回缺药登记"}
                              title={phoneView === "register" ? "查看办理进度" : "返回缺药登记"}
                              onClick={() => setPhoneView((v) => (v === "register" ? "progress" : "register"))}
                            >
                              <EllipsisOutlined style={{ fontSize: 17 }} />
                            </button>
                            <span className="ma-wx-capsule-divider" />
                            <button
                              type="button"
                              className="ma-wx-capsule-btn"
                              aria-label="返回一码管医疗"
                              title="返回一码管医疗"
                              onClick={() => setPhoneView("portal")}
                            >
                              <WxTargetIcon />
                            </button>
                          </div>
                        </div>
                      </div>

                      {phoneView === "register" ? (
                        <>
                          <div className="ma-body" inert={submitting || undefined}>
                            <div className="ma-notice">
                              <div className="ma-notice-text">
                                <div>登记后推送至医共体牵头院审核</div>
                                <div>手机号仅供本院审批药师就本单回电</div>
                              </div>
                              <button
                                type="button"
                                className="ma-progress-pill"
                                onClick={() => setPhoneView("progress")}
                              >
                                <span>进度</span>
                                {myRequests.length > 0 && (
                                  <span className="ma-progress-badge tabular-nums">{myRequests.length}</span>
                                )}
                                <RightOutlined style={{ fontSize: 10 }} />
                              </button>
                            </div>

                            <div className="ma-card ma-form-card">
                              <div className="ma-form-row">
                                <span className="ma-field-label">
                                  咨询医院<span className="ma-required">*</span>
                                </span>
                                <input
                                  id="ma-consult-org"
                                  aria-label="咨询医院"
                                  className="ma-clean-input is-readonly"
                                  value={currentOrgObj ? currentOrgObj.dept_name : ""}
                                  readOnly
                                  aria-readonly="true"
                                  tabIndex={-1}
                                  placeholder="自动带入就诊医院"
                                />
                              </div>

                              <div className="ma-form-row">
                                <label htmlFor="ma-patient-alias" className="ma-field-label">
                                  姓名<span className="ma-required">*</span>
                                </label>
                                <input
                                  id="ma-patient-alias"
                                  className="ma-clean-input"
                                  value={patientAlias}
                                  onChange={(e) => setPatientAlias(e.target.value)}
                                  maxLength={20}
                                  placeholder="请填写姓名"
                                />
                              </div>

                              <div className="ma-form-row">
                                <label htmlFor="ma-contact-phone" className="ma-field-label">
                                  联系号码<span className="ma-required">*</span>
                                </label>
                                <input
                                  id="ma-contact-phone"
                                  type="tel"
                                  inputMode="tel"
                                  className="ma-clean-input tabular-nums"
                                  value={contactPhone}
                                  onChange={(e) => setContactPhone(e.target.value)}
                                  maxLength={18}
                                  placeholder="请填写联系号码"
                                />
                              </div>

                              <div className="ma-form-row">
                                <label htmlFor="ma-expected-date" className="ma-field-label">
                                  期望领药<span className="ma-required">*</span>
                                </label>
                                <div className="ma-date-field">
                                  <span
                                    className={`ma-field-value ${expectedDate ? "tabular-nums" : "is-placeholder"}`}
                                  >
                                    <span className="ma-field-value-text">
                                      {expectedDate ? expectedDate.replaceAll("-", "/") : "请选择日期"}
                                    </span>
                                    <RightOutlined className="ma-field-chevron" />
                                  </span>
                                  <input
                                    id="ma-expected-date"
                                    type="date"
                                    className="ma-date-overlay"
                                    aria-label="期望领药日期"
                                    value={expectedDate}
                                    onChange={(e) => setExpectedDate(e.target.value)}
                                    onClick={(e) => {
                                      try {
                                        e.currentTarget.showPicker?.();
                                      } catch {
                                        // 忽略不支持 showPicker 的环境
                                      }
                                    }}
                                  />
                                </div>
                              </div>

                              <div className="ma-form-row is-stack">
                                <span className="ma-field-label">
                                  取药方式<span className="ma-required">*</span>
                                </span>
                                <div className="ma-pickup-group" role="radiogroup" aria-label="取药方式">
                                  {PICKUP_METHODS.map((opt) => (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      role="radio"
                                      aria-checked={pickupMethod === opt.value}
                                      className={`ma-pickup-chip ${pickupMethod === opt.value ? "is-active" : ""}`}
                                      onClick={() => setPickupMethod(opt.value)}
                                    >
                                      {opt.label}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              {pickupMethod !== "乡镇卫生院取药" && (
                                <div className="ma-form-row">
                                  <label htmlFor="ma-delivery-addr" className="ma-field-label">
                                    {pickupMethod === "邮寄上门" ? (
                                      <>
                                        收货地址<span className="ma-required">*</span>
                                      </>
                                    ) : (
                                      "取药村室"
                                    )}
                                  </label>
                                  <input
                                    id="ma-delivery-addr"
                                    className="ma-clean-input"
                                    value={deliveryAddress}
                                    onChange={(e) => setDeliveryAddress(e.target.value)}
                                    maxLength={120}
                                    placeholder={
                                      pickupMethod === "邮寄上门"
                                        ? "请填写详细收货地址"
                                        : "选填，如城北村卫生室"
                                    }
                                  />
                                </div>
                              )}
                            </div>

                            <div className="ma-card ma-demand-card">
                              {submissionNotice && (
                                <div role="status" className="ma-selected-note">
                                  {submissionNotice}
                                </div>
                              )}
                              <div className="ma-demand-header">
                                <span className="ma-demand-title">
                                  缺药需求<span className="ma-required">*</span>
                                  <span className="ma-demand-limit">（最多 {MAX_DRUGS} 个）</span>
                                </span>
                              </div>

                                {selectedDrugs.length > 0 && (
                                <div className="ma-selected-list">
                                  {selectedDrugs.map((entry) => {
                                    const { qty } = entry;
                                    const drug = resolveFullDrug(entry.drug) || entry.drug;
                                    const isCold = drug.storage_mode === "cold_chain" || Boolean(drug.cold_chain);
                                    return (
                                      <div key={drug.std_drug_id} className="ma-selected-item">
                                        <div className="ma-selected-top">
                                          <button
                                            type="button"
                                            className="ma-thumb-zoom-btn"
                                            aria-label={`放大查看${drug.common_name}药盒大图与信息`}
                                            title="点图放大核对药盒信息"
                                            onClick={() => setZoomDrug(drug)}
                                          >
                                            {drug.image_url ? (
                                              <img
                                                src={drug.image_url}
                                                alt={drug.common_name}
                                                className="ma-drug-thumb"
                                              />
                                            ) : (
                                              <div className="ma-drug-thumb-fallback">
                                                <MedicineBoxOutlined />
                                              </div>
                                            )}
                                            <span className="ma-thumb-zoom-badge" aria-hidden="true">
                                              <ZoomInOutlined />
                                            </span>
                                          </button>

                                          <div className="ma-drug-meta">
                                            <div className="ma-drug-title-line">
                                              {isCold ? (
                                                <span className="ma-cold-tag">冷链</span>
                                              ) : null}
                                              <span className="ma-drug-name">{formatDrugTitle(drug)}</span>
                                            </div>
                                            <div className="ma-drug-sub">
                                              {drug.spec}
                                              {drug.pkg_spec ? ` · ${drug.pkg_spec}` : ""}
                                            </div>
                                            <div className="ma-drug-sub">{drug.manufacturer}</div>
                                            {entry.rxSig && (
                                              <div className="ma-rx-sig-line">处方：{entry.rxSig}</div>
                                            )}
                                          </div>

                                          <button
                                            type="button"
                                            className="ma-remove-btn"
                                            aria-label={`移除${drug.common_name}`}
                                            onClick={() => handleRemoveDrug(drug.std_drug_id)}
                                          >
                                            <CloseOutlined style={{ fontSize: 12 }} />
                                          </button>
                                        </div>

                                        <div className="ma-selected-foot">
                                          <button
                                            type="button"
                                            className="ma-ask-ai-pill"
                                            onClick={() => openAiDrugConsult(drug, "register")}
                                          >
                                            <img src="/icons/figma/sparkle.svg" alt="" width={14} height={14} />
                                            <span>问 AI 药师</span>
                                            <RightOutlined style={{ fontSize: 10 }} />
                                          </button>

                                          <div className="ma-stepper" aria-label="需求数量">
                                            <button
                                              type="button"
                                              className="ma-stepper-btn"
                                              aria-label="减少数量"
                                              disabled={qty <= 1}
                                              onClick={() => handleAdjustQty(drug.std_drug_id, -1)}
                                            >
                                              <MinusOutlined style={{ fontSize: 10 }} />
                                            </button>
                                            <span className="ma-stepper-val">
                                              {qty}
                                              {drug.pkg_unit || "盒"}
                                            </span>
                                            <button
                                              type="button"
                                              className="ma-stepper-btn"
                                              aria-label="增加数量"
                                              disabled={qty >= 20}
                                              onClick={() => handleAdjustQty(drug.std_drug_id, 1)}
                                            >
                                              <PlusOutlined style={{ fontSize: 10 }} />
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {selectedDrugs.length < MAX_DRUGS && (
                                <button
                                  type="button"
                                  className={`ma-add-drug-btn ${selectedDrugs.length > 0 ? "is-compact" : ""}`}
                                  onClick={handleOpenAddMethodSheet}
                                >
                                  <PlusOutlined style={{ fontSize: selectedDrugs.length > 0 ? 14 : 17 }} />
                                  <span>
                                    {selectedDrugs.length === 0
                                      ? "添加药品"
                                      : `继续添加药品（${selectedDrugs.length}/${MAX_DRUGS}）`}
                                  </span>
                                </button>
                              )}
                            </div>

                            <div className="ma-card ma-evidence-card">
                              <div className="ma-demand-header">
                                <span className="ma-demand-title">
                                  上传审核依据
                                  <span className="ma-demand-limit">（处方 / 诊断 / 病历，最多 {MAX_EVIDENCE} 张）</span>
                                </span>
                              </div>
                              <input
                                ref={evidenceInputRef}
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                style={{ display: "none" }}
                                onChange={handleEvidenceFileChange}
                              />
                              {evidenceFiles.length > 0 && (
                                <div className="ma-evidence-grid">
                                  {evidenceFiles.map((ev) => (
                                    <div key={ev.id} className="ma-evidence-thumb">
                                      <button
                                        type="button"
                                        className="ma-evidence-img-btn"
                                        onClick={() => setPreviewEvidence(ev)}
                                        aria-label={`预览${ev.kind}`}
                                      >
                                        <img src={ev.url} alt={ev.kind} />
                                        <span className="ma-evidence-kind">{ev.kind}</span>
                                      </button>
                                      <button
                                        type="button"
                                        className="ma-evidence-del"
                                        aria-label={`移除${ev.kind}`}
                                        onClick={() =>
                                          setEvidenceFiles((prev) => prev.filter((item) => item.id !== ev.id))
                                        }
                                      >
                                        <CloseOutlined style={{ fontSize: 10 }} />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {evidenceFiles.length < MAX_EVIDENCE && (
                                <div className="ma-evidence-actions">
                                  <button
                                    type="button"
                                    className="ma-evidence-upload-btn"
                                    disabled={uploadingEvidence}
                                    onClick={() => evidenceInputRef.current?.click()}
                                  >
                                    <UploadOutlined />
                                    <span>{uploadingEvidence ? "上传中..." : "上传图片"}</span>
                                  </button>
                                  {DEMO_EVIDENCE_PRESETS.map((preset) => (
                                    <button
                                      key={preset.kind}
                                      type="button"
                                      className="ma-evidence-preset-btn"
                                      onClick={() => handleAddDemoEvidence(preset)}
                                    >
                                      <PictureOutlined />
                                      <span>+{preset.kind}</span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="ma-footer">
                            <button
                              type="button"
                              className={`ma-submit-btn ${formReady ? "" : "is-incomplete"}`}
                              disabled={submitting}
                              onClick={handleSubmit}
                            >
                              {submitting ? "正在提交..." : "提交"}
                            </button>
                            <div className="ma-home-indicator" />
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="ma-body">
                            {!receiptReady ? (
                              <div className="ma-empty-box">正在同步该院登记回执...</div>
                            ) : myRequests.length === 0 ? (
                              <div className="ma-empty-box">
                                <MedicineBoxOutlined
                                  style={{ fontSize: 28, color: "#a5a9f8", marginBottom: 8 }}
                                />
                                <div style={{ fontSize: 14, color: "#4e5466", fontWeight: 500 }}>
                                  本院暂无登记记录
                                </div>
                                <div style={{ fontSize: 12, marginTop: 4 }}>
                                  提交缺药需求后，药师核实与回复将实时同步至此
                                </div>
                              </div>
                            ) : (
                              receiptBatches.map((batch) => (
                                <section key={batch.key} className="ma-progress-batch">
                                  <div className="ma-progress-batch-head">
                                    <span className="ma-progress-batch-time tabular-nums">
                                      {batch.timeLabel}
                                    </span>
                                    <span className="ma-progress-batch-count">
                                      共 {batch.items.length} 个药品
                                    </span>
                                  </div>

                                  <div className="ma-progress-batch-list">
                                    {batch.items.map((req) => {
                                      const full = resolveFullDrug(req) || req;
                                      const isCold = full.storage_mode === "cold_chain" || Boolean(full.cold_chain);
                                      return (
                                        <div key={req.id} className="ma-progress-card">
                                          <div className="ma-progress-top">
                                            <button
                                              type="button"
                                              className="ma-thumb-zoom-btn"
                                              aria-label={`放大查看${full.common_name}药盒信息`}
                                              title="点图放大核对药盒信息"
                                              onClick={() => setZoomDrug(full)}
                                            >
                                              {full.image_url ? (
                                                <img
                                                  src={full.image_url}
                                                  alt={full.common_name}
                                                  className="ma-drug-thumb"
                                                />
                                              ) : (
                                                <div className="ma-drug-thumb-fallback">
                                                  <MedicineBoxOutlined />
                                                </div>
                                              )}
                                              <span className="ma-thumb-zoom-badge" aria-hidden="true">
                                                <ZoomInOutlined />
                                              </span>
                                            </button>

                                            <div className="ma-drug-meta">
                                              <Flex justify="space-between" align="flex-start" gap={8}>
                                                <div className="ma-drug-title-line">
                                                  {isCold ? <span className="ma-cold-tag">冷链</span> : null}
                                                  <span className="ma-drug-name">{formatDrugTitle(full)}</span>
                                                </div>
                                                <span className={statusPillClass(req.status)}>
                                                  {req.status}
                                                </span>
                                              </Flex>
                                              <div className="ma-drug-sub">
                                                {full.spec}
                                                {full.pkg_spec ? ` · ${full.pkg_spec}` : ""}
                                              </div>
                                              {full.manufacturer && (
                                                <div className="ma-drug-sub">{full.manufacturer}</div>
                                              )}
                                            </div>
                                          </div>

                                          <div className="ma-progress-meta-row">
                                            <span className="ma-progress-chip">
                                              取药：{req.pickup_method || "乡镇卫生院取药"}
                                              {req.delivery_address ? ` · ${req.delivery_address}` : ""}
                                            </span>
                                            {Array.isArray(req.evidence_files) && req.evidence_files.length > 0 && (
                                              <button
                                                type="button"
                                                className="ma-progress-evidence-btn"
                                                onClick={() => setPreviewEvidence(req.evidence_files[0])}
                                              >
                                                <FileTextOutlined />
                                                <span>已附依据（{req.evidence_files.length}）</span>
                                              </button>
                                            )}
                                          </div>

                                          {Array.isArray(req.workflow_timeline) && req.workflow_timeline.length > 0 && (
                                            <div className="ma-timeline">
                                              {req.workflow_timeline.map((step, sIdx) => (
                                                <div
                                                  key={`${req.id}-${step.stage}-${sIdx}`}
                                                  className={`ma-timeline-item is-${step.state || "pending"}`}
                                                >
                                                  <span className="ma-timeline-dot" aria-hidden="true" />
                                                  <div className="ma-timeline-body">
                                                    <div className="ma-timeline-head">
                                                      <span className="ma-timeline-title">{step.title}</span>
                                                      {step.time && (
                                                        <span className="ma-timeline-time tabular-nums">{step.time.slice(5)}</span>
                                                      )}
                                                    </div>
                                                    <div className="ma-timeline-actor">{step.actor}</div>
                                                    {step.state !== "pending" && step.detail && (
                                                      <div className="ma-timeline-detail">{step.detail}</div>
                                                    )}
                                                  </div>
                                                </div>
                                              ))}
                                            </div>
                                          )}

                                          {req.resolution_note && (
                                            <div className="ma-reply-box">
                                              <div className="ma-reply-head">
                                                <svg
                                                  className="ma-reply-icon"
                                                  width="13"
                                                  height="13"
                                                  viewBox="0 0 16 16"
                                                  fill="none"
                                                  aria-hidden="true"
                                                >
                                                  <path
                                                    d="M3 4.25A1.75 1.75 0 0 1 4.75 2.5H11.25A1.75 1.75 0 0 1 13 4.25V9.25A1.75 1.75 0 0 1 11.25 11H6.4L3.55 13.15Q3 13.55 3 12.85Z"
                                                    stroke="currentColor"
                                                    strokeWidth="1.45"
                                                    strokeLinejoin="round"
                                                  />
                                                  <path
                                                    d="M5.75 5.65H10.25M5.75 8.1H8.5"
                                                    stroke="currentColor"
                                                    strokeWidth="1.35"
                                                    strokeLinecap="round"
                                                  />
                                                </svg>
                                                <span>中心药房 / 基层端回传说明</span>
                                              </div>
                                              <div className="ma-reply-content">
                                                {req.resolution_note}
                                              </div>
                                            </div>
                                          )}

                                          <div className="ma-progress-foot">
                                            <span className="ma-progress-qty tabular-nums">
                                              需求 {req.requested_qty}
                                              {req.requested_unit}
                                            </span>
                                            {req.std_drug_id && (
                                              <button
                                                type="button"
                                                className="ma-ask-ai-pill"
                                                onClick={() => openAiDrugConsult(full, "progress")}
                                              >
                                                <img
                                                  src="/icons/figma/sparkle.svg"
                                                  alt=""
                                                  width={14}
                                                  height={14}
                                                />
                                                <span>问 AI 药师</span>
                                                <RightOutlined style={{ fontSize: 10 }} />
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </section>
                              ))
                            )}
                          </div>

                          <div className="ma-footer">
                            <button
                              type="button"
                              className="ma-submit-btn"
                              onClick={() => setPhoneView("register")}
                            >
                              继续登记缺药
                            </button>
                            <div className="ma-home-indicator" />
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {innerToast && (
                    <div className="ma-inner-toast" role="status" aria-live="polite">
                      {innerToast}
                    </div>
                  )}

                  {/* 底部抽屉 0：缺药登记选择添加方式（拍处方 / 拍药盒 / 药名搜索） */}
                  {addMethodSheetOpen && (
                    <div
                      className="ma-sheet-backdrop"
                      role="dialog"
                      aria-modal="true"
                      aria-label="选择添加药品方式"
                      onClick={(e) => {
                        if (e.target === e.currentTarget) setAddMethodSheetOpen(false);
                      }}
                    >
                      <div className="ma-sheet ma-method-sheet">
                        <div className="ma-sheet-header">
                          <span className="ma-sheet-title">选择添加药品方式</span>
                          <button
                            type="button"
                            className="ma-sheet-close"
                            aria-label="关闭添加方式弹窗"
                            onClick={() => setAddMethodSheetOpen(false)}
                          >
                            <CloseOutlined />
                          </button>
                        </div>

                        <div className="ma-method-list">
                          <button
                            type="button"
                            className="ma-method-item"
                            onClick={() =>
                              openCamera({
                                mode: "rx",
                                purpose: "shortage",
                                returnView: "register",
                                rxSample: "tongji_peds",
                              })
                            }
                          >
                            <img src="/icons/figma/act-rx.png" alt="" className="ma-method-icon" />
                            <div className="ma-method-text">
                              <div className="ma-method-name">拍处方</div>
                              <div className="ma-method-desc">拍外院或本院处方单，解析后勾选缺药</div>
                            </div>
                            <RightOutlined className="ma-method-chevron" />
                          </button>

                          <button
                            type="button"
                            className="ma-method-item"
                            onClick={() =>
                              openCamera({
                                mode: "box",
                                purpose: "shortage",
                                returnView: "register",
                              })
                            }
                          >
                            <img src="/icons/figma/act-box.png" alt="" className="ma-method-icon" />
                            <div className="ma-method-text">
                              <div className="ma-method-name">拍药盒</div>
                              <div className="ma-method-desc">拍药盒正面或条形码，快速识别品规</div>
                            </div>
                            <RightOutlined className="ma-method-chevron" />
                          </button>

                          <button
                            type="button"
                            className="ma-method-item"
                            onClick={() => {
                              setAddMethodSheetOpen(false);
                              handleOpenShortageDrugSheet();
                            }}
                          >
                            <img src="/icons/figma/act-search.png" alt="" className="ma-method-icon" />
                            <div className="ma-method-text">
                              <div className="ma-method-name">药名搜索</div>
                              <div className="ma-method-desc">输入药名或 69 码，从药品目录挑选</div>
                            </div>
                            <RightOutlined className="ma-method-chevron" />
                          </button>
                        </div>

                        <div className="ma-home-indicator" />
                      </div>
                    </div>
                  )}

                  {/* 共用底部抽屉 1：选药弹窗（同时服务于缺药登记添加药品 & AI药师选药/更换药品） */}
                  {drugSheetOpen && (
                    <div
                      className="ma-sheet-backdrop"
                      role="dialog"
                      aria-modal="true"
                      aria-label={
                        drugSheetPurpose === "consult"
                          ? "请选择要咨询的药品"
                          : "请选择你要登记的药品"
                      }
                      onClick={(e) => {
                        if (e.target === e.currentTarget) setDrugSheetOpen(false);
                      }}
                    >
                      <div className="ma-sheet is-tall">
                        <div className="ma-sheet-header">
                          <span className="ma-sheet-title">
                            {drugSheetPurpose === "consult"
                              ? "请选择要咨询的药品"
                              : "请选择你要登记的药品"}
                          </span>
                          <button
                            type="button"
                            className="ma-sheet-close"
                            aria-label="关闭选药弹窗"
                            onClick={() => setDrugSheetOpen(false)}
                          >
                            <CloseOutlined />
                          </button>
                        </div>

                        <form className="ma-search-bar" onSubmit={handleSearchSubmit}>
                          <SearchOutlined className="ma-search-icon" />
                          <input
                            className="ma-search-input"
                            value={searchInput}
                            onChange={(e) => handleSearchChange(e.target.value)}
                            placeholder="搜药品名称 / 69码"
                            aria-label="搜药品名称"
                          />
                          {searchInput && (
                            <button
                              type="button"
                              className="ma-search-clear"
                              aria-label="清空搜索"
                              onClick={() => handleSearchChange("")}
                            >
                              <CloseOutlined />
                            </button>
                          )}
                          <button type="submit" className="ma-search-btn">
                            搜索
                          </button>
                        </form>

                        {drugSheetPurpose === "consult" && (
                          <div className="ma-quick-scan-row">
                            <button
                              type="button"
                              className="ma-scan-pill is-highlight"
                              onClick={() =>
                                openCamera({
                                  mode: "rx",
                                  purpose: "consult",
                                  returnView: phoneView,
                                })
                              }
                            >
                              <FileTextOutlined />
                              <span>拍处方解析</span>
                            </button>
                            <button
                              type="button"
                              className="ma-scan-pill"
                              disabled={recognizingMode !== null}
                              onClick={() =>
                                openCamera({
                                  mode: "box",
                                  purpose: "consult",
                                  returnView: phoneView,
                                })
                              }
                            >
                              <CameraOutlined />
                              <span>拍药盒</span>
                            </button>
                            <button
                              type="button"
                              className="ma-scan-pill"
                              disabled={recognizingMode !== null}
                              onClick={() =>
                                openCamera({
                                  mode: "barcode",
                                  purpose: "consult",
                                  returnView: phoneView,
                                })
                              }
                            >
                              <BarcodeOutlined />
                              <span>扫条码</span>
                            </button>
                          </div>
                        )}

                        <div className="ma-sheet-list">
                          {loadingDrugs ? (
                            <div
                              style={{
                                padding: "28px 0",
                                textAlign: "center",
                                color: "#86909c",
                                fontSize: 13,
                              }}
                            >
                              正在搜索药品目录...
                            </div>
                          ) : drugResults.length === 0 ? (
                            <div
                              style={{
                                padding: "28px 0",
                                textAlign: "center",
                                color: "#86909c",
                                fontSize: 13,
                              }}
                            >
                              未找到匹配药品，请尝试其他名称或拍处方/药盒识别
                            </div>
                          ) : (
                            drugResults.map((drug) => {
                              const picked =
                                drugSheetPurpose === "shortage"
                                  ? selectedDrugIds.has(drug.std_drug_id)
                                  : consultDrug?.std_drug_id === drug.std_drug_id;
                              return (
                                <div key={drug.std_drug_id} className="ma-drug-option">
                                  <button
                                    type="button"
                                    className="ma-thumb-zoom-btn is-option"
                                    aria-label={`放大查看${drug.common_name}药盒大图`}
                                    title="点图放大核对药盒"
                                    onClick={() => setZoomDrug(resolveFullDrug(drug))}
                                  >
                                    {drug.image_url ? (
                                      <img
                                        src={drug.image_url}
                                        alt={drug.common_name}
                                        className="ma-drug-option-img"
                                      />
                                    ) : (
                                      <div
                                        className="ma-drug-thumb-fallback"
                                        style={{ width: 60, height: 60 }}
                                      >
                                        <MedicineBoxOutlined />
                                      </div>
                                    )}
                                    <span className="ma-thumb-zoom-badge" aria-hidden="true">
                                      <ZoomInOutlined />
                                    </span>
                                  </button>

                                  <div className="ma-drug-option-body">
                                    <div className="ma-drug-option-title">
                                      {drugSheetPurpose === "consult" && (
                                        <span className="ma-in-hosp-tag">院内药</span>
                                      )}
                                      {drug.storage_mode === "cold_chain" || drug.cold_chain ? (
                                        <span className="ma-cold-tag">冷链</span>
                                      ) : null}
                                      <span className="ma-drug-option-name">{formatDrugTitle(drug)}</span>
                                    </div>
                                    <div className="ma-drug-option-spec">
                                      {drug.spec}
                                      {drug.pkg_spec ? ` · ${drug.pkg_spec}` : ""}
                                    </div>
                                    <div className="ma-drug-option-mfr">{drug.manufacturer}</div>
                                  </div>

                                  <button
                                    type="button"
                                    className={`ma-pick-btn ${picked ? "is-picked" : ""}`}
                                    disabled={drugSheetPurpose === "shortage" && picked}
                                    onClick={() => {
                                      if (drugSheetPurpose === "consult") {
                                        setConsultDrug(drug);
                                        setDrugSheetOpen(false);
                                        setPhoneView("ai_drug");
                                      } else {
                                        addDrugEntry(drug, {
                                          sourceChannel: "搜索选药",
                                          recNote: `已选中标准品规（${drug.license_info}）`,
                                        });
                                      }
                                    }}
                                  >
                                    {drugSheetPurpose === "consult"
                                      ? picked
                                        ? "当前"
                                        : "咨询"
                                      : picked
                                        ? "已选"
                                        : "选择"}
                                  </button>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 共用底部抽屉 2：外院处方拍照解析弹窗 */}
                  <PrescriptionParseSheet
                    open={rxSheetOpen}
                    mode={rxSheetMode}
                    initialSample={rxInitialSample}
                    initialFilename={rxInitialFilename}
                    maxSelect={Math.max(1, remainingShortageSlots)}
                    existingDrugIds={selectedDrugIds}
                    onClose={() => setRxSheetOpen(false)}
                    onRetake={() =>
                      openCamera({
                        mode: "rx",
                        purpose: rxSheetMode === "consult" ? "consult" : "shortage",
                        returnView: rxSheetMode === "consult" ? phoneView : "register",
                        rxSample: rxInitialSample,
                      })
                    }
                    onConfirmShortage={handleConfirmPrescriptionShortage}
                    onConsultDrug={(drug) => {
                      setRxSheetOpen(false);
                      openAiDrugConsult(drug, "ai_home");
                    }}
                    onRegisterSingleDrug={(entry) => {
                      handleJumpToShortageWithDrug(entry.drug, {
                        sourceChannel: "拍处方解析",
                        qty: entry.qty,
                        sig: entry.sig,
                        briefCard: entry.brief_card,
                      });
                    }}
                    onOpenMonograph={onOpenMonograph}
                    onPreviewDrug={(drug) => setZoomDrug(resolveFullDrug(drug))}
                    onToast={onToast}
                  />

                  {/* 共用底部抽屉 3：选择医院 */}
                  {orgSheetOpen && (
                    <div
                      className="ma-sheet-backdrop"
                      role="dialog"
                      aria-modal="true"
                      aria-label="选择医疗机构"
                      onClick={(e) => {
                        if (e.target === e.currentTarget) setOrgSheetOpen(false);
                      }}
                    >
                      <div className="ma-sheet is-medium">
                        <div className="ma-sheet-header">
                          <span className="ma-sheet-title">选择医疗机构</span>
                          <button
                            type="button"
                            className="ma-sheet-close"
                            aria-label="关闭医院选择"
                            onClick={() => setOrgSheetOpen(false)}
                          >
                            <CloseOutlined />
                          </button>
                        </div>

                        <div className="ma-sheet-list">
                          {groupedOrgs.map((group) => (
                            <div key={group.name}>
                              <div className="ma-org-group-label">{group.name}</div>
                              {group.items.map((org) => {
                                const active = org.std_org_id === selectedOrg;
                                return (
                                  <button
                                    key={org.std_org_id}
                                    type="button"
                                    className={`ma-org-option ${active ? "is-selected" : ""}`}
                                    onClick={() => {
                                      if (org.std_org_id !== selectedOrg) {
                                        confirmedDrugs.current = [];
                                        setSubmissionNotice("");
                                      }
                                      setSelectedOrg(org.std_org_id);
                                      setOrgSheetOpen(false);
                                    }}
                                  >
                                    <div style={{ minWidth: 0 }}>
                                      <div className="ma-org-option-name">
                                        {org.dept_name}
                                        {org.hosp_level && (
                                          <span className="ma-org-level">{org.hosp_level}</span>
                                        )}
                                      </div>
                                      {org.area_name && (
                                        <div className="ma-org-option-meta">{org.area_name}</div>
                                      )}
                                    </div>
                                    {active && (
                                      <CheckOutlined style={{ color: "#554cf5", fontSize: 15 }} />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 老年人适老高清药盒大图核对弹层 */}
                  {zoomDrug && (
                    <div
                      className="ma-zoom-backdrop"
                      role="dialog"
                      aria-modal="true"
                      aria-label={`核对药品：${zoomDrug.common_name}`}
                      onClick={(e) => {
                        if (e.target === e.currentTarget) setZoomDrug(null);
                      }}
                    >
                      <div className="ma-zoom-card">
                        <div className="ma-zoom-head">
                          <span className="ma-zoom-head-title">核对药盒与药品信息</span>
                          <button
                            type="button"
                            className="ma-sheet-close"
                            aria-label="关闭药盒大图"
                            onClick={() => setZoomDrug(null)}
                          >
                            <CloseOutlined />
                          </button>
                        </div>

                        <div className="ma-zoom-body">
                          <div className="ma-zoom-photo-stage">
                            {zoomDrug.image_url ? (
                              <img
                                src={zoomDrug.image_url}
                                alt={zoomDrug.common_name}
                                className="ma-zoom-photo"
                              />
                            ) : (
                              <div className="ma-zoom-photo-empty">
                                <MedicineBoxOutlined style={{ fontSize: 48, color: "#6962ff" }} />
                              </div>
                            )}
                            <div className="ma-zoom-badges">
                              {zoomDrug.is_essential_drug ? (
                                <span className="ma-zoom-badge is-edl">国家基药</span>
                              ) : null}
                              {zoomDrug.is_cold_chain || zoomDrug.storage_mode === "cold_chain" ? (
                                <span className="ma-zoom-badge is-cold">冷链 2–8℃</span>
                              ) : null}
                            </div>
                          </div>

                          <div className="ma-zoom-drug-title">{formatDrugTitle(zoomDrug)}</div>
                          {zoomDrug.trade_name && (
                            <div className="ma-zoom-drug-sub">通用名：{zoomDrug.common_name}</div>
                          )}

                          <div className="ma-zoom-grid">
                            <div className="ma-zoom-row">
                              <span className="ma-zoom-k">规格包装</span>
                              <span className="ma-zoom-v">
                                {zoomDrug.spec || "—"}
                                {zoomDrug.pkg_spec ? ` · ${zoomDrug.pkg_spec}` : ""}
                              </span>
                            </div>
                            <div className="ma-zoom-row">
                              <span className="ma-zoom-k">生产企业</span>
                              <span className="ma-zoom-v">{zoomDrug.manufacturer || "—"}</span>
                            </div>
                            {zoomDrug.license_info && (
                              <div className="ma-zoom-row">
                                <span className="ma-zoom-k">批准文号</span>
                                <span className="ma-zoom-v tabular-nums">{zoomDrug.license_info}</span>
                              </div>
                            )}
                            {zoomDrug.indication_short && (
                              <div className="ma-zoom-row">
                                <span className="ma-zoom-k">适应症</span>
                                <span className="ma-zoom-v">{zoomDrug.indication_short}</span>
                              </div>
                            )}
                            {zoomDrug.dosage_short && (
                              <div className="ma-zoom-row">
                                <span className="ma-zoom-k">用法提示</span>
                                <span className="ma-zoom-v">{zoomDrug.dosage_short}</span>
                              </div>
                            )}
                            {zoomDrug.storage_note && (
                              <div
                                className={`ma-zoom-row ${zoomDrug.is_cold_chain || zoomDrug.storage_mode === "cold_chain" ? "is-cold-row" : ""}`}
                              >
                                <span className="ma-zoom-k">贮藏条件</span>
                                <span className="ma-zoom-v">{zoomDrug.storage_note}</span>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="ma-zoom-foot">
                          <button
                            type="button"
                            className="ma-zoom-ai-btn"
                            onClick={() => {
                              const target = zoomDrug;
                              setZoomDrug(null);
                              setDrugSheetOpen(false);
                              setRxSheetOpen(false);
                              openAiDrugConsult(target, phoneView === "progress" ? "progress" : "register");
                            }}
                          >
                            问 AI 药师
                          </button>
                          <button
                            type="button"
                            className="ma-zoom-confirm-btn"
                            onClick={() => setZoomDrug(null)}
                          >
                            确认无误
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {previewEvidence && (
                    <div
                      className="ma-zoom-backdrop"
                      role="dialog"
                      aria-modal="true"
                      aria-label="审核依据大图"
                      onClick={() => setPreviewEvidence(null)}
                    >
                      <div className="ma-zoom-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="ma-zoom-head">
                          <span className="ma-zoom-title">{previewEvidence.kind || "审核依据"}</span>
                          <button
                            type="button"
                            className="ma-sheet-close"
                            aria-label="关闭凭证预览"
                            onClick={() => setPreviewEvidence(null)}
                          >
                            <CloseOutlined style={{ fontSize: 13 }} />
                          </button>
                        </div>
                        <div className="ma-zoom-body">
                          <div className="ma-zoom-img-box">
                            <img src={previewEvidence.url} alt={previewEvidence.name || "审核依据"} />
                          </div>
                          <div style={{ fontSize: 12, color: "#64748b", textAlign: "center", marginTop: 8 }}>
                            {previewEvidence.name}
                          </div>
                        </div>
                        <div className="ma-zoom-foot">
                          <button
                            type="button"
                            className="ma-zoom-confirm-btn"
                            onClick={() => setPreviewEvidence(null)}
                          >
                            关闭预览
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="ma-side-col">
            <Flex vertical gap={16}>
              <Card>
                <Flex justify="space-between" align="center" wrap="wrap" gap={8} style={{ marginBottom: 12 }}>
                  <Title level={4} style={{ margin: 0 }}>
                    {currentOrgObj?.dept_name || "互联网端联动演示"}
                  </Title>
                  <Space size={6}>
                    <Button
                      size="small"
                      type={elderlyMode ? "primary" : "default"}
                      onClick={() => setElderlyMode((v) => !v)}
                    >
                      {elderlyMode ? "大字版：开" : "大字版"}
                    </Button>
                    <Button size="small" onClick={() => setOrgSheetOpen(true)}>
                      切换医院
                    </Button>
                  </Space>
                </Flex>

                <Space size={6} wrap style={{ marginBottom: 14 }}>
                  <Button
                    size="small"
                    type={phoneView === "portal" ? "primary" : "default"}
                    onClick={() => setPhoneView("portal")}
                  >
                    一码管医疗
                  </Button>
                  <Button
                    size="small"
                    type={phoneView === "register" ? "primary" : "default"}
                    onClick={() => setPhoneView("register")}
                  >
                    缺药登记
                  </Button>
                  <Button
                    size="small"
                    type={phoneView === "camera" ? "primary" : "default"}
                    onClick={() => openCamera({ mode: "rx", purpose: "shortage", returnView: "register" })}
                  >
                    AI拍照识别
                  </Button>
                  <Button
                    size="small"
                    type={phoneView === "progress" ? "primary" : "default"}
                    onClick={() => setPhoneView("progress")}
                  >
                    办理进度（{myRequests.length}）
                  </Button>
                  <Button
                    size="small"
                    type={phoneView === "ai_drug" ? "primary" : "default"}
                    onClick={() => openAiDrugConsult(consultDrug, "register")}
                  >
                    AI药师·选药
                  </Button>
                  <Button
                    size="small"
                    type={phoneView === "ai_home" ? "primary" : "default"}
                    onClick={() => openAiHome("portal")}
                  >
                    AI药师·通用
                  </Button>
                </Space>

                <Row gutter={12} style={{ marginBottom: 16 }}>
                  <Col xs={12}>
                    <Card size="small" style={{ background: token.colorFillAlter }}>
                      <Statistic title="本浏览器在该院登记" value={myRequests.length} suffix="笔" />
                    </Card>
                  </Col>
                  <Col xs={12}>
                    <Card size="small" style={{ background: token.colorFillAlter }}>
                      <Statistic title="当前待处理需求" value={pendingCount} suffix="笔" />
                    </Card>
                  </Col>
                </Row>

                {(serviceMode !== "shortage" || peerUrls?.agent) && (
                  <Space wrap size={10}>
                    <Button
                      icon={<BankOutlined />}
                      onClick={() => {
                        if (serviceMode === "shortage" && peerUrls?.agent) {
                          window.open(`${peerUrls.agent}/commission`, "_blank", "noopener,noreferrer");
                        } else {
                          onGoCommission?.();
                        }
                      }}
                    >
                      {serviceMode === "shortage" ? "打开数智药政智能体 ↗" : "进入卫健委智能体端"}
                    </Button>
                  </Space>
                )}
              </Card>

              <Card
                size="small"
                title="中心药房 / 基层端状态回传模拟"
                extra={<Tag color="blue" style={{ marginInlineEnd: 0 }}>免切后台 · 接口联动演示</Tag>}
              >
                {myRequests.length === 0 ? (
                  <Flex vertical gap={10}>
                    <Text type="secondary" style={{ fontSize: 12.5 }}>
                      先在左侧提交缺药登记，或一键生成演示单据，再点击下方节点模拟中心药房牵头单位与基层端实时回传状态。
                    </Text>
                    <Button type="primary" size="small" loading={submitting} onClick={handleQuickDemoSubmit}>
                      一键生成演示缺药单并进入进度页
                    </Button>
                  </Flex>
                ) : (
                  <Flex vertical gap={10}>
                    <Flex align="center" gap={8}>
                      <Text type="secondary" style={{ fontSize: 12, flexShrink: 0 }}>目标单据</Text>
                      <Select
                        size="small"
                        style={{ flex: 1, minWidth: 0 }}
                        value={activeSimRequest?.id}
                        onChange={(v) => setSimTargetReqId(v)}
                        options={myRequests.map((r) => ({
                          value: r.id,
                          label: `${r.request_no} · ${r.common_name}（${r.status}）`,
                        }))}
                      />
                    </Flex>
                    <div className="ma-sim-btn-grid">
                      {SIMULATE_STAGE_ACTIONS.map((act) => {
                        const isActive = activeSimRequest?.workflow_stage === act.stage;
                        return (
                          <Button
                            key={act.stage}
                            size="small"
                            danger={Boolean(act.danger)}
                            type={isActive ? "primary" : "default"}
                            loading={simulatingStage === act.stage}
                            disabled={Boolean(simulatingStage) && simulatingStage !== act.stage}
                            onClick={() => handleSimulateStage(act.stage)}
                            style={{ textAlign: "left", justifyContent: "space-between", display: "flex", alignItems: "center" }}
                          >
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{act.label}</span>
                            <span style={{ fontSize: 11, opacity: isActive ? 0.9 : 0.65 }}>{act.tag}</span>
                          </Button>
                        );
                      })}
                    </div>
                  </Flex>
                )}
              </Card>

              <Card title="4 条标准演示动线" size="small">
                <Flex vertical gap={10}>
                  {DEMO_PATHS.map((demo, idx) => (
                    <div
                      key={demo.key}
                      className="ma-demo-step"
                      style={{
                        background: token.colorFillAlter,
                        border: `1px solid ${token.colorBorderSecondary}`,
                      }}
                    >
                      <Flex align="flex-start" gap={10} style={{ flex: 1, minWidth: 0 }}>
                        <span className="ma-demo-step-num tabular-nums">{idx + 1}</span>
                        <div style={{ minWidth: 0 }}>
                          <Text strong style={{ fontSize: 13.5, display: "block" }}>
                            {demo.title}
                          </Text>
                          <Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 3 }}>
                            {demo.desc}
                          </Text>
                        </div>
                      </Flex>
                      <Button size="small" onClick={() => handleApplyDemoPath(demo)}>
                        一键演示
                      </Button>
                    </div>
                  ))}
                </Flex>
              </Card>
            </Flex>
          </div>
        </div>
      </div>
    </div>
  );
}
