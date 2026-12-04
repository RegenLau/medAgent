import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Dropdown, Flex, Image, Modal, Popover, Segmented, Space, Spin, Tag, Tooltip, Typography, theme } from "antd";
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CheckOutlined,
  CloseOutlined,
  DownOutlined,
  DownloadOutlined,
  EyeFilled,
  EyeOutlined,
  FileExcelOutlined,
  FilePdfOutlined,
  FileTextOutlined,
  FileWordOutlined,
  FolderOpenOutlined,
  LeftOutlined,
  LoadingOutlined,
  PaperClipOutlined,
  PictureOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  UpOutlined,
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
import { downloadReport, uploadAgentAttachment } from "../api";
import AgentReportCharts from "./AgentReportCharts";
import AgentHandoffCard from "./governance/AgentHandoffCard";
import { buildReportSegments } from "../utils/reportChartLayout";

const MAX_PENDING_ATTACHMENTS = 6;

const DEFAULT_EFFORT_OPTIONS = [
  { value: "", label: "模型默认", short: "默认" },
  { value: "off", label: "关闭思考", short: "Off" },
  { value: "low", label: "轻度思考", short: "Low" },
  { value: "high", label: "深度思考", short: "High" },
  { value: "max", label: "极致思考", short: "Max" },
];

const DEFAULT_MODEL_OPTIONS = [
  { value: "deepseek-flash", label: "DeepSeek-Flash", description: "快速响应 · 默认推荐" },
  { value: "deepseek-chat", label: "DeepSeek-Chat", description: "均衡对话 · 公文与专题分析" },
  { value: "deepseek-reasoner", label: "DeepSeek-Reasoner", description: "深度推理 · 复杂药学研判" },
];

function formatFileSize(bytes = 0) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderDocIcon(filename = "") {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return <FilePdfOutlined />;
  if (lower.endsWith(".xls") || lower.endsWith(".xlsx") || lower.endsWith(".ods") || lower.endsWith(".csv")) {
    return <FileExcelOutlined />;
  }
  if (lower.endsWith(".doc") || lower.endsWith(".docx") || lower.endsWith(".rtf")) {
    return <FileWordOutlined />;
  }
  return <FileTextOutlined />;
}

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
 * 帧驱动平滑流式 Markdown + 章节内联图表渲染器：
 * - 基于 requestAnimationFrame 连续速率曲线与 ~32ms 节流提交，每拍推进 2–7 字并配合柔和淡入；
 * - 若存在 report_charts，按当前已显现的章节语义边界将图表实时内联插入对应章节正文下方；
 * - 流式期间已闭合章节仅在首次高置信匹配时锁定插图，尾段保留增量动画以防闪烁；
 * - 全部字显出后切至完整排布并通知外部展示底部引用与操作条；自动适配 prefers-reduced-motion。
 */
function StreamingMarkdown({
  content = "",
  charts = [],
  running = false,
  revealDone = false,
  isDark = false,
  onRevealDone,
}) {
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
  const lockedPlacementsRef = useRef(new Map());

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

  const isAnimating = !revealDone && !reducedMotion;
  const visibleText = isAnimating ? content.slice(0, shownLen) : content;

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

  const staticOption = useMemo(
    () => ({
      hasNextChunk: false,
      incremental: false,
      enableAnimation: false,
      tail: false,
    }),
    []
  );

  const segments = useMemo(
    () =>
      buildReportSegments(visibleText, charts, {
        streaming: isAnimating,
        lockedPlacements: lockedPlacementsRef.current,
      }),
    [visibleText, charts, isAnimating]
  );

  const mdClassName = `dsh-xmarkdown ${isDark ? "x-markdown-dark" : "x-markdown-light"}`;

  if (segments.length <= 1) {
    return (
      <div className={mdClassName}>
        <XMarkdown content={visibleText} streaming={streamingOption} />
      </div>
    );
  }

  return (
    <div className="dsh-report-flow">
      {segments.map((seg) =>
        seg.type === "charts" ? (
          <AgentReportCharts key={seg.key} charts={seg.charts} inline />
        ) : (
          <div key={seg.key} className={mdClassName}>
            <XMarkdown
              content={seg.content}
              streaming={seg.isTail && isAnimating ? streamingOption : staticOption}
            />
          </div>
        )
      )}
    </div>
  );
}

/**
 * 标准 Ant Design X 智能体对话面板（统一承载日常问数、核查技能与月度报告编制）：
 * 1) 空态（未提问）：居中欢迎抬头 + 5 项药学工作场景胶囊 + 双层圆角 Sender（左下角「技能」按钮 + / 触发）+ 联动 3 条推荐问题胶囊；
 * 2) 对话态（已提问）：上方 Bubble.List 独立滚动展示逐步显现的正文与默认收起的思考/工具链，
 *    支持一键下载无红头的普通 Word 版报告（.docx），Sender 始终固定在视口最底部。
 */
const COMMISSION_WORK_SCENES = [
  { id: "catalog", label: "目录清洗" },
  { id: "audit", label: "处方抽查" },
  { id: "syndrome", label: "五大症候群预警" },
  { id: "essential", label: "基本药物分析" },
  { id: "delivery-audit", label: "配送企业监管" },
  { id: "stock-warn", label: "短缺药储备预警" },
];

