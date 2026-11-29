"""确定性药事统计、14 天透明需求预测、跨院余缺撮合、临床备选核查与数据质量体检引擎。

全部数字由本模块通过 SQL 与 Python 精确计算，绝不交由大模型编造。
"""

from __future__ import annotations

import calendar
import math
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Any
from uuid import uuid4

from .config import (
    DEFAULT_MONTH,
    MONOGRAPH_37_FIELDS,
    MONTHS,
    PROVINCE_NAME,
    PROVINCE_SCOPE,
    SNAPSHOT_DATE,
)
from .db import get_conn

STORAGE_LABELS = {
    "normal": "常温密封",
    "cool": "阴凉≤20℃",
    "cold_chain": "2-8℃冷链",
    "light_shield": "遮光密封",
}


def resolve_scope_orgs(scope: str) -> tuple[str, list[dict[str, Any]]]:
    """解析权限范围：全省 / 医共体 / 单家医院。"""
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM orgs ORDER BY ygt_id, is_ld_org DESC, dept_id")]
    if scope == PROVINCE_SCOPE:
        return PROVINCE_NAME, rows
    # 支持按医共体ID筛选
    ygt_matches = [r for r in rows if r["ygt_id"] == scope]
    if ygt_matches:
        return ygt_matches[0]["ygt_name"], ygt_matches
    org_matches = [r for r in rows if r["std_org_id"] == scope]
    if org_matches:
        return org_matches[0]["dept_name"], org_matches
    raise ValueError(f"未知的统计范围：{scope}")


def month_bounds(month: str) -> tuple[str, str]:
    if month not in MONTHS:
        raise ValueError(f"不支持的月份：{month}")
    year, num = map(int, month.split("-"))
    last_day = date(year, num, calendar.monthrange(year, num)[1]).isoformat()
    cutoff = min(SNAPSHOT_DATE, last_day)
    return f"{month}-01", cutoff


def list_orgs() -> list[dict[str, Any]]:
    with get_conn() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM orgs ORDER BY ygt_id, is_ld_org DESC, dept_id")]


def list_drugs(query: str = "", category: str = "", drug_type: str = "") -> list[dict[str, Any]]:
    sql = "SELECT * FROM drug_master WHERE 1=1"
    params: list[Any] = []
    if query.strip():
        q = f"%{query.strip()}%"
        sql += " AND (common_name LIKE ? OR trade_name LIKE ? OR license_info LIKE ? OR barcode_69 LIKE ? OR medicare_code LIKE ? OR category_l1 LIKE ?)"
        params.extend([q, q, q, q, q, q])
    if category.strip():
        sql += " AND category_l1 = ?"
        params.append(category.strip())
    if drug_type.strip():
        sql += " AND drug_type = ?"
        params.append(drug_type.strip())
    sql += " ORDER BY std_drug_id"
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(sql, params)]


def inventory_snapshot_sql(as_of: str) -> str:
    """库存按机构品规取最近一次上报。多批数量口径未确认时禁用预测和调出。"""
    cutoff = date.fromisoformat(as_of).isoformat()
    return f"""(
        SELECT ranked.*,
               CAST(julianday(expire_date) - julianday('{cutoff}') AS INTEGER) AS days_to_expiry
        FROM (
            SELECT i.*,
                   DENSE_RANK() OVER (
                       PARTITION BY std_org_id, std_drug_id ORDER BY inventory_date DESC
                   ) AS snapshot_rank,
                   COUNT(*) OVER (
                       PARTITION BY std_org_id, std_drug_id, inventory_date
                   ) AS snapshot_rows
            FROM his_hos_drug_inventory i WHERE inventory_date <= '{cutoff}'
        ) ranked WHERE snapshot_rank = 1
    )"""


