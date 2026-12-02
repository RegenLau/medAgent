const CONCLUSION_HEADING_KEYWORDS = [
  "建议",
  "处置",
  "整改",
  "措施",
  "跟进",
  "对策",
  "下一步",
  "下阶段",
  "附注",
  "数据来源",
  "合规",
  "声明",
  "免责",
];

const OVERVIEW_HEADING_KEYWORDS = [
  "总体",
  "总览",
  "概况",
  "核心结论",
  "摘要",
  "概述",
];

const ATX_HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*$/;
const HR_LINE_RE = /^[-*_]{3,}\s*$/;
const CN_SECTION_LINE_RE = /^(?:\*\*)?([一二三四五六七八九十]+、[^。！？:\n]{1,36})(?:\*\*)?/;
const FOOTER_CUE_RE = /(数据来源|合规提示|统计口径|附注|免责说明)/;
const TABLE_LINE_RE = /^\s*\|.+\|\s*$/m;

function stripHeadingMarkup(text) {
  return String(text || "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

function cleanBodyLen(body) {
  return String(body || "").replace(/[|\s:>\-*`#]/g, "").length;
}

/**
 * 将报告 Markdown 切分为带精确 UTF-16 字符偏移的结构化章节数组，
 * 与后端 backend/charts.py::parse_markdown_sections 保持同源规则。
 */
export function parseMarkdownSections(mdText) {
  const text = String(mdText || "");
  if (!text) return [];

  const lines = [];
  let pos = 0;
  const total = text.length;
  while (pos < total) {
    const nl = text.indexOf("\n", pos);
    const lineEnd = nl === -1 ? total : nl + 1;
    const rawLine = text.slice(pos, nl === -1 ? total : nl).replace(/\r$/, "");
    lines.push({ start: pos, end: lineEnd, raw: rawLine });
    pos = lineEnd;
  }

  const boundaries = [];
  let inFence = false;
  let fenceChar = "";
  let hasSubAtx = false;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const { start, end, raw } = lines[idx];
    const trimmed = raw.trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      const ch = trimmed[0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;

    const m = trimmed.match(ATX_HEADING_RE);
    if (m) {
      const lvl = m[1].length;
      if (lvl >= 2) hasSubAtx = true;
      boundaries.push({
        startOffset: start,
        headingEndOffset: end,
        level: lvl,
        heading: stripHeadingMarkup(m[2]),
        isFooter: false,
      });
      continue;
    }

    if (HR_LINE_RE.test(trimmed)) {
      const rest = text.slice(end);
      const hasLaterAtx = /^#{1,6}\s+\S/m.test(rest);
      if (!hasLaterAtx && FOOTER_CUE_RE.test(rest)) {
        boundaries.push({
          startOffset: start,
          headingEndOffset: end,
          level: 0,
          heading: "",
          isFooter: true,
        });
      }
    }
  }

  if (!hasSubAtx) {
    const cnBounds = [];
    inFence = false;
    fenceChar = "";
    for (let idx = 0; idx < lines.length; idx += 1) {
      const { start, raw } = lines[idx];
      const trimmed = raw.trim();
      if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
        const ch = trimmed[0];
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
        } else if (ch === fenceChar) {
          inFence = false;
          fenceChar = "";
        }
        continue;
      }
      if (inFence) continue;
      const mc = trimmed.match(CN_SECTION_LINE_RE);
      if (mc) {
        cnBounds.push({
          startOffset: start,
          headingEndOffset: start,
          level: 2,
          heading: stripHeadingMarkup(mc[1]),
          isFooter: false,
        });
      }
    }
    if (cnBounds.length > 0) {
      const seen = new Set(boundaries.map((b) => b.startOffset));
      for (const cb of cnBounds) {
        if (!seen.has(cb.startOffset)) boundaries.push(cb);
      }
      boundaries.sort((a, b) => a.startOffset - b.startOffset);
    }
  }

  if (boundaries.length === 0) {
    return [
      {
        index: 0,
        startOffset: 0,
        endOffset: total,
        level: 0,
        heading: "",
        parentHeading: "",
        body: text,
        raw: text,
        hasContent: cleanBodyLen(text) >= 4,
        isTitleOnly: false,
        isFooter: false,
        isContainer: false,
        isConclusion: false,
        isOverview: false,
        isClosed: false,
      },
    ];
  }

  const rawSections = [];
  if (boundaries[0].startOffset > 0) {
    const preRaw = text.slice(0, boundaries[0].startOffset);
    if (preRaw.trim()) {
      rawSections.push({
        startOffset: 0,
        endOffset: boundaries[0].startOffset,
        level: 0,
        heading: "",
        body: preRaw,
        raw: preRaw,
        isFooter: false,
      });
    }
  }

  for (let bIdx = 0; bIdx < boundaries.length; bIdx += 1) {
    const b = boundaries[bIdx];
    const endOff = bIdx + 1 < boundaries.length ? boundaries[bIdx + 1].startOffset : total;
    rawSections.push({
      startOffset: b.startOffset,
      endOffset: endOff,
      level: b.level,
      heading: b.heading,
      body: text.slice(b.headingEndOffset, endOff),
      raw: text.slice(b.startOffset, endOff),
      isFooter: b.isFooter,
    });
  }

  const hasLevel2Plus = rawSections.some((s) => s.level >= 2);
  const sections = [];
  const headingStack = [];

  for (let idx = 0; idx < rawSections.length; idx += 1) {
    const sec = rawSections[idx];
    const lvl = sec.level;
    const heading = sec.heading;
    const body = sec.body;
    const bodyLen = cleanBodyLen(body);
    const hasTable = TABLE_LINE_RE.test(body);

    let parentHeading = "";
    if (lvl > 0) {
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= lvl) {
        headingStack.pop();
      }
      if (headingStack.length > 0) {
        parentHeading = headingStack[headingStack.length - 1].heading;
      }
      headingStack.push({ level: lvl, heading });
    }

    const isFooter =
      Boolean(sec.isFooter) ||
      (Boolean(heading) && (heading.includes("附注") || heading.includes("数据来源") || heading.includes("合规提示")));

    let isTitleOnly = false;
    if (idx === 0 && hasLevel2Plus && !hasTable) {
      if (lvl === 1 && bodyLen < 260) isTitleOnly = true;
      else if (lvl === 0 && bodyLen < 160) isTitleOnly = true;
    }

    const nextLvl = idx + 1 < rawSections.length ? rawSections[idx + 1].level : 0;
    const isContainer = Boolean(lvl > 0 && nextLvl > lvl && !hasTable && bodyLen < 40);
    const isConclusion = Boolean(heading) && CONCLUSION_HEADING_KEYWORDS.some((k) => heading.includes(k));
    const isOverview = Boolean(heading) && OVERVIEW_HEADING_KEYWORDS.some((k) => heading.includes(k));

    sections.push({
      index: idx,
      startOffset: sec.startOffset,
      endOffset: sec.endOffset,
      level: lvl,
      heading,
      parentHeading,
      body,
      raw: sec.raw,
      hasContent: bodyLen >= 4 || (lvl === 2 && heading.length >= 4 && rawSections.length === 1),
      isTitleOnly,
      isFooter,
      isContainer,
      isConclusion,
      isOverview,
      isClosed: idx + 1 < rawSections.length,
    });
  }

  return sections;
}

export function scoreChartForSection(chart, section) {
  const anchor = chart?.anchor || {};
  const heading = String(section?.heading || "");
  const parentHeading = String(section?.parentHeading || "");
  const body = String(section?.body || "");

  let headingScore = 0;
  const headingKws = Array.isArray(anchor.heading_keywords) ? anchor.heading_keywords : [];
  for (const kw of headingKws) {
    if (kw && heading.includes(kw)) {
      headingScore += 18 + (kw.length >= 4 ? 8 : 0);
    }
  }

  if (headingScore === 0 && parentHeading) {
    for (const kw of headingKws) {
      if (kw && parentHeading.includes(kw)) {
        headingScore += 6;
      }
    }
  }

  if (headingKws.length === 0 && heading) {
    const title = String(chart?.title || "");
    const tokens = title.match(/[\u4e00-\u9fff]{2,4}/g) || [];
    for (const tok of tokens) {
      if (heading.includes(tok)) headingScore += 8;
    }
  }

  let rawBody = 0;
  const bodyKws = Array.isArray(anchor.body_keywords) ? anchor.body_keywords : [];
  for (const kw of bodyKws) {
    if (kw && body.includes(kw)) rawBody += 3;
  }
  const bodyScore = Math.min(12, rawBody);

  let penalty = 0;
  if (section.isConclusion) penalty += 40;
  const avoidKws = Array.isArray(anchor.avoid_keywords) ? anchor.avoid_keywords : [];
  for (const akw of avoidKws) {
    if (akw && heading.includes(akw)) penalty += 25;
  }
  if (section.isOverview && !anchor.allow_overview) penalty += 14;

  return {
    total: headingScore + bodyScore - penalty,
    headingScore,
    bodyScore,
    penalty,
  };
}

/**
 * 将可见 Markdown 正文与 report_charts 编排为交错的「正文块 / 内联图表」渲染序列：
 * - streaming=true 时，仅在已闭合章节且高置信命中标题时插入图表，保证流式期间零跳动；
 * - streaming=false 时，执行与后端 Word 导出一致的全局排布并按从上到下顺序编排「图 1 / 图 2」。
 */
export function buildReportSegments(visibleText, charts = [], options = {}) {
  const text = String(visibleText || "");
  if (!text) return [];
  if (!Array.isArray(charts) || charts.length === 0) {
    return [{ type: "markdown", key: "md-0", startOffset: 0, content: text, isTail: true }];
  }

  const { streaming = false, lockedPlacements = null } = options;
  const sections = parseMarkdownSections(text);
  if (sections.length === 0) {
    return [{ type: "markdown", key: "md-0", startOffset: 0, content: text, isTail: true }];
  }

  const indexedCharts = charts.map((chart, origIdx) => ({ chart, origIdx }));
  indexedCharts.sort((a, b) => {
    const oa = Number(a.chart?.anchor?.preferred_order ?? 99);
    const ob = Number(b.chart?.anchor?.preferred_order ?? 99);
    return oa !== ob ? oa - ob : a.origIdx - b.origIdx;
  });

  const placements = new Map();
  const addPlacement = (secIdx, chart) => {
    if (!placements.has(secIdx)) placements.set(secIdx, []);
    placements.get(secIdx).push(chart);
  };

  if (streaming) {
    const closedEligible = sections.filter(
      (s) => s.isClosed && !s.isTitleOnly && !s.isContainer && !s.isFooter && !s.isConclusion && s.hasContent
    );
    for (const { chart } of indexedCharts) {
      const cid = String(chart.id || chart.title || "");
      if (lockedPlacements && cid && lockedPlacements.has(cid)) {
        const lockedIdx = lockedPlacements.get(cid);
        if (lockedIdx >= 0 && lockedIdx < sections.length && sections[lockedIdx].isClosed) {
          addPlacement(lockedIdx, chart);
          continue;
        }
      }
      let bestSecIdx = null;
      let bestRank = null;
      for (const sec of closedEligible) {
        const sc = scoreChartForSection(chart, sec);
        if (sc.headingScore < 18 || sc.total < 16) continue;
        const rank = [sc.total, sc.headingScore, -sec.index];
        if (
          !bestRank ||
          rank[0] > bestRank[0] ||
          (rank[0] === bestRank[0] && (rank[1] > bestRank[1] || (rank[1] === bestRank[1] && rank[2] > bestRank[2])))
        ) {
          bestRank = rank;
          bestSecIdx = sec.index;
        }
      }
      if (bestSecIdx !== null) {
        addPlacement(bestSecIdx, chart);
        if (lockedPlacements && cid) {
          lockedPlacements.set(cid, bestSecIdx);
        }
      }
    }
  } else {
    let eligible = sections.filter(
      (s) => !s.isTitleOnly && !s.isContainer && !s.isFooter && s.hasContent
    );
    if (eligible.length === 0) {
      eligible = sections.filter((s) => !s.isFooter);
      if (eligible.length === 0) eligible = sections;
    }
    const nonConclusion = eligible.filter((s) => !s.isConclusion);
    const fallbackSection = nonConclusion.length > 0 ? nonConclusion[nonConclusion.length - 1] : eligible[eligible.length - 1];
    const assignedCounts = new Map();

    for (const { chart } of indexedCharts) {
      let bestSecIdx = null;
      let bestRank = null;
      for (const sec of eligible) {
        const sc = scoreChartForSection(chart, sec);
        const crowdAdj = sc.headingScore >= 18 ? 0 : -4 * (assignedCounts.get(sec.index) || 0);
        const effScore = sc.total + crowdAdj;
        if (effScore <= 0) continue;
        const rank = [effScore, sc.headingScore, -sec.index];
        if (
          !bestRank ||
          rank[0] > bestRank[0] ||
          (rank[0] === bestRank[0] && (rank[1] > bestRank[1] || (rank[1] === bestRank[1] && rank[2] > bestRank[2])))
        ) {
          bestRank = rank;
          bestSecIdx = sec.index;
        }
      }
      const targetIdx = bestSecIdx !== null ? bestSecIdx : fallbackSection.index;
      addPlacement(targetIdx, chart);
      assignedCounts.set(targetIdx, (assignedCounts.get(targetIdx) || 0) + 1);
    }
  }

  if (placements.size === 0) {
    return [{ type: "markdown", key: "md-0", startOffset: 0, content: text, isTail: true }];
  }

  const segments = [];
  let figNo = 1;
  let chunkStart = 0;

  for (let i = 0; i < sections.length; i += 1) {
    const sec = sections[i];
    const secCharts = placements.get(sec.index);
    if (!secCharts || secCharts.length === 0) continue;

    const mdSlice = text.slice(chunkStart, sec.endOffset);
    if (mdSlice) {
      segments.push({
        type: "markdown",
        key: `md-${chunkStart}`,
        startOffset: chunkStart,
        content: mdSlice,
        isTail: false,
      });
    }

    const annotated = secCharts.map((ch) => ({
      ...ch,
      figure_index: figNo++,
    }));
    const chartKey = `charts-${annotated.map((c) => c.id || c.title || c.figure_index).join("+")}`;
    segments.push({
      type: "charts",
      key: chartKey,
      sectionIndex: sec.index,
      charts: annotated,
    });
    chunkStart = sec.endOffset;
  }

  if (chunkStart < text.length) {
    const tailSlice = text.slice(chunkStart);
    if (tailSlice) {
      segments.push({
        type: "markdown",
        key: `md-${chunkStart}`,
        startOffset: chunkStart,
        content: tailSlice,
        isTail: true,
      });
    }
  } else if (segments.length > 0) {
    // 若最后一块刚好是图表，则不再额外追加空正文块；最后一段正文保持静态
  }

  return segments;
}
