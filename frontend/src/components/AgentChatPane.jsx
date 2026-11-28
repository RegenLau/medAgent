import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Dropdown, Flex, Space, Typography, theme } from "antd";
import {
  ArrowUpOutlined,
  CalendarOutlined,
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
 * 1) 空态（未提问）：居中欢迎抬头 + 单行 5 项药事技能胶囊 + 双层圆角 Sender + 3 条推荐问题胶囊；
 * 2) 对话态（已提问）：上方 Bubble.List 独立滚动展示逐步显现的正文与默认收起的思考/工具链，
 *    支持一键下载无红头的普通 Word 版报告（.docx），Sender 始终固定在视口最底部。
 */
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
  onDrillHospital,
  onToast,
}) {
  const [inputVal, setInputVal] = useState("");
  const [selectedSkillId, setSelectedSkillId] = useState("");
  const [showCitations, setShowCitations] = useState(true);
  const [exportingTurnId, setExportingTurnId] = useState(null);
  const { token } = theme.useToken();

  const allSkills = useMemo(() => {
    const hasMonthly = skills.some((s) => s.id === "monthly-redhead-report");
    if (hasMonthly) return skills;
    return [
      ...skills,
      {
        id: "monthly-redhead-report",
        name: "月度供需报告",
        prompt: `编制 ${month} 月药品供需监测、14天断货预警、跨院余缺撮合与审方质量月度分析报告。`,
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
    if (scope !== "hubei" && !scope.startsWith("ygt_")) {
      return [
        `盘点${currentScopeLabel}当前待处理的患者缺药登记及跨院可调剂余量`,
        `核查${currentScopeLabel}未来 14 天断货高危品规与补货测算依据`,
        `编制${currentScopeLabel} ${month} 月缺药监测与智能备药月度分析报告`,
      ];
    }
    return [
      `分析 ${month} 月试点医共体儿科呼吸道与退热用药的缺药趋势及跨院调剂建议`,
      "鹤峰布洛芬混悬液告急、隽水镇二甲双胍 0.5g 零库存，给出 37 字段说明书备选核查",
      "列出未来 14 天断货高危品规与预混胰岛素 2-8℃ 冷链、临期批次优先撮合方案",
    ];
  }, [scope, currentScopeLabel, month]);

  const quickEntrySkills = useMemo(
    () => allSkills.filter((sk) => sk.id !== "data-quality-check").slice(0, 5),
    [allSkills]
  );

  const turns = thread?.turns || [];
  const isAnyRevealing = useMemo(
    () => turns.some((tr) => !tr.revealDone && (tr.running || Boolean(tr.result?.answer || tr.streamText))),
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

  const renderComposer = (compact = false) => (
    <div className="wb-composer-tray">
      <Suggestion
        items={suggestionItems}
        onSelect={(val) => {
          if (val.startsWith("skill:")) {
            const id = val.slice(6);
            setSelectedSkillId(id);
            const sk = allSkills.find((s) => s.id === id);
            if (sk && !inputVal.trim()) {
              setInputVal(sk.prompt);
            }
          } else if (val.startsWith("scope:")) {
            const nextScope = val.slice(6);
            onChangeScope?.(nextScope);
          }
        }}
      >
        {({ onTrigger, onKeyDown }) => (
          <Sender
            value={inputVal}
            onChange={(nextVal) => {
              if (nextVal.endsWith("/")) {
                onTrigger("/");
              } else if (nextVal.endsWith("@")) {
                onTrigger("@");
              } else if (!nextVal) {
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
            skill={
              activeSkill
                ? {
                    value: activeSkill.id,
                    title: activeSkill.name,
                    closable: {
                      onClose: () => setSelectedSkillId(""),
                    },
                  }
                : undefined
            }
            suffix={false}
            footer={(_, { components }) => {
              const { SendButton, LoadingButton } = components;
              return (
                <Flex justify="space-between" align="center" gap={8} wrap="wrap">
                  <Space size={8} wrap>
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
                      <LoadingButton type="default" style={{ borderRadius: 999 }} />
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
              title={
                <Flex align="center" justify="center" gap={12}>
                  <AgentAvatarIcon size={36} />
                  <span>药事智能体，我帮你</span>
                </Flex>
              }
            />
          </div>

          <Flex wrap="wrap" gap={8} justify="center" style={{ marginBottom: 16 }}>
            {quickEntrySkills.map((sk) => {
              const isSel = selectedSkillId === sk.id;
              return (
                <button
                  key={sk.id}
                  type="button"
                  className={`wb-skill-pill ${isSel ? "is-selected" : ""}`}
                  onClick={() => {
                    if (isSel) {
                      setSelectedSkillId("");
                    } else {
                      setSelectedSkillId(sk.id);
                      setInputVal(sk.prompt);
                    }
                  }}
                >
                  <SkillIcon size={13} />
                  <span>{sk.name}</span>
                </button>
              );
            })}
          </Flex>

          {renderComposer(false)}

          <div style={{ marginTop: 24 }}>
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
              items={recommendedPrompts.map((q, idx) => ({
                key: `rec-${idx}`,
                label: (
                  <Flex align="center" gap={8}>
                    <span style={{ fontSize: 13 }}>{q}</span>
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
                const q = recommendedPrompts[idx];
                if (q) triggerSend(q);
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
                onClick={() => {
                  const dl = turn.exportedDoc.download_url;
                  const sep = dl.includes("?") ? "&" : "?";
                  window.location.href = `${dl}${sep}scope=${encodeURIComponent(res?.scope || scope)}`;
                }}
              />
            </div>
          )}

          {readyForExtras && turn.showHandoff && res && (
            <div className="wb-fade-in">
              <AgentHandoffCard
                chatResult={res}
                toolEvents={turn.toolEvents || []}
                onOpenMonograph={onOpenMonograph}
                onDrillHospital={onDrillHospital}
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
