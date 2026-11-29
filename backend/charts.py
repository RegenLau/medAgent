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