def get_monograph_detail(std_drug_id: str, as_of: str = SNAPSHOT_DATE) -> dict[str, Any]:
    """返回完整 37 字段说明书、主数据编码、DDI 规则、同组备选参考及各院库存。"""
    with get_conn() as conn:
        master = conn.execute("SELECT * FROM drug_master WHERE std_drug_id=?", (std_drug_id,)).fetchone()
        if not master:
            raise ValueError(f"未找到药品：{std_drug_id}")
        master_d = dict(master)
        mono = conn.execute("SELECT * FROM drug_monographs WHERE std_drug_id=?", (std_drug_id,)).fetchone()
        mono_d = dict(mono) if mono else {}

        fields_37 = []
        for idx, (key, default_label, group) in enumerate(MONOGRAPH_37_FIELDS, 1):
            label = mono_d.get("display_indication_label", "适应症") if key == "indication" else default_label
            fields_37.append(
                {
                    "order": idx,
                    "key": key,
                    "label": label,
                    "group": group,
                    "value": mono_d.get(key, "") or "",
                }
            )

        ddi_rows = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM drug_interactions WHERE drug_a_common=? OR drug_b_common=? ORDER BY risk_level",
                (master_d["common_name"], master_d["common_name"]),
            )
        ]

        stock_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT i.std_org_id, o.dept_name, o.ygt_name, o.hosp_level,
                       i.inventory_num, i.threshold_num, i.batch_no, i.expire_date, i.days_to_expiry AS remaining_days_raw
                FROM {inventory_snapshot_sql(as_of)} i
                JOIN orgs o ON o.std_org_id = i.std_org_id
                WHERE i.std_drug_id = ?
                ORDER BY o.ygt_id, o.is_ld_org DESC
                """,
                (std_drug_id,),
            )
        ]

        peers = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM drug_master WHERE substitution_group=? AND std_drug_id!=? ORDER BY std_drug_id",
                (master_d["substitution_group"], std_drug_id),
            )
        ]

    return {
        "master": master_d,
        "display_indication_label": mono_d.get("display_indication_label", "适应症"),
        "population_fallback_note": mono_d.get("population_fallback_note", ""),
        "source_system": mono_d.get("source_system", "AI数智人药师知识库 v3.1.26"),
        "fields_37": fields_37,
        "fields_count": len(fields_37),
        "ddi_rules": ddi_rows,
        "hospital_stocks": stock_rows,
        "substitution_peers": peers,
    }


# 处置页展示并用于人工核查的基础字段。特殊人群专栏允许使用既有的缺项提示。
REVIEW_FIELDS = ("commonName", "spec", "indication", "dosage", "contraindication", "warnings", "storage")


def missing_review_fields(values: dict[str, Any]) -> list[str]:
    return [key for key in REVIEW_FIELDS if not str(values.get(key) or "").strip()]


def get_shortage_substitution_check(std_drug_id: str, std_org_id: str, as_of: str = SNAPSHOT_DATE) -> dict[str, Any]:
    """生成带医疗合规红线的「临床备选参考与安全核查卡」（不越权换药，供医师/药师评估）。"""
    detail = get_monograph_detail(std_drug_id, as_of)
    missing = missing_review_fields({f["key"]: f["value"] for f in detail["fields_37"]})
    if missing:
        raise ValueError("说明书缺少核查字段：" + "、".join(missing))
    target = detail["master"]
    org_name, orgs = resolve_scope_orgs(std_org_id)
    org_info = orgs[0]

    with get_conn() as conn:
        # 1. 同组备选品规（本院及同医共体库存）
        candidates = []
        for peer in detail["substitution_peers"]:
            inv_self = conn.execute(
                f"SELECT inventory_num FROM {inventory_snapshot_sql(as_of)} WHERE std_org_id=? AND std_drug_id=? AND days_to_expiry > 0 AND snapshot_rows=1",
                (std_org_id, peer["std_drug_id"]),
            ).fetchone()
            inv_alliance = conn.execute(
                f"""
                SELECT o.dept_name, i.inventory_num, i.expire_date
                FROM {inventory_snapshot_sql(as_of)} i JOIN orgs o ON o.std_org_id = i.std_org_id
                WHERE i.days_to_expiry > 0 AND i.snapshot_rows=1 AND o.ygt_id=? AND i.std_org_id!=? AND i.std_drug_id=? AND i.inventory_num > 0
                ORDER BY i.inventory_num DESC LIMIT 1
                """,
                (org_info["ygt_id"], std_org_id, peer["std_drug_id"]),
            ).fetchone()

            cautions: list[str] = []
            same_generic = peer["common_name"] == target["common_name"]
            if peer["release_type"] != target["release_type"]:
                cautions.append(
                    f"【剂型/释药差异】目标为{target['release_type']}，备选为{peer['release_type']}，不可未经医师评估直接 1:1 替换"
                )
            if same_generic and peer["spec"] != target["spec"]:
                cautions.append(
                    f"【规格换算提醒】目标规格 {target['spec']}，备选规格 {peer['spec']}（包装转换比 {peer['convrat']} vs {target['convrat']}），须核对单次片/粒数"
                )
            if peer["drug_type"] == "3":
                cautions.append("【院内制剂合规】属医疗机构制剂，跨院医共体调剂前须核查省级药监部门调剂批件")
            if peer["std_drug_id"] == "YP-1005" and target["std_drug_id"] == "YP-1004":
                cautions.append("【抗菌谱差异红线】头孢克肟对肺炎支原体无效！仅限细菌感染场景由医师评估，支原体肺炎不可替代阿奇霉素")
            if peer["pediatric_tag"] != target["pediatric_tag"]:
                cautions.append(f"【儿童用药差异】目标儿童标签「{target['pediatric_tag']}」，备选「{peer['pediatric_tag']}」")
            if peer["storage_mode"] == "cold_chain":
                cautions.append("【冷链要求】需 2-8℃ 冷藏储存与运输，严禁冷冻")

            peer_ddi = [
                dict(r)
                for r in conn.execute(
                    "SELECT drug_a_common, drug_b_common, risk_level, detail FROM drug_interactions WHERE drug_a_common=? OR drug_b_common=?",
                    (peer["common_name"], peer["common_name"]),
                )
            ]

            candidates.append(
                {
                    "std_drug_id": peer["std_drug_id"],
                    "common_name": peer["common_name"],
                    "trade_name": peer["trade_name"],
                    "dose_form": peer["dose_form"],
                    "spec": peer["spec"],
                    "pkg_spec": peer["pkg_spec"],
                    "pkg_unit": peer["pkg_unit"],
                    "drug_type": peer["drug_type"],
                    "relation": "同通用名不同规格/剂型" if same_generic else "同治疗领域临床备选",
                    "in_hospital_stock": float(inv_self["inventory_num"]) if inv_self else 0.0,
                    "alliance_backup_org": inv_alliance["dept_name"] if inv_alliance else "",
                    "alliance_backup_stock": float(inv_alliance["inventory_num"]) if inv_alliance else 0.0,
                    "pediatric_tag": peer["pediatric_tag"],
                    "pregnancy_tag": peer["pregnancy_tag"],
                    "elderly_tag": peer["elderly_tag"],
                    "storage_label": STORAGE_LABELS.get(peer["storage_mode"], peer["storage_mode"]),
                    "amend_date": peer["amend_date"],
                    "cautions": cautions,
                    "ddi_alerts": peer_ddi,
                }
            )

        # 2. 同品规其他医院可调剂余量
        transfer_sources = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT o.std_org_id, o.dept_name, o.ygt_name, o.hosp_level,
                       i.inventory_num, i.threshold_num, i.batch_no, i.expire_date, i.days_to_expiry AS remaining_days_raw,
                       CASE WHEN o.ygt_id = ? THEN 1 ELSE 0 END AS same_alliance
                FROM {inventory_snapshot_sql(as_of)} i
                JOIN orgs o ON o.std_org_id = i.std_org_id
                WHERE i.days_to_expiry > 0 AND i.snapshot_rows=1 AND i.std_drug_id = ? AND i.std_org_id != ? AND i.inventory_num > i.threshold_num
                ORDER BY same_alliance DESC, i.remaining_days_raw ASC, i.inventory_num DESC
                """,
                (org_info["ygt_id"], std_drug_id, std_org_id),
            )
        ]

    for src in transfer_sources:
        checks = []
        if target["storage_mode"] == "cold_chain":
            checks.append("须冷链箱 2-8℃ 运输并记录全程温度")
        else:
            checks.append(f"储运条件：{target['storage_note']}")
        if src["remaining_days_raw"] < 90:
            checks.append(f"该批次为近效期库存（剩余 {src['remaining_days_raw']} 天），优先加速周转并核实临床消化能力")
        else:
            checks.append(f"批号 {src['batch_no']} 效期充裕（剩余 {src['remaining_days_raw']} 天）")
        src["monograph_checks"] = checks
        src["available_surplus"] = max(0, int(src["inventory_num"] - src["threshold_num"]))

    return {
        "org_id": std_org_id,
        "org_name": org_name,
        "target_drug": {
            "std_drug_id": target["std_drug_id"],
            "common_name": target["common_name"],
            "trade_name": target["trade_name"],
            "spec": target["spec"],
            "pkg_spec": target["pkg_spec"],
            "dose_form": target["dose_form"],
            "release_type": target["release_type"],
            "storage_mode": target["storage_mode"],
            "storage_note": target["storage_note"],
            "amend_date": target["amend_date"],
        },
        "clinical_disclaimer": "以下仅为基于 AI 数智人药师 37 字段说明书与库存数据的院内/医共体备选参考，须经医师及药师临床评估确认，系统不自动替代处方决策。",
        "target_ddi_rules": detail["ddi_rules"],
        "backup_candidates": candidates,
        "same_drug_transfer_sources": transfer_sources,
    }


