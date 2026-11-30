import React, { useEffect, useRef, useState } from "react";
import {
  CloseOutlined,
  EllipsisOutlined,
  LeftOutlined,
  MedicineBoxOutlined,
  PlusCircleOutlined,
  RightOutlined,
  SendOutlined,
} from "@ant-design/icons";
import { api } from "../../api";

const GENERAL_PROMPTS = [
  "服用头孢克肟颗粒后可以喝酒吗？",
  "苯磺酸氨氯地平片主要治疗哪种高血压？",
  "盐酸二甲双胍缓释片饭前吃还是饭后吃？",
];

const DRUG_PROMPTS = [
  "该药适用于哪些病症？",
  "该药常规的用法用量？",
  "忘记用药怎么办？",
];

const SCIENCE_ARTICLES = [
  {
    id: "sci-1",
    tag: "高血压",
    tagTone: "green",
    title: "高血压服药冷知识，药师总结 4 个关键点",
    likes: 132,
    question: "苯磺酸氨氯地平片常规用法用量和注意事项？",
    drugId: "YP-1014",
    accent: "linear-gradient(135deg, #dff5ec 0%, #c8e7fb 100%)",
    summary: "长效降压药每日固定时间服药，控释片切勿掰开或嚼碎。",
  },
  {
    id: "sci-2",
    tag: "糖尿病",
    tagTone: "indigo",
    title: "胰岛素与二甲双胍联用，居家控糖别忽略这些细节",
    likes: 186,
    question: "诺和灵30R胰岛素开封后怎么保存？漏打怎么办？",
    drugId: "YP-1010",
    accent: "linear-gradient(135deg, #e5e0ff 0%, #d4e4ff 100%)",
    summary: "未开封 2–8℃ 冷藏禁冷冻，换规格二甲双胍须核对片数。",
  },
  {
    id: "sci-3",
    tag: "儿童用药",
    tagTone: "amber",
    title: "儿童发热退烧药怎么选？避免对乙酰氨基酚重复过量",
    likes: 245,
    question: "对乙酰氨基酚和小儿氨酚黄那敏颗粒能一起吃吗？",
    drugId: "YP-1002",
    accent: "linear-gradient(135deg, #ffedd8 0%, #fde2ec 100%)",
    summary: "复方感冒药常含退热成分，切勿与单方退热药叠加使用。",
  },
  {
    id: "sci-4",
    tag: "安全用药",
    tagTone: "blue",
    title: "吃头孢期间能不能喝酒？停药后至少间隔几天",
    likes: 198,
    question: "服用头孢克肟颗粒后可以喝酒吗？",
    drugId: "YP-1005",
    accent: "linear-gradient(135deg, #dceeff 0%, #e1e6ff 100%)",
    summary: "服用头孢类抗菌药及停药后 7 天内避免饮酒及含酒精食品。",
  },
];

function formatDrugTitle(drug) {
  if (!drug) return "";
  return drug.trade_name ? `${drug.trade_name} · ${drug.common_name}` : drug.common_name;
}

function HospitalCrestIcon() {
  return (
    <span className="ma-ai-hosp-emblem" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 18 18" fill="none">
        <circle cx="9" cy="9" r="8.2" fill="#FFFFFF" />
        <circle cx="9" cy="9" r="6.4" stroke="#4D5CF5" strokeWidth="1.2" />
        <rect x="8.1" y="5.4" width="1.8" height="7.2" rx="0.6" fill="#4D5CF5" />
        <rect x="5.4" y="8.1" width="7.2" height="1.8" rx="0.6" fill="#4D5CF5" />
      </svg>
    </span>
  );
}

/**
 * AI 数智人药师（对齐附图 3 通用入口、附图 4 选药咨询入口及 Figma v3.0 设计稿 5221:14409 / 5221:13377）：
 * - mode="general"：对话/科普顶栏、医院徽标、AI药师清清横幅、「选药提问（已收录 282,068 个药品）」四入口、推荐问法、底部快捷功能与输入栏；
 * - mode="drug"：「用药清单」顶栏、正在咨询的药品卡（更换药品 + 药品说明书 >）、专属问法与实时基于 37 字段说明书作答，支持一键跳转缺药登记。
 */
