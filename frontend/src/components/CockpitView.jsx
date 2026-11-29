import React, { useEffect, useMemo, useState } from "react";
import { Tooltip } from "antd";
import {
  AlertOutlined,
  ArrowRightOutlined,
  CloseOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  LeftOutlined,
  RadarChartOutlined,
  RightOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import { api } from "../api";
import "./cockpit.css";

/**
 * 湖北省精确经纬度等距圆柱投影矢量数据（东经 108.35°~116.15°，北纬 29.05°~33.28°，viewBox 680x400）。
 * 内置本地矢量坐标，零外部在线地图/CDN 依赖，确保政务内网与离线演示环境稳定渲染。
 */
const HUBEI_BORDER_PATH =
  "M 130.9 352.1 L 117.6 330.3 L 100.2 308.4 L 86.2 285.0 L 81.5 260.0 L 101.5 241.3 L 124.2 225.7 L 151.0 214.8 L 181.7 210.1 L 204.4 194.5 L 197.7 166.4 L 177.7 143.0 L 157.6 118.1 L 160.3 88.4 L 173.7 58.8 L 187.0 36.9 L 217.8 29.1 L 251.2 41.6 L 280.5 58.8 L 304.6 82.2 L 335.3 88.4 L 367.4 93.1 L 399.5 93.1 L 427.5 108.7 L 455.6 132.1 L 489.0 143.0 L 521.0 157.1 L 551.8 171.1 L 581.2 197.6 L 594.5 233.5 L 598.5 269.4 L 585.2 299.0 L 561.1 303.7 L 534.4 314.7 L 509.0 324.0 L 479.6 331.8 L 452.9 352.1 L 435.5 347.4 L 431.5 319.3 L 412.8 302.2 L 384.8 303.7 L 360.7 314.7 L 338.0 302.2 L 308.6 291.2 L 279.2 285.0 L 248.5 285.0 L 221.8 300.6 L 201.7 311.5 L 179.0 322.5 L 153.6 339.6 Z";

const YANGTZE_PATH =
  "M 212.4 200.8 L 249.8 214.8 L 275.9 227.3 L 301.9 252.2 L 339.3 258.5 L 356.7 303.7 L 390.1 295.9 L 424.8 294.4 L 452.9 275.6 L 476.9 236.6 L 515.7 250.7 L 535.7 271.0 L 563.8 294.4 L 587.8 299.0";

const HANJIANG_PATH =
  "M 241.8 60.3 L 288.6 83.7 L 316.6 104.0 L 332.7 125.1 L 342.0 150.8 L 362.0 191.4 L 382.1 230.4 L 420.2 247.6 L 456.9 238.2 L 475.6 238.2";

// 待扩面接入参考市州坐标（仅作地理参照，不编造业务数字）
const REFERENCE_CITIES = [
  { name: "武汉", x: 476.9, y: 235.9, capital: true, dx: 8, dy: -6 },
  { name: "襄阳", x: 332.7, y: 125.1, dx: 8, dy: 4 },
  { name: "宜昌", x: 275.9, y: 227.3, dx: -30, dy: -6 },
  { name: "十堰", x: 242.5, y: 75.1, dx: 8, dy: 4 },
  { name: "荆州", x: 339.3, y: 256.1, dx: -26, dy: 14 },
  { name: "随州", x: 415.5, y: 150.0, dx: 7, dy: 4 },
  { name: "黄冈", x: 515.0, y: 246.8, dx: 8, dy: 4 },
  { name: "恩施", x: 155.6, y: 260.8, dx: -28, dy: -6 },
  { name: "咸宁", x: 478.3, y: 294.4, dx: 8, dy: 4 },
];

// 两大试点医共体地理坐标
const PILOT_HUBS = {
  YGT_HF: {
    id: "YGT_HF",
    shortName: "恩施 · 鹤峰试点",
    areaLabel: "恩施州鹤峰县",
    x: 191.7,
    y: 290.5,
    labelX: 158,
    labelY: 360,
  },
  YGT_TC: {
    id: "YGT_TC",
    shortName: "咸宁 · 通城试点",
    areaLabel: "咸宁市通城县",
    x: 444.2,
    y: 340.4,
    labelX: 530,
    labelY: 344,
  },
};

function shortHospitalName(name = "") {
  if (name === "通城县人民医院") return "通城人民医院";
  if (name === "鹤峰中心医院") return "鹤峰中心医院";
  return name
    .replace("鹤峰县", "")
    .replace("通城县", "")
    .replace("社区卫生服务中心", "卫生中心")
    .replace("中心卫生院", "卫生院");
}

/** 自定义深色科技双轴趋势图（柱：门急诊儿童+其他人群发药量；折线：患者缺药登记笔数） */
function CockpitTrendChart({ presTrend = [], shortageTrend = [] }) {
  const [hoverIdx, setHoverIdx] = useState(null);

  if (!presTrend.length) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#64748b", fontSize: 12 }}>
        暂无月度趋势数据
      </div>
    );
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
  const H = 122;
  const padL = 34;
  const padR = 28;
  const padT = 18;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxQty = Math.max(...rows.map((r) => r.total), 10) * 1.18;
  const maxShort = Math.max(...rows.map((r) => r.shortage), 4) * 1.3;

  const step = plotW / Math.max(rows.length, 1);
  const barW = Math.min(28, step * 0.42);

  const linePts = rows.map((r, i) => {
    const cx = padL + step * (i + 0.5);
    const cy = padT + plotH - (r.shortage / maxShort) * plotH;
    return { x: cx, y: cy, ...r };
  });

  const linePath = linePts.map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(" ");

  return (
    <div className="ck-chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="ck-chart-svg" role="img" aria-label="近三月发药量与缺药登记趋势">
        <defs>
          <linearGradient id="ckBarPed" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#0284c7" stopOpacity="0.78" />
          </linearGradient>
          <linearGradient id="ckBarOther" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#334155" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#1e293b" stopOpacity="0.72" />
          </linearGradient>
          <filter id="ckGlowRed" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* 水平参考网格线 */}
        {[0, 0.5, 1].map((ratio, idx) => {
          const y = padT + plotH * (1 - ratio);
          const qtyVal = Math.round(maxQty * ratio);
          return (
            <g key={idx}>
              <line
                x1={padL}
                y1={y}
                x2={W - padR}
                y2={y}
                stroke="rgba(148, 163, 184, 0.14)"
                strokeDasharray={idx === 0 ? undefined : "3 3"}
                strokeWidth="1"
              />
              <text x={padL - 5} y={y + 3} textAnchor="end" fill="#64748b" fontSize="9.5" className="tabular-nums">
                {qtyVal >= 1000 ? `${(qtyVal / 1000).toFixed(1)}k` : qtyVal}
              </text>
            </g>
          );
        })}

        {/* 堆叠柱形：儿童发药量（下）+ 其他人群发药量（上） */}
        {rows.map((r, i) => {
          const cx = padL + step * (i + 0.5);
          const pedH = (r.ped / maxQty) * plotH;
          const othH = (r.other / maxQty) * plotH;
          const baseY = padT + plotH;
          const isHover = hoverIdx === i;
          return (
            <g
              key={r.month}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              style={{ cursor: "default" }}
            >
              {isHover && (
                <rect
                  x={cx - step * 0.4}
                  y={padT - 4}
                  width={step * 0.8}
                  height={plotH + 6}
                  rx="4"
                  fill="rgba(56, 189, 248, 0.06)"
                />
              )}
              <rect
                x={cx - barW / 2}
                y={baseY - pedH - othH}
                width={barW}
                height={Math.max(0, othH)}
                rx="3"
                fill="url(#ckBarOther)"
                stroke={isHover ? "rgba(125,211,252,0.5)" : "none"}
              />
              <rect
                x={cx - barW / 2}
                y={baseY - pedH}
                width={barW}
                height={Math.max(0, pedH)}
                rx="2"
                fill="url(#ckBarPed)"
              />
              <text x={cx} y={H - 6} textAnchor="middle" fill={isHover ? "#f8fafc" : "#94a3b8"} fontSize="10.5">
                {r.label}
              </text>
            </g>
          );
        })}

        {/* 患者缺药登记折线 */}
        <path d={linePath} fill="none" stroke="#fb7185" strokeWidth="2" filter="url(#ckGlowRed)" />
        {linePts.map((pt, i) => (
          <g key={pt.month}>
            <circle cx={pt.x} cy={pt.y} r="3.6" fill="#0f172a" stroke="#fb7185" strokeWidth="2" />
            <text
              x={pt.x}
              y={Math.max(11, pt.y - 7)}
              textAnchor="middle"
              fill="#fda4af"
              fontSize="10"
              fontWeight="600"
              className="tabular-nums"
            >
              {pt.shortage}笔
            </text>
            {hoverIdx === i && (
              <text
                x={pt.x}
                y={padT + plotH - 4}
                textAnchor="middle"
                fill="#e0f2fe"
                fontSize="9.5"
                fontWeight="600"
                className="tabular-nums"
              >
                {pt.total}单位
              </text>
            )}
          </g>
        ))}
      </svg>

      <div className="ck-chart-legend">
        <span className="ck-legend-item">
          <span className="ck-legend-dot" style={{ background: "#38bdf8" }} />
          儿童发药量
        </span>
        <span className="ck-legend-item">
          <span className="ck-legend-dot" style={{ background: "#475569" }} />
          其他人群
        </span>
        <span className="ck-legend-item">
          <span className="ck-legend-dot" style={{ background: "#fb7185" }} />
          患者缺药(笔)
        </span>
      </div>
    </div>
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
  shortages = [],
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
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));
  const [spotlightIdx, setSpotlightIdx] = useState(0);
  const [syncPulse, setSyncPulse] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false
  );

  // 监测无障碍减少动效偏好
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e) => setReducedMotion(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  // 按当前权限范围与月份拉取逐院库存预测明细，用于给 6 个医疗机构节点精准亮灯
  useEffect(() => {
    let active = true;
    api
      .inventory(scope, { month })
      .then((res) => {
        if (active) setInventoryItems(res?.items || []);
      })
      .catch(() => {
        if (active) setInventoryItems([]);
      });
    return () => {
      active = false;
    };
  }, [scope, month, refreshKey]);

  // 监听跨端数据变更，给顶栏实时指示灯一个克制的同步反馈
  useEffect(() => {
    if (refreshKey === 0) return undefined;
    setSyncPulse(true);
    const t = setTimeout(() => setSyncPulse(false), 1800);
    return () => clearTimeout(t);
  }, [refreshKey]);

  // 监听浏览器全屏状态及 ESC 快捷退出（若打开了说明书抽屉则优先让抽屉消费 ESC）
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
        // 对根文档请求全屏，确保 Ant Design 挂载在 body 下的说明书抽屉在全屏下仍可见
        await document.documentElement.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // 忽略受限环境下的全屏 API 拒绝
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

  // 医院余缺登记（云药房 2.4 独立台账统计）
  const surplusStats = useMemo(() => {
    let shortage = 0;
    let overstock = 0;
    let inTransit = 0;
    for (const r of surplusReports) {
      if (r.document_type === "2") shortage += 1;
      else if (r.document_type === "1") overstock += 1;
      if (r.state === "4") inTransit += 1;
    }
    return { total: surplusReports.length, shortage, overstock, inTransit };
  }, [surplusReports]);

  // 逐院聚合库存风险与缺药办结状态
  const orgMetricsMap = useMemo(() => {
    const map = {};
    for (const c of overview?.coverage || []) {
      map[c.org_id] = {
        registered: c.registered || 0,
        resolved: c.resolved || 0,
        pending: c.pending || 0,
        resolveRate: c.resolve_rate || 0,
        highRisk: 0,
        zeroStock: 0,
        nearExpiry: 0,
        coldAlert: 0,
      };
    }
    for (const item of inventoryItems) {
      const id = item.std_org_id;
      if (!id) continue;
      if (!map[id]) {
        map[id] = {
          registered: 0,
          resolved: 0,
          pending: 0,
          resolveRate: 0,
          highRisk: 0,
          zeroStock: 0,
          nearExpiry: 0,
          coldAlert: 0,
        };
      }
      if (item.risk_level === "high") map[id].highRisk += 1;
      if (Number(item.inventory_num) === 0) map[id].zeroStock += 1;
      if (item.near_expiry) map[id].nearExpiry += 1;
      if (item.storage_mode === "cold_chain" && (item.risk_level !== "safe" || item.near_expiry)) {
        map[id].coldAlert += 1;
      }
    }
    return map;
  }, [overview, inventoryItems]);

  // 按医共体分组 6 家机构（牵头院 + 基层分院）
  const alliances = useMemo(() => {
    const groups = [
      { id: "YGT_HF", name: "鹤峰县人民医院医共体", area: "恩施州鹤峰县", lead: null, subs: [] },
      { id: "YGT_TC", name: "通城县人民医院医共体", area: "咸宁市通城县", lead: null, subs: [] },
    ];
    const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
    for (const o of orgs) {
      const g = byId[o.ygt_id];
      if (!g) continue;
      if (o.is_ld_org === "1") g.lead = o;
      else g.subs.push(o);
    }
    return groups.map((g) => {
      const memberIds = new Set([g.lead?.std_org_id, ...g.subs.map((s) => s.std_org_id)].filter(Boolean));
      const intraMatches = matches.filter(
        (m) => m.same_alliance && memberIds.has(m.donor_org_id) && memberIds.has(m.receiver_org_id)
      );
      const intraDispatches = activeDispatches.filter(
        (d) => memberIds.has(d.grant_org_id) && memberIds.has(d.std_org_id)
      );
      let pendingSum = 0;
      let highRiskSum = 0;
      let zeroSum = 0;
      for (const id of memberIds) {
        const st = orgMetricsMap[id];
        if (st) {
          pendingSum += st.pending;
          highRiskSum += st.highRisk;
          zeroSum += st.zeroStock;
        }
      }
      return {
        ...g,
        memberIds,
        intraMatches,
        intraDispatches,
        pendingSum,
        highRiskSum,
        zeroSum,
      };
    });
  }, [orgs, matches, activeDispatches, orgMetricsMap]);

  // 跨医共体飞线统计（按真实方向分组：通城 -> 鹤峰 或 鹤峰 -> 通城）
  const crossRoutes = useMemo(() => {
    const orgToYgt = Object.fromEntries(orgs.map((o) => [o.std_org_id, o.ygt_id]));
    const tcToHfMatches = [];
    const hfToTcMatches = [];
    for (const m of matches) {
      if (m.same_alliance) continue;
      const fromY = orgToYgt[m.donor_org_id];
      const toY = orgToYgt[m.receiver_org_id];
      if (fromY === "YGT_TC" && toY === "YGT_HF") tcToHfMatches.push(m);
      else if (fromY === "YGT_HF" && toY === "YGT_TC") hfToTcMatches.push(m);
    }
    const tcToHfDispatches = activeDispatches.filter(
      (d) => orgToYgt[d.grant_org_id] === "YGT_TC" && orgToYgt[d.std_org_id] === "YGT_HF"
    );
    const hfToTcDispatches = activeDispatches.filter(
      (d) => orgToYgt[d.grant_org_id] === "YGT_HF" && orgToYgt[d.std_org_id] === "YGT_TC"
    );
    return { tcToHfMatches, hfToTcMatches, tcToHfDispatches, hfToTcDispatches };
  }, [orgs, matches, activeDispatches]);

  // 调度流向焦点条数据（合并重点把关建议 + 在途跨区单）
  const spotlightFlows = useMemo(() => {
    const list = [];
    for (const d of activeDispatches.slice(0, 3)) {
      list.push({
        key: `dsp-${d.id}`,
        kind: "dispatch",
        badge: "在途调拨",
        badgeTone: "is-emerald",
        from: shortHospitalName(d.donor_name),
        to: shortHospitalName(d.receiver_name),
        drugId: d.std_drug_id,
        drugName: d.common_name,
        spec: d.spec,
        qtyText: `${d.transfer_quantity} ${d.pkg_unit}`,
        note: `调拨单 ${d.dispatch_apply_no}`,
        targetView: "dispatches",
        targetFilter: "all",
      });
    }
    for (const m of matches.filter((x) => x.is_priority).slice(0, 6)) {
      const tags = [];
      if (m.storage_mode === "cold_chain") tags.push("2-8℃冷链");
      if (m.donor_near_expiry) tags.push(`近效期${m.donor_expiry_days_left ?? ""}天`);
      if (!m.same_alliance) tags.push("跨医共体");
      if (m.ddi_alerts?.length) tags.push("DDI监测");
      list.push({
        key: `mt-${m.std_drug_id}-${m.donor_org_id}-${m.receiver_org_id}`,
        kind: "match",
        badge: m.storage_mode === "cold_chain" ? "冷链把关" : !m.same_alliance ? "跨区撮合" : "院内协同",
        badgeTone: m.storage_mode === "cold_chain" ? "is-amber" : "is-cyan",
        from: shortHospitalName(m.donor_org),
        to: shortHospitalName(m.receiver_org),
        drugId: m.std_drug_id,
        drugName: m.common_name,
        spec: m.spec,
        qtyText: `建议调 ${m.suggested_transfer_qty} ${m.pkg_unit}`,
        note: tags.join(" · ") || "同品规同规格匹配",
        targetView: "priority",
        targetFilter: m.storage_mode === "cold_chain" || m.donor_near_expiry ? "cold_near" : "all",
      });
    }
    return list;
  }, [activeDispatches, matches]);

  const safeSpotlightIdx = spotlightFlows.length ? spotlightIdx % spotlightFlows.length : 0;
  const activeFlow = spotlightFlows[safeSpotlightIdx] || null;

  // 人群需求合并（患者缺药笔数 + 脱敏处方发药量）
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
        color: "#38bdf8",
        reqCount: pedReq,
        reqPct: Math.round((pedReq / totalReq) * 100),
        dispQty: Number(presMap["儿童"]?.disp_qty || 0),
        dispPct: Math.round((Number(presMap["儿童"]?.disp_qty || 0) / totalDisp) * 100),
      },
      {
        label: "成人",
        color: "#60a5fa",
        reqCount: adultReq,
        reqPct: Math.round((adultReq / totalReq) * 100),
        dispQty: Number(presMap["成人"]?.disp_qty || 0),
        dispPct: Math.round((Number(presMap["成人"]?.disp_qty || 0) / totalDisp) * 100),
      },
      {
        label: "老年",
        color: "#fbbf24",
        reqCount: oldReq,
        reqPct: Math.round((oldReq / totalReq) * 100),
        dispQty: Number(presMap["老年"]?.disp_qty || 0),
        dispPct: Math.round((Number(presMap["老年"]?.disp_qty || 0) / totalDisp) * 100),
      },
    ];
  }, [overview, kpi]);

  // 处方关联诊断 Top 3（按处方张数降序，注明 ≠ 发病率）
  const topDiagnoses = useMemo(() => {
    return [...(overview?.top_diagnoses || [])].sort((a, b) => b.pres_count - a.pres_count).slice(0, 3);
  }, [overview]);

  // AI 数智人药师把关雷达条目（全部源自真实 matching 计算结果）
  const aiGuardItems = useMemo(() => {
    const items = [];
    const coldNearMatches = matches.filter((m) => m.storage_mode === "cold_chain" || m.donor_near_expiry);
    if (coldNearMatches.length > 0) {
      const sample = coldNearMatches[0];
      items.push({
        key: "cold-near",
        tone: "is-amber",
        title: `冷链 / 近效期优先消化（${coldNearMatches.length} 组）`,
        desc: `例：${sample.common_name}（${shortHospitalName(sample.donor_org)} → ${shortHospitalName(sample.receiver_org)}），需核对 2-8℃ 冷链温控与剩余效期。`,
        onClick: () => onDrillTransfer?.("priority", "cold_near"),
      });
    }

    const blockedAlts = specAlts.filter((a) => a.action_level === "blocked");
    const condAlts = specAlts.filter((a) => a.action_level !== "blocked");
    if (specAlts.length > 0 || therapeuticBackups.length > 0) {
      items.push({
        key: "spec-form",
        tone: blockedAlts.length > 0 ? "is-danger" : "is-amber",
        title: `异规格折算 & 剂型红线（${specAlts.length + therapeuticBackups.length} 条）`,
        desc:
          blockedAlts.length > 0
            ? `含 ${blockedAlts.length} 条释药机制/剂型不可直接互换红线（如缓控释片与普通片）及 ${condAlts.length} 条异规格剂量折算提醒。`
            : `共检出 ${condAlts.length} 条异规格折算提醒与 ${therapeuticBackups.length} 条同治疗临床备选参考，须医师重开处方。`,
        onClick: () => onDrillTransfer?.("alternatives", "all"),
      });
    }

    const ddiMatches = matches.filter((m) => m.ddi_alerts?.length > 0);
    if (ddiMatches.length > 0) {
      const firstAlert = ddiMatches[0].ddi_alerts[0];
      items.push({
        key: "ddi",
        tone: "is-danger",
        title: `DDI 联用风险提示（${ddiMatches.length} 组调剂涉及）`,
        desc: `${firstAlert.drug_a_common} + ${firstAlert.drug_b_common}（${firstAlert.risk_level}）：${firstAlert.detail}`,
        onClick: () => onDrillTransfer?.("priority", "ddi"),
      });
    }

    return items;
  }, [matches, specAlts, therapeuticBackups, onDrillTransfer]);

  const scopeOptions = [
    { key: "hubei", label: "全省试点" },
    { key: "YGT_HF", label: "鹤峰医共体" },
    { key: "YGT_TC", label: "通城医共体" },
  ];

  const currentScopeName =
    scope === "hubei"
      ? "湖北省试点汇总"
      : scope === "YGT_HF"
        ? "鹤峰县人民医院医共体"
        : scope === "YGT_TC"
          ? "通城县人民医院医共体"
          : overview?.scope_name || scope;

  const handleToggleHubScope = (ygtId) => {
    if (!onChangeScope) return;
    onChangeScope(scope === ygtId ? "hubei" : ygtId);
  };

  const handleTriggerAiSummary = () => {
    const prompt = `请基于 ${month} 月「${currentScopeName}」的药品供需监测、14 天断货高危品规与跨院余缺撮合数据，输出一份给省卫健委领导的重点调度研判简报，重点说明儿童呼吸道缺药压力、冷链与近效期优先消化清单，以及异规格/剂型把关红线。`;
    onAskAgent?.(prompt, ["restock-dispatch", "shortage-substitution"]);
  };

  const hfAlliance = alliances[0];
  const tcAlliance = alliances[1];
  const hasTcToHf = crossRoutes.tcToHfMatches.length > 0 || crossRoutes.tcToHfDispatches.length > 0;
  const hasHfToTc = crossRoutes.hfToTcMatches.length > 0 || crossRoutes.hfToTcDispatches.length > 0;
  const showCrossRoutes = scope === "hubei";

  return (
    <div className="ck-root" role="region" aria-label="湖北省药品供需监测数据驾驶舱">
      {/* 1. 顶部指挥条 */}
      <header className="ck-header">
        <div className="ck-brand">
          <span className="ck-brand-emblem" aria-hidden="true">
            <RadarChartOutlined />
          </span>
          <div className="ck-title-wrap">
            <div className="ck-title">湖北省药品供需监测与余缺调度指挥舱</div>
            <div className="ck-subtitle">
              云药房 v1.8 · 脱敏处方 T+1 · AI 药师说明书与 DDI 把关
            </div>
          </div>
        </div>

        <div className="ck-controls">
          <div className="ck-seg" role="tablist" aria-label="统计范围切换">
            {scopeOptions.map((opt) => (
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

          <div className="ck-seg" role="tablist" aria-label="统计月份切换">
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

        <div className="ck-header-actions">
          <span className={`ck-live-pill tabular-nums ${syncPulse ? "is-pulsing" : ""}`}>
            <span className="ck-live-dot" />
            {syncPulse ? "跨端数据已实时同步" : `快照截至 ${overview?.as_of || "2026-11-28"}`}
          </span>

          <button type="button" className="ck-btn ck-btn-primary" onClick={handleTriggerAiSummary}>
            <RobotOutlined />
            <span>AI 调度研判</span>
          </button>

          <Tooltip title={isFullscreen ? "退出全屏" : "全屏演示"}>
            <button
              type="button"
              className="ck-btn ck-btn-icon"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "退出全屏" : "进入全屏"}
            >
              {isFullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
            </button>
          </Tooltip>

          <button type="button" className="ck-btn" onClick={handleExit} title="返回常规省级工作台（Esc）">
            <CloseOutlined />
            <span>返回工作台</span>
          </button>
        </div>
      </header>

      {/* 2. 主体三栏指挥画布 */}
      <div className="ck-grid">
        {/* ================= 左栏：需求与缺药态势 ================= */}
        <section className="ck-col">
          {/* 左 1：缺药双台账（患者登记 & 医院余缺独立建账） */}
          <div className="ck-panel" style={{ flexShrink: 0 }}>
            <div className="ck-panel-head">
              <div className="ck-panel-title">
                <span className="ck-panel-bar" />
                <span>缺药双台账监测</span>
              </div>
              <span className="ck-panel-tag">双账独立不累加</span>
            </div>

            <div className="ck-dual-ledger">
              <button
                type="button"
                className="ck-ledger-box"
                onClick={() => onDrillShortages?.("all", "patient")}
                title="点击进入患者缺药登记明细"
              >
                <div className="ck-ledger-title">
                  <span>患者缺药登记</span>
                  <ArrowRightOutlined style={{ fontSize: 10, color: "#38bdf8" }} />
                </div>
                <div className="ck-ledger-num tabular-nums">
                  {kpi.registered ?? 0}
                  <span style={{ fontSize: 11, fontWeight: 500, color: "#94a3b8", marginLeft: 3 }}>笔</span>
                </div>
                <div className="ck-ledger-meta tabular-nums">
                  <span style={{ color: (kpi.pending ?? 0) > 0 ? "#fb7185" : "#34d399" }}>
                    未满足 {kpi.pending ?? 0}
                  </span>
                  <span>满足率 {kpi.resolve_rate ?? 0}%</span>
                </div>
                <div className="ck-mini-bar">
                  <div
                    className="ck-mini-bar-fill"
                    style={{
                      width: `${Math.min(100, Number(kpi.resolve_rate || 0))}%`,
                      background: "linear-gradient(90deg, #0ea5e9, #34d399)",
                    }}
                  />
                </div>
              </button>

              <button
                type="button"
                className="ck-ledger-box"
                onClick={() => onDrillShortages?.("all", "hospital")}
                title="点击进入云药房 2.4 医院余缺台账"
              >
                <div className="ck-ledger-title">
                  <span>医院余缺上报</span>
                  <ArrowRightOutlined style={{ fontSize: 10, color: "#38bdf8" }} />
                </div>
                <div className="ck-ledger-num tabular-nums">
                  {surplusStats.total}
                  <span style={{ fontSize: 11, fontWeight: 500, color: "#94a3b8", marginLeft: 3 }}>单</span>
                </div>
                <div className="ck-ledger-meta tabular-nums">
                  <span style={{ color: "#fb7185" }}>报缺 {surplusStats.shortage}</span>
                  <span style={{ color: "#38bdf8" }}>余量 {surplusStats.overstock}</span>
                </div>
                <div className="ck-mini-bar">
                  <div
                    className="ck-mini-bar-fill"
                    style={{
                      width: `${surplusStats.total ? Math.round((surplusStats.overstock / surplusStats.total) * 100) : 0}%`,
                      background: "linear-gradient(90deg, #38bdf8, #818cf8)",
                    }}
                  />
                </div>
              </button>
            </div>
          </div>

          {/* 左 2：重点人群需求结构与处方诊断 */}
          <div className="ck-panel" style={{ flexShrink: 0 }}>
            <div className="ck-panel-head">
              <div className="ck-panel-title">
                <span className="ck-panel-bar is-amber" />
                <span>重点人群供需结构</span>
              </div>
              <span className="ck-panel-tag">脱敏处方 · 单归属</span>
            </div>

            <div className="ck-age-list">
              {ageRows.map((row) => (
                <div key={row.label} className="ck-age-row">
                  <div className="ck-age-head">
                    <span style={{ color: "#e2e8f0", fontWeight: 600 }}>{row.label}群体</span>
                    <span className="tabular-nums" style={{ fontSize: 11.5, color: "#cbd5e1" }}>
                      缺药 <strong style={{ color: row.label === "儿童" ? "#fb7185" : "#f8fafc" }}>{row.reqCount}</strong> 笔
                      （{row.reqPct}%）· 发药 {row.dispQty.toLocaleString()} 单位
                    </span>
                  </div>
                  <div className="ck-mini-bar" style={{ marginTop: 0, height: 5 }}>
                    <div
                      className="ck-mini-bar-fill"
                      style={{
                        width: `${Math.max(4, row.dispPct)}%`,
                        background: row.color,
                        boxShadow: `0 0 8px ${row.color}55`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="ck-diag-strip">
              <span style={{ fontSize: 10.5, color: "#64748b" }}>处方关联诊断（≠发病率）：</span>
              {topDiagnoses.map((d) => (
                <span key={d.diag_name} className="ck-chip tabular-nums">
                  {d.diag_name} {d.pres_count}张
                </span>
              ))}
            </div>
          </div>

          {/* 左 3：近三月门急诊发药量与患者缺药联动趋势 */}
          <div className="ck-panel" style={{ flex: 1 }}>
            <div className="ck-panel-head">
              <div className="ck-panel-title">
                <span className="ck-panel-bar" />
                <span>近三月用药与缺药联动</span>
              </div>
              <span className="ck-panel-tag">T+1 消耗</span>
            </div>
            <CockpitTrendChart
              presTrend={overview?.monthly_pres_trend || []}
              shortageTrend={overview?.monthly_shortage_trend || []}
            />
          </div>
        </section>

        {/* ================= 中栏：核心指标 + 湖北空间地图与医共体拓扑 ================= */}
        <section className="ck-col ck-col-center">
          {/* 中 1：4 枚核心指挥指标卡 */}
          <div className="ck-kpi-strip">
            <button
              type="button"
              className="ck-kpi-card is-danger"
              onClick={() => (onDrillForecast ? onDrillForecast("high") : onDrillTransfer?.("alternatives", "all"))}
            >
              <div className="ck-kpi-label">
                <span>14 天断货高危</span>
                <AlertOutlined style={{ color: "#fb7185" }} />
              </div>
              <div className="ck-kpi-val is-danger tabular-nums">
                {snapshotOk ? inv.high_risk_count ?? 0 : "缺数"}
                {snapshotOk && <span className="ck-kpi-unit">条</span>}
              </div>
              <div className="ck-kpi-sub tabular-nums">
                <span>零库存 {snapshotOk ? inv.zero_stock_count ?? 0 : "—"}</span>
                <span style={{ color: "#fda4af" }}>中危 {snapshotOk ? inv.medium_risk_count ?? 0 : "—"}</span>
              </div>
            </button>

            <button
              type="button"
              className="ck-kpi-card is-emerald"
              onClick={() => onDrillTransfer?.("priority", "all")}
            >
              <div className="ck-kpi-label">
                <span>余缺内部消化率</span>
                <SwapOutlined style={{ color: "#34d399" }} />
              </div>
              <div className="ck-kpi-val is-emerald tabular-nums">
                {snapshotOk ? `${inv.transfer_cover_rate ?? 0}%` : "缺数"}
              </div>
              <div className="ck-kpi-sub tabular-nums">
                <span>
                  调剂覆盖 {snapshotOk ? `${inv.total_transfer_cover_qty ?? 0}/${inv.total_restock_qty ?? 0}` : "—"}
                </span>
              </div>
            </button>

            <button
              type="button"
              className="ck-kpi-card"
              onClick={() => onDrillTransfer?.("priority", "all")}
            >
              <div className="ck-kpi-label">
                <span>跨院可调剂建议</span>
                <RadarChartOutlined style={{ color: "#38bdf8" }} />
              </div>
              <div className="ck-kpi-val is-cyan tabular-nums">
                {snapshotOk ? matches.length : "缺数"}
                {snapshotOk && <span className="ck-kpi-unit">组</span>}
              </div>
              <div className="ck-kpi-sub tabular-nums">
                <span>重点 {matching?.summary?.priority_count ?? 0}</span>
                <span style={{ color: "#7dd3fc" }}>在途 {activeDispatches.length} 单</span>
              </div>
            </button>

            <button
              type="button"
              className="ck-kpi-card is-amber"
              onClick={() => onDrillTransfer?.("priority", "cold_near")}
            >
              <div className="ck-kpi-label">
                <span>近效期与冷链</span>
                <SafetyCertificateOutlined style={{ color: "#fbbf24" }} />
              </div>
              <div className="ck-kpi-val is-amber tabular-nums">
                {snapshotOk ? inv.near_expiry_count ?? 0 : "缺数"}
                {snapshotOk && <span className="ck-kpi-unit">批</span>}
              </div>
              <div className="ck-kpi-sub tabular-nums">
                <span>冷链 {snapshotOk ? inv.cold_chain_alert_count ?? 0 : "—"} 条</span>
                <span style={{ color: "#fcd34d" }}>优先消化</span>
              </div>
            </button>
          </div>

          {/* 中 2：湖北省空间态势地图 + 双医共体放大拓扑 + 实时流向焦点条 */}
          <div className="ck-panel ck-map-panel">
            <div className="ck-panel-head" style={{ marginBottom: 4 }}>
              <div className="ck-panel-title">
                <span className="ck-panel-bar" />
                <span>湖北省双试点空间态势与跨院调剂拓扑</span>
              </div>
              <span className="ck-panel-tag tabular-nums">
                2 医共体 · {orgs.length} 家医院
              </span>
            </div>

            {/* 2A. 湖北省矢量地理总览与跨医共体驰援飞线 */}
            <div className="ck-map-stage">
              <svg
                viewBox="0 0 680 392"
                className="ck-map-svg"
                preserveAspectRatio="xMidYMid meet"
                role="img"
                aria-label="湖北省药品供需试点空间分布与跨医共体调剂飞线图"
              >
                <defs>
                  <linearGradient id="hbFill" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#0f294d" stopOpacity="0.82" />
                    <stop offset="55%" stopColor="#0b1d3a" stopOpacity="0.9" />
                    <stop offset="100%" stopColor="#09152b" stopOpacity="0.95" />
                  </linearGradient>
                  <linearGradient id="hbCrossArc" x1="100%" y1="100%" x2="0%" y2="0%">
                    <stop offset="0%" stopColor="#34d399" />
                    <stop offset="50%" stopColor="#38bdf8" />
                    <stop offset="100%" stopColor="#fb7185" />
                  </linearGradient>
                  <filter id="hbGlow" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="3.5" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                  <pattern id="hbScanGrid" width="20" height="20" patternUnits="userSpaceOnUse">
                    <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(56, 189, 248, 0.06)" strokeWidth="0.8" />
                  </pattern>
                </defs>

                {/* 测绘经纬参考线 */}
                <g opacity="0.55">
                  {[95, 195, 295].map((y) => (
                    <line key={`hy-${y}`} x1="20" y1={y} x2="660" y2={y} stroke="rgba(56,189,248,0.06)" strokeDasharray="4 6" />
                  ))}
                  {[160, 340, 520].map((x) => (
                    <line key={`vx-${x}`} x1={x} y1="12" x2={x} y2="380" stroke="rgba(56,189,248,0.06)" strokeDasharray="4 6" />
                  ))}
                </g>

                {/* 2.5D 底座阴影轮廓 */}
                <path
                  d={HUBEI_BORDER_PATH}
                  transform="translate(0, 7)"
                  fill="rgba(2, 12, 27, 0.72)"
                  stroke="rgba(14, 165, 233, 0.24)"
                  strokeWidth="1.2"
                />

                {/* 湖北省主版图 + 内部网格纹理 */}
                <path d={HUBEI_BORDER_PATH} fill="url(#hbFill)" stroke="#38bdf8" strokeWidth="1.5" strokeOpacity="0.72" />
                <path d={HUBEI_BORDER_PATH} fill="url(#hbScanGrid)" pointerEvents="none" />
                <path
                  d={HUBEI_BORDER_PATH}
                  fill="none"
                  stroke="#7dd3fc"
                  strokeWidth="0.7"
                  strokeOpacity="0.35"
                  filter="url(#hbGlow)"
                />

                {/* 长江与汉江暗青水系脉络 */}
                <path d={YANGTZE_PATH} fill="none" stroke="rgba(56, 189, 248, 0.26)" strokeWidth="1.6" strokeLinecap="round" />
                <path d={HANJIANG_PATH} fill="none" stroke="rgba(56, 189, 248, 0.2)" strokeWidth="1.2" strokeLinecap="round" />

                {/* 规划待接入参考市州坐标点（低调真实，不伪造数据） */}
                {REFERENCE_CITIES.map((c) => (
                  <g key={c.name}>
                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={c.capital ? 3.2 : 2.1}
                      fill={c.capital ? "#7dd3fc" : "#475569"}
                      opacity={c.capital ? 0.78 : 0.7}
                    />
                    {c.capital && (
                      <circle cx={c.x} cy={c.y} r="6.5" fill="none" stroke="rgba(125, 211, 252, 0.35)" strokeWidth="1" />
                    )}
                    <text
                      x={c.x + c.dx}
                      y={c.y + c.dy}
                      fill={c.capital ? "#cbd5e1" : "#64748b"}
                      fontSize={c.capital ? "11" : "9.5"}
                      fontWeight={c.capital ? "600" : "400"}
                    >
                      {c.name}
                    </text>
                  </g>
                ))}

                {/* 跨医共体驰援弧线：咸宁通城 -> 恩施鹤峰 */}
                {showCrossRoutes && hasTcToHf && (
                  <g
                    style={{ cursor: "pointer" }}
                    onClick={() => onDrillTransfer?.("priority", "cross_alliance")}
                  >
                    <path
                      id="arc-tc-hf"
                      d="M 444.2 340.4 Q 318 205 191.7 290.5"
                      fill="none"
                      stroke="rgba(56, 189, 248, 0.22)"
                      strokeWidth="5"
                    />
                    <path
                      d="M 444.2 340.4 Q 318 205 191.7 290.5"
                      fill="none"
                      stroke="url(#hbCrossArc)"
                      strokeWidth="2.2"
                      className="ck-flow-line"
                      filter="url(#hbGlow)"
                    />
                    {!reducedMotion && (
                      <circle r="3.8" fill="#f0f9ff" filter="url(#hbGlow)">
                        <animateMotion dur="3.4s" repeatCount="indefinite" path="M 444.2 340.4 Q 318 205 191.7 290.5" />
                      </circle>
                    )}
                    {/* 飞线中点态势标签 */}
                    <g transform="translate(318, 240)">
                      <rect
                        x="-92"
                        y="-14"
                        width="184"
                        height="24"
                        rx="12"
                        fill="rgba(7, 14, 28, 0.88)"
                        stroke="rgba(56, 189, 248, 0.55)"
                        strokeWidth="1"
                      />
                      <text x="0" y="2" textAnchor="middle" fill="#e0f2fe" fontSize="10.5" fontWeight="600" className="tabular-nums">
                        跨区驰援：可调 {crossRoutes.tcToHfMatches.length} 组 · 在途 {crossRoutes.tcToHfDispatches.length} 单
                      </text>
                    </g>
                  </g>
                )}

                {/* 反向跨区弧线（如有真实数据时动态绘制） */}
                {showCrossRoutes && hasHfToTc && (
                  <g style={{ cursor: "pointer" }} onClick={() => onDrillTransfer?.("priority", "cross_alliance")}>
                    <path
                      d="M 191.7 290.5 Q 318 368 444.2 340.4"
                      fill="none"
                      stroke="#fbbf24"
                      strokeWidth="1.8"
                      className="ck-flow-line-slow"
                    />
                  </g>
                )}

                {/* 引线：将地图上的两个试点坐标锚点向下连接到下方对应的医共体拓扑子舱 */}
                <path
                  d="M 191.7 290.5 L 172 388"
                  fill="none"
                  stroke={scope === "YGT_TC" ? "rgba(148,163,184,0.22)" : "rgba(56,189,248,0.42)"}
                  strokeWidth="1.1"
                  strokeDasharray="3 3"
                />
                <path
                  d="M 444.2 340.4 L 500 388"
                  fill="none"
                  stroke={scope === "YGT_HF" ? "rgba(148,163,184,0.22)" : "rgba(56,189,248,0.42)"}
                  strokeWidth="1.1"
                  strokeDasharray="3 3"
                />

                {/* 两大试点雷达主星点（鹤峰 & 通城） */}
                {[
                  { hub: PILOT_HUBS.YGT_HF, data: hfAlliance },
                  { hub: PILOT_HUBS.YGT_TC, data: tcAlliance },
                ].map(({ hub, data }) => {
                  const active = scope === "hubei" || scope === hub.id;
                  const isAlert = (data?.pendingSum || 0) > 0 || (data?.zeroSum || 0) > 0;
                  const coreColor = isAlert ? "#fb7185" : "#34d399";
                  return (
                    <g
                      key={hub.id}
                      style={{ cursor: "pointer", opacity: active ? 1 : 0.42 }}
                      onClick={() => handleToggleHubScope(hub.id)}
                    >
                      <circle cx={hub.x} cy={hub.y} r="15" fill="none" stroke={coreColor} strokeWidth="1.4" className="ck-radar-ring" />
                      <circle cx={hub.x} cy={hub.y} r="9" fill={`${coreColor}28`} stroke={coreColor} strokeWidth="1.5" />
                      <circle cx={hub.x} cy={hub.y} r="4.2" fill={coreColor} filter="url(#hbGlow)" />

                      <g transform={`translate(${hub.labelX}, ${hub.labelY})`}>
                        <rect
                          x="-66"
                          y="-13"
                          width="132"
                          height="22"
                          rx="5"
                          fill="rgba(7, 14, 28, 0.9)"
                          stroke={scope === hub.id ? "#38bdf8" : `${coreColor}88`}
                          strokeWidth={scope === hub.id ? "1.4" : "1"}
                        />
                        <text x="0" y="1.5" textAnchor="middle" fill="#f8fafc" fontSize="10.5" fontWeight="600">
                          {hub.shortName}
                        </text>
                      </g>
                    </g>
                  );
                })}
              </svg>

              {/* 地图右上状态摘要 */}
              <div className="ck-map-badge tabular-nums">
                <span>
                  当前视角：<strong style={{ color: "#38bdf8" }}>{currentScopeName}</strong>
                </span>
                {scope !== "hubei" && (
                  <button
                    type="button"
                    className="ck-panel-link"
                    style={{ padding: 0, fontSize: 11 }}
                    onClick={() => onChangeScope?.("hubei")}
                  >
                    恢复全省
                  </button>
                )}
              </div>

              {/* 地图左下诚实图例 */}
              <div className="ck-map-legend">
                <span className="ck-legend-item">
                  <span className="ck-legend-dot" style={{ background: "#fb7185" }} />
                  缺药/断货预警试点
                </span>
                <span className="ck-legend-item">
                  <span className="ck-legend-dot" style={{ background: "#38bdf8" }} />
                  跨医共体调剂流向
                </span>
                <span className="ck-legend-item">
                  <span className="ck-legend-dot" style={{ background: "#475569" }} />
                  待扩面接入市州
                </span>
              </div>
            </div>

            {/* 2B. 双试点医共体内部拓扑子舱（牵头医院 <-> 乡镇卫生院） */}
            <div className="ck-alliance-row">
              {alliances.map((al) => {
                const isFocused = scope === al.id;
                const isDimmed = scope !== "hubei" && scope !== al.id;
                const leadStats = al.lead ? orgMetricsMap[al.lead.std_org_id] : null;
                const leadAlert = (leadStats?.pending || 0) > 0 || (leadStats?.zeroStock || 0) > 0;
                const coldIntra = al.intraMatches.find((m) => m.storage_mode === "cold_chain");
                const topIntra = coldIntra || al.intraMatches[0];

                return (
                  <div
                    key={al.id}
                    className={`ck-alliance-box ${isFocused ? "is-focused" : ""} ${isDimmed ? "is-dimmed" : ""}`}
                  >
                    <div className="ck-alliance-head">
                      <button
                        type="button"
                        className="ck-alliance-name"
                        onClick={() => handleToggleHubScope(al.id)}
                        title={`点击聚焦或取消聚焦${al.name}`}
                      >
                        <span
                          className="ck-legend-dot"
                          style={{ background: al.pendingSum > 0 ? "#fb7185" : "#34d399" }}
                        />
                        <span>{al.id === "YGT_HF" ? "鹤峰医共体" : "通城医共体"}</span>
                      </button>
                      <span className="ck-chip is-cyan tabular-nums" style={{ flexShrink: 0 }}>
                        {al.area.replace("州", "").replace("市", "")} · 待办 {al.pendingSum}
                      </span>
                    </div>

                    <div className="ck-topo-nodes">
                      {/* 牵头医院主节点 */}
                      {al.lead && (
                        <div className="ck-topo-lead-wrap">
                          <button
                            type="button"
                            className={`ck-hosp-node ${leadAlert ? "is-alert" : "is-ok"}`}
                            onClick={() => onDrillShortages?.(al.lead.std_org_id, "patient")}
                            title="点击查看该牵头院患者缺药登记明细"
                          >
                            <div className="ck-hosp-head">
                              <span className="ck-hosp-name">{shortHospitalName(al.lead.dept_name)}</span>
                              <span className="ck-chip is-cyan" style={{ flexShrink: 0 }}>
                                {al.lead.hosp_level}·牵头
                              </span>
                            </div>
                            <div className="ck-hosp-metrics tabular-nums">
                              <span>
                                待办{" "}
                                <strong style={{ color: (leadStats?.pending || 0) > 0 ? "#fb7185" : "#34d399" }}>
                                  {leadStats?.pending ?? 0}
                                </strong>
                              </span>
                              <span>
                                高危 <strong style={{ color: "#fbbf24" }}>{leadStats?.highRisk ?? 0}</strong>
                              </span>
                              <span>办结 {leadStats?.resolveRate ?? 0}%</span>
                            </div>
                          </button>

                          {/* 医共体内流向状态条 */}
                          <div
                            className={`ck-topo-connector tabular-nums ${coldIntra ? "is-cold" : ""}`}
                            style={{ cursor: "pointer" }}
                            onClick={() =>
                              onDrillTransfer?.("priority", coldIntra ? "cold_near" : "same_alliance")
                            }
                            title="点击进入跨院调剂查看医共体内把关详情"
                          >
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {topIntra
                                ? `↓ 院内：${topIntra.common_name.slice(0, 9)}${topIntra.common_name.length > 9 ? "…" : ""} ${topIntra.suggested_transfer_qty}${topIntra.pkg_unit}${coldIntra ? " · 冷链" : ""}`
                                : al.intraDispatches.length > 0
                                  ? `↓ 院内在途调拨 ${al.intraDispatches.length} 单`
                                  : "院内协同通道已联通"}
                            </span>
                            <span style={{ flexShrink: 0 }}>
                              {al.intraMatches.length}组/{al.intraDispatches.length}在途
                            </span>
                          </div>
                        </div>
                      )}

                      {/* 下属乡镇卫生院 / 社区中心子节点 */}
                      <div className="ck-topo-subs">
                        {al.subs.map((sub) => {
                          const st = orgMetricsMap[sub.std_org_id] || {};
                          const isSubAlert = (st.pending || 0) > 0 || (st.zeroStock || 0) > 0;
                          const isSubWarn = !isSubAlert && (st.highRisk || 0) > 0;
                          return (
                            <button
                              key={sub.std_org_id}
                              type="button"
                              className={`ck-hosp-node ${isSubAlert ? "is-alert" : isSubWarn ? "is-warn" : "is-ok"}`}
                              onClick={() => onDrillShortages?.(sub.std_org_id, "patient")}
                              title={`点击查看 ${sub.dept_name} 缺药明细`}
                            >
                              <div className="ck-hosp-head">
                                <span className="ck-hosp-name">{shortHospitalName(sub.dept_name)}</span>
                                <span className={`ck-chip ${isSubAlert ? "is-danger" : "is-emerald"}`}>
                                  {isSubAlert ? `待办${st.pending || 0}` : "平稳"}
                                </span>
                              </div>
                              <div className="ck-hosp-metrics tabular-nums">
                                <span>高危 {st.highRisk ?? 0}</span>
                                <span>零库存 {st.zeroStock ?? 0}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 2C. 底部实时调剂链路焦点条 */}
            {activeFlow && (
              <div className="ck-spotlight">
                <div className="ck-spotlight-main">
                  <span className={`ck-chip ${activeFlow.badgeTone}`} style={{ flexShrink: 0 }}>
                    {activeFlow.badge}
                  </span>
                  <span className="ck-spotlight-route" style={{ flexShrink: 0 }}>
                    {activeFlow.from} → {activeFlow.to}
                  </span>
                  <button
                    type="button"
                    className="ck-spotlight-drug"
                    onClick={() => onOpenMonograph?.(activeFlow.drugId)}
                    title="点击查看完整说明书"
                    style={{ overflow: "hidden", textOverflow: "ellipsis" }}
                  >
                    {activeFlow.drugName}（{activeFlow.spec}）
                  </button>
                  <span className="tabular-nums" style={{ color: "#34d399", fontWeight: 600, flexShrink: 0 }}>
                    {activeFlow.qtyText}
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  {spotlightFlows.length > 1 && (
                    <>
                      <button
                        type="button"
                        className="ck-btn ck-btn-icon"
                        style={{ height: 24, padding: "0 6px" }}
                        onClick={() =>
                          setSpotlightIdx((i) => (i - 1 + spotlightFlows.length) % spotlightFlows.length)
                        }
                        aria-label="上一条调剂流向"
                      >
                        <LeftOutlined style={{ fontSize: 10 }} />
                      </button>
                      <span className="tabular-nums" style={{ fontSize: 11, color: "#94a3b8" }}>
                        {safeSpotlightIdx + 1}/{spotlightFlows.length}
                      </span>
                      <button
                        type="button"
                        className="ck-btn ck-btn-icon"
                        style={{ height: 24, padding: "0 6px" }}
                        onClick={() => setSpotlightIdx((i) => (i + 1) % spotlightFlows.length)}
                        aria-label="下一条调剂流向"
                      >
                        <RightOutlined style={{ fontSize: 10 }} />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="ck-panel-link"
                    onClick={() => onDrillTransfer?.(activeFlow.targetView, activeFlow.targetFilter)}
                  >
                    处置 →
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* ================= 右栏：断货高危榜 + AI 数智人药师把关 + 在途调拨 ================= */}
        <section className="ck-col">
          {/* 右 1：14 天断货高危品规 Top 榜 */}
          <div className="ck-panel" style={{ flex: 1.25 }}>
            <div className="ck-panel-head">
              <div className="ck-panel-title">
                <span className="ck-panel-bar is-danger" />
                <span>14 天断货高危品规 Top 榜</span>
              </div>
              <button
                type="button"
                className="ck-panel-link"
                onClick={() => (onDrillForecast ? onDrillForecast("high") : onDrillTransfer?.("priority", "all"))}
              >
                预测明细 →
              </button>
            </div>

            <div className="ck-scroll-body">
              {!snapshotOk ? (
                <div style={{ color: "#64748b", fontSize: 12, padding: "18px 0", textAlign: "center" }}>
                  所选期间暂无库存快照数据（缺数）
                </div>
              ) : (overview?.high_risk_restock || []).length === 0 ? (
                <div style={{ color: "#64748b", fontSize: 12, padding: "18px 0", textAlign: "center" }}>
                  当前范围暂无 14 天断货高危品规
                </div>
              ) : (
                (overview?.high_risk_restock || []).slice(0, 6).map((item) => {
                  const isZero = Number(item.inventory_num) === 0;
                  const coverDays = Number(item.estimated_cover_days || 0);
                  const pct = Math.min(100, Math.round((coverDays / 14) * 100));
                  return (
                    <div key={`${item.dept_name}-${item.std_drug_id}`} className="ck-risk-item">
                      <div className="ck-risk-top">
                        <button
                          type="button"
                          className="ck-drug-btn"
                          onClick={() => onOpenMonograph?.(item.std_drug_id)}
                          title="点击查看完整说明书与各院库存"
                        >
                          {item.common_name}
                        </button>
                        <span className={`ck-chip tabular-nums ${isZero ? "is-danger" : "is-amber"}`}>
                          {isZero ? "零库存" : `可撑 ${coverDays} 天`}
                        </span>
                      </div>
                      <div className="ck-risk-sub tabular-nums">
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {shortHospitalName(item.dept_name)} · {item.spec}
                        </span>
                        <span style={{ flexShrink: 0 }}>
                          现存 {item.inventory_num}{item.pkg_unit} / 补 {item.recommended_restock_qty}
                        </span>
                      </div>
                      <div className="ck-mini-bar" style={{ marginTop: 2, height: 3 }}>
                        <div
                          className="ck-mini-bar-fill"
                          style={{
                            width: `${Math.max(4, pct)}%`,
                            background: isZero ? "#f43f5e" : "#f59e0b",
                          }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 右 2：AI 数智人药师把关雷达 */}
          <div className="ck-panel" style={{ flex: 0.95 }}>
            <div className="ck-panel-head">
              <div className="ck-panel-title">
                <span className="ck-panel-bar is-amber" />
                <span>AI 数智人药师把关雷达</span>
              </div>
              <span className="ck-panel-tag">说明书 · DDI库</span>
            </div>

            <div className="ck-scroll-body">
              {aiGuardItems.length === 0 ? (
                <div style={{ color: "#64748b", fontSize: 12, padding: "14px 0", textAlign: "center" }}>
                  当前范围暂未触发特殊把关红线
                </div>
              ) : (
                <div className="ck-guard-grid">
                  {aiGuardItems.map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      className={`ck-guard-item ${g.tone === "is-danger" ? "is-danger" : ""}`}
                      onClick={g.onClick}
                    >
                      <div className="ck-guard-head">
                        <span>{g.title}</span>
                        <ArrowRightOutlined style={{ fontSize: 11, color: "#7dd3fc", flexShrink: 0 }} />
                      </div>
                      <div className="ck-guard-desc">{g.desc}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 右 3：在途调拨实况 */}
          <div className="ck-panel" style={{ flex: 0.8 }}>
            <div className="ck-panel-head">
              <div className="ck-panel-title">
                <span className="ck-panel-bar is-emerald" />
                <span>在途调拨实况</span>
              </div>
              <button
                type="button"
                className="ck-panel-link"
                onClick={() => onDrillTransfer?.("dispatches", "all")}
              >
                全部 {activeDispatches.length} 单 →
              </button>
            </div>

            <div className="ck-scroll-body">
              {activeDispatches.length === 0 ? (
                <div style={{ color: "#64748b", fontSize: 12, padding: "12px 0", textAlign: "center" }}>
                  当前范围暂无在途调拨单
                </div>
              ) : (
                activeDispatches.slice(0, 4).map((d) => (
                  <div key={d.id} className="ck-dispatch-row">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <button
                          type="button"
                          className="ck-drug-btn"
                          style={{ fontSize: 12 }}
                          onClick={() => onOpenMonograph?.(d.std_drug_id)}
                        >
                          {d.common_name}
                        </button>
                      </div>
                      <div
                        style={{
                          fontSize: 10.5,
                          color: "#94a3b8",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          marginTop: 2,
                        }}
                      >
                        {shortHospitalName(d.donor_name)} → {shortHospitalName(d.receiver_name)}
                      </div>
                    </div>
                    <div style={{ textAlign: "right", flexShrink: 0 }} className="tabular-nums">
                      <div style={{ color: "#34d399", fontWeight: 600, fontSize: 12 }}>
                        {d.transfer_quantity} {d.pkg_unit}
                      </div>
                      <div style={{ fontSize: 10, color: "#64748b" }}>
                        {String(d.outbound_time || d.submit_time || "").slice(5, 16) || "已出库"}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