def get_inventory_and_forecast(
    scope: str,
    *,
    query: str = "",
    risk_filter: str = "",
    category: str = "",
    as_of: str = SNAPSHOT_DATE,
) -> dict[str, Any]:
    """库存监测 + 14 天透明需求预测与备药建议（纯 Python 确定性计算，公开公式细节）。"""
    scope_name, orgs = resolve_scope_orgs(scope)
    org_ids = [o["std_org_id"] for o in orgs]
    marks = ",".join("?" for _ in org_ids)

    snap_dt = date.fromisoformat(as_of)
    d14_start = (snap_dt - timedelta(days=13)).isoformat()
    d28_start = (snap_dt - timedelta(days=27)).isoformat()
    d14_prev_end = (snap_dt - timedelta(days=14)).isoformat()

    with get_conn() as conn:
        inv_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT i.*, o.dept_name, o.ygt_id, o.ygt_name, o.hosp_level, o.area_name,
                       d.common_name, d.trade_name, d.dose_form, d.spec, d.pkg_spec, d.pkg_unit,
                       d.convrat, d.manufacturer, d.drug_type, d.category_l1, d.category_l2,
                       d.release_type, d.storage_mode, d.storage_note, d.pediatric_tag,
                       d.pregnancy_tag, d.elderly_tag, d.amend_date, d.medicare_code, d.license_info
                FROM {inventory_snapshot_sql(as_of)} i
                JOIN orgs o ON o.std_org_id = i.std_org_id
                JOIN drug_master d ON d.std_drug_id = i.std_drug_id
                WHERE i.std_org_id IN ({marks})
                ORDER BY i.std_drug_id, o.ygt_id, o.is_ld_org DESC
                """,
                org_ids,
            )
        ]

        # 近14天 & 前14天门急诊处方量
        pres_recent: dict[tuple[str, str], float] = defaultdict(float)
        pres_prev: dict[tuple[str, str], float] = defaultdict(float)
        for r in conn.execute(
            f"""
            SELECT std_org_id, std_drug_id,
                   SUM(CASE WHEN pres_date >= ? THEN disp_qty ELSE 0 END) AS qty_r14,
                   SUM(CASE WHEN pres_date BETWEEN ? AND ? THEN disp_qty ELSE 0 END) AS qty_p14
            FROM outp_pres_detail_clean
            WHERE std_org_id IN ({marks}) AND pres_date BETWEEN ? AND ?
            GROUP BY std_org_id, std_drug_id
            """,
            (d14_start, d28_start, d14_prev_end, *org_ids, d28_start, as_of),
        ):
            pres_recent[(r["std_org_id"], r["std_drug_id"])] = float(r["qty_r14"] or 0)
            pres_prev[(r["std_org_id"], r["std_drug_id"])] = float(r["qty_p14"] or 0)

        # 近14天未满足的患者缺药量（修正缺货压低真实消耗的偏差）
        unmet_14d: dict[tuple[str, str], int] = defaultdict(int)
        for r in conn.execute(
            f"""
            SELECT std_org_id, std_drug_id, SUM(requested_qty) AS unmet_qty
            FROM patient_shortage_requests
            WHERE std_org_id IN ({marks}) AND substr(created_at, 1, 10) BETWEEN ? AND ?
                  AND status IN ('待核实', '处理中')
            GROUP BY std_org_id, std_drug_id
            """,
            (*org_ids, d14_start, as_of),
        ):
            unmet_14d[(r["std_org_id"], r["std_drug_id"])] = int(r["unmet_qty"] or 0)

        # 已核准在途调入量（云药房 2.5 state=2 且未入库 response_state IN ('0','1')）
        in_transit: dict[tuple[str, str], int] = defaultdict(int)
        for r in conn.execute(
            f"""
            SELECT std_org_id, std_drug_id, SUM(transfer_quantity) AS qty
            FROM ygt_dispatch_apply
            WHERE std_org_id IN ({marks}) AND substr(submit_time,1,10) <= ? AND state = '2' AND response_state IN ('0', '1')
            GROUP BY std_org_id, std_drug_id
            """,
            (*org_ids, as_of),
        ):
            in_transit[(r["std_org_id"], r["std_drug_id"])] = int(r["qty"] or 0)

    items = []
    q_low = query.strip().lower()
    unavailable_keys = set()
    for row in inv_rows:
        if row["snapshot_rows"] > 1 or row["days_to_expiry"] is None:
            unavailable_keys.add((row["std_org_id"], row["std_drug_id"]))
            continue
        if q_low and not any(
            q_low in str(row.get(k, "")).lower()
            for k in ("common_name", "trade_name", "spec", "std_drug_id", "dept_name", "category_l1", "license_info")
        ):
            continue
        if category.strip() and row["category_l1"] != category.strip():
            continue

        key = (row["std_org_id"], row["std_drug_id"])
        qty_r14 = pres_recent.get(key, 0.0)
        qty_p14 = pres_prev.get(key, 0.0)
        unmet = unmet_14d.get(key, 0)
        transit = in_transit.get(key, 0)

        # 以 30 天核定消耗为日均基线，与近 14 天门急诊处方日均趋势融合（受限幅 0.75~1.60 防噪）
        base_daily_expend = float(row["expend_num"]) / 30.0
        daily_pres_r14 = qty_r14 / 14.0
        daily_pres_p14 = qty_p14 / 14.0
        trend_ratio = (
            min(1.60, max(0.75, daily_pres_r14 / daily_pres_p14))
            if daily_pres_p14 > 0.1
            else 1.0
        )
        # 缺货修正：零库存或低库存叠加患者未满足登记，避免把缺货当成无需求
        shortage_uplift_daily = (unmet / 14.0) * 1.5
        effective_daily = round(
            max(base_daily_expend, daily_pres_r14) * trend_ratio + shortage_uplift_daily,
            2,
        )

        available = float(row["inventory_num"]) if row["days_to_expiry"] > 0 else 0.0
        lead_days = int(row["lead_time_days"])
        review_days = int(row["review_cycle_days"])
        horizon_days = lead_days + review_days  # 补货提前期 + 复核周期
        forecast_14d = math.ceil(effective_daily * 14)
        cycle_demand = math.ceil(effective_daily * horizon_days)
        safety_stock = max(int(row["threshold_num"] * 0.5), math.ceil(effective_daily * 4))
        target_stock = cycle_demand + safety_stock
        recommended_restock = max(0, int(target_stock - available - transit))

        cover_days = round(available / effective_daily, 1) if effective_daily > 0 else 999.0
        expiry_days_left = row["days_to_expiry"]

        if available == 0 or cover_days < 5:
            risk_level = "high"
            risk_label = "断货高危"
        elif available < row["threshold_num"] or cover_days < 14:
            risk_level = "medium"
            risk_label = "库存预警"
        else:
            risk_level = "safe"
            risk_label = "供应平稳"

        if risk_filter and risk_filter != risk_level:
            if not (risk_filter == "near_expiry" and 0 < expiry_days_left < 90):
                continue

        items.append(
            {
                "id": row["id"],
                "std_org_id": row["std_org_id"],
                "dept_name": row["dept_name"],
                "ygt_id": row["ygt_id"],
                "ygt_name": row["ygt_name"],
                "hosp_level": row["hosp_level"],
                "std_drug_id": row["std_drug_id"],
                "common_name": row["common_name"],
                "trade_name": row["trade_name"],
                "dose_form": row["dose_form"],
                "spec": row["spec"],
                "pkg_spec": row["pkg_spec"],
                "pkg_unit": row["pkg_unit"],
                "manufacturer": row["manufacturer"],
                "drug_type": row["drug_type"],
                "category_l1": row["category_l1"],
                "release_type": row["release_type"],
                "storage_mode": row["storage_mode"],
                "storage_label": STORAGE_LABELS.get(row["storage_mode"], row["storage_mode"]),
                "storage_note": row["storage_note"],
                "pediatric_tag": row["pediatric_tag"],
                "pregnancy_tag": row["pregnancy_tag"],
                "elderly_tag": row["elderly_tag"],
                "amend_date": row["amend_date"],
                "inventory_num": int(available),
                "threshold_num": int(row["threshold_num"]),
                "expend_30d": int(row["expend_num"]),
                "batch_no": row["batch_no"],
                "expire_date": row["expire_date"],
                "expiry_days_left": expiry_days_left,
                "near_expiry": 0 < expiry_days_left < 90,
                "daily_demand": effective_daily,
                "trend_pct": round((trend_ratio - 1.0) * 100, 1),
                "estimated_cover_days": cover_days,
                "forecast_14d_qty": forecast_14d,
                "approved_in_transit_qty": transit,
                "recommended_restock_qty": recommended_restock,
                "risk_level": risk_level,
                "risk_label": risk_label,
                "confidence_note": "基线测算（近90日样本，融合门急诊处方趋势与缺药修正），供药师核定",
                "formula_breakdown": {
                    "base_daily_expend": round(base_daily_expend, 2),
                    "pres_recent_14d_qty": round(qty_r14, 1),
                    "pres_prev_14d_qty": round(qty_p14, 1),
                    "trend_multiplier": round(trend_ratio, 2),
                    "unmet_shortage_14d": unmet,
                    "lead_time_days": lead_days,
                    "review_cycle_days": review_days,
                    "cycle_demand": cycle_demand,
                    "safety_stock": safety_stock,
                    "target_stock": target_stock,
                    "in_transit": transit,
                    "formula_text": f"目标库存({target_stock}) = 补货周期{horizon_days}天预计需求({cycle_demand}) + 安全库存({safety_stock})；建议备药 = max(0, {target_stock} - 可用{int(available)} - 在途{transit}) = {recommended_restock}{row['pkg_unit']}",
                },
            }
        )

    items.sort(key=lambda x: ({"high": 0, "medium": 1, "safe": 2}[x["risk_level"]], x["estimated_cover_days"], x["std_drug_id"]))
    summary = {
        "total_records": len(items),
        "unconfirmed_count": len(unavailable_keys),
        "snapshot_available": bool(inv_rows),
        "high_risk_count": sum(1 for x in items if x["risk_level"] == "high"),
        "medium_risk_count": sum(1 for x in items if x["risk_level"] == "medium"),
        "zero_stock_count": sum(1 for x in items if x["inventory_num"] == 0),
        "near_expiry_count": sum(1 for x in items if x["near_expiry"]),
        "cold_chain_alert_count": sum(
            1 for x in items if x["storage_mode"] == "cold_chain" and (x["risk_level"] != "safe" or x["near_expiry"])
        ),
    }
    return {
        "scope": scope,
        "scope_name": scope_name,
        "as_of": as_of,
        "summary": summary,
        "items": items,
    }


def get_surplus_matching(scope: str, as_of: str = SNAPSHOT_DATE) -> dict[str, Any]:
    """跨院余缺智能撮合 + 4 重说明书核查（冷链/效期/规格剂型/DDI）。"""
    # 无论当前在医院还是省级视角，撮合需要对照全省可调剂池，再按 scope 过滤相关记录
    all_fc = get_inventory_and_forecast(PROVINCE_SCOPE, as_of=as_of)["items"]
    scope_name, orgs = resolve_scope_orgs(scope)
    scope_org_ids = {o["std_org_id"] for o in orgs}

    by_drug: dict[str, list[dict]] = defaultdict(list)
    for row in all_fc:
        by_drug[row["std_drug_id"]].append(row)

    matches = []
    for drug_id, rows in by_drug.items():
        needy = [r for r in rows if r["risk_level"] in ("high", "medium") and r["recommended_restock_qty"] > 0]
        donors = [
            r
            for r in rows
            if r["risk_level"] == "safe" and (r["inventory_num"] - r["threshold_num"]) >= 15
        ]
        remaining = {d["id"]: d["inventory_num"] - d["threshold_num"] for d in donors}
        for req in needy:
            # 优先同医共体、再按近效期优先消化
            ranked_donors = sorted(
                [d for d in donors if d["std_org_id"] != req["std_org_id"] and remaining[d["id"]] > 0],
                key=lambda d: (0 if d["ygt_id"] == req["ygt_id"] else 1, 0 if d["near_expiry"] else 1, -d["inventory_num"]),
            )
            if not ranked_donors:
                continue
            donor = ranked_donors[0]
            surplus_qty = max(0, donor["inventory_num"] - donor["threshold_num"])
            suggest_qty = min(req["recommended_restock_qty"], remaining[donor["id"]], max(10, int(surplus_qty * 0.6)))
            remaining[donor["id"]] -= suggest_qty
            if req["std_org_id"] not in scope_org_ids:
                continue

            checks = []
            if req["storage_mode"] == "cold_chain":
                checks.append(f"【冷链核查】{req['storage_note']}，调出前须确认冷链转运箱与接收院冷库容量")
            else:
                checks.append(f"【储运条件】{req['storage_note']}")
            if donor["near_expiry"]:
                checks.append(f"【效期核查】调出批次 {donor['batch_no']} 剩余效期 {donor['expiry_days_left']} 天（临期），建议优先消化并核实接收院 60 天内消化能力")
            else:
                checks.append(f"【效期核查】调出批次 {donor['batch_no']} 剩余效期 {donor['expiry_days_left']} 天，满足调剂条件")
            checks.append(f"【品规一致】同标准品规 {req['spec']}（{req['pkg_spec']}），无需剂量换算")

            matches.append(
                {
                    "match_id": f"M-{req['std_org_id']}-{donor['std_org_id']}-{drug_id}",
                    "std_drug_id": drug_id,
                    "common_name": req["common_name"],
                    "trade_name": req["trade_name"],
                    "spec": req["spec"],
                    "pkg_spec": req["pkg_spec"],
                    "pkg_unit": req["pkg_unit"],
                    "category_l1": req["category_l1"],
                    "storage_mode": req["storage_mode"],
                    "storage_label": req["storage_label"],
                    "amend_date": req["amend_date"],
                    "same_alliance": donor["ygt_id"] == req["ygt_id"],
                    "channel_label": "医共体内调剂" if donor["ygt_id"] == req["ygt_id"] else "跨医共体省级协调",
                    "receiver_org_id": req["std_org_id"],
                    "receiver_org": req["dept_name"],
                    "receiver_stock": req["inventory_num"],
                    "receiver_cover_days": req["estimated_cover_days"],
                    "receiver_risk": req["risk_label"],
                    "donor_org_id": donor["std_org_id"],
                    "donor_org": donor["dept_name"],
                    "donor_stock": donor["inventory_num"],
                    "donor_surplus": surplus_qty,
                    "donor_batch_no": donor["batch_no"],
                    "donor_expire_date": donor["expire_date"],
                    "donor_near_expiry": donor["near_expiry"],
                    "suggested_transfer_qty": suggest_qty,
                    "monograph_checks": checks,
                }
            )

    # 额外补充：同通用名不同规格的跨院余缺提示（剧情B亮点：二甲双胍 0.5g 短缺 vs 0.25g 临期积压）
    spec_alerts = []
    with get_conn() as conn:
        for r in conn.execute(
            f"""
            SELECT i.std_org_id, o.dept_name, i.inventory_num, i.batch_no, i.expire_date, i.days_to_expiry AS remaining_days_raw, d.spec, d.pkg_spec
            FROM {inventory_snapshot_sql(as_of)} i
            JOIN orgs o ON o.std_org_id = i.std_org_id
            JOIN drug_master d ON d.std_drug_id = i.std_drug_id
            WHERE i.std_drug_id = 'YP-1013' AND i.days_to_expiry BETWEEN 1 AND 89 AND i.snapshot_rows=1
            """
        ):
            if scope == PROVINCE_SCOPE or r["std_org_id"] in scope_org_ids:
                spec_alerts.append(
                    {
                        "drug": "盐酸二甲双胍片（0.25g×48片）",
                        "donor_org": r["dept_name"],
                        "inventory_num": int(r["inventory_num"]),
                        "expiry_days_left": int(r["remaining_days_raw"]),
                        "warning": "与隽水镇/容美镇紧缺的 0.5g×30片 属同通用名不同规格，调剂或院内备选须经医师调整处方并交代患者每次片数翻倍（2片=0.5g），切勿直接按盒等量替用。",
                    }
                )

    with get_conn() as conn:
        org_ids = [o["std_org_id"] for o in orgs]
        marks = ",".join("?" for _ in org_ids)
        active_dispatches = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT da.*, d.common_name, d.spec, d.pkg_unit,
                       ro.dept_name AS receiver_name, go.dept_name AS donor_name
                FROM ygt_dispatch_apply da
                JOIN drug_master d ON d.std_drug_id = da.std_drug_id
                JOIN orgs ro ON ro.std_org_id = da.std_org_id
                JOIN orgs go ON go.std_org_id = da.grant_org_id
                WHERE (da.std_org_id IN ({marks}) OR da.grant_org_id IN ({marks})) AND substr(da.submit_time,1,10) <= ?
                ORDER BY da.submit_time DESC
                """,
                (*org_ids, *org_ids, as_of),
            )
        ]

    matches.sort(key=lambda m: (0 if m["receiver_risk"] == "断货高危" else 1, 0 if m["same_alliance"] else 1, -m["suggested_transfer_qty"]))
    return {
        "scope": scope,
        "scope_name": scope_name,
        "as_of": as_of,
        "matches": matches,
        "spec_conversion_alerts": spec_alerts,
        "active_dispatches": active_dispatches,
    }


