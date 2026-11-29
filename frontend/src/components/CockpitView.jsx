import React, { useEffect, useMemo, useRef, useState } from "react";
import { Tooltip } from "antd";
import {
  CloseOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  RobotOutlined,
} from "@ant-design/icons";
import { api } from "../api";
import "./cockpit.css";

/**
 * 湖北省精确经纬度等距圆柱投影边界 + 省内 15 政区 Voronoi 剖分网格（viewBox 680x372，零外部在线依赖）。
 */
const HUBEI_BORDER_PATH =
  "M 134.7 342.2 L 121.6 320.7 L 104.5 299.3 L 90.8 276.3 L 86.2 251.8 L 105.9 233.4 L 128.2 218.1 L 154.4 207.4 L 184.6 202.8 L 206.9 187.4 L 200.3 159.9 L 180.6 136.9 L 160.9 112.4 L 163.6 83.3 L 176.7 54.2 L 189.8 32.7 L 220.0 25.1 L 252.8 37.3 L 281.6 54.2 L 305.2 77.1 L 335.4 83.3 L 366.9 87.9 L 398.4 87.9 L 425.9 103.2 L 453.5 126.2 L 486.3 136.9 L 517.7 150.7 L 547.9 164.5 L 576.8 190.5 L 589.9 225.7 L 593.8 261.0 L 580.7 290.1 L 557.1 294.7 L 530.9 305.4 L 505.9 314.6 L 477.1 322.3 L 450.8 342.2 L 433.8 337.6 L 429.9 310.0 L 411.5 293.1 L 383.9 294.7 L 360.3 305.4 L 338.0 293.1 L 309.2 282.4 L 280.3 276.3 L 250.1 276.3 L 223.9 291.6 L 204.2 302.3 L 181.9 313.1 L 157.0 329.9 Z";

const YANGTZE_PATH =
  "M 214.7 193.6 L 251.5 207.4 L 277.0 219.6 L 302.6 244.1 L 339.3 250.3 L 356.4 294.7 L 389.2 287.0 L 423.3 285.5 L 450.8 267.1 L 474.5 228.8 L 512.5 242.6 L 532.2 262.5 L 559.7 285.5 L 583.3 290.1";

const HANJIANG_PATH =
  "M 243.6 55.7 L 289.5 78.7 L 317.0 98.6 L 332.8 119.3 L 342.0 144.6 L 361.6 184.4 L 381.3 222.7 L 418.7 239.5 L 454.8 230.3 L 473.1 230.3";

const HUBEI_PREFECTURE_CELLS = [
  { name: "恩施州", pilotId: "YGT_HF", cx: 146, cy: 266, d: "M 0.0 93.4 L 20.1 101.0 L 209.7 213.8 L 252.7 334.0 L 249.0 380.0 L 0.0 380.0 Z", shade: 0 },
  { name: "神农架", cx: 218, cy: 156, d: "M 281.1 162.1 L 209.7 213.8 L 20.1 101.0 L 268.6 114.5 Z", shade: 1 },
  { name: "十堰", cx: 230, cy: 76, d: "M 268.6 114.5 L 20.1 101.0 L 0.0 93.4 L 0.0 0.0 L 328.9 0.0 Z", shade: 2 },
  { name: "宜昌", cx: 272, cy: 222, d: "M 252.7 334.0 L 209.7 213.8 L 281.1 162.1 L 302.6 172.6 L 323.8 235.2 Z", shade: 0 },
  { name: "襄阳", cx: 322, cy: 122, d: "M 366.7 145.8 L 302.6 172.6 L 281.1 162.1 L 268.6 114.5 L 328.9 0.0 L 378.8 0.0 Z", shade: 1 },
  { name: "荆门", cx: 352, cy: 194, d: "M 399.4 179.4 L 399.7 193.2 L 365.5 233.2 L 323.8 235.2 L 302.6 172.6 L 366.7 145.8 Z", shade: 2 },
  { name: "荆州", cx: 344, cy: 274, d: "M 252.7 334.0 L 323.8 235.2 L 365.5 233.2 L 407.6 298.9 L 387.4 380.0 L 249.0 380.0 Z", shade: 1 },
  { name: "随州", cx: 414, cy: 132, d: "M 507.2 117.1 L 399.4 179.4 L 366.7 145.8 L 378.8 0.0 L 577.0 0.0 Z", shade: 0 },
  { name: "江汉", cx: 407, cy: 244, d: "M 407.6 298.9 L 365.5 233.2 L 399.7 193.2 L 439.9 225.4 L 447.9 260.9 Z", shade: 0 },
  { name: "孝感", cx: 448, cy: 186, d: "M 496.3 181.2 L 439.9 225.4 L 399.7 193.2 L 399.4 179.4 L 507.2 117.1 Z", shade: 1 },
  { name: "武汉", capital: true, cx: 475, cy: 228, d: "M 506.3 212.6 L 474.6 264.6 L 447.9 260.9 L 439.9 225.4 L 496.3 181.2 Z", shade: 3 },
  { name: "鄂州", cx: 508, cy: 246, d: "M 492.2 278.0 L 474.6 264.6 L 506.3 212.6 L 551.2 246.5 Z", shade: 1 },
  { name: "黄冈", cx: 542, cy: 212, d: "M 551.2 246.5 L 506.3 212.6 L 496.3 181.2 L 507.2 117.1 L 577.0 0.0 L 680.0 0.0 L 680.0 264.2 Z", shade: 2 },
  { name: "黄石", cx: 528, cy: 288, d: "M 492.2 278.0 L 551.2 246.5 L 680.0 264.2 L 680.0 380.0 L 524.5 380.0 Z", shade: 0 },
  { name: "咸宁", pilotId: "YGT_TC", cx: 468, cy: 300, d: "M 407.6 298.9 L 447.9 260.9 L 474.6 264.6 L 492.2 278.0 L 524.5 380.0 L 387.4 380.0 Z", shade: 0 },
];

const PILOT_HUBS = {
  YGT_HF: {
    id: "YGT_HF",
    label: "恩施 · 鹤峰医共体",
    x: 194.4,
    y: 281.7,
    pinTopY: 222,
    boxOffsetX: 0,
    satellites: [
      { dx: -14, dy: 9 },
      { dx: 13, dy: 10 },
    ],
  },
  YGT_TC: {
    id: "YGT_TC",
    label: "咸宁 · 通城医共体",
    x: 442.3,
    y: 330.7,
    pinTopY: 274,
    boxOffsetX: 52,
    satellites: [
      { dx: -13, dy: 8 },
      { dx: 14, dy: 7 },
    ],
  },
};

// 沉稳柔和的临床医疗图表色板（对齐病理科调度参考图：临床蓝、冰青、薄荷绿、暖琥珀、珊瑚红、雾靛）
const ROSE_PALETTE = ["#3b82f6", "#5eead4", "#38bdf8", "#fbbf24", "#f87171", "#6366f1"];

function shortHospRow(name = "") {
  if (name === "通城县人民医院") return "通城人民";
  if (name === "鹤峰中心医院") return "鹤峰中心";
  if (name.includes("容美")) return "容美镇院";
  if (name.includes("走马")) return "走马镇院";
  if (name.includes("隽水")) return "隽水中心";
  if (name.includes("麦市")) return "麦市镇院";
  return name.slice(0, 4);
}

function shortMatrixDrug(commonName = "", spec = "") {
  if (commonName.includes("胰岛素")) return "预混胰岛";
  if (commonName.includes("二甲双胍缓释")) return "二甲缓释";
  if (commonName.includes("二甲双胍")) return spec.includes("0.25") ? "二甲0.25" : "二甲0.5g";
  if (commonName.includes("对乙酰氨基酚")) return "对乙酰氨";
  if (commonName.includes("布洛芬")) return "布洛芬液";
  if (commonName.includes("孟鲁司特")) return "孟鲁司特";
  if (commonName.includes("阿奇霉素")) return "阿奇霉素";
  if (commonName.includes("奥司他韦")) return "奥司他韦";
  if (commonName.includes("头孢克肟")) return "头孢克肟";
  if (commonName.includes("阿莫西林克拉")) return "阿莫克拉";
  if (commonName.includes("阿莫西林")) return "阿莫西林";
  if (commonName.includes("连花清瘟")) return "连花清瘟";
  if (commonName.includes("小儿豉翘")) return "小儿豉翘";
  if (commonName.includes("氨溴索")) return "氨溴索液";
  if (commonName.includes("布地奈德")) return "布地奈德";
  if (commonName.includes("沙丁胺醇")) return "沙丁胺醇";
  if (commonName.includes("氨氯地平")) return "氨氯地平";
  if (commonName.includes("厄贝沙坦")) return "厄贝沙坦";
  if (commonName.includes("阿托伐他汀")) return "阿托伐他";
  return commonName.slice(0, 4);
}

function shortCat(name = "") {
  return name
    .replace("全身用", "")
    .replace("（中成药）", "·中成药")
    .replace("和代谢", "/代谢")
    .replace("系统", "");
}

