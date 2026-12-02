"""300 DPI 中文高清图表生成模块（供红头 Word 报告嵌入与前端预览共用）。"""

from __future__ import annotations

import logging
import re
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
    "query_supply_shortage": "shortage",
    "query_inventory_forecast": "inventory",
    "query_prescription_demand": "demand",
    "check_surplus_matching": "inventory",
    "get_locked_monthly_facts": "monthly",
}

_SKILL_TO_THEME = {
    "syndrome-warning-report": "syndrome",
    "essential-drug-report": "essential",
    "delivery-performance-report": "delivery",
    "catalog-governance-check": "catalog",
    "prescription-audit-check": "audit",
    "usage-anomaly-report": "usage",
    "restock-dispatch": "inventory",
    "monthly-redhead-report": "monthly",
}

CONCLUSION_HEADING_KEYWORDS: tuple[str, ...] = (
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
)

OVERVIEW_HEADING_KEYWORDS: tuple[str, ...] = (
    "总体",
    "总览",
    "概况",
    "核心结论",
    "摘要",
    "概述",
)

CHART_ANCHOR_REGISTRY: dict[str, dict[str, Any]] = {
    "syndrome_yoy_bar": {
        "heading_keywords": ["分级预警总表", "症候群监测", "预警总表", "监测与分级", "五大症候群监测", "症候群同比"],
        "body_keywords": ["发热呼吸道", "腹泻", "发热伴出疹", "脑炎脑膜炎", "当期哨点药量", "预警等级"],
        "avoid_keywords": ["重点适应症", "区域分化"],
        "allow_overview": False,
        "preferred_order": 1,
    },
    "syndrome_indication_bar": {
        "heading_keywords": ["重点适应症", "适应症用药", "基层诊断", "诊断辅助核验", "诊断偏离", "退烧", "抗病毒", "止泻"],
        "body_keywords": ["退烧药", "抗病毒药", "止泻药", "笼统", "磷酸奥司他韦", "蒙脱石散", "牵头院"],
        "avoid_keywords": ["区域分化"],
        "allow_overview": False,
        "preferred_order": 2,
    },
    "syndrome_trend_line": {
        "heading_keywords": ["近三月走势", "走势预测", "区域分化", "趋势预测", "下月预测", "近三个月", "走势", "趋势"],
        "body_keywords": ["2026-09", "2026-10", "2026-11", "下月", "预测", "峰期"],
        "avoid_keywords": ["重点适应症"],
        "allow_overview": False,
        "preferred_order": 3,
    },
    "essential_hosp_compare": {
        "heading_keywords": ["分医疗机构", "达标考核", "各医疗机构", "各级别", "各级医院", "医疗机构基本药物"],
        "body_keywords": ["配备率", "考核结论", "三级", "二级", "基层", "达标"],
        "avoid_keywords": ["非基本药物", "非基药"],
        "allow_overview": False,
        "preferred_order": 1,
    },
    "essential_trend_line": {
        "heading_keywords": ["近三月走势", "近三个月", "药理大类", "使用结构", "纵向变化", "走势", "趋势"],
        "body_keywords": ["2026-09", "2026-10", "2026-11", "基药数量占比", "基药金额占比"],
        "avoid_keywords": ["非基本药物", "非基药"],
        "allow_overview": False,
        "preferred_order": 2,
    },
    "essential_top_non_ess": {
        "heading_keywords": ["非基本药物", "非基药", "高额/高频", "高频使用", "使用清单", "替代建议"],
        "body_keywords": ["非基药", "使用金额", "小儿豉翘", "孟鲁司特", "连花清瘟"],
        "avoid_keywords": ["达标考核"],
        "allow_overview": False,
        "preferred_order": 3,
    },
    "delivery_company_compare": {
        "heading_keywords": ["配送企业", "横向排名", "考核评级", "企业排名", "重点督办供应商", "供应商监测"],
        "body_keywords": ["配送完成率", "按期及时率", "平均时效", "重点督办", "考核评级"],
        "avoid_keywords": ["区域横向对比", "近三月"],
        "allow_overview": False,
        "preferred_order": 1,
    },
    "delivery_region_compare": {
        "heading_keywords": ["区域横向对比", "区域对比", "各区域", "按市州", "市州对比", "区县对比"],
        "body_keywords": ["恩施州", "咸宁市", "缺配单数", "区域/机构", "市州"],
        "avoid_keywords": ["近三月纵向走势", "配送企业横向排名"],
        "allow_overview": False,
        "preferred_order": 2,
    },
    "delivery_trend_line": {
        "heading_keywords": ["近三月纵向走势", "近三月纵向变化", "纵向走势", "近三月", "纵向变化", "走势", "趋势"],
        "body_keywords": ["2026-09", "2026-10", "2026-11", "计划总量", "实际配送量"],
        "avoid_keywords": ["区域横向对比", "配送企业横向排名"],
        "allow_overview": False,
        "preferred_order": 3,
    },
    "catalog_org_progress": {
        "heading_keywords": ["分机构", "目录治理达标", "各医疗机构", "达标情况", "清洗标注率", "治理进展"],
        "body_keywords": ["清洗率", "目录总数", "已清洗标注", "医院", "卫生院"],
        "avoid_keywords": ["典型脏数据", "脏数据"],
        "allow_overview": False,
        "preferred_order": 1,
    },
    "catalog_issue_dist": {
        "heading_keywords": ["典型脏数据", "脏数据", "异常类型", "问题类型", "清洗对照", "异常目录"],
        "body_keywords": ["假医保码", "规格", "商品名混填", "重复建档", "缺失警示"],
        "avoid_keywords": ["分机构"],
        "allow_overview": False,
        "preferred_order": 2,
    },
    "audit_dual_stack": {
        "heading_keywords": ["双轨处方抽查总览", "抽查总览", "双轨抽查总览", "典型问题处方", "双轨抽查样本"],
        "body_keywords": ["说明书核查", "省级规则", "禁用", "重度", "警示", "命中轨道"],
        "avoid_keywords": ["自定义审核规则库"],
        "allow_overview": True,
        "preferred_order": 1,
    },
    "audit_rule_hits": {
        "heading_keywords": ["自定义审核规则库", "规则库命中", "命中统计", "省级规则", "规则命中", "高风险处方"],
        "body_keywords": ["规则编号", "拦截等级", "本期命中", "HB1-", "命中例数"],
        "avoid_keywords": ["抽查总览"],
        "allow_overview": False,
        "preferred_order": 2,
    },
    "usage_cat_yoy": {
        "heading_keywords": ["药理分类", "药理大类", "同环比异动监测表", "异动监测表", "分类汇总"],
        "body_keywords": ["说明书药理大类", "同比", "环比", "异动等级", "呼吸系统"],
        "avoid_keywords": ["重点飙升品规", "区域分化"],
        "allow_overview": False,
        "preferred_order": 1,
    },
    "usage_surge_drugs": {
        "heading_keywords": ["重点飙升品规", "飙升品规", "单品异动", "临床解读", "核心异动"],
        "body_keywords": ["药品及规格", "可撑天数", "儿童占比", "说明书核心适应症"],
        "avoid_keywords": ["药理分类", "区域分化"],
        "allow_overview": False,
        "preferred_order": 2,
    },
    "usage_trend_line": {
        "heading_keywords": ["区域分化", "下月用量预测", "用量预测", "趋势预测", "近三个月", "近三月", "趋势", "走势"],
        "body_keywords": ["2026-09", "2026-10", "2026-11", "下月", "预测"],
        "avoid_keywords": ["重点飙升品规"],
        "allow_overview": False,
        "preferred_order": 3,
    },
    "inventory_pres_trend": {
        "heading_keywords": ["总体情况", "总体概况", "门急诊", "处方消耗", "近三月", "用药趋势", "需求变化", "趋势", "走势"],
        "body_keywords": ["门急诊", "儿童用药", "发药量", "2026-09", "2026-10", "2026-11"],
        "avoid_keywords": ["断货高危", "冷链", "跨院"],
        "allow_overview": True,
        "preferred_order": 1,
    },
    "demand_category_bar": {
        "heading_keywords": ["治疗领域", "药理大类", "处方消耗分布", "消耗分布", "类别分布", "供需分析"],
        "body_keywords": ["抗感染", "呼吸系统", "肌肉骨骼", "治疗领域", "处方量"],
        "avoid_keywords": ["断货高危", "余缺撮合"],
        "allow_overview": False,
        "preferred_order": 2,
    },
    "demand_age_stack": {
        "heading_keywords": ["重点人群", "人群分布", "人群结构", "儿童", "老年", "供需分析"],
        "body_keywords": ["儿童", "成人", "老年", "占比", "去标识化"],
        "avoid_keywords": ["断货高危", "余缺撮合"],
        "allow_overview": False,
        "preferred_order": 3,
    },
    "inventory_restock_bar": {
        "heading_keywords": ["断货高危", "高危品规", "14天", "14 天", "断货预警", "建议备药", "备药测算", "库存预警清单", "库存告急"],
        "body_keywords": ["预计可撑", "建议备药量", "零库存", "安全阈值", "补货"],
        "avoid_keywords": ["冷链", "总体情况"],
        "allow_overview": False,
        "preferred_order": 4,
    },
    "shortage_trend_line": {
        "heading_keywords": ["缺药趋势", "近三月", "登记来源", "总体", "概况", "趋势", "闭环"],
        "body_keywords": ["2026-09", "2026-10", "2026-11", "缺药登记", "满足率"],
        "avoid_keywords": ["高频缺药"],
        "allow_overview": True,
        "preferred_order": 1,
    },
    "shortage_items_bar": {
        "heading_keywords": ["高频缺药", "缺药品规", "品规明细", "品规分布", "缺药清单", "待处理"],
        "body_keywords": ["布洛芬", "孟鲁司特", "登记", "未满足", "已满足"],
        "avoid_keywords": ["趋势"],
        "allow_overview": False,
        "preferred_order": 2,
    },
}