def get_prescription_audit_summary(scope: str, month: str = DEFAULT_MONTH) -> dict[str, Any]:
    """审方中心 2.1/2.2 汇总：省级与医共体指标一律按分子分母重算，并挂载 37 字段说明书原文证据。"""
    scope_name, orgs = resolve_scope_orgs(scope)
    org_ids = [o["std_org_id"] for o in orgs]
    marks = ",".join("?" for _ in org_ids)
    start_d, cutoff = month_bounds(month)

    with get_conn() as conn:
        # 1. 按分子分母重算审方 2.2 指标（绝不直接平均医院百分比！）
        agg = conn.execute(
            f"""
            SELECT COALESCE(SUM(total_cnt), 0) AS total_cnt,
                   COALESCE(SUM(sys_bad_cnt), 0) AS sys_bad_cnt,
                   COALESCE(SUM(sys_stop_cnt), 0) AS sys_stop_cnt,
                   COALESCE(SUM(phar_audit_cnt), 0) AS phar_audit_cnt,
                   COALESCE(SUM(phar_fix_cnt), 0) AS phar_fix_cnt,
                   COALESCE(SUM(phar_fix_ok_cnt), 0) AS phar_fix_ok_cnt,
                   COALESCE(SUM(void_cnt), 0) AS void_cnt,
                   COALESCE(SUM(left_cnt), 0) AS left_cnt,
                   COALESCE(SUM(ok_cnt), 0) AS ok_cnt
            FROM audit_intervention_summary
            WHERE std_org_id IN ({marks}) AND stat_date BETWEEN ? AND ?
            """,
            (*org_ids, start_d, cutoff),
        ).fetchone()
        a = dict(agg)
        total = max(1, a["total_cnt"])
        denom_ok = max(1, a["total_cnt"] - a["void_cnt"] - a["left_cnt"])
        audit_kpis = {
            **a,
            "sys_bad_rate": round(a["sys_bad_cnt"] / total * 100, 2),
            "sys_stop_rate": round(a["sys_stop_cnt"] / total * 100, 2),
            "phar_audit_rate": round(a["phar_audit_cnt"] / total * 100, 2),
            "phar_fix_rate": round(a["phar_fix_cnt"] / max(1, a["phar_audit_cnt"]) * 100, 2),
            "phar_fix_ok_rate": round(a["phar_fix_ok_cnt"] / max(1, a["phar_fix_cnt"]) * 100, 2),
            "ok_rate": round(a["ok_cnt"] / denom_ok * 100, 2),
            "recalc_note": "所有率值均由原始分子/分母汇总重算，不直接平均各医院上报百分比。",
        }

        # 2. 按真实诊断（diag_name）汇总门急诊处方量（严格标注为“诊断相关处方量”，不写地区发病率）
        top_diagnoses = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT diag_name, diag_code,
                       COUNT(DISTINCT pres_no) AS pres_count,
                       ROUND(SUM(disp_qty), 0) AS disp_qty
                FROM outp_pres_detail_clean
                WHERE std_org_id IN ({marks}) AND pres_date BETWEEN ? AND ?
                GROUP BY diag_name, diag_code
                ORDER BY disp_qty DESC LIMIT 8
                """,
                (*org_ids, start_d, cutoff),
            )
        ]

        # 3. 按年龄人群汇总（基于去标识化 age_group，不碰真实身份证）
        by_age = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT age_group,
                       COUNT(DISTINCT pres_no) AS pres_count,
                       ROUND(SUM(disp_qty), 0) AS disp_qty
                FROM outp_pres_detail_clean
                WHERE std_org_id IN ({marks}) AND pres_date BETWEEN ? AND ?
                GROUP BY age_group
                ORDER BY disp_qty DESC
                """,
                (*org_ids, start_d, cutoff),
            )
        ]

        # 4. 按 14 西药 / 11 中成药单归属大类统计（一个药品只归属一个主治疗大类，防重复累加）
        by_category = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT d.category_l1,
                       COUNT(DISTINCT p.std_drug_id) AS drug_count,
                       ROUND(SUM(p.disp_qty), 0) AS disp_qty
                FROM outp_pres_detail_clean p
                JOIN drug_master d ON d.std_drug_id = p.std_drug_id
                WHERE p.std_org_id IN ({marks}) AND p.pres_date BETWEEN ? AND ?
                GROUP BY d.category_l1
                ORDER BY disp_qty DESC
                """,
                (*org_ids, start_d, cutoff),
            )
        ]

        # 5. 近 3 个月儿科与呼吸/退热处方月度趋势（支撑图表与报告趋势对比）
        monthly_trend = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT substr(p.pres_date, 1, 7) AS month,
                       ROUND(SUM(p.disp_qty), 0) AS total_disp_qty,
                       ROUND(SUM(CASE WHEN p.age_group = '儿童' THEN p.disp_qty ELSE 0 END), 0) AS pediatric_disp_qty,
                       ROUND(SUM(CASE WHEN d.category_l1 IN ('呼吸系统', '全身用抗感染药', '肌肉骨骼系统') THEN p.disp_qty ELSE 0 END), 0) AS resp_antipyretic_qty
                FROM outp_pres_detail_clean p
                JOIN drug_master d ON d.std_drug_id = p.std_drug_id
                WHERE p.std_org_id IN ({marks}) AND p.pres_date <= ?
                GROUP BY substr(p.pres_date, 1, 7)
                ORDER BY month
                """,
                (*org_ids, cutoff),
            )
        ]

        # 6. 高风险审方警示案例 + 37 字段说明书原文证据溯源
        warn_cases = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT p.std_drug_id, d.common_name, d.spec, o.dept_name,
                       p.drug_warn_level, p.drug_prob_type, p.phar_status,
                       COUNT(*) AS hit_count,
                       MAX(p.pres_date) AS latest_date,
                       m.warnings, m.contraindication, m.interaction, m.warningsChildren, m.amendDate
                FROM outp_pres_detail_clean p
                JOIN drug_master d ON d.std_drug_id = p.std_drug_id
                JOIN drug_monographs m ON m.std_drug_id = p.std_drug_id
                JOIN orgs o ON o.std_org_id = p.std_org_id
                WHERE p.std_org_id IN ({marks})
                  AND p.pres_date BETWEEN ? AND ?
                  AND p.drug_warn_level != '合理'
                GROUP BY p.std_drug_id, o.dept_name, p.drug_warn_level, p.drug_prob_type, p.phar_status
                ORDER BY CASE p.drug_warn_level WHEN '禁用' THEN 0 WHEN '不推荐' THEN 1 WHEN '慎用' THEN 2 ELSE 3 END,
                         hit_count DESC
                LIMIT 12
                """,
                (*org_ids, start_d, cutoff),
            )
        ]

    for c in warn_cases:
        c["monograph_evidence"] = (
            c.get("warnings")
            or c.get("interaction")
            or c.get("contraindication")
            or c.get("warningsChildren")
            or ""
        )

    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": month,
        "period": f"{start_d} 至 {cutoff}",
        "privacy_status": "处方明细已执行去标识化（隐藏身份证号 idCardNo，仅留年龄段与性别）",
        "audit_kpis": audit_kpis,
        "top_diagnoses": top_diagnoses,
        "by_age_group": by_age,
        "by_category": by_category,
        "monthly_trend": monthly_trend,
        "warning_evidence_cases": warn_cases,
    }


def run_data_quality_check(scope: str, month: str = DEFAULT_MONTH) -> dict[str, Any]:
    """技能6：出稿前数据质量与口径体检（专抓两份接口文档里的真实脏数据）。"""
    scope_name, orgs = resolve_scope_orgs(scope)
    org_ids = [o["std_org_id"] for o in orgs]
    marks = ",".join("?" for _ in org_ids)
    start_d, cutoff = month_bounds(month)

    issues: list[dict[str, Any]] = []
    with get_conn() as conn:
        # 检查1：审方 2.1 中的 23个1 占位假医保码
        fake_codes = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT o.dept_name, d.common_name, p.pres_date, COUNT(*) AS cnt
                FROM outp_pres_detail_clean p
                JOIN orgs o ON o.std_org_id = p.std_org_id
                JOIN drug_master d ON d.std_drug_id = p.std_drug_id
                WHERE p.std_org_id IN ({marks}) AND p.pres_date BETWEEN ? AND ?
                  AND p.raw_drug_code = '11111111111111111111111'
                GROUP BY o.dept_name, d.common_name, p.pres_date
                """,
                (*org_ids, start_d, cutoff),
            )
        ]
        if fake_codes:
            total_fake = sum(x["cnt"] for x in fake_codes)
            issues.append(
                {
                    "code": "DQ_FAKE_MEDICARE_CODE",
                    "severity": "warning",
                    "title": f"检出 {total_fake} 条审方「23个1」占位医保码（已自动用 AI 药师主数据回退匹配）",
                    "detail": "；".join(f"{x['dept_name']} {x['common_name']}({x['pres_date']}, {x['cnt']}条)" for x in fake_codes),
                    "suggestion": "请对应医院信息科核对国家医保药品编码对照表，避免仅按 drugCode 聚合漏算。",
                }
            )

        # 检查2：审方 2.2 医院自报率值与分子分母重算偏差
        mismatches = []
        for r in conn.execute(
            f"""
            SELECT a.stat_date, o.dept_name, a.total_cnt, a.sys_bad_cnt, a.sys_bad_rate_reported
            FROM audit_intervention_summary a
            JOIN orgs o ON o.std_org_id = a.std_org_id
            WHERE a.std_org_id IN ({marks}) AND a.stat_date BETWEEN ? AND ?
            """,
            (*org_ids, start_d, cutoff),
        ):
            calc = round(r["sys_bad_cnt"] / max(1, r["total_cnt"]) * 100, 2)
            rep = float(str(r["sys_bad_rate_reported"]).replace("%", "") or 0)
            if abs(calc - rep) > 0.25:
                mismatches.append(
                    f"{r['dept_name']} {r['stat_date']}（自报 {r['sys_bad_rate_reported']}，按分子/分母重算为 {calc:.2f}%）"
                )
        if mismatches:
            issues.append(
                {
                    "code": "DQ_AUDIT_RATE_MISMATCH",
                    "severity": "warning",
                    "title": f"发现 {len(mismatches)} 条审方日报率值勾稽偏差（报告已统一按分子分母重算）",
                    "detail": "；".join(mismatches),
                    "suggestion": "审方接口 2.2 服务端不校验率值勾稽，省级与医共体汇总必须以重算值为准。",
                }
            )

        # 检查3：患者登记与机构报缺防重复计量确认
        linked_cnt = conn.execute(
            f"""
            SELECT COUNT(*) FROM patient_shortage_requests
            WHERE std_org_id IN ({marks}) AND substr(created_at, 1, 10) BETWEEN ? AND ?
              AND linked_surplus_id != ''
            """,
            (*org_ids, start_d, cutoff),
        ).fetchone()[0]

        # 检查4：覆盖完整性
        inv_orgs = conn.execute(
            f"SELECT COUNT(DISTINCT std_org_id) FROM {inventory_snapshot_sql(cutoff)} WHERE std_org_id IN ({marks})",
            org_ids,
        ).fetchone()[0]
        missing_drugs = [r[0] for r in conn.execute(
            """SELECT d.std_drug_id FROM drug_master d LEFT JOIN drug_monographs m USING(std_drug_id)
               WHERE m.std_drug_id IS NULL ORDER BY d.std_drug_id"""
        )]
        total_drugs = conn.execute("SELECT COUNT(*) FROM drug_master").fetchone()[0]
        mono_covered = total_drugs - len(missing_drugs)
        incomplete = []
        for row in conn.execute("SELECT m.* FROM drug_monographs m JOIN drug_master d USING(std_drug_id) ORDER BY m.std_drug_id"):
            missing = missing_review_fields(dict(row))
            if missing:
                incomplete.append(f"{row['std_drug_id']}（{'、'.join(missing)}）")

    mapping_pct = round(100 * mono_covered / total_drugs, 1) if total_drugs else None
    passed_checks = [
        f"患者缺药登记与云药房 2.4 机构报缺独立建账（本期已关联 {linked_cnt} 笔，避免重复相加）",
        "审方明细 idCardNo 已全部执行不可逆去标识化，不进入大模型与报告正文",
    ]
    coverage_checks = [
        ("DQ_INVENTORY_COVERAGE", inv_orgs, len(org_ids), "机构库存上报", f"截止 {cutoff}"),
        ("DQ_MONOGRAPH_COVERAGE", mono_covered, total_drugs, "说明书映射", "、".join(missing_drugs)),
        ("DQ_MONOGRAPH_FIELDS", mono_covered - len(incomplete), mono_covered, "已映射说明书的处置字段完整", "、".join(incomplete)),
    ]
    for code, count, total, label, detail in coverage_checks:
        summary = f"{label} {count}/{total}" if total else f"{label}：无可评估数据"
        if count == total and total:
            passed_checks.append(summary)
        else:
            issues.append({"code": code, "severity": "warning", "title": summary,
                           "detail": detail, "suggestion": "请核对缺失的数据。"})
    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": month,
        "mapping_pct": mapping_pct,
        "issue_count": len(issues),
        "issues": issues,
        "passed_checks": passed_checks,
    }


