import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Dropdown, Flex, Space, Typography, theme } from "antd";
import {
  ArrowDownOutlined,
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

const SkillIcon = ({ size = 14, className = "", style }) => (
  <img
    src="/icons/skill-icon.png"
    alt=""
    width={size}
    height={size}
    className={`wb-skill-icon ${className}`.trim()}
    style={style}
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

const STREAMING_FADE_MS = 200;
const STREAMING_COMMIT_MS = 30;
const STREAMING_MIN_CPS = 64;
const STREAMING_MAX_CPS = 260;
const TABLE_SEPARATOR_RE = /^\s*\|?[\s:|-]+\|[\s:|-]*$/;
const LINE_PREFIX_ONLY_RE = /^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s*$/;
const HR_PREFIX_RE = /^\s*[-*_]{1,3}$/;
const INLINE_MARKER_CHARS = new Set(["*", "_", "~", "`", "["]);

// 冻结模块级常量，保证 XMarkdown 内部 Renderer 与 Section memo 在流式期间持续命中缓存、不整篇重建
const STREAMING_ANIMATION_CONFIG = Object.freeze({
  fadeDuration: STREAMING_FADE_MS,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
  splitBy: "chunk",
});

let cachedGraphemeSegmenter;
function getGraphemeSegmenter() {
  if (cachedGraphemeSegmenter === undefined) {
    cachedGraphemeSegmenter =
      typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
        ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
        : null;
  }
  return cachedGraphemeSegmenter;
}

/** 避免在 emoji / 组合字符 / UTF-16 代理对中间切断。 */
function alignToGraphemeBoundary(text, index) {
  const total = text.length;
  if (index <= 0) return 0;
  if (index >= total) return total;
  const seg = getGraphemeSegmenter();
  if (seg) {
    const start = Math.max(0, index - 16);
    const end = Math.min(total, index + 16);
    for (const { index: offset, segment } of seg.segment(text.slice(start, end))) {
      const segStart = start + offset;
      const segEnd = segStart + segment.length;
      if (segStart >= index) return segStart;
      if (segEnd >= index) return segEnd;
    }
  }
  let idx = index;
  while (idx < total && text.charCodeAt(idx) >= 0xdc00 && text.charCodeAt(idx) <= 0xdfff) {
    idx += 1;
  }
  return idx;
}

/**
 * 轻量语法原子微前瞻：
 * - 平时严格按帧游标放出 2–7 字，保证如流水般的丝滑推进；
 * - 仅在刚好停在裸 Markdown 标记（如 `#`、`**`、`- `）或新表格表头+分隔行边界时，
 *   小幅前瞻越过语法符号，避免裸符号闪烁与表格停顿跳变。
 */
function alignRevealEnd(content, prev, rawTarget) {
  const total = content.length;
  if (rawTarget >= total) return total;

  let idx = alignToGraphemeBoundary(content, Math.max(prev + 1, rawTarget));
  if (idx >= total) return total;

  const lineStart = content.lastIndexOf("\n", idx - 1) + 1;
  const lineEndNl = content.indexOf("\n", lineStart);
  const lineEnd = lineEndNl === -1 ? total : lineEndNl;
  const fullLine = content.slice(lineStart, lineEnd);
  const trimmedFullLine = fullLine.trim();

  // 1. Markdown 表格表头+分隔行原子化：避免 XMarkdown 扣住前两行造成停顿
  if (trimmedFullLine.startsWith("|")) {
    if (lineEndNl !== -1) {
      const nextNl = content.indexOf("\n", lineEndNl + 1);
      const nextEnd = nextNl === -1 ? total : nextNl;
      const nextLine = content.slice(lineEndNl + 1, nextEnd).trim();
      if (nextLine.includes("-") && TABLE_SEPARATOR_RE.test(nextLine)) {
        const headerBlockEnd = nextNl === -1 ? total : nextNl + 1;
        if (idx <= headerBlockEnd) {
          return headerBlockEnd;
        }
      }
    }
    if (trimmedFullLine.includes("-") && TABLE_SEPARATOR_RE.test(trimmedFullLine)) {
      return lineEndNl === -1 ? total : lineEndNl + 1;
    }
  }

  // 2. 行首块级标记微前瞻（标题 # / 列表 - / 1. / 引用 > / 分隔线 ---），避免露出裸语法字符
  const linePrefix = content.slice(lineStart, idx);
  if (HR_PREFIX_RE.test(linePrefix) && /^[-*_]{3,}\s*$/.test(trimmedFullLine)) {
    return lineEndNl === -1 ? total : lineEndNl + 1;
  }
  if (LINE_PREFIX_ONLY_RE.test(linePrefix)) {
    const restMatch = content.slice(lineStart, Math.min(lineEnd, lineStart + 16)).match(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s*/);
    if (restMatch) {
      let afterPrefix = lineStart + restMatch[0].length;
      // 若正文紧跟行内标记（如 `- **重点**`），顺手跨过起始符并带上 1 个正文字符
      while (afterPrefix < lineEnd && afterPrefix - idx < 8 && INLINE_MARKER_CHARS.has(content[afterPrefix])) {
        afterPrefix += 1;
      }
      if (afterPrefix < lineEnd) afterPrefix += 1;
      idx = Math.max(idx, afterPrefix);
    }
  }

  // 3. 行内标记（** / ` / ~~ / [）微前瞻：最多顺延 4 字符，不把双星号切半
  if (idx < lineEnd) {
    const lastChar = content[idx - 1];
    if (INLINE_MARKER_CHARS.has(lastChar)) {
      let extra = 0;
      while (idx < lineEnd && extra < 3 && content[idx] === lastChar) {
        idx += 1;
        extra += 1;
      }
      if (idx < lineEnd && extra < 4 && !/\s/.test(content[idx])) {
        idx += 1;
      }
    }
  }

  return Math.min(total, alignToGraphemeBoundary(content, Math.max(prev + 1, idx)));
}

/**
 * 帧驱动平滑流式 Markdown 渲染器：
 * - 基于 requestAnimationFrame 连续速率曲线与 ~32ms 节流提交，每拍推进 2–7 字并配合柔和淡入；
 * - 保持 XMarkdown streaming/animationConfig 引用稳定，命中按标题分节的增量 memo 缓存；
 * - 全部字显出后再等待末尾一片淡入完成，无缝切至静态态并通知外部展示底部引用与操作条；
 * - 自动适配 prefers-reduced-motion，并在历史回看或用户点击「显示全文」时立即落定完整内容。
 */
function StreamingMarkdown({ content = "", running = false, revealDone = false, isDark = false, onRevealDone }) {
  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const [shownLen, setShownLen] = useState(() => (revealDone || reducedMotion ? content.length : 0));
  const contentRef = useRef(content);
  const runningRef = useRef(running);
  const onRevealDoneRef = useRef(onRevealDone);
  const shownLenRef = useRef(shownLen);
  const cursorRef = useRef(shownLen);
  const cpsRef = useRef(STREAMING_MIN_CPS);
  const doneCalledRef = useRef(revealDone);
  const rafRef = useRef(0);
  const doneTimerRef = useRef(0);
  const lastFrameAtRef = useRef(0);
  const lastCommitAtRef = useRef(0);

  contentRef.current = content;
  runningRef.current = running;
  onRevealDoneRef.current = onRevealDone;

  const stopLoop = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    lastFrameAtRef.current = 0;
  }, []);

  const clearDoneTimer = useCallback(() => {
    if (doneTimerRef.current) {
      window.clearTimeout(doneTimerRef.current);
      doneTimerRef.current = 0;
    }
  }, []);

  const scheduleRevealDone = useCallback(
    (immediate = false) => {
      if (doneCalledRef.current || runningRef.current || contentRef.current.length === 0) return;
      if (immediate) {
        clearDoneTimer();
        doneCalledRef.current = true;
        onRevealDoneRef.current?.();
        return;
      }
      if (doneTimerRef.current) return;
      doneTimerRef.current = window.setTimeout(() => {
        doneTimerRef.current = 0;
        if (!doneCalledRef.current && !runningRef.current && shownLenRef.current >= contentRef.current.length) {
          doneCalledRef.current = true;
          onRevealDoneRef.current?.();
        }
      }, STREAMING_FADE_MS + 20);
    },
    [clearDoneTimer]
  );

  // 卸载时清理动画帧与定时器
  useEffect(
    () => () => {
      stopLoop();
      clearDoneTimer();
    },
    [stopLoop, clearDoneTimer]
  );

  useEffect(() => {
    if (revealDone || reducedMotion) {
      stopLoop();
      clearDoneTimer();
      shownLenRef.current = content.length;
      cursorRef.current = content.length;
      setShownLen(content.length);
      if (!running && content.length > 0 && !doneCalledRef.current) {
        doneCalledRef.current = true;
        onRevealDoneRef.current?.();
      }
      return;
    }

    // 防御：内容被替换为更短文本时安全钳位
    if (shownLenRef.current > content.length) {
      shownLenRef.current = content.length;
      cursorRef.current = content.length;
      setShownLen(content.length);
    }

    if (shownLenRef.current >= content.length) {
      stopLoop();
      if (!running && content.length > 0) {
        scheduleRevealDone(false);
      }
      return;
    }

    // 有新内容待放出，取消可能处于收尾缓冲中的结束定时器
    clearDoneTimer();

    if (rafRef.current) return;

    const tick = (now) => {
      rafRef.current = 0;
      const text = contentRef.current;
      const total = text.length;

      if (shownLenRef.current >= total) {
        lastFrameAtRef.current = 0;
        if (!runningRef.current && total > 0) {
          scheduleRevealDone(false);
        }
        return;
      }

      const dt = lastFrameAtRef.current
        ? Math.min(0.12, Math.max(0.004, (now - lastFrameAtRef.current) / 1000))
        : 0.016;
      lastFrameAtRef.current = now;

      const backlog = Math.max(0, total - cursorRef.current);
      const rawTargetCps = Math.min(
        STREAMING_MAX_CPS,
        Math.max(STREAMING_MIN_CPS, 60 + Math.pow(backlog, 0.84) * 0.48)
      );
      // 起步前 32 字柔和缓入，营造自然落笔感
      const ramp = shownLenRef.current < 32 ? 0.58 + 0.42 * (shownLenRef.current / 32) : 1;
      const targetCps = rawTargetCps * ramp;
      cpsRef.current += (targetCps - cpsRef.current) * Math.min(1, dt * 7);

      if (shownLenRef.current === 0) {
        // 首帧立即落笔，不等待攒满多行
        cursorRef.current = Math.min(total, Math.max(cursorRef.current + cpsRef.current * dt, Math.min(total, 2)));
      } else {
        cursorRef.current = Math.min(total, cursorRef.current + cpsRef.current * dt);
      }

      const commitDue =
        shownLenRef.current === 0 ||
        now - lastCommitAtRef.current >= STREAMING_COMMIT_MS ||
        cursorRef.current >= total;

      if (commitDue) {
        const floorCursor = cursorRef.current >= total ? total : Math.floor(cursorRef.current);
        if (floorCursor > shownLenRef.current) {
          const nextLen = alignRevealEnd(text, shownLenRef.current, floorCursor);
          cursorRef.current = Math.max(cursorRef.current, nextLen);
          shownLenRef.current = nextLen;
          lastCommitAtRef.current = now;
          setShownLen(nextLen);
        }
      }

      if (shownLenRef.current < contentRef.current.length) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        lastFrameAtRef.current = 0;
        if (!runningRef.current && contentRef.current.length > 0) {
          scheduleRevealDone(false);
        }
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [content, running, revealDone, reducedMotion, stopLoop, clearDoneTimer, scheduleRevealDone]);

  const visibleText = revealDone || reducedMotion ? content : content.slice(0, shownLen);
  const isAnimating = !revealDone && !reducedMotion;

  const streamingOption = useMemo(
    () => ({
      hasNextChunk: isAnimating,
      incremental: true,
      incompleteMarkdown: "complete",
      enableAnimation: isAnimating,
      animationConfig: STREAMING_ANIMATION_CONFIG,
      tail: false,
    }),
    [isAnimating]
  );

  return (
    <div className={`dsh-xmarkdown ${isDark ? "x-markdown-dark" : "x-markdown-light"}`}>
      <XMarkdown content={visibleText} streaming={streamingOption} />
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

const SKILL_PLACEHOLDERS = {
  "adhoc-topic-report": "输入要分析的专题、机构或指标，如：本月儿科呼吸道用药的缺药与处方趋势",
  "shortage-substitution": "输入缺药医院与药品，如：鹤峰布洛芬混悬液的说明书备选与禁忌",
  "restock-dispatch": "输入备药或调剂重点，如：未来 14 天断货高危品规备药与冷链、临期撮合建议",
  "monthly-redhead-report": "可直接发送生成本期月报，或补充重点关注方向（如：突出儿科与冷链品规）",
};

export default function AgentChatPane({
  thread = null,
  running = false,
  skills = [],
  strictSkills = false,
  actor = null,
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
  const [selectedSkillIds, setSelectedSkillIds] = useState([]);
  const [selectedSceneId, setSelectedSceneId] = useState("");
  const [showCitations, setShowCitations] = useState(true);
  const [exportingTurnId, setExportingTurnId] = useState(null);
  const [latestAiMinHeight, setLatestAiMinHeight] = useState(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const senderRef = useRef(null);
  const bubbleListRef = useRef(null);
  const scrollStageRef = useRef(null);
  const lastScrolledTurnRef = useRef("");
  const prevThreadIdRef = useRef(thread?.id || "");
  const { token } = theme.useToken();

  const allSkills = useMemo(() => {
    if (strictSkills) return skills;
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
  }, [skills, strictSkills, month]);

  useEffect(() => {
    const valid = new Set(allSkills.map((s) => s.id));
    setSelectedSkillIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [allSkills]);

  const canUseAgent = !actor || (actor.permissions || []).includes("use_agent");

  const selectedSkills = useMemo(
    () => selectedSkillIds.map((id) => allSkills.find((s) => s.id === id)).filter(Boolean),
    [allSkills, selectedSkillIds]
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
              text: `核查${currentScopeLabel}当前缺药品规的说明书备选参考与合规红线`,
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
              text: "鹤峰布洛芬混悬液告急，按药品说明书核查儿童退热备选方案与用药禁忌",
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
        text: "鹤峰布洛芬混悬液告急、隽水镇二甲双胍 0.5g 零库存，给出说明书备选核查",
        skillId: "shortage-substitution",
      },
      {
        text: "列出未来 14 天断货高危品规与预混胰岛素 2-8℃ 冷链、临期批次优先撮合方案",
        skillId: "restock-dispatch",
      },
    ];
  }, [scope, currentScopeLabel, month, selectedSceneId]);

  const addSkill = (id, { stripTrigger = false } = {}) => {
    if (!allSkills.some((s) => s.id === id)) return;
    setSelectedSkillIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    if (stripTrigger) {
      setInputVal((prev) => prev.replace(/\/\s*$/, ""));
    }
    setTimeout(() => senderRef.current?.focus?.(), 0);
  };

  const toggleSkill = (id) => {
    if (!allSkills.some((s) => s.id === id)) return;
    setSelectedSkillIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    setTimeout(() => senderRef.current?.focus?.(), 0);
  };

  const removeSkill = (id) => {
    setSelectedSkillIds((prev) => prev.filter((item) => item !== id));
    setTimeout(() => senderRef.current?.focus?.(), 0);
  };

  const turns = thread?.turns || [];
  const lastTurnId = turns.length > 0 ? turns[turns.length - 1].id : "";
  const isAnyRevealing = useMemo(
    () => turns.some((tr) => !tr.error && !tr.revealDone && (tr.running || Boolean(tr.result?.answer || tr.streamText))),
    [turns]
  );

  const getScrollBox = useCallback(
    () =>
      bubbleListRef.current?.scrollBoxNativeElement ||
      scrollStageRef.current?.querySelector(".ant-bubble-list-scroll-box") ||
      null,
    []
  );

  // 检测滚动容器下方是否还有未露出的内容，控制悬浮回底箭头显示
  const syncScrollMetrics = useCallback(() => {
    const scrollBox = getScrollBox();
    if (!scrollBox) {
      setShowScrollBottom(false);
      return;
    }
    const lastUserEl = scrollBox.querySelector(".wb-turn-user-latest");
    if (lastUserEl) {
      const style = window.getComputedStyle(scrollBox);
      const padTop = parseFloat(style.paddingTop) || 0;
      const padBottom = parseFloat(style.paddingBottom) || 0;
      const nextMinH = Math.max(0, Math.floor(scrollBox.clientHeight - lastUserEl.offsetHeight - padTop - padBottom));
      setLatestAiMinHeight((prev) => (Math.abs(prev - nextMinH) > 2 ? nextMinH : prev));
    }
    const distanceFromBottom = scrollBox.scrollHeight - scrollBox.scrollTop - scrollBox.clientHeight;
    setShowScrollBottom(distanceFromBottom > 24);
  }, [getScrollBox]);

  // 监听视口尺寸与消息内容高度变化（回答不断长高时不自动上推，仅刷新回底箭头可见性）
  useEffect(() => {
    if (turns.length === 0) {
      setLatestAiMinHeight(0);
      setShowScrollBottom(false);
      lastScrolledTurnRef.current = "";
      prevThreadIdRef.current = thread?.id || "";
      return;
    }

    const scrollBox = getScrollBox();
    if (!scrollBox) return;

    syncScrollMetrics();
    const contentEl = scrollBox.querySelector(".ant-bubble-list-scroll-content");
    if (typeof ResizeObserver === "undefined") return;

    const ro = new ResizeObserver(() => {
      syncScrollMetrics();
    });
    ro.observe(scrollBox);
    if (contentEl) ro.observe(contentEl);
    return () => ro.disconnect();
  }, [turns.length, thread?.id, getScrollBox, syncScrollMetrics]);

  // 每次发出新问题（或切换会话）时，把最新一条用户问题一次性滚动到消息区顶部
  useEffect(() => {
    if (!lastTurnId) return;
    if (lastScrolledTurnRef.current === lastTurnId) return;

    const threadChanged = prevThreadIdRef.current !== (thread?.id || "");
    prevThreadIdRef.current = thread?.id || "";
    lastScrolledTurnRef.current = lastTurnId;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      syncScrollMetrics();
      raf2 = window.requestAnimationFrame(() => {
        const scrollBox = getScrollBox();
        if (!scrollBox) return;
        const lastUserEl = scrollBox.querySelector(".wb-turn-user-latest");
        if (!lastUserEl) return;
        const padTop = parseFloat(window.getComputedStyle(scrollBox).paddingTop) || 0;
        const scrollRect = scrollBox.getBoundingClientRect();
        const userRect = lastUserEl.getBoundingClientRect();
        const targetTop = Math.max(0, scrollBox.scrollTop + (userRect.top - scrollRect.top) - padTop);
        scrollBox.scrollTo({
          top: targetTop,
          behavior: threadChanged || reducedMotion ? "auto" : "smooth",
        });
        syncScrollMetrics();
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [lastTurnId, thread?.id, getScrollBox, syncScrollMetrics]);

  const handleScrollToBottom = () => {
    const scrollBox = getScrollBox();
    if (!scrollBox) return;
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scrollBox.scrollTo({
      top: Math.max(0, scrollBox.scrollHeight - scrollBox.clientHeight),
      behavior: reducedMotion ? "auto" : "smooth",
    });
  };

  const canSendMonthlyOnly =
    selectedSkillIds.length === 1 && selectedSkillIds[0] === "monthly-redhead-report";
  const canSubmit = Boolean(inputVal.trim()) || canSendMonthlyOnly;

  const composerPlaceholder = useMemo(() => {
    if (selectedSkills.length === 1) {
      const only = selectedSkills[0];
      return SKILL_PLACEHOLDERS[only.id] || only.prompt || "请输入具体问题...";
    }
    if (selectedSkills.length > 1) {
      return `已组合 ${selectedSkills.length} 项技能，输入你的综合分析要求（如涉及的医院、品规或关注重点）`;
    }
    return (
      contextPlaceholder ||
      "今天帮你做些什么？输入 @ 切换机构范围，输入 / 调用药事与报告技能"
    );
  }, [selectedSkills, contextPlaceholder]);

  const triggerSend = (rawText, overrideSkillIds) => {
    let clean = (rawText ?? inputVal).trim();
    if (!clean && !overrideSkillIds && canSendMonthlyOnly) {
      clean = `编制 ${currentScopeLabel} ${month} 月药品供需监测、14天断货预警与跨院余缺撮合月度分析报告。`;
    }
    if (!clean) return;
    const explicitOverride = Array.isArray(overrideSkillIds)
      ? overrideSkillIds.filter(Boolean)
      : overrideSkillIds
        ? [overrideSkillIds]
        : [];
    const defaultChatSkill =
      allSkills.find((s) => s.id === "adhoc-topic-report")?.id ||
      allSkills.find((s) => s.category !== "report")?.id ||
      allSkills[0]?.id ||
      "adhoc-topic-report";
    const inferredMonthly =
      selectedSkillIds.length === 0 &&
      /月度.*报告|月报/.test(clean) &&
      allSkills.some((s) => s.id === "monthly-redhead-report")
        ? ["monthly-redhead-report"]
        : [];
    const useSkills =
      explicitOverride.length > 0
        ? explicitOverride
        : selectedSkillIds.length > 0
          ? selectedSkillIds
          : inferredMonthly.length > 0
            ? inferredMonthly
            : [defaultChatSkill];
    setInputVal("");
    setSelectedSkillIds([]);
    onSubmitQuestion?.(clean, useSkills);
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
        onClick: () => toggleSkill(sk.id),
      })),
    [allSkills]
  );

  const skillHeaderNode =
    selectedSkills.length > 0 ? (
      <div
        className="wb-sender-skill-bar"
        onClick={(e) => {
          if (e.target === e.currentTarget) senderRef.current?.focus?.();
        }}
      >
        {selectedSkills.map((sk) => (
          <span key={sk.id} className="wb-input-skill-tag" data-skill-id={sk.id}>
            <SkillIcon size={13} />
            <span>{sk.name}</span>
            <button
              type="button"
              className="wb-input-skill-remove"
              aria-label={`移除技能 ${sk.name}`}
              onClick={() => removeSkill(sk.id)}
            >
              <CloseOutlined style={{ fontSize: 10 }} />
            </button>
          </span>
        ))}
      </div>
    ) : null;

  const renderComposer = (compact = false) => (
    <div className={`wb-composer-tray ${selectedSkills.length > 0 ? "has-skill-tags" : ""}`}>
      {!canUseAgent && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 10 }}
          title={`当前角色「${actor?.role_name || "只读角色"}」未开放药事智能体问数权限，发起提问将由服务端拦截并写入审计日志。`}
        />
      )}
      <Suggestion
        items={suggestionItems}
        onSelect={(val) => {
          if (val.startsWith("skill:")) {
            const id = val.slice(6);
            addSkill(id, { stripTrigger: true });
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
            header={skillHeaderNode}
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
            onKeyDown={(e) => {
              onKeyDown(e);
              if (!e.defaultPrevented && e.key === "Backspace" && !inputVal && selectedSkillIds.length > 0) {
                setSelectedSkillIds((prev) => prev.slice(0, -1));
              }
            }}
            onSubmit={(msg) => triggerSend(msg)}
            onCancel={onCancelRun}
            loading={senderBusy}
            autoSize={compact ? { minRows: 1, maxRows: 4 } : { minRows: 3, maxRows: 6 }}
            placeholder={composerPlaceholder}
            suffix={false}
            footer={(_, { components }) => {
              const { SendButton } = components;
              return (
                <Flex justify="space-between" align="center" gap={8} wrap="wrap">
                  <Space size={8} wrap>
                    <Dropdown
                      menu={{
                        multiple: true,
                        selectedKeys: selectedSkillIds,
                        items: skillMenuItems,
                      }}
                      trigger={["click"]}
                      placement="topLeft"
                    >
                      <button
                        type="button"
                        className={`wb-composer-skill-btn ${selectedSkills.length > 0 ? "is-active" : ""}`}
                        aria-label="添加或切换药事技能"
                      >
                        <SkillIcon size={14} />
                        <span>技能</span>
                      </button>
                    </Dropdown>
                    <button
                      type="button"
                      aria-pressed={showCitations}
                      className={`wb-composer-skill-btn ${showCitations ? "is-active" : ""}`}
                      onClick={() => setShowCitations((v) => !v)}
                    >
                      <FileTextOutlined style={{ fontSize: 13.5 }} />
                      <span>说明书溯源</span>
                    </button>
                  </Space>
                  <Space size={10} align="center">
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {modelName}
                    </Text>
                    {senderBusy ? (
                      <Button size="small" onClick={onCancelRun}>
                        {running ? "停止等待" : "显示全文"}
                      </Button>
                    ) : (
                      <SendButton type="primary" shape="circle" disabled={!canSubmit} />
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
              <button type="button" className="wb-meta-dropdown-btn">
                <FolderOpenOutlined />
                <span>{currentScopeLabel}</span>
                <span style={{ fontSize: 10, opacity: 0.65 }}>▾</span>
              </button>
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
              <button type="button" className="wb-meta-dropdown-btn tabular-nums">
                <CalendarOutlined />
                <span>{month}</span>
                <span style={{ fontSize: 10, opacity: 0.65 }}>▾</span>
              </button>
            </Dropdown>
          )}
        </Space>

        <Space size={6} style={{ fontSize: 11.5, color: token.colorTextTertiary }}>
          <SafetyCertificateOutlined style={{ color: keyConfigured ? token.colorSuccess : token.colorWarning }} />
          <span>
            {keyConfigured ? "只读药学沙箱 · 身份证已脱敏" : "未配置模型密钥（可在运营后台或 .env 填写）"}
          </span>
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
          内容由 AI 基于只读药学快照与药品说明书生成，临床用药与报告结论请核实重要信息
        </div>
      </div>
    );
  }

  // 对话态：上方 Bubble.List 独立滚动，新问题置顶、超屏不自动上推并显示悬浮回底箭头，下方 Sender 固定吸底
  const bubbleItems = [];
  for (let i = 0; i < turns.length; i += 1) {
    const turn = turns[i];
    const isLastTurn = i === turns.length - 1;
    bubbleItems.push({
      key: `${turn.id}-user`,
      role: "user",
      className: isLastTurn ? "wb-turn-user-latest" : undefined,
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
    const rawContent = (res?.answer || turn.streamText || "").trimStart();
    const hasTools = thoughtItems.length > 0 || turn.running;
    const readyForExtras = Boolean(res) && Boolean(turn.revealDone);

    bubbleItems.push({
      key: `${turn.id}-ai`,
      role: "ai",
      className: isLastTurn ? "wb-turn-ai-latest" : undefined,
      style:
        isLastTurn && latestAiMinHeight > 0
          ? { maxWidth: 820, marginInline: "auto", width: "100%", minHeight: latestAiMinHeight }
          : undefined,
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

          {/* 3. 正文显现完毕后，柔和淡入药品说明书引用、Word 卡片与人工交接单 */}
          {readyForExtras && showCitations && res?.monograph_citations?.length > 0 && (
            <div className="wb-fade-in">
              <Sources
                defaultExpanded={false}
                title={`引用 ${res.monograph_citations.length} 份药品说明书（点击展开）`}
                items={res.monograph_citations.map((c) => ({
                  key: c.std_drug_id,
                  title: `${c.common_name}（修订 ${c.amend_date}）`,
                  icon: <FileTextOutlined />,
                  description: "点击查看完整说明书",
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
      <div ref={scrollStageRef} style={{ flex: 1, minHeight: 0, position: "relative" }}>
        <Bubble.List
          ref={bubbleListRef}
          autoScroll={false}
          onScroll={syncScrollMetrics}
          items={bubbleItems}
          style={{ height: "100%" }}
          styles={{ scroll: { height: "100%", padding: "12px 24px 20px" } }}
          role={{
            user: {
              placement: "end",
              shape: "corner",
              variant: "filled",
              style: { maxWidth: 820, marginInline: "auto", width: "100%" },
              styles: {
                content: {
                  background: isDark ? "#252832" : "#F3F4F6",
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

        {showScrollBottom && (
          <button
            type="button"
            className="wb-scroll-bottom-btn wb-fade-in"
            onClick={handleScrollToBottom}
            aria-label="滚动到最底部内容"
            title="滑到底部"
          >
            <ArrowDownOutlined style={{ fontSize: 14 }} />
          </button>
        )}
      </div>

      <div
        style={{
          flexShrink: 0,
          padding: "8px 24px 14px",
          background: "transparent",
        }}
      >
        <div style={{ maxWidth: 820, margin: "0 auto" }}>{renderComposer(true)}</div>
      </div>
    </div>
  );
}