def hydrate_report_charts_anchors(specs: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """确保每张图表规格均携带标准正文锚点元数据（兼容历史已持久化图表）。"""
    out: list[dict[str, Any]] = []
    for idx, spec in enumerate(specs or [], start=1):
        if not isinstance(spec, dict):
            continue
        item = dict(spec)
        cid = str(item.get("id") or "")
        reg = CHART_ANCHOR_REGISTRY.get(cid)
        if not isinstance(item.get("anchor"), dict) or not item["anchor"].get("heading_keywords"):
            if reg:
                item["anchor"] = {
                    "heading_keywords": list(reg["heading_keywords"]),
                    "body_keywords": list(reg["body_keywords"]),
                    "avoid_keywords": list(reg["avoid_keywords"]),
                    "allow_overview": bool(reg["allow_overview"]),
                    "preferred_order": int(reg["preferred_order"]),
                }
            else:
                item["anchor"] = {
                    "heading_keywords": [str(item.get("title") or "")[:8]] if item.get("title") else [],
                    "body_keywords": [],
                    "avoid_keywords": [],
                    "allow_overview": False,
                    "preferred_order": idx,
                }
        out.append(item)
    return out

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
            if any(k in q for k in ("处方消耗", "人群占比", "儿童、老年", "门急诊处方", "治疗领域")):
                _add("demand")
            if any(k in q for k in ("处方", "审方", "双轨", "规则")) and "demand" not in themes:
                _add("audit")
            if any(k in q for k in ("用量异动", "药理分类", "同比", "环比")):
                _add("usage")
            if any(k in q for k in ("月报", "月度分析报告", "月度报告")):
                _add("monthly")
            if any(k in q for k in ("缺药登记", "高频缺药", "待处理缺药", "缺药来源")):
                _add("shortage")
            if any(k in q for k in ("库存", "备药", "缺药", "断货", "调剂", "余缺", "冷链")) and "monthly" not in themes:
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
    by_region = data.get("by_region") or []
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

    if len(by_region) >= 2:
        charts_out.append(
            {
                "id": "delivery_region_compare",
                "type": "grouped_bar",
                "title": f"各{data.get('region_level') or '区域'}配送完成率与按期及时率对比",
                "subtitle": "95% 优秀线 / 90% 及时线",
                "unit": "%",
                "max": 100,
                "series": [
                    {"key": "a", "label": "配送完成率", "color": "#0071e3"},
                    {"key": "b", "label": "按期及时率", "color": "#059669"},
                ],
                "items": [
                    {
                        "label": r["region_name"],
                        "short_label": _short_hosp_name(r["region_name"]),
                        "sub": f"计划 {r.get('order_count', 0)} 单 · 均耗 {r.get('avg_delivery_hours', 0)}h · 缺配 {r.get('shortfall_orders', 0)} 单",
                        "a": float(r.get("completion_rate") or 0),
                        "b": float(r.get("on_time_rate") or 0),
                        "target_a": 95.0,
                        "target_b": 90.0,
                    }
                    for r in by_region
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

    trend = data.get("monthly_trend") or []
    if trend:
        top_cats = list((trend[-1].get("by_top_category") or {}).keys())[:4]
        palette = ["#dc2626", "#0071e3", "#d97706", "#059669"]
        if top_cats:
            series = [
                {"key": f"c{idx}", "label": cat_name, "color": palette[idx % len(palette)], "area": idx == 0}
                for idx, cat_name in enumerate(top_cats)
            ]
            t_rows = []
            for row in trend:
                cat_map = row.get("by_top_category") or {}
                item: dict[str, Any] = {"label": row["month"]}
                for idx, cat_name in enumerate(top_cats):
                    item[f"c{idx}"] = int(round(float(cat_map.get(cat_name) or 0)))
                t_rows.append(item)
            charts_out.append(
                {
                    "id": "usage_trend_line",
                    "type": "line",
                    "title": "近三月重点药理大类消耗走势",
                    "subtitle": "门急诊处方发药量（包装单位）",
                    "unit": "",
                    "y_min": 0,
                    "y_max": None,
                    "series": series,
                    "data": t_rows,
                }
            )
    return charts_out


def _charts_for_demand(scope: str, month: str, facts: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    from . import analytics

    f = facts or analytics.build_monthly_facts(scope, month)
    cats = (f.get("pres_by_category") or [])[:6]
    ages = f.get("pres_by_age") or []
    pres_trend = f.get("monthly_pres_trend") or []
    charts_out: list[dict[str, Any]] = []

    if cats:
        max_qty = max(10.0, *(float(c.get("disp_qty") or 0) for c in cats))
        charts_out.append(
            {
                "id": "demand_category_bar",
                "type": "bar",
                "title": "按药品治疗领域处方消耗分布",
                "subtitle": f"{month} 单归属药理大类发药包装量",
                "unit": "",
                "max": round(max_qty * 1.1, 1),
                "items": [
                    {
                        "label": c["category_l1"],
                        "value": int(round(float(c.get("disp_qty") or 0))),
                        "display": f"{int(round(float(c.get('disp_qty') or 0)))}",
                        "sub": f"处方 {c.get('pres_count', 0)} 张",
                        "tone": "red" if idx == 0 else "blue",
                        "color": "#dc2626" if idx == 0 else "#0071e3",
                    }
                    for idx, c in enumerate(cats)
                ],
            }
        )

    if ages:
        age_palette = {"儿童": "#dc2626", "老年": "#d97706", "成人": "#0071e3"}
        charts_out.append(
            {
                "id": "demand_age_stack",
                "type": "stack",
                "title": "门急诊重点人群用药结构（去标识化）",
                "subtitle": f"{month} 按儿童 / 成人 / 老年发药包装构成",
                "groups": [
                    {
                        "label": "按人群发药构成",
                        "segments": [
                            {
                                "key": a["age_group"],
                                "label": a["age_group"],
                                "value": int(round(float(a.get("disp_qty") or 0))),
                                "unit": "",
                                "color": age_palette.get(a["age_group"], "#64748b"),
                            }
                            for a in ages
                        ],
                    }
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


def _charts_for_shortage(scope: str, month: str, facts: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    from . import analytics

    f = facts or analytics.build_monthly_facts(scope, month)
    items = (f.get("shortage_items") or [])[:6]
    s_trend = f.get("monthly_shortage_trend") or []
    charts_out: list[dict[str, Any]] = []

    if s_trend:
        charts_out.append(
            {
                "id": "shortage_trend_line",
                "type": "line",
                "title": "近三月患者缺药登记与满足走势",
                "subtitle": "患者缺药闭环登记笔数与已满足笔数",
                "unit": "笔",
                "y_min": 0,
                "y_max": None,
                "series": [
                    {"key": "registered", "label": "新增缺药登记", "color": "#dc2626", "area": True},
                    {"key": "resolved", "label": "已满足闭环", "color": "#059669"},
                ],
                "data": [
                    {
                        "label": row["month"],
                        "registered": int(row.get("registered") or 0),
                        "resolved": int(row.get("resolved") or 0),
                    }
                    for row in s_trend
                ],
            }
        )

    if items:
        max_reg = max(1, *(int(it.get("registered") or 0) for it in items))
        charts_out.append(
            {
                "id": "shortage_items_bar",
                "type": "bar",
                "title": "本期高频患者缺药品规排行",
                "subtitle": f"{month} 按患者登记笔数排序",
                "unit": "笔",
                "max": max_reg,
                "items": [
                    {
                        "label": f"{it['common_name']}（{it.get('spec', '')}）",
                        "short_label": it["common_name"],
                        "value": int(it.get("registered") or 0),
                        "display": f"{int(it.get('registered') or 0)} 笔",
                        "sub": f"待处理 {it.get('pending', 0)} 笔 · 已满足 {it.get('resolved', 0)} 笔",
                        "tone": "red" if int(it.get("pending") or 0) > 0 else "green",
                        "color": "#dc2626" if int(it.get("pending") or 0) > 0 else "#059669",
                    }
                    for it in items
                ],
            }
        )
    return charts_out


def _charts_for_monthly(scope: str, month: str, facts: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    from . import analytics

    f = facts or analytics.build_monthly_facts(scope, month)
    inv_charts = _charts_for_inventory(scope, month, facts=f)
    demand_charts = _charts_for_demand(scope, month, facts=f)
    by_id = {c["id"]: c for c in [*inv_charts, *demand_charts]}
    ordered_ids = ("inventory_pres_trend", "demand_category_bar", "demand_age_stack", "inventory_restock_bar")
    return [by_id[cid] for cid in ordered_ids if cid in by_id]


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
        "demand": lambda: _charts_for_demand(scope, month, facts=facts),
        "shortage": lambda: _charts_for_shortage(scope, month, facts=facts),
        "monthly": lambda: _charts_for_monthly(scope, month, facts=facts),
    }

    if len(themes) == 1:
        try:
            return hydrate_report_charts_anchors(builders[themes[0]]())
        except Exception:
            return []

    combined: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for theme_id in themes[:4]:
        try:
            sub = builders[theme_id]()
        except Exception:
            sub = []
        if sub:
            first = dict(sub[0])
            if first["id"] not in seen_ids:
                seen_ids.add(first["id"])
                combined.append(first)
    return hydrate_report_charts_anchors(combined)


_ATX_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*$")
_HR_LINE_RE = re.compile(r"^[-*_]{3,}\s*$")
_CN_SECTION_LINE_RE = re.compile(r"^(?:\*\*)?([一二三四五六七八九十]+、[^。！？:\n]{1,36})(?:\*\*)?")
_FOOTER_CUE_RE = re.compile(r"(数据来源|合规提示|统计口径|附注|免责说明)")


def _strip_heading_markup(text: str) -> str:
    s = re.sub(r"\*\*(.*?)\*\*", r"\1", str(text or ""))
    s = re.sub(r"`([^`]+)`", r"\1", s)
    return s.strip()


def _clean_body_len(body: str) -> int:
    stripped = re.sub(r"[|\s:>\-*`#]", "", str(body or ""))
    return len(stripped)


def parse_markdown_sections(md_text: str) -> list[dict[str, Any]]:
    """将报告 Markdown 按标题与尾注切分为结构化章节列表（保留精确字符偏移，供前端流式与 Word 同源排图）。"""
    text = str(md_text or "")
    if not text:
        return []

    lines: list[tuple[int, int, str]] = []
    pos = 0
    total = len(text)
    while pos < total:
        nl = text.find("\n", pos)
        line_end = total if nl == -1 else nl + 1
        raw_line = text[pos : (total if nl == -1 else nl)].rstrip("\r")
        lines.append((pos, line_end, raw_line))
        pos = line_end

    boundaries: list[dict[str, Any]] = []
    in_fence = False
    fence_char = ""
    has_sub_atx = False

    for idx, (l_start, l_end, raw_line) in enumerate(lines):
        trimmed = raw_line.strip()
        if trimmed.startswith("```") or trimmed.startswith("~~~"):
            ch = trimmed[0]
            if not in_fence:
                in_fence = True
                fence_char = ch
            elif ch == fence_char:
                in_fence = False
                fence_char = ""
            continue
        if in_fence:
            continue

        m = _ATX_HEADING_RE.match(trimmed)
        if m:
            lvl = len(m.group(1))
            if lvl >= 2:
                has_sub_atx = True
            boundaries.append(
                {
                    "line_idx": idx,
                    "start_offset": l_start,
                    "heading_end_offset": l_end,
                    "level": lvl,
                    "heading": _strip_heading_markup(m.group(2)),
                    "is_footer": False,
                }
            )
            continue

        if _HR_LINE_RE.match(trimmed):
            rest = text[l_end:]
            has_later_atx = bool(re.search(r"(?m)^#{1,6}\s+\S", rest))
            if not has_later_atx and _FOOTER_CUE_RE.search(rest):
                boundaries.append(
                    {
                        "line_idx": idx,
                        "start_offset": l_start,
                        "heading_end_offset": l_end,
                        "level": 0,
                        "heading": "",
                        "is_footer": True,
                    }
                )

    if not has_sub_atx:
        cn_bounds: list[dict[str, Any]] = []
        in_fence = False
        fence_char = ""
        for idx, (l_start, l_end, raw_line) in enumerate(lines):
            trimmed = raw_line.strip()
            if trimmed.startswith("```") or trimmed.startswith("~~~"):
                ch = trimmed[0]
                if not in_fence:
                    in_fence = True
                    fence_char = ch
                elif ch == fence_char:
                    in_fence = False
                    fence_char = ""
                continue
            if in_fence:
                continue
            mc = _CN_SECTION_LINE_RE.match(trimmed)
            if mc:
                cn_bounds.append(
                    {
                        "line_idx": idx,
                        "start_offset": l_start,
                        "heading_end_offset": l_start,
                        "level": 2,
                        "heading": _strip_heading_markup(mc.group(1)),
                        "is_footer": False,
                    }
                )
        if cn_bounds:
            existing_starts = {b["start_offset"] for b in boundaries}
            for cb in cn_bounds:
                if cb["start_offset"] not in existing_starts:
                    boundaries.append(cb)
            boundaries.sort(key=lambda b: b["start_offset"])

    if not boundaries:
        return [
            {
                "index": 0,
                "start_offset": 0,
                "end_offset": total,
                "level": 0,
                "heading": "",
                "parent_heading": "",
                "body": text,
                "raw": text,
                "has_content": _clean_body_len(text) >= 4,
                "is_title_only": False,
                "is_footer": False,
                "is_container": False,
                "is_conclusion": False,
                "is_overview": False,
                "is_closed": False,
            }
        ]

    raw_sections: list[dict[str, Any]] = []
    if boundaries[0]["start_offset"] > 0:
        pre_raw = text[: boundaries[0]["start_offset"]]
        if pre_raw.strip():
            raw_sections.append(
                {
                    "start_offset": 0,
                    "end_offset": boundaries[0]["start_offset"],
                    "level": 0,
                    "heading": "",
                    "body": pre_raw,
                    "raw": pre_raw,
                    "is_footer": False,
                }
            )

    for b_idx, b in enumerate(boundaries):
        end_off = boundaries[b_idx + 1]["start_offset"] if b_idx + 1 < len(boundaries) else total
        raw_slice = text[b["start_offset"] : end_off]
        body_slice = text[b["heading_end_offset"] : end_off]
        raw_sections.append(
            {
                "start_offset": b["start_offset"],
                "end_offset": end_off,
                "level": b["level"],
                "heading": b["heading"],
                "body": body_slice,
                "raw": raw_slice,
                "is_footer": b["is_footer"],
            }
        )

    has_level2_plus = any(s["level"] >= 2 for s in raw_sections)
    sections: list[dict[str, Any]] = []
    heading_stack: list[tuple[int, str]] = []

    for idx, sec in enumerate(raw_sections):
        lvl = sec["level"]
        heading = sec["heading"]
        body = sec["body"]
        body_len = _clean_body_len(body)
        has_table = bool(re.search(r"(?m)^\s*\|.+\|\s*$", body))

        parent_heading = ""
        if lvl > 0:
            while heading_stack and heading_stack[-1][0] >= lvl:
                heading_stack.pop()
            if heading_stack:
                parent_heading = heading_stack[-1][1]
            heading_stack.append((lvl, heading))

        is_footer = bool(sec["is_footer"]) or (
            bool(heading) and any(k in heading for k in ("附注", "数据来源", "合规提示"))
        )
        is_title_only = False
        if idx == 0 and has_level2_plus and not has_table:
            if lvl == 1 and body_len < 260:
                is_title_only = True
            elif lvl == 0 and body_len < 160:
                is_title_only = True

        next_lvl = raw_sections[idx + 1]["level"] if idx + 1 < len(raw_sections) else 0
        is_container = bool(lvl > 0 and next_lvl > lvl and not has_table and body_len < 40)
        is_conclusion = bool(heading) and any(k in heading for k in CONCLUSION_HEADING_KEYWORDS)
        is_overview = bool(heading) and any(k in heading for k in OVERVIEW_HEADING_KEYWORDS)

        sections.append(
            {
                "index": idx,
                "start_offset": sec["start_offset"],
                "end_offset": sec["end_offset"],
                "level": lvl,
                "heading": heading,
                "parent_heading": parent_heading,
                "body": body,
                "raw": sec["raw"],
                "has_content": body_len >= 4 or (lvl == 2 and len(heading) >= 4 and len(raw_sections) == 1),
                "is_title_only": is_title_only,
                "is_footer": is_footer,
                "is_container": is_container,
                "is_conclusion": is_conclusion,
                "is_overview": is_overview,
                "is_closed": idx + 1 < len(raw_sections),
            }
        )
    return sections


def score_chart_for_section(chart: dict[str, Any], section: dict[str, Any]) -> dict[str, int]:
    """计算单张图表与某章节的语义匹配分（供 Python Word 排版与前端流式内联插图共用）。"""
    anchor = chart.get("anchor") or {}
    heading = str(section.get("heading") or "")
    parent_heading = str(section.get("parent_heading") or "")
    body = str(section.get("body") or "")

    heading_score = 0
    heading_kws = anchor.get("heading_keywords") or []
    for kw in heading_kws:
        if kw and kw in heading:
            heading_score += 18 + (8 if len(kw) >= 4 else 0)

    if heading_score == 0 and parent_heading:
        for kw in heading_kws:
            if kw and kw in parent_heading:
                heading_score += 6

    if not heading_kws and heading:
        title = str(chart.get("title") or "")
        for token in re.findall(r"[\u4e00-\u9fff]{2,4}", title):
            if token in heading:
                heading_score += 8

    raw_body = 0
    for kw in anchor.get("body_keywords") or []:
        if kw and kw in body:
            raw_body += 3
    body_score = min(12, raw_body)

    penalty = 0
    if section.get("is_conclusion"):
        penalty += 40
    for akw in anchor.get("avoid_keywords") or []:
        if akw and akw in heading:
            penalty += 25
    if section.get("is_overview") and not anchor.get("allow_overview"):
        penalty += 14

    return {
        "total": heading_score + body_score - penalty,
        "heading_score": heading_score,
        "body_score": body_score,
        "penalty": penalty,
    }


def plan_chart_placements(md_text: str, chart_specs: list[dict[str, Any]] | None) -> dict[str, Any]:
    """确定性规划每张图表应紧贴在报告哪一章节下方，返回按章节归属及从上到下顺排的图号。"""
    hydrated = hydrate_report_charts_anchors(chart_specs)
    sections = parse_markdown_sections(md_text)
    if not hydrated or not sections:
        return {"sections": sections, "placements": {}, "ordered_charts": []}

    eligible = [
        s
        for s in sections
        if not s["is_title_only"] and not s["is_container"] and not s["is_footer"] and s["has_content"]
    ]
    if not eligible:
        eligible = [s for s in sections if not s["is_footer"]] or sections

    non_conclusion = [s for s in eligible if not s["is_conclusion"]]
    fallback_section = non_conclusion[-1] if non_conclusion else eligible[-1]

    indexed_charts = list(enumerate(hydrated))
    indexed_charts.sort(
        key=lambda pair: (
            int((pair[1].get("anchor") or {}).get("preferred_order", 99)),
            pair[0],
        )
    )

    placements: dict[int, list[dict[str, Any]]] = {}
    assigned_sec_counts: dict[int, int] = {}

    for _orig_idx, chart in indexed_charts:
        best_sec_idx: int | None = None
        best_rank: tuple[int, int, int] | None = None

        for sec in eligible:
            sc = score_chart_for_section(chart, sec)
            total = sc["total"]
            heading_sc = sc["heading_score"]
            # 非高置信匹配时轻微避开已有图表的章节，避免无谓堆叠
            crowd_adj = 0 if heading_sc >= 18 else -4 * assigned_sec_counts.get(sec["index"], 0)
            eff_score = total + crowd_adj
            if eff_score <= 0:
                continue
            rank = (eff_score, heading_sc, -sec["index"])
            if best_rank is None or rank > best_rank:
                best_rank = rank
                best_sec_idx = sec["index"]

        target_idx = best_sec_idx if best_sec_idx is not None else fallback_section["index"]
        placements.setdefault(target_idx, []).append(chart)
        assigned_sec_counts[target_idx] = assigned_sec_counts.get(target_idx, 0) + 1

    ordered_charts: list[dict[str, Any]] = []
    fig_no = 1
    for sec in sections:
        sec_charts = placements.get(sec["index"])
        if not sec_charts:
            continue
        annotated: list[dict[str, Any]] = []
        for ch in sec_charts:
            item = {**ch, "figure_index": fig_no}
            annotated.append(item)
            ordered_charts.append(item)
            fig_no += 1
        placements[sec["index"]] = annotated

    return {
        "sections": sections,
        "placements": placements,
        "ordered_charts": ordered_charts,
    }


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