export default function AiPharmacistScreen({
  clock,
  statusBarIcons,
  wxTargetIcon,
  mode = "general",
  returnSource = "ai_home",
  homeReturnSource = "portal",
  currentOrg,
  consultDrug,
  allDrugs = [],
  onBackToPortal,
  onBackFromDrug,
  onOpenOrgPicker,
  onOpenDrugPicker,
  onTriggerScan,
  onOpenRxSheet,
  onSelectConsultDrug,
  onOpenMonograph,
  onJumpToShortageWithDrug,
  onNotify,
}) {
  const [topTab, setTopTab] = useState("chat");
  const [scienceCat, setScienceCat] = useState("全部");
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState("");
  const [asking, setAsking] = useState(false);
  const [drawerKind, setDrawerKind] = useState(null); // null | "ddi" | "medbox" | "remind"
  const [ddiRules, setDdiRules] = useState([]);
  const [likedIds, setLikedIds] = useState({});
  const scrollRef = useRef(null);

  useEffect(() => {
    setMessages([]);
    setInputText("");
    if (mode === "drug") setTopTab("chat");
  }, [mode, consultDrug?.std_drug_id]);

  useEffect(() => {
    if (scrollRef.current && messages.length > 0) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, asking]);

  const handleAsk = async (rawQuestion, overrideDrugId = "") => {
    const q = String(rawQuestion || inputText).trim();
    if (!q || asking) return;
    setInputText("");
    setTopTab("chat");

    const userMsg = { id: `u-${Date.now()}`, role: "user", text: q };
    setMessages((prev) => [...prev, userMsg]);
    setAsking(true);
    try {
      const targetDrugId = overrideDrugId || (mode === "drug" ? consultDrug?.std_drug_id || "" : "");
      const res = await api.miniappPharmacistAsk({
        question: q,
        std_drug_id: targetDrugId,
        std_org_id: currentOrg?.std_org_id || "",
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "ai",
          sections: res.sections || [],
          answer: res.answer || "",
          drug: res.drug || null,
          citations: res.citations || [],
          ddiAlerts: res.ddi_alerts || [],
          followups: res.followups || [],
        },
      ]);
    } catch (e) {
      onNotify?.(e.message || "药师咨询请求失败");
    } finally {
      setAsking(false);
    }
  };

  const handleOpenDdi = async () => {
    setDrawerKind("ddi");
    if (ddiRules.length > 0) return;
    try {
      const res = await api.miniappDdiHighlights();
      setDdiRules(res.items || []);
    } catch (e) {
      onNotify?.(e.message);
    }
  };

  const handleCopyAnswer = (text) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => onNotify?.("已复制用药指导内容"),
        () => onNotify?.("已选中内容")
      );
    } else {
      onNotify?.("已复制用药指导内容");
    }
  };

  const hospitalName = currentOrg?.dept_name || "通城县人民医院";
  const activePrompts = mode === "drug" ? DRUG_PROMPTS : GENERAL_PROMPTS;
  const filteredScience =
    scienceCat === "全部"
      ? SCIENCE_ARTICLES
      : SCIENCE_ARTICLES.filter((a) => a.tag === scienceCat);

  const medboxDrugs = allDrugs.filter((d) =>
    ["YP-1001", "YP-1010", "YP-1012", "YP-1014"].includes(d.std_drug_id)
  );

  return (
    <div className="ma-ai-root">
      {/* 顶部状态栏与导航栏（严格还原附图 3 / 附图 4） */}
      <div className="ma-topbar ma-ai-topbar">
        <div className="ma-statusbar tabular-nums">
          <span>{clock}</span>
          {statusBarIcons}
        </div>

        <div className="ma-navbar">
          {mode === "drug" ? (
            <button
              type="button"
              className="ma-nav-back"
              aria-label={
                returnSource === "register"
                  ? "返回缺药登记"
                  : returnSource === "progress"
                    ? "返回办理进度"
                    : "返回 AI 药师通用入口"
              }
              title={
                returnSource === "register"
                  ? "返回缺药登记"
                  : returnSource === "progress"
                    ? "返回办理进度"
                    : "返回 AI 药师通用入口"
              }
              onClick={onBackFromDrug}
            >
              <LeftOutlined style={{ fontSize: 17 }} />
            </button>
          ) : (
            <div className="ma-ai-nav-left">
              <button
                type="button"
                className="ma-nav-back"
                aria-label={homeReturnSource === "register" ? "返回缺药登记" : "返回一码管医疗"}
                title={homeReturnSource === "register" ? "返回缺药登记" : "返回一码管医疗"}
                onClick={onBackToPortal}
              >
                <LeftOutlined style={{ fontSize: 16 }} />
              </button>
              <button
                type="button"
                className="ma-nav-back"
                aria-label="新对话"
                title="新对话"
                onClick={() => {
                  setMessages([]);
                  setTopTab("chat");
                }}
              >
                <PlusCircleOutlined style={{ fontSize: 17 }} />
              </button>
            </div>
          )}

          {mode === "drug" ? (
            <span className="ma-nav-title">用药清单</span>
          ) : (
            <div className="ma-ai-center-tabs" role="tablist" aria-label="对话与科普切换">
              <button
                type="button"
                role="tab"
                aria-selected={topTab === "chat"}
                className={`ma-ai-center-tab ${topTab === "chat" ? "is-active" : ""}`}
                onClick={() => setTopTab("chat")}
              >
                对话
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={topTab === "science"}
                className={`ma-ai-center-tab ${topTab === "science" ? "is-active" : ""}`}
                onClick={() => setTopTab("science")}
              >
                科普
              </button>
            </div>
          )}

          <div className="ma-wx-capsule" aria-label="小程序操作胶囊">
            <button
              type="button"
              className="ma-wx-capsule-btn"
              aria-label="切换医院"
              title="切换医院"
              onClick={onOpenOrgPicker}
            >
              <EllipsisOutlined style={{ fontSize: 17 }} />
            </button>
            <span className="ma-wx-capsule-divider" />
            <button
              type="button"
              className="ma-wx-capsule-btn"
              aria-label="返回一码管医疗"
              title="返回一码管医疗"
              onClick={onBackToPortal}
            >
              {wxTargetIcon}
            </button>
          </div>
        </div>
      </div>

      {/* 中间可滚动区域 */}
      <div className="ma-ai-body" ref={scrollRef}>
        {topTab === "science" && mode === "general" ? (
          <div className="ma-sci-wrap">
            <div className="ma-sci-tabs">
              {["全部", "高血压", "糖尿病", "儿童用药", "安全用药"].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`ma-sci-tab ${scienceCat === cat ? "is-active" : ""}`}
                  onClick={() => setScienceCat(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
            <div className="ma-sci-grid">
              {filteredScience.map((art) => (
                <button
                  key={art.id}
                  type="button"
                  className="ma-sci-card"
                  onClick={() => {
                    const target = allDrugs.find((d) => d.std_drug_id === art.drugId);
                    if (target) {
                      onSelectConsultDrug?.(target);
                      setTimeout(() => handleAsk(art.question, target.std_drug_id), 60);
                    } else {
                      handleAsk(art.question);
                    }
                  }}
                >
                  <div className="ma-sci-cover" style={{ background: art.accent }}>
                    <span className="ma-sci-cover-pill">{art.tag}</span>
                    <div className="ma-sci-cover-summary">{art.summary}</div>
                  </div>
                  <div className="ma-sci-card-body">
                    <div className="ma-sci-card-title">{art.title}</div>
                    <div className="ma-sci-card-foot">
                      <span className={`ma-sci-tag is-${art.tagTone}`}>{art.tag}</span>
                      <span className="ma-sci-likes tabular-nums">♡ {art.likes}</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* 头部英雄区：医院紫蓝胶囊 + AI药师清清横幅 + 原版透明女药师人像 */}
            <div className="ma-ai-hero-stack">
              <button
                type="button"
                className="ma-ai-hosp-pill"
                onClick={onOpenOrgPicker}
                title="点击切换所属医院"
              >
                <HospitalCrestIcon />
                <span className="ma-ai-hosp-pill-name">{hospitalName}</span>
                <img
                  src="/icons/figma/refresh.svg"
                  alt=""
                  className="ma-ai-hosp-pill-refresh"
                />
              </button>

              <div className="ma-ai-hero-card">
                <div className="ma-ai-hero-copy">
                  <div className="ma-ai-hero-title">Hi，我是AI药师清清</div>
                  <div className="ma-ai-hero-desc">
                    24小时在线，为你解答用药疑问，守护用药安全～
                  </div>
                </div>
                <img
                  src="/icons/figma/pharmacist-avatar.png"
                  alt="AI药师清清"
                  className="ma-ai-hero-avatar"
                />
              </div>

              {/* 白色重叠功能主卡：通用入口=选药提问四宫格（附图3）；选药入口=正在咨询的药品（附图4） */}
              {mode === "general" ? (
                <div className="ma-ai-main-card">
                  <div className="ma-ai-pick-head">
                    <span className="ma-ai-pick-title">选药提问</span>
                    <span className="ma-ai-pick-count">
                      已收录 <strong className="tabular-nums">282,068</strong> 个药品
                    </span>
                  </div>

                  <div className="ma-ai-action-grid">
                    <button
                      type="button"
                      className="ma-ai-action-item"
                      onClick={() => onTriggerScan?.("box_ocr")}
                    >
                      <img src="/icons/figma/act-box.png" alt="药盒识别" className="ma-ai-action-icon" />
                      <span>药盒识别</span>
                    </button>
                    <span className="ma-ai-action-divider" aria-hidden="true" />
                    <button
                      type="button"
                      className="ma-ai-action-item"
                      onClick={() => onOpenRxSheet?.()}
                    >
                      <img src="/icons/figma/act-rx.png" alt="处方识别" className="ma-ai-action-icon" />
                      <span>处方识别</span>
                    </button>
                    <span className="ma-ai-action-divider" aria-hidden="true" />
                    <button
                      type="button"
                      className="ma-ai-action-item"
                      onClick={() => onTriggerScan?.("barcode")}
                    >
                      <img src="/icons/figma/act-barcode.png" alt="条码识别" className="ma-ai-action-icon" />
                      <span>条码识别</span>
                    </button>
                    <span className="ma-ai-action-divider" aria-hidden="true" />
                    <button
                      type="button"
                      className="ma-ai-action-item"
                      onClick={() => onOpenDrugPicker?.()}
                    >
                      <img src="/icons/figma/act-search.png" alt="药品查询" className="ma-ai-action-icon" />
                      <span>药品查询</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="ma-ai-main-card ma-ai-drug-card">
                  <div className="ma-ai-drug-head">
                    <span className="ma-ai-drug-head-label">正在咨询的药品：</span>
                    <button
                      type="button"
                      className="ma-ai-change-drug-btn"
                      onClick={() => onOpenDrugPicker?.()}
                    >
                      <span>更换药品</span>
                      <img src="/icons/figma/refresh.svg" alt="" width={13} height={13} />
                    </button>
                  </div>

                  {consultDrug && (
                    <>
                      <div className="ma-ai-drug-body">
                        {consultDrug.image_url ? (
                          <img
                            src={consultDrug.image_url}
                            alt={consultDrug.common_name}
                            className="ma-ai-drug-thumb"
                          />
                        ) : (
                          <div className="ma-drug-thumb-fallback">
                            <MedicineBoxOutlined />
                          </div>
                        )}
                        <div className="ma-ai-drug-info">
                          <div className="ma-ai-drug-name">{formatDrugTitle(consultDrug)}</div>
                          <div className="ma-ai-drug-spec">
                            {consultDrug.spec} · {consultDrug.pkg_spec}
                          </div>
                          <div className="ma-ai-drug-mfr">{consultDrug.manufacturer}</div>
                          <div className="ma-ai-drug-tags">
                            <span className="ma-ai-tag-blue">院内药</span>
                            <span className="ma-ai-tag-peach">医保甲类</span>
                            {consultDrug.storage_mode === "cold_chain" && (
                              <span className="ma-cold-tag">2-8℃冷链</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        className="ma-ai-mono-row"
                        onClick={() => onOpenMonograph?.(consultDrug.std_drug_id)}
                      >
                        <span className="ma-ai-mono-row-left">
                          <img src="/icons/figma/monograph.svg" alt="" width={16} height={16} />
                          <span>药品说明书</span>
                        </span>
                        <RightOutlined style={{ fontSize: 12, color: "#8c93a5" }} />
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* 未开始对话时展示「你可以这样问我」推荐问法（完全还原附图 3 / 附图 4） */}
            {messages.length === 0 ? (
              <div className="ma-ai-prompts-block">
                <div className="ma-ai-prompts-title">你可以这样问我</div>
                <div className="ma-ai-prompts-list">
                  {activePrompts.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="ma-ai-prompt-pill"
                      onClick={() => handleAsk(q)}
                    >
                      <img src="/icons/figma/sparkle.svg" alt="" width={15} height={15} />
                      <span>{q}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="ma-ai-chat-stream">
                {messages.map((msg) =>
                  msg.role === "user" ? (
                    <div key={msg.id} className="ma-ai-user-row">
                      <div className="ma-ai-user-bubble">{msg.text}</div>
                    </div>
                  ) : (
                    <div key={msg.id} className="ma-ai-reply-card">
                      {msg.sections.map((sec, idx) => (
                        <div key={idx} className="ma-ai-reply-sec">
                          <div className="ma-ai-reply-sec-title">{sec.title}</div>
                          <div className="ma-ai-reply-sec-body">{sec.content}</div>
                        </div>
                      ))}

                      {msg.citations?.length > 0 && (
                        <div className="ma-ai-reply-source">
                          内容由 AI 基于药品说明书生成 · {msg.citations[0]}
                        </div>
                      )}

                      {msg.drug && (
                        <div className="ma-ai-reply-links">
                          <button
                            type="button"
                            className="ma-ai-reply-chip"
                            onClick={() => onOpenMonograph?.(msg.drug.std_drug_id)}
                          >
                            查看完整说明书
                          </button>
                          {mode === "general" && (
                            <button
                              type="button"
                              className="ma-ai-reply-chip"
                              onClick={() => onSelectConsultDrug?.(msg.drug)}
                            >
                              按该药继续咨询
                            </button>
                          )}
                          {mode === "drug" && returnSource === "register" ? (
                            <button
                              type="button"
                              className="ma-ai-reply-chip is-shortage"
                              onClick={onBackFromDrug}
                            >
                              返回缺药登记表单
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="ma-ai-reply-chip is-shortage"
                              onClick={() => onJumpToShortageWithDrug?.(msg.drug)}
                            >
                              医院缺此药？去缺药登记
                            </button>
                          )}
                        </div>
                      )}

                      <div className="ma-ai-reply-toolbar">
                        <button
                          type="button"
                          className="ma-ai-tool-btn"
                          title="语音播报"
                          onClick={() => onNotify?.("已开启用药指导语音播报")}
                        >
                          <img src="/icons/figma/speaker.svg" alt="朗读" width={16} height={16} />
                        </button>
                        <div className="ma-ai-tool-right">
                          <button
                            type="button"
                            className="ma-ai-tool-btn"
                            title="复制"
                            onClick={() => handleCopyAnswer(msg.answer)}
                          >
                            <img src="/icons/figma/copy.svg" alt="复制" width={15} height={15} />
                          </button>
                          <button
                            type="button"
                            className={`ma-ai-tool-btn ${likedIds[msg.id] === "up" ? "is-liked" : ""}`}
                            title="有帮助"
                            onClick={() => {
                              setLikedIds((p) => ({ ...p, [msg.id]: "up" }));
                              onNotify?.("感谢反馈");
                            }}
                          >
                            <img src="/icons/figma/thumbs-up.svg" alt="赞" width={15} height={15} />
                          </button>
                          <button
                            type="button"
                            className={`ma-ai-tool-btn ${likedIds[msg.id] === "down" ? "is-liked" : ""}`}
                            title="需改进"
                            onClick={() => {
                              setLikedIds((p) => ({ ...p, [msg.id]: "down" }));
                              onNotify?.("已记录反馈，将由临床药师复核");
                            }}
                          >
                            <img src="/icons/figma/thumbs-down.svg" alt="踩" width={15} height={15} />
                          </button>
                        </div>
                      </div>

                      {msg.followups?.length > 0 && (
                        <div className="ma-ai-followup-list">
                          {msg.followups.slice(0, 2).map((fq) => (
                            <button
                              key={fq}
                              type="button"
                              className="ma-ai-prompt-pill is-compact"
                              onClick={() => handleAsk(fq, msg.drug?.std_drug_id || "")}
                            >
                              <img src="/icons/figma/sparkle.svg" alt="" width={13} height={13} />
                              <span>{fq}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                )}
                {asking && (
                  <div className="ma-ai-reply-card is-loading">AI 药师清清正在对照说明书核查...</div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* 底部固定区：4 项快捷胶囊 + 圆角提问栏 + 免责提示（还原附图 3 / 附图 4） */}
      <div className="ma-ai-dock">
        <div className="ma-ai-chip-row">
          <button type="button" className="ma-ai-chip" onClick={() => onOpenRxSheet?.()}>
            <img src="/icons/figma/chip-rx.png" alt="" width={18} height={18} />
            <span>我的处方</span>
          </button>
          <button type="button" className="ma-ai-chip" onClick={() => setDrawerKind("medbox")}>
            <img src="/icons/figma/chip-box.png" alt="" width={18} height={18} />
            <span>我的药箱</span>
          </button>
          <button type="button" className="ma-ai-chip" onClick={() => setDrawerKind("remind")}>
            <img src="/icons/figma/chip-remind.png" alt="" width={18} height={18} />
            <span>用药提醒</span>
          </button>
          <button type="button" className="ma-ai-chip" onClick={handleOpenDdi}>
            <img src="/icons/figma/chip-ddi.png" alt="" width={18} height={18} />
            <span>相互作用</span>
          </button>
        </div>

        <form
          className="ma-ai-input-bar"
          onSubmit={(e) => {
            e.preventDefault();
            handleAsk(inputText);
          }}
        >
          <button
            type="button"
            className="ma-ai-input-icon"
            aria-label="拍照识药或处方"
            title="拍药盒 / 拍处方"
            onClick={() => onTriggerScan?.("box_ocr")}
          >
            <img src="/icons/figma/camera.svg" alt="" width={20} height={20} />
          </button>
          <input
            className="ma-ai-input"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={
              mode === "drug" && consultDrug
                ? `咨询「${consultDrug.common_name}」用药问题`
                : "请输入您要咨询的问题"
            }
          />
          {inputText.trim() ? (
            <button type="submit" className="ma-ai-send-btn" aria-label="发送问题">
              <SendOutlined style={{ fontSize: 13 }} />
            </button>
          ) : (
            <button
              type="button"
              className="ma-ai-input-icon"
              aria-label="语音提问"
              onClick={() => handleAsk(activePrompts[0])}
              title="点击示例语音快问"
            >
              <img src="/icons/figma/voice.svg" alt="" width={20} height={20} />
            </button>
          )}
        </form>

        <div className="ma-ai-disclaimer">内容仅供参考 具体用药请咨询医师或药师</div>
        <div className="ma-home-indicator" />
      </div>

      {/* 底部工具快捷弹窗：相互作用 / 我的药箱 / 用药提醒 */}
      {drawerKind && (
        <div
          className="ma-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerKind(null);
          }}
        >
          <div className="ma-sheet is-medium">
            <div className="ma-sheet-header">
              <span className="ma-sheet-title">
                {drawerKind === "ddi"
                  ? "常见药物相互作用（DDI 库）"
                  : drawerKind === "medbox"
                    ? "我的家庭药箱（点击进入咨询）"
                    : "用药提醒计划"}
              </span>
              <button
                type="button"
                className="ma-sheet-close"
                aria-label="关闭"
                onClick={() => setDrawerKind(null)}
              >
                <CloseOutlined />
              </button>
            </div>
            <div className="ma-sheet-list">
              {drawerKind === "ddi" &&
                ddiRules.map((rule) => (
                  <div key={rule.id} className="ma-ddi-card">
                    <div className="ma-ddi-head">
                      <strong>
                        {rule.drug_a_common} + {rule.drug_b_common}
                      </strong>
                      <span
                        className={`ma-ddi-level is-${
                          rule.risk_level === "禁用" || rule.risk_level === "重度" ? "high" : "mid"
                        }`}
                      >
                        {rule.risk_level}
                      </span>
                    </div>
                    <div className="ma-ddi-detail">{rule.detail}</div>
                    <div className="ma-ddi-basis">{rule.monograph_basis}</div>
                  </div>
                ))}

              {drawerKind === "medbox" &&
                medboxDrugs.map((drug) => (
                  <div key={drug.std_drug_id} className="ma-drug-option">
                    {drug.image_url ? (
                      <img src={drug.image_url} alt={drug.common_name} className="ma-drug-option-img" />
                    ) : (
                      <div className="ma-drug-thumb-fallback" style={{ width: 52, height: 52 }}>
                        <MedicineBoxOutlined />
                      </div>
                    )}
                    <div className="ma-drug-option-body">
                      <div className="ma-drug-option-name">{formatDrugTitle(drug)}</div>
                      <div className="ma-drug-option-spec">
                        {drug.spec} · {drug.pkg_spec}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="ma-pick-btn"
                      onClick={() => {
                        setDrawerKind(null);
                        onSelectConsultDrug?.(drug);
                      }}
                    >
                      咨询
                    </button>
                  </div>
                ))}

              {drawerKind === "remind" && (
                <div className="ma-remind-list">
                  <div className="ma-remind-item">
                    <div>
                      <div className="ma-remind-time tabular-nums">07:30 · 早餐前 30 分钟</div>
                      <div className="ma-remind-drug">诺和灵 30R 胰岛素（冷链保存）</div>
                    </div>
                    <span className="ma-status-pill is-done">已开启</span>
                  </div>
                  <div className="ma-remind-item">
                    <div>
                      <div className="ma-remind-time tabular-nums">08:00 · 随餐口服</div>
                      <div className="ma-remind-drug">络活喜 苯磺酸氨氯地平片 5mg × 1 片</div>
                    </div>
                    <span className="ma-status-pill is-done">已开启</span>
                  </div>
                  <div className="ma-remind-item">
                    <div>
                      <div className="ma-remind-time tabular-nums">20:30 · 睡前嚼服</div>
                      <div className="ma-remind-drug">顺尔宁 孟鲁司特钠咀嚼片 4mg × 1 片</div>
                    </div>
                    <span className="ma-status-pill is-pending">按医嘱</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
