import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Dropdown, Flex, Space, Typography, theme } from "antd";
import {
  ArrowUpOutlined,
  CalendarOutlined,
  CloseOutlined,
  DownloadOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  SafetyCertificateOutlined,
  UserSwitchOutlined,
} from "@ant-design/icons";
import {
  Actions,
  Bubble,
  FileCard,
  Prompts,
  Sender,
  Sources,
  Suggestion,
  Think,
  ThoughtChain,
  Welcome,
} from "@ant-design/x";
import XMarkdown from "@ant-design/x-markdown";
import AgentHandoffCard from "./governance/AgentHandoffCard";

const { Text } = Typography;

const SkillIcon = ({ size = 14 }) => (
  <img
    src="/icons/skill-icon.png"
    alt=""
    width={size}
    height={size}
    className="wb-skill-icon"
  />
);

const AgentAvatarIcon = ({ size = 28 }) => (
  <img
    src="/icons/agent-icon.png"
    alt="药事智能体"
    width={size}
    height={size}
    style={{ display: "block", borderRadius: Math.round(size * 0.24), flexShrink: 0 }}
  />
);

/**
 * 渐进式流式 Markdown 渲染器：
 * - 结合实时 SSE token 增量与 requestAnimationFrame 自适应速率平滑步进，杜绝整篇内容瞬间弹出；
 * - 使用 @ant-design/x-markdown 原生 incremental + enableAnimation（逐句淡入）+ tail 光标过渡；
 * - 自动适配 prefers-reduced-motion，并在历史回看或用户打断时立即落定完整内容。
 */