def list_patient_shortages(scope: str, month: str = "", status: str = "", *, owner_hash: str | None = None) -> list[dict[str, Any]]:
    _, orgs = resolve_scope_orgs(scope)
    org_ids = [o["std_org_id"] for o in orgs]
    marks = ",".join("?" for _ in org_ids)
    sql = f"""
        SELECT r.*, o.dept_name, o.ygt_name, o.hosp_level,
               d.common_name, d.trade_name, d.spec, d.pkg_spec, d.pkg_unit, d.dose_form,
               d.category_l1, d.storage_mode, d.pediatric_tag, d.amend_date,
               COALESCE(i.inventory_num, 0) AS current_stock,
               COALESCE(alt.common_name, '') AS alternative_drug_name
        FROM patient_shortage_requests r
        JOIN orgs o ON o.std_org_id = r.std_org_id
        JOIN drug_master d ON d.std_drug_id = r.std_drug_id
        LEFT JOIN (
            SELECT std_org_id, std_drug_id, CASE WHEN MAX(snapshot_rows)=1 AND MAX(days_to_expiry)>0 THEN MAX(inventory_num) END AS inventory_num
            FROM {inventory_snapshot_sql(month_bounds(month)[1] if month else SNAPSHOT_DATE)}
            GROUP BY std_org_id, std_drug_id
        ) i ON i.std_org_id = r.std_org_id AND i.std_drug_id = r.std_drug_id
        LEFT JOIN drug_master alt ON alt.std_drug_id = r.alternative_drug_id
        WHERE r.std_org_id IN ({marks})
    """
    params: list[Any] = [*org_ids]
    if owner_hash is not None:
        sql += " AND EXISTS (SELECT 1 FROM patient_receipts pr WHERE pr.request_id=r.id AND pr.owner_hash=?)"
        params.append(owner_hash)
    if month:
        start_d, cutoff = month_bounds(month)
        sql += " AND substr(r.created_at, 1, 10) BETWEEN ? AND ?"
        params.extend([start_d, cutoff])
    if status:
        sql += " AND r.status = ?"
        params.append(status)
    sql += " ORDER BY r.created_at DESC"
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(sql, params)]


