"""300 DPI 中文高清图表生成模块（供红头 Word 报告嵌入与前端预览共用）。"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
logging.getLogger("matplotlib.font_manager").setLevel(logging.ERROR)
import matplotlib.pyplot as plt
import numpy as np

plt.rcParams["font.sans-serif"] = [
    "STHeiti",
    "Heiti SC",
    "Hiragino Sans GB",
    "Microsoft YaHei",
    "Noto Sans CJK SC",
    "PingFang SC",
    "Arial Unicode MS",
]
plt.rcParams["axes.unicode_minus"] = False

COLOR_NAVY = "#1E3A5F"
COLOR_CRIMSON = "#B91C1C"
COLOR_TEAL = "#0F766E"
COLOR_AMBER = "#D97706"
COLOR_SLATE = "#64748B"
COLOR_GRID = "#E2E8F0"


def _style_axis(ax) -> None:
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_color("#CBD5E1")
    ax.spines["bottom"].set_color("#CBD5E1")
    ax.grid(axis="y", linestyle="--", linewidth=0.7, color=COLOR_GRID, alpha=0.9)
    ax.set_axisbelow(True)


def render_monthly_trend_chart(facts: dict[str, Any], out_path: Path) -> Path:
    """图1：近 3 个月门急诊处方量（总处方 vs 儿童用药）与患者缺药登记趋势双轴图。"""
    pres_trend = facts.get("monthly_pres_trend", [])
    short_trend = facts.get("monthly_shortage_trend", [])
    months = [x["month"] for x in short_trend] or [x["month"] for x in pres_trend]
    pres_map = {x["month"]: x for x in pres_trend}
    short_map = {x["month"]: x for x in short_trend}

    labels = [f"{m[:4]}年{int(m[5:])}月" for m in months]
    total_pres = [int(pres_map.get(m, {}).get("total_disp_qty", 0)) for m in months]
    ped_pres = [int(pres_map.get(m, {}).get("pediatric_disp_qty", 0)) for m in months]
    short_cnt = [int(short_map.get(m, {}).get("registered", 0)) for m in months]

    x = np.arange(len(labels))
    width = 0.32

    fig, ax1 = plt.subplots(figsize=(7.2, 3.6), dpi=300)
    fig.patch.set_facecolor("white")

    b1 = ax1.bar(x - width / 2, total_pres, width, label="门急诊处方开具量（包装数）", color=COLOR_NAVY, alpha=0.88)
    b2 = ax1.bar(x + width / 2, ped_pres, width, label="其中：儿童用药处方量", color=COLOR_TEAL, alpha=0.90)
    _style_axis(ax1)
    ax1.set_xticks(x)
    ax1.set_xticklabels(labels, fontsize=9.5, color="#1E293B")
    ax1.set_ylabel("处方开具包装量", fontsize=9.5, color=COLOR_NAVY)
    ax1.set_ylim(0, max(total_pres + [10]) * 1.24)

    for bars in (b1, b2):
        for bar in bars:
            h = bar.get_height()
            ax1.annotate(
                f"{int(h)}",
                xy=(bar.get_x() + bar.get_width() / 2, h),
                xytext=(0, 3),
                textcoords="offset points",
                ha="center",
                va="bottom",
                fontsize=8,
                color="#334155",
            )

    ax2 = ax1.twinx()
    ax2.spines["top"].set_visible(False)
    ax2.spines["right"].set_color(COLOR_CRIMSON)
    ax2.plot(x, short_cnt, color=COLOR_CRIMSON, marker="o", linewidth=2.2, markersize=6, label="患者缺药登记（笔）")
    ax2.set_ylabel("患者缺药登记笔数", fontsize=9.5, color=COLOR_CRIMSON)
    ax2.set_ylim(0, max(short_cnt + [5]) * 1.38)
    for xi, yi in zip(x, short_cnt, strict=True):
        ax2.annotate(
            f"{yi}笔",
            xy=(xi, yi),
            xytext=(0, 9),
            textcoords="offset points",
            ha="center",
            fontsize=8.5,
            fontweight="bold",
            color=COLOR_CRIMSON,
            bbox={"boxstyle": "round,pad=0.18", "facecolor": "white", "edgecolor": "#FCA5A5", "alpha": 0.94},
        )

    ax1.set_title("近三月门急诊用药趋势与患者缺药登记联动变化", fontsize=11, fontweight="bold", color="#0F172A", pad=12)

    lines1, labels1 = ax1.get_legend_handles_labels()
    lines2, labels2 = ax2.get_legend_handles_labels()
    ax1.legend(lines1 + lines2, labels1 + labels2, loc="upper left", frameon=False, fontsize=8.2, ncol=2)

    fig.tight_layout()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out_path, dpi=300, facecolor="white")
    plt.close(fig)
    return out_path


def render_category_population_chart(facts: dict[str, Any], out_path: Path) -> Path:
    """图2：左—按 14 西药/11 中成药治疗领域处方量分布；右—重点人群（儿童/成人/老年）用药结构。"""
    cats = facts.get("pres_by_category", [])[:6]
    ages = facts.get("pres_by_age", [])

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.4, 3.4), dpi=300, gridspec_kw={"width_ratios": [1.45, 1.0]})
    fig.patch.set_facecolor("white")

    # 左图：水平条形图（治疗领域）
    if cats:
        cat_labels = [c["category_l1"] for c in reversed(cats)]
        cat_vals = [int(c["disp_qty"]) for c in reversed(cats)]
        y = np.arange(len(cat_labels))
        colors = [COLOR_CRIMSON if i == len(cat_labels) - 1 else COLOR_NAVY for i in range(len(cat_labels))]
        bars = ax1.barh(y, cat_vals, height=0.58, color=colors, alpha=0.88)
        ax1.set_yticks(y)
        ax1.set_yticklabels(cat_labels, fontsize=8.5, color="#1E293B")
        ax1.set_xlim(0, max(cat_vals + [10]) * 1.25)
        ax1.spines["top"].set_visible(False)
        ax1.spines["right"].set_visible(False)
        ax1.grid(axis="x", linestyle="--", linewidth=0.7, color=COLOR_GRID)
        ax1.set_axisbelow(True)
        for bar in bars:
            w = bar.get_width()
            ax1.annotate(
                f"{int(w)}",
                xy=(w, bar.get_y() + bar.get_height() / 2),
                xytext=(4, 0),
                textcoords="offset points",
                va="center",
                fontsize=8,
                color="#334155",
            )
    ax1.set_title("按药品治疗领域处方分布（单归属大类）", fontsize=9.8, fontweight="bold", color="#0F172A", pad=8)

    # 右图：环形图（去标识化人群分布）
    if ages:
        age_labels = [a["age_group"] for a in ages]
        age_vals = [int(a["disp_qty"]) for a in ages]
        palette = {"儿童": COLOR_CRIMSON, "老年": COLOR_AMBER, "成人": COLOR_TEAL}
        pie_colors = [palette.get(lb, COLOR_SLATE) for lb in age_labels]
        wedges, texts, autotexts = ax2.pie(
            age_vals,
            labels=age_labels,
            autopct="%1.1f%%",
            startangle=90,
            colors=pie_colors,
            pctdistance=0.74,
            wedgeprops={"width": 0.45, "edgecolor": "white", "linewidth": 1.5},
            textprops={"fontsize": 8.5, "color": "#1E293B"},
        )
        for t in autotexts:
            t.set_fontsize(8)
            t.set_color("white")
            t.set_fontweight("bold")
    ax2.set_title("门急诊人群结构（去标识化）", fontsize=9.8, fontweight="bold", color="#0F172A", pad=8)

    fig.tight_layout()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out_path, dpi=300, facecolor="white")
    plt.close(fig)
    return out_path


def render_risk_restock_chart(facts: dict[str, Any], out_path: Path) -> Path:
    """图3：未来 14 天重点高危品规「建议备药量与预计可撑天数」对比图。"""
    rows = facts.get("high_risk_restock", [])[:6]
    fig, ax1 = plt.subplots(figsize=(7.2, 3.4), dpi=300)
    fig.patch.set_facecolor("white")

    if rows:
        is_prov = facts.get("scope_type") == "province"
        short_org = {
            "鹤峰中心医院": "鹤峰中心",
            "鹤峰县容美镇中心卫生院": "容美卫生院",
            "通城县人民医院": "通城人民",
            "通城县隽水镇社区卫生服务中心": "隽水社卫",
        }
        labels = [
            f"{r['common_name'][:6]}\n({short_org.get(r['dept_name'], r['dept_name'][:4])})"
            if is_prov
            else f"{r['common_name'][:8]}\n{r['spec']}"
            for r in rows
        ]
        restock = [int(r["recommended_restock_qty"]) for r in rows]
        cover = [float(r["estimated_cover_days"]) for r in rows]
        x = np.arange(len(labels))
        bar_colors = [COLOR_CRIMSON if c < 5 else COLOR_AMBER for c in cover]
        bars = ax1.bar(x, restock, width=0.46, color=bar_colors, alpha=0.88, label="未来14天建议备药量")
        _style_axis(ax1)
        ax1.set_xticks(x)
        ax1.set_xticklabels(labels, fontsize=8, color="#1E293B")
        ax1.set_ylabel("建议备药数量（包装单位）", fontsize=9, color="#1E293B")
        ax1.set_ylim(0, max(restock + [10]) * 1.32)
        for bar, r in zip(bars, rows, strict=True):
            h = bar.get_height()
            ax1.annotate(
                f"{int(h)}{r['pkg_unit']}",
                xy=(bar.get_x() + bar.get_width() / 2, h),
                xytext=(0, 5),
                textcoords="offset points",
                ha="center",
                fontsize=8,
                fontweight="bold",
                color="#1E293B",
            )

        ax2 = ax1.twinx()
        ax2.spines["top"].set_visible(False)
        ax2.spines["right"].set_color(COLOR_NAVY)
        ax2.plot(x, cover, color=COLOR_NAVY, marker="D", linewidth=1.8, markersize=5, linestyle="--", label="预计可撑天数")
        ax2.axhline(5, color=COLOR_CRIMSON, linestyle=":", linewidth=1.0, alpha=0.7)
        ax2.set_ylabel("预计可撑天数（天）", fontsize=9, color=COLOR_NAVY)
        ax2.set_ylim(-1.2, max(cover + [15]) * 1.35)
        for xi, ci in zip(x, cover, strict=True):
            ax2.annotate(
                f"{ci:.1f}天",
                xy=(xi, ci),
                xytext=(0, 8),
                textcoords="offset points",
                ha="center",
                fontsize=7.6,
                color=COLOR_NAVY,
                bbox={"boxstyle": "round,pad=0.14", "facecolor": "white", "edgecolor": "#CBD5E1", "alpha": 0.92},
            )

        lines1, labels1 = ax1.get_legend_handles_labels()
        lines2, labels2 = ax2.get_legend_handles_labels()
        ax1.legend(lines1 + lines2, labels1 + labels2, loc="upper right", frameon=False, fontsize=8)
    else:
        empty_label = "本期无断货高危品规" if facts["inventory_summary"].get("snapshot_available", True) else "本期缺少库存快照"
        ax1.text(0.5, 0.5, empty_label, ha="center", va="center", fontsize=11, color=COLOR_SLATE)
        ax1.axis("off")

    ax1.set_title("高危与预警品规预计可撑天数及建议备药测算（红柱为不足5天高危）", fontsize=10.5, fontweight="bold", color="#0F172A", pad=10)
    fig.tight_layout()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out_path, dpi=300, facecolor="white")
    plt.close(fig)
    return out_path


# ---------------- 智能体对话与 Word/PDF 专题报告同源主题图表引擎 ----------------

_TOOL_TO_THEME = {
    "query_syndrome_warning": "syndrome",
    "query_essential_drug_analysis": "essential",
    "query_delivery_performance": "delivery",
    "query_catalog_governance": "catalog",
    "query_prescription_audit_sample": "audit",
    "query_provincial_audit_rules": "audit",
    "query_usage_anomaly": "usage",
    "query_supply_shortage": "inventory",
    "check_surplus_matching": "inventory",
    "get_locked_monthly_facts": "inventory",
}

_SKILL_TO_THEME = {
    "syndrome-warning-report": "syndrome",
    "essential-drug-report": "essential",
    "delivery-performance-report": "delivery",
    "catalog-governance-check": "catalog",
    "prescription-audit-check": "audit",
    "usage-anomaly-report": "usage",
    "restock-dispatch": "inventory",
    "monthly-redhead-report": "inventory",
}

_THEME_PALETTE = {
    "red": "#dc2626",
    "amber": "#d97706",
    "blue": "#0071e3",
    "green": "#059669",
    "purple": "#7c3aed",
    "muted": "#94a3b8",
}


def _short_hosp_name(name: str) -> str:
    s = str(name or "").strip()
    replacements = (
        ("镇社区卫生服务中心", "社卫"),
        ("社区卫生服务中心", "社卫"),
        ("镇中心卫生院", "卫生院"),
        ("中心卫生院", "卫生院"),
        ("镇卫生院", "卫生院"),
        ("人民医院", "人民"),
    )
    for old, new in replacements:
        if old in s:
            s = s.replace(old, new)
    return s


def _detect_report_themes(
    *,
    skill: str = "",
    skills: list[str] | tuple[str, ...] | None = None,
    tools_used: list[str] | tuple[str, ...] | None = None,
    question: str = "",
) -> list[str]:
    themes: list[str] = []

    def _add(theme_id: str) -> None:
        if theme_id and theme_id not in themes:
            themes.append(theme_id)

    tool_list = [str(t or "").strip() for t in (tools_used or []) if str(t or "").strip()]
    for t in tool_list:
        bare = t.split("__")[-1] if "__" in t else t
        if bare in _TOOL_TO_THEME:
            _add(_TOOL_TO_THEME[bare])

    skill_list = [str(s or "").strip() for s in (skills or []) if str(s or "").strip()]
    if skill and skill not in skill_list:
        skill_list.insert(0, skill)
    for sk in skill_list:
        if sk in _SKILL_TO_THEME:
            _add(_SKILL_TO_THEME[sk])

    # 仅针对专题/综合报告或已命中业务工具的问数根据关键词做主题补充；纯单药说明书查询或闲聊不硬塞图
    is_monograph_only = (
        bool(tool_list)
        and all(t.split("__")[-1] in ("lookup_drug_monograph", "check_drug_substitution") for t in tool_list)
    )
    if not themes and not is_monograph_only:
        q = str(question or "")
        is_report_like = (
            "adhoc-topic-report" in skill_list
            or any(k in q for k in ("报告", "分析", "预警", "监测", "抽查", "治理", "对比", "汇总", "盘点", "清单", "达标"))
        )
        if is_report_like:
            if any(k in q for k in ("症候群", "呼吸道", "腹泻", "出疹", "脑炎")):
                _add("syndrome")
            if any(k in q for k in ("基药", "基本药物", "非基药", "配备率")):
                _add("essential")
            if any(k in q for k in ("供应商", "配送", "履约", "超期", "缺配")):
                _add("delivery")
            if any(k in q for k in ("目录", "清洗", "脏数据", "假医保码")):
                _add("catalog")
            if any(k in q for k in ("处方", "审方", "双轨", "规则")):
                _add("audit")
            if any(k in q for k in ("用量异动", "药理分类", "同比", "环比")):
                _add("usage")
            if any(k in q for k in ("库存", "备药", "缺药", "断货", "调剂", "余缺", "冷链", "月报")):
                _add("inventory")

    return themes


def _charts_for_syndrome(scope: str, month: str) -> list[dict[str, Any]]:
    from . import analytics

    data = analytics.get_syndrome_warning(scope, month=month)
    syndromes = data.get("syndromes") or []
    if not syndromes:
        return []

    first_rule = syndromes[0].get("rule") or {}
    red_yoy = float(first_rule.get("red_yoy_pct", 35.0))
    amber_yoy = float(first_rule.get("amber_yoy_pct", 18.0))
    max_yoy = max(45.0, red_yoy + 8.0, *(abs(float(s.get("yoy_pct") or 0)) for s in syndromes))

    bar_items = []
    for s in syndromes:
        lvl = s.get("alert_level") or "normal"
        tone = "red" if lvl == "red" else "amber" if lvl == "amber" else "muted" if lvl == "paused" else "green"
        yoy = float(s.get("yoy_pct") or 0.0)
        mom = s.get("mom_pct")
        mom_txt = f"{'+' if (mom or 0) > 0 else ''}{mom}%" if mom is not None else "—"
        bar_items.append(
            {
                "label": s["syndrome_name"],
                "value": round(max(0.0, yoy), 1),
                "raw_value": round(yoy, 1),
                "display": f"{'+' if yoy > 0 else ''}{yoy:.1f}%",
                "sub": f"环比 {mom_txt} · {s.get('alert_label', '')}",
                "tone": tone,
                "color": _THEME_PALETTE[tone],
            }
        )

    trend_rows = []
    for row in data.get("monthly_trend") or []:
        trend_rows.append(
            {
                "label": row["month"],
                "respiratory_fever": row.get("respiratory_fever", 0),
                "diarrhea": row.get("diarrhea", 0),
                "fever_rash": row.get("fever_rash", 0),
                "encephalitis_meningitis": row.get("encephalitis_meningitis", 0),
            }
        )
    if data.get("next_month"):
        fmap = {s["syndrome_code"]: s.get("next_month_forecast_qty", 0) for s in syndromes}
        trend_rows.append(
            {
                "label": data["next_month"],
                "_forecast": True,
                "respiratory_fever": fmap.get("respiratory_fever", 0),
                "diarrhea": fmap.get("diarrhea", 0),
                "fever_rash": fmap.get("fever_rash", 0),
                "encephalitis_meningitis": fmap.get("encephalitis_meningitis", 0),
            }
        )

    charts_out: list[dict[str, Any]] = [
        {
            "id": "syndrome_yoy_bar",
            "type": "bar",
            "title": "五大症候群哨点用药同比增速",
            "subtitle": f"红牌 ≥{red_yoy:g}% · 橙牌 ≥{amber_yoy:g}%（{month} 实测）",
            "unit": "%",
            "max": round(max_yoy, 1),
            "thresholds": [
                {"value": red_yoy, "label": f"红线 {red_yoy:g}%", "color": "#dc2626"},
                {"value": amber_yoy, "label": f"橙线 {amber_yoy:g}%", "color": "#d97706"},
            ],
            "items": bar_items,
        },
        {
            "id": "syndrome_trend_line",
            "type": "line",
            "title": "近三月哨点用药走势与下月推演",
            "subtitle": f"虚线为 {data.get('next_month', '下月')} 预测",
            "unit": "",
            "y_min": 0,
            "y_max": None,
            "series": [
                {"key": "respiratory_fever", "label": "发热呼吸道", "color": "#dc2626", "area": True},
                {"key": "diarrhea", "label": "腹泻", "color": "#d97706"},
                {"key": "fever_rash", "label": "发热出疹", "color": "#0071e3"},
                {"key": "encephalitis_meningitis", "label": "脑炎脑膜炎", "color": "#059669"},
            ],
            "data": trend_rows,
        },
    ]

    ind_groups = data.get("indication_groups") or []
    if ind_groups:
        ind_max = max(45.0, red_yoy + 8.0, *(abs(float(g.get("yoy_pct") or 0)) for g in ind_groups))
        ind_items = []
        for g in sorted(ind_groups, key=lambda x: -(float(x.get("yoy_pct") or 0))):
            lvl = g.get("alert_level") or "normal"
            tone = "red" if lvl == "red" else "amber" if lvl == "amber" else "green"
            yoy = float(g.get("yoy_pct") or 0.0)
            mom = g.get("mom_pct")
            mom_txt = f"{'+' if (mom or 0) > 0 else ''}{mom}%" if mom is not None else "—"
            dc = g.get("diagnosis_check") or {}
            ind_items.append(
                {
                    "label": f"{g['group_name']}（{g.get('group_tag', '')}）",
                    "value": round(max(0.0, yoy), 1),
                    "raw_value": round(yoy, 1),
                    "display": f"{'+' if yoy > 0 else ''}{yoy:.1f}%",
                    "sub": (
                        f"当月 {g.get('current_qty', 0)} · 环比 {mom_txt} · "
                        f"基层笼统/偏离诊断 {dc.get('grassroots_vague_pct', 0)}%（牵头院 {dc.get('lead_vague_pct', 0)}%）"
                    ),
                    "tone": tone,
                    "color": _THEME_PALETTE[tone],
                }
            )
        charts_out.append(
            {
                "id": "syndrome_indication_bar",
                "type": "bar",
                "wide": True,
                "title": "重点适应症用药（退烧 / 抗病毒 / 止泻）异动与基层诊断核验",
                "subtitle": "对症用药为主预警锚点 · 处方诊断仅作辅助核验以规避基层错诊断干扰",
                "unit": "%",
                "max": round(ind_max, 1),
                "thresholds": [
                    {"value": red_yoy, "label": f"红线 {red_yoy:g}%", "color": "#dc2626"},
                    {"value": amber_yoy, "label": f"橙线 {amber_yoy:g}%", "color": "#d97706"},
                ],
                "items": ind_items,
            }
        )

    return charts_out


def _charts_for_essential(scope: str, month: str) -> list[dict[str, Any]]:
    from . import analytics

    data = analytics.get_essential_drug_analysis(scope, month=month)
    by_hosp = data.get("by_hospital") or []
    top_non_ess = (data.get("non_essential_top_drugs") or [])[:5]
    trend = data.get("monthly_trend") or []
    charts_out: list[dict[str, Any]] = []

    if by_hosp:
        charts_out.append(
            {
                "id": "essential_hosp_compare",
                "type": "grouped_bar",
                "title": "各医疗机构基药配备率与数量占比对标",
                "subtitle": "红刻度为国家分级考核目标线",
                "unit": "%",
                "max": 100,
                "series": [
                    {"key": "a", "label": "目录配备率", "color": "#059669"},
                    {"key": "b", "label": "基药数量占比", "color": "#0071e3"},
                ],
                "items": [
                    {
                        "label": h["hospital"],
                        "short_label": _short_hosp_name(h["hospital"]),
                        "sub": f"{h.get('hosp_level', '')} · {h.get('compliance_status', '')}",
                        "a": float(h.get("equipping_rate_pct") or 0),
                        "b": float(h.get("qty_share_pct") or 0),
                        "target_a": float(h.get("target_equipping_pct") or 0),
                        "target_b": float(h.get("target_usage_pct") or 0),
                    }
                    for h in by_hosp
                ],
            }
        )

    if top_non_ess:
        max_amt = max(100.0, *(float(d.get("amt") or 0) for d in top_non_ess))
        charts_out.append(
            {
                "id": "essential_top_non_ess",
                "type": "bar",
                "title": "高金额非基本药物使用 Top 5",
                "subtitle": "按当月处方金额排序 · 优先评估基药替代",
                "unit": "元",
                "max": round(max_amt * 1.08, 1),
                "items": [
                    {
                        "label": d["common_name"],
                        "value": round(float(d.get("amt") or 0), 1),
                        "display": f"¥{float(d.get('amt') or 0):,.1f}",
                        "sub": f"{d.get('category_l1', '')} · 处方 {d.get('pres_cnt', 0)} 张",
                        "tone": "amber" if idx < 2 else "blue",
                        "color": "#d97706" if idx < 2 else "#0071e3",
                    }
                    for idx, d in enumerate(top_non_ess)
                ],
            }
        )

    if trend:
        charts_out.append(
            {
                "id": "essential_trend_line",
                "type": "line",
                "wide": True,
                "title": "近三月基本药物使用占比走势",
                "subtitle": "门急诊发药数量占比与使用金额占比变化（%）",
                "unit": "%",
                "y_min": 0,
                "y_max": 100,
                "series": [
                    {"key": "qty_share_pct", "label": "基药数量占比", "color": "#0071e3", "area": True},
                    {"key": "amount_share_pct", "label": "基药金额占比", "color": "#059669"},
                ],
                "data": [
                    {
                        "label": t["month"],
                        "qty_share_pct": float(t.get("qty_share_pct") or 0),
                        "amount_share_pct": float(t.get("amount_share_pct") or 0),
                    }
                    for t in trend
                ],
            }
        )
    return charts_out


def _charts_for_delivery(scope: str, month: str) -> list[dict[str, Any]]:
    from . import analytics

    data = analytics.get_delivery_performance(scope, month=month)
    by_company = data.get("by_company") or []
    trend = data.get("monthly_trend") or []
    charts_out: list[dict[str, Any]] = []

    if by_company:
        charts_out.append(
            {
                "id": "delivery_company_compare",
                "type": "grouped_bar",
                "title": "配送企业完成率与按期及时率考核",
                "subtitle": "95% 优秀线 / 90% 及时线",
                "unit": "%",
                "max": 100,
                "series": [
                    {"key": "a", "label": "配送完成率", "color": "#0071e3"},
                    {"key": "b", "label": "按期及时率", "color": "#059669"},
                ],
                "items": [
                    {
                        "label": c["company_name"],
                        "short_label": c["company_name"].replace("医药配送有限公司", "").replace("有限公司", ""),
                        "sub": f"{c.get('grade', '')} · 均耗 {c.get('avg_delivery_hours', 0)}h",
                        "a": float(c.get("completion_rate") or 0),
                        "b": float(c.get("on_time_rate") or 0),
                        "target_a": 95.0,
                        "target_b": 90.0,
                    }
                    for c in by_company
                ],
            }
        )

    if trend:
        charts_out.append(
            {
                "id": "delivery_trend_line",
                "type": "line",
                "title": "近三月整体配送履约率走势",
                "subtitle": "配送完成率与按期及时率月度变化（%）",
                "unit": "%",
                "y_min": 65,
                "y_max": 100,
                "series": [
                    {"key": "completion_rate", "label": "配送完成率", "color": "#0071e3", "area": True},
                    {"key": "on_time_rate", "label": "按期及时率", "color": "#059669"},
                ],
                "data": [
                    {
                        "label": t["month"],
                        "completion_rate": float(t.get("completion_rate") or 0),
                        "on_time_rate": float(t.get("on_time_rate") or 0),
                    }
                    for t in trend
                ],
            }
        )
    return charts_out


def _charts_for_catalog(scope: str) -> list[dict[str, Any]]:
    from . import analytics

    data = analytics.get_catalog_governance(scope)
    by_org = data.get("by_org") or []
    by_issue = (data.get("summary") or {}).get("by_issue_type") or {}
    issue_pairs = sorted(
        ((k, int(v)) for k, v in by_issue.items() if k != "正常映射" and int(v) > 0),
        key=lambda x: -x[1],
    )
    issue_total = sum(v for _, v in issue_pairs) or 1
    issue_colors = {
        "假医保码占位": ("red", "#dc2626"),
        "规格书写不规范": ("amber", "#d97706"),
        "商品名混填": ("blue", "#0071e3"),
        "缺失警示标注": ("purple", "#7c3aed"),
        "重复建档": ("amber", "#ea580c"),
    }

    charts_out: list[dict[str, Any]] = []
    if by_org:
        charts_out.append(
            {
                "id": "catalog_org_progress",
                "type": "bar",
                "title": "各医疗机构目录清洗标注率",
                "subtitle": f"共纳入治理 {(data.get('summary') or {}).get('total_records', 0)} 条目录",
                "unit": "%",
                "max": 100,
                "items": [
                    {
                        "label": o["hospital"],
                        "short_label": _short_hosp_name(o["hospital"]),
                        "value": float(o.get("clean_rate_pct") or 0),
                        "display": f"{o.get('clean_rate_pct', 0)}%",
                        "sub": f"异常 {o.get('issues', 0)} · 待复核 {o.get('pending_review', 0)}",
                        "tone": "green" if (o.get("pending_review", 0) == 0 and float(o.get("clean_rate_pct") or 0) >= 100) else "blue",
                        "color": "#059669" if (o.get("pending_review", 0) == 0 and float(o.get("clean_rate_pct") or 0) >= 100) else "#0071e3",
                    }
                    for o in by_org
                ],
            }
        )
    if issue_pairs:
        max_issue = max(1, *(v for _, v in issue_pairs))
        charts_out.append(
            {
                "id": "catalog_issue_dist",
                "type": "bar",
                "title": "异常脏数据类型分布",
                "subtitle": f"共检出异常 {issue_total} 条",
                "unit": "条",
                "max": max_issue,
                "items": [
                    {
                        "label": k,
                        "value": v,
                        "display": f"{v} 条",
                        "sub": f"占比 {round(v / issue_total * 100)}%",
                        "tone": issue_colors.get(k, ("blue", "#0071e3"))[0],
                        "color": issue_colors.get(k, ("blue", "#0071e3"))[1],
                    }
                    for k, v in issue_pairs
                ],
            }
        )
    return charts_out


def _charts_for_audit(scope: str, month: str) -> list[dict[str, Any]]:
    from . import analytics

    data = analytics.get_prescription_audit_sample(scope, month=month)
    rules = data.get("provincial_rules") or []
    flagged = data.get("flagged_prescriptions") or []
    charts_out: list[dict[str, Any]] = []

    ranked_rules = sorted(
        rules,
        key=lambda r: (-(r.get("hit_count", 0) if r.get("enabled") else -1), r.get("rule_code", "")),
    )[:6]
    if ranked_rules:
        max_hit = max(1, *(int(r.get("hit_count") or 0) for r in ranked_rules if r.get("enabled")))
        sev_tone = {"禁用": ("red", "#dc2626"), "重度": ("amber", "#ea580c"), "警示": ("blue", "#0071e3")}
        charts_out.append(
            {
                "id": "audit_rule_hits",
                "type": "bar",
                "title": "省级审核规则本期实时命中排行",
                "subtitle": f"共抽查 {(data.get('summary') or {}).get('sampled_prescriptions', 0)} 条处方",
                "unit": "例",
                "max": max_hit,
                "items": [
                    {
                        "label": f"{r['rule_code']} {r['rule_name'][:12]}{'…' if len(r['rule_name']) > 12 else ''}",
                        "short_label": r["rule_code"],
                        "value": int(r.get("hit_count") or 0) if r.get("enabled") else 0,
                        "display": f"{r.get('hit_count', 0)} 例" if r.get("enabled") else "已暂停",
                        "sub": f"{r.get('severity', '')} · {r.get('category', '')}",
                        "tone": sev_tone.get(r.get("severity"), ("blue", "#0071e3"))[0] if r.get("enabled") else "muted",
                        "color": sev_tone.get(r.get("severity"), ("blue", "#0071e3"))[1] if r.get("enabled") else "#94a3b8",
                    }
                    for r in ranked_rules
                ],
            }
        )

    if flagged:
        sev_c = {"禁用": 0, "重度": 0, "警示": 0}
        both = mono_only = prov_only = 0
        for p in flagged:
            if p.get("severity") in sev_c:
                sev_c[p["severity"]] += 1
            if p.get("track_monograph") and p.get("track_provincial"):
                both += 1
            elif p.get("track_monograph"):
                mono_only += 1
            elif p.get("track_provincial"):
                prov_only += 1
        charts_out.append(
            {
                "id": "audit_dual_stack",
                "type": "stack",
                "title": "双轨抽查问题风险级别与来源构成",
                "subtitle": f"本期共检出问题处方 {len(flagged)} 例",
                "groups": [
                    {
                        "label": "按风险拦截级别",
                        "segments": [
                            {"key": "禁用", "label": "禁用红线", "value": sev_c["禁用"], "unit": "例", "color": "#dc2626"},
                            {"key": "重度", "label": "重度风险", "value": sev_c["重度"], "unit": "例", "color": "#ea580c"},
                            {"key": "警示", "label": "警示关注", "value": sev_c["警示"], "unit": "例", "color": "#d97706"},
                        ],
                    },
                    {
                        "label": "按双轨核查来源",
                        "segments": [
                            {"key": "both", "label": "双轨共同命中", "value": both, "unit": "例", "color": "#0071e3"},
                            {"key": "mono", "label": "说明书独立检出", "value": mono_only, "unit": "例", "color": "#059669"},
                            {"key": "prov", "label": "省级规则独立检出", "value": prov_only, "unit": "例", "color": "#7c3aed"},
                        ],
                    },
                ],
            }
        )
    return charts_out


def _charts_for_usage(scope: str, month: str) -> list[dict[str, Any]]:
    from . import analytics

    data = analytics.get_usage_anomaly_analysis(scope, month=month)
    by_cat = sorted(data.get("categories") or [], key=lambda c: -(float(c.get("yoy_pct") or 0)))[:6]
    surge = (data.get("top_surge_drugs") or [])[:6]
    charts_out: list[dict[str, Any]] = []

    if by_cat:
        max_y = max(40.0, *(abs(float(c.get("yoy_pct") or 0)) for c in by_cat))
        charts_out.append(
            {
                "id": "usage_cat_yoy",
                "type": "bar",
                "title": "药理大类当月用量同比增速排行",
                "subtitle": f"{month} 门急诊处方发药量同比变化",
                "unit": "%",
                "max": round(max_y, 1),
                "items": [
                    {
                        "label": c["category_l1"],
                        "value": round(max(0.0, float(c.get("yoy_pct") or 0)), 1),
                        "display": f"{'+' if (c.get('yoy_pct') or 0) > 0 else ''}{float(c.get('yoy_pct') or 0):.1f}%",
                        "sub": f"当月 {c.get('current_qty', 0)} · 环比 {'+' if (c.get('mom_pct') or 0) > 0 else ''}{c.get('mom_pct', 0)}%",
                        "tone": "red" if (c.get("yoy_pct") or 0) >= 35 else "amber" if (c.get("yoy_pct") or 0) >= 18 else "blue",
                        "color": "#dc2626" if (c.get("yoy_pct") or 0) >= 35 else "#d97706" if (c.get("yoy_pct") or 0) >= 18 else "#0071e3",
                    }
                    for c in by_cat
                ],
            }
        )
    if surge:
        max_d = max(40.0, *(abs(float(d.get("yoy_pct") or 0)) for d in surge))
        charts_out.append(
            {
                "id": "usage_surge_drugs",
                "type": "bar",
                "title": "核心异动品规同比增速 Top 6",
                "subtitle": "附当前库存预计可撑天数",
                "unit": "%",
                "max": round(max_d, 1),
                "items": [
                    {
                        "label": d["common_name"],
                        "value": round(max(0.0, float(d.get("yoy_pct") or 0)), 1),
                        "display": f"+{float(d.get('yoy_pct') or 0):.1f}%",
                        "sub": f"当月 {d.get('current_qty', 0)}{d.get('pkg_unit', '')} · 可撑 {d.get('estimated_cover_days', 0)} 天",
                        "tone": "red" if float(d.get("estimated_cover_days") or 99) <= 14 else "amber",
                        "color": "#dc2626" if float(d.get("estimated_cover_days") or 99) <= 14 else "#d97706",
                    }
                    for d in surge
                ],
            }
        )
    return charts_out


def _charts_for_inventory(scope: str, month: str, facts: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    from . import analytics

    f = facts or analytics.build_monthly_facts(scope, month)
    rows = (f.get("high_risk_restock") or [])[:6]
    pres_trend = f.get("monthly_pres_trend") or []
    charts_out: list[dict[str, Any]] = []

    if rows:
        max_qty = max(10.0, *(float(r.get("recommended_restock_qty") or 0) for r in rows))
        charts_out.append(
            {
                "id": "inventory_restock_bar",
                "type": "bar",
                "title": "未来 14 天重点高危品规建议备药量",
                "subtitle": "红色为预计可撑不足 5 天高危品规",
                "unit": "",
                "max": round(max_qty * 1.1, 1),
                "items": [
                    {
                        "label": f"{r['common_name']}（{_short_hosp_name(r['dept_name'])}）",
                        "short_label": f"{r['common_name'][:6]}({_short_hosp_name(r['dept_name'])[:4]})",
                        "value": int(r.get("recommended_restock_qty") or 0),
                        "display": f"{int(r.get('recommended_restock_qty') or 0)}{r.get('pkg_unit', '')}",
                        "sub": f"现存 {r.get('inventory_num', 0)} · 预计可撑 {r.get('estimated_cover_days', 0)} 天",
                        "tone": "red" if float(r.get("estimated_cover_days") or 99) <= 5 else "amber",
                        "color": "#dc2626" if float(r.get("estimated_cover_days") or 99) <= 5 else "#d97706",
                    }
                    for r in rows
                ],
            }
        )

    if pres_trend:
        charts_out.append(
            {
                "id": "inventory_pres_trend",
                "type": "line",
                "title": "近三月门急诊发药量与儿童用药走势",
                "subtitle": "处方发药净消耗（包装单位）",
                "unit": "",
                "y_min": 0,
                "y_max": None,
                "series": [
                    {"key": "total_disp_qty", "label": "门急诊总发药量", "color": "#0071e3", "area": True},
                    {"key": "pediatric_disp_qty", "label": "儿童用药发药量", "color": "#dc2626"},
                ],
                "data": [
                    {
                        "label": p["month"],
                        "total_disp_qty": int(p.get("total_disp_qty") or 0),
                        "pediatric_disp_qty": int(p.get("pediatric_disp_qty") or 0),
                    }
                    for p in pres_trend
                ],
            }
        )
    return charts_out


def build_report_charts(
    scope: str,
    month: str,
    *,
    skill: str = "",
    skills: list[str] | tuple[str, ...] | None = None,
    tools_used: list[str] | tuple[str, ...] | None = None,
    question: str = "",
    facts: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """按本次问答调用的业务工具与技能，确定性生成与主题匹配的真实可视化图表包（对话前端与 Word/PDF 同源共用）。"""
    themes = _detect_report_themes(skill=skill, skills=skills, tools_used=tools_used, question=question)
    if not themes:
        return []

    builders = {
        "syndrome": lambda: _charts_for_syndrome(scope, month),
        "essential": lambda: _charts_for_essential(scope, month),
        "delivery": lambda: _charts_for_delivery(scope, month),
        "catalog": lambda: _charts_for_catalog(scope),
        "audit": lambda: _charts_for_audit(scope, month),
        "usage": lambda: _charts_for_usage(scope, month),
        "inventory": lambda: _charts_for_inventory(scope, month, facts=facts),
    }

    if len(themes) == 1:
        try:
            return builders[themes[0]]()
        except Exception:
            return []

    combined: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for theme_id in themes[:3]:
        try:
            sub = builders[theme_id]()
        except Exception:
            sub = []
        if sub:
            first = dict(sub[0])
            if first["id"] not in seen_ids:
                seen_ids.add(first["id"])
                combined.append(first)
    if len(combined) == 3:
        combined[2]["wide"] = True
    return combined


def render_report_chart_spec(spec: dict[str, Any], out_path: Path) -> Path:
    """将统一图表规格渲染为 300 DPI 白底中文高清 PNG，供 Word / PDF 专题报告与本地页面预览嵌入。"""
    ctype = spec.get("type") or "bar"
    title = str(spec.get("title") or "监测分析图")
    subtitle = str(spec.get("subtitle") or "")
    unit = str(spec.get("unit") or "")

    out_path.parent.mkdir(parents=True, exist_ok=True)

    if ctype == "bar":
        items = spec.get("items") or []
        fig_h = max(3.0, 1.35 + len(items) * 0.44)
        fig, ax = plt.subplots(figsize=(7.2, fig_h), dpi=300)
        fig.patch.set_facecolor("white")
        if items:
            rev = list(reversed(items))
            labels = [it.get("label", "")[:18] for it in rev]
            vals = [float(it.get("value") or 0) for it in rev]
            colors = [it.get("color") or _THEME_PALETTE.get(it.get("tone") or "blue", "#0071e3") for it in rev]
            y = np.arange(len(labels))
            bars = ax.barh(y, vals, height=0.56, color=colors, alpha=0.88)
            ax.set_yticks(y)
            ax.set_yticklabels(labels, fontsize=8.8, color="#1E293B")
            xmax = max(float(spec.get("max") or 10.0), *(vals + [1.0])) * 1.24
            ax.set_xlim(0, xmax)
            ax.spines["top"].set_visible(False)
            ax.spines["right"].set_visible(False)
            ax.spines["left"].set_color("#CBD5E1")
            ax.spines["bottom"].set_color("#CBD5E1")
            ax.grid(axis="x", linestyle="--", linewidth=0.7, color=COLOR_GRID, alpha=0.9)
            ax.set_axisbelow(True)
            ax.set_ylim(-0.6, len(labels) - 0.1)
            for th in spec.get("thresholds") or []:
                tv = float(th.get("value") or 0)
                tc = th.get("color") or "#dc2626"
                ax.axvline(tv, color=tc, linestyle="--", linewidth=1.2, alpha=0.85)
                ax.text(
                    tv,
                    len(labels) - 0.18,
                    f" {th.get('label', tv)}",
                    fontsize=7.6,
                    color=tc,
                    va="top",
                    ha="left",
                    fontweight="bold",
                    bbox={"boxstyle": "round,pad=0.12", "facecolor": "white", "edgecolor": "none", "alpha": 0.86},
                )
            for bar, it in zip(bars, rev, strict=True):
                w = bar.get_width()
                txt = it.get("display") or f"{w:g}{unit}"
                ax.annotate(
                    txt,
                    xy=(w, bar.get_y() + bar.get_height() / 2),
                    xytext=(5, 0),
                    textcoords="offset points",
                    va="center",
                    fontsize=8.3,
                    fontweight="bold",
                    color="#1E293B",
                )
        else:
            ax.text(0.5, 0.5, "暂无数据", ha="center", va="center", fontsize=11, color=COLOR_SLATE)
            ax.axis("off")
        ax.set_title(f"{title}\n{subtitle}" if subtitle else title, fontsize=10.4, fontweight="bold", color="#0F172A", pad=16)
        fig.tight_layout()
        fig.savefig(out_path, dpi=300, facecolor="white")
        plt.close(fig)
        return out_path

    if ctype == "grouped_bar":
        items = spec.get("items") or []
        series = spec.get("series") or [
            {"key": "a", "label": "指标A", "color": "#059669"},
            {"key": "b", "label": "指标B", "color": "#0071e3"},
        ]
        fig, ax = plt.subplots(figsize=(7.4, 3.6), dpi=300)
        fig.patch.set_facecolor("white")
        if items:
            labels = [it.get("short_label") or it.get("label", "")[:8] for it in items]
            x = np.arange(len(labels))
            width = 0.34
            a_vals = [float(it.get(series[0]["key"]) or 0) for it in items]
            b_vals = [float(it.get(series[1]["key"]) or 0) for it in items]
            b1 = ax.bar(x - width / 2, a_vals, width, label=series[0]["label"], color=series[0]["color"], alpha=0.88)
            b2 = ax.bar(x + width / 2, b_vals, width, label=series[1]["label"], color=series[1]["color"], alpha=0.88)
            _style_axis(ax)
            ax.set_xticks(x)
            ax.set_xticklabels(labels, fontsize=8.2, color="#1E293B")
            ymax = max(float(spec.get("max") or 100.0), *(a_vals + b_vals + [10.0])) * 1.15
            ax.set_ylim(0, ymax)
            if unit:
                ax.set_ylabel(unit, fontsize=9, color="#334155")
            for bars in (b1, b2):
                for bar in bars:
                    h = bar.get_height()
                    ax.annotate(
                        f"{h:g}{unit}",
                        xy=(bar.get_x() + bar.get_width() / 2, h),
                        xytext=(0, 3),
                        textcoords="offset points",
                        ha="center",
                        va="bottom",
                        fontsize=7.4,
                        color="#334155",
                    )
            # 如有统一考核线（例如供应商 95% / 90%）绘参考虚线
            t_a_set = {it.get("target_a") for it in items if it.get("target_a") is not None}
            if len(t_a_set) == 1:
                ta = float(next(iter(t_a_set)))
                ax.axhline(ta, color="#dc2626", linestyle="--", linewidth=1.1, alpha=0.8, label=f"考核线 {ta:g}{unit}")
            ax.legend(loc="upper right", frameon=False, fontsize=8, ncol=3)
        else:
            ax.text(0.5, 0.5, "暂无数据", ha="center", va="center", fontsize=11, color=COLOR_SLATE)
            ax.axis("off")
        ax.set_title(f"{title}\n{subtitle}" if subtitle else title, fontsize=10.2, fontweight="bold", color="#0F172A", pad=10)
        fig.tight_layout()
        fig.savefig(out_path, dpi=300, facecolor="white")
        plt.close(fig)
        return out_path

    if ctype == "line":
        rows = spec.get("data") or []
        series = spec.get("series") or []
        fig, ax = plt.subplots(figsize=(7.2, 3.4), dpi=300)
        fig.patch.set_facecolor("white")
        if rows and series:
            labels = [f"{r.get('label', '')}{'预测' if r.get('_forecast') else ''}" for r in rows]
            x = np.arange(len(labels))
            _style_axis(ax)
            max_v = 10.0
            for s in series:
                key = s["key"]
                color = s.get("color") or "#0071e3"
                ys = [float(r.get(key) or 0) for r in rows]
                max_v = max(max_v, *ys)
                solid_idx = [i for i, r in enumerate(rows) if not r.get("_forecast")]
                fcast_idx = [i for i, r in enumerate(rows) if r.get("_forecast")]
                if solid_idx:
                    sx = [x[i] for i in solid_idx]
                    sy = [ys[i] for i in solid_idx]
                    ax.plot(sx, sy, color=color, marker="o", linewidth=2.1, markersize=5.2, label=s["label"])
                    if s.get("area") and len(sx) >= 2:
                        ax.fill_between(sx, sy, float(spec.get("y_min") or 0), color=color, alpha=0.09)
                if solid_idx and fcast_idx:
                    fx = [x[solid_idx[-1]], *[x[i] for i in fcast_idx]]
                    fy = [ys[solid_idx[-1]], *[ys[i] for i in fcast_idx]]
                    ax.plot(fx, fy, color=color, marker="o", mfc="white", linestyle="--", linewidth=1.8, markersize=5.2)
                # 标注末点数值
                ax.annotate(
                    f"{ys[-1]:g}{unit}",
                    xy=(x[-1], ys[-1]),
                    xytext=(5, 4),
                    textcoords="offset points",
                    fontsize=7.8,
                    fontweight="bold",
                    color=color,
                )
            ax.set_xticks(x)
            ax.set_xticklabels(labels, fontsize=8.8, color="#1E293B")
            y_min = float(spec["y_min"]) if spec.get("y_min") is not None else 0.0
            y_max = float(spec["y_max"]) if spec.get("y_max") is not None else max_v * 1.22
            ax.set_ylim(y_min, max(y_min + 10.0, y_max))
            ax.legend(loc="upper left", frameon=False, fontsize=8, ncol=min(4, len(series)))
        else:
            ax.text(0.5, 0.5, "暂无趋势数据", ha="center", va="center", fontsize=11, color=COLOR_SLATE)
            ax.axis("off")
        ax.set_title(f"{title}\n{subtitle}" if subtitle else title, fontsize=10.2, fontweight="bold", color="#0F172A", pad=10)
        fig.tight_layout()
        fig.savefig(out_path, dpi=300, facecolor="white")
        plt.close(fig)
        return out_path

    # stack：水平百分比堆叠构成对比图
    groups = spec.get("groups") or []
    fig, ax = plt.subplots(figsize=(7.2, max(2.6, 1.35 + len(groups) * 0.9)), dpi=300)
    fig.patch.set_facecolor("white")
    if groups:
        y = np.arange(len(groups))
        for g_idx, g in enumerate(reversed(groups)):
            segs = [s for s in (g.get("segments") or []) if float(s.get("value") or 0) > 0]
            total = sum(float(s.get("value") or 0) for s in segs) or 1.0
            left = 0.0
            for s in segs:
                val = float(s.get("value") or 0)
                pct = val / total * 100.0
                ax.barh(g_idx, pct, left=left, height=0.46, color=s.get("color") or "#0071e3", edgecolor="white", linewidth=1.2)
                if pct >= 12:
                    ax.text(
                        left + pct / 2,
                        g_idx,
                        f"{s['label']}\n{int(val) if val.is_integer() else val}{s.get('unit', '')} ({pct:.0f}%)",
                        ha="center",
                        va="center",
                        fontsize=7.6,
                        color="white",
                        fontweight="bold",
                    )
                left += pct
        ax.set_yticks(y)
        ax.set_yticklabels([g.get("label", "") for g in reversed(groups)], fontsize=9, color="#1E293B")
        ax.set_xlim(0, 100)
        ax.set_xlabel("构成占比（%）", fontsize=8.5, color="#475569")
        ax.spines["top"].set_visible(False)
        ax.spines["right"].set_visible(False)
        ax.spines["left"].set_color("#CBD5E1")
        ax.spines["bottom"].set_color("#CBD5E1")
    else:
        ax.text(0.5, 0.5, "暂无构成数据", ha="center", va="center", fontsize=11, color=COLOR_SLATE)
        ax.axis("off")
    ax.set_title(f"{title}\n{subtitle}" if subtitle else title, fontsize=10.2, fontweight="bold", color="#0F172A", pad=10)
    fig.tight_layout()
    fig.savefig(out_path, dpi=300, facecolor="white")
    plt.close(fig)
    return out_path
