import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, Col, Flex, Row, Space, Statistic, Tooltip, Typography, theme } from "antd";
import {
  ArrowRightOutlined,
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
  PlusOutlined,
  QrcodeOutlined,
  RightOutlined,
  SearchOutlined,
  SunOutlined,
} from "@ant-design/icons";
import { api } from "../api";
import "./miniapp.css";

const { Text, Title } = Typography;

const MAX_DRUGS = 3;
const AGE_GROUPS = ["儿童", "成人", "老年"];
const CONTACT_CACHE_KEY = "dsh-miniapp-contact-map";
const PHONE_SHELL_WIDTH = 414;
const PHONE_SHELL_HEIGHT = 868;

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
    key: "ibuprofen",
    orgId: "hf_lead",
    orgLabel: "鹤峰中心医院",
    mode: "box_ocr",
    ageGroup: "儿童",
    title: "拍药盒识别「美林布洛芬混悬液」→ 鹤峰中心医院",
    desc: "提交后医院端待办 +1，展示泰诺林防重复用药提示与通城临期余量调剂。",
  },
  {
    key: "insulin",
    orgId: "hf_rm",
    orgLabel: "容美镇中心卫生院",
    mode: "barcode",
    ageGroup: "老年",
    title: "扫条码识别「诺和灵 30R 胰岛素」→ 容美镇中心卫生院",
    desc: "医院端自动标出 2–8℃ 冷链储运双项复核与牵头院余量调剂。",
  },
  {
    key: "metformin",
    orgId: "tc_js",
    orgLabel: "隽水镇社区卫生服务中心",
    searchKeyword: "二甲双胍",
    targetDrugId: "YP-1011",
    ageGroup: "成人",
    title: "搜索「盐酸二甲双胍片 0.5g」→ 隽水镇社区卫生服务中心",
    desc: "展示普通片与缓释片不可 1:1 互换、0.25g 规格片数翻倍换算两条红线。",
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

function currentClockText() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function StatusBarIcons() {
  return (
    <span className="ma-status-icons" aria-hidden="true">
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
}) {
  const { token } = theme.useToken();

  const [clock, setClock] = useState(currentClockText);
  const [phoneScale, setPhoneScale] = useState(computePhoneScale);
  const [selectedOrg, setSelectedOrg] = useState("hf_lead");
  const [phoneView, setPhoneView] = useState("register");
  const [drugSheetOpen, setDrugSheetOpen] = useState(false);
  const [orgSheetOpen, setOrgSheetOpen] = useState(false);

  const [allDrugs, setAllDrugs] = useState([]);
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [drugResults, setDrugResults] = useState([]);
  const [loadingDrugs, setLoadingDrugs] = useState(false);

  const [selectedDrugs, setSelectedDrugs] = useState([]);
  const [recognizingMode, setRecognizingMode] = useState(null);

  const [patientAlias, setPatientAlias] = useState("陈**");
  const [contactPhone, setContactPhone] = useState("");
  const [contactByReqNo, setContactByReqNo] = useState(readContactCache);
  const [ageGroup, setAgeGroup] = useState(null);
  const [expectedDate, setExpectedDate] = useState("2026-11-30");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const confirmedDrugs = useRef([]);
  const [submissionNotice, setSubmissionNotice] = useState("");

  const [progress, setProgress] = useState(null);
  const [innerToast, setInnerToast] = useState("");
  const toastTimerRef = useRef(null);
  const mountedRef = useRef(true);

  const receiptReady = progress?.org === selectedOrg;
  const myRequests = receiptReady ? progress.items : [];
  const pendingCount = myRequests.filter((r) => ["待核实", "处理中"].includes(r.status)).length;

  const currentOrgObj = useMemo(
    () => orgs.find((o) => o.std_org_id === selectedOrg) || null,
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
    if (!drugSheetOpen && !orgSheetOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setDrugSheetOpen(false);
        setOrgSheetOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drugSheetOpen, orgSheetOpen]);

  const loadBriefForDrug = async (drugId) => {
    try {
      const det = await api.monograph(drugId);
      if (!mountedRef.current) return;
      const fmap = Object.fromEntries(det.fields_37.map((f) => [f.key, f.value]));
      const briefCard = {
        indication_label: det.display_indication_label,
        indication: fmap.indication || "",
        dosage: fmap.dosage || "",
        warnings: fmap.warnings || "",
        children: fmap.warningsChildren || det.population_fallback_note || "",
        storage: fmap.storage || "",
        amend_date: det.master.amend_date,
      };
      setSelectedDrugs((prev) =>
        prev.map((entry) =>
          entry.drug.std_drug_id === drugId ? { ...entry, briefCard, loadingBrief: false } : entry
        )
      );
    } catch (e) {
      if (!mountedRef.current) return;
      setSelectedDrugs((prev) =>
        prev.map((entry) =>
          entry.drug.std_drug_id === drugId ? { ...entry, loadingBrief: false } : entry
        )
      );
      onToast?.(e.message, "error");
    }
  };

  const addDrugEntry = (drug, { sourceChannel, recNote = "", briefCard = null, closeSheet = true } = {}) => {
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
      qty: 1,
      sourceChannel: sourceChannel || "搜索选药",
      recNote,
      briefCard,
      loadingBrief: !briefCard,
    };
    setSelectedDrugs((prev) => [...prev, nextEntry]);
    if (closeSheet) setDrugSheetOpen(false);
    if (!briefCard) {
      loadBriefForDrug(drug.std_drug_id);
    }
    return true;
  };

  const handleRecognize = async (mode, { replaceList = false } = {}) => {
    if (!replaceList && selectedDrugs.length >= MAX_DRUGS) {
      showInnerToast(`单次最多添加 ${MAX_DRUGS} 个药品`);
      return;
    }
    setRecognizingMode(mode);
    try {
      const res = await api.miniappRecognize(mode);
      if (!mountedRef.current) return;
      if (replaceList) {
        setSelectedDrugs([
          {
            requestId: crypto.randomUUID(),
            drug: res.drug,
            qty: 1,
            sourceChannel: res.source_channel,
            recNote: res.recognition_note,
            briefCard: res.brief_card,
            loadingBrief: false,
          },
        ]);
        setDrugSheetOpen(false);
      } else {
        addDrugEntry(res.drug, {
          sourceChannel: res.source_channel,
          recNote: res.recognition_note,
          briefCard: res.brief_card,
          closeSheet: true,
        });
      }
      showInnerToast(`已识别：${formatDrugTitle(res.drug)}`);
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      if (mountedRef.current) setRecognizingMode(null);
    }
  };

  const handleApplyDemoPath = async (demo) => {
    if (submittingRef.current) return;
    confirmedDrugs.current = [];
    setSubmissionNotice("");
    setSelectedOrg(demo.orgId);
    setAgeGroup(demo.ageGroup);
    setPhoneView("register");
    setOrgSheetOpen(false);
    setDrugSheetOpen(false);

    if (demo.mode) {
      await handleRecognize(demo.mode, { replaceList: true });
      return;
    }

    const found =
      allDrugs.find((d) => d.std_drug_id === demo.targetDrugId) ||
      allDrugs.find((d) => d.common_name.includes(demo.searchKeyword || ""));
    if (found) {
      setSelectedDrugs([
        {
          requestId: crypto.randomUUID(),
          drug: found,
          qty: 1,
          sourceChannel: "搜索选药",
          recNote: `已匹配试点标准品规（${found.license_info}）`,
          briefCard: null,
          loadingBrief: true,
        },
      ]);
      loadBriefForDrug(found.std_drug_id);
      showInnerToast(`已填入：${formatDrugTitle(found)}`);
    } else {
      setSearchInput(demo.searchKeyword || "");
      setSearchQuery(demo.searchKeyword || "");
      setDrugSheetOpen(true);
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
      ageGroup &&
      selectedDrugs.length > 0 &&
      selectedDrugs.every((item) => Boolean(item.briefCard)) &&
      receiptReady
  );

  const handleSubmit = async (e) => {
    e?.preventDefault();
    if (submittingRef.current) return;
    if (!selectedOrg) {
      showInnerToast("请先选择咨询医院");
      setOrgSheetOpen(true);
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
    if (!ageGroup) {
      showInnerToast("请选择用药人群");
      return;
    }
    if (selectedDrugs.length === 0) {
      showInnerToast("请先点击「添加药品」选择药品");
      setDrugSheetOpen(true);
      return;
    }
    if (selectedDrugs.some((item) => !item.briefCard)) {
      showInnerToast("药品说明书要点正在加载，请稍候");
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
          age_group: ageGroup,
          source_channel: entry.sourceChannel,
          requested_qty: Number(entry.qty || 1),
          expected_date: expectedDate || "2026-11-30",
          contact_phone: contactPhone.trim(),
        };
        const { item } = await api.submitShortage({ ...payload, client_request_id: entry.requestId });
        confirmedDrugs.current.push(formatDrugTitle(item));
        createdItems.push(item);
        setSelectedDrugs((prev) => prev.filter((selected) => selected.requestId !== entry.requestId));
      }
      confirmedDrugs.current = [];
      setPhoneView("progress");
      const first = createdItems[0];
      if (createdItems.length === 1) {
        onToast?.(`缺药单 ${first.request_no} 已提交至${first.dept_name}，药师端已实时更新。`, "success");
        showInnerToast("提交成功，可在办理进度查看回复");
      } else {
        onToast?.(
          `已向${first.dept_name}提交 ${createdItems.length} 笔缺药登记（首单 ${first.request_no}），药师端已实时更新。`,
          "success"
        );
        showInnerToast(`已提交 ${createdItems.length} 个药品缺药登记`);
      }
    } catch (err) {
      const done = confirmedDrugs.current.join("、");
      setSubmissionNotice((done ? `已登记：${done}。` : "") + `请重试清单中剩余的 ${selectedDrugs.length - createdItems.length} 项。${err.message || ""}`);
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

  const handleOpenDrugSheet = () => {
    if (selectedDrugs.length >= MAX_DRUGS) {
      showInnerToast(`最多可添加 ${MAX_DRUGS} 个药品`);
      return;
    }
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
            AI 数智人药师 · 患者小程序演示入口
          </Text>
        </Flex>

        <Space size={8} wrap>
          <Button size="small" icon={<MedicineBoxOutlined />} onClick={() => onGoHospital(selectedOrg)}>
            医院药师端
          </Button>
          <Button size="small" type="primary" icon={<BankOutlined />} onClick={onGoCommission}>
            省卫健委端
          </Button>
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
              <div className="ma-screen">
                <div className="ma-topbar">
                  <div className="ma-statusbar tabular-nums">
                    <span>{clock}</span>
                    <StatusBarIcons />
                  </div>

                  <div className="ma-navbar">
                    <button
                      type="button"
                      className="ma-nav-back"
                      aria-label={phoneView === "progress" ? "返回缺药登记" : "返回医院药师端"}
                      title={phoneView === "progress" ? "返回缺药登记" : "返回医院药师端"}
                      onClick={() => {
                        if (phoneView === "progress") {
                          setPhoneView("register");
                        } else {
                          onGoHospital(selectedOrg);
                        }
                      }}
                    >
                      <LeftOutlined style={{ fontSize: 17 }} />
                    </button>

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
                        aria-label="退出小程序并进入医院药师端"
                        title="返回医院药师端"
                        onClick={() => onGoHospital(selectedOrg)}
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
                          <div>可在办理进度查看药师回复</div>
                          <div>手机号仅供本院审批药师就这笔登记回电</div>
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
                        <button
                          type="button"
                          className="ma-form-row is-clickable"
                          onClick={() => setOrgSheetOpen(true)}
                        >
                          <span className="ma-field-label">
                            咨询医院<span className="ma-required">*</span>
                          </span>
                          <span className={`ma-field-value ${currentOrgObj ? "" : "is-placeholder"}`}>
                            <span className="ma-field-value-text">
                              {currentOrgObj ? currentOrgObj.dept_name : "请选择医共体单位"}
                            </span>
                            <RightOutlined className="ma-field-chevron" />
                          </span>
                        </button>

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
                            placeholder="请填写姓名（脱敏）"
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
                          <span className="ma-field-label">
                            用药人群<span className="ma-required">*</span>
                          </span>
                          <div className="ma-age-group" role="radiogroup" aria-label="用药人群">
                            {AGE_GROUPS.map((group) => (
                              <button
                                key={group}
                                type="button"
                                role="radio"
                                aria-checked={ageGroup === group}
                                className={`ma-age-chip ${ageGroup === group ? "is-active" : ""}`}
                                onClick={() => setAgeGroup(group)}
                              >
                                {group}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="ma-form-row">
                          <label htmlFor="ma-expected-date" className="ma-field-label">
                            期望领药<span className="ma-required">*</span>
                          </label>
                          <input
                            id="ma-expected-date"
                            type="date"
                            className="ma-clean-date tabular-nums"
                            value={expectedDate}
                            onChange={(e) => setExpectedDate(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="ma-card ma-demand-card">
                        {submissionNotice && <div role="status" className="ma-selected-note">{submissionNotice}</div>}
                        <div className="ma-demand-header">
                          <span className="ma-demand-title">
                            缺药需求<span className="ma-required">*</span>
                            <span className="ma-demand-limit">（最多可添加三个药品）</span>
                          </span>
                        </div>

                        {selectedDrugs.length > 0 && (
                          <div className="ma-selected-list">
                            {selectedDrugs.map((entry) => {
                              const { drug, qty, sourceChannel, briefCard, loadingBrief } = entry;
                              return (
                                <div key={drug.std_drug_id} className="ma-selected-item">
                                  <div className="ma-selected-top">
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

                                    <div className="ma-drug-meta">
                                      <div className="ma-drug-title-line">
                                        <span className="ma-in-hosp-tag">院内药</span>
                                        {drug.storage_mode === "cold_chain" && (
                                          <span className="ma-cold-tag">2-8℃冷链</span>
                                        )}
                                        <span className="ma-drug-name">{formatDrugTitle(drug)}</span>
                                      </div>
                                      <div className="ma-drug-sub">
                                        {drug.spec} · {drug.pkg_spec}
                                      </div>
                                      <div className="ma-drug-sub">{drug.manufacturer}</div>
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

                                  {loadingBrief ? (
                                    <div className="ma-selected-note">正在核对药品说明书要点...</div>
                                  ) : (
                                    briefCard && (
                                      <div className="ma-selected-note">
                                        <div>
                                          <strong>{briefCard.indication_label}：</strong>
                                          {briefCard.indication.slice(0, 48)}
                                          {briefCard.indication.length > 48 ? "…" : ""}
                                        </div>
                                        {briefCard.warnings && (
                                          <div className="ma-selected-note-warn">
                                            <strong>警示：</strong>
                                            {briefCard.warnings.slice(0, 44)}
                                            {briefCard.warnings.length > 44 ? "…" : ""}
                                          </div>
                                        )}
                                      </div>
                                    )
                                  )}

                                  <div className="ma-selected-foot">
                                    <Flex align="center" gap={8}>
                                      <span className="ma-channel-chip">{sourceChannel}</span>
                                      <button
                                        type="button"
                                        className="ma-mono-link"
                                        onClick={() => onOpenMonograph(drug.std_drug_id)}
                                      >
                                        <FileTextOutlined style={{ fontSize: 11 }} />
                                        <span>说明书</span>
                                      </button>
                                    </Flex>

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
                            onClick={handleOpenDrugSheet}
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
                      <div className="ma-notice">
                        <div className="ma-notice-text">
                          <div>{currentOrgObj?.dept_name || "当前医院"}</div>
                          <div>仅展示本浏览器在该院提交的缺药回执</div>
                        </div>
                        <button
                          type="button"
                          className="ma-progress-pill"
                          onClick={() => setOrgSheetOpen(true)}
                        >
                          <span>切换医院</span>
                          <RightOutlined style={{ fontSize: 10 }} />
                        </button>
                      </div>

                      {!receiptReady ? (
                        <div className="ma-empty-box">正在同步该院登记回执...</div>
                      ) : myRequests.length === 0 ? (
                        <div className="ma-empty-box">
                          <MedicineBoxOutlined style={{ fontSize: 28, color: "#a5a9f8", marginBottom: 8 }} />
                          <div style={{ fontSize: 14, color: "#4e5466", fontWeight: 500 }}>
                            本院暂无登记记录
                          </div>
                          <div style={{ fontSize: 12, marginTop: 4 }}>
                            提交缺药需求后，药师核实与回复将实时同步至此
                          </div>
                        </div>
                      ) : (
                        myRequests.map((req) => {
                          return (
                            <div key={req.id} className="ma-progress-card">
                              <div className="ma-progress-top">
                                {req.image_url ? (
                                  <img
                                    src={req.image_url}
                                    alt={req.common_name}
                                    className="ma-drug-thumb"
                                  />
                                ) : (
                                  <div className="ma-drug-thumb-fallback">
                                    <MedicineBoxOutlined />
                                  </div>
                                )}

                                <div className="ma-drug-meta">
                                  <Flex justify="space-between" align="flex-start" gap={8}>
                                    <span className="ma-drug-name">
                                      {formatDrugTitle(req)}
                                    </span>
                                    <span className={statusPillClass(req.status)}>{req.status}</span>
                                  </Flex>
                                  <div className="ma-drug-sub tabular-nums">
                                    {req.pkg_spec && `${req.pkg_spec} · `}
                                    需求 {req.requested_qty}
                                    {req.requested_unit} · {req.source_channel}
                                    {contactByReqNo[req.request_no] ? ` · ${contactByReqNo[req.request_no]}` : ""}
                                  </div>
                                  <Flex justify="space-between" align="center" gap={8} style={{ marginTop: 3 }}>
                                    <span className="ma-drug-sub tabular-nums" style={{ marginTop: 0 }}>
                                      {req.request_no}
                                    </span>
                                    <span
                                      className="tabular-nums"
                                      style={{ fontSize: 11.5, color: "#9ba1b0", flexShrink: 0 }}
                                    >
                                      {req.created_at.slice(5, 16)}
                                    </span>
                                  </Flex>
                                </div>
                              </div>

                              {req.resolution_note && (
                                <div className="ma-reply-box">
                                  <strong>药师回复：</strong>
                                  {req.resolution_note}
                                </div>
                              )}

                              {req.std_drug_id && (
                                <Flex justify="flex-end" style={{ marginTop: 8 }}>
                                  <button
                                    type="button"
                                    className="ma-mono-link"
                                    onClick={() => onOpenMonograph(req.std_drug_id)}
                                  >
                                    <FileTextOutlined style={{ fontSize: 11 }} />
                                    <span>查看说明书</span>
                                  </button>
                                </Flex>
                              )}
                            </div>
                          );
                        })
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

                {innerToast && (
                  <div className="ma-inner-toast" role="status" aria-live="polite">
                    {innerToast}
                  </div>
                )}

                {drugSheetOpen && (
                  <div
                    className="ma-sheet-backdrop"
                    role="dialog"
                    aria-modal="true"
                    aria-label="请选择你要登记的药品"
                    onClick={(e) => {
                      if (e.target === e.currentTarget) setDrugSheetOpen(false);
                    }}
                  >
                    <div className="ma-sheet is-tall">
                      <div className="ma-sheet-header">
                        <span className="ma-sheet-title">请选择你要登记的药品</span>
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

                      <div className="ma-quick-scan-row">
                        <button
                          type="button"
                          className="ma-scan-pill"
                          disabled={recognizingMode !== null}
                          onClick={() => handleRecognize("box_ocr")}
                        >
                          <CameraOutlined />
                          <span>{recognizingMode === "box_ocr" ? "识别中..." : "拍药盒"}</span>
                        </button>
                        <button
                          type="button"
                          className="ma-scan-pill"
                          disabled={recognizingMode !== null}
                          onClick={() => handleRecognize("barcode")}
                        >
                          <BarcodeOutlined />
                          <span>{recognizingMode === "barcode" ? "识别中..." : "扫条码"}</span>
                        </button>
                        <button
                          type="button"
                          className="ma-scan-pill"
                          disabled={recognizingMode !== null}
                          onClick={() => handleRecognize("rx_code")}
                        >
                          <QrcodeOutlined />
                          <span>{recognizingMode === "rx_code" ? "识别中..." : "处方码"}</span>
                        </button>
                      </div>

                      <div className="ma-sheet-list">
                        {loadingDrugs ? (
                          <div style={{ padding: "28px 0", textAlign: "center", color: "#86909c", fontSize: 13 }}>
                            正在搜索药品目录...
                          </div>
                        ) : drugResults.length === 0 ? (
                          <div style={{ padding: "28px 0", textAlign: "center", color: "#86909c", fontSize: 13 }}>
                            未找到匹配药品，请尝试其他名称或扫码识别
                          </div>
                        ) : (
                          drugResults.map((drug) => {
                            const picked = selectedDrugIds.has(drug.std_drug_id);
                            return (
                              <div key={drug.std_drug_id} className="ma-drug-option">
                                {drug.image_url ? (
                                  <img
                                    src={drug.image_url}
                                    alt={drug.common_name}
                                    className="ma-drug-option-img"
                                  />
                                ) : (
                                  <div className="ma-drug-thumb-fallback" style={{ width: 60, height: 60 }}>
                                    <MedicineBoxOutlined />
                                  </div>
                                )}

                                <div className="ma-drug-option-body">
                                  <div className="ma-drug-option-title">
                                    <span className="ma-in-hosp-tag">院内药</span>
                                    {drug.storage_mode === "cold_chain" && (
                                      <span className="ma-cold-tag">冷链</span>
                                    )}
                                    <span className="ma-drug-option-name">{formatDrugTitle(drug)}</span>
                                  </div>
                                  <div className="ma-drug-option-spec">
                                    {drug.spec} · {drug.pkg_spec}
                                  </div>
                                  <div className="ma-drug-option-mfr">{drug.manufacturer}</div>
                                </div>

                                <button
                                  type="button"
                                  className={`ma-pick-btn ${picked ? "is-picked" : ""}`}
                                  disabled={picked}
                                  onClick={() =>
                                    addDrugEntry(drug, {
                                      sourceChannel: "搜索选药",
                                      recNote: `已选中试点目录品规（${drug.license_info}）`,
                                    })
                                  }
                                >
                                  {picked ? "已选" : "选择"}
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {orgSheetOpen && (
                  <div
                    className="ma-sheet-backdrop"
                    role="dialog"
                    aria-modal="true"
                    aria-label="选择咨询医院"
                    onClick={(e) => {
                      if (e.target === e.currentTarget) setOrgSheetOpen(false);
                    }}
                  >
                    <div className="ma-sheet is-medium">
                      <div className="ma-sheet-header">
                        <span className="ma-sheet-title">选择咨询医院</span>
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
                                  {active && <CheckOutlined style={{ color: "#554cf5", fontSize: 15 }} />}
                                </button>
                              );
                            })}
                          </div>
                        ))}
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
                <Flex justify="space-between" align="center" wrap="wrap" gap={8} style={{ marginBottom: 14 }}>
                  <Title level={4} style={{ margin: 0 }}>
                    {currentOrgObj?.dept_name || "患者小程序实时联动"}
                  </Title>
                  <Space size={6}>
                    <Button
                      size="small"
                      type={phoneView === "register" ? "primary" : "default"}
                      onClick={() => setPhoneView("register")}
                    >
                      缺药登记页
                    </Button>
                    <Button
                      size="small"
                      type={phoneView === "progress" ? "primary" : "default"}
                      onClick={() => setPhoneView("progress")}
                    >
                      办理进度（{myRequests.length}）
                    </Button>
                  </Space>
                </Flex>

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

                <Space wrap size={10}>
                  <Button
                    type="primary"
                    icon={<ArrowRightOutlined />}
                    iconPlacement="end"
                    onClick={() => onGoHospital(selectedOrg)}
                  >
                    进入医院药师工作台处置
                  </Button>
                  <Button icon={<BankOutlined />} onClick={onGoCommission}>
                    进入省卫健委监管端
                  </Button>
                </Space>
              </Card>

              <Card title="3 条标准演示路径" size="small">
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
                        一键填入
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