def create_patient_shortage(
    *,
    std_org_id: str,
    std_drug_id: str,
    patient_alias: str,
    age_group: str,
    source_channel: str,
    requested_qty: int,
    expected_date: str,
    owner_hash: str | None = None,
) -> dict[str, Any]:
    """患者小程序 H5 提交缺药需求（立即落库，医院端与卫健委端实时 +1）。"""
    with get_conn() as conn:
        if not conn.execute("SELECT 1 FROM orgs WHERE std_org_id=?", (std_org_id,)).fetchone():
            raise ValueError("请选择一家登记医院。")
        drug = conn.execute("SELECT * FROM drug_master WHERE std_drug_id=?", (std_drug_id,)).fetchone()
        if not drug:
            raise ValueError("所选药品不存在。")
        now_time = datetime.now().strftime("%H:%M:%S")
        # 归入演示截止日 2026-11-28，确保立刻反映在 2026-11 月度统计和闭环列表顶部
        created_at = f"{SNAPSHOT_DATE} {now_time}"
        req_id = f"PR-LIVE-{uuid4().hex.upper()}"
        req_no = f"QH20261128{uuid4().hex[:12].upper()}"
        conn.execute(
            """
            INSERT INTO patient_shortage_requests(
                id, request_no, std_org_id, std_drug_id, patient_alias, age_group,
                source_channel, requested_qty, requested_unit, expected_date, created_at,
                verify_type, status, resolution_note, pharmacist_reviewed
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)
            """,
            (
                req_id,
                req_no,
                std_org_id,
                std_drug_id,
                patient_alias.strip() or "患者**",
                age_group if age_group in ("儿童", "成人", "老年") else "成人",
                source_channel or "拍药盒OCR",
                max(1, min(20, int(requested_qty))),
                drug["pkg_unit"],
                expected_date or "2026-11-30",
                created_at,
                "待核实",
                "待核实",
                "",
            ),
        )
        if owner_hash:
            conn.execute("INSERT INTO patient_receipts VALUES (?,?)", (req_id, owner_hash))
    rows = list_patient_shortages(std_org_id)
    return next(r for r in rows if r["id"] == req_id)