function StreamingMarkdown({ content = "", running = false, revealDone = false, isDark = false, onRevealDone }) {
  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const [shownLen, setShownLen] = useState(() => (revealDone || reducedMotion ? content.length : 0));
  const doneCalledRef = useRef(revealDone);
  const carryRef = useRef(0);

  useEffect(() => {
    if (revealDone || reducedMotion) {
      setShownLen(content.length);
      if (!doneCalledRef.current && !running && content.length > 0) {
        doneCalledRef.current = true;
        onRevealDone?.();
      }
      return;
    }

    if (shownLen >= content.length) {
      if (!running && content.length > 0 && !doneCalledRef.current) {
        doneCalledRef.current = true;
        onRevealDone?.();
      }
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();

    const step = (now) => {
      const dt = Math.min(0.05, Math.max(0.008, (now - lastTs) / 1000));
      lastTs = now;

      setShownLen((prev) => {
        const remaining = content.length - prev;
        if (remaining <= 0) return prev;
        // 按剩余长度自适应放出速率：短文从容渐显、长报告平稳提速不拖沓
        const cps = Math.min(240, Math.max(72, remaining * 0.48));
        carryRef.current += cps * dt;
        const delta = Math.floor(carryRef.current);
        if (delta <= 0) return prev;
        carryRef.current -= delta;
        let next = Math.min(content.length, prev + delta);
        // 避免把代理对 emoji 或连续空格切半，保证渲染平滑不抖动
        while (next < content.length && content.charCodeAt(next) >= 0xdc00 && content.charCodeAt(next) <= 0xdfff) {
          next += 1;
        }
        return next;
      });

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [content, running, revealDone, reducedMotion, shownLen >= content.length]);

  const visibleText = revealDone || reducedMotion ? content : content.slice(0, shownLen);
  const isAnimating = !revealDone && (running || shownLen < content.length);

  return (
    <div className={`dsh-xmarkdown ${isDark ? "x-markdown-dark" : "x-markdown-light"}`}>
      <XMarkdown
        content={visibleText}
        streaming={{
          hasNextChunk: isAnimating,
          incremental: true,
          incompleteMarkdown: "complete",
          enableAnimation: !reducedMotion && !revealDone,
          animationConfig: {
            fadeDuration: 280,
            easing: "ease-out",
            splitBy: "sentence",
          },
          tail: isAnimating && !reducedMotion,
        }}
      />
    </div>
  );
}

/**
 * 标准 Ant Design X 智能体对话面板（统一承载日常问数、核查技能与月度报告编制）：
 * 1) 空态（未提问）：居中欢迎抬头 + 5 项药学工作场景胶囊 + 双层圆角 Sender（左下角「技能」按钮 + / 触发）+ 联动 3 条推荐问题胶囊；
 * 2) 对话态（已提问）：上方 Bubble.List 独立滚动展示逐步显现的正文与默认收起的思考/工具链，
 *    支持一键下载无红头的普通 Word 版报告（.docx），Sender 始终固定在视口最底部。
 */
const WORK_SCENES = [
  { id: "data-analysis", label: "数据分析" },
  { id: "write-report", label: "撰写报告" },
  { id: "plan-drafting", label: "方案制定" },
  { id: "drug-lookup", label: "用药查询" },
  { id: "deep-research", label: "深度研判" },
];

export default function AgentChatPane({
  thread = null,
  running = false,
  skills = [],
  scope,
  scopeOptions = [],
  onChangeScope,
  month,
  months = [],
  onChangeMonth,
  modelName = "deepseek-flash",
  keyConfigured = true,
  isDark = false,
  contextPlaceholder = "",
  onSubmitQuestion,
  onCancelRun,
  onExportTurnBrief,
  onToggleTurnHandoff,
  onRevealDone,
  onOpenMonograph,
  onToast,
}) {
  const [inputVal, setInputVal] = useState("");
  const [selectedSkillId, setSelectedSkillId] = useState("");
  const [selectedSceneId, setSelectedSceneId] = useState("");
  const [showCitations, setShowCitations] = useState(true);
  const [exportingTurnId, setExportingTurnId] = useState(null);
  const senderRef = useRef(null);
  const { token } = theme.useToken();

  const allSkills = useMemo(() => {
    const hasMonthly = skills.some((s) => s.id === "monthly-redhead-report");
    if (hasMonthly) return skills;
    return [
      ...skills,
      {
        id: "monthly-redhead-report",
        name: "月度供需报告",
        prompt: `编制 ${month} 月药品供需监测、14天断货预警与跨院余缺撮合月度分析报告。`,
      },
    ];
  }, [skills, month]);

  const activeSkill = useMemo(
    () => allSkills.find((s) => s.id === selectedSkillId) || null,
    [allSkills, selectedSkillId]
  );

  const currentScopeLabel = useMemo(() => {
    const found = scopeOptions.find((o) => o.value === scope);
    return found ? found.label : scope;
  }, [scopeOptions, scope]);

  const suggestionItems = useMemo(
    () => (info) => {
      if (info === "@") {
        return scopeOptions.map((o) => ({
          label: o.label,
          value: `scope:${o.value}`,
          icon: <FolderOpenOutlined />,
          extra: o.tag || "",
        }));
      }
      return allSkills.map((sk) => ({
        label: sk.name,
        value: `skill:${sk.id}`,
        icon: <SkillIcon size={14} />,
        extra: `/${sk.id}`,
      }));
    },
    [allSkills, scopeOptions]
  );

  const recommendedPrompts = useMemo(() => {
    const isHospitalScope = scope !== "hubei" && !scope.startsWith("YGT_");

    if (selectedSceneId === "data-analysis") {
      return isHospitalScope
        ? [
            {
              text: `统计${currentScopeLabel} ${month} 月患者缺药登记来源、待处理笔数与高频缺药品规`,
              skillId: "adhoc-topic-report",
            },
            {
              text: `分析${currentScopeLabel} ${month} 月门急诊处方消耗分布及儿童、老年用药占比`,
              skillId: "adhoc-topic-report",
            },
            {
              text: `盘点${currentScopeLabel}当前库存告急与 90 天内近效期批次品规明细`,
              skillId: "restock-dispatch",
            },
          ]
        : [
            {
              text: `对比 ${month} 月各试点医院的缺药登记、已满足与待处理进度，列出缺口前五品规`,
              skillId: "adhoc-topic-report",
            },
            {
              text: `统计 ${month} 月门急诊脱敏处方消耗结构，梳理增长最快的西药与中成药大类`,
              skillId: "adhoc-topic-report",
            },
            {
              text: "分析近三个月儿童与老年重点人群的缺药登记与门急诊用药变化趋势",
              skillId: "adhoc-topic-report",
            },
          ];
    }

    if (selectedSceneId === "write-report") {
      return isHospitalScope
        ? [
            {
              text: `编制${currentScopeLabel} ${month} 月缺药监测与智能备药月度分析报告`,
              skillId: "monthly-redhead-report",
            },
            {
              text: `起草${currentScopeLabel} ${month} 月待处理缺药清单与药师跟进汇报摘要`,
              skillId: "adhoc-topic-report",
            },
            {
              text: `整理${currentScopeLabel}未来 14 天高危品规备药申请说明与测算依据`,
              skillId: "restock-dispatch",
            },
          ]
        : [
            {
              text: `编制 ${currentScopeLabel} ${month} 月药品供需监测、断货预警与余缺撮合月度分析报告`,
              skillId: "monthly-redhead-report",
            },
            {
              text: `起草一份面向委领导的 ${month} 月儿科呼吸道与退热用药专题研判简报`,
              skillId: "adhoc-topic-report",
            },
            {
              text: `整理 ${month} 月跨院余缺调剂与冷链、临期批次消化专项推进摘要`,
              skillId: "restock-dispatch",
            },
          ];
    }

    if (selectedSceneId === "plan-drafting") {
      return isHospitalScope
        ? [
            {
              text: `测算${currentScopeLabel}未来 14 天断货高危品规的建议备药量及计算依据`,
              skillId: "restock-dispatch",
            },
            {
              text: `梳理${currentScopeLabel}可从医共体兄弟医院调入的余缺品规与对接建议`,
              skillId: "restock-dispatch",
            },
            {
              text: `制定${currentScopeLabel}近效期库存（90 天内）优先消化与跨院调出方案`,
              skillId: "restock-dispatch",
            },
          ]
        : [
            {
              text: "起草未来 14 天高危品规智能备药与跨院余缺调剂建议单，标出临期优先消化批次",
              skillId: "restock-dispatch",
            },
            {
              text: "针对预混胰岛素等 2-8℃ 冷链品规，制定医共体内跨院调剂与温控核查方案",
              skillId: "restock-dispatch",
            },
            {
              text: "结合当前未满足缺药登记，给出分医院、分品规的下阶段保供跟进清单",
              skillId: "adhoc-topic-report",
            },
          ];
    }

    if (selectedSceneId === "drug-lookup") {
      return isHospitalScope
        ? [
            {
              text: `核查${currentScopeLabel}当前缺药品规的 37 字段说明书备选参考与合规红线`,
              skillId: "shortage-substitution",
            },
            {
              text: "查询二甲双胍 0.5g 与缓控释片、0.25g 规格的替换禁忌与换算提醒",
              skillId: "shortage-substitution",
            },
            {
              text: "查询布洛芬混悬液与预混胰岛素的特殊人群用药、冷链储运及 DDI 相互作用",
              skillId: "shortage-substitution",
            },
          ]
        : [
            {
              text: "鹤峰布洛芬混悬液告急，按 37 字段说明书核查儿童退热备选方案与用药禁忌",
              skillId: "shortage-substitution",
            },
            {
              text: "隽水镇二甲双胍 0.5g 零库存，核查普通片与缓控释片、0.25g 规格换算安全红线",
              skillId: "shortage-substitution",
            },
            {
              text: "查询阿奇霉素干混悬剂说明书、DDI 相互作用及肺炎支原体替代注意事项",
              skillId: "shortage-substitution",
            },
          ];
    }

    if (selectedSceneId === "deep-research") {
      return isHospitalScope
        ? [
            {
              text: `综合研判${currentScopeLabel} ${month} 月缺药热点、处方消耗走势与 14 天断货风险`,
              skillId: "adhoc-topic-report",
            },
            {
              text: `结合${currentScopeLabel}处方需求与库存效期，排查潜在供需错配与替代风险`,
              skillId: "adhoc-topic-report",
            },
            {
              text: `复盘${currentScopeLabel}近三个月反复缺药品规，给出备药与替代联动建议`,
              skillId: "adhoc-topic-report",
            },
          ]
        : [
            {
              text: `围绕儿科呼吸道与退热用药，综合研判 ${month} 月缺药登记、处方趋势与跨院调剂能力`,
              skillId: "adhoc-topic-report",
            },
            {
              text: "综合评估基层慢病降糖、降压用药的断货风险、规格替代红线与备药缺口",
              skillId: "adhoc-topic-report",
            },
            {
              text: "联动库存预测与近三月缺药趋势，研判各医共体保供薄弱环节与调度优先级",
              skillId: "adhoc-topic-report",
            },
          ];
    }

    if (isHospitalScope) {
      return [
        {
          text: `盘点${currentScopeLabel}当前待处理的患者缺药登记及跨院可调剂余量`,
          skillId: "adhoc-topic-report",
        },
        {
          text: `核查${currentScopeLabel}未来 14 天断货高危品规与补货测算依据`,
          skillId: "restock-dispatch",
        },
        {
          text: `编制${currentScopeLabel} ${month} 月缺药监测与智能备药月度分析报告`,
          skillId: "monthly-redhead-report",
        },
      ];
    }
    return [
      {
        text: `分析 ${month} 月试点医共体儿科呼吸道与退热用药的缺药趋势及跨院调剂建议`,
        skillId: "adhoc-topic-report",
      },
      {
        text: "鹤峰布洛芬混悬液告急、隽水镇二甲双胍 0.5g 零库存，给出 37 字段说明书备选核查",
        skillId: "shortage-substitution",
      },
      {
        text: "列出未来 14 天断货高危品规与预混胰岛素 2-8℃ 冷链、临期批次优先撮合方案",
        skillId: "restock-dispatch",
      },
    ];
  }, [scope, currentScopeLabel, month, selectedSceneId]);

  const applySelectedSkill = (id, { stripTrigger = false } = {}) => {
    const sk = allSkills.find((s) => s.id === id);
    if (!sk) return;
    setSelectedSkillId(id);
    setInputVal((prev) => {
      const cleaned = stripTrigger ? prev.replace(/\/\s*$/, "") : prev;
      const trimmed = cleaned.trim();
      const isDefaultPrompt = !trimmed || allSkills.some((item) => item.prompt === trimmed);
      return isDefaultPrompt ? sk.prompt : cleaned;
    });
    setTimeout(() => senderRef.current?.focus?.(), 0);
  };

  const clearSelectedSkill = () => {
    const current = allSkills.find((s) => s.id === selectedSkillId);
    setSelectedSkillId("");
    if (current) {
      setInputVal((prev) => (prev.trim() === current.prompt ? "" : prev));
    }
  };

  const turns = thread?.turns || [];
  const isAnyRevealing = useMemo(
    () => turns.some((tr) => !tr.error && !tr.revealDone && (tr.running || Boolean(tr.result?.answer || tr.streamText))),
    [turns]
  );

  const triggerSend = (rawText, overrideSkillId) => {
    const clean = (rawText ?? inputVal).trim();
    if (!clean) return;
    const inferredMonthly =
      !selectedSkillId && /月度.*报告|月报/.test(clean) ? "monthly-redhead-report" : "";
    const useSkill = overrideSkillId ?? (selectedSkillId || inferredMonthly || "adhoc-topic-report");
    setInputVal("");
    onSubmitQuestion?.(clean, useSkill);
  };

  const handleExport = async (turn) => {
    if (!turn?.result || !onExportTurnBrief) return;
    setExportingTurnId(turn.id);
    try {
      await onExportTurnBrief(turn);
    } finally {
      setExportingTurnId(null);
    }
  };

  const senderBusy = running || isAnyRevealing;

  const skillMenuItems = useMemo(
    () =>
      allSkills.map((sk) => ({
        key: sk.id,
        icon: <SkillIcon size={14} />,
        label: (
          <Flex align="center" justify="space-between" gap={16}>
            <span>{sk.name}</span>
            <Text type="secondary" style={{ fontSize: 12 }}>
              /{sk.id}
            </Text>
          </Flex>
        ),
        onClick: () => {
          if (selectedSkillId === sk.id) {
            clearSelectedSkill();
          } else {
            applySelectedSkill(sk.id);
          }
        },
      })),
    [allSkills, selectedSkillId]
  );

  const renderComposer = (compact = false) => (
    <div className="wb-composer-tray">
      <Suggestion
        items={suggestionItems}
        onSelect={(val) => {
          if (val.startsWith("skill:")) {
            const id = val.slice(6);
            applySelectedSkill(id, { stripTrigger: true });
          } else if (val.startsWith("scope:")) {
            const nextScope = val.slice(6);
            setInputVal((prev) => prev.replace(/@\s*$/, ""));
            onChangeScope?.(nextScope);
          }
        }}
      >
        {({ onTrigger, onKeyDown }) => (
          <Sender
            ref={senderRef}
            value={inputVal}
            onChange={(nextVal) => {
              if (nextVal.endsWith("/")) {
                onTrigger("/");
              } else if (nextVal.endsWith("@")) {
                onTrigger("@");
              } else {
                onTrigger(false);
              }
              setInputVal(nextVal);
            }}
            onKeyDown={onKeyDown}
            onSubmit={(msg) => triggerSend(msg)}
            onCancel={onCancelRun}
            loading={senderBusy}
            autoSize={compact ? { minRows: 1, maxRows: 4 } : { minRows: 3, maxRows: 6 }}
            placeholder={
              contextPlaceholder ||
              "今天帮你做些什么？输入 @ 切换机构范围，输入 / 调用药事与报告技能"
            }
            suffix={false}
            footer={(_, { components }) => {
              const { SendButton } = components;
              return (
                <Flex justify="space-between" align="center" gap={8} wrap="wrap">
                  <Space size={8} wrap>
                    <div className={`wb-composer-skill-group ${activeSkill ? "is-active" : ""}`}>
                      <Dropdown
                        menu={{
                          selectedKeys: selectedSkillId ? [selectedSkillId] : [],
                          items: skillMenuItems,
                        }}
                        trigger={["click"]}
                        placement="topLeft"
                      >
                        <button
                          type="button"
                          className="wb-composer-skill-trigger"
                          aria-label={activeSkill ? `当前技能：${activeSkill.name}，点击切换` : "选择药事技能"}
                        >
                          <SkillIcon size={14} />
                          <span>{activeSkill ? activeSkill.name : "技能"}</span>
                        </button>
                      </Dropdown>
                      {activeSkill && (
                        <button
                          type="button"
                          className="wb-composer-skill-clear"
                          aria-label={`取消已选技能 ${activeSkill.name}`}
                          onClick={clearSelectedSkill}
                        >
                          <CloseOutlined style={{ fontSize: 10 }} />
                        </button>
                      )}
                    </div>
                    <Sender.Switch
                      value={showCitations}
                      onChange={setShowCitations}
                      icon={<FileTextOutlined />}
                    >
                      说明书溯源
                    </Sender.Switch>
                  </Space>
                  <Space size={10} align="center">
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {modelName}
                    </Text>
                    {senderBusy ? (
                      <Button size="small" onClick={onCancelRun}>{running ? "停止等待" : "显示全文"}</Button>
                    ) : (
                      <SendButton type="primary" shape="circle" />
                    )}
                  </Space>
                </Flex>
              );
            }}
          />
        )}
      </Suggestion>

      <div className="wb-composer-meta">
        <Space size={12} wrap>
          {scopeOptions.length > 0 && (
            <Dropdown
              menu={{
                selectedKeys: [scope],
                items: scopeOptions.map((o) => ({
                  key: o.value,
                  icon: <FolderOpenOutlined />,
                  label: o.label,
                  onClick: () => onChangeScope?.(o.value),
                })),
              }}
              trigger={["click"]}
            >
              <span style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 5 }}>
                <FolderOpenOutlined />
                <span>{currentScopeLabel}</span>
                <span style={{ fontSize: 10, opacity: 0.65 }}>▾</span>
              </span>
            </Dropdown>
          )}

          {months.length > 0 && (
            <Dropdown
              menu={{
                selectedKeys: [month],
                items: months.map((m) => ({
                  key: m,
                  icon: <CalendarOutlined />,
                  label: `${m} 统计期`,
                  onClick: () => onChangeMonth?.(m),
                })),
              }}
              trigger={["click"]}
            >
              <span style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 5 }}>
                <CalendarOutlined />
                <span className="tabular-nums">{month}</span>
                <span style={{ fontSize: 10, opacity: 0.65 }}>▾</span>
              </span>
            </Dropdown>
          )}
        </Space>

        <Space size={6} style={{ fontSize: 11.5, color: token.colorTextTertiary }}>
          <SafetyCertificateOutlined style={{ color: keyConfigured ? token.colorSuccess : token.colorWarning }} />
          <span>{keyConfigured ? "只读药学沙箱 · 身份证已脱敏" : "未配置 DEEPSEEK_API_KEY（可在 .env 填写）"}</span>
        </Space>
      </div>
    </div>
  );

  // 空态：新建任务首页
  if (turns.length === 0) {
    return (
      <div className="wb-scroll-stage" style={{ display: "flex", flexDirection: "column" }}>
        <div
          style={{
            flex: 1,
            width: "100%",
            maxWidth: 780,
            margin: "0 auto",
            padding: "9vh 24px 32px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
          }}
        >
          <div style={{ textAlign: "center", marginBottom: 24 }}>
            <Welcome
              variant="borderless"
              styles={{
                root: { justifyContent: "center", textAlign: "center", padding: 0 },
                title: { fontSize: 28, fontWeight: 700, letterSpacing: -0.3 },
              }}
              title="药事智能体，我帮你"
            />
          </div>

          <Flex wrap="wrap" gap={8} justify="center" style={{ marginBottom: 16 }}>
            {WORK_SCENES.map((scene) => {
              const isSel = selectedSceneId === scene.id;
              return (
                <button
                  key={scene.id}
                  type="button"
                  aria-pressed={isSel}
                  className={`wb-scene-pill ${isSel ? "is-selected" : ""}`}
                  onClick={() => setSelectedSceneId(isSel ? "" : scene.id)}
                >
                  <span>{scene.label}</span>
                </button>
              );
            })}
          </Flex>

          {renderComposer(false)}

          <div key={selectedSceneId || "default"} className="wb-fade-in" style={{ marginTop: 24 }}>
            <Prompts
              vertical
              styles={{
                list: { gap: 10 },
                item: {
                  borderRadius: 999,
                  padding: "8px 16px",
                  width: "fit-content",
                  maxWidth: "100%",
                  border: `1px solid ${token.colorBorderSecondary}`,
                  background: token.colorBgContainer,
                },
              }}
              items={recommendedPrompts.map((item, idx) => ({
                key: `rec-${idx}`,
                label: (
                  <Flex align="center" gap={8}>
                    <span style={{ fontSize: 13 }}>{item.text}</span>
                    <ArrowUpOutlined
                      style={{
                        fontSize: 11,
                        transform: "rotate(45deg)",
                        color: token.colorTextTertiary,
                        flexShrink: 0,
                      }}
                    />
                  </Flex>
                ),
              }))}
              onItemClick={({ data }) => {
                const idx = Number(String(data.key).replace("rec-", ""));
                const item = recommendedPrompts[idx];
                if (item) triggerSend(item.text, item.skillId);
              }}
            />
          </div>
        </div>

        <div
          style={{
            textAlign: "center",
            padding: "8px 16px 14px",
            fontSize: 11.5,
            color: token.colorTextQuaternary,
          }}
        >
          内容由 AI 基于只读药学快照与 37 字段说明书生成，临床用药与报告结论请核实重要信息
        </div>
      </div>
    );
  }

  // 对话态：上方 Bubble.List 逐步渐显生成内容，下方 Sender 固定吸底
  const bubbleItems = [];
  for (const turn of turns) {
    bubbleItems.push({
      key: `${turn.id}-user`,
      role: "user",
      content: turn.question,
    });

    const thoughtItems = (turn.toolEvents || []).map((ev, idx) => ({
      key: `${turn.id}-tool-${idx}`,
      title: ev.label || ev.tool,
      description: ev.tool,
      status: "success",
      icon: <SkillIcon size={13} />,
      content: <Text style={{ fontSize: 12 }}>{ev.summary}</Text>,
      collapsible: true,
    }));

    const res = turn.result;
    const rawContent = res?.answer || turn.streamText || "";
    const hasTools = thoughtItems.length > 0 || turn.running;
    const readyForExtras = Boolean(res) && Boolean(turn.revealDone);

    bubbleItems.push({
      key: `${turn.id}-ai`,
      role: "ai",
      loading: false,
      content: (
        <Space orientation="vertical" size={12} style={{ width: "100%" }}>
          {/* 1. 输出与工具调用过程默认收起，点击按需展开 */}
          {hasTools && (
            <Think
              loading={turn.running}
              blink={turn.running}
              defaultExpanded={false}
              title={
                turn.running
                  ? turn.statusMsg || "正在调用只读药学工具..."
                  : `已调用 ${thoughtItems.length} 次只读药学工具（点击展开过程）`
              }
            >
              {thoughtItems.length > 0 ? (
                <ThoughtChain items={thoughtItems} line="solid" />
              ) : (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {turn.statusMsg || "正在解析问题并锁定统计范围..."}
                </Text>
              )}
            </Think>
          )}

          {/* 2. 错误反馈或渐进式淡入 Markdown 正文 */}
          {turn.error ? (
            <Alert type="error" showIcon title="分析中断" description={turn.error} />
          ) : rawContent ? (
            <StreamingMarkdown
              key={`${turn.id}-md`}
              content={rawContent}
              running={Boolean(turn.running)}
              revealDone={Boolean(turn.revealDone)}
              isDark={isDark}
              onRevealDone={() => onRevealDone?.(turn.id)}
            />
          ) : null}

          {/* 3. 正文显现完毕后，柔和淡入 37 字段说明书引用、Word 卡片与人工交接单 */}
          {readyForExtras && showCitations && res?.monograph_citations?.length > 0 && (
            <div className="wb-fade-in">
              <Sources
                defaultExpanded={false}
                title={`引用 ${res.monograph_citations.length} 份 37 字段药品说明书（点击展开）`}
                items={res.monograph_citations.map((c) => ({
                  key: c.std_drug_id,
                  title: `${c.common_name}（修订 ${c.amend_date}）`,
                  icon: <FileTextOutlined />,
                  description: "点击打开 37 字段结构化说明书抽屉",
                }))}
                onClick={(item) => {
                  if (item?.key) onOpenMonograph?.(String(item.key));
                }}
              />
            </div>
          )}

          {readyForExtras && turn.exportedDoc && (
            <div className="wb-fade-in">
              <FileCard
                icon="word"
                name={`${turn.exportedDoc.title}.docx`}
                description="普通 Word 版分析报告 · 点击下载 .docx"
                style={{ maxWidth: 420, cursor: "pointer" }}
                onClick={() => onExportTurnBrief?.(turn)}
              />
            </div>
          )}

          {readyForExtras && turn.showHandoff && res && (
            <div className="wb-fade-in">
              <AgentHandoffCard
                chatResult={res}
                toolEvents={turn.toolEvents || []}
                onOpenMonograph={onOpenMonograph}
                onToast={onToast}
              />
            </div>
          )}
        </Space>
      ),
      header: (
        <Space size={8} style={{ marginBottom: 2 }}>
          <Text strong style={{ fontSize: 13 }}>
            药事智能体
          </Text>
          {res && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              {res.scope_name} · {res.month}
            </Text>
          )}
        </Space>
      ),
      footer: readyForExtras ? (
        <Flex align="center" gap={6} wrap="wrap" className="wb-fade-in" style={{ marginTop: 4 }}>
          <Actions
            variant="borderless"
            items={[
              {
                key: "copy",
                actionRender: () => <Actions.Copy text={res.answer || ""} />,
              },
              {
                key: "docx",
                icon: <DownloadOutlined />,
                label: exportingTurnId === turn.id ? "正在生成 Word..." : "下载 Word 报告",
                onItemClick: () => handleExport(turn),
              },
              {
                key: "handoff",
                icon: <UserSwitchOutlined />,
                label: turn.showHandoff ? "收起人工交接单" : "转人工复核交接单",
                onItemClick: () => onToggleTurnHandoff?.(turn.id),
              },
            ]}
          />
        </Flex>
      ) : null,
    });
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <div style={{ flex: 1, minHeight: 0 }}>
        <Bubble.List
          autoScroll
          items={bubbleItems}
          style={{ height: "100%", padding: "20px 24px 12px" }}
          role={{
            user: {
              placement: "end",
              shape: "corner",
              variant: "filled",
              style: { maxWidth: 820, marginInline: "auto", width: "100%" },
              styles: {
                content: {
                  background: isDark ? "#27272D" : "#F3F4F6",
                  color: token.colorText,
                  borderRadius: 16,
                  padding: "10px 15px",
                  fontSize: 14,
                },
              },
            },
            ai: {
              placement: "start",
              variant: "borderless",
              avatar: <AgentAvatarIcon size={30} />,
              style: { maxWidth: 820, marginInline: "auto", width: "100%" },
              styles: {
                content: { padding: "2px 0", width: "100%" },
              },
            },
          }}
        />
      </div>

      <div
        style={{
          flexShrink: 0,
          padding: "8px 24px 14px",
          background: token.colorBgLayout,
        }}
      >
        <div style={{ maxWidth: 820, margin: "0 auto" }}>{renderComposer(true)}</div>
      </div>
    </div>
  );
}