function shortDrugWithOrg(deptName = "", drugName = "") {
  let orgPrefix = "";
  if (deptName.includes("容美")) orgPrefix = "容美·";
  else if (deptName.includes("走马")) orgPrefix = "走马·";
  else if (deptName.includes("鹤峰")) orgPrefix = "鹤峰·";
  else if (deptName.includes("隽水")) orgPrefix = "隽水·";
  else if (deptName.includes("麦市")) orgPrefix = "麦市·";
  else if (deptName.includes("通城")) orgPrefix = "通城·";

  const cleanDrug = drugName
    .replace("精蛋白生物合成人胰岛素注射液(预混30R)", "预混胰岛素30R")
    .replace("盐酸二甲双胍", "二甲双胍")
    .replace("咀嚼片", "")
    .replace("干混悬剂", "")
    .replace("混悬液", "")
    .replace("胶囊", "");
  const full = `${orgPrefix}${cleanDrug}`;
  return full.length > 8 ? `${full.slice(0, 8)}…` : full;
}

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180.0;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function sectorPath(cx, cy, rInner, rOuter, startAngle, endAngle) {
  const p1 = polarToCartesian(cx, cy, rOuter, startAngle);
  const p2 = polarToCartesian(cx, cy, rOuter, endAngle);
  const p3 = polarToCartesian(cx, cy, rInner, endAngle);
  const p4 = polarToCartesian(cx, cy, rInner, startAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

/**
 * 平滑可打断数值过渡 Hook：切换范围或月份时从当前帧数值无缝缓动至新目标，支持减少动态效果直出。
 */
function useAnimatedNumber(target, { decimals = 0, duration = 420, disabled = false } = {}) {
  const safeTarget = Number.isFinite(Number(target)) ? Number(target) : 0;
  const [display, setDisplay] = useState(safeTarget);
  const currentRef = useRef(safeTarget);

  useEffect(() => {
    if (disabled) {
      currentRef.current = safeTarget;
      setDisplay(safeTarget);
      return undefined;
    }
    const from = currentRef.current;
    const diff = safeTarget - from;
    if (Math.abs(diff) < 0.001) {
      currentRef.current = safeTarget;
      setDisplay(safeTarget);
      return undefined;
    }
    let rafId = 0;
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const next = from + diff * eased;
      currentRef.current = next;
      setDisplay(next);
      if (p < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        currentRef.current = safeTarget;
        setDisplay(safeTarget);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [safeTarget, duration, disabled]);

  return decimals > 0 ? display.toFixed(decimals) : String(Math.round(display));
}

/** 复刻病理科参考图顶冠双侧斜向百叶刻度纹 //// */
function CrownLouvers({ flip = false }) {
  return (
    <svg
      viewBox="0 0 40 14"
      className="ck-crown-louvers"
      style={flip ? { transform: "scaleX(-1)" } : undefined}
      aria-hidden="true"
    >
      {[0, 1, 2, 3, 4].map((i) => (
        <polygon
          key={i}
          className="ck-louver-bar"
          style={{ animationDelay: `${i * 0.16}s` }}
          points={`${4 + i * 7},13 ${9 + i * 7},2 ${12 + i * 7},2 ${7 + i * 7},13`}
          fill="#60a5fa"
          fillOpacity={0.28 + i * 0.14}
        />
      ))}
    </svg>
  );
}

/** 复刻病理科参考图第 2 排：四色语义玻璃 KPI 卡片 + 正六边形发光盾牌徽标 */
function MedicalHexKpiCard({
  tone = "cobalt",
  iconKind = "dispatch",
  label,
  numericValue = 0,
  decimals = 0,
  fallbackText = null,
  reducedMotion = false,
  pulseAlert = false,
  unit,
  sub,
  subHighlight,
  onClick,
}) {
  const palette = {
    crimson: { stroke: "#fb7185", fill: "rgba(244, 63, 94, 0.22)", subCol: "#fda4af" },
    teal: { stroke: "#2dd4bf", fill: "rgba(45, 212, 191, 0.2)", subCol: "#5eead4" },
    cobalt: { stroke: "#60a5fa", fill: "rgba(59, 130, 246, 0.22)", subCol: "#93c5fd" },
    amber: { stroke: "#fbbf24", fill: "rgba(245, 158, 11, 0.22)", subCol: "#fcd34d" },
  }[tone];

  const animatedText = useAnimatedNumber(numericValue, {
    decimals,
    disabled: reducedMotion || fallbackText !== null,
  });

  return (
    <button type="button" className={`ck-kpi-glass is-${tone}`} onClick={onClick}>
      <svg viewBox="0 0 44 48" className="ck-hex-badge" aria-hidden="true">
        {/* 外层微光正六边形 */}
        <polygon
          className={pulseAlert ? "ck-hex-pulse" : undefined}
          points="22,2 40,12.5 40,35.5 22,46 4,35.5 4,12.5"
          fill={palette.fill}
          stroke={palette.stroke}
          strokeWidth="1.4"
        />
        {/* 内层细正六边形环 */}
        <polygon
          points="22,6.5 36,14.8 36,33.2 22,41.5 8,33.2 8,14.8"
          fill="none"
          stroke={palette.stroke}
          strokeOpacity="0.45"
          strokeWidth="0.9"
        />
        {/* 临床语义中心符号 */}
        {iconKind === "alert" && (
          <g stroke={palette.stroke} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="22,14 31,30 13,30" />
            <line x1="22" y1="20" x2="22" y2="24.5" />
            <circle cx="22" cy="27.5" r="0.8" fill={palette.stroke} />
          </g>
        )}
        {iconKind === "check" && (
          <g stroke={palette.stroke} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="22" cy="24" r="8.5" strokeWidth="1.5" />
            <polyline points="18,24.2 21,27.2 26.5,21.2" />
          </g>
        )}
        {iconKind === "dispatch" && (
          <g stroke={palette.stroke} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15,20 29,20 25.5,16.5" />
            <polyline points="29,27.5 15,27.5 18.5,31" />
          </g>
        )}
        {iconKind === "clock" && (
          <g stroke={palette.stroke} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="22" cy="24" r="8.5" strokeWidth="1.5" />
            <polyline points="22,19 22,24.2 25.8,26.4" />
          </g>
        )}
      </svg>

      <div className="ck-gauge-info">
        <div className="ck-gauge-label">{label}</div>
        <div className="ck-gauge-val tabular-nums">
          <span>{fallbackText !== null ? fallbackText : animatedText}</span>
          {unit && <span className="ck-gauge-unit">{unit}</span>}
        </div>
        <div className="ck-gauge-sub tabular-nums">
          <span style={{ color: palette.subCol }}>{subHighlight}</span>
          {sub && <span> · {sub}</span>}
        </div>
      </div>
    </button>
  );
}

/** 图表 01：缺药双台账同心圆环图（支持外环精密旋转 + 悬停双向联动聚焦 + 数值平滑过渡） */
function DualLedgerRingChart({ kpi = {}, surplusStats = {}, reducedMotion = false, onDrillShortages }) {
  const [hoverSeg, setHoverSeg] = useState(null);
  const reg = Number(kpi.registered || 0);
  const res = Number(kpi.resolved || 0);
  const pen = Number(kpi.pending || 0);
  const spTotal = Number(surplusStats.total || 0);
  const spOver = Number(surplusStats.overstock || 0);
  const spShort = Number(surplusStats.shortage || 0);
  const animReg = useAnimatedNumber(reg, { decimals: 0, disabled: reducedMotion });

  const rOut = 43;
  const cOut = 2 * Math.PI * rOut;
  const outResLen = reg > 0 ? (res / reg) * cOut : 0;
  const outPenLen = reg > 0 ? (pen / reg) * cOut : 0;

  const rIn = 30;
  const cIn = 2 * Math.PI * rIn;
  const inOverLen = spTotal > 0 ? (spOver / spTotal) * cIn : 0;
  const inShortLen = spTotal > 0 ? (spShort / spTotal) * cIn : 0;

  const segMeta = {
    pen: { val: pen, sub: "未满足(笔)", color: "#fca5a5" },
    res: { val: res, sub: "已满足(笔)", color: "#5eead4" },
    over: { val: spOver, sub: "积压余量(单)", color: "#93c5fd" },
    short: { val: spShort, sub: "院端报缺(单)", color: "#fde68a" },
  };
  const activeCenter = hoverSeg ? segMeta[hoverSeg] : null;
  const arcOpacity = (key) => (hoverSeg && hoverSeg !== key ? 0.36 : 1);

  return (
    <div className="ck-donut-layout">
      <svg viewBox="0 0 116 116" className="ck-donut-svg" role="img" aria-label="缺药双台账同心环图">
        <circle
          cx="58"
          cy="58"
          r="53"
          fill="none"
          stroke="rgba(96, 165, 250, 0.3)"
          strokeWidth="1.2"
          strokeDasharray="2 4"
          className="ck-gear-spin"
        />

        <circle cx="58" cy="58" r={rOut} fill="none" stroke="rgba(30, 58, 108, 0.55)" strokeWidth="8" />
        {outResLen > 0 && (
          <circle
            cx="58"
            cy="58"
            r={rOut}
            fill="none"
            stroke="#2dd4bf"
            strokeWidth={hoverSeg === "res" ? "9.8" : "8"}
            strokeOpacity={arcOpacity("res")}
            strokeDasharray={`${outResLen.toFixed(1)} ${cOut.toFixed(1)}`}
            transform="rotate(-90 58 58)"
            className="ck-arc-smooth"
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHoverSeg("res")}
            onMouseLeave={() => setHoverSeg(null)}
            onClick={() => onDrillShortages?.("all", "patient")}
          />
        )}
        {outPenLen > 0 && (
          <circle
            cx="58"
            cy="58"
            r={rOut}
            fill="none"
            stroke="#f87171"
            strokeWidth={hoverSeg === "pen" ? "9.8" : "8"}
            strokeOpacity={arcOpacity("pen")}
            strokeDasharray={`${outPenLen.toFixed(1)} ${cOut.toFixed(1)}`}
            strokeDashoffset={(-outResLen).toFixed(1)}
            transform="rotate(-90 58 58)"
            className="ck-arc-smooth"
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHoverSeg("pen")}
            onMouseLeave={() => setHoverSeg(null)}
            onClick={() => onDrillShortages?.("all", "patient")}
          />
        )}

        <circle cx="58" cy="58" r={rIn} fill="none" stroke="rgba(30, 58, 108, 0.55)" strokeWidth="6.5" />
        {inOverLen > 0 && (
          <circle
            cx="58"
            cy="58"
            r={rIn}
            fill="none"
            stroke="#3b82f6"
            strokeWidth={hoverSeg === "over" ? "8.2" : "6.5"}
            strokeOpacity={arcOpacity("over")}
            strokeDasharray={`${inOverLen.toFixed(1)} ${cIn.toFixed(1)}`}
            transform="rotate(-90 58 58)"
            className="ck-arc-smooth"
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHoverSeg("over")}
            onMouseLeave={() => setHoverSeg(null)}
            onClick={() => onDrillShortages?.("all", "hospital")}
          />
        )}
        {inShortLen > 0 && (
          <circle
            cx="58"
            cy="58"
            r={rIn}
            fill="none"
            stroke="#fbbf24"
            strokeWidth={hoverSeg === "short" ? "8.2" : "6.5"}
            strokeOpacity={arcOpacity("short")}
            strokeDasharray={`${inShortLen.toFixed(1)} ${cIn.toFixed(1)}`}
            strokeDashoffset={(-inOverLen).toFixed(1)}
            transform="rotate(-90 58 58)"
            className="ck-arc-smooth"
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHoverSeg("short")}
            onMouseLeave={() => setHoverSeg(null)}
            onClick={() => onDrillShortages?.("all", "hospital")}
          />
        )}

        <text
          x="58"
          y="56"
          textAnchor="middle"
          fill={activeCenter ? activeCenter.color : "#f8fafc"}
          fontSize="18"
          fontWeight="700"
          className="tabular-nums"
        >
          {activeCenter ? activeCenter.val : animReg}
        </text>
        <text x="58" y="69" textAnchor="middle" fill="#94a3b8" fontSize="8.8">
          {activeCenter ? activeCenter.sub : "患者登记(笔)"}
        </text>
      </svg>

      <div className="ck-donut-legend">
        <Tooltip title="点击查看患者未满足缺药明细（与医院余缺独立建账）">
          <button
            type="button"
            className={`ck-stat-cell ${hoverSeg === "pen" ? "is-active" : ""}`}
            onMouseEnter={() => setHoverSeg("pen")}
            onMouseLeave={() => setHoverSeg(null)}
            onFocus={() => setHoverSeg("pen")}
            onBlur={() => setHoverSeg(null)}
            onClick={() => onDrillShortages?.("all", "patient")}
          >
            <div className="ck-stat-cell-k">
              <span className="ck-dot" style={{ background: "#f87171" }} />
              患者未满足
            </div>
            <div className="ck-stat-cell-v tabular-nums">
              {pen} <span style={{ fontSize: 10, fontWeight: 400, color: "#94a3b8" }}>笔</span>
            </div>
          </button>
        </Tooltip>

        <Tooltip title="点击查看患者已满足登记明细">
          <button
            type="button"
            className={`ck-stat-cell ${hoverSeg === "res" ? "is-active" : ""}`}
            onMouseEnter={() => setHoverSeg("res")}
            onMouseLeave={() => setHoverSeg(null)}
            onFocus={() => setHoverSeg("res")}
            onBlur={() => setHoverSeg(null)}
            onClick={() => onDrillShortages?.("all", "patient")}
          >
            <div className="ck-stat-cell-k">
              <span className="ck-dot" style={{ background: "#2dd4bf" }} />
              患者已满足
            </div>
            <div className="ck-stat-cell-v tabular-nums">
              {res} <span style={{ fontSize: 10, fontWeight: 400, color: "#94a3b8" }}>({kpi.resolve_rate ?? 0}%)</span>
            </div>
          </button>
        </Tooltip>

        <Tooltip title="云药房 2.4 机构积压余量上报（独立台账）">
          <button
            type="button"
            className={`ck-stat-cell ${hoverSeg === "over" ? "is-active" : ""}`}
            onMouseEnter={() => setHoverSeg("over")}
            onMouseLeave={() => setHoverSeg(null)}
            onFocus={() => setHoverSeg("over")}
            onBlur={() => setHoverSeg(null)}
            onClick={() => onDrillShortages?.("all", "hospital")}
          >
            <div className="ck-stat-cell-k">
              <span className="ck-dot" style={{ background: "#3b82f6" }} />
              院端积压余量
            </div>
            <div className="ck-stat-cell-v tabular-nums">
              {spOver} <span style={{ fontSize: 10, fontWeight: 400, color: "#94a3b8" }}>单</span>
            </div>
          </button>
        </Tooltip>

        <Tooltip title="云药房 2.4 机构短缺报缺（独立台账）">
          <button
            type="button"
            className={`ck-stat-cell ${hoverSeg === "short" ? "is-active" : ""}`}
            onMouseEnter={() => setHoverSeg("short")}
            onMouseLeave={() => setHoverSeg(null)}
            onFocus={() => setHoverSeg("short")}
            onBlur={() => setHoverSeg(null)}
            onClick={() => onDrillShortages?.("all", "hospital")}
          >
            <div className="ck-stat-cell-k">
              <span className="ck-dot" style={{ background: "#fbbf24" }} />
              院端短缺报缺
            </div>
            <div className="ck-stat-cell-v tabular-nums">
              {spShort} <span style={{ fontSize: 10, fontWeight: 400, color: "#94a3b8" }}>单</span>
            </div>
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

/** 图表 02：人群缺药占比 vs 门急诊发药占比 双向镜像蝴蝶图（平滑伸缩 + 重点人群脉冲聚焦） */
function PopulationButterflyChart({ ageRows = [], reducedMotion = false }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const maxPct = Math.max(...ageRows.flatMap((r) => [r.reqPct, r.dispPct]), 50);
  const halfSpan = 88;
  const leftBase = 132;
  const rightBase = 168;

  return (
    <svg viewBox="0 0 300 132" className="ck-svg-full" role="img" aria-label="重点人群缺药与发药镜像对比图">
      <defs>
        <linearGradient id="bfLeftGrad" x1="1" y1="0" x2="0" y2="0">
          <stop offset="0%" stopColor="#f87171" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#ef4444" stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id="bfRightGrad" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#60a5fa" stopOpacity="0.95" />
        </linearGradient>
      </defs>

      <text x={leftBase - 4} y="15" textAnchor="end" fill="#fca5a5" fontSize="9.5" fontWeight="600">
        ← 缺药占比
      </text>
      <text x="150" y="15" textAnchor="middle" fill="#94a3b8" fontSize="9.5">
        人群
      </text>
      <text x={rightBase + 4} y="15" textAnchor="start" fill="#93c5fd" fontSize="9.5" fontWeight="600">
        发药量占比 →
      </text>

      {[0.5, 1].map((k) => (
        <g key={k} opacity="0.45">
          <line x1={leftBase - halfSpan * k} y1="22" x2={leftBase - halfSpan * k} y2="112" stroke="rgba(59,130,246,0.22)" strokeDasharray="2 3" />
          <line x1={rightBase + halfSpan * k} y1="22" x2={rightBase + halfSpan * k} y2="112" stroke="rgba(59,130,246,0.22)" strokeDasharray="2 3" />
        </g>
      ))}

      {ageRows.map((r, idx) => {
        const y = 29 + idx * 29;
        const lw = Math.max(3, (r.reqPct / maxPct) * halfSpan);
        const rw = Math.max(3, (r.dispPct / maxPct) * halfSpan);
        const isFocus = hoverIdx === idx;
        const rowOpacity = hoverIdx === null || isFocus ? 1 : 0.58;
        const showPedBeacon = !reducedMotion && idx === 0 && r.reqPct >= 50;

        return (
          <Tooltip
            key={r.label}
            title={`${r.label}：患者缺药 ${r.reqCount} 笔（${r.reqPct}%），脱敏发药 ${r.dispQty.toLocaleString()} 单位（${r.dispPct}%）`}
          >
            <g
              style={{ cursor: "default", opacity: rowOpacity, transition: "opacity 0.18s ease" }}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
            >
              <rect x={leftBase - halfSpan} y={y} width={halfSpan} height="11" rx="2" fill="rgba(18, 42, 84, 0.65)" />
              <rect x={leftBase - lw} y={y} width={lw} height="11" rx="2" fill="url(#bfLeftGrad)" className="ck-bar-smooth" />
              {showPedBeacon && (
                <circle cx={leftBase - lw + 2} cy={y + 5.5} r="3.6" fill="none" stroke="#fca5a5" strokeWidth="1.2" className="ck-sonar" />
              )}
              <text
                x={Math.max(28, leftBase - lw - 5)}
                y={y + 8.8}
                textAnchor="end"
                fill={idx === 0 ? "#fecaca" : "#cbd5e1"}
                fontSize="9.5"
                fontWeight="600"
                className="tabular-nums"
              >
                {r.reqPct}%
              </text>

              <rect
                x="134"
                y={y - 1.5}
                width="32"
                height="14"
                rx="3"
                fill="rgba(12, 32, 68, 0.95)"
                stroke={isFocus ? "#5eead4" : "rgba(59, 130, 246, 0.38)"}
              />
              <text x="150" y={y + 8.6} textAnchor="middle" fill="#f1f5f9" fontSize="10" fontWeight="600">
                {r.label}
              </text>

              <rect x={rightBase} y={y} width={halfSpan} height="11" rx="2" fill="rgba(18, 42, 84, 0.65)" />
              <rect x={rightBase} y={y} width={rw} height="11" rx="2" fill="url(#bfRightGrad)" className="ck-bar-smooth" />
              <text
                x={Math.min(272, rightBase + rw + 5)}
                y={y + 8.8}
                textAnchor="start"
                fill={idx === 0 ? "#bfdbfe" : "#cbd5e1"}
                fontSize="9.5"
                fontWeight="600"
                className="tabular-nums"
              >
                {r.dispPct}%
              </text>
            </g>
          </Tooltip>
        );
      })}

      <line x1="20" y1="118" x2="280" y2="118" stroke="rgba(59, 130, 246, 0.2)" />
      <text x="150" y="128" textAnchor="middle" fill="#94a3b8" fontSize="9" className="tabular-nums">
        儿童发药 {ageRows[0]?.dispQty?.toLocaleString() || 0} 单位 · 缺药 {ageRows[0]?.reqCount || 0} 笔
      </text>
    </svg>
  );
}

/** 图表 03：近三月消耗与缺药复合双轴图（柱高平滑过渡 + 趋势曲线轨迹光点 + 峰值声呐） */
function AreaDualTrendChart({ presTrend = [], shortageTrend = [], reducedMotion = false }) {
  if (!presTrend.length) {
    return <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8", fontSize: 11 }}>暂无趋势数据</div>;
  }

  const rows = presTrend.map((p) => {
    const sh = shortageTrend.find((s) => s.month === p.month);
    const total = Number(p.total_disp_qty || 0);
    const ped = Number(p.pediatric_disp_qty || 0);
    return {
      month: p.month,
      label: p.month.slice(5) + "月",
      total,
      ped,
      other: Math.max(0, total - ped),
      shortage: Number(sh?.registered ?? 0),
    };
  });

  const W = 300;
  const H = 136;
  const padL = 34;
  const padR = 26;
  const padT = 18;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const baseY = padT + plotH;

  const maxQty = Math.max(...rows.map((r) => r.total), 10) * 1.18;
  const maxShort = Math.max(...rows.map((r) => r.shortage), 4) * 1.28;
  const step = plotW / Math.max(rows.length, 1);
  const barW = Math.min(24, step * 0.36);

  const pts = rows.map((r, i) => ({
    x: padL + step * (i + 0.5),
    y: baseY - (r.shortage / maxShort) * plotH,
    ...r,
  }));

  let smoothLine = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    smoothLine += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  const areaPath = `${smoothLine} L ${pts[pts.length - 1].x.toFixed(1)} ${baseY} L ${pts[0].x.toFixed(1)} ${baseY} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="ck-svg-full" role="img" aria-label="近三月发药量与缺药趋势图">
      <defs>
        <linearGradient id="trPedBar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.8" />
        </linearGradient>
        <linearGradient id="trOthBar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#5eead4" stopOpacity="0.82" />
          <stop offset="100%" stopColor="#0f766e" stopOpacity="0.68" />
        </linearGradient>
        <linearGradient id="trAreaWarm" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f87171" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#f87171" stopOpacity="0.0" />
        </linearGradient>
      </defs>

      {[0, 0.5, 1].map((ratio, idx) => {
        const y = baseY - plotH * ratio;
        const val = Math.round(maxQty * ratio);
        return (
          <g key={idx}>
            <line
              x1={padL}
              y1={y}
              x2={W - padR}
              y2={y}
              stroke="rgba(59, 130, 246, 0.16)"
              strokeDasharray={idx === 0 ? undefined : "3 3"}
            />
            <text x={padL - 5} y={y + 3} textAnchor="end" fill="#94a3b8" fontSize="9" className="tabular-nums">
              {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}
            </text>
          </g>
        );
      })}

      {pts.map((r) => {
        const pedH = (r.ped / maxQty) * plotH;
        const othH = (r.other / maxQty) * plotH;
        return (
          <Tooltip
            key={r.month}
            title={`${r.month}：总发药 ${r.total} 单位（儿童 ${r.ped}），患者缺药 ${r.shortage} 笔`}
          >
            <g>
              <line x1={r.x} y1={padT} x2={r.x} y2={baseY} stroke="rgba(59, 130, 246, 0.08)" />
              <rect
                x={r.x - barW / 2}
                y={baseY - pedH - othH}
                width={barW}
                height={othH}
                rx="2"
                fill="url(#trOthBar)"
                className="ck-bar-smooth"
              />
              <rect
                x={r.x - barW / 2}
                y={baseY - pedH}
                width={barW}
                height={pedH}
                rx="2"
                fill="url(#trPedBar)"
                className="ck-bar-smooth"
              />
              <text x={r.x} y={H - 6} textAnchor="middle" fill="#cbd5e1" fontSize="10">
                {r.label}
              </text>
            </g>
          </Tooltip>
        );
      })}

      <path d={areaPath} fill="url(#trAreaWarm)" pointerEvents="none" />
      <path d={smoothLine} fill="none" stroke="#f87171" strokeWidth="2.1" />
      {!reducedMotion && pts.length > 1 && (
        <circle r="2.7" fill="#fff1f2" pointerEvents="none">
          <animateMotion dur="3.4s" repeatCount="indefinite" path={smoothLine} />
        </circle>
      )}
      {pts.map((pt, idx) => {
        const isLast = idx === pts.length - 1;
        return (
          <g key={`pt-${pt.month}`}>
            {isLast && !reducedMotion && (
              <circle cx={pt.x} cy={pt.y} r="6.8" fill="none" stroke="#f87171" strokeWidth="1.2" className="ck-sonar" />
            )}
            <circle cx={pt.x} cy={pt.y} r="5.5" fill="rgba(248,113,113,0.22)" />
            <circle cx={pt.x} cy={pt.y} r="3.2" fill="#071226" stroke="#f87171" strokeWidth="2" />
            <text
              x={pt.x}
              y={Math.max(11, pt.y - 8)}
              textAnchor="middle"
              fill="#fecaca"
              fontSize="9.5"
              fontWeight="700"
              className="tabular-nums"
            >
              {pt.shortage}笔
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** 图表 04（中栏第 3 行宽幅）：试点机构 × 核心监控药品 14 天库存水位热力矩阵（支持逐列自动巡检 + 悬停锁定 + 零库存呼吸） */
function StockHeatmapMatrix({
  orgs = [],
  scope = "hubei",
  inventoryItems = [],
  snapshotOk = true,
  reducedMotion = false,
  onOpenMonograph,
  onDrillShortages,
}) {
  const [scanCol, setScanCol] = useState(0);
  const [hoverCol, setHoverCol] = useState(null);

  const visibleOrgs = useMemo(() => {
    if (scope === "hubei") return orgs;
    if (scope.startsWith("YGT_")) return orgs.filter((o) => o.ygt_id === scope);
    return orgs.filter((o) => o.std_org_id === scope);
  }, [orgs, scope]);

  const { columns, cellMap } = useMemo(() => {
    const byDrug = new Map();
    const map = new Map();

    for (const it of inventoryItems) {
      map.set(`${it.std_org_id}__${it.std_drug_id}`, it);
      const cur = byDrug.get(it.std_drug_id) || {
        std_drug_id: it.std_drug_id,
        common_name: it.common_name,
        spec: it.spec,
        shortLabel: shortMatrixDrug(it.common_name, it.spec),
        score: 0,
      };
      const isZero = Number(it.inventory_num) === 0;
      const weight =
        (isZero ? 18 : 0) +
        (it.risk_level === "high" ? 7 : it.risk_level === "medium" ? 3 : 0) +
        (it.near_expiry ? 4 : 0) +
        (it.storage_mode === "cold_chain" ? 2 : 0) +
        Number(it.daily_demand || 0) * 0.1;
      cur.score += weight;
      byDrug.set(it.std_drug_id, cur);
    }

    const cols = [...byDrug.values()].sort((a, b) => b.score - a.score || a.std_drug_id.localeCompare(b.std_drug_id)).slice(0, 10);
    return { columns: cols, cellMap: map };
  }, [inventoryItems]);

  useEffect(() => {
    setScanCol(0);
  }, [columns.length, scope]);

  useEffect(() => {
    if (reducedMotion || hoverCol !== null || columns.length <= 1) return undefined;
    const id = window.setInterval(() => {
      setScanCol((prev) => (prev + 1) % columns.length);
    }, 3000);
    return () => window.clearInterval(id);
  }, [reducedMotion, hoverCol, columns.length]);

  if (!snapshotOk) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8", fontSize: 12 }}>
        所选月份暂无机构库存上报快照（缺数）
      </div>
    );
  }

  if (!visibleOrgs.length || !columns.length) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8", fontSize: 12 }}>
        正在加载库存遥测矩阵…
      </div>
    );
  }

  const W = 680;
  const H = 182;
  const padL = 70;
  const padR = 8;
  const padT = 22;
  const padB = 4;
  const gridW = W - padL - padR;
  const gridH = H - padT - padB;

  const colW = gridW / columns.length;
  const rowH = gridH / visibleOrgs.length;
  const cellW = Math.max(24, colW - 5);
  const cellH = Math.min(28, Math.max(16, rowH - 4.5));

  const activeColIdx = hoverCol !== null ? hoverCol : reducedMotion ? null : scanCol % columns.length;
  const scanFrameX = activeColIdx !== null ? padL + colW * (activeColIdx + 0.5) - (cellW + 4) / 2 : 0;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="ck-svg-full"
      role="img"
      aria-label="试点机构与核心药品库存健康度热力矩阵"
      onMouseLeave={() => setHoverCol(null)}
    >
      {/* 左上角巡检态标识 */}
      <text x={padL - 8} y="14" textAnchor="end" fill="#5eead4" fontSize="9" fontWeight="600">
        {hoverCol !== null ? "锁定品规" : !reducedMotion ? "自动巡检" : "机构\\品规"}
      </text>

      {/* 纵向遥测扫描框（悬停任意列时立即跟随并暂停轮巡） */}
      {activeColIdx !== null && (
        <rect
          x={scanFrameX}
          y="2"
          width={cellW + 4}
          height={H - 4}
          rx="4"
          fill="rgba(45, 212, 191, 0.07)"
          stroke="rgba(94, 234, 212, 0.42)"
          strokeWidth="1"
          className="ck-scan-col"
        />
      )}

      {columns.map((col, cIdx) => {
        const cx = padL + colW * (cIdx + 0.5);
        const isScanned = activeColIdx === cIdx;
        return (
          <text
            key={col.std_drug_id}
            x={cx}
            y="14"
            textAnchor="middle"
            fill={isScanned ? "#5eead4" : "#94a3b8"}
            fontSize="9.5"
            fontWeight={isScanned ? "700" : "500"}
            style={{ cursor: "pointer", transition: "fill 0.2s ease" }}
            onMouseEnter={() => setHoverCol(cIdx)}
            onClick={() => onOpenMonograph?.(col.std_drug_id)}
          >
            {col.shortLabel}
          </text>
        );
      })}

      {visibleOrgs.map((org, rIdx) => {
        const cy = padT + rowH * (rIdx + 0.5);
        const isLead = org.is_ld_org === "1";
        return (
          <g key={org.std_org_id}>
            <text
              x={padL - 8}
              y={cy + 3.5}
              textAnchor="end"
              fill={isLead ? "#f8fafc" : "#cbd5e1"}
              fontSize="10"
              fontWeight={isLead ? "600" : "400"}
              style={{ cursor: "pointer" }}
              onClick={() => onDrillShortages?.(org.std_org_id, "patient")}
            >
              {shortHospRow(org.dept_name)}
            </text>

            {columns.map((col, cIdx) => {
              const cx = padL + colW * (cIdx + 0.5);
              const x = cx - cellW / 2;
              const y = cy - cellH / 2;
              const rec = cellMap.get(`${org.std_org_id}__${col.std_drug_id}`);

              if (!rec) {
                return (
                  <g key={col.std_drug_id} onMouseEnter={() => setHoverCol(cIdx)}>
                    <rect
                      x={x}
                      y={y}
                      width={cellW}
                      height={cellH}
                      rx="3"
                      fill="rgba(12, 28, 58, 0.55)"
                      stroke="rgba(59, 130, 246, 0.18)"
                      strokeDasharray="2 2"
                    />
                    <text x={cx} y={cy + 3} textAnchor="middle" fill="#64748b" fontSize="8.5">
                      —
                    </text>
                  </g>
                );
              }

              const qty = Number(rec.inventory_num || 0);
              const days = Number(rec.estimated_cover_days || 0);
              const isZero = qty === 0;
              const isHigh = !isZero && rec.risk_level === "high";
              const isWarn = !isZero && !isHigh && (rec.risk_level === "medium" || rec.near_expiry);

              // 临床克制四色晶格（对齐参考图堆叠分布色系）
              let fill = "rgba(37, 99, 235, 0.22)";
              let stroke = "rgba(96, 165, 250, 0.42)";
              let textColor = "#bfdbfe";
              let cellText = `${qty}`;

              if (isZero) {
                fill = "rgba(225, 29, 72, 0.48)";
                stroke = "rgba(251, 113, 133, 0.82)";
                textColor = "#fff1f2";
                cellText = "0库";
              } else if (isHigh) {
                fill = "rgba(239, 68, 68, 0.26)";
                stroke = "rgba(248, 113, 113, 0.62)";
                textColor = "#fecaca";
                cellText = `${days}d`;
              } else if (isWarn) {
                fill = "rgba(217, 119, 6, 0.26)";
                stroke = "rgba(251, 191, 36, 0.58)";
                textColor = "#fde68a";
                cellText = rec.near_expiry ? `临期` : `${days}d`;
              }

              const tip = `${org.dept_name} · ${rec.common_name}（${rec.spec}）：现存 ${qty}${rec.pkg_unit}，预计可维持 ${days} 天${rec.near_expiry ? `，距效期仅 ${rec.expiry_days_left} 天` : ""}${rec.recommended_restock_qty > 0 ? `，建议补货 ${rec.recommended_restock_qty}${rec.pkg_unit}` : ""}（点击查看说明书与全院库存）`;

              return (
                <Tooltip key={col.std_drug_id} title={tip}>
                  <g
                    className="ck-heat-cell"
                    onMouseEnter={() => setHoverCol(cIdx)}
                    onClick={() => onOpenMonograph?.(col.std_drug_id)}
                  >
                    <rect
                      x={x}
                      y={y}
                      width={cellW}
                      height={cellH}
                      rx="3"
                      fill={fill}
                      stroke={stroke}
                      strokeWidth="1"
                      className={isZero ? "ck-zero-pulse" : undefined}
                    />
                    <text
                      x={cx}
                      y={cy + 3.4}
                      textAnchor="middle"
                      fill={textColor}
                      fontSize="9.2"
                      fontWeight={isZero || isHigh ? "700" : "600"}
                      className="tabular-nums"
                    >
                      {cellText}
                    </text>
                  </g>
                </Tooltip>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

/** 图表 05：AI 药师把关五边形极坐标雷达图（极坐标扫描扇区 + 风险极值脉冲） */
function PharmacistRadarChart({ axes = [], reducedMotion = false }) {
  const [hoverKey, setHoverKey] = useState(null);
  const cx = 150;
  const cy = 92;
  const maxR = 54;
  const levels = [0.25, 0.5, 0.75, 1];

  const getPt = (idx, ratio) => {
    const angle = idx * (360 / axes.length);
    return polarToCartesian(cx, cy, maxR * ratio, angle);
  };

  const dataPts = axes.map((a, idx) => {
    const ratio = Math.max(0.16, Math.min(1, a.value / Math.max(1, a.max)));
    return { ...getPt(idx, ratio), ...a, idx };
  });

  const dataPoly = dataPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

  return (
    <svg viewBox="0 0 300 176" className="ck-svg-full" role="img" aria-label="AI药师把关五维风险雷达图">
      <defs>
        <radialGradient id="ckRadarFill" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.22" />
        </radialGradient>
        <linearGradient id="ckRadarSweepGrad" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#5eead4" stopOpacity="0.0" />
          <stop offset="100%" stopColor="#5eead4" stopOpacity="0.28" />
        </linearGradient>
      </defs>

      {levels.map((lv) => {
        const pts = axes
          .map((_, i) => {
            const p = getPt(i, lv);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(" ");
        return (
          <polygon
            key={lv}
            points={pts}
            fill={lv === 1 ? "rgba(12, 32, 68, 0.5)" : "none"}
            stroke="rgba(59, 130, 246, 0.24)"
            strokeWidth={lv === 1 ? "1.1" : "0.85"}
            strokeDasharray={lv === 1 ? undefined : "2 2"}
          />
        );
      })}

      {axes.map((_, i) => {
        const end = getPt(i, 1);
        return <line key={i} x1={cx} y1={cy} x2={end.x} y2={end.y} stroke="rgba(59, 130, 246, 0.24)" strokeWidth="0.9" />;
      })}

      {/* 极坐标雷达扫描指针 */}
      {!reducedMotion && (
        <g className="ck-radar-sweep">
          <path d={sectorPath(cx, cy, 2, maxR, -34, 0)} fill="url(#ckRadarSweepGrad)" />
          <line x1={cx} y1={cy} x2={cx} y2={cy - maxR} stroke="rgba(94, 234, 212, 0.72)" strokeWidth="1.2" />
        </g>
      )}

      <polygon points={dataPoly} fill="url(#ckRadarFill)" stroke="#60a5fa" strokeWidth="2" className="ck-radar-poly" />

      {dataPts.map((pt) => {
        const labelPos = getPt(pt.idx, 1.32);
        const anchor = pt.idx === 0 ? "middle" : pt.idx <= 2 ? "start" : "end";
        const dx = pt.idx === 0 ? 0 : pt.idx <= 2 ? 3 : -3;
        const isHovered = hoverKey === pt.key;
        return (
          <Tooltip key={pt.key} title={pt.tip}>
            <g
              style={{ cursor: "pointer" }}
              onMouseEnter={() => setHoverKey(pt.key)}
              onMouseLeave={() => setHoverKey(null)}
              onClick={pt.onClick}
            >
              {pt.idx === 0 && pt.value > 0 && !reducedMotion && (
                <circle cx={pt.x} cy={pt.y} r="7.5" fill="none" stroke={pt.color} strokeWidth="1.2" className="ck-sonar" />
              )}
              <circle cx={pt.x} cy={pt.y} r={isHovered ? "7.5" : "6.2"} fill={`${pt.color}38`} />
              <circle cx={pt.x} cy={pt.y} r={isHovered ? "4" : "3.3"} fill="#071226" stroke={pt.color} strokeWidth="2" />
              <text
                x={labelPos.x + dx}
                y={labelPos.y - 2}
                textAnchor={anchor}
                fill={isHovered ? "#ffffff" : "#cbd5e1"}
                fontSize="10"
                fontWeight={isHovered ? "700" : "500"}
              >
                {pt.label}
              </text>
              <text
                x={labelPos.x + dx}
                y={labelPos.y + 10.5}
                textAnchor={anchor}
                fill={pt.color}
                fontSize="11"
                fontWeight="700"
                className="tabular-nums"
              >
                {pt.value}
                <tspan fontSize="9" fill="#94a3b8" fontWeight="400">
                  {" "}
                  {pt.unit}
                </tspan>
              </text>
            </g>
          </Tooltip>
        );
      })}
    </svg>
  );
}

/** 图表 06：治疗领域消耗南丁格尔极坐标玫瑰图（自动扇区聚光轮播 + 悬停接管 + 中心占比读数） */
function CategoryRoseChart({ categories = [], reducedMotion = false }) {
  const items = categories.slice(0, 6);
  const [autoIdx, setAutoIdx] = useState(0);
  const [hoverIdx, setHoverIdx] = useState(null);

  useEffect(() => {
    setAutoIdx(0);
  }, [items.length]);

  useEffect(() => {
    if (reducedMotion || hoverIdx !== null || items.length <= 1) return undefined;
    const id = window.setInterval(() => {
      setAutoIdx((prev) => (prev + 1) % items.length);
    }, 2800);
    return () => window.clearInterval(id);
  }, [reducedMotion, hoverIdx, items.length]);

  if (!items.length) {
    return <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8", fontSize: 11 }}>暂无分类消耗</div>;
  }

  const maxVal = Math.max(...items.map((c) => Number(c.disp_qty || 0)), 1);
  const totalVal = items.reduce((s, c) => s + Number(c.disp_qty || 0), 0) || 1;
  const stepDeg = 360 / items.length;
  const activeIdx = hoverIdx !== null ? hoverIdx : reducedMotion ? null : autoIdx % items.length;
  const activeItem = activeIdx !== null ? items[activeIdx] : null;
  const activeShare = activeItem ? Math.round((Number(activeItem.disp_qty || 0) / totalVal) * 100) : null;

  return (
    <div className="ck-rose-layout" onMouseLeave={() => setHoverIdx(null)}>
      <svg viewBox="0 0 132 132" className="ck-rose-svg" role="img" aria-label="各治疗领域发药量南丁格尔玫瑰图">
        {[22, 39, 56].map((r) => (
          <circle key={r} cx="66" cy="66" r={r} fill="none" stroke="rgba(59, 130, 246, 0.2)" strokeDasharray="2 3" />
        ))}
        <line x1="8" y1="66" x2="124" y2="66" stroke="rgba(59, 130, 246, 0.14)" />
        <line x1="66" y1="8" x2="66" y2="124" stroke="rgba(59, 130, 246, 0.14)" />

        {items.map((c, idx) => {
          const val = Number(c.disp_qty || 0);
          const rOut = 19 + (val / maxVal) * 38;
          const a0 = idx * stepDeg + 3.2;
          const a1 = (idx + 1) * stepDeg - 3.2;
          const color = ROSE_PALETTE[idx % ROSE_PALETTE.length];
          const isLit = activeIdx === idx;
          return (
            <Tooltip key={c.category_l1} title={`${c.category_l1}：发药 ${val} 单位（占 Top6 领域 ${Math.round((val / totalVal) * 100)}%，单归属不重复累加）`}>
              <path
                d={sectorPath(66, 66, 15, rOut, a0, a1)}
                fill={color}
                fillOpacity={isLit ? "1" : activeIdx !== null ? "0.7" : "0.86"}
                stroke="#071226"
                strokeWidth="1"
                className={`ck-rose-sector ${isLit ? "is-lit" : ""}`}
                onMouseEnter={() => setHoverIdx(idx)}
              />
            </Tooltip>
          );
        })}

        <circle cx="66" cy="66" r="13.5" fill="#071226" stroke="rgba(96, 165, 250, 0.52)" strokeWidth="1.2" />
        {activeShare !== null ? (
          <text x="66" y="69" textAnchor="middle" fill="#5eead4" fontSize="8.5" fontWeight="700" className="tabular-nums">
            {activeShare}%
          </text>
        ) : (
          <circle cx="66" cy="66" r="3" fill="#60a5fa" />
        )}
      </svg>

      <div className="ck-rose-legend">
        {items.map((c, idx) => {
          const isLit = activeIdx === idx;
          return (
            <div
              key={c.category_l1}
              className={`ck-rose-item tabular-nums ${isLit ? "is-lit" : ""}`}
              onMouseEnter={() => setHoverIdx(idx)}
            >
              <span className="ck-rose-name" title={c.category_l1}>
                <span className="ck-dot" style={{ background: ROSE_PALETTE[idx % ROSE_PALETTE.length] }} />
                <span>{shortCat(c.category_l1)}</span>
              </span>
              <strong style={{ color: isLit ? "#5eead4" : "#f8fafc", flexShrink: 0 }}>{c.disp_qty}</strong>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 图表 07：高危品规 14 天维持天数警戒水位子弹图（平滑水位过渡 + 零库呼吸告警） */
function SurvivalBulletChart({ items = [], snapshotOk = true, onOpenMonograph }) {
  if (!snapshotOk) {
    return <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8", fontSize: 11 }}>当期无库存快照（缺数）</div>;
  }
  const rows = items.slice(0, 5);
  if (!rows.length) {
    return <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8", fontSize: 11 }}>当前无断货高危品规</div>;
  }

  const trackX = 96;
  const trackW = 166;
  const xAtDay = (d) => trackX + (Math.min(14, Math.max(0, d)) / 14) * trackW;

  return (
    <svg viewBox="0 0 300 134" className="ck-svg-full" role="img" aria-label="断货高危品规14天维持水位尺">
      {[
        { d: 0, label: "0d", col: "#94a3b8" },
        { d: 3, label: "3d红线", col: "#f87171" },
        { d: 7, label: "7d", col: "#fbbf24" },
        { d: 14, label: "14d", col: "#2dd4bf" },
      ].map((tk) => {
        const x = xAtDay(tk.d);
        return (
          <g key={tk.d}>
            <line
              x1={x}
              y1="16"
              x2={x}
              y2="128"
              stroke={tk.col}
              strokeOpacity={tk.d === 3 || tk.d === 7 ? "0.48" : "0.22"}
              strokeDasharray={tk.d === 0 || tk.d === 14 ? undefined : "2 2"}
            />
            {tk.d === 3 && <circle cx={x} cy="16" r="2" fill="#f87171" />}
            <text x={x} y="11" textAnchor="middle" fill={tk.col} fontSize="8.8" fontWeight="600" className="tabular-nums">
              {tk.label}
            </text>
          </g>
        );
      })}

      {rows.map((item, idx) => {
        const y = 22 + idx * 21.5;
        const days = Number(item.estimated_cover_days || 0);
        const isZero = Number(item.inventory_num) === 0;
        const barW = isZero ? 10 : Math.max(10, (Math.min(14, days) / 14) * trackW);
        const shortDrug = shortDrugWithOrg(item.dept_name, item.common_name);

        return (
          <Tooltip
            key={`${item.dept_name}-${item.std_drug_id}`}
            title={`${item.dept_name} · ${item.common_name}（${item.spec}）：现存 ${item.inventory_num}${item.pkg_unit}，预计维持 ${days} 天，14天建议补货 ${item.recommended_restock_qty}${item.pkg_unit}（点击查看说明书）`}
          >
            <g className="ck-bullet-row" style={{ cursor: "pointer" }} onClick={() => onOpenMonograph?.(item.std_drug_id)}>
              <text x="90" y={y + 8.5} textAnchor="end" fill="#e2e8f0" fontSize="10" fontWeight="500">
                {shortDrug}
              </text>
              <rect className="ck-bullet-bg" x={trackX} y={y} width={trackW} height="10" rx="2.5" fill="rgba(18, 42, 84, 0.7)" />
              <rect
                x={trackX}
                y={y}
                width={barW}
                height="10"
                rx="2.5"
                fill={isZero ? "#ef4444" : days <= 3 ? "#f87171" : "#fbbf24"}
                className={`ck-bar-smooth ${isZero ? "ck-zero-pulse" : ""}`}
              />
              <text
                x="296"
                y={y + 8.5}
                textAnchor="end"
                fill={isZero ? "#fca5a5" : "#fde68a"}
                fontSize="9.5"
                fontWeight="700"
                className="tabular-nums"
              >
                {isZero ? "0库" : `${days}d`}
              </text>
            </g>
          </Tooltip>
        );
      })}
    </svg>
  );
}

/** 地图底部悬浮：真实在途调拨与跨院撮合建议实时轮播胶囊（悬停暂停、点击直达） */
function LiveDispatchTicker({ dispatches = [], matches = [], reducedMotion = false, onDrillTransfer }) {
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  const feed = useMemo(() => {
    const list = [];
    for (const r of dispatches.slice(0, 4)) {
      const inTransit = r.state === "2" && (r.response_state === "0" || r.response_state === "1");
      list.push({
        id: `dp-${r.dispatch_id || `${r.donor_name}-${r.receiver_name}-${r.common_name}`}`,
        badge: inTransit ? "在途调拨" : r.response_state === "2" ? "调拨办结" : "待院响应",
        badgeCol: inTransit ? "#2dd4bf" : "#93c5fd",
        route: `${shortHospRow(r.donor_name)} → ${shortHospRow(r.receiver_name)}`,
        drug: `${shortMatrixDrug(r.common_name, r.spec)} ${r.transfer_quantity}${r.pkg_unit || ""}`,
        view: "dispatches",
      });
    }
    const prio = matches.filter((m) => m.is_priority).slice(0, 4);
    const pickMatches = prio.length > 0 ? prio : matches.slice(0, 4);
    for (const m of pickMatches) {
      list.push({
        id: `mt-${m.donor_org_id}-${m.receiver_org_id}-${m.std_drug_id}`,
        badge: m.same_alliance ? "院际建议" : "跨区撮合",
        badgeCol: m.same_alliance ? "#60a5fa" : "#fbbf24",
        route: `${shortHospRow(m.donor_org)} → ${shortHospRow(m.receiver_org)}`,
        drug: `${shortMatrixDrug(m.common_name, m.spec)} 可调${m.suggested_transfer_qty}${m.pkg_unit || ""}`,
        view: "priority",
      });
    }
    return list;
  }, [dispatches, matches]);

  useEffect(() => {
    setIdx(0);
  }, [feed.length]);

  useEffect(() => {
    if (reducedMotion || paused || feed.length <= 1) return undefined;
    const t = window.setInterval(() => {
      setIdx((prev) => (prev + 1) % feed.length);
    }, 3600);
    return () => window.clearInterval(t);
  }, [reducedMotion, paused, feed.length]);

  if (!feed.length) return null;
  const cur = feed[idx % feed.length];

  return (
    <button
      type="button"
      className="ck-gis-ticker tabular-nums"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onClick={() => onDrillTransfer?.(cur.view, "all")}
      title="真实在途单据与跨院调剂建议轮播（悬停暂停，点击查看明细）"
    >
      <span className="ck-dot" style={{ background: cur.badgeCol, boxShadow: `0 0 6px ${cur.badgeCol}` }} />
      <span key={cur.id} className="ck-ticker-fade" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <strong style={{ color: cur.badgeCol }}>{cur.badge}</strong>
        <span>{cur.route}</span>
        <span style={{ color: "#94a3b8" }}>·</span>
        <span style={{ color: "#f8fafc", fontWeight: 600 }}>{cur.drug}</span>
      </span>
      <span style={{ color: "#64748b", fontSize: 9.5, marginLeft: 2 }}>
        {(idx % feed.length) + 1}/{feed.length}
      </span>
    </button>
  );
}

export default function CockpitView({
  orgs = [],
  scope = "hubei",
  onChangeScope,
  month,
  months = [],
  onChangeMonth,
  overview,
  matching,
  surplusReports = [],
  refreshKey = 0,
  onClose,
  onOpenMonograph,
  onDrillShortages,
  onDrillForecast,
  onDrillTransfer,
  onAskAgent,
}) {
  const [inventoryItems, setInventoryItems] = useState([]);
  const [invLoading, setInvLoading] = useState(false);
  const [invError, setInvError] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));
  const [syncPulse, setSyncPulse] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false
  );

  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e) => setReducedMotion(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    let active = true;
    setInvLoading(true);
    setInvError(false);
    api
      .inventory(scope, { month })
      .then((res) => {
        if (active) {
          setInventoryItems(res?.items || []);
          setInvLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setInventoryItems([]);
          setInvLoading(false);
          setInvError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [scope, month, refreshKey]);

  useEffect(() => {
    if (refreshKey === 0) return undefined;
    setSyncPulse(true);
    const t = setTimeout(() => setSyncPulse(false), 1800);
    return () => clearTimeout(t);
  }, [refreshKey]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !document.fullscreenElement && !document.querySelector(".ant-drawer-open")) {
        onClose?.();
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // ignore
    }
  };

  const handleExit = async () => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen?.();
      } catch {
        // ignore
      }
    }
    onClose?.();
  };

  const kpi = overview?.shortage_kpi || {};
  const inv = overview?.inventory_summary || {};
  const snapshotOk = Boolean(inv?.snapshot_available);
  const matches = matching?.matches || [];
  const specAlts = matching?.spec_alternatives || [];
  const therapeuticBackups = matching?.therapeutic_backups || [];
  const activeDispatches = matching?.active_dispatches || [];

  const surplusStats = useMemo(() => {
    let shortage = 0;
    let overstock = 0;
    for (const r of surplusReports) {
      if (r.document_type === "2") shortage += 1;
      else if (r.document_type === "1") overstock += 1;
    }
    return { total: surplusReports.length, shortage, overstock };
  }, [surplusReports]);

  const allianceAlertMap = useMemo(() => {
    const res = { YGT_HF: { pending: 0, zero: 0 }, YGT_TC: { pending: 0, zero: 0 } };
    const orgToYgt = Object.fromEntries(orgs.map((o) => [o.std_org_id, o.ygt_id]));
    for (const c of overview?.coverage || []) {
      const y = orgToYgt[c.org_id];
      if (res[y]) res[y].pending += Number(c.pending || 0);
    }
    for (const it of inventoryItems) {
      const y = orgToYgt[it.std_org_id];
      if (res[y] && Number(it.inventory_num) === 0) res[y].zero += 1;
    }
    return res;
  }, [orgs, overview, inventoryItems]);

  const crossRoutes = useMemo(() => {
    const orgToYgt = Object.fromEntries(orgs.map((o) => [o.std_org_id, o.ygt_id]));
    const tcToHfMatches = matches.filter(
      (m) => !m.same_alliance && orgToYgt[m.donor_org_id] === "YGT_TC" && orgToYgt[m.receiver_org_id] === "YGT_HF"
    );
    const tcToHfDispatches = activeDispatches.filter(
      (d) => orgToYgt[d.grant_org_id] === "YGT_TC" && orgToYgt[d.std_org_id] === "YGT_HF"
    );
    return { tcToHfMatches, tcToHfDispatches };
  }, [orgs, matches, activeDispatches]);

  const ageRows = useMemo(() => {
    const presMap = Object.fromEntries((overview?.pres_by_age || []).map((a) => [a.age_group, a]));
    const totalDisp = (overview?.pres_by_age || []).reduce((acc, a) => acc + Number(a.disp_qty || 0), 0) || 1;
    const pedReq = Number(kpi.pediatric_requests || 0);
    const oldReq = Number(kpi.elderly_requests || 0);
    const adultReq = Math.max(0, Number(kpi.registered || 0) - pedReq - oldReq);
    const totalReq = Number(kpi.registered || 0) || 1;

    return [
      {
        label: "儿童",
        reqCount: pedReq,
        reqPct: Math.round((pedReq / totalReq) * 100),
        dispQty: Number(presMap["儿童"]?.disp_qty || 0),
        dispPct: Math.round((Number(presMap["儿童"]?.disp_qty || 0) / totalDisp) * 100),
      },
      {
        label: "成人",
        reqCount: adultReq,
        reqPct: Math.round((adultReq / totalReq) * 100),
        dispQty: Number(presMap["成人"]?.disp_qty || 0),
        dispPct: Math.round((Number(presMap["成人"]?.disp_qty || 0) / totalDisp) * 100),
      },
      {
        label: "老年",
        reqCount: oldReq,
        reqPct: Math.round((oldReq / totalReq) * 100),
        dispQty: Number(presMap["老年"]?.disp_qty || 0),
        dispPct: Math.round((Number(presMap["老年"]?.disp_qty || 0) / totalDisp) * 100),
      },
    ];
  }, [overview, kpi]);

  const radarAxes = useMemo(() => {
    const ddiCnt = matches.filter((m) => m.ddi_alerts?.length > 0).length;
    const altCnt = specAlts.length + therapeuticBackups.length;
    const coldNearCnt = (inv.near_expiry_count || 0) + (inv.cold_chain_alert_count || 0);
    return [
      {
        key: "high-risk",
        label: "断货高危",
        value: snapshotOk ? Number(inv.high_risk_count || 0) : 0,
        max: 20,
        unit: "条",
        color: "#f87171",
        tip: `14 天断货高危 ${inv.high_risk_count ?? 0} 条（零库存 ${inv.zero_stock_count ?? 0} 条），点击进入智能库管预测`,
        onClick: () => (onDrillForecast ? onDrillForecast("high") : onDrillTransfer?.("priority", "all")),
      },
      {
        key: "pediatric",
        label: "儿童缺药",
        value: Number(kpi.pediatric_requests || 0),
        max: 16,
        unit: "笔",
        color: "#60a5fa",
        tip: `儿童群体缺药登记 ${kpi.pediatric_requests ?? 0} 笔，点击查看患者缺药台账`,
        onClick: () => onDrillShortages?.("all", "patient"),
      },
      {
        key: "ddi",
        label: "DDI 监测",
        value: ddiCnt,
        max: 12,
        unit: "组",
        color: "#fbbf24",
        tip: `跨院调剂涉及药物相互作用监测提醒 ${ddiCnt} 组，点击进入 DDI 把关`,
        onClick: () => onDrillTransfer?.("priority", "ddi"),
      },
      {
        key: "spec-form",
        label: "异规/剂型",
        value: altCnt,
        max: 10,
        unit: "条",
        color: "#38bdf8",
        tip: `异规格剂量折算与缓控释不可互换红线共 ${altCnt} 条，点击查看临床备选核查`,
        onClick: () => onDrillTransfer?.("alternatives", "all"),
      },
      {
        key: "cold-near",
        label: "冷链/临期",
        value: snapshotOk ? coldNearCnt : 0,
        max: 12,
        unit: "项",
        color: "#2dd4bf",
        tip: `近效期 ${inv.near_expiry_count ?? 0} 批 + 冷链预警 ${inv.cold_chain_alert_count ?? 0} 条，点击优先消化`,
        onClick: () => onDrillTransfer?.("priority", "cold_near"),
      },
    ];
  }, [inv, kpi, matches, specAlts, therapeuticBackups, snapshotOk, onDrillForecast, onDrillShortages, onDrillTransfer]);

  const currentScopeName =
    scope === "hubei"
      ? "全省试点"
      : scope === "YGT_HF"
        ? "鹤峰医共体"
        : scope === "YGT_TC"
          ? "通城医共体"
          : overview?.scope_name || scope;

  const handleToggleHubScope = (ygtId) => {
    if (!onChangeScope) return;
    onChangeScope(scope === ygtId ? "hubei" : ygtId);
  };

  const handleTriggerAiSummary = () => {
    const prompt = `请基于 ${month} 月「${currentScopeName}」的药品供需监测、14 天断货高危品规与跨院余缺撮合数据，输出一份重点调度研判简报，聚焦儿童呼吸道缺药压力、冷链与近效期优先消化清单，以及异规格/剂型把关红线。`;
    onAskAgent?.(prompt, ["restock-dispatch", "shortage-substitution"]);
  };

  const compassTicks = useMemo(
    () =>
      Array.from({ length: 72 }, (_, i) => {
        const deg = i * 5;
        const major = deg % 30 === 0;
        const p1 = polarToCartesian(340, 190, major ? 168 : 172, deg);
        const p2 = polarToCartesian(340, 190, 176, deg);
        return { deg, major, p1, p2 };
      }),
    []
  );

  const hasCross = crossRoutes.tcToHfMatches.length > 0 || crossRoutes.tcToHfDispatches.length > 0;

  return (
    <div className="ck-root" role="region" aria-label="湖北省药事供需与余缺调度指挥舱">
      {/* 1. 顶部翼展式医疗指挥梁 */}
      <header className="ck-header">
        <div className="ck-header-left">
          <div className="ck-seg" role="tablist" aria-label="范围切换">
            {[
              { key: "hubei", label: "全省" },
              { key: "YGT_HF", label: "鹤峰" },
              { key: "YGT_TC", label: "通城" },
            ].map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={scope === opt.key}
                className={`ck-seg-btn ${scope === opt.key ? "is-active" : ""}`}
                onClick={() => onChangeScope?.(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="ck-seg" role="tablist" aria-label="月份切换">
            {months.map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={month === m}
                className={`ck-seg-btn tabular-nums ${month === m ? "is-active" : ""}`}
                onClick={() => onChangeMonth?.(m)}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div className="ck-crown">
          <CrownLouvers />
          <div className="ck-crown-center">
            <div className="ck-crown-title">湖北省药事供需与余缺调度指挥舱</div>
            <div className="ck-crown-sub">PHARMACY SUPPLY &amp; DISPATCH MANAGEMENT</div>
          </div>
          <CrownLouvers flip />
        </div>

        <div className="ck-header-right">
          <span className={`ck-telemetry-pill tabular-nums ${syncPulse || invLoading ? "is-pulsing" : ""}`}>
            <span
              className="ck-live-dot"
              style={invError ? { background: "#f87171", boxShadow: "0 0 7px rgba(248,113,113,0.8)" } : undefined}
            />
            {invError
              ? "库存接口异常"
              : syncPulse || invLoading
                ? "遥测同步中…"
                : `数据截至 ${overview?.as_of || "2026-11-28"}`}
          </span>

          <button type="button" className="ck-btn ck-btn-primary" onClick={handleTriggerAiSummary}>
            <RobotOutlined />
            <span>AI 研判</span>
          </button>

          <Tooltip title={isFullscreen ? "退出全屏" : "全屏投影"}>
            <button
              type="button"
              className="ck-btn ck-btn-icon"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "退出全屏" : "全屏投影"}
            >
              {isFullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
            </button>
          </Tooltip>

          <button type="button" className="ck-btn" onClick={handleExit} title="返回常规省级工作台（Esc）">
            <CloseOutlined />
            <span>返回</span>
          </button>
        </div>
      </header>

      {/* 2. 扁平对称 3 列 × 3 行网格（0px 误差严格对齐） */}
      <div className="ck-grid">
        {/* 左 1（Row 1, Col 1） */}
        <div className="ck-panel ck-slot-l1">
          <div className="ck-panel-head">
            <div className="ck-panel-title">
              <span className="ck-title-bar" />
              <span>缺药双台账同心环</span>
            </div>
            <button type="button" className="ck-panel-link" onClick={() => onDrillShortages?.("all", "patient")}>
              查看台账 →
            </button>
          </div>
          <DualLedgerRingChart
            kpi={kpi}
            surplusStats={surplusStats}
            reducedMotion={reducedMotion}
            onDrillShortages={onDrillShortages}
          />
        </div>

        {/* 左 2（Row 2, Col 1） */}
        <div className="ck-panel ck-slot-l2">
          <div className="ck-panel-head">
            <div className="ck-panel-title">
              <span className="ck-title-bar" />
              <span>人群缺药与发药镜像分布</span>
            </div>
            <span style={{ fontSize: 10, color: "#94a3b8" }} className="tabular-nums">
              T+1 脱敏
            </span>
          </div>
          <PopulationButterflyChart ageRows={ageRows} reducedMotion={reducedMotion} />
        </div>

        {/* 左 3（Row 3, Col 1） */}
        <div className="ck-panel ck-slot-l3">
          <div className="ck-panel-head">
            <div className="ck-panel-title">
              <span className="ck-title-bar" />
              <span>近三月消耗与缺药联动</span>
            </div>
            <span style={{ fontSize: 10, color: "#94a3b8" }}>柱:发药 / 线:缺药</span>
          </div>
          <AreaDualTrendChart
            presTrend={overview?.monthly_pres_trend || []}
            shortageTrend={overview?.monthly_shortage_trend || []}
            reducedMotion={reducedMotion}
          />
        </div>

        {/* 中上主沙盘（Row 1~2, Col 2） */}
        <div className="ck-panel ck-map-master ck-slot-c-map">
          {/* 复刻病理科参考图第 2 排：四色语义发光玻璃卡 + 六边形医疗盾牌徽标 */}
          <div className="ck-gauge-strip">
            <MedicalHexKpiCard
              tone="crimson"
              iconKind="alert"
              label="14天断货高危"
              numericValue={Number(inv.high_risk_count || 0)}
              fallbackText={snapshotOk ? null : "缺数"}
              reducedMotion={reducedMotion}
              pulseAlert={snapshotOk && Number(inv.high_risk_count || 0) > 0}
              unit={snapshotOk ? "条" : ""}
              subHighlight={`零库存 ${snapshotOk ? inv.zero_stock_count ?? 0 : "—"}`}
              sub={`中危 ${snapshotOk ? inv.medium_risk_count ?? 0 : "—"}`}
              onClick={() => (onDrillForecast ? onDrillForecast("high") : onDrillTransfer?.("priority", "all"))}
            />

            <MedicalHexKpiCard
              tone="teal"
              iconKind="check"
              label="余缺内部消化率"
              numericValue={Number(inv.transfer_cover_rate || 0)}
              decimals={1}
              fallbackText={snapshotOk ? null : "缺数"}
              reducedMotion={reducedMotion}
              unit={snapshotOk ? "%" : ""}
              subHighlight={snapshotOk ? `覆盖 ${inv.total_transfer_cover_qty ?? 0}` : "无快照"}
              sub={snapshotOk ? `总需 ${inv.total_restock_qty ?? 0}` : ""}
              onClick={() => onDrillTransfer?.("priority", "all")}
            />

            <MedicalHexKpiCard
              tone="cobalt"
              iconKind="dispatch"
              label="跨院可调剂建议"
              numericValue={matches.length}
              fallbackText={snapshotOk ? null : "缺数"}
              reducedMotion={reducedMotion}
              unit={snapshotOk ? "组" : ""}
              subHighlight={`重点 ${matching?.summary?.priority_count ?? 0}`}
              sub={`在途 ${activeDispatches.length} 单`}
              onClick={() => onDrillTransfer?.("priority", "all")}
            />

            <MedicalHexKpiCard
              tone="amber"
              iconKind="clock"
              label="近效期与冷链预警"
              numericValue={Number(inv.near_expiry_count || 0)}
              fallbackText={snapshotOk ? null : "缺数"}
              reducedMotion={reducedMotion}
              unit={snapshotOk ? "批" : ""}
              subHighlight={`冷链 ${snapshotOk ? inv.cold_chain_alert_count ?? 0 : "—"} 条`}
              sub="优先消化"
              onClick={() => onDrillTransfer?.("priority", "cold_near")}
            />
          </div>

          <div className="ck-gis-wrap">
            <svg
              viewBox="0 0 680 372"
              className="ck-gis-svg"
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label="湖北省政区分块GIS沙盘与跨区调剂航线"
            >
              <defs>
                <clipPath id="hbGisClip">
                  <path d={HUBEI_BORDER_PATH} />
                </clipPath>
                {/* 温润内敛的医疗钴青试点高光（不刺眼、有层次） */}
                <linearGradient id="hbPilotCell" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#1b5ea8" stopOpacity="0.72" />
                  <stop offset="100%" stopColor="#0f766e" stopOpacity="0.56" />
                </linearGradient>
                <linearGradient id="hbCrossBeam" x1="1" y1="1" x2="0" y2="0">
                  <stop offset="0%" stopColor="#2dd4bf" />
                  <stop offset="55%" stopColor="#60a5fa" />
                  <stop offset="100%" stopColor="#fbbf24" />
                </linearGradient>
                <radialGradient id="hbSweepGrad" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.0" />
                  <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.12" />
                </radialGradient>
                <filter id="ckSoftGlow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="2.4" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* 克制内敛的极坐标罗盘 */}
              <g opacity="0.7">
                <circle cx="340" cy="190" r="176" fill="none" stroke="rgba(59, 130, 246, 0.18)" strokeWidth="0.9" />
                <circle cx="340" cy="190" r="132" fill="none" stroke="rgba(59, 130, 246, 0.12)" strokeDasharray="3 5" />
                <line x1="142" y1="190" x2="538" y2="190" stroke="rgba(59, 130, 246, 0.1)" />
                <line x1="340" y1="6" x2="340" y2="368" stroke="rgba(59, 130, 246, 0.1)" />
                {compassTicks.map((t) => (
                  <line
                    key={t.deg}
                    x1={t.p1.x}
                    y1={t.p1.y}
                    x2={t.p2.x}
                    y2={t.p2.y}
                    stroke={t.major ? "rgba(96, 165, 250, 0.42)" : "rgba(59, 130, 246, 0.18)"}
                    strokeWidth={t.major ? "1.2" : "0.75"}
                  />
                ))}
                {!reducedMotion && (
                  <path
                    d={sectorPath(340, 190, 18, 174, -22, 22)}
                    fill="url(#hbSweepGrad)"
                    className="ck-compass-spin"
                    pointerEvents="none"
                  />
                )}
              </g>

              {/* 沉稳深藏蓝双层立体底座 */}
              <path d={HUBEI_BORDER_PATH} transform="translate(0, 10)" fill="rgba(3, 10, 24, 0.9)" stroke="rgba(37, 99, 194, 0.3)" strokeWidth="1" />
              <path d={HUBEI_BORDER_PATH} transform="translate(0, 5)" fill="rgba(8, 24, 54, 0.92)" stroke="rgba(56, 189, 248, 0.42)" strokeWidth="1.1" />

              {/* 15 市州内敛藏海蓝拼图 */}
              <g clipPath="url(#hbGisClip)">
                {HUBEI_PREFECTURE_CELLS.map((cell) => {
                  const isPilot = Boolean(cell.pilotId);
                  const isSelectedPilot = isPilot && (scope === "hubei" || scope === cell.pilotId);
                  const baseShades = ["#0b1e3f", "#0e254d", "#091834", "#15366e"];
                  const fill = isSelectedPilot ? "url(#hbPilotCell)" : baseShades[cell.shade] || "#0b1e3f";
                  return (
                    <g
                      key={cell.name}
                      style={isPilot ? { cursor: "pointer" } : undefined}
                      onClick={isPilot ? () => handleToggleHubScope(cell.pilotId) : undefined}
                    >
                      <path
                        d={cell.d}
                        fill={fill}
                        stroke={isSelectedPilot ? "rgba(94, 234, 212, 0.68)" : "rgba(96, 165, 250, 0.25)"}
                        strokeWidth={isSelectedPilot ? "1.4" : "0.85"}
                      />
                      <text
                        x={cell.cx}
                        y={cell.cy}
                        textAnchor="middle"
                        fill={cell.capital ? "#e2e8f0" : isSelectedPilot ? "#ccfbf1" : "rgba(148, 163, 184, 0.58)"}
                        fontSize={cell.capital ? "10.5" : "9"}
                        fontWeight={cell.capital || isSelectedPilot ? "600" : "400"}
                        pointerEvents="none"
                      >
                        {cell.name}
                      </text>
                      {cell.capital && (
                        <circle cx={cell.cx} cy={cell.cy - 11} r="2.5" fill="#60a5fa" pointerEvents="none" />
                      )}
                    </g>
                  );
                })}

                <path d={YANGTZE_PATH} fill="none" stroke="rgba(56, 189, 248, 0.38)" strokeWidth="1.7" strokeLinecap="round" pointerEvents="none" />
                <path d={HANJIANG_PATH} fill="none" stroke="rgba(96, 165, 250, 0.26)" strokeWidth="1.2" strokeLinecap="round" pointerEvents="none" />
              </g>

              {/* 外轮廓柔和冰蓝边界 */}
              <path
                d={HUBEI_BORDER_PATH}
                fill="none"
                stroke="#60a5fa"
                strokeWidth="1.6"
                filter="url(#ckSoftGlow)"
                pointerEvents="none"
              />

              {scope === "hubei" && hasCross && (
                <Tooltip
                  title={`跨医共体余缺支援：可调剂建议 ${crossRoutes.tcToHfMatches.length} 组，在途调拨 ${crossRoutes.tcToHfDispatches.length} 单（点击进入跨院调剂）`}
                >
                  <g style={{ cursor: "pointer" }} onClick={() => onDrillTransfer?.("priority", "cross_alliance")}>
                    <path
                      d="M 442.3 330.7 Q 318 192 194.4 281.7"
                      fill="none"
                      stroke="rgba(56, 189, 248, 0.18)"
                      strokeWidth="5.5"
                    />
                    <path
                      d="M 442.3 330.7 Q 318 192 194.4 281.7"
                      fill="none"
                      stroke="url(#hbCrossBeam)"
                      strokeWidth="2.2"
                      className="ck-flow-anim"
                    />
                    {!reducedMotion && (
                      <>
                        <circle r="3.4" fill="#f8fafc" filter="url(#ckSoftGlow)">
                          <animateMotion dur="2.8s" repeatCount="indefinite" path="M 442.3 330.7 Q 318 192 194.4 281.7" />
                        </circle>
                        <circle r="2.5" fill="#5eead4">
                          <animateMotion
                            dur="2.8s"
                            begin="1.4s"
                            repeatCount="indefinite"
                            path="M 442.3 330.7 Q 318 192 194.4 281.7"
                          />
                        </circle>
                      </>
                    )}
                    <g transform="translate(318, 226)">
                      <rect
                        x="-68"
                        y="-11"
                        width="136"
                        height="20"
                        rx="10"
                        fill="rgba(7, 20, 46, 0.92)"
                        stroke="rgba(96, 165, 250, 0.62)"
                        strokeWidth="1.1"
                      />
                      <text x="0" y="2.5" textAnchor="middle" fill="#f1f5f9" fontSize="9.8" fontWeight="600" className="tabular-nums">
                        跨区 {crossRoutes.tcToHfMatches.length} 组 · 在途 {crossRoutes.tcToHfDispatches.length} 单
                      </text>
                    </g>
                  </g>
                </Tooltip>
              )}

              {[
                { hub: PILOT_HUBS.YGT_HF, stats: allianceAlertMap.YGT_HF },
                { hub: PILOT_HUBS.YGT_TC, stats: allianceAlertMap.YGT_TC },
              ].map(({ hub, stats }) => {
                const active = scope === "hubei" || scope === hub.id;
                const alert = (stats?.pending || 0) > 0 || (stats?.zero || 0) > 0;
                const ringCol = alert ? "#fbbf24" : "#2dd4bf";
                const boxX = hub.x + hub.boxOffsetX;
                return (
                  <g
                    key={hub.id}
                    style={{ cursor: "pointer", opacity: active ? 1 : 0.42 }}
                    onClick={() => handleToggleHubScope(hub.id)}
                  >
                    {hub.satellites.map((sat, idx) => (
                      <g key={idx}>
                        <line
                          x1={hub.x}
                          y1={hub.y}
                          x2={hub.x + sat.dx}
                          y2={hub.y + sat.dy}
                          stroke="#93c5fd"
                          strokeOpacity="0.72"
                          strokeWidth="1"
                          className="ck-sat-flow"
                        />
                        <circle cx={hub.x + sat.dx} cy={hub.y + sat.dy} r="2.2" fill="#e0f2fe" />
                      </g>
                    ))}

                    <ellipse cx={hub.x} cy={hub.y} rx="15" ry="8" fill="none" stroke={ringCol} strokeWidth="1.2" className="ck-sonar" />
                    <ellipse cx={hub.x} cy={hub.y} rx="9.5" ry="5" fill="rgba(56,189,248,0.22)" stroke={ringCol} strokeWidth="1.3" />
                    <circle cx={hub.x} cy={hub.y} r="3.2" fill="#ffffff" />

                    <polyline
                      points={`${hub.x},${hub.y} ${hub.x},${hub.pinTopY} ${boxX},${hub.pinTopY}`}
                      fill="none"
                      stroke="#60a5fa"
                      strokeWidth="1.3"
                    />
                    <g transform={`translate(${boxX}, ${hub.pinTopY - 11})`}>
                      <rect
                        x="-56"
                        y="-10"
                        width="112"
                        height="20"
                        rx="4"
                        fill="rgba(7, 20, 46, 0.94)"
                        stroke={scope === hub.id ? "#5eead4" : "rgba(96, 165, 250, 0.68)"}
                        strokeWidth="1.2"
                      />
                      <text x="0" y="3" textAnchor="middle" fill="#f1f5f9" fontSize="9.6" fontWeight="600">
                        {hub.label}
                      </text>
                    </g>
                  </g>
                );
              })}
            </svg>

            <div className="ck-gis-hud-tl">
              <span className="ck-legend-row">
                <span className="ck-dot" style={{ background: "#2dd4bf" }} />
                已接入试点市州（2 医共体 · 6 院）
              </span>
              <span className="ck-legend-row">
                <span className="ck-dot" style={{ background: "#fbbf24" }} />
                余缺预警与跨区通道
              </span>
              <span className="ck-legend-row">
                <span className="ck-dot" style={{ background: "#0e254d", border: "1px solid #60a5fa" }} />
                待扩面政区
              </span>
            </div>

            <div className="ck-gis-hud-tr tabular-nums">
              <span>
                视角：<strong style={{ color: "#5eead4" }}>{currentScopeName}</strong>
              </span>
              {scope !== "hubei" && (
                <button
                  type="button"
                  className="ck-panel-link"
                  style={{ padding: 0, fontSize: 10.5 }}
                  onClick={() => onChangeScope?.("hubei")}
                >
                  全览
                </button>
              )}
            </div>

            <LiveDispatchTicker
              dispatches={activeDispatches}
              matches={matches}
              reducedMotion={reducedMotion}
              onDrillTransfer={onDrillTransfer}
            />
          </div>
        </div>

        {/* 中下宽幅矩阵（Row 3, Col 2） */}
        <div className="ck-panel ck-slot-c-bottom">
          <div className="ck-panel-head">
            <div className="ck-panel-title">
              <span className="ck-title-bar" />
              <span>试点机构 × 核心药品 14 天库存水位热力矩阵</span>
            </div>
            <div className="ck-matrix-legend">
              <span className="ck-legend-row">
                <span className="ck-dot" style={{ background: "#f87171" }} />
                0库/高危
              </span>
              <span className="ck-legend-row">
                <span className="ck-dot" style={{ background: "#fbbf24" }} />
                中危/临期
              </span>
              <span className="ck-legend-row">
                <span className="ck-dot" style={{ background: "#3b82f6" }} />
                充足(现存量)
              </span>
            </div>
          </div>
          <StockHeatmapMatrix
            orgs={orgs}
            scope={scope}
            inventoryItems={inventoryItems}
            snapshotOk={snapshotOk}
            reducedMotion={reducedMotion}
            onOpenMonograph={onOpenMonograph}
            onDrillShortages={onDrillShortages}
          />
        </div>

        {/* 右 1（Row 1, Col 3） */}
        <div className="ck-panel ck-slot-r1">
          <div className="ck-panel-head">
            <div className="ck-panel-title">
              <span className="ck-title-bar" />
              <span>AI 药师把关五维雷达</span>
            </div>
            <button type="button" className="ck-panel-link" onClick={() => onDrillTransfer?.("priority", "all")}>
              进入把关 →
            </button>
          </div>
          <PharmacistRadarChart axes={radarAxes} reducedMotion={reducedMotion} />
        </div>

        {/* 右 2（Row 2, Col 3） */}
        <div className="ck-panel ck-slot-r2">
          <div className="ck-panel-head">
            <div className="ck-panel-title">
              <span className="ck-title-bar" />
              <span>治疗大类发药玫瑰图</span>
            </div>
            <span style={{ fontSize: 10, color: "#94a3b8" }}>单归属包装量</span>
          </div>
          <CategoryRoseChart categories={overview?.pres_by_category || []} reducedMotion={reducedMotion} />
        </div>

        {/* 右 3（Row 3, Col 3） */}
        <div className="ck-panel ck-slot-r3">
          <div className="ck-panel-head">
            <div className="ck-panel-title">
              <span className="ck-title-bar" />
              <span>断货高危 14 天维持水位尺</span>
            </div>
            <button
              type="button"
              className="ck-panel-link"
              onClick={() => (onDrillForecast ? onDrillForecast("high") : onDrillTransfer?.("priority", "all"))}
            >
              进入库管 →
            </button>
          </div>
          <SurvivalBulletChart
            items={overview?.high_risk_restock || []}
            snapshotOk={snapshotOk}
            onOpenMonograph={onOpenMonograph}
          />
        </div>
      </div>
    </div>
  );
}