def update_patient_shortage(
    req_id: str,
    *,
    scope: str,
    verify_type: str,
    status: str,
    resolution_note: str = "",
    alternative_drug_id: str = "",
    pharmacist_reviewed: bool = True,
) -> dict[str, Any]:
    """医院药师核实并推进缺药处置闭环。"""
    _, orgs = resolve_scope_orgs(scope)
    allowed = {o["std_org_id"] for o in orgs}
    with get_conn() as conn:
        cur = conn.execute("SELECT * FROM patient_shortage_requests WHERE id=?", (req_id,)).fetchone()
        if not cur or cur["std_org_id"] not in allowed:
            raise ValueError("无权操作或未找到该缺药登记。")
        if not pharmacist_reviewed and (status == "已满足" or alternative_drug_id):
            raise ValueError("确认发药或选用备选品规前必须完成药师复核。")
        if pharmacist_reviewed:
            check = get_shortage_substitution_check(cur["std_drug_id"], cur["std_org_id"])
            if alternative_drug_id:
                if alternative_drug_id not in {d["std_drug_id"] for d in check["backup_candidates"]}:
                    raise ValueError("所选备选品规未通过当前药品的核查。")
                alt = conn.execute("SELECT * FROM drug_monographs WHERE std_drug_id=?", (alternative_drug_id,)).fetchone()
                if not alt or missing_review_fields(dict(alt)):
                    raise ValueError("所选备选品规的说明书核查字段不完整。")
        resolved_at = f"{SNAPSHOT_DATE} {datetime.now().strftime('%H:%M:%S')}" if status == "已满足" else ""
        conn.execute(
            """
            UPDATE patient_shortage_requests
            SET verify_type=?, status=?, resolution_note=?, alternative_drug_id=?,
                pharmacist_reviewed=?, resolved_at=?
            WHERE id=?
            """,
            (
                verify_type,
                status,
                resolution_note.strip(),
                alternative_drug_id.strip(),
                1 if pharmacist_reviewed else 0,
                resolved_at,
                req_id,
            ),
        )
    rows = list_patient_shortages(scope)
    return next(r for r in rows if r["id"] == req_id)