const HOSPITAL_WORK_SCENES = [
  { id: "data-analysis", label: "数据分析" },
  { id: "write-report", label: "撰写报告" },
  { id: "plan-drafting", label: "方案制定" },
  { id: "drug-lookup", label: "用药查询" },
];

const SKILL_PLACEHOLDERS = {
  "catalog-governance-check": "直接发送核查医疗机构药品目录清洗标注及疾病/症候群打标进展，或指定异常类型",
  "prescription-audit-check": "直接发送汇总省级处方抽查合格率、不合理大类，并核查区域初审放行与省标复核的规则差异",
  "syndrome-warning-report": "直接发送生成本期五大症候群地区预警报告，聚焦湖北省红/橙异常市州及退烧药、抗病毒药、止泻药异动",
  "delivery-performance-report": "直接发送生成基于湖北省医药招采子系统的配送企业监管报告，或指定市州/配送企业",
  "essential-drug-report": "直接发送生成本期基本药物配备使用情况分析报告，核查各级别医疗机构达标与非基药替代",
  "usage-anomaly-report": "直接发送生成本期固定模板用量异动报告，或指定说明书药理大类（如：聚焦呼吸系统与儿科用药）",
  "adhoc-topic-report": "用自然语言描述专题需求，自动组合目录清洗、处方抽查、症候群预警、配送企业监管、基药与储备数据成稿",
  "shortage-substitution": "输入缺药医院与药品，如：鹤峰布洛芬混悬液的说明书备选与禁忌",
  "restock-dispatch": "直接发送生成本期短缺药宏观储备预警单，聚焦易短缺、急抢救与季节性重点药品的省—市—县储备",
  "monthly-redhead-report": "可直接发送生成本期供需月报，或补充重点关注方向（如：突出儿科与冷链品规）",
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
  modelOptions = [],
  defaultReasoningEffort = "",
  reasoningEffortOptions = [],
  officeReady = false,
  keyConfigured = true,
  isDark = false,
  contextPlaceholder = "",
  onSubmitQuestion,
  onCancelRun,
  onExportTurnBrief,
  onExportTurnPdf,
  onPreviewTurnDoc,
  onToggleTurnHandoff,
  onRevealDone,
  onOpenMonograph,
  onToast,
}) {
  const [inputVal, setInputVal] = useState("");
  const [selectedSkillIds, setSelectedSkillIds] = useState([]);
  const [selectedSceneId, setSelectedSceneId] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState([]);
  const [modelOverride, setModelOverride] = useState(null);
  const [reasoningEffortOverride, setReasoningEffortOverride] = useState(null);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [modelMenuPage, setModelMenuPage] = useState("root");
  const [isDragOver, setIsDragOver] = useState(false);
  const [exportingTurnId, setExportingTurnId] = useState(null);
  const [exportingPdfTurnId, setExportingPdfTurnId] = useState(null);
  const [reportStyle, setReportStyle] = useState("visual");
  const [previewState, setPreviewState] = useState({
    open: false,
    loading: false,
    title: "",
    pages: [],
    pageCount: 0,
    docxUrl: "",
    pdfUrl: "",
    error: "",
  });
  const [latestAiMinHeight, setLatestAiMinHeight] = useState(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const senderRef = useRef(null);
  const imageInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const bubbleListRef = useRef(null);
  const scrollStageRef = useRef(null);
  const lastScrolledTurnRef = useRef("");
  const prevThreadIdRef = useRef(thread?.id || "");
  const { token } = theme.useToken();

  // 切换机构范围时清空跨院未发送附件，避免越权校验报错
  useEffect(() => {
    setPendingAttachments([]);
  }, [scope]);

  const resolvedModelOptions = useMemo(() => {
    const base = modelOptions?.length > 0 ? [...modelOptions] : [...DEFAULT_MODEL_OPTIONS];
    if (modelName && !base.some((m) => m.value === modelName)) {
      base.unshift({ value: modelName, label: modelName, description: "当前默认模型" });
    }
    return base;
  }, [modelOptions, modelName]);

  const effortOptions = useMemo(
    () => (reasoningEffortOptions?.length > 0 ? reasoningEffortOptions : DEFAULT_EFFORT_OPTIONS),
    [reasoningEffortOptions]
  );

  const effectiveModel = modelOverride || modelName || "deepseek-flash";
  const effectiveModelLabel = useMemo(() => {
    const found = resolvedModelOptions.find((m) => m.value === effectiveModel);
    return found ? found.label : effectiveModel;
  }, [resolvedModelOptions, effectiveModel]);

  const effectiveEffort = reasoningEffortOverride !== null ? reasoningEffortOverride : defaultReasoningEffort || "";
  const effectiveEffortShort = useMemo(() => {
    const found = effortOptions.find((o) => o.value === effectiveEffort);
    return found?.short || found?.label || "默认";
  }, [effortOptions, effectiveEffort]);

  const uploadingAny = useMemo(() => pendingAttachments.some((a) => a.uploading), [pendingAttachments]);
  const readyAttachments = useMemo(
    () => pendingAttachments.filter((a) => !a.uploading && a.id),
    [pendingAttachments]
  );

  const canUseAgent = !actor || (actor.permissions || []).includes("use_agent");

  const handleUploadFiles = useCallback(
    async (fileList) => {
      const files = Array.from(fileList || []).filter(Boolean);
      if (files.length === 0) return;
      if (!canUseAgent) {
        onToast?.("当前角色未开放药事智能体权限，无法上传附件。", "warning");
        return;
      }
      const remaining = MAX_PENDING_ATTACHMENTS - pendingAttachments.length;
      if (remaining <= 0) {
        onToast?.(`单次最多上传 ${MAX_PENDING_ATTACHMENTS} 个图片或附件。`, "warning");
        return;
      }
      const batch = files.slice(0, remaining);
      if (files.length > remaining) {
        onToast?.(`单次最多附带 ${MAX_PENDING_ATTACHMENTS} 个文件，已截取前 ${remaining} 个。`, "info");
      }

      for (const file of batch) {
        const tempKey = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const isImg = (file.type || "").startsWith("image/");
        const localUrl = isImg ? URL.createObjectURL(file) : "";
        setPendingAttachments((prev) => [
          ...prev,
          {
            tempKey,
            id: "",
            kind: isImg ? "image" : "document",
            filename: file.name,
            size_bytes: file.size,
            localUrl,
            uploading: true,
          },
        ]);
        try {
          const uploaded = await uploadAgentAttachment(file, scope);
          setPendingAttachments((prev) =>
            prev.map((item) =>
              item.tempKey === tempKey ? { ...uploaded, tempKey, localUrl, uploading: false } : item
            )
          );
          if (uploaded?.office_note) {
            onToast?.(`${uploaded.filename}：${uploaded.office_note}`, "success");
          }
        } catch (err) {
          if (localUrl) URL.revokeObjectURL(localUrl);
          setPendingAttachments((prev) => prev.filter((item) => item.tempKey !== tempKey));
          onToast?.(err.message || `上传 ${file.name} 失败`, "error");
        }
      }
    },
    [pendingAttachments.length, scope, onToast, canUseAgent]
  );

  const removePendingAttachment = (targetKey) => {
    setPendingAttachments((prev) => {
      const found = prev.find((a) => (a.tempKey || a.id) === targetKey);
      if (found?.localUrl) URL.revokeObjectURL(found.localUrl);
      return prev.filter((a) => (a.tempKey || a.id) !== targetKey);
    });
  };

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

  const isHospitalScope = useMemo(
    () =>
      scope !== "hubei" &&
      !String(scope || "").startsWith("CITY_") &&
      !String(scope || "").startsWith("COUNTY_") &&
      !String(scope || "").startsWith("YGT_"),
    [scope]
  );

  const activeWorkScenes = isHospitalScope ? HOSPITAL_WORK_SCENES : COMMISSION_WORK_SCENES;

  const recommendedPrompts = useMemo(() => {
    if (!isHospitalScope) {
      const shortRegion =
        scope === "hubei"
          ? "全省"
          : currentScopeLabel.replace(/（.*?）/g, "").replace(/(卫健委|卫健局).*$/, "");

      if (selectedSceneId === "catalog") {
        return [
          {
            text: `核查${shortRegion}医院药品目录清洗标注与疾病/症候群打标进展`,
            skillId: "catalog-governance-check",
          },
          {
            text: `汇总${shortRegion}医保码缺失、异名混标等目录清洗典型对照`,
            skillId: "catalog-governance-check",
          },
          {
            text: `统计已打标五大症候群的目录品规分布及下游预警衔接情况`,
            skillId: "catalog-governance-check",
          },
        ];
      }

      if (selectedSceneId === "audit") {
        return [
          {
            text: `汇总${shortRegion} ${month} 省级处方抽查合格率、不合理大类及分市州排名`,
            skillId: "prescription-audit-check",
          },
          {
            text: `核查 ${month} 区域初审放行 · 省标复核检出（规则差异）督办清单`,
            skillId: "prescription-audit-check",
          },
          {
            text: `按省级自定义审方规则库抽查 ${month} 高风险处方`,
            skillId: "prescription-audit-check",
          },
        ];
      }

      if (selectedSceneId === "syndrome") {
        return [
          {
            text: `生成${shortRegion} ${month} 五大症候群地区预警报告`,
            skillId: "syndrome-warning-report",
          },
          {
            text: `分析 ${month} 湖北省红/橙异常市州及退烧药、抗病毒药、止泻药异动`,
            skillId: "syndrome-warning-report",
          },
          {
            text: `对比 ${month} 各区域症候群异动与下月备药预测`,
            skillId: "syndrome-warning-report",
          },
        ];
      }

      if (selectedSceneId === "delivery-audit") {
        return [
          {
            text: `基于省招采数据生成${shortRegion} ${month} 配送企业监管分析报告`,
            skillId: "delivery-performance-report",
          },
          {
            text: `对比 ${month} 各区域配送企业完成率与配送时效`,
            skillId: "delivery-performance-report",
          },
          {
            text: `筛查 ${month} 超期缺配单据及重点督办配送企业`,
            skillId: "delivery-performance-report",
          },
        ];
      }

      if (selectedSceneId === "essential") {
        return [
          {
            text: `生成${shortRegion} ${month} 基本药物配备使用报告`,
            skillId: "essential-drug-report",
          },
          {
            text: `对比 ${month} 各级别医院基药配备率与使用占比`,
            skillId: "essential-drug-report",
          },
          {
            text: `列出 ${month} 高金额非基药品规与替代建议`,
            skillId: "essential-drug-report",
          },
        ];
      }

      if (selectedSceneId === "stock-warn") {
        return [
          {
            text: `生成${shortRegion} ${month} 易短缺与急抢救药品宏观储备预警单`,
            skillId: "restock-dispatch",
          },
          {
            text: `排查省—市—县短缺药宏观储备告急区域与跨市县调剂建议`,
            skillId: "restock-dispatch",
          },
          {
            text: `梳理 ${month} 季节性重点药品储备可撑天数与保供方案`,
            skillId: "restock-dispatch",
          },
        ];
      }

      // 数智药政智能体默认首屏 3 条精简短问句（一行一条，直击核心药政场景）
      return [
        {
          text: `生成${shortRegion} ${month} 五大症候群地区预警报告`,
          skillId: "syndrome-warning-report",
        },
        {
          text: `生成${shortRegion} ${month} 配送企业监管分析报告`,
          skillId: "delivery-performance-report",
        },
        {
          text: `汇总${shortRegion} ${month} 省级处方抽查合格率及规则差异督办清单`,
          skillId: "prescription-audit-check",
        },
      ];
    }

    if (selectedSceneId === "data-analysis") {
      return [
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
      ];
    }

    if (selectedSceneId === "write-report") {
      return [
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
      ];
    }

    if (selectedSceneId === "plan-drafting") {
      return [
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
      ];
    }

    if (selectedSceneId === "drug-lookup") {
      return [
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
      ];
    }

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
  }, [isHospitalScope, currentScopeLabel, month, selectedSceneId]);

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
  const canSubmit = !uploadingAny && (Boolean(inputVal.trim()) || readyAttachments.length > 0 || canSendMonthlyOnly);

  const composerPlaceholder = useMemo(() => {
    if (selectedSkills.length === 1) {
      const only = selectedSkills[0];
      return SKILL_PLACEHOLDERS[only.id] || only.prompt || "请输入具体问题...";
    }
    if (selectedSkills.length > 1) {
      return `已组合 ${selectedSkills.length} 项技能，输入你的综合分析要求（如涉及的医院、品规或关注重点）`;
    }
    if (readyAttachments.length > 0) {
      return "已附带图片或文档，可直接发送分析，或补充你想核查的具体问题...";
    }
    return (
      contextPlaceholder ||
      "今天帮你做些什么？支持上传图片与 Word/Excel/PDF 附件，输入 @ 切机构，输入 / 选技能"
    );
  }, [selectedSkills, readyAttachments.length, contextPlaceholder]);

  const triggerSend = (rawText, overrideSkillIds, fastPreset = false) => {
    if (uploadingAny) return;
    let clean = (rawText ?? inputVal).trim();
    if (!clean && !overrideSkillIds && canSendMonthlyOnly && readyAttachments.length === 0) {
      clean = `编制 ${currentScopeLabel} ${month} 月药品供需监测、14天断货预警与跨院余缺撮合月度分析报告。`;
    }
    if (!clean && readyAttachments.length === 0) return;
    const explicitOverride = Array.isArray(overrideSkillIds)
      ? overrideSkillIds.filter(Boolean)
      : overrideSkillIds
        ? [overrideSkillIds]
        : [];
    const inferredMonthly =
      selectedSkillIds.length === 0 &&
      readyAttachments.length === 0 &&
      /月度.*报告|月报/.test(clean) &&
      allSkills.some((s) => s.id === "monthly-redhead-report")
        ? ["monthly-redhead-report"]
        : [];
    // 未手动选技能且非月报意图时传空数组，由后端按实际问题决定是否调用只读药学工具
    const useSkills =
      explicitOverride.length > 0
        ? explicitOverride
        : selectedSkillIds.length > 0
          ? selectedSkillIds
          : inferredMonthly.length > 0
            ? inferredMonthly
            : [];
    const sendAttachments = readyAttachments.map(({ localUrl, tempKey, uploading, ...rest }) => rest);
    for (const item of pendingAttachments) {
      if (item.localUrl) URL.revokeObjectURL(item.localUrl);
    }
    setInputVal("");
    setSelectedSkillIds([]);
    setPendingAttachments([]);
    onSubmitQuestion?.(clean, useSkills, {
      model: modelOverride,
      reasoningEffort: reasoningEffortOverride ?? (fastPreset ? "off" : null),
      attachments: sendAttachments,
    });
  };

  const handleExport = async (turn, overrideStyle = null) => {
    if (!turn?.result || !onExportTurnBrief) return;
    setExportingTurnId(turn.id);
    try {
      await onExportTurnBrief(turn, overrideStyle || reportStyle);
    } finally {
      setExportingTurnId(null);
    }
  };

  const handleExportPdf = async (turn, overrideStyle = null) => {
    if (!turn?.result || !onExportTurnPdf) return;
    setExportingPdfTurnId(turn.id);
    try {
      await onExportTurnPdf(turn, overrideStyle || reportStyle);
    } finally {
      setExportingPdfTurnId(null);
    }
  };

  const handleOpenPreview = async (turn, overrideStyle = null) => {
    if (!turn?.result || !onPreviewTurnDoc) return;
    setPreviewState({
      open: true,
      loading: true,
      title: turn.exportedDoc?.title || "文档页面预览",
      pages: [],
      pageCount: 0,
      docxUrl: "",
      pdfUrl: "",
      error: "",
    });
    try {
      const data = await onPreviewTurnDoc(turn, overrideStyle || reportStyle);
      if (!data) {
        setPreviewState((prev) => ({ ...prev, loading: false, error: "未能获取报告预览数据。" }));
        return;
      }
      setPreviewState({
        open: true,
        loading: false,
        title: data.title || "文档页面预览",
        pages: data.pages || [],
        pageCount: data.page_count || (data.pages || []).length,
        docxUrl: data.docxUrl || "",
        pdfUrl: data.pdfUrl || "",
        error: "",
      });
    } catch (err) {
      setPreviewState((prev) => ({
        ...prev,
        loading: false,
        error: err.message || "本地 Office 页面渲染失败。",
      }));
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

  const composerHeaderNode =
    selectedSkills.length > 0 || pendingAttachments.length > 0 ? (
      <div>
        {selectedSkills.length > 0 && (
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
        )}
        {pendingAttachments.length > 0 && (
          <div className="wb-sender-attachment-bar">
            {pendingAttachments.map((att) => {
              const chipKey = att.tempKey || att.id;
              return (
                <div key={chipKey} className="wb-att-chip" data-attachment-kind={att.kind}>
                  {att.kind === "image" && (att.localUrl || att.url) ? (
                    <img src={att.localUrl || att.url} alt={att.filename} className="wb-att-thumb" />
                  ) : (
                    <span className="wb-att-icon-badge">
                      {att.uploading ? <LoadingOutlined spin /> : renderDocIcon(att.filename)}
                    </span>
                  )}
                  <div className="wb-att-meta">
                    <div className="wb-att-name" title={att.filename}>
                      {att.filename}
                    </div>
                    <div className="wb-att-sub">
                      {att.uploading
                        ? "正在上传并解析..."
                        : att.office_note || `${formatFileSize(att.size_bytes)}${att.extracted_chars ? ` · ${att.extracted_chars} 字` : ""}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="wb-input-skill-remove"
                    aria-label={`移除附件 ${att.filename}`}
                    onClick={() => removePendingAttachment(chipKey)}
                  >
                    <CloseOutlined style={{ fontSize: 10 }} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    ) : null;

  const imageCount = pendingAttachments.filter((a) => a.kind === "image").length;
  const docCount = pendingAttachments.filter((a) => a.kind !== "image").length;

  const modelPopoverContent = (
    <div className="wb-model-popover-panel">
      {modelMenuPage === "root" && (
        <>
          <button
            type="button"
            className="wb-model-menu-row"
            onClick={() => setModelMenuPage("model")}
          >
            <span className="wb-model-menu-label">模型</span>
            <span className="wb-model-menu-value">
              <span>{effectiveModelLabel}</span>
              <RightOutlined style={{ fontSize: 11 }} />
            </span>
          </button>
          <button
            type="button"
            className="wb-model-menu-row"
            onClick={() => setModelMenuPage("effort")}
          >
            <span className="wb-model-menu-label">推理等级</span>
            <span className="wb-model-menu-value">
              <span>{effectiveEffortShort}</span>
              <RightOutlined style={{ fontSize: 11 }} />
            </span>
          </button>
        </>
      )}

      {modelMenuPage === "model" && (
        <>
          <button
            type="button"
            className="wb-model-menu-back"
            onClick={() => setModelMenuPage("root")}
          >
            <LeftOutlined style={{ fontSize: 11 }} />
            <span>模型</span>
          </button>
          {resolvedModelOptions.map((opt) => {
            const active = opt.value === effectiveModel;
            return (
              <button
                key={opt.value}
                type="button"
                className={`wb-model-option-row ${active ? "is-active" : ""}`}
                onClick={() => {
                  setModelOverride(opt.value === modelName ? null : opt.value);
                  setModelMenuPage("root");
                  setModelPopoverOpen(false);
                }}
              >
                <div className="wb-model-option-text">
                  <div className="wb-model-option-title">{opt.label}</div>
                  {opt.description && <div className="wb-model-option-desc">{opt.description}</div>}
                </div>
                {active && <CheckOutlined style={{ fontSize: 12, color: "var(--wb-accent)" }} />}
              </button>
            );
          })}
        </>
      )}

      {modelMenuPage === "effort" && (
        <>
          <button
            type="button"
            className="wb-model-menu-back"
            onClick={() => setModelMenuPage("root")}
          >
            <LeftOutlined style={{ fontSize: 11 }} />
            <span>推理等级</span>
          </button>
          {effortOptions.map((opt) => {
            const active = opt.value === effectiveEffort;
            return (
              <button
                key={opt.value || "__default__"}
                type="button"
                className={`wb-model-option-row ${active ? "is-active" : ""}`}
                onClick={() => {
                  setReasoningEffortOverride(opt.value === (defaultReasoningEffort || "") ? null : opt.value);
                  setModelMenuPage("root");
                  setModelPopoverOpen(false);
                }}
              >
                <div className="wb-model-option-text">
                  <div className="wb-model-option-title">{opt.short || opt.label}</div>
                  {opt.label && opt.label !== opt.short && (
                    <div className="wb-model-option-desc">{opt.label}</div>
                  )}
                </div>
                {active && <CheckOutlined style={{ fontSize: 12, color: "var(--wb-accent)" }} />}
              </button>
            );
          })}
        </>
      )}
    </div>
  );

  const renderComposer = (compact = false) => (
    <div
      className={`wb-composer-tray ${selectedSkills.length > 0 || pendingAttachments.length > 0 ? "has-skill-tags" : ""} ${isDragOver ? "is-drag-over" : ""}`}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setIsDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer?.files?.length) {
          handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        style={{ display: "none" }}
        aria-label="选择上传图片"
        onChange={(e) => {
          handleUploadFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,.doc,.xlsx,.xls,.ods,.pptx,.ppt,.pdf,.csv,.txt,.md,.json,.rtf"
        multiple
        style={{ display: "none" }}
        aria-label="选择上传文档附件"
        onChange={(e) => {
          handleUploadFiles(e.target.files);
          e.target.value = "";
        }}
      />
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
            header={composerHeaderNode}
            onPasteFile={(_, files) => {
              if (files?.length) handleUploadFiles(files);
            }}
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
                  <Space size={6} wrap>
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
                    <Tooltip title="上传图片（支持 PNG/JPG/WEBP 或直接粘贴截图）" mouseEnterDelay={0.4}>
                      <button
                        type="button"
                        className={`wb-composer-skill-btn ${imageCount > 0 ? "is-active" : ""}`}
                        aria-label="上传图片"
                        disabled={!canUseAgent || uploadingAny}
                        onClick={() => imageInputRef.current?.click()}
                      >
                        <PictureOutlined style={{ fontSize: 13.5 }} />
                        <span>{imageCount > 0 ? `图片 (${imageCount})` : "图片"}</span>
                      </button>
                    </Tooltip>
                    <Tooltip
                      title={
                        officeReady
                          ? "上传附件（Word/Excel/PDF/PPT/CSV/TXT，本地 Office 引擎已就绪）"
                          : "上传附件（支持 Word/Excel/CSV/TXT；PDF 与旧版 Office 需先在运营后台初始化本地 Office 引擎）"
                      }
                      mouseEnterDelay={0.4}
                    >
                      <button
                        type="button"
                        className={`wb-composer-skill-btn ${docCount > 0 ? "is-active" : ""}`}
                        aria-label="上传附件"
                        disabled={!canUseAgent || uploadingAny}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <PaperClipOutlined style={{ fontSize: 13.5 }} />
                        <span>{docCount > 0 ? `附件 (${docCount})` : "附件"}</span>
                      </button>
                    </Tooltip>
                  </Space>
                  <Space size={8} align="center">
                    <Popover
                      content={modelPopoverContent}
                      trigger="click"
                      placement="topRight"
                      arrow={false}
                      open={modelPopoverOpen}
                      onOpenChange={(open) => {
                        setModelPopoverOpen(open);
                        if (!open) setModelMenuPage("root");
                      }}
                      styles={{ container: { padding: 6, borderRadius: 16 } }}
                    >
                      <button
                        type="button"
                        className={`wb-model-pill ${modelPopoverOpen ? "is-open" : ""}`}
                        aria-label="切换模型与推理等级"
                      >
                        <span className="wb-model-pill-name">{effectiveModelLabel}</span>
                        <span className="wb-model-pill-effort">{effectiveEffortShort}</span>
                        <span className="wb-model-pill-arrow">
                          {modelPopoverOpen ? <UpOutlined /> : <DownOutlined />}
                        </span>
                      </button>
                    </Popover>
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
        <span className="wb-meta-scope-badge" title={`当前问数数据范围：${currentScopeLabel}`}>
          <FolderOpenOutlined />
          <span>数据范围：{currentScopeLabel}</span>
        </span>

        <Space size={6} style={{ fontSize: 11.5, color: token.colorTextTertiary }}>
          <SafetyCertificateOutlined style={{ color: keyConfigured ? token.colorSuccess : token.colorWarning }} />
          <span>
            {keyConfigured
              ? thread?.sdk_session_ready
                ? "会话已持久化 · 只读药学沙箱"
                : "只读药学沙箱 · 身份证已脱敏"
              : "未配置模型密钥（可在运营后台或 .env 填写）"}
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
              title={isHospitalScope ? "药事智能体，我帮你" : "数智药政智能体，请提问"}
            />
          </div>

          <Flex wrap="wrap" gap={8} justify="center" style={{ marginBottom: 16 }}>
            {activeWorkScenes.map((scene) => {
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
                if (item) triggerSend(item.text, item.skillId, true);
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
          卫生专网内网运行 · 算力与模型对接湖北省数据集团 · 当前演示采用脱敏数据，临床与公文结论请核实
        </div>
      </div>
    );
  }

  // 对话态：上方 Bubble.List 独立滚动，新问题置顶、超屏不自动上推并显示悬浮回底箭头，下方 Sender 固定吸底
  const bubbleItems = [];
  for (let i = 0; i < turns.length; i += 1) {
    const turn = turns[i];
    const isLastTurn = i === turns.length - 1;
    const turnAttachments = turn.attachments || turn.result?.attachments || [];
    const imgAtts = turnAttachments.filter((a) => a.kind === "image");
    const docAtts = turnAttachments.filter((a) => a.kind !== "image");
    bubbleItems.push({
      key: `${turn.id}-user`,
      role: "user",
      className: isLastTurn ? "wb-turn-user-latest" : undefined,
      content:
        turnAttachments.length > 0 ? (
          <div>
            {imgAtts.length > 0 && (
              <div className="wb-user-attachments">
                <Image.PreviewGroup>
                  {imgAtts.map((img) => (
                    <Image
                      key={img.id || img.filename}
                      src={img.url}
                      alt={img.filename}
                      width={76}
                      height={76}
                      style={{ objectFit: "cover", borderRadius: 8 }}
                    />
                  ))}
                </Image.PreviewGroup>
              </div>
            )}
            {docAtts.length > 0 && (
              <div className="wb-user-attachments">
                {docAtts.map((doc) => (
                  <span key={doc.id || doc.filename} className="wb-user-att-tag">
                    {renderDocIcon(doc.filename)}
                    <span>{doc.filename}</span>
                    {doc.office_note && (
                      <Text type="secondary" style={{ fontSize: 11 }}>
                        · {doc.office_note}
                      </Text>
                    )}
                  </span>
                ))}
              </div>
            )}
            <div>{turn.question}</div>
          </div>
        ) : (
          turn.question
        ),
    });

    const thoughtItems = (turn.toolEvents || []).map((ev, idx) => ({
      key: `${turn.id}-tool-${idx}`,
      title: ev.label || "只读药学数据核查",
      status: "success",
      icon: <SkillIcon size={13} />,
      content: <Text style={{ fontSize: 12 }}>{ev.summary}</Text>,
      collapsible: true,
    }));

    const res = turn.result;
    const rawContent = (res?.answer || turn.streamText || "").trimStart();
    const turnCharts = res?.report_charts || turn.streamCharts || [];
    const thinkingText = (turn.thinkingText || res?.thinking_text || "").trim();
    const hasProcess = thoughtItems.length > 0 || Boolean(thinkingText) || turn.running;
    const thinkTitle = turn.running
      ? turn.statusMsg || "正在思考..."
      : thoughtItems.length > 0 && thinkingText
        ? `已完成思考 · 调用 ${thoughtItems.length} 次查询工具（点击展开）`
        : thoughtItems.length > 0
          ? `已调用 ${thoughtItems.length} 次查询工具（点击展开）`
          : "已完成思考（点击展开思路）";
    const readyForExtras = Boolean(res) && Boolean(turn.revealDone);
    const effortUsed = res?.reasoning_effort || turn.reasoningEffort || "";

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
          {/* 1. 思考与工具调用过程默认收起，仅按实际推理与工具回执展示 */}
          {hasProcess && (
            <Think
              loading={turn.running}
              blink={turn.running}
              defaultExpanded={false}
              title={thinkTitle}
            >
              {thinkingText && <div className="wb-thinking-box">{thinkingText}</div>}
              {thoughtItems.length > 0 ? (
                <ThoughtChain items={thoughtItems} line="solid" />
              ) : !thinkingText ? (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {turn.statusMsg || "正在理解问题..."}
                </Text>
              ) : null}
            </Think>
          )}

          {/* 2. 错误反馈或渐进式淡入 Markdown 正文（分析图表随对应章节内联展示在正文下方） */}
          {turn.error ? (
            <Alert type="error" showIcon title="分析中断" description={turn.error} />
          ) : rawContent ? (
            <StreamingMarkdown
              key={`${turn.id}-md`}
              content={rawContent}
              charts={turnCharts}
              running={Boolean(turn.running)}
              revealDone={Boolean(turn.revealDone)}
              isDark={isDark}
              onRevealDone={() => onRevealDone?.(turn.id)}
            />
          ) : null}

          {/* 3. 正文显现完毕后，柔和淡入药品说明书引用、导出文件卡片与人工交接单 */}

          {readyForExtras && res?.monograph_citations?.length > 0 && (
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
            <div className="wb-export-file-grid wb-fade-in">
              <FileCard
                icon="word"
                name={`${turn.exportedDoc.title}.docx`}
                description={exportingTurnId === turn.id ? "正在生成 Word..." : "Word 版分析报告 · 点击下载"}
                style={{ cursor: "pointer" }}
                onClick={() => handleExport(turn)}
              />
              {onPreviewTurnDoc && (
                <FileCard
                  icon={<EyeFilled />}
                  styles={{ icon: { color: "#0071e3" } }}
                  name="真实页面预览"
                  description="本地 Office 渲染 · 逐页预览"
                  style={{ cursor: "pointer" }}
                  onClick={() => handleOpenPreview(turn)}
                />
              )}
              {onExportTurnPdf && (
                <FileCard
                  icon="pdf"
                  name={`${turn.exportedDoc.title}.pdf`}
                  description={exportingPdfTurnId === turn.id ? "正在转换 PDF..." : "PDF 版分析报告 · 点击下载"}
                  style={{ cursor: "pointer" }}
                  onClick={() => handleExportPdf(turn)}
                />
              )}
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
          {effortUsed && effortUsed !== "off" && (
            <Tag style={{ margin: 0, fontSize: 11, lineHeight: "18px" }}>
              思考: {effortUsed}
            </Tag>
          )}
          {res?.sdk_session_resumed && (
            <Tag color="blue" style={{ margin: 0, fontSize: 11, lineHeight: "18px" }}>
              续聊会话
            </Tag>
          )}
        </Space>
      ),
      footer: readyForExtras ? (
        <Flex align="center" justify="space-between" gap={8} wrap="wrap" className="wb-fade-in" style={{ marginTop: 4 }}>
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
                label: exportingTurnId === turn.id ? "正在生成 Word..." : "下载 Word",
                onItemClick: () => handleExport(turn),
              },
              ...(onExportTurnPdf
                ? [
                    {
                      key: "pdf",
                      icon: <FilePdfOutlined />,
                      label: exportingPdfTurnId === turn.id ? "转换 PDF 中..." : "下载 PDF",
                      onItemClick: () => handleExportPdf(turn),
                    },
                  ]
                : []),
              ...(onPreviewTurnDoc
                ? [
                    {
                      key: "preview",
                      icon: <EyeOutlined />,
                      label: "页面预览",
                      onItemClick: () => handleOpenPreview(turn),
                    },
                  ]
                : []),
              {
                key: "handoff",
                icon: <UserSwitchOutlined />,
                label: turn.showHandoff ? "收起人工交接单" : "转人工复核交接单",
                onItemClick: () => onToggleTurnHandoff?.(turn.id),
              },
            ]}
          />
          <Segmented
            size="small"
            value={reportStyle}
            onChange={setReportStyle}
            options={[
              { label: "可视化研判版", value: "visual" },
              { label: "政务通报版(无图)", value: "gov_brief" },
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

      <Modal
        open={previewState.open}
        title={
          <Flex align="center" justify="space-between" gap={12} style={{ paddingRight: 28 }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {previewState.title}（本地 Office 引擎渲染{previewState.pageCount ? ` · 共 ${previewState.pageCount} 页` : ""}）
            </span>
          </Flex>
        }
        width={860}
        footer={
          <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              由本地 LibreOffice Kit 离线渲染，不上传第三方服务
            </Text>
            <Space size={8}>
              {previewState.docxUrl && (
                <Button
                  icon={<DownloadOutlined />}
                  onClick={() =>
                    downloadReport(previewState.docxUrl, previewState.title, ".docx").catch((e) =>
                      onToast?.(e.message, "error")
                    )
                  }
                >
                  下载 Word
                </Button>
              )}
              {previewState.pdfUrl && (
                <Button
                  type="primary"
                  icon={<FilePdfOutlined />}
                  onClick={() =>
                    downloadReport(previewState.pdfUrl, previewState.title, ".pdf").catch((e) =>
                      onToast?.(e.message, "error")
                    )
                  }
                >
                  下载 PDF
                </Button>
              )}
              <Button onClick={() => setPreviewState((prev) => ({ ...prev, open: false }))}>关闭</Button>
            </Space>
          </Flex>
        }
        onCancel={() => setPreviewState((prev) => ({ ...prev, open: false }))}
        destroyOnHidden
      >
        {previewState.loading ? (
          <Flex vertical align="center" justify="center" gap={12} style={{ padding: "56px 0" }}>
            <Spin size="large" />
            <Text type="secondary">正在调用本地 Office 引擎渲染文档页面...</Text>
          </Flex>
        ) : previewState.error ? (
          <Alert type="warning" showIcon title="无法预览文档页面" description={previewState.error} />
        ) : (
          <div className="wb-office-preview-pages">
            <Image.PreviewGroup>
              {previewState.pages.map((p) => (
                <div key={p.index} className="wb-office-page-card">
                  <Image
                    src={p.url}
                    alt={`第 ${p.page} 页`}
                    width="100%"
                    style={{ display: "block" }}
                  />
                  <div className="wb-office-page-label">
                    第 {p.page} / {previewState.pageCount} 页
                  </div>
                </div>
              ))}
            </Image.PreviewGroup>
          </div>
        )}
      </Modal>
    </div>
  );
}