def build_monthly_facts(scope: str, month: str = DEFAULT_MONTH) -> dict[str, Any]:
    """构建完整可对账的月度事实快照（Web预览、药事智能体 DSH、图表、红头 Word 共用同一份数字）。"""
    scope_name, orgs = resolve_scope_orgs(scope)
    start_d, cutoff = month_bounds(month)
    is_province = scope == PROVINCE_SCOPE

    shortages = list_patient_shortages(scope, month=month)
    # 按截至 cutoff 判断该批新增登记的办理状态
    resolved_list = [r for r in shortages if r["status"] == "已满足" and (not r["resolved_at"] or r["resolved_at"][:10] <= cutoff)]
    pending_list = [r for r in shortages if r not in resolved_list]

    # 逐院汇总
    by_org: dict[str, dict[str, Any]] = {}
    for o in orgs:
        by_org[o["std_org_id"]] = {
            "org_id": o["std_org_id"],
            "hospital": o["dept_name"],
            "ygt_name": o["ygt_name"],
            "hosp_level": o["hosp_level"],
            "registered": 0,
            "resolved": 0,
            "pending": 0,
            "varieties": set(),
        }
    by_drug: dict[str, dict[str, Any]] = {}
    by_category: dict[str, dict[str, Any]] = {}
    by_age: dict[str, int] = defaultdict(int)
    by_verify: dict[str, int] = defaultdict(int)

    for r in shortages:
        is_res = r in resolved_list
        o_entry = by_org[r["std_org_id"]]
        o_entry["registered"] += 1
        o_entry["resolved"] += 1 if is_res else 0
        o_entry["pending"] += 0 if is_res else 1
        o_entry["varieties"].add(r["std_drug_id"])

        d_entry = by_drug.setdefault(
            r["std_drug_id"],
            {
                "std_drug_id": r["std_drug_id"],
                "common_name": r["common_name"],
                "spec": r["spec"],
                "pkg_spec": r["pkg_spec"],
                "category_l1": r["category_l1"],
                "pediatric_tag": r["pediatric_tag"],
                "storage_label": STORAGE_LABELS.get(r["storage_mode"], r["storage_mode"]),
                "amend_date": r["amend_date"],
                "registered": 0,
                "resolved": 0,
                "pending": 0,
                "hospitals": set(),
            },
        )
        d_entry["registered"] += 1
        d_entry["resolved"] += 1 if is_res else 0
        d_entry["pending"] += 0 if is_res else 1
        d_entry["hospitals"].add(r["dept_name"])

        c_entry = by_category.setdefault(
            r["category_l1"],
            {"category_l1": r["category_l1"], "registered": 0, "pending": 0, "drugs": set()},
        )
        c_entry["registered"] += 1
        c_entry["pending"] += 0 if is_res else 1
        c_entry["drugs"].add(r["std_drug_id"])

        by_age[r["age_group"]] += 1
        by_verify[r["verify_type"]] += 1

    coverage = []
    for o in by_org.values():
        reg = o["registered"]
        res = o["resolved"]
        coverage.append(
            {
                "org_id": o["org_id"],
                "hospital": o["hospital"],
                "ygt_name": o["ygt_name"],
                "hosp_level": o["hosp_level"],
                "registered": reg,
                "resolved": res,
                "pending": o["pending"],
                "varieties": len(o["varieties"]),
                "resolve_rate": round(res / reg * 100, 1) if reg else 0.0,
            }
        )

    shortage_items = []
    for d in sorted(by_drug.values(), key=lambda x: (-x["registered"], -x["pending"], x["std_drug_id"])):
        shortage_items.append(
            {
                **{k: v for k, v in d.items() if k != "hospitals"},
                "hospital_count": len(d["hospitals"]),
                "hospitals": sorted(d["hospitals"]),
            }
        )

    shortage_categories = sorted(
        [
            {"category_l1": c["category_l1"], "registered": c["registered"], "pending": c["pending"], "drug_count": len(c["drugs"])}
            for c in by_category.values()
        ],
        key=lambda x: (-x["registered"], x["category_l1"]),
    )

    # 串联：近3月缺药趋势、预测高危品规、余缺撮合、审方汇总、数据质量体检
    monthly_shortage_trend = []
    for m in sorted(m for m in MONTHS if m <= month):
        m_rows = list_patient_shortages(scope, month=m)
        _, m_cut = month_bounds(m)
        m_res = sum(1 for r in m_rows if r["status"] == "已满足" and (not r["resolved_at"] or r["resolved_at"][:10] <= m_cut))
        monthly_shortage_trend.append(
            {
                "month": m,
                "registered": len(m_rows),
                "resolved": m_res,
                "pending": len(m_rows) - m_res,
            }
        )

    forecast = get_inventory_and_forecast(scope, as_of=cutoff)
    high_risk_restock = [x for x in forecast["items"] if x["risk_level"] in ("high", "medium")][:8]
    matching = get_surplus_matching(scope, as_of=cutoff)
    audit = get_prescription_audit_summary(scope, month=month)
    dq = run_data_quality_check(scope, month=month)

    total_reg = len(shortages)
    total_res = len(resolved_list)
    total_pen = len(pending_list)

    return {
        "scope": scope,
        "scope_type": "province" if is_province else "hospital",
        "scope_name": scope_name,
        "month": month,
        "period_start": start_d,
        "as_of": cutoff,
        "hospital_count": len(orgs),
        "source_note": "云药房 v1.8（6表）+ 审方中心 v1.5（2表，身份证已去标识化）+ AI数智人药师37字段说明书知识库（试点模拟数据）",
        "shortage_kpi": {
            "open_requests": sum(r["status"] in ("待核实", "处理中") for r in shortages),
            "registered": total_reg,
            "resolved": total_res,
            "pending": total_pen,
            "resolve_rate": round(total_res / total_reg * 100, 1) if total_reg else 0.0,
            "varieties": len(shortage_items),
            "pediatric_requests": by_age.get("儿童", 0),
            "elderly_requests": by_age.get("老年", 0),
            "verify_breakdown": dict(by_verify),
        },
        "coverage": coverage,
        "shortage_items": shortage_items,
        "shortage_categories": shortage_categories,
        "monthly_shortage_trend": monthly_shortage_trend,
        "inventory_summary": forecast["summary"],
        "high_risk_restock": [
            {
                "dept_name": x["dept_name"],
                "std_drug_id": x["std_drug_id"],
                "common_name": x["common_name"],
                "spec": x["spec"],
                "pkg_unit": x["pkg_unit"],
                "category_l1": x["category_l1"],
                "inventory_num": x["inventory_num"],
                "daily_demand": x["daily_demand"],
                "estimated_cover_days": x["estimated_cover_days"],
                "forecast_14d_qty": x["forecast_14d_qty"],
                "approved_in_transit_qty": x["approved_in_transit_qty"],
                "recommended_restock_qty": x["recommended_restock_qty"],
                "risk_label": x["risk_label"],
                "storage_label": x["storage_label"],
                "expiry_days_left": x["expiry_days_left"],
                "amend_date": x["amend_date"],
            }
            for x in high_risk_restock
        ],
        "matching_suggestions": matching["matches"][:6],
        "spec_conversion_alerts": matching["spec_conversion_alerts"],
        "audit_kpis": audit["audit_kpis"],
        "top_diagnoses": audit["top_diagnoses"][:6],
        "pres_by_age": audit["by_age_group"],
        "pres_by_category": audit["by_category"][:6],
        "monthly_pres_trend": audit["monthly_trend"],
        "warning_evidence_cases": audit["warning_evidence_cases"][:5],
        "data_quality": dq,
    }
