"""确定性药事统计、14 天透明需求预测、跨院余缺撮合与临床备选核查引擎。

全部数字由本模块通过 SQL 与 Python 精确计算，绝不交由大模型编造。
"""

from __future__ import annotations

import calendar
import json
import math
import re
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Any
from uuid import NAMESPACE_URL, uuid4, uuid5

from .config import (
    COMMISSION_ADMIN_SCOPE_MAP,
    DEFAULT_MONTH,
    MONOGRAPH_37_FIELDS,
    MONTHS,
    PROVINCE_NAME,
    PROVINCE_SCOPE,
    SNAPSHOT_DATE,
)
from .db import get_conn
from .hubei_audit_rules_batch1 import (
    BATCH1_DOC_META,
    OFFICIAL_POPUP_TYPES,
    OFFICIAL_RULE_TYPES,
    popup_action_advice,
    popup_to_severity,
)
from .ops_service import record_audit_log

# 当前目录不列院内制剂及仅用于处方双轨抽查的重点监控品规；历史登记和说明书仍按完整主表查询。
ACTIVE_DRUG_CATALOG = "(SELECT * FROM drug_master WHERE release_type <> '院内制剂' AND drug_type <> '重点监控抽查品规')"

STORAGE_LABELS = {
    "normal": "常温密封",
    "cool": "阴凉≤20℃",
    "cold_chain": "2-8℃冷链",
    "light_shield": "遮光密封",
}

SURPLUS_DOC_TYPES = {
    "1": "积压",
    "2": "短缺",
}

SURPLUS_STATES = {
    "0": "待提交",
    "1": "已提交",
    "2": "已上报",
    "3": "已撤单",
    "4": "调拨中",
    "5": "已完成",
}


def resolve_scope_orgs(scope: str) -> tuple[str, list[dict[str, Any]]]:
    """解析权限范围：省卫健委 / 市州卫健委 / 区县卫健局 / 医共体 / 单家医院。"""
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM orgs ORDER BY ygt_id, is_ld_org DESC, dept_id")]
    if scope == PROVINCE_SCOPE:
        return PROVINCE_NAME, rows
    admin_meta = COMMISSION_ADMIN_SCOPE_MAP.get(scope)
    if admin_meta:
        prefix = admin_meta["area_prefix"]
        area_matches = [r for r in rows if str(r.get("area_code") or "").startswith(prefix)]
        if area_matches:
            return admin_meta["label"], area_matches
    # 支持按医共体ID筛选
    ygt_matches = [r for r in rows if r["ygt_id"] == scope]
    if ygt_matches:
        return ygt_matches[0]["ygt_name"], ygt_matches
    org_matches = [r for r in rows if r["std_org_id"] == scope]
    if org_matches:
        return org_matches[0]["dept_name"], org_matches
    raise ValueError(f"未知的统计范围：{scope}")


def get_org(std_org_id: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM orgs WHERE std_org_id=?", (std_org_id,)).fetchone()
    return dict(row) if row else None


def get_alliance_lead_org(std_org_id: str) -> dict[str, Any] | None:
    """返回指定机构所属医共体的牵头医院（中心药房）；若独立建院则返回自身。"""
    with get_conn() as conn:
        org = conn.execute("SELECT * FROM orgs WHERE std_org_id=?", (std_org_id,)).fetchone()
        if not org:
            return None
        if org["is_ld_org"] == "1":
            return dict(org)
        lead = conn.execute(
            "SELECT * FROM orgs WHERE ygt_id=? AND is_ld_org='1' ORDER BY dept_id LIMIT 1",
            (org["ygt_id"],),
        ).fetchone()
        return dict(lead) if lead else dict(org)


def resolve_shortage_review_orgs(scope: str) -> tuple[str, list[dict[str, Any]]]:
    """解析缺药审批汇聚范围：省/市/县卫健委与医共体牵头院汇聚辖区机构，成员机构仅看本院。"""
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM orgs ORDER BY ygt_id, is_ld_org DESC, dept_id")]
    if scope == PROVINCE_SCOPE:
        return PROVINCE_NAME, rows
    admin_meta = COMMISSION_ADMIN_SCOPE_MAP.get(scope)
    if admin_meta:
        prefix = admin_meta["area_prefix"]
        area_matches = [r for r in rows if str(r.get("area_code") or "").startswith(prefix)]
        if area_matches:
            return admin_meta["label"], area_matches
    ygt_matches = [r for r in rows if r["ygt_id"] == scope]
    if ygt_matches:
        return ygt_matches[0]["ygt_name"], ygt_matches
    org = next((r for r in rows if r["std_org_id"] == scope), None)
    if not org:
        raise ValueError(f"未知的统计范围：{scope}")
    if org["is_ld_org"] == "1":
        alliance = [r for r in rows if r["ygt_id"] == org["ygt_id"]]
        return org["ygt_name"], alliance
    return org["dept_name"], [org]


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


def _attach_monograph_briefs(conn, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not items:
        return items
    mono_rows = {
        r["std_drug_id"]: (str(r["indication"] or "").strip(), str(r["dosage"] or "").strip())
        for r in conn.execute("SELECT std_drug_id, indication, dosage FROM drug_monographs").fetchall()
    }
    for item in items:
        ind, dos = mono_rows.get(item["std_drug_id"], ("", ""))
        item["indication_short"] = ind.split("。")[0][:44].strip() if ind else ""
        item["dosage_short"] = dos.split("。")[0][:44].strip() if dos else ""
    return items


def list_drugs(
    query: str = "",
    category: str = "",
    drug_type: str = "",
    org_id: str = "",
    as_of: str = SNAPSHOT_DATE,
) -> list[dict[str, Any]]:
    org_clean = org_id.strip()
    params: list[Any] = []
    if org_clean:
        snap_sql = inventory_snapshot_sql(as_of)
        sql = f"""
            SELECT m.*,
                   d.std_org_id AS std_org_id,
                   d.id AS dir_id,
                   d.province_id,
                   d.is_unified_using,
                   d.purchase_price AS org_purchase_price,
                   d.company_name_ps AS dir_company_name_ps,
                   d.offline_flag,
                   inv.his_code,
                   inv.hosp_list_id,
                   inv.hosp_name,
                   inv.hosp_campus_area_name,
                   inv.inventory_num,
                   inv.threshold_num,
                   inv.expend_num,
                   inv.batch_no,
                   inv.expire_date,
                   inv.expiry_days_left,
                   inv.inventory_date,
                   inv.snapshot_rows,
                   COALESCE(NULLIF(inv.company_name_ps, ''), d.company_name_ps) AS company_name_ps
            FROM ygt_drug_directory d
            JOIN {ACTIVE_DRUG_CATALOG} m ON m.std_drug_id = d.std_drug_id
            LEFT JOIN (
                SELECT std_org_id,
                       std_drug_id,
                       MAX(his_code) AS his_code,
                       MAX(hosp_list_id) AS hosp_list_id,
                       MAX(hosp_name) AS hosp_name,
                       MAX(hosp_campus_area_name) AS hosp_campus_area_name,
                       CASE WHEN MAX(snapshot_rows) = 1 THEN MAX(inventory_num) ELSE NULL END AS inventory_num,
                       MAX(threshold_num) AS threshold_num,
                       MAX(expend_num) AS expend_num,
                       MAX(batch_no) AS batch_no,
                       MIN(expire_date) AS expire_date,
                       MIN(days_to_expiry) AS expiry_days_left,
                       MAX(inventory_date) AS inventory_date,
                       MAX(company_name_ps) AS company_name_ps,
                       MAX(snapshot_rows) AS snapshot_rows
                FROM {snap_sql}
                WHERE std_org_id = ?
                GROUP BY std_org_id, std_drug_id
            ) inv ON inv.std_org_id = d.std_org_id AND inv.std_drug_id = d.std_drug_id
            WHERE d.std_org_id = ?
        """
        params.extend([org_clean, org_clean])
        if query.strip():
            q = f"%{query.strip()}%"
            sql += (
                " AND (m.common_name LIKE ? OR m.trade_name LIKE ? OR m.license_info LIKE ?"
                " OR m.barcode_69 LIKE ? OR m.medicare_code LIKE ? OR m.category_l1 LIKE ?"
                " OR COALESCE(inv.his_code, '') LIKE ? OR COALESCE(d.province_id, '') LIKE ?"
                " OR COALESCE(d.company_name_ps, '') LIKE ?)"
            )
            params.extend([q, q, q, q, q, q, q, q, q])
        if category.strip():
            sql += " AND m.category_l1 = ?"
            params.append(category.strip())
        if drug_type.strip():
            sql += " AND m.drug_type = ?"
            params.append(drug_type.strip())
        sql += " ORDER BY m.std_drug_id"
        with get_conn() as conn:
            rows = []
            for r in conn.execute(sql, params):
                item = dict(r)
                if item.get("org_purchase_price") is not None:
                    item["purchase_price"] = item["org_purchase_price"]
                rows.append(item)
            limits = _reportable_surplus(conn, org_clean, {r["std_drug_id"]: r for r in rows})
            for item in rows:
                item["reportable_surplus_qty"] = limits[item["std_drug_id"]]
            return _attach_monograph_briefs(conn, rows)

    sql = f"SELECT * FROM {ACTIVE_DRUG_CATALOG} WHERE 1=1"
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
        return _attach_monograph_briefs(conn, [dict(r) for r in conn.execute(sql, params)])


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
    """返回完整药品说明书、主数据编码、DDI 规则、同组备选参考及各院库存。"""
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
                f"SELECT * FROM {ACTIVE_DRUG_CATALOG} WHERE substitution_group=? AND std_drug_id!=? ORDER BY std_drug_id",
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
                JOIN {ACTIVE_DRUG_CATALOG} d ON d.std_drug_id = i.std_drug_id
                WHERE i.days_to_expiry > ? AND i.snapshot_rows=1 AND i.std_drug_id = ? AND i.std_org_id != ? AND i.inventory_num > i.threshold_num
                ORDER BY same_alliance DESC, i.days_to_expiry ASC, i.inventory_num DESC
                """,
                (org_info["ygt_id"], EXPIRY_SAFETY_BUFFER_DAYS, std_drug_id, std_org_id),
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
        "clinical_disclaimer": "以下仅为基于药品说明书与库存数据的院内/医共体备选参考，须经医师及药师临床评估确认，系统不自动替代处方决策。",
        "target_ddi_rules": detail["ddi_rules"],
        "backup_candidates": candidates,
        "same_drug_transfer_sources": transfer_sources,
        "transfer_expiry_buffer_days": EXPIRY_SAFETY_BUFFER_DAYS,
    }


EXPIRY_SAFETY_BUFFER_DAYS = 14

FORECAST_SCENARIOS: dict[str, dict[str, Any]] = {
    "baseline": {
        "id": "baseline",
        "label": "常规基线",
        "default_surge_pct": 0,
        "scope_desc": "按近30日核定消耗与近14日门急诊处方环比趋势测算",
    },
    "winter_respiratory": {
        "id": "winter_respiratory",
        "label": "秋冬呼吸道高峰",
        "default_surge_pct": 35,
        "scope_desc": "呼吸系统、抗感染、感冒清热中成药及儿童退热品种需求上浮",
    },
    "chronic_holiday": {
        "id": "chronic_holiday",
        "label": "寒潮慢病备药",
        "default_surge_pct": 25,
        "scope_desc": "心血管、降糖代谢及慢病长期用药集中开方需求上浮",
    },
    "all_surge": {
        "id": "all_surge",
        "label": "全域应急压测",
        "default_surge_pct": 20,
        "scope_desc": "全品类门急诊需求同步上浮压力测试",
    },
}


def list_forecast_scenarios() -> list[dict[str, Any]]:
    return [dict(v) for v in FORECAST_SCENARIOS.values()]


def _scenario_surge_multiplier(row: dict[str, Any], scenario_id: str, surge_pct: int) -> tuple[float, bool]:
    if scenario_id == "baseline" or surge_pct <= 0:
        return 1.0, False
    cat = row.get("category_l1") or ""
    drug_id = row.get("std_drug_id") or ""
    affected = False
    if scenario_id == "winter_respiratory":
        affected = cat in ("呼吸系统", "全身用抗感染药", "内科（中成药）") or drug_id in ("YP-1001", "YP-1002")
    elif scenario_id == "chronic_holiday":
        affected = cat in ("消化道和代谢", "心血管系统") or drug_id in ("YP-1016", "YP-1017")
    elif scenario_id == "all_surge":
        affected = True
    return ((1.0 + surge_pct / 100.0) if affected else 1.0), affected


def _expiry_losses(
    available: float, expiry_days: int, incoming: list[tuple[int, int | None]], daily: float, horizon: int,
) -> dict[int, float]:
    """记录预测期内到期时仍未消耗的数量。在途批次沿用第 1 天到货的假设，按先到期先用计算。"""
    expiring: dict[int, float] = {}
    if available > 0 and 0 < expiry_days <= horizon:
        expiring[expiry_days] = available
    expired_on_arrival = 0
    for qty, days in incoming:
        if days is None or days > horizon:
            continue
        if days <= 1:
            expired_on_arrival += qty
        else:
            # 第 1 天到货，效期内的在途批次参与当天预测消耗。
            expiring[days] = expiring.get(days, 0) + qty
    if not expiring and not expired_on_arrival:
        return {}

    losses = {}
    for day in range(1, horizon + 1):
        demand = daily
        for expiry in sorted(expiring):
            used = min(demand, expiring[expiry])
            expiring[expiry] -= used
            demand -= used
        unused = round(expiring.pop(day, 0), 6)
        if day == 1:
            unused += expired_on_arrival
        if unused > 0:
            losses[day] = unused
    return losses


def _compute_demand_and_risk(
    *,
    available: float,
    threshold_num: float,
    lead_days: int,
    review_days: int,
    incoming: list[tuple[int, int | None]],
    expiry_days: int,
    effective_daily: float,
) -> dict[str, Any]:
    horizon_days = lead_days + review_days
    forecast_14d = math.ceil(effective_daily * 14)
    cycle_demand = math.ceil(effective_daily * horizon_days)
    safety_stock = max(int(threshold_num * 0.5), math.ceil(effective_daily * 4))
    target_stock = cycle_demand + safety_stock
    losses = _expiry_losses(available, expiry_days, incoming, effective_daily, max(14, horizon_days))
    planning_stock = round(available + sum(qty for qty, _ in incoming) - sum(losses.values()), 6)
    recommended_restock = max(0, math.ceil(target_stock - planning_stock))
    cover_days = round(available / effective_daily, 1) if effective_daily > 0 else 999.0
    cover_days = min(cover_days, max(0, expiry_days)) if available > 0 else 0

    if available == 0 or cover_days < 5:
        risk_level = "high"
        risk_label = "断货高危"
    elif available < threshold_num or cover_days < 14:
        risk_level = "medium"
        risk_label = "库存预警"
    else:
        risk_level = "safe"
        risk_label = "供应平稳"

    return {
        "horizon_days": horizon_days,
        "forecast_14d_qty": forecast_14d,
        "cycle_demand": cycle_demand,
        "safety_stock": safety_stock,
        "target_stock": target_stock,
        "expiry_losses": losses,
        "recommended_restock_qty": recommended_restock,
        "estimated_cover_days": cover_days,
        "risk_level": risk_level,
        "risk_label": risk_label,
    }


def _allocate_same_drug_transfers(all_items: list[dict[str, Any]]) -> dict[tuple[str, str], dict[str, Any]]:
    """按与跨院余缺撮合完全一致的优先级（同医共体→临期→余量），测算各缺口机构可获同品规调剂覆盖量。"""
    by_drug: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in all_items:
        by_drug[row["std_drug_id"]].append(row)

    allocated: dict[tuple[str, str], dict[str, Any]] = {}
    for drug_id, rows in by_drug.items():
        needy = [r for r in rows if r["risk_level"] in ("high", "medium") and r["recommended_restock_qty"] > 0]
        donors = [
            r
            for r in rows
            if r["risk_level"] == "safe"
            and (r["inventory_num"] - r["threshold_num"]) >= 15
            and (not r["near_expiry"] or r["expiry_days_left"] > EXPIRY_SAFETY_BUFFER_DAYS)
        ]
        remaining = {d["id"]: d["inventory_num"] - d["threshold_num"] for d in donors}

        for req in needy:
            ranked_donors = sorted(
                [d for d in donors if d["std_org_id"] != req["std_org_id"] and remaining[d["id"]] > 0],
                key=lambda d: (0 if d["ygt_id"] == req["ygt_id"] else 1, 0 if d["near_expiry"] else 1, -d["inventory_num"]),
            )
            if not ranked_donors:
                continue

            for cand_donor in ranked_donors:
                cand_surplus = max(0, cand_donor["inventory_num"] - cand_donor["threshold_num"])
                raw_suggest = min(req["recommended_restock_qty"], remaining[cand_donor["id"]], max(10, int(cand_surplus * 0.6)))
                if raw_suggest <= 0:
                    continue
                usable_days = max(0, cand_donor["expiry_days_left"] - EXPIRY_SAFETY_BUFFER_DAYS)
                capped = False
                if cand_donor["near_expiry"]:
                    if usable_days <= 0:
                        continue
                    if req["daily_demand"] > 0:
                        cand_cap = int(req["daily_demand"] * usable_days)
                        if cand_cap <= 0:
                            continue
                        if raw_suggest > cand_cap:
                            raw_suggest = cand_cap
                            capped = True
                remaining[cand_donor["id"]] -= raw_suggest
                allocated[(req["std_org_id"], drug_id)] = {
                    "qty": raw_suggest,
                    "donor_org": cand_donor["dept_name"],
                    "donor_org_id": cand_donor["std_org_id"],
                    "same_alliance": cand_donor["ygt_id"] == req["ygt_id"],
                    "donor_near_expiry": cand_donor["near_expiry"],
                    "expiry_capped": capped,
                }
                break
    return allocated


def _build_projection_14d(
    *,
    snap_dt: date,
    available: float,
    threshold_num: int,
    transit: int,
    transfer_cover_qty: int,
    net_procure_qty: int,
    lead_days: int,
    effective_daily: float,
    expiry_losses: dict[int, float],
) -> tuple[list[dict[str, Any]], int | None, int | None]:
    """生成 Day 0 至 Day +14 的不补货耗尽线 vs 调剂(2日达)+采购(提前期达)补齐线。"""
    points: list[dict[str, Any]] = []
    stockout_day: int | None = 0 if available <= 0 else None
    below_threshold_day: int | None = 0 if available < threshold_num else None
    procure_day = max(2, lead_days)

    expired = 0.0
    for d in range(15):
        dt_label = (snap_dt + timedelta(days=d)).strftime("%m-%d")
        in_transit_arrived = transit if d >= 1 else 0
        expired += expiry_losses.get(d, 0)
        balance = available + in_transit_arrived - expired - effective_daily * d
        no_action = max(0.0, round(balance, 1))
        if stockout_day is None and no_action <= 0 and effective_daily > 0:
            stockout_day = d
        if below_threshold_day is None and no_action < threshold_num and effective_daily > 0:
            below_threshold_day = d

        transfer_arrived = transfer_cover_qty if d >= 2 else 0
        procure_arrived = net_procure_qty if d >= procure_day else 0
        planned = max(
            0.0,
            round(balance + transfer_arrived + procure_arrived, 1),
        )
        points.append(
            {
                "day": d,
                "date": dt_label,
                "no_action_stock": no_action,
                "planned_stock": planned,
                "threshold": threshold_num,
            }
        )
    return points, stockout_day, below_threshold_day


def get_inventory_and_forecast(
    scope: str,
    *,
    query: str = "",
    risk_filter: str = "",
    category: str = "",
    as_of: str = SNAPSHOT_DATE,
    scenario: str = "baseline",
    surge_pct: int | None = None,
) -> dict[str, Any]:
    """库存监测 + 14 天透明需求预测、多情景推演与调剂/采购分流建议（纯 Python 确定性计算）。"""
    scen_id = (scenario or "baseline").strip()
    if scen_id not in FORECAST_SCENARIOS:
        raise ValueError(f"不支持的预测推演情景：{scen_id}")
    scen_meta = FORECAST_SCENARIOS[scen_id]
    eff_surge_pct = 0 if scen_id == "baseline" else (
        scen_meta["default_surge_pct"] if surge_pct is None else int(surge_pct)
    )
    if eff_surge_pct < 0 or eff_surge_pct > 100:
        raise ValueError("需求上浮比例须在 0%–100% 之间")

    scope_name, orgs = resolve_scope_orgs(scope)
    scope_org_ids = {o["std_org_id"] for o in orgs}

    snap_dt = date.fromisoformat(as_of)
    d14_start = (snap_dt - timedelta(days=13)).isoformat()
    d28_start = (snap_dt - timedelta(days=27)).isoformat()
    d14_prev_end = (snap_dt - timedelta(days=14)).isoformat()

    with get_conn() as conn:
        all_inv_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT i.*, o.dept_name, o.ygt_id, o.ygt_name, o.hosp_level, o.area_name,
                       d.common_name, d.trade_name, d.dose_form, d.spec, d.pkg_spec, d.pkg_unit,
                       d.convrat, d.manufacturer, d.drug_type, d.category_l1, d.category_l2,
                       d.release_type, d.storage_mode, d.storage_note, d.pediatric_tag,
                       d.pregnancy_tag, d.elderly_tag, d.amend_date, d.medicare_code, d.license_info,
                       d.image_url
                FROM {inventory_snapshot_sql(as_of)} i
                JOIN orgs o ON o.std_org_id = i.std_org_id
                JOIN {ACTIVE_DRUG_CATALOG} d ON d.std_drug_id = i.std_drug_id
                ORDER BY i.std_drug_id, o.ygt_id, o.is_ld_org DESC
                """
            )
        ]

        # 近14天 & 前14天门急诊处方量（按全省读取以同步支撑跨院可调剂余量池测算）
        pres_recent: dict[tuple[str, str], float] = defaultdict(float)
        pres_prev: dict[tuple[str, str], float] = defaultdict(float)
        for r in conn.execute(
            """
            SELECT std_org_id, std_drug_id,
                   SUM(CASE WHEN pres_date >= ? THEN disp_qty ELSE 0 END) AS qty_r14,
                   SUM(CASE WHEN pres_date BETWEEN ? AND ? THEN disp_qty ELSE 0 END) AS qty_p14
            FROM outp_pres_detail_clean
            WHERE pres_date BETWEEN ? AND ?
            GROUP BY std_org_id, std_drug_id
            """,
            (d14_start, d28_start, d14_prev_end, d28_start, as_of),
        ):
            pres_recent[(r["std_org_id"], r["std_drug_id"])] = float(r["qty_r14"] or 0)
            pres_prev[(r["std_org_id"], r["std_drug_id"])] = float(r["qty_p14"] or 0)

        # 近14天未满足的患者缺药量（修正缺货压低真实消耗的偏差）
        unmet_14d: dict[tuple[str, str], int] = defaultdict(int)
        for r in conn.execute(
            """
            SELECT std_org_id, std_drug_id, SUM(requested_qty) AS unmet_qty
            FROM patient_shortage_requests
            WHERE substr(created_at, 1, 10) BETWEEN ? AND ?
                  AND status IN ('待核实', '处理中')
            GROUP BY std_org_id, std_drug_id
            """,
            (d14_start, as_of),
        ):
            unmet_14d[(r["std_org_id"], r["std_drug_id"])] = int(r["unmet_qty"] or 0)

        # 截止当日已经出库、尚未入库的核准调拨余额（云药房 2.5）。
        in_transit: dict[tuple[str, str], list[tuple[int, int | None]]] = defaultdict(list)
        for r in conn.execute(
            """
            SELECT std_org_id, std_drug_id, MAX(0, out_quantity - CASE WHEN warehouse_time != '' AND substr(warehouse_time,1,10) <= ? THEN in_quantity ELSE 0 END) AS qty,
                   CAST(julianday(out_expire_date) - julianday(?) AS INTEGER) AS expiry_days
            FROM ygt_dispatch_apply
            WHERE outbound_time != '' AND substr(outbound_time,1,10) <= ? AND substr(submit_time,1,10) <= ? AND state = '2'
            """,
            (as_of, as_of, as_of, as_of),
        ):
            in_transit[(r["std_org_id"], r["std_drug_id"])].append((r["qty"], r["expiry_days"]))

    scoped_raw_rows = [r for r in all_inv_rows if r["std_org_id"] in scope_org_ids]
    unavailable_keys = set()
    province_calc_items: list[dict[str, Any]] = []

    for row in all_inv_rows:
        if row["snapshot_rows"] > 1 or row["days_to_expiry"] is None:
            if row["std_org_id"] in scope_org_ids:
                unavailable_keys.add((row["std_org_id"], row["std_drug_id"]))
            continue

        key = (row["std_org_id"], row["std_drug_id"])
        qty_r14 = pres_recent.get(key, 0.0)
        qty_p14 = pres_prev.get(key, 0.0)
        unmet = unmet_14d.get(key, 0)
        incoming = in_transit.get(key, [])
        transit = sum(qty for qty, _ in incoming)

        # 以 30 天核定消耗为日均基线，与近 14 天门急诊处方日均趋势融合（受限幅 0.75~1.60 防噪）
        base_daily_expend = float(row["expend_num"]) / 30.0
        daily_pres_r14 = qty_r14 / 14.0
        daily_pres_p14 = qty_p14 / 14.0
        trend_ratio = (
            min(1.60, max(0.75, daily_pres_r14 / daily_pres_p14))
            if daily_pres_p14 > 0.1
            else 1.0
        )
        shortage_uplift_daily = (unmet / 14.0) * 1.5
        baseline_daily = round(
            max(base_daily_expend, daily_pres_r14) * trend_ratio + shortage_uplift_daily,
            2,
        )

        scen_mult, scen_affected = _scenario_surge_multiplier(row, scen_id, eff_surge_pct)
        effective_daily = baseline_daily if scen_mult == 1.0 else round(baseline_daily * scen_mult, 2)

        available = float(row["inventory_num"]) if row["days_to_expiry"] > 0 else 0.0
        lead_days = int(row["lead_time_days"])
        review_days = int(row["review_cycle_days"])
        expiry_days_left = row["days_to_expiry"]

        base_calc = _compute_demand_and_risk(
            available=available,
            threshold_num=float(row["threshold_num"]),
            lead_days=lead_days,
            review_days=review_days,
            incoming=incoming,
            expiry_days=expiry_days_left,
            effective_daily=baseline_daily,
        )
        curr_calc = (
            base_calc
            if scen_mult == 1.0
            else _compute_demand_and_risk(
                available=available,
                threshold_num=float(row["threshold_num"]),
                lead_days=lead_days,
                review_days=review_days,
                incoming=incoming,
                expiry_days=expiry_days_left,
                effective_daily=effective_daily,
            )
        )

        horizon_days = curr_calc["horizon_days"]
        target_stock = curr_calc["target_stock"]
        cycle_demand = curr_calc["cycle_demand"]
        safety_stock = curr_calc["safety_stock"]
        recommended_restock = curr_calc["recommended_restock_qty"]
        expiry_losses = curr_calc["expiry_losses"]
        expiry_adjustment = f" + 到期未用{sum(expiry_losses.values()):g}" if expiry_losses else ""
        risk_rank = {"safe": 0, "medium": 1, "high": 2}
        is_newly_high = curr_calc["risk_level"] == "high" and base_calc["risk_level"] != "high"
        is_risk_escalated = risk_rank[curr_calc["risk_level"]] > risk_rank[base_calc["risk_level"]]

        scen_note = (
            f"情景推演：{scen_meta['label']}（目标品类 +{eff_surge_pct}%），供药政与药师预判核定"
            if scen_affected
            else "基线测算（近90日样本，融合门急诊处方趋势与缺药修正），供药师核定"
        )
        formula_prefix = (
            f"[{scen_meta['label']} ×{scen_mult:.2f}] "
            if scen_affected
            else ""
        )

        province_calc_items.append(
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
                "image_url": row.get("image_url") or "",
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
                "license_info": row["license_info"],
                "inventory_num": int(available),
                "threshold_num": int(row["threshold_num"]),
                "expend_30d": int(row["expend_num"]),
                "batch_no": row["batch_no"],
                "expire_date": row["expire_date"],
                "expiry_days_left": expiry_days_left,
                "near_expiry": 0 < expiry_days_left < 90,
                "daily_demand": effective_daily,
                "baseline_daily_demand": baseline_daily,
                "trend_pct": round((trend_ratio - 1.0) * 100, 1),
                "estimated_cover_days": curr_calc["estimated_cover_days"],
                "baseline_cover_days": base_calc["estimated_cover_days"],
                "forecast_14d_qty": curr_calc["forecast_14d_qty"],
                "baseline_forecast_14d_qty": base_calc["forecast_14d_qty"],
                "approved_in_transit_qty": transit,
                "recommended_restock_qty": recommended_restock,
                "baseline_restock_qty": base_calc["recommended_restock_qty"],
                "risk_level": curr_calc["risk_level"],
                "baseline_risk_level": base_calc["risk_level"],
                "risk_label": curr_calc["risk_label"],
                "is_scenario_affected": scen_affected,
                "scenario_multiplier": round(scen_mult, 2),
                "is_newly_high_risk": is_newly_high,
                "is_risk_escalated": is_risk_escalated,
                "confidence_note": scen_note,
                "_lead_days": lead_days,
                "_expiry_losses": expiry_losses,
                "formula_breakdown": {
                    "base_daily_expend": round(base_daily_expend, 2),
                    "pres_recent_14d_qty": round(qty_r14, 1),
                    "pres_prev_14d_qty": round(qty_p14, 1),
                    "trend_multiplier": round(trend_ratio, 2),
                    "scenario_id": scen_id,
                    "scenario_label": scen_meta["label"],
                    "scenario_surge_pct": eff_surge_pct if scen_affected else 0,
                    "scenario_multiplier": round(scen_mult, 2),
                    "unmet_shortage_14d": unmet,
                    "lead_time_days": lead_days,
                    "review_cycle_days": review_days,
                    "cycle_demand": cycle_demand,
                    "safety_stock": safety_stock,
                    "target_stock": target_stock,
                    "in_transit": transit,
                    "formula_text": f"{formula_prefix}目标库存({target_stock}) = 补货周期{horizon_days}天预计需求({cycle_demand}) + 安全库存({safety_stock})；建议备药 = max(0, {target_stock} - 现存{available:g} - 在途{transit}{expiry_adjustment})，向上取整为 {recommended_restock}{row['pkg_unit']}",
                },
            }
        )

    # 所有接收院先统一排队，批次分配完成后才按机构范围和搜索条件展示。
    province_calc_items.sort(key=lambda r: (
        {"high": 0, "medium": 1, "safe": 2}[r["risk_level"]], r["estimated_cover_days"],
        r["std_drug_id"], r["std_org_id"],
    ))
    transfer_alloc = _allocate_same_drug_transfers(province_calc_items)

    scoped_all_items: list[dict[str, Any]] = []
    for item in province_calc_items:
        if item["std_org_id"] not in scope_org_ids:
            continue
        lead_days = item.pop("_lead_days")
        item_license = item.pop("license_info", "")
        alloc = transfer_alloc.get((item["std_org_id"], item["std_drug_id"]))
        restock_qty = item["recommended_restock_qty"]
        transfer_qty = min(restock_qty, int(alloc["qty"])) if alloc else 0
        net_procure = max(0, restock_qty - transfer_qty)
        if restock_qty <= 0:
            supply_action = "none"
        elif transfer_qty >= restock_qty:
            supply_action = "transfer_full"
        elif transfer_qty > 0:
            supply_action = "transfer_partial"
        else:
            supply_action = "procure_only"

        proj_14d, stockout_day, below_thresh_day = _build_projection_14d(
            snap_dt=snap_dt,
            available=float(item["inventory_num"]),
            threshold_num=item["threshold_num"],
            transit=item["approved_in_transit_qty"],
            transfer_cover_qty=transfer_qty,
            net_procure_qty=net_procure,
            lead_days=lead_days,
            effective_daily=item["daily_demand"],
            expiry_losses=item.pop("_expiry_losses"),
        )

        item["transfer_cover_qty"] = transfer_qty
        item["net_procure_qty"] = net_procure
        item["suggested_donor_org"] = alloc["donor_org"] if alloc else ""
        item["suggested_donor_org_id"] = alloc["donor_org_id"] if alloc else ""
        item["transfer_expiry_capped"] = bool(alloc and alloc["expiry_capped"])
        item["same_alliance_cover"] = bool(alloc["same_alliance"]) if alloc else False
        item["donor_near_expiry"] = bool(alloc["donor_near_expiry"]) if alloc else False
        item["supply_action"] = supply_action
        item["stockout_day"] = stockout_day
        item["below_threshold_day"] = below_thresh_day
        item["projection_14d"] = proj_14d
        item["formula_breakdown"]["transfer_cover_qty"] = transfer_qty
        item["formula_breakdown"]["net_procure_qty"] = net_procure
        item["_search_license"] = item_license
        scoped_all_items.append(item)

    q_low = query.strip().lower()
    cat_clean = category.strip()
    rf_clean = risk_filter.strip()
    items: list[dict[str, Any]] = []
    for item in scoped_all_items:
        lic = item.pop("_search_license", "")
        if q_low and not any(
            q_low in str(val).lower()
            for val in (
                item.get("common_name", ""),
                item.get("trade_name", ""),
                item.get("spec", ""),
                item.get("std_drug_id", ""),
                item.get("dept_name", ""),
                item.get("category_l1", ""),
                lic,
            )
        ):
            continue
        if cat_clean and item["category_l1"] != cat_clean:
            continue
        if rf_clean:
            if rf_clean in ("high", "medium", "safe") and item["risk_level"] != rf_clean:
                continue
            elif rf_clean == "near_expiry" and not item["near_expiry"]:
                continue
            elif rf_clean == "newly_high" and not item["is_newly_high_risk"]:
                continue
            elif rf_clean == "escalated" and not item["is_risk_escalated"]:
                continue
            elif rf_clean == "transferable" and item["transfer_cover_qty"] <= 0:
                continue
            elif rf_clean == "procure_needed" and item["net_procure_qty"] <= 0:
                continue
        items.append(item)

    high_cnt = sum(1 for x in scoped_all_items if x["risk_level"] == "high")
    med_cnt = sum(1 for x in scoped_all_items if x["risk_level"] == "medium")
    base_high_cnt = sum(1 for x in scoped_all_items if x["baseline_risk_level"] == "high")
    base_med_cnt = sum(1 for x in scoped_all_items if x["baseline_risk_level"] == "medium")
    total_restock = sum(x["recommended_restock_qty"] for x in scoped_all_items)
    base_total_restock = sum(x["baseline_restock_qty"] for x in scoped_all_items)
    total_transfer = sum(x["transfer_cover_qty"] for x in scoped_all_items)
    total_procure = sum(x["net_procure_qty"] for x in scoped_all_items)

    summary = {
        "total_records": len(scoped_all_items),
        "filtered_count": len(items),
        "unconfirmed_count": len(unavailable_keys),
        "snapshot_available": bool(scoped_all_items),
        "scenario": scen_id,
        "scenario_label": scen_meta["label"],
        "surge_pct": eff_surge_pct,
        "high_risk_count": high_cnt,
        "baseline_high_risk_count": base_high_cnt,
        "delta_high_risk_count": high_cnt - base_high_cnt,
        "newly_high_risk_count": sum(1 for x in scoped_all_items if x["is_newly_high_risk"]),
        "medium_risk_count": med_cnt,
        "alert_count": high_cnt + med_cnt,
        "baseline_alert_count": base_high_cnt + base_med_cnt,
        "delta_alert_count": (high_cnt + med_cnt) - (base_high_cnt + base_med_cnt),
        "escalated_count": sum(1 for x in scoped_all_items if x["is_risk_escalated"]),
        "zero_stock_count": sum(1 for x in scoped_all_items if x["inventory_num"] == 0),
        "near_expiry_count": sum(1 for x in scoped_all_items if x["near_expiry"]),
        "cold_chain_alert_count": sum(
            1 for x in scoped_all_items if x["storage_mode"] == "cold_chain" and (x["risk_level"] != "safe" or x["near_expiry"])
        ),
        "total_forecast_14d_qty": sum(x["forecast_14d_qty"] for x in scoped_all_items),
        "total_restock_qty": total_restock,
        "baseline_total_restock_qty": base_total_restock,
        "delta_restock_qty": total_restock - base_total_restock,
        "restock_variety_count": len({x["std_drug_id"] for x in scoped_all_items if x["recommended_restock_qty"] > 0}),
        "total_transfer_cover_qty": total_transfer,
        "transfer_cover_item_count": sum(1 for x in scoped_all_items if x["transfer_cover_qty"] > 0),
        "transfer_cover_rate": round(total_transfer / total_restock * 100, 1) if total_restock > 0 else 0.0,
        "total_net_procure_qty": total_procure,
        "procure_item_count": sum(1 for x in scoped_all_items if x["net_procure_qty"] > 0),
        "procure_variety_count": len({x["std_drug_id"] for x in scoped_all_items if x["net_procure_qty"] > 0}),
    }
    return {
        "scope": scope,
        "scope_name": scope_name,
        "as_of": as_of,
        "scenario": {
            "id": scen_id,
            "label": scen_meta["label"],
            "surge_pct": eff_surge_pct,
            "scope_desc": scen_meta["scope_desc"],
        },
        "scenarios": list_forecast_scenarios(),
        "summary": summary,
        "items": items,
    }


def _trim_excerpt(text: str, limit: int = 96) -> str:
    clean = re.sub(r"\s+", " ", (text or "").strip())
    if len(clean) <= limit:
        return clean
    return clean[: limit - 1].rstrip("，、；。 ") + "…"


def _parse_strength_mg(spec: str) -> float | None:
    """解析单一固体制剂规格含量并折算为 mg，用于同通用名异规格换算提醒。"""
    s = (spec or "").strip()
    if not s or ":" in s or "：" in s or "/" in s:
        return None
    head = s.split("×")[0].split("*")[0].strip()
    m = re.match(r"^(\d+(?:\.\d+)?)\s*(g|mg|μg|ug)$", head, flags=re.I)
    if not m:
        return None
    val = float(m.group(1))
    unit = m.group(2).lower()
    if unit == "g":
        return val * 1000.0
    if unit == "mg":
        return val
    return val * 0.001


def _format_ratio(ratio: float) -> str:
    if abs(ratio - round(ratio)) < 0.02:
        return str(int(round(ratio)))
    return f"{ratio:.2f}".rstrip("0").rstrip(".")


_FORM_SUFFIX_RE = re.compile(
    r"(?:缓释片|控释片|肠溶片|咀嚼片|分散片|泡腾片|含片|片|硬胶囊剂|硬胶囊|软胶囊|胶囊|干混悬剂|口服混悬液|混悬液|颗粒|吸入气雾剂|气雾剂|注射液(?:\([^)]*\))?|合剂(?:\（[^）]*\）)?)$"
)


def _generic_stem(common_name: str) -> str:
    """去除剂型/释药后缀提取通用名有效成分词干，用于识别同成分异剂型（如普通片 vs 缓释片）。"""
    clean = re.sub(r"（[^）]*）|\([^)]*\)", "", (common_name or "").strip())
    stem = _FORM_SUFFIX_RE.sub("", clean).strip()
    return stem or clean


def _build_counseling_pack(
    *,
    mode: str,
    target_master: dict[str, Any],
    candidate_master: dict[str, Any],
    candidate_mono: dict[str, Any],
    ddi_alerts: list[dict[str, Any]],
    clinician_checks: list[dict[str, str]],
    conversion_note: str = "",
    age_groups: list[str] | None = None,
    donor_org: str = "",
    receiver_org: str = "",
) -> dict[str, Any]:
    """基于药品说明书与 DDI 库生成医护调前把关 + 患者调后用药交代包。"""
    ages = age_groups or []
    storage_txt = _trim_excerpt(candidate_mono.get("storage") or candidate_master.get("storage_note") or "", 80)
    dosage_txt = _trim_excerpt(candidate_mono.get("dosage") or "", 92)
    child_txt = _trim_excerpt(candidate_mono.get("warningsChildren") or "", 86)
    elder_txt = _trim_excerpt(candidate_mono.get("warningsOlder") or "", 86)
    warn_txt = _trim_excerpt(candidate_mono.get("warnings") or candidate_mono.get("precaution") or "", 88)

    patient_guidance: list[str] = []
    if mode == "L2_conditional" and conversion_note:
        patient_guidance.append(
            f"【规格变化核对】本次调配为「{candidate_master['common_name']}（{candidate_master['spec']}）」，与原规格（{target_master['spec']}）不同；请按医师新开处方核对每次服用数量，切勿沿用旧药盒吃法。"
        )
    elif mode == "L2_blocked":
        patient_guidance.append(
            f"【不可自行换服】「{candidate_master['common_name']}（{candidate_master['dose_form']}）」与原用药释药方式不同，须由接诊医师重新评估并开具处方后方可使用。"
        )
    elif mode == "L3_backup":
        patient_guidance.append(
            f"【替代品种核对】如经医师评估改用「{candidate_master['common_name']}（{candidate_master['spec']}）」，请先核对新药盒外观、适应症与新处方用法，不要与原药重复服用。"
        )

    if dosage_txt:
        patient_guidance.append(f"【用法用量】{dosage_txt}")
    if candidate_master.get("storage_mode") == "cold_chain":
        patient_guidance.append("【居家冷链保存】未开封药品须 2-8℃ 冰箱冷藏保存，严禁冷冻；取药途中请使用冰袋保温。")
    elif storage_txt:
        patient_guidance.append(f"【保存条件】{storage_txt}")

    if "儿童" in ages and child_txt:
        patient_guidance.append(f"【儿童用药】{child_txt}")
    elif "老年" in ages and elder_txt:
        patient_guidance.append(f"【老年用药】{elder_txt}")
    elif warn_txt:
        patient_guidance.append(f"【注意事项】{warn_txt}")

    for ddi in ddi_alerts[:2]:
        other = ddi["drug_b_common"] if ddi["drug_a_common"] == candidate_master["common_name"] else ddi["drug_a_common"]
        if ddi["risk_level"] in ("禁用", "重度"):
            prefix = f"避免自行与「{other}」联用"
        else:
            prefix = f"如同时使用「{other}」，须遵医嘱注意"
        patient_guidance.append(
            f"【联用提醒（{ddi['risk_level']}）】{prefix}：{_trim_excerpt(ddi['detail'], 68)}"
        )

    amend_date = candidate_mono.get("amendDate") or candidate_master.get("amend_date") or ""
    source_label = f"药品说明书（修订 {amend_date}）" if amend_date else "药品说明书"

    route_line = f"{donor_org} → {receiver_org}" if donor_org and receiver_org else (receiver_org or donor_org or "院间调剂")
    clinician_lines = [
        f"【跨院调剂药学把关单】{candidate_master['common_name']}（{candidate_master['spec']}）｜{route_line}",
        *(f"- [{c['category']}] {c['text']}" for c in clinician_checks),
        f"依据：{source_label}；本单仅供医师与药师临床核定，不自动替代处方决策。",
    ]
    patient_lines = [
        f"【AI 数智人药师用药交代】{candidate_master['common_name']}（{candidate_master['spec']}）",
        *(f"{idx}. {line}" for idx, line in enumerate(patient_guidance, 1)),
        "温馨提示：如正在合用其他药物或出现不适，请及时咨询医院药师或接诊医师。",
    ]

    return {
        "monograph_source": source_label,
        "amend_date": amend_date,
        "clinician_checks": clinician_checks,
        "patient_guidance": patient_guidance,
        "clinician_copy_text": "\n".join(clinician_lines),
        "patient_copy_text": "\n".join(patient_lines),
    }


def get_surplus_matching(scope: str, as_of: str = SNAPSHOT_DATE, *, scenario: str = "baseline",
                         surge_pct: int | None = None, drug_id: str = "") -> dict[str, Any]:
    """三级跨院余缺调剂与 AI 数智人药师安全把关引擎（L1 同品规 / L2 异规格红线 / L3 全网短缺备选）。"""
    # 无论当前在医院还是省级视角，撮合需要对照全省可调剂池，再按 scope 过滤相关记录
    all_fc_resp = get_inventory_and_forecast(PROVINCE_SCOPE, as_of=as_of, scenario=scenario, surge_pct=surge_pct)
    all_fc = all_fc_resp["items"]
    scope_name, orgs = resolve_scope_orgs(scope)
    scope_org_ids = {o["std_org_id"] for o in orgs}

    with get_conn() as conn:
        masters_by_id = {
            r["std_drug_id"]: dict(r)
            for r in conn.execute("SELECT * FROM drug_master")
        }
        monos_by_id = {
            r["std_drug_id"]: dict(r)
            for r in conn.execute("SELECT * FROM drug_monographs")
        }
        ddi_by_common: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for r in conn.execute("SELECT drug_a_common, drug_b_common, risk_level, detail FROM drug_interactions ORDER BY risk_level"):
            row_d = dict(r)
            ddi_by_common[row_d["drug_a_common"]].append(row_d)
            if row_d["drug_b_common"] != row_d["drug_a_common"]:
                ddi_by_common[row_d["drug_b_common"]].append(row_d)

        # 未办结患者缺药登记，按机构+品规统计笔数与年龄人群（帮助药师结合实际等待患者做把关）
        open_shortages_map: dict[tuple[str, str], dict[str, Any]] = {}
        for r in conn.execute(
            """
            SELECT std_org_id, std_drug_id, age_group, COUNT(*) AS cnt
            FROM patient_shortage_requests
            WHERE substr(created_at, 1, 10) <= ? AND status IN ('待核实', '处理中')
            GROUP BY std_org_id, std_drug_id, age_group
            """,
            (as_of,),
        ):
            entry = open_shortages_map.setdefault(
                (r["std_org_id"], r["std_drug_id"]),
                {"count": 0, "age_groups": set()},
            )
            entry["count"] += int(r["cnt"] or 0)
            if r["age_group"]:
                entry["age_groups"].add(r["age_group"])

    by_drug: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_stem: dict[str, list[str]] = defaultdict(list)
    by_group: dict[str, list[str]] = defaultdict(list)
    for row in all_fc:
        by_drug[row["std_drug_id"]].append(row)
    for d_id, m in masters_by_id.items():
        by_stem[_generic_stem(m["common_name"])].append(d_id)
        if m.get("substitution_group"):
            by_group[m["substitution_group"]].append(d_id)

    matches: list[dict[str, Any]] = []

    for sku, rows in by_drug.items():
        master = masters_by_id.get(sku, {})
        mono = monos_by_id.get(sku, {})
        ddi_alerts = ddi_by_common.get(master.get("common_name", ""), [])

        donors_by_org = {r["std_org_id"]: r for r in rows}
        for req in rows:
            suggest_qty = req["transfer_cover_qty"]
            if not suggest_qty or req["std_org_id"] not in scope_org_ids:
                continue
            donor = donors_by_org[req["suggested_donor_org_id"]]
            surplus_qty = donor["inventory_num"] - donor["threshold_num"]
            usable_days = donor["expiry_days_left"] - EXPIRY_SAFETY_BUFFER_DAYS
            daily = req["daily_demand"]
            digestion_days = math.ceil(suggest_qty / daily) if daily > 0 else None
            digestion_cap = int(daily * usable_days) if donor["near_expiry"] and daily > 0 else None
            digestion_safe = not donor["near_expiry"] or (digestion_days is not None and digestion_days <= usable_days)
            digestion_capped = req["transfer_expiry_capped"]

            open_info = open_shortages_map.get((req["std_org_id"], sku), {"count": 0, "age_groups": set()})
            age_groups = sorted(open_info["age_groups"])

            checks: list[str] = []
            clinician_checks: list[dict[str, str]] = []

            if req["storage_mode"] == "cold_chain":
                cold_txt = f"{req['storage_note']}，调出前须确认冷链转运箱、全程温度记录与接收院冷库容量"
                checks.append(f"【冷链核查】{cold_txt}")
                clinician_checks.append({"category": "冷链温控", "level": "danger", "text": cold_txt})
            else:
                checks.append(f"【储运条件】{req['storage_note']}")
                clinician_checks.append({"category": "储运条件", "level": "info", "text": req["storage_note"]})

            if donor["near_expiry"]:
                if digestion_days is not None:
                    cap_note = f"（已按效期安全窗自动限额至 {suggest_qty}{req['pkg_unit']}，防接收院报废）" if digestion_capped else ""
                    exp_txt = (
                        f"调出批次 {donor['batch_no']} 剩余效期 {donor['expiry_days_left']} 天（临期），"
                        f"按接收院日均 {req['daily_demand']} {req['pkg_unit']} 测算约 {digestion_days} 天消化完毕{cap_note}"
                    )
                else:
                    exp_txt = f"调出批次 {donor['batch_no']} 剩余效期 {donor['expiry_days_left']} 天（临期），接收院无近期消耗基线，调出前须人工核实消化能力"
                checks.append(f"【效期核查】{exp_txt}")
                clinician_checks.append(
                    {"category": "效期消化", "level": "warning" if digestion_safe else "danger", "text": exp_txt}
                )
            else:
                exp_txt = f"调出批次 {donor['batch_no']} 剩余效期 {donor['expiry_days_left']} 天，满足调剂条件"
                checks.append(f"【效期核查】{exp_txt}")
                clinician_checks.append({"category": "效期核查", "level": "success", "text": exp_txt})

            spec_txt = f"同标准品规 {req['spec']}（{req['pkg_spec']}），无需剂量换算；入库核对批号 {donor['batch_no']}"
            checks.append(f"【品规一致】{spec_txt}")
            clinician_checks.append({"category": "品规核对", "level": "info", "text": spec_txt})

            if age_groups:
                pop_txt = f"接收院当前有 {open_info['count']} 笔待办缺药登记（涉及{'/'.join(age_groups)}）"
                if "儿童" in age_groups and mono.get("warningsChildren"):
                    pop_txt += f"；儿童用药要点：{_trim_excerpt(mono['warningsChildren'], 64)}"
                elif "老年" in age_groups and mono.get("warningsOlder"):
                    pop_txt += f"；老年用药要点：{_trim_excerpt(mono['warningsOlder'], 64)}"
                clinician_checks.append({"category": "等待人群", "level": "warning", "text": pop_txt})

            for ddi in ddi_alerts[:2]:
                other = ddi["drug_b_common"] if ddi["drug_a_common"] == req["common_name"] else ddi["drug_a_common"]
                ddi_txt = f"与「{other}」存在「{ddi['risk_level']}」相互作用：{_trim_excerpt(ddi['detail'], 74)}"
                clinician_checks.append(
                    {
                        "category": "DDI 联用红线",
                        "level": "danger" if ddi["risk_level"] in ("禁用", "重度") else "warning",
                        "text": ddi_txt,
                    }
                )

            same_alliance = donor["ygt_id"] == req["ygt_id"]
            priority_reasons: list[str] = []
            if not same_alliance:
                priority_reasons.append("跨医共体协调")
            if req["storage_mode"] == "cold_chain":
                priority_reasons.append("2-8℃冷链")
            if donor["near_expiry"]:
                priority_reasons.append("临期优先周转")
            if any(d["risk_level"] in ("禁用", "重度") for d in ddi_alerts):
                priority_reasons.append("高风险DDI")

            counseling_pack = _build_counseling_pack(
                mode="L1_same_spec",
                target_master=master,
                candidate_master=master,
                candidate_mono=mono,
                ddi_alerts=ddi_alerts,
                clinician_checks=clinician_checks,
                age_groups=age_groups,
                donor_org=donor["dept_name"],
                receiver_org=req["dept_name"],
            )

            matches.append(
                {
                    "match_id": f"M-{req['std_org_id']}-{donor['std_org_id']}-{sku}",
                    "tier": "L1",
                    "std_drug_id": sku,
                    "common_name": req["common_name"],
                    "trade_name": req["trade_name"],
                    "spec": req["spec"],
                    "pkg_spec": req["pkg_spec"],
                    "pkg_unit": req["pkg_unit"],
                    "category_l1": req["category_l1"],
                    "image_url": master.get("image_url", ""),
                    "storage_mode": req["storage_mode"],
                    "storage_label": req["storage_label"],
                    "amend_date": req["amend_date"],
                    "same_alliance": same_alliance,
                    "channel_label": "医共体内调剂" if same_alliance else "跨医共体省级协调",
                    "receiver_org_id": req["std_org_id"],
                    "receiver_org": req["dept_name"],
                    "receiver_stock": req["inventory_num"],
                    "receiver_cover_days": req["estimated_cover_days"],
                    "receiver_daily_demand": req["daily_demand"],
                    "receiver_risk": req["risk_label"],
                    "receiver_shortage_count": open_info["count"],
                    "receiver_age_groups": age_groups,
                    "donor_org_id": donor["std_org_id"],
                    "donor_org": donor["dept_name"],
                    "donor_stock": donor["inventory_num"],
                    "donor_surplus": surplus_qty,
                    "donor_batch_no": donor["batch_no"],
                    "donor_expire_date": donor["expire_date"],
                    "donor_expiry_days": donor["expiry_days_left"],
                    "donor_near_expiry": donor["near_expiry"],
                    "suggested_transfer_qty": suggest_qty,
                    "net_procure_qty": req["net_procure_qty"],
                    "expiry_digestion_days": digestion_days,
                    "expiry_digestion_cap": digestion_cap,
                    "expiry_digestion_safe": digestion_safe,
                    "expiry_digestion_capped": digestion_capped,
                    "is_priority": bool(priority_reasons),
                    "priority_reasons": priority_reasons,
                    "ddi_alerts": ddi_alerts,
                    "monograph_checks": checks,
                    "counseling_pack": counseling_pack,
                }
            )

    # L2：通用同通用名异规格 / 异剂型调剂与红线拦截（不再硬编码单一药品 ID）
    spec_alternatives: list[dict[str, Any]] = []
    seen_l2: set[tuple[str, str, str]] = set()
    for row in all_fc:
        if row["std_org_id"] not in scope_org_ids:
            continue
        if row["risk_level"] not in ("high", "medium") or row["recommended_restock_qty"] <= 0:
            continue
        target_id = row["std_drug_id"]
        # 常规预警且 L1 同品规已完全覆盖缺口时，不再重复弹出异规格调剂
        if row["risk_level"] == "medium" and row["transfer_cover_qty"] >= row["recommended_restock_qty"]:
            continue
        target_master = masters_by_id.get(target_id, {})
        target_stem = _generic_stem(row["common_name"])
        sibling_ids = [d_id for d_id in by_stem.get(target_stem, []) if d_id != target_id]
        if not sibling_ids:
            continue
        open_info = open_shortages_map.get((row["std_org_id"], target_id), {"count": 0, "age_groups": set()})
        age_groups = sorted(open_info["age_groups"])

        for cand_id in sibling_ids:
            dedup_key = (row["std_org_id"], target_id, cand_id)
            if dedup_key in seen_l2:
                continue
            cand_master = masters_by_id.get(cand_id, {})
            cand_mono = monos_by_id.get(cand_id, {})
            cand_donors = sorted(
                [
                    d
                    for d in by_drug.get(cand_id, [])
                    if d["std_org_id"] != row["std_org_id"]
                    and d["risk_level"] == "safe"
                    and (d["inventory_num"] - d["threshold_num"]) >= 15
                    and (not d["near_expiry"] or d["expiry_days_left"] > EXPIRY_SAFETY_BUFFER_DAYS)
                ],
                key=lambda d: (0 if d["ygt_id"] == row["ygt_id"] else 1, 0 if d["near_expiry"] else 1, -d["inventory_num"]),
            )
            if not cand_donors:
                continue
            seen_l2.add(dedup_key)
            donor = cand_donors[0]
            donor_surplus = max(0, donor["inventory_num"] - donor["threshold_num"])
            same_release = (
                cand_master.get("release_type") == target_master.get("release_type")
                and cand_master.get("dose_form") == target_master.get("dose_form")
            )
            ddi_alerts = ddi_by_common.get(cand_master.get("common_name", ""), []) or ddi_by_common.get(
                target_master.get("common_name", ""), []
            )

            cautions: list[str] = []
            clinician_checks: list[dict[str, str]] = []
            conversion_note = ""

            if same_release:
                action_level = "conditional"
                action_label = "需医师改方换算"
                t_mg = _parse_strength_mg(target_master.get("spec", ""))
                c_mg = _parse_strength_mg(cand_master.get("spec", ""))
                if t_mg and c_mg and c_mg > 0:
                    ratio = t_mg / c_mg
                    ratio_txt = _format_ratio(ratio)
                    if ratio < 1.0:
                        conversion_note = (
                            f"原紧缺规格 {target_master['spec']}，调出规格 {cand_master['spec']} 高于原规格（约 {ratio_txt} 片 = 原 1 片），"
                            "涉及掰片给药风险，须核对说明书是否允许分剂量并由医师重开处方。"
                        )
                    else:
                        conversion_note = (
                            f"原紧缺规格 {target_master['spec']}（{target_master['pkg_spec']}），调出规格 {cand_master['spec']}（{cand_master['pkg_spec']}），"
                            f"按单次含量折算 {ratio_txt} 片/粒 = 原 1 片/粒；须经医师重开处方并交代患者核对每次服药数量，切勿按盒等量替用。"
                        )
                else:
                    conversion_note = (
                        f"原紧缺规格 {target_master['spec']}，调出规格 {cand_master['spec']}（包装转换比 {cand_master['convrat']} vs {target_master['convrat']}），"
                        "须经医师重开处方并核对单次剂量，切勿按盒等量替用。"
                    )
                cautions.append(conversion_note)
                clinician_checks.append({"category": "规格换算", "level": "warning", "text": conversion_note})
                if donor["near_expiry"]:
                    exp_txt = f"调出批次 {donor['batch_no']} 剩余效期 {donor['expiry_days_left']} 天（临期），可兼顾近效期去化并核实消化能力"
                    cautions.append(exp_txt)
                    clinician_checks.append({"category": "效期周转", "level": "warning", "text": exp_txt})
            else:
                action_level = "blocked"
                action_label = "红线拦截 · 不可直接互换"
                block_txt = (
                    f"目标为「{target_master.get('release_type')}（{target_master.get('dose_form')}）」，"
                    f"余量品规为「{cand_master.get('release_type')}（{cand_master.get('dose_form')}）」，"
                    "释药机制或剂型不同，禁止直接 1:1 调剂互换；仅限医师重新评估给药方案后另开处方。"
                )
                cautions.append(block_txt)
                clinician_checks.append({"category": "剂型/释药红线", "level": "danger", "text": block_txt})

            if cand_mono.get("dosage"):
                clinician_checks.append(
                    {"category": "说明书用法", "level": "info", "text": _trim_excerpt(cand_mono["dosage"], 88)}
                )
            for ddi in ddi_alerts[:2]:
                other = ddi["drug_b_common"] if ddi["drug_a_common"] == cand_master["common_name"] else ddi["drug_a_common"]
                clinician_checks.append(
                    {
                        "category": "DDI 联用红线",
                        "level": "danger" if ddi["risk_level"] in ("禁用", "重度") else "warning",
                        "text": f"与「{other}」存在「{ddi['risk_level']}」相互作用：{_trim_excerpt(ddi['detail'], 68)}",
                    }
                )

            counseling_pack = _build_counseling_pack(
                mode="L2_conditional" if same_release else "L2_blocked",
                target_master=target_master,
                candidate_master=cand_master,
                candidate_mono=cand_mono,
                ddi_alerts=ddi_alerts,
                clinician_checks=clinician_checks,
                conversion_note=conversion_note,
                age_groups=age_groups,
                donor_org=donor["dept_name"],
                receiver_org=row["dept_name"],
            )

            spec_alternatives.append(
                {
                    "alt_id": f"L2-{row['std_org_id']}-{target_id}-{cand_id}",
                    "tier": "L2",
                    "action_level": action_level,
                    "action_label": action_label,
                    "same_alliance": donor["ygt_id"] == row["ygt_id"],
                    "channel_label": "医共体内异规格" if donor["ygt_id"] == row["ygt_id"] else "跨医共体异规格",
                    "receiver_org_id": row["std_org_id"],
                    "receiver_org": row["dept_name"],
                    "receiver_stock": row["inventory_num"],
                    "receiver_risk": row["risk_label"],
                    "receiver_shortage_count": open_info["count"],
                    "receiver_age_groups": age_groups,
                    "target_drug_id": target_id,
                    "target_common_name": target_master["common_name"],
                    "target_spec": target_master["spec"],
                    "target_pkg_spec": target_master["pkg_spec"],
                    "target_release_type": target_master["release_type"],
                    "target_image_url": target_master.get("image_url", ""),
                    "candidate_drug_id": cand_id,
                    "candidate_common_name": cand_master["common_name"],
                    "candidate_spec": cand_master["spec"],
                    "candidate_pkg_spec": cand_master["pkg_spec"],
                    "candidate_pkg_unit": cand_master["pkg_unit"],
                    "candidate_release_type": cand_master["release_type"],
                    "candidate_image_url": cand_master.get("image_url", ""),
                    "donor_org_id": donor["std_org_id"],
                    "donor_org": donor["dept_name"],
                    "donor_stock": donor["inventory_num"],
                    "donor_surplus": donor_surplus,
                    "donor_batch_no": donor["batch_no"],
                    "donor_expire_date": donor["expire_date"],
                    "donor_expiry_days": donor["expiry_days_left"],
                    "donor_near_expiry": donor["near_expiry"],
                    "conversion_note": conversion_note,
                    "cautions": cautions,
                    "ddi_alerts": ddi_alerts,
                    "counseling_pack": counseling_pack,
                }
            )

    spec_alternatives.sort(
        key=lambda a: (
            0 if a["action_level"] == "conditional" else 1,
            0 if a["donor_near_expiry"] else 1,
            0 if a["same_alliance"] else 1,
            -a["donor_surplus"],
        )
    )

    # 兼容既有 redhead_docx 与 MCP 结构：由通用 L2 近效期换算结果动态产出 spec_conversion_alerts
    spec_alerts: list[dict[str, Any]] = []
    seen_alert_keys: set[tuple[str, str]] = set()
    if drug_id:
        spec_alternatives = [a for a in spec_alternatives if a["target_drug_id"] == drug_id]
    for alt in spec_alternatives:
        if alt["action_level"] != "conditional" or not alt["donor_near_expiry"]:
            continue
        akey = (alt["donor_org_id"], alt["candidate_drug_id"])
        if akey in seen_alert_keys:
            continue
        seen_alert_keys.add(akey)
        spec_alerts.append(
            {
                "drug": f"{alt['candidate_common_name']}（{alt['candidate_pkg_spec']}）",
                "donor_org": alt["donor_org"],
                "inventory_num": int(alt["donor_stock"]),
                "expiry_days_left": int(alt["donor_expiry_days"]),
                "warning": alt["conversion_note"],
            }
        )

    # L3：全网短缺或 L1 未覆盖缺口的同治疗领域临床备选协调（带抗菌谱 / DDI 红线）
    uncovered_by_drug: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in all_fc:
        if row["std_org_id"] not in scope_org_ids:
            continue
        if row["risk_level"] != "high" or row["recommended_restock_qty"] <= 0:
            continue
        covered = row["transfer_cover_qty"]
        gap = max(0, row["recommended_restock_qty"] - covered)
        if gap > 0:
            uncovered_by_drug[row["std_drug_id"]].append({**row, "uncovered_gap": gap, "l1_covered": covered})

    therapeutic_backups: list[dict[str, Any]] = []
    for target_id, needy_rows in uncovered_by_drug.items():
        target_master = masters_by_id.get(target_id, {})
        group_id = target_master.get("substitution_group", "")
        if not group_id:
            continue
        target_stem = _generic_stem(target_master["common_name"])
        peer_ids = [
            d_id
            for d_id in by_group.get(group_id, [])
            if d_id != target_id and _generic_stem(masters_by_id[d_id]["common_name"]) != target_stem
        ]
        if not peer_ids:
            continue

        all_age_groups = sorted(
            {
                ag
                for r in needy_rows
                for ag in open_shortages_map.get((r["std_org_id"], target_id), {}).get("age_groups", set())
            }
        )

        for cand_id in peer_ids:
            cand_master = masters_by_id[cand_id]
            cand_mono = monos_by_id.get(cand_id, {})
            cand_rows = by_drug.get(cand_id, [])
            cand_stock_by_org = {r["std_org_id"]: r["inventory_num"] for r in cand_rows}
            safe_donors = sorted(
                [r for r in cand_rows if r["risk_level"] == "safe" and (r["inventory_num"] - r["threshold_num"]) >= 15],
                key=lambda r: -(r["inventory_num"] - r["threshold_num"]),
            )
            affected_hospitals = [
                {
                    "org_id": r["std_org_id"],
                    "dept_name": r["dept_name"],
                    "stock": r["inventory_num"],
                    "cover_days": r["estimated_cover_days"],
                    "uncovered_gap": r["uncovered_gap"],
                    "in_hospital_backup_stock": int(cand_stock_by_org.get(r["std_org_id"], 0)),
                }
                for r in needy_rows
            ]
            in_hosp_ready = sum(1 for h in affected_hospitals if h["in_hospital_backup_stock"] > 0)
            if in_hosp_ready == 0 and not safe_donors:
                continue

            ddi_alerts = ddi_by_common.get(cand_master["common_name"], [])
            cautions: list[str] = []
            clinician_checks: list[dict[str, str]] = []
            has_hard_redline = False

            if cand_id == "YP-1005" and target_id == "YP-1004":
                has_hard_redline = True
                txt = "头孢克肟对肺炎支原体无效，支原体肺炎严禁替代阿奇霉素；仅限细菌感染场景由医师评估选用。"
                cautions.append(f"【抗菌谱红线】{txt}")
                clinician_checks.append({"category": "抗菌谱红线", "level": "danger", "text": txt})
            if cand_master.get("pediatric_tag") != target_master.get("pediatric_tag"):
                txt = f"目标儿童用药标签为「{target_master['pediatric_tag']}」，备选为「{cand_master['pediatric_tag']}」，须核对适用年龄。"
                cautions.append(f"【人群差异】{txt}")
                clinician_checks.append({"category": "人群限制", "level": "warning", "text": txt})
            if cand_master.get("storage_mode") == "cold_chain":
                txt = "需 2-8℃ 全程冷链储存与运输，严禁冷冻。"
                cautions.append(f"【冷链要求】{txt}")
                clinician_checks.append({"category": "冷链温控", "level": "danger", "text": txt})

            for ddi in ddi_alerts[:2]:
                other = ddi["drug_b_common"] if ddi["drug_a_common"] == cand_master["common_name"] else ddi["drug_a_common"]
                if ddi["risk_level"] in ("禁用", "重度"):
                    has_hard_redline = True
                txt = f"与「{other}」存在「{ddi['risk_level']}」相互作用：{_trim_excerpt(ddi['detail'], 74)}"
                cautions.append(f"【DDI {ddi['risk_level']}】{txt}")
                clinician_checks.append(
                    {
                        "category": f"DDI {ddi['risk_level']}",
                        "level": "danger" if ddi["risk_level"] in ("禁用", "重度") else "warning",
                        "text": txt,
                    }
                )

            if not clinician_checks and cand_mono.get("indication"):
                clinician_checks.append(
                    {"category": "适应症核对", "level": "info", "text": _trim_excerpt(cand_mono["indication"], 88)}
                )

            if cand_id == "YP-1005" and target_id == "YP-1004":
                action_level = "redline_caution"
                action_label = "抗菌谱红线 · 限细菌感染评估"
            elif any(d["risk_level"] == "禁用" for d in ddi_alerts):
                action_level = "clinical_backup"
                action_label = "临床备选 · 严防重复用药 DDI"
            elif has_hard_redline or cand_master.get("pediatric_tag") != target_master.get("pediatric_tag"):
                action_level = "redline_caution"
                action_label = "临床备选 · 核对人群与红线"
            else:
                action_level = "clinical_backup"
                action_label = "同治疗领域临床备选"

            best_donor = safe_donors[0] if safe_donors else None
            counseling_pack = _build_counseling_pack(
                mode="L3_backup",
                target_master=target_master,
                candidate_master=cand_master,
                candidate_mono=cand_mono,
                ddi_alerts=ddi_alerts,
                clinician_checks=clinician_checks,
                age_groups=all_age_groups,
                donor_org=best_donor["dept_name"] if best_donor else "院内现有库存",
                receiver_org="、".join(h["dept_name"] for h in affected_hospitals[:2])
                + (f" 等 {len(affected_hospitals)} 院" if len(affected_hospitals) > 2 else ""),
            )

            therapeutic_backups.append(
                {
                    "backup_id": f"L3-{target_id}-{cand_id}",
                    "tier": "L3",
                    "action_level": action_level,
                    "action_label": action_label,
                    "no_same_spec_supply": all(r["l1_covered"] == 0 for r in needy_rows),
                    "target_drug_id": target_id,
                    "target_common_name": target_master["common_name"],
                    "target_spec": target_master["spec"],
                    "target_pkg_unit": target_master["pkg_unit"],
                    "target_image_url": target_master.get("image_url", ""),
                    "candidate_drug_id": cand_id,
                    "candidate_common_name": cand_master["common_name"],
                    "candidate_trade_name": cand_master.get("trade_name", ""),
                    "candidate_spec": cand_master["spec"],
                    "candidate_pkg_spec": cand_master["pkg_spec"],
                    "candidate_pkg_unit": cand_master["pkg_unit"],
                    "candidate_drug_type": cand_master["drug_type"],
                    "candidate_image_url": cand_master.get("image_url", ""),
                    "affected_hospitals": affected_hospitals,
                    "total_uncovered_gap": sum(h["uncovered_gap"] for h in affected_hospitals),
                    "in_hospital_ready_count": in_hosp_ready,
                    "best_donor_org": best_donor["dept_name"] if best_donor else "",
                    "best_donor_surplus": int(best_donor["inventory_num"] - best_donor["threshold_num"]) if best_donor else 0,
                    "cautions": cautions,
                    "ddi_alerts": ddi_alerts,
                    "counseling_pack": counseling_pack,
                }
            )

    therapeutic_backups.sort(
        key=lambda b: (
            0 if b["no_same_spec_supply"] else 1,
            0 if b["action_level"] == "clinical_backup" else 1,
            -b["total_uncovered_gap"],
        )
    )

    with get_conn() as conn:
        org_ids = [o["std_org_id"] for o in orgs]
        marks = ",".join("?" for _ in org_ids)
        dispatch_ledger = [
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

    if drug_id:
        matches = [m for m in matches if m["std_drug_id"] == drug_id]
        therapeutic_backups = [a for a in therapeutic_backups if a["target_drug_id"] == drug_id]
        dispatch_ledger = [d for d in dispatch_ledger if d["std_drug_id"] == drug_id and d["std_org_id"] in scope_org_ids]
    for d in dispatch_ledger:
        if not d["outbound_time"] or d["outbound_time"][:10] > as_of:
            d.update(outbound_time="", out_quantity=0, response_state="0")
        if not d["warehouse_time"] or d["warehouse_time"][:10] > as_of:
            d.update(warehouse_time="", in_quantity=0, response_state="1" if d["out_quantity"] else "0")
        d["in_transit_quantity"] = max(0, d["out_quantity"] - d["in_quantity"]) if d["state"] == "2" else 0
    active_dispatches = [d for d in dispatch_ledger if d["in_transit_quantity"] > 0]
    matches.sort(
        key=lambda m: (
            0 if m["receiver_risk"] == "断货高危" else 1,
            0 if m["is_priority"] else 1,
            0 if m["same_alliance"] else 1,
            -m["suggested_transfer_qty"],
        )
    )

    summary = {
        "total_matches": len(matches),
        "priority_count": sum(1 for m in matches if m["is_priority"]),
        "cross_alliance_count": sum(1 for m in matches if not m["same_alliance"]),
        "same_alliance_count": sum(1 for m in matches if m["same_alliance"]),
        "cold_chain_count": sum(1 for m in matches if m["storage_mode"] == "cold_chain"),
        "near_expiry_count": sum(1 for m in matches if m["donor_near_expiry"]),
        "spec_alt_count": len(spec_alternatives),
        "therapeutic_backup_count": len(therapeutic_backups),
        "active_dispatch_count": len(active_dispatches),
        "snapshot_available": any(r["std_org_id"] in scope_org_ids for r in all_fc),
    }

    return {
        "scope": scope,
        "scope_name": scope_name,
        "as_of": as_of,
        "summary": summary,
        "matches": matches,
        "spec_alternatives": spec_alternatives,
        "therapeutic_backups": therapeutic_backups,
        "spec_conversion_alerts": spec_alerts,
        "active_dispatches": active_dispatches,
        "dispatch_ledger": dispatch_ledger,
        "scenario": all_fc_resp["scenario"],
    }


def get_prescription_demand_summary(scope: str, month: str = DEFAULT_MONTH) -> dict[str, Any]:
    """门急诊脱敏处方消耗汇总（仅用于供需监测与人群/治疗领域需求分析，不开展审方业务）。"""
    scope_name, orgs = resolve_scope_orgs(scope)
    org_ids = [o["std_org_id"] for o in orgs]
    marks = ",".join("?" for _ in org_ids)
    start_d, cutoff = month_bounds(month)

    with get_conn() as conn:
        # 1. 本期门急诊处方消耗总计（去标识化明细汇总）
        agg = conn.execute(
            f"""
            SELECT COUNT(DISTINCT pres_no) AS total_pres_count,
                   COALESCE(ROUND(SUM(disp_qty), 0), 0) AS total_disp_qty,
                   COALESCE(ROUND(SUM(CASE WHEN age_group = '儿童' THEN disp_qty ELSE 0 END), 0), 0) AS pediatric_disp_qty,
                   COALESCE(ROUND(SUM(CASE WHEN age_group = '老年' THEN disp_qty ELSE 0 END), 0), 0) AS elderly_disp_qty
            FROM outp_pres_detail_clean
            WHERE std_org_id IN ({marks}) AND pres_date BETWEEN ? AND ?
            """,
            (*org_ids, start_d, cutoff),
        ).fetchone()
        demand_summary = {
            "total_pres_count": int(agg["total_pres_count"] or 0),
            "total_disp_qty": int(agg["total_disp_qty"] or 0),
            "pediatric_disp_qty": int(agg["pediatric_disp_qty"] or 0),
            "elderly_disp_qty": int(agg["elderly_disp_qty"] or 0),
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
                       COUNT(DISTINCT CASE WHEN p.age_group='儿童' THEN p.pres_no END) AS pediatric_pres_count,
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

    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": month,
        "period": f"{start_d} 至 {cutoff}",
        "privacy_status": "门急诊处方明细已执行去标识化（隐藏身份证号 idCardNo，仅留年龄段与性别）",
        "prescription_demand": demand_summary,
        "top_diagnoses": top_diagnoses,
        "by_age_group": by_age,
        "by_category": by_category,
        "monthly_trend": monthly_trend,
    }


def _parse_json_list(raw: Any) -> list[Any]:
    if isinstance(raw, list):
        return raw
    if not raw:
        return []
    try:
        parsed = json.loads(str(raw))
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []


SHORTAGE_WORKFLOW_STAGES: tuple[str, ...] = (
    "submitted",
    "lead_approved_transfer",
    "lead_approved_procure",
    "grassroots_in_stock",
    "ready_notify",
    "rejected",
)


def _build_shortage_timeline(
    *,
    stage: str,
    submitted_at: str,
    dept_name: str,
    lead_org_name: str,
    pickup_method: str,
    delivery_address: str,
    drug_name: str,
    custom_note: str = "",
    action_time: str = "",
) -> tuple[str, str, list[dict[str, Any]]]:
    """按泳道图（互联网登记 -> 牵头单位审核/调拨或招采 -> 基层入库 -> 通知患者取药）生成确定性进度节点。"""
    ts0 = submitted_at or "2026-11-28 09:00:00"
    ts_act = action_time or ts0
    lead = lead_org_name or "医共体中心药房牵头单位"
    base = dept_name or "基层医疗机构"
    target_place = (
        f"邮寄至「{delivery_address}」"
        if pickup_method == "邮寄上门" and delivery_address
        else ("邮寄上门" if pickup_method == "邮寄上门" else (f"{delivery_address}（村卫生室）" if pickup_method == "村卫生室取药" and delivery_address else f"{base}（{pickup_method or '乡镇卫生院取药'}）"))
    )

    steps: list[dict[str, Any]] = [
        {
            "stage": "submitted",
            "title": "患者发起缺药登记",
            "actor": "一码管医疗 · 互联网端",
            "time": ts0[:16],
            "state": "done",
            "detail": f"已登记「{drug_name}」，取药方式：{pickup_method or '乡镇卫生院取药'}，推送至{lead}审核。",
        }
    ]

    if stage == "rejected":
        note = custom_note.strip() or f"{lead}审核未通过：经核查所传凭证与适应症不符，请至门诊复核处方后重新登记。"
        steps.append(
            {
                "stage": "rejected",
                "title": "牵头单位审核未通过",
                "actor": f"{lead} · 中心药房",
                "time": ts_act[:16],
                "state": "rejected",
                "detail": note,
            }
        )
        return "未解决", note, steps

    if stage == "submitted":
        steps.extend(
            [
                {"stage": "lead_review", "title": "牵头单位审核需求", "actor": f"{lead} · 中心药房", "time": "", "state": "current", "detail": "待中心药房牵头单位核验处方/病历依据及医共体库存。"},
                {"stage": "dispatch", "title": "医共体调拨 / 招采补货", "actor": f"{lead} · 中心药房", "time": "", "state": "pending", "detail": "审核通过后判定医共体内是否可供，发起调拨或招采。"},
                {"stage": "grassroots_in_stock", "title": "基层端调拨/采购入库", "actor": f"{base} · 基层端", "time": "", "state": "pending", "detail": "到货入库后同步更新村医与基层药房台账。"},
                {"stage": "ready_notify", "title": "通知患者取药 / 邮寄送达", "actor": "状态同步 · 通知患者", "time": "", "state": "pending", "detail": f"到货后按所选方式（{target_place}）完成发药闭环。"},
            ]
        )
        return "待核实", custom_note.strip(), steps

    if stage == "lead_approved_transfer":
        note = custom_note.strip() or f"{lead}审核通过：医共体内库存可供，已由中心药房调拨出库，正发往{base}。"
        steps.extend(
            [
                {"stage": "lead_review", "title": "牵头单位审核通过", "actor": f"{lead} · 中心药房", "time": ts_act[:16], "state": "done", "detail": "处方/病历凭证核验通过，医共体中心药房库存可供。"},
                {"stage": "lead_approved_transfer", "title": "医共体调拨出库", "actor": f"{lead} · 中心药房", "time": ts_act[:16], "state": "current", "detail": note},
                {"stage": "grassroots_in_stock", "title": "基层端调拨入库", "actor": f"{base} · 基层端", "time": "", "state": "pending", "detail": "预计配送途中，入库后村医/基层端与患者端同步可见。"},
                {"stage": "ready_notify", "title": "通知患者取药 / 邮寄送达", "actor": "状态同步 · 通知患者", "time": "", "state": "pending", "detail": f"入库后通知患者前往{target_place}。"},
            ]
        )
        return "处理中", note, steps

    if stage == "lead_approved_procure":
        note = custom_note.strip() or f"{lead}审核通过：医共体内暂不可供，已提交省招采子系统紧急采购，配送企业接单备货中。"
        steps.extend(
            [
                {"stage": "lead_review", "title": "牵头单位审核通过", "actor": f"{lead} · 中心药房", "time": ts_act[:16], "state": "done", "detail": "处方/病历凭证核验通过，医共体内暂不可供，转招采补货。"},
                {"stage": "lead_approved_procure", "title": "招采子系统采购中", "actor": f"{lead} · 招采子系统", "time": ts_act[:16], "state": "current", "detail": note},
                {"stage": "grassroots_in_stock", "title": "调拨/采购入库基层", "actor": f"{base} · 基层端", "time": "", "state": "pending", "detail": "配送企业送达牵头院后调拨入库基层。"},
                {"stage": "ready_notify", "title": "通知患者取药 / 邮寄送达", "actor": "状态同步 · 通知患者", "time": "", "state": "pending", "detail": f"入库后通知患者前往{target_place}。"},
            ]
        )
        return "处理中", note, steps

    if stage == "grassroots_in_stock":
        note = custom_note.strip() or f"药品已调拨入库至{base}，村医/基层端已同步接收，正在核对并准备通知取药。"
        steps.extend(
            [
                {"stage": "lead_review", "title": "牵头单位审核通过", "actor": f"{lead} · 中心药房", "time": ts0[:16], "state": "done", "detail": "审核通过并完成医共体调配安排。"},
                {"stage": "dispatch", "title": "中心药房调拨出库", "actor": f"{lead} · 中心药房", "time": ts0[:16], "state": "done", "detail": "已完成出库交接。"},
                {"stage": "grassroots_in_stock", "title": "基层端已调拨入库", "actor": f"{base} · 基层端（村医同步）", "time": ts_act[:16], "state": "current", "detail": note},
                {"stage": "ready_notify", "title": "通知患者取药 / 邮寄送达", "actor": "状态同步 · 通知患者", "time": "", "state": "pending", "detail": f"即将通知患者按「{target_place}」领取药品。"},
            ]
        )
        return "处理中", note, steps

    # ready_notify
    if pickup_method == "邮寄上门":
        default_note = f"药品已核对发药并交由快递寄出，目的地：{delivery_address or '登记地址'}，已同步短信/小程序进度提醒。"
    else:
        default_note = f"药品已到达{target_place}，请凭缺药登记回执与处方前往领取（基层端与患者端进度已同步）。"
    note = custom_note.strip() or default_note
    steps.extend(
        [
            {"stage": "lead_review", "title": "牵头单位审核通过", "actor": f"{lead} · 中心药房", "time": ts0[:16], "state": "done", "detail": "中心药房牵头单位审核通过。"},
            {"stage": "dispatch", "title": "医共体调拨 / 招采出库", "actor": f"{lead} · 中心药房", "time": ts0[:16], "state": "done", "detail": "已完成调配出库。"},
            {"stage": "grassroots_in_stock", "title": "基层端调拨入库", "actor": f"{base} · 基层端（村医同步）", "time": ts_act[:16], "state": "done", "detail": f"已入库至{base}，基层医生/村医已确认到货。"},
            {"stage": "ready_notify", "title": "已通知患者取药 / 送达", "actor": "全链路闭环办结", "time": ts_act[:16], "state": "done", "detail": note},
        ]
    )
    return "已满足", note, steps


def _infer_stage_from_row(row: dict[str, Any]) -> str:
    raw_stage = str(row.get("workflow_stage") or "").strip()
    if raw_stage in SHORTAGE_WORKFLOW_STAGES:
        # 若后台普通审批更新了 status，同步映射避免旧 stage 与新 status 不一致
        status = str(row.get("status") or "")
        if status == "已满足" and raw_stage != "ready_notify":
            return "ready_notify"
        if status == "未解决" and raw_stage != "rejected":
            return "rejected"
        if status == "处理中" and raw_stage == "submitted":
            return "lead_approved_transfer"
        return raw_stage
    status = str(row.get("status") or "")
    if status == "已满足":
        return "ready_notify"
    if status == "未解决":
        return "rejected"
    if status == "处理中":
        return "lead_approved_transfer"
    return "submitted"


def _hydrate_shortage_row(row: dict[str, Any]) -> dict[str, Any]:
    out = dict(row)
    out["pickup_method"] = str(out.get("pickup_method") or "乡镇卫生院取药")
    out["delivery_address"] = str(out.get("delivery_address") or "")
    out["evidence_files"] = _parse_json_list(out.get("evidence_files_json"))
    stage = _infer_stage_from_row(out)
    out["workflow_stage"] = stage
    saved_timeline = _parse_json_list(out.get("workflow_timeline_json"))
    if saved_timeline and str(out.get("workflow_stage") or "") == str(row.get("workflow_stage") or ""):
        out["workflow_timeline"] = saved_timeline
    else:
        _, _, built = _build_shortage_timeline(
            stage=stage,
            submitted_at=str(out.get("submitted_at") or out.get("created_at") or ""),
            dept_name=str(out.get("dept_name") or ""),
            lead_org_name=str(out.get("lead_org_name") or ""),
            pickup_method=out["pickup_method"],
            delivery_address=out["delivery_address"],
            drug_name=str(out.get("common_name") or ""),
            custom_note=str(out.get("resolution_note") or ""),
            action_time=str(out.get("resolved_at") or out.get("submitted_at") or out.get("created_at") or ""),
        )
        out["workflow_timeline"] = built
    return out


def list_patient_shortages(
    scope: str,
    month: str = "",
    status: str = "",
    *,
    owner_hash: str | None = None,
    include_alliance: bool = False,
) -> list[dict[str, Any]]:
    _, orgs = resolve_shortage_review_orgs(scope) if include_alliance else resolve_scope_orgs(scope)
    org_ids = [o["std_org_id"] for o in orgs]
    marks = ",".join("?" for _ in org_ids)
    snap_sql = inventory_snapshot_sql(month_bounds(month)[1] if month else SNAPSHOT_DATE)
    stock_subquery = f"""
        SELECT std_org_id, std_drug_id,
               CASE WHEN MAX(snapshot_rows)=1 AND MAX(days_to_expiry)>0 THEN MAX(inventory_num)
                    WHEN MAX(snapshot_rows)=1 AND MAX(days_to_expiry)<=0 THEN 0 END AS inventory_num
        FROM {snap_sql}
        GROUP BY std_org_id, std_drug_id
    """
    sql = f"""
        SELECT r.*, o.dept_name, o.ygt_id, o.ygt_name, o.hosp_level, o.is_ld_org,
               COALESCE(lead_o.std_org_id, o.std_org_id) AS lead_org_id,
               COALESCE(lead_o.dept_name, o.dept_name) AS lead_org_name,
               d.common_name, d.trade_name, d.spec, d.pkg_spec, d.pkg_unit, d.dose_form, d.manufacturer,
               d.category_l1, d.storage_mode, d.pediatric_tag, d.amend_date, d.image_url,
               i.inventory_num AS current_stock,
               li.inventory_num AS lead_stock,
               COALESCE(alt.common_name, '') AS alternative_drug_name
        FROM patient_shortage_requests r
        JOIN orgs o ON o.std_org_id = r.std_org_id
        LEFT JOIN orgs lead_o ON lead_o.ygt_id = o.ygt_id AND lead_o.is_ld_org = '1'
        JOIN drug_master d ON d.std_drug_id = r.std_drug_id
        LEFT JOIN ({stock_subquery}) i
               ON i.std_org_id = r.std_org_id AND i.std_drug_id = r.std_drug_id
        LEFT JOIN ({stock_subquery}) li
               ON li.std_org_id = COALESCE(lead_o.std_org_id, o.std_org_id) AND li.std_drug_id = r.std_drug_id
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
    sql += " ORDER BY COALESCE(NULLIF(r.submitted_at, ''), r.created_at) DESC, r.rowid DESC"
    with get_conn() as conn:
        return [_hydrate_shortage_row(dict(r)) for r in conn.execute(sql, params)]


def create_patient_shortage(
    *,
    std_org_id: str,
    std_drug_id: str,
    patient_alias: str,
    age_group: str = "",
    source_channel: str,
    requested_qty: int,
    expected_date: str,
    contact_phone: str,
    pickup_method: str = "乡镇卫生院取药",
    delivery_address: str = "",
    evidence_files: list[dict[str, Any]] | None = None,
    owner_hash: str | None = None,
    client_request_id: str = "",
) -> dict[str, Any]:
    """患者小程序 H5 提交缺药需求（立即落库，支持上传审核依据与取药方式）。"""
    phone = contact_phone.strip()
    if not re.fullmatch(r"1[3-9][0-9]{9}", phone):
        raise ValueError("请填写可回电的 11 位手机号。")
    normalized_age_group = age_group if age_group in ("儿童", "成人", "老年") else ""
    normalized_pickup = pickup_method if pickup_method in ("村卫生室取药", "乡镇卫生院取药", "邮寄上门") else "乡镇卫生院取药"
    clean_address = str(delivery_address or "").strip()[:120]
    clean_evidence: list[dict[str, str]] = []
    for ev in (evidence_files or [])[:3]:
        if not isinstance(ev, dict):
            continue
        url = str(ev.get("url") or "").strip()
        if not url or not (url.startswith("/api/miniapp/evidence/") or url.startswith("/icons/") or url.startswith("/drugs/")):
            continue
        clean_evidence.append(
            {
                "id": str(ev.get("id") or uuid4().hex[:10])[:40],
                "kind": str(ev.get("kind") or "处方单")[:20],
                "name": str(ev.get("name") or "审核凭证.png")[:80],
                "url": url[:240],
            }
        )
    req_key = uuid5(NAMESPACE_URL, f"pharmacy-dsh:{owner_hash}:{std_org_id}:{client_request_id}") if owner_hash and client_request_id else uuid4()
    req_id = f"PR-LIVE-{req_key.hex.upper()}"
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        existing = conn.execute(
            """SELECT r.*, c.phone FROM patient_shortage_requests r
               JOIN patient_shortage_contacts c ON c.request_id=r.id WHERE r.id=?""", (req_id,),
        ).fetchone()
        if existing:
            fields = ("std_org_id", "std_drug_id", "patient_alias", "age_group", "source_channel", "requested_qty", "expected_date", "phone")
            if tuple(existing[k] for k in fields) != (
                std_org_id, std_drug_id, patient_alias.strip() or "患者**", normalized_age_group, source_channel,
                requested_qty, expected_date or "2026-11-30", phone,
            ):
                raise ValueError("该次提交已登记，请在办理进度中核对原单。")
            return next(r for r in list_patient_shortages(std_org_id, owner_hash=owner_hash) if r["id"] == req_id)
        org_row = conn.execute(
            """SELECT o.*, COALESCE(l.dept_name, o.dept_name) AS lead_org_name
               FROM orgs o LEFT JOIN orgs l ON l.ygt_id=o.ygt_id AND l.is_ld_org='1'
               WHERE o.std_org_id=?""",
            (std_org_id,),
        ).fetchone()
        if not org_row:
            raise ValueError("请选择一家登记医院。")
        drug = conn.execute(f"SELECT * FROM {ACTIVE_DRUG_CATALOG} WHERE std_drug_id=?", (std_drug_id,)).fetchone()
        if not drug:
            raise ValueError("所选药品不存在。")
        now = datetime.now()
        # created_at 归入演示截止日 2026-11-28 以计入 2026-11 月度统计；submitted_at 保留真实提交时间供小程序与医院端展示排序
        created_at = f"{SNAPSHOT_DATE} {now.strftime('%H:%M:%S')}"
        submitted_at = now.strftime("%Y-%m-%d %H:%M:%S")
        req_no = f"QH20261128{uuid4().hex[:12].upper()}"
        _, _, init_timeline = _build_shortage_timeline(
            stage="submitted",
            submitted_at=submitted_at,
            dept_name=org_row["dept_name"],
            lead_org_name=org_row["lead_org_name"],
            pickup_method=normalized_pickup,
            delivery_address=clean_address,
            drug_name=drug["common_name"],
        )
        conn.execute(
            """
            INSERT INTO patient_shortage_requests(
                id, request_no, std_org_id, std_drug_id, patient_alias, age_group,
                source_channel, requested_qty, requested_unit, expected_date, created_at,
                submitted_at, verify_type, status, resolution_note, pharmacist_reviewed,
                pickup_method, delivery_address, evidence_files_json, workflow_stage, workflow_timeline_json
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?)
            """,
            (
                req_id,
                req_no,
                std_org_id,
                std_drug_id,
                patient_alias.strip() or "患者**",
                normalized_age_group,
                source_channel or "拍药盒OCR",
                max(1, min(20, int(requested_qty))),
                drug["pkg_unit"],
                expected_date or "2026-11-30",
                created_at,
                submitted_at,
                "待核实",
                "待核实",
                "",
                normalized_pickup,
                clean_address,
                json.dumps(clean_evidence, ensure_ascii=False),
                "submitted",
                json.dumps(init_timeline, ensure_ascii=False),
            ),
        )
        if owner_hash:
            conn.execute("INSERT INTO patient_receipts VALUES (?,?)", (req_id, owner_hash))
        conn.execute("INSERT INTO patient_shortage_contacts(request_id, phone) VALUES (?,?)", (req_id, phone))
    rows = list_patient_shortages(std_org_id)
    return next(r for r in rows if r["id"] == req_id)


def simulate_patient_shortage_stage(
    req_id: str,
    *,
    owner_hash: str,
    stage: str,
    custom_note: str = "",
) -> dict[str, Any]:
    """小程序右侧演示控制：模拟中心药房牵头单位/基层端接口回传状态（仅允许更新当前浏览器自己的登记单）。"""
    if stage not in SHORTAGE_WORKFLOW_STAGES:
        raise ValueError("不支持的流转状态节点。")
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            """
            SELECT r.*, o.dept_name, COALESCE(l.dept_name, o.dept_name) AS lead_org_name, d.common_name
            FROM patient_shortage_requests r
            JOIN patient_receipts pr ON pr.request_id = r.id
            JOIN orgs o ON o.std_org_id = r.std_org_id
            LEFT JOIN orgs l ON l.ygt_id = o.ygt_id AND l.is_ld_org = '1'
            JOIN drug_master d ON d.std_drug_id = r.std_drug_id
            WHERE r.id = ? AND pr.owner_hash = ?
            """,
            (req_id, owner_hash),
        ).fetchone()
        if not row:
            raise ValueError("未找到属于当前演示会话的缺药登记单。")
        next_status, note_text, timeline = _build_shortage_timeline(
            stage=stage,
            submitted_at=str(row["submitted_at"] or row["created_at"] or now_str),
            dept_name=str(row["dept_name"] or ""),
            lead_org_name=str(row["lead_org_name"] or ""),
            pickup_method=str(row["pickup_method"] or "乡镇卫生院取药"),
            delivery_address=str(row["delivery_address"] or ""),
            drug_name=str(row["common_name"] or ""),
            custom_note=custom_note,
            action_time=now_str,
        )
        verify_type = "待核实" if stage == "submitted" else ("院内未配备" if stage == "lead_approved_procure" else "临时断货")
        reviewed = 0 if stage == "submitted" else 1
        resolved_at = now_str if next_status in ("已满足", "未解决") else ""
        conn.execute(
            """
            UPDATE patient_shortage_requests
            SET verify_type = ?, status = ?, resolution_note = ?, pharmacist_reviewed = ?,
                resolved_at = ?, workflow_stage = ?, workflow_timeline_json = ?
            WHERE id = ?
            """,
            (
                verify_type,
                next_status,
                note_text,
                reviewed,
                resolved_at,
                stage,
                json.dumps(timeline, ensure_ascii=False),
                req_id,
            ),
        )
        org_id = str(row["std_org_id"])
    rows = list_patient_shortages(org_id, owner_hash=owner_hash)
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
    actor_ctx: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """缺药处置闭环更新：牵头医院中心药房统筹审核全医共体，成员机构仅限对已审单据确认发药办结。"""
    _, orgs = resolve_shortage_review_orgs(scope)
    allowed = {o["std_org_id"] for o in orgs}
    scope_org = get_org(scope)
    is_member_org = bool(scope_org and scope_org.get("is_ld_org") == "0")
    lead_org = get_alliance_lead_org(scope) if is_member_org else None
    lead_name = lead_org["dept_name"] if lead_org else "牵头医院"
    blocked_detail: dict[str, Any] | None = None
    blocked_target = ""
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        cur = conn.execute(
            """SELECT r.*, d.common_name FROM patient_shortage_requests r
               JOIN drug_master d ON d.std_drug_id=r.std_drug_id WHERE r.id=?""",
            (req_id,),
        ).fetchone()
        if not cur or cur["std_org_id"] not in allowed:
            raise ValueError("无权操作或未找到该缺药登记。")
        if is_member_org:
            # 成员卫生院不可代审、不可改归因/备选、不可重开已办结单据；仅可在中心药房审过（处理中）后确认发药办结
            is_valid_dispense = (
                bool(cur["pharmacist_reviewed"])
                and cur["status"] == "处理中"
                and status == "已满足"
                and verify_type == cur["verify_type"]
                and alternative_drug_id.strip() == (cur["alternative_drug_id"] or "")
            )
            if not is_valid_dispense:
                blocked_target = f"{cur['request_no']} · {cur['common_name']}"
                blocked_detail = {
                    "scope": scope,
                    "lead_org": lead_name,
                    "current_status": cur["status"],
                    "requested_status": status,
                    "pharmacist_reviewed": bool(cur["pharmacist_reviewed"]),
                }
        if blocked_detail is None:
            if not pharmacist_reviewed and (status == "已满足" or alternative_drug_id):
                raise ValueError("确认发药或选用备选品规前必须完成药师复核。")
            if pharmacist_reviewed and not is_member_org:
                check = get_shortage_substitution_check(cur["std_drug_id"], cur["std_org_id"])
                if alternative_drug_id:
                    if alternative_drug_id not in {d["std_drug_id"] for d in check["backup_candidates"]}:
                        raise ValueError("所选备选品规未通过当前药品的核查。")
                    alt = conn.execute("SELECT * FROM drug_monographs WHERE std_drug_id=?", (alternative_drug_id,)).fetchone()
                    if not alt or missing_review_fields(dict(alt)):
                        raise ValueError("所选备选品规的说明书核查字段不完整。")
            resolved_at = cur["resolved_at"]
            if status != cur["status"]:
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
                    1 if (pharmacist_reviewed or is_member_org) else 0,
                    resolved_at,
                    req_id,
                ),
            )
            if actor_ctx is not None:
                record_audit_log(
                    connection=conn,
                    actor_ctx=actor_ctx,
                    category="shortage",
                    action="成员机构确认发药办结" if is_member_org else "核查并更新缺药处置",
                    target=f"{cur['request_no']} · {cur['common_name']}",
                    detail={
                        "scope": scope,
                        "registered_org": cur["std_org_id"],
                        "review_mode": "member_dispense_only" if is_member_org else "alliance_lead",
                        "verify_type": verify_type,
                        "alternative_drug_id": alternative_drug_id,
                        "previous_status": cur["status"],
                        "previous_resolved_at": cur["resolved_at"],
                        "status": status,
                        "resolved_at": resolved_at,
                    },
                )
    if blocked_detail is not None:
        if actor_ctx is not None:
            record_audit_log(
                actor_ctx=actor_ctx,
                category="shortage",
                action="成员机构越权审核拦截",
                target=blocked_target,
                result="blocked",
                detail=blocked_detail,
            )
        raise PermissionError(
            f"成员卫生院不可代审或修改审核结论，须由「{lead_name}中心药房」审核进入处理中后，方可由本院确认发药办结。"
        )
    rows = list_patient_shortages(scope, include_alliance=True)
    return next(r for r in rows if r["id"] == req_id)


def list_surplus_reports(
    scope: str,
    month: str = "",
    document_type: str = "",
    state: str = "",
) -> list[dict[str, Any]]:
    """查询云药房 2.4 医疗机构余缺药品登记台账（积压=1 / 短缺=2，与患者缺药登记独立建账）。"""
    _, orgs = resolve_scope_orgs(scope)
    org_ids = [o["std_org_id"] for o in orgs]
    marks = ",".join("?" for _ in org_ids)
    if document_type and document_type not in SURPLUS_DOC_TYPES:
        raise ValueError("单据类型仅支持 1（积压）或 2（短缺）。")
    if state and state not in SURPLUS_STATES:
        raise ValueError("余缺单据状态无效。")

    as_of = month_bounds(month)[1] if month else SNAPSHOT_DATE
    sql = f"""
        SELECT s.*,
               o.dept_name, o.ygt_name, o.hosp_level,
               d.common_name, d.trade_name, d.spec, d.pkg_spec, d.pkg_unit, d.dose_form,
               d.category_l1, d.storage_mode, d.amend_date, d.image_url,
               i.inventory_num AS current_stock,
               COALESCE(dp.dispatch_count, 0) AS dispatch_count
        FROM ygt_surplus_detail s
        JOIN orgs o ON o.std_org_id = s.std_org_id
        JOIN drug_master d ON d.std_drug_id = s.std_drug_id
        LEFT JOIN (
            SELECT std_org_id, std_drug_id,
                   CASE WHEN MAX(snapshot_rows)=1 AND MAX(days_to_expiry)>0 THEN MAX(inventory_num)
                        WHEN MAX(snapshot_rows)=1 AND MAX(days_to_expiry)<=0 THEN 0 END AS inventory_num
            FROM {inventory_snapshot_sql(as_of)}
            GROUP BY std_org_id, std_drug_id
        ) i ON i.std_org_id = s.std_org_id AND i.std_drug_id = s.std_drug_id
        LEFT JOIN (
            SELECT apply_id, COUNT(*) AS dispatch_count
            FROM ygt_dispatch_apply
            GROUP BY apply_id
        ) dp ON dp.apply_id = s.id
        WHERE s.std_org_id IN ({marks})
    """
    params: list[Any] = [*org_ids]
    if month:
        start_d, cutoff = month_bounds(month)
        sql += " AND substr(s.r_add_time, 1, 10) BETWEEN ? AND ?"
        params.extend([start_d, cutoff])
    if document_type:
        sql += " AND s.document_type = ?"
        params.append(document_type)
    if state:
        sql += " AND s.state = ?"
        params.append(state)
    sql += " ORDER BY s.r_add_time DESC, s.id DESC"
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute(sql, params)]
    for row in rows:
        row["document_type_label"] = SURPLUS_DOC_TYPES.get(row["document_type"], row["document_type"])
        row["state_label"] = SURPLUS_STATES.get(row["state"], row["state"])
        row["storage_label"] = STORAGE_LABELS.get(row["storage_mode"], row["storage_mode"])
    return rows


def _dispatch_quantities(dispatch) -> tuple[int, int]:
    """已占用但未入库、已入库；申请量只在履约尚未完成时占用。"""
    received = dispatch["in_quantity"]
    committed = dispatch["out_quantity"]
    if dispatch["response_state"] != "2":
        committed = max(committed, dispatch["transfer_quantity"])
    return max(0, committed - received), received


def _registration_stock(conn, org_id: str, drug_id: str):
    return conn.execute(
        f"""SELECT batch_no, expire_date, inventory_num, inventory_date, snapshot_rows, days_to_expiry AS expiry_days_left
            FROM {inventory_snapshot_sql(SNAPSHOT_DATE)}
            WHERE std_org_id=? AND std_drug_id=? ORDER BY expire_date, id LIMIT 1""",
        (org_id, drug_id),
    ).fetchone()


def _reportable_surplus(conn, org_id: str, stocks: dict, *, exclude_report: str = "") -> dict[str, int]:
    """当期单批实存，扣除本院的未释放报余量和已占用出库量。"""
    limits = {
        drug: int(stock["inventory_num"]) if stock["snapshot_rows"] == 1 and (stock["expiry_days_left"] or 0) > 0 else 0
        for drug, stock in stocks.items()
    }
    # 一笔履约可能同时记录在 2.4 和 2.5；按申请归属汇总，同一占用只扣一次。
    dispatch_holds: dict[tuple[str, str], int] = defaultdict(int)
    for dispatch in conn.execute(
        """SELECT d.*, COALESCE(NULLIF(d.out_batch_no, ''),
                   CASE WHEN s.document_type='1' THEN NULLIF(s.batch_no, '') END) AS donor_batch
           FROM ygt_dispatch_apply d JOIN ygt_surplus_detail s ON s.id=d.apply_id
           WHERE d.grant_org_id=? AND d.state IN ('1','2')""", (org_id,),
    ):
        drug = dispatch["std_drug_id"]
        stock = stocks.get(drug)
        if not limits.get(drug) or (dispatch["donor_batch"] and dispatch["donor_batch"] != stock["batch_no"]):
            continue
        pending, received = _dispatch_quantities(dispatch)
        # 同日及之后的出库无法确认已反映到按天上报的库存中。
        if (dispatch["outbound_time"] or "")[:10] >= stock["inventory_date"]:
            pending += received
        dispatch_holds[(drug, dispatch["apply_id"])] += pending

    for report in conn.execute(
        """SELECT id, std_drug_id, batch_no, state, dbz_quantity, kdb_quantity FROM ygt_surplus_detail
           WHERE document_type='1' AND std_org_id=?""", (org_id,),
    ):
        drug = report["std_drug_id"]
        if drug not in stocks or report["batch_no"] != stocks[drug]["batch_no"]:
            continue
        limits[drug] -= max(report["dbz_quantity"], dispatch_holds.pop((drug, report["id"]), 0))
        if report["id"] != exclude_report and report["state"] not in ("3", "5"):
            limits[drug] -= report["kdb_quantity"]
    for (drug, _), quantity in dispatch_holds.items():
        limits[drug] -= quantity
    return {drug: max(0, qty) for drug, qty in limits.items()}


def _check_surplus_capacity(conn, org_id, drug_id, batch, expiry, qty, stock, *, exclude_report=""):
    if not stock or stock["snapshot_rows"] != 1 or stock["expiry_days_left"] is None:
        raise ValueError("本院缺少可确认的单批库存快照，无法登记可调余量。")
    if stock["expiry_days_left"] <= 0:
        raise ValueError("该批次已到期，无法登记可调余量。")
    if batch != stock["batch_no"] or expiry != stock["expire_date"]:
        raise ValueError("积压登记的批号与有效期须与本院当期库存快照一致。")
    available = _reportable_surplus(conn, org_id, {drug_id: stock}, exclude_report=exclude_report)[drug_id]
    if qty > available:
        raise ValueError(f"该批次可登记余量为 {available}，本次数量为 {qty}，请核对库存和已有单据。")


def create_surplus_report(
    *,
    std_org_id: str,
    std_drug_id: str,
    document_type: str,
    report_quantity: int,
    batch_no: str = "",
    expire_date: str = "",
    contact_person: str = "",
    contact_phone: str = "",
    state: str = "2",
) -> dict[str, Any]:
    """医院内部新增云药房 2.4 余缺药品登记（支持短缺=2 与积压余量=1）。"""
    if document_type not in SURPLUS_DOC_TYPES:
        raise ValueError("单据类型仅支持 1（积压）或 2（短缺）。")
    if state not in ("0", "1", "2"):
        raise ValueError("新建单据状态仅支持待提交、已提交或已上报。")
    qty = int(report_quantity)
    if qty < 1 or qty > 10000:
        raise ValueError("上报数量须为 1 至 10000 之间的整数。")

    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        org = conn.execute("SELECT * FROM orgs WHERE std_org_id=?", (std_org_id,)).fetchone()
        if not org:
            raise ValueError("请选择有效的医疗机构。")
        drug = conn.execute(f"SELECT * FROM {ACTIVE_DRUG_CATALOG} WHERE std_drug_id=?", (std_drug_id,)).fetchone()
        if not drug:
            raise ValueError("所选药品不存在。")

        inv = _registration_stock(conn, std_org_id, std_drug_id)

        clean_batch = batch_no.strip() or (inv["batch_no"] if inv and inv["batch_no"] else ("待补录" if document_type == "2" else ""))
        if document_type == "1" and not clean_batch:
            raise ValueError("积压余量登记须填写药品批号。")

        clean_expire = expire_date.strip() or (inv["expire_date"] if inv and inv["expire_date"] else "")
        if clean_expire:
            try:
                clean_expire = date.fromisoformat(clean_expire).isoformat()
            except ValueError as exc:
                raise ValueError("有效期格式须为 YYYY-MM-DD。") from exc
        if document_type == "1":
            if not clean_expire:
                raise ValueError("积压余量登记须填写有效期至（YYYY-MM-DD）。")
            _check_surplus_capacity(conn, std_org_id, std_drug_id, clean_batch, clean_expire, qty, inv)

        clean_contact = contact_person.strip() or (org["leader"] or "药剂科值班药师")
        clean_phone = contact_phone.strip() or (org["phone"] or "")
        surplus_id = f"SUR-LIVE-{uuid4().hex[:10].upper()}"
        apply_no = f"YQ20261128{uuid4().hex[:4].upper()}"
        r_add_time = f"{SNAPSHOT_DATE} {datetime.now().strftime('%H:%M:%S')}"

        conn.execute(
            """
            INSERT INTO ygt_surplus_detail(
                id, apply_no, std_org_id, yljg_id, yljg_name, std_drug_id, gw_drug_dir_id,
                document_type, state, batch_no, expire_date, report_quantity,
                dbz_quantity, ydb_quantity, kdb_quantity, contact_person, contact_phone, r_add_time
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                surplus_id,
                apply_no,
                std_org_id,
                org["dept_id"],
                org["dept_name"],
                std_drug_id,
                drug["gw_drug_dir_id"],
                document_type,
                state,
                clean_batch,
                clean_expire,
                qty,
                0,
                0,
                qty,
                clean_contact,
                clean_phone,
                r_add_time,
            ),
        )
    rows = list_surplus_reports(std_org_id)
    return next(r for r in rows if r["id"] == surplus_id)


def update_surplus_report_state(
    surplus_id: str,
    *,
    scope: str,
    state: str,
) -> dict[str, Any]:
    """更新机构余缺登记单状态（如待提交上报、撤单、办结），按机构权限范围校验。"""
    if state not in SURPLUS_STATES:
        raise ValueError("余缺单据状态无效。")
    _, orgs = resolve_scope_orgs(scope)
    allowed = {o["std_org_id"] for o in orgs}
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        cur = conn.execute("SELECT * FROM ygt_surplus_detail WHERE id=?", (surplus_id,)).fetchone()
        if not cur or cur["std_org_id"] not in allowed:
            raise LookupError("无权操作或未找到该余缺登记单。")
        report_qty = int(cur["report_quantity"])
        dbz_qty = int(cur["dbz_quantity"])
        ydb_qty = int(cur["ydb_quantity"])
        dispatches = conn.execute(
            """SELECT * FROM ygt_dispatch_apply WHERE apply_id=? AND state IN ('1','2')""", (surplus_id,)
        ).fetchall()
        if dispatches:
            quantities = [_dispatch_quantities(d) for d in dispatches]
            pending = sum(p for p, _ in quantities)
            received = sum(r for _, r in quantities)
            if cur["state"] == "5" and dbz_qty == 0 and ydb_qty == report_qty and pending > 0:
                # 旧版手工办结会把整单写成已调出，重报时从仍保留的履约单还原。
                dbz_qty, ydb_qty = pending, received
            else:
                # 上游 2.4 可能还有本地 2.5 未覆盖的占用。保留它，已入库部分从占用转为已调。
                committed = max(dbz_qty + ydb_qty, pending + received)
                ydb_qty = max(ydb_qty, received)
                dbz_qty = max(pending, committed - ydb_qty)
        if state == "3" and (cur["state"] == "4" or dbz_qty):
            raise ValueError("单据已进入调拨中，不可直接撤单。")
        kdb_qty = 0 if state in ("3", "5") else max(0, report_qty - dbz_qty - ydb_qty)
        if cur["document_type"] == "1" and cur["state"] in ("3", "5") and kdb_qty:
            stock = _registration_stock(conn, cur["std_org_id"], cur["std_drug_id"])
            _check_surplus_capacity(conn, cur["std_org_id"], cur["std_drug_id"], cur["batch_no"],
                                    cur["expire_date"], kdb_qty, stock, exclude_report=surplus_id)
        conn.execute(
            """
            UPDATE ygt_surplus_detail
            SET state=?, dbz_quantity=?, ydb_quantity=?, kdb_quantity=?
            WHERE id=?
            """,
            (state, dbz_qty, ydb_qty, kdb_qty, surplus_id),
        )
    rows = list_surplus_reports(scope)
    return next(r for r in rows if r["id"] == surplus_id)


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
            "latest_created_at": "",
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
        if r["created_at"] > o_entry["latest_created_at"]:
            o_entry["latest_created_at"] = r["created_at"]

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
                "latest_created_at": o["latest_created_at"],
            }
        )

    recent_active_coverage = sorted(
        [c for c in coverage if c["registered"] > 0],
        key=lambda c: (c["latest_created_at"], c["registered"]),
        reverse=True,
    )[:5]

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

    # 串联：近3月缺药趋势、预测高危品规、余缺撮合、脱敏处方需求汇总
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
    demand = get_prescription_demand_summary(scope, month=month)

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
        "source_note": "省平台云药房 v1.8（库存与余缺调度）+ 脱敏门急诊处方消耗数据 + 药品说明书与 DDI 知识库（试点模拟数据）",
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
        "recent_active_coverage": recent_active_coverage,
        "shortage_items": shortage_items,
        "shortage_categories": shortage_categories,
        "monthly_shortage_trend": monthly_shortage_trend,
        "inventory_summary": forecast["summary"],
        "matching_summary": {
            "match_count": len(matching["matches"]) if matching["summary"]["snapshot_available"] else None,
            "priority_count": matching["summary"]["priority_count"],
            "cross_alliance_count": matching["summary"]["cross_alliance_count"],
            "cold_chain_match_count": sum(1 for m in matching["matches"] if m["storage_mode"] == "cold_chain"),
            "spec_alt_count": len(matching["spec_alternatives"]),
            "therapeutic_backup_count": len(matching["therapeutic_backups"]),
            "active_dispatch_count": len(matching["active_dispatches"]),
        },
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
        "matching_suggestions": [
            {k: v for k, v in m.items() if k != "counseling_pack"}
            for m in matching["matches"][:6]
        ],
        "spec_conversion_alerts": matching["spec_conversion_alerts"],
        "prescription_demand": demand["prescription_demand"],
        "top_diagnoses": demand["top_diagnoses"][:6],
        "pres_by_age": demand["by_age_group"],
        "pres_by_category": demand["by_category"][:6],
        "monthly_pres_trend": demand["monthly_trend"],
    }


def _delivery_grade(completion_rate: float, on_time_rate: float) -> str:
    if completion_rate >= 95.0 and on_time_rate >= 85.0:
        return "优秀"
    if completion_rate >= 90.0 and on_time_rate >= 75.0:
        return "合格"
    if completion_rate >= 83.0:
        return "重点关注"
    return "重点督办"


def get_delivery_performance(
    scope: str,
    month: str = DEFAULT_MONTH,
    company: str = "",
    period: str = "month",
) -> dict[str, Any]:
    """卫健委监管：计算权限范围内的配送企业完成率、配送时效、市州/区县横向对比与近三月/季度走势。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    norm_period = "quarter" if str(period or "").strip().lower() == "quarter" else "month"
    scope_name, orgs = resolve_scope_orgs(scope)
    _, cutoff = month_bounds(m)
    org_ids = [o["std_org_id"] for o in orgs]
    org_map = {o["std_org_id"]: o for o in orgs}
    ph = ",".join("?" for _ in org_ids)
    company_kw = (company or "").strip()

    ordered_months = sorted(MONTHS)
    trend_months = [mm for mm in ordered_months if mm <= m]
    prev_month = trend_months[-2] if len(trend_months) >= 2 else ""

    with get_conn() as conn:
        sql = f"""
            SELECT o.*, d.common_name, d.spec, d.pkg_unit, d.category_l1, d.storage_mode
            FROM drug_delivery_orders o
            JOIN drug_master d ON d.std_drug_id = o.std_drug_id
            WHERE o.std_org_id IN ({ph}) AND o.order_month <= ?
            ORDER BY o.order_date DESC, o.id DESC
        """
        all_rows = [dict(r) for r in conn.execute(sql, (*org_ids, m)).fetchall()]

    if company_kw:
        all_rows = [r for r in all_rows if company_kw in r["company_name_ps"]]

    cur_rows = list(all_rows) if norm_period == "quarter" else [r for r in all_rows if r["order_month"] == m]
    prev_rows = [] if norm_period == "quarter" else [r for r in all_rows if prev_month and r["order_month"] == prev_month]
    period_label = f"2026年季度汇总（{trend_months[0]}至{trend_months[-1]}）" if norm_period == "quarter" and trend_months else m

    def _agg(rows_subset: list[dict[str, Any]]) -> dict[str, Any]:
        order_cnt = len(rows_subset)
        plan_total = sum(int(r["plan_qty"]) for r in rows_subset)
        deliv_total = sum(int(r["delivered_qty"]) for r in rows_subset)
        comp_rate = round(deliv_total / plan_total * 100, 1) if plan_total else 0.0
        on_time_cnt = sum(
            1
            for r in rows_subset
            if float(r["delivery_hours"]) <= float(r["sla_hours"]) and r["status"] != "超期未到"
        )
        on_time_rate = round(on_time_cnt / order_cnt * 100, 1) if order_cnt else 0.0
        avg_hours = round(sum(float(r["delivery_hours"]) for r in rows_subset) / order_cnt, 1) if order_cnt else 0.0
        delayed_cnt = sum(1 for r in rows_subset if float(r["delivery_hours"]) > float(r["sla_hours"]) or r["status"] == "超期未到")
        shortfall_cnt = sum(1 for r in rows_subset if int(r["delivered_qty"]) < int(r["plan_qty"]))
        alert_cnt = sum(1 for r in rows_subset if r["status"] != "按期足量")
        return {
            "order_count": order_cnt,
            "plan_qty": plan_total,
            "delivered_qty": deliv_total,
            "completion_rate": comp_rate,
            "on_time_rate": on_time_rate,
            "avg_delivery_hours": avg_hours,
            "delayed_orders": delayed_cnt,
            "shortfall_orders": shortfall_cnt,
            "alert_orders_count": alert_cnt,
        }

    cur_kpi = _agg(cur_rows)
    prev_kpi = _agg(prev_rows) if prev_rows else None
    cur_kpi["company_count"] = len({r["company_name_ps"] for r in cur_rows})
    cur_kpi["mom_completion_diff"] = (
        round(cur_kpi["completion_rate"] - prev_kpi["completion_rate"], 1) if prev_kpi else None
    )
    cur_kpi["mom_hours_diff"] = (
        round(cur_kpi["avg_delivery_hours"] - prev_kpi["avg_delivery_hours"], 1) if prev_kpi else None
    )

    # 1. 企业横向考核排名（完成率低/超期多者突出警示，默认按完成率从高到低展示排名）
    by_comp_groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in cur_rows:
        by_comp_groups[r["company_name_ps"]].append(r)

    by_company = []
    for comp_name, group in by_comp_groups.items():
        st = _agg(group)
        prev_comp_rows = [r for r in prev_rows if r["company_name_ps"] == comp_name]
        prev_st = _agg(prev_comp_rows) if prev_comp_rows else None
        cities = sorted({r["city_name"] for r in group})
        by_company.append(
            {
                "company_name": comp_name,
                "cities": cities,
                **st,
                "mom_completion_diff": round(st["completion_rate"] - prev_st["completion_rate"], 1) if prev_st else None,
                "grade": _delivery_grade(st["completion_rate"], st["on_time_rate"]),
            }
        )
    by_company.sort(key=lambda x: (-x["completion_rate"], x["avg_delivery_hours"], x["company_name"]))

    # 2. 横向区域对比：省级看市州，市州看区县，区县/医共体看医疗机构
    admin_meta = COMMISSION_ADMIN_SCOPE_MAP.get(scope)
    if scope == PROVINCE_SCOPE:
        region_level = "市州"
        region_key = lambda r: (f"CITY_{r['city_code']}", r["city_name"])
    elif admin_meta and admin_meta["tier"] == "city":
        region_level = "区县"
        region_key = lambda r: (f"COUNTY_{r['county_code']}", r["county_name"])
    else:
        region_level = "医疗机构"
        region_key = lambda r: (r["std_org_id"], org_map.get(r["std_org_id"], {}).get("dept_name", r["std_org_id"]))

    by_region_groups: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for r in cur_rows:
        by_region_groups[region_key(r)].append(r)

    by_region = []
    for (rid, rname), group in by_region_groups.items():
        st = _agg(group)
        by_region.append(
            {
                "region_id": rid,
                "region_name": rname,
                "region_level": region_level,
                **st,
            }
        )
    by_region.sort(key=lambda x: (x["completion_rate"], -x["avg_delivery_hours"]))

    # 3. 纵向近三月趋势
    monthly_trend = []
    for mm in trend_months:
        m_rows = [r for r in all_rows if r["order_month"] == mm]
        st = _agg(m_rows)
        monthly_trend.append({"month": mm, **st})

    # 4. 重点超期与缺配告警清单（优先展示未到/缺配与超期最长单据）
    risk_orders = [
        r for r in cur_rows if r["status"] in ("超期未到", "部分缺配", "延迟送达")
    ]
    status_priority = {"超期未到": 0, "部分缺配": 1, "延迟送达": 2}
    risk_orders.sort(
        key=lambda r: (
            status_priority.get(r["status"], 9),
            -float(r["delivery_hours"]),
            r["order_date"],
        )
    )
    alert_orders = [
        {
            "id": r["id"],
            "order_no": r["order_no"],
            "order_date": r["order_date"],
            "expected_delivery_date": r.get("expected_delivery_date") or "",
            "actual_delivery_date": r.get("actual_delivery_date") or "",
            "std_org_id": r["std_org_id"],
            "hospital": org_map.get(r["std_org_id"], {}).get("dept_name", r["std_org_id"]),
            "city_name": r["city_name"],
            "county_name": r["county_name"],
            "std_drug_id": r["std_drug_id"],
            "common_name": r["common_name"],
            "spec": r["spec"],
            "pkg_unit": r["pkg_unit"],
            "storage_mode": r["storage_mode"],
            "company_name": r["company_name_ps"],
            "plan_qty": int(r["plan_qty"]),
            "delivered_qty": int(r["delivered_qty"]),
            "completion_rate": round(int(r["delivered_qty"]) / max(1, int(r["plan_qty"])) * 100, 1),
            "delivery_hours": float(r["delivery_hours"]),
            "sla_hours": int(r["sla_hours"]),
            "status": r["status"],
            "delay_reason": r["delay_reason"] or "超承诺配送时限",
        }
        for r in risk_orders[:15]
    ]

    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": m,
        "period": norm_period,
        "period_label": period_label,
        "prev_month": prev_month,
        "as_of": cutoff,
        "region_level": region_level,
        "data_source_meta": {
            "source_name": "湖北省医药招采子系统（订单与入库验收直连口径）",
            "audit_note": "配送完成率与平均响应时效均依据招采下单时间与医疗机构实际入库验收时间自动核算，支持按单追溯核验。",
        },
        "kpi": cur_kpi,
        "by_company": by_company,
        "by_region": by_region,
        "monthly_trend": monthly_trend,
        "alert_orders": alert_orders,
    }


def _anomaly_level(yoy_pct: float | None, mom_pct: float | None) -> tuple[str, str]:
    yoy = yoy_pct if yoy_pct is not None else 0.0
    mom = mom_pct if mom_pct is not None else 0.0
    if yoy >= 40.0 or mom >= 35.0:
        return "red", "红牌飙升"
    if yoy >= 20.0 or mom >= 15.0:
        return "amber", "橙牌关注"
    if yoy <= -15.0 or (mom_pct is not None and mom <= -15.0):
        return "drop", "明显回落"
    return "normal", "平稳运行"


def _next_month_str(month: str) -> str:
    year_i, mon_i = map(int, month.split("-"))
    if mon_i == 12:
        return f"{year_i + 1}-01"
    return f"{year_i}-{mon_i + 1:02d}"


def get_usage_anomaly_analysis(
    scope: str,
    month: str = DEFAULT_MONTH,
    category: str = "",
) -> dict[str, Any]:
    """卫健委监管：结合药品说明书药理分类统计当月用量同比/环比异动、单品飙升与下月趋势预测。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    scope_name, orgs = resolve_scope_orgs(scope)
    _, cutoff = month_bounds(m)
    org_ids = [o["std_org_id"] for o in orgs]
    org_map = {o["std_org_id"]: o for o in orgs}
    ph = ",".join("?" for _ in org_ids)
    cat_kw = (category or "").strip()

    ordered_months = sorted(MONTHS)
    trend_months = [mm for mm in ordered_months if mm <= m]
    prev_month = trend_months[-2] if len(trend_months) >= 2 else ""
    year_i, mon_i = map(int, m.split("-"))
    baseline_month = f"{year_i - 1}-{mon_i:02d}"
    next_month = _next_month_str(m)

    with get_conn() as conn:
        pres_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT substr(p.pres_date, 1, 7) AS ym, p.std_org_id, p.std_drug_id,
                       p.age_group, COUNT(DISTINCT p.pres_no) AS pres_cnt, SUM(p.disp_qty) AS qty,
                       d.common_name, d.spec, d.pkg_unit, d.drug_type, d.category_l1, d.storage_mode,
                       COALESCE(m.indication, '') AS indication,
                       COALESCE(m.warningsChildren, '') AS warnings_children
                FROM outp_pres_detail_clean p
                JOIN drug_master d ON d.std_drug_id = p.std_drug_id
                LEFT JOIN drug_monographs m ON m.std_drug_id = d.std_drug_id
                WHERE p.std_org_id IN ({ph}) AND substr(p.pres_date, 1, 7) <= ?
                GROUP BY ym, p.std_org_id, p.std_drug_id, p.age_group
                """,
                (*org_ids, m),
            ).fetchall()
        ]
        yoy_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT y.stat_month, y.std_org_id, y.std_drug_id, y.yoy_pres_count, y.yoy_disp_qty,
                       d.category_l1
                FROM drug_usage_yoy_baseline y
                JOIN drug_master d ON d.std_drug_id = y.std_drug_id
                WHERE y.std_org_id IN ({ph}) AND y.stat_month = ?
                """,
                (*org_ids, m),
            ).fetchall()
        ]
        inv_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT std_drug_id, SUM(inventory_num) AS total_inv, SUM(expend_num) AS total_exp30
                FROM his_hos_drug_inventory
                WHERE std_org_id IN ({ph})
                GROUP BY std_drug_id
                """,
                (*org_ids,),
            ).fetchall()
        ]

    if cat_kw:
        pres_rows = [r for r in pres_rows if cat_kw in r["category_l1"]]
        yoy_rows = [r for r in yoy_rows if cat_kw in r["category_l1"]]

    inv_by_drug = {r["std_drug_id"]: r for r in inv_rows}

    # 按说明书药理大类聚合当期、上期、去年同期及人群结构
    cat_cur: dict[str, dict[str, Any]] = {}
    cat_prev: dict[str, float] = defaultdict(float)
    cat_yoy: dict[str, float] = defaultdict(float)
    drug_cur: dict[str, dict[str, Any]] = {}
    drug_prev: dict[str, float] = defaultdict(float)
    drug_yoy: dict[str, float] = defaultdict(float)
    month_cat_qty: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    month_total_qty: dict[str, float] = defaultdict(float)

    admin_meta = COMMISSION_ADMIN_SCOPE_MAP.get(scope)
    if scope == PROVINCE_SCOPE:
        region_level = "市州"
        def _org_region(oid: str) -> tuple[str, str]:
            area = str(org_map.get(oid, {}).get("area_code") or "")
            if area.startswith("4212"):
                return ("CITY_4212", "咸宁市")
            return ("CITY_4228", "恩施州")
    elif admin_meta and admin_meta["tier"] == "city":
        region_level = "区县"
        def _org_region(oid: str) -> tuple[str, str]:
            o = org_map.get(oid, {})
            return (f"COUNTY_{o.get('area_code', '')}", str(o.get("area_name") or "").replace("咸宁市", "").replace("恩施州", "") or oid)
    else:
        region_level = "医疗机构"
        def _org_region(oid: str) -> tuple[str, str]:
            return (oid, org_map.get(oid, {}).get("dept_name", oid))

    region_cur: dict[tuple[str, str], float] = defaultdict(float)
    region_prev: dict[tuple[str, str], float] = defaultdict(float)
    region_yoy: dict[tuple[str, str], float] = defaultdict(float)

    for r in pres_rows:
        ym = r["ym"]
        cat = r["category_l1"]
        did = r["std_drug_id"]
        qty = float(r["qty"])
        pres = int(r["pres_cnt"])
        month_total_qty[ym] += qty
        month_cat_qty[ym][cat] += qty

        if ym == m:
            if cat not in cat_cur:
                cat_cur[cat] = {
                    "category_l1": cat,
                    "drug_type_label": "中成药" if r["drug_type"] == "2" else "西药",
                    "drugs": set(),
                    "qty": 0.0,
                    "pres": 0,
                    "ped_qty": 0.0,
                    "elderly_qty": 0.0,
                    "indications": [],
                }
            cc = cat_cur[cat]
            cc["drugs"].add(did)
            cc["qty"] += qty
            cc["pres"] += pres
            if r["age_group"] == "儿童":
                cc["ped_qty"] += qty
            elif r["age_group"] == "老年":
                cc["elderly_qty"] += qty
            ind = str(r["indication"] or "").strip()
            if ind and len(cc["indications"]) < 2 and ind not in cc["indications"]:
                cc["indications"].append(ind[:44].rstrip("，。；; "))

            if did not in drug_cur:
                drug_cur[did] = {
                    "std_drug_id": did,
                    "common_name": r["common_name"],
                    "spec": r["spec"],
                    "pkg_unit": r["pkg_unit"],
                    "category_l1": cat,
                    "storage_mode": r["storage_mode"],
                    "indication": ind[:52].rstrip("，。；; "),
                    "qty": 0.0,
                    "pres": 0,
                    "ped_qty": 0.0,
                }
            dc = drug_cur[did]
            dc["qty"] += qty
            dc["pres"] += pres
            if r["age_group"] == "儿童":
                dc["ped_qty"] += qty

            region_cur[_org_region(r["std_org_id"])] += qty
        elif prev_month and ym == prev_month:
            cat_prev[cat] += qty
            drug_prev[did] += qty
            region_prev[_org_region(r["std_org_id"])] += qty

    for r in yoy_rows:
        qty = float(r["yoy_disp_qty"])
        cat_yoy[r["category_l1"]] += qty
        drug_yoy[r["std_drug_id"]] += qty
        region_yoy[_org_region(r["std_org_id"])] += qty

    # 单品规异动列表
    drug_list: list[dict[str, Any]] = []
    for did, dc in drug_cur.items():
        cur_q = round(dc["qty"], 1)
        prev_q = round(drug_prev.get(did, 0.0), 1)
        yoy_q = round(drug_yoy.get(did, 0.0), 1)
        mom_pct = round((cur_q - prev_q) / prev_q * 100, 1) if (prev_month and prev_q > 0) else None
        yoy_pct = round((cur_q - yoy_q) / yoy_q * 100, 1) if yoy_q > 0 else None
        lvl, lbl = _anomaly_level(yoy_pct, mom_pct)
        inv_info = inv_by_drug.get(did, {})
        total_inv = round(float(inv_info.get("total_inv") or 0.0), 1)
        exp30 = float(inv_info.get("total_exp30") or 0.0)
        cover_days = round(total_inv / (exp30 / 30.0), 1) if exp30 > 0 else 999.0
        drug_list.append(
            {
                "std_drug_id": did,
                "common_name": dc["common_name"],
                "spec": dc["spec"],
                "pkg_unit": dc["pkg_unit"],
                "category_l1": dc["category_l1"],
                "storage_mode": dc["storage_mode"],
                "current_qty": cur_q,
                "prev_qty": prev_q,
                "mom_pct": mom_pct,
                "yoy_qty": yoy_q,
                "yoy_pct": yoy_pct,
                "alert_level": lvl,
                "alert_label": lbl,
                "pediatric_share_pct": round(dc["ped_qty"] / cur_q * 100, 1) if cur_q > 0 else 0.0,
                "total_inventory": total_inv,
                "estimated_cover_days": cover_days,
                "indication": dc["indication"],
            }
        )
    drug_list.sort(key=lambda x: (-(x["yoy_pct"] if x["yoy_pct"] is not None else -999), -x["current_qty"]))

    # 说明书药理大类同环比异动表
    categories_out: list[dict[str, Any]] = []
    total_next_forecast = 0.0
    for cat, cc in cat_cur.items():
        cur_q = round(cc["qty"], 1)
        prev_q = round(cat_prev.get(cat, 0.0), 1)
        yoy_q = round(cat_yoy.get(cat, 0.0), 1)
        mom_pct = round((cur_q - prev_q) / prev_q * 100, 1) if (prev_month and prev_q > 0) else None
        yoy_pct = round((cur_q - yoy_q) / yoy_q * 100, 1) if yoy_q > 0 else None
        lvl, lbl = _anomaly_level(yoy_pct, mom_pct)
        # 基于环比动量推演下月预测用量（受控在 0.90–1.28 之间避免指数失真）
        momentum = 1.0 + max(-0.10, min(0.28, ((mom_pct or 0.0) / 100.0) * 0.55))
        next_q = round(cur_q * momentum, 1)
        total_next_forecast += next_q
        cat_top_drugs = [
            f"{d['common_name']}({d['yoy_pct']:+.1f}%)" if d["yoy_pct"] is not None else d["common_name"]
            for d in drug_list
            if d["category_l1"] == cat
        ][:3]
        categories_out.append(
            {
                "category_l1": cat,
                "drug_type_label": cc["drug_type_label"],
                "drug_count": len(cc["drugs"]),
                "current_qty": cur_q,
                "current_pres": cc["pres"],
                "prev_qty": prev_q,
                "mom_pct": mom_pct,
                "yoy_qty": yoy_q,
                "yoy_pct": yoy_pct,
                "alert_level": lvl,
                "alert_label": lbl,
                "pediatric_share_pct": round(cc["ped_qty"] / cur_q * 100, 1) if cur_q > 0 else 0.0,
                "elderly_share_pct": round(cc["elderly_qty"] / cur_q * 100, 1) if cur_q > 0 else 0.0,
                "top_drugs": cat_top_drugs,
                "monograph_basis": "；".join(cc["indications"]) if cc["indications"] else "按说明书药理分类归集",
                "next_month_forecast_qty": next_q,
            }
        )
    categories_out.sort(key=lambda x: (-(x["yoy_pct"] if x["yoy_pct"] is not None else -999), -x["current_qty"]))

    # 区域异动对比
    by_region = []
    for (rid, rname), cur_q in region_cur.items():
        prev_q = region_prev.get((rid, rname), 0.0)
        yoy_q = region_yoy.get((rid, rname), 0.0)
        mom_pct = round((cur_q - prev_q) / prev_q * 100, 1) if (prev_month and prev_q > 0) else None
        yoy_pct = round((cur_q - yoy_q) / yoy_q * 100, 1) if yoy_q > 0 else None
        lvl, lbl = _anomaly_level(yoy_pct, mom_pct)
        by_region.append(
            {
                "region_id": rid,
                "region_name": rname,
                "region_level": region_level,
                "current_qty": round(cur_q, 1),
                "prev_qty": round(prev_q, 1),
                "mom_pct": mom_pct,
                "yoy_qty": round(yoy_q, 1),
                "yoy_pct": yoy_pct,
                "alert_level": lvl,
                "alert_label": lbl,
            }
        )
    by_region.sort(key=lambda x: (-(x["yoy_pct"] if x["yoy_pct"] is not None else -999), -x["current_qty"]))

    total_cur = round(sum(c["current_qty"] for c in categories_out), 1)
    total_prev = round(sum(c["prev_qty"] for c in categories_out), 1)
    total_yoy = round(sum(c["yoy_qty"] for c in categories_out), 1)
    top_cat_names = [c["category_l1"] for c in categories_out[:4]]
    monthly_trend = [
        {
            "month": mm,
            "total_qty": round(month_total_qty.get(mm, 0.0), 1),
            "by_top_category": {
                cname: round(month_cat_qty[mm].get(cname, 0.0), 1)
                for cname in top_cat_names
            },
        }
        for mm in trend_months
    ]

    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": m,
        "prev_month": prev_month,
        "baseline_month": baseline_month,
        "next_month": next_month,
        "as_of": cutoff,
        "region_level": region_level,
        "summary": {
            "total_categories": len(categories_out),
            "red_alert_categories": sum(1 for c in categories_out if c["alert_level"] == "red"),
            "amber_alert_categories": sum(1 for c in categories_out if c["alert_level"] == "amber"),
            "total_disp_qty": total_cur,
            "prev_disp_qty": total_prev,
            "yoy_disp_qty": total_yoy,
            "overall_mom_pct": round((total_cur - total_prev) / total_prev * 100, 1) if (prev_month and total_prev > 0) else None,
            "overall_yoy_pct": round((total_cur - total_yoy) / total_yoy * 100, 1) if total_yoy > 0 else None,
            "next_month_label": next_month,
            "next_month_forecast_qty": round(total_next_forecast, 1),
        },
        "categories": categories_out,
        "top_surge_drugs": drug_list[:10],
        "by_region": by_region,
        "monthly_trend": monthly_trend,
    }


# ==========================================================================
# 数智药政智能体核心底座：1.1 目录治理 / 2.1-2.2 处方双轨抽查与省自定义规则库
# / 2.3.1 五大症候群预警 / 2.3.3 基本药物配备使用分析
# ==========================================================================


def get_catalog_governance(scope: str, issue_filter: str = "") -> dict[str, Any]:
    """数据治理 1.1：基于 AI 数字人知识库清洗标注医疗机构药品目录进展与异常对照。"""
    scope_name, orgs = resolve_scope_orgs(scope)
    org_ids = [o["std_org_id"] for o in orgs]
    org_map = {o["std_org_id"]: o for o in orgs}
    ph = ",".join("?" for _ in org_ids)

    with get_conn() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT g.*, m.common_name, m.spec, m.license_info, m.medicare_code,
                       m.category_l1, m.storage_mode, m.pediatric_tag,
                       m.is_essential_drug, m.essential_batch
                FROM catalog_governance_records g
                JOIN drug_master m ON m.std_drug_id = g.std_drug_id
                WHERE g.std_org_id IN ({ph})
                ORDER BY CASE WHEN g.issue_type = '正常映射' THEN 1 ELSE 0 END,
                         CASE WHEN g.governance_status = '待人工复核' THEN 0 ELSE 1 END,
                         g.std_org_id, g.std_drug_id
                """,
                org_ids,
            ).fetchall()
        ]

    issue_counts: dict[str, int] = defaultdict(int)
    by_org_acc: dict[str, dict[str, Any]] = {
        o["std_org_id"]: {
            "std_org_id": o["std_org_id"],
            "hospital": o["dept_name"],
            "hosp_level": o["hosp_level"],
            "ygt_name": o["ygt_name"],
            "total": 0,
            "issues": 0,
            "cleaned": 0,
            "pending_review": 0,
        }
        for o in orgs
    }

    from .seed_data import DRUG_SYNDROME_TAGS_MAP

    syndrome_tag_counts: dict[str, dict[str, Any]] = {}
    enriched: list[dict[str, Any]] = []
    for r in rows:
        try:
            tags = json.loads(r.get("annotated_tags_json") or "[]")
        except json.JSONDecodeError:
            tags = []
        syn_code, syn_tags = DRUG_SYNDROME_TAGS_MAP.get(r["std_drug_id"], ("", []))
        for st in syn_tags:
            if st not in tags:
                tags.append(st)
        if syn_code:
            syn_label = next((t for t in syn_tags if "症候群" in t), syn_tags[-1] if syn_tags else "")
            if syn_label:
                entry = syndrome_tag_counts.setdefault(
                    syn_code,
                    {"syndrome_code": syn_code, "label": syn_label, "record_count": 0, "drugs": set()},
                )
                entry["record_count"] += 1
                entry["drugs"].add(r["std_drug_id"])
        is_issue = r["issue_type"] != "正常映射"
        is_cleaned = r["governance_status"] == "已清洗标注"
        issue_counts[r["issue_type"]] += 1

        ob = by_org_acc[r["std_org_id"]]
        ob["total"] += 1
        if is_issue:
            ob["issues"] += 1
        if is_cleaned:
            ob["cleaned"] += 1
        else:
            ob["pending_review"] += 1

        enriched.append(
            {
                "id": r["id"],
                "std_org_id": r["std_org_id"],
                "hospital": org_map.get(r["std_org_id"], {}).get("dept_name", r["std_org_id"]),
                "hosp_level": org_map.get(r["std_org_id"], {}).get("hosp_level", ""),
                "std_drug_id": r["std_drug_id"],
                "raw_his_code": r["raw_his_code"],
                "raw_drug_name": r["raw_drug_name"],
                "raw_spec": r["raw_spec"],
                "raw_medicare_code": r["raw_medicare_code"],
                "std_common_name": r["common_name"],
                "std_spec": r["spec"],
                "std_medicare_code": r["medicare_code"],
                "license_info": r["license_info"],
                "category_l1": r["category_l1"],
                "is_essential_drug": bool(r["is_essential_drug"]),
                "essential_batch": r["essential_batch"] or "",
                "syndrome_code": syn_code,
                "syndrome_tags": list(syn_tags),
                "issue_type": r["issue_type"],
                "governance_status": r["governance_status"],
                "annotated_tags": tags,
                "cleaned_summary": r["cleaned_summary"],
                "cleaned_at": r["cleaned_at"],
            }
        )

    total = len(enriched)
    issue_total = sum(1 for x in enriched if x["issue_type"] != "正常映射")
    cleaned_total = sum(1 for x in enriched if x["governance_status"] == "已清洗标注")
    pending_total = total - cleaned_total
    syndrome_tagged_count = sum(1 for x in enriched if x["syndrome_code"])
    syndrome_tag_breakdown = [
        {
            "syndrome_code": v["syndrome_code"],
            "label": v["label"],
            "record_count": v["record_count"],
            "drug_count": len(v["drugs"]),
        }
        for v in sorted(syndrome_tag_counts.values(), key=lambda x: -x["record_count"])
    ]

    by_org = []
    for ob in by_org_acc.values():
        ob["clean_rate_pct"] = round(ob["cleaned"] / ob["total"] * 100, 1) if ob["total"] else 0.0
        by_org.append(ob)
    by_org.sort(key=lambda x: (-x["issues"], x["clean_rate_pct"], x["hospital"]))

    kw = (issue_filter or "").strip()
    if kw == "issues_only":
        filtered_items = [x for x in enriched if x["issue_type"] != "正常映射"]
    elif kw and kw != "all":
        filtered_items = [x for x in enriched if x["issue_type"] == kw or x["governance_status"] == kw]
    else:
        filtered_items = enriched

    return {
        "scope": scope,
        "scope_name": scope_name,
        "knowledge_base": "AI数智人药师标准药品知识库（37字段说明书 + 疾病/症候群监测标签 + 医保/基药/DDI）",
        "summary": {
            "total_records": total,
            "issue_records": issue_total,
            "cleaned_records": cleaned_total,
            "pending_review": pending_total,
            "clean_rate_pct": round(cleaned_total / total * 100, 1) if total else 0.0,
            "essential_annotated": sum(1 for x in enriched if x["is_essential_drug"]),
            "cold_chain_annotated": sum(1 for x in enriched if "2-8℃冷链" in x["annotated_tags"]),
            "pediatric_annotated": sum(1 for x in enriched if "儿童适用" in x["annotated_tags"]),
            "syndrome_tagged_count": syndrome_tagged_count,
            "by_issue_type": dict(issue_counts),
        },
        "syndrome_tag_breakdown": syndrome_tag_breakdown,
        "by_org": by_org,
        "items": filtered_items,
    }


def _normalize_audit_rule_row(row: dict[str, Any]) -> dict[str, Any]:
    r = dict(row)
    r["enabled"] = bool(r.get("enabled", 1))
    r["is_builtin"] = bool(r.get("is_builtin", 0))
    sev = r.get("severity") or "警示"
    popup = (r.get("popup_type") or "").strip()
    if popup not in OFFICIAL_POPUP_TYPES:
        popup = "拦截" if sev in ("禁用", "重度") else "警示"
    r["popup_type"] = popup
    r["reference_basis"] = (r.get("reference_basis") or "说明书").strip()
    batch = (r.get("rule_batch") or "").strip()
    if not batch:
        batch = "grassroots_demo" if r["is_builtin"] else "custom"
    r["rule_batch"] = batch
    r["drug_seq"] = int(r.get("drug_seq") or 0)
    r["drug_generic_name"] = (r.get("drug_generic_name") or r.get("target_drug_keyword") or "").strip()
    return r


def list_provincial_audit_rules(
    *,
    only_enabled: bool = False,
    batch: str = "",
    drug_keyword: str = "",
    category: str = "",
    popup_type: str = "",
) -> list[dict[str, Any]]:
    conds: list[str] = []
    params: list[Any] = []
    if only_enabled:
        conds.append("enabled = 1")
    if batch.strip():
        conds.append("rule_batch = ?")
        params.append(batch.strip())
    if category.strip():
        conds.append("category = ?")
        params.append(category.strip())
    if popup_type.strip():
        conds.append("popup_type = ?")
        params.append(popup_type.strip())
    if drug_keyword.strip():
        q = f"%{drug_keyword.strip()}%"
        conds.append(
            "(drug_generic_name LIKE ? OR target_drug_keyword LIKE ? OR rule_name LIKE ? OR condition_desc LIKE ? OR reference_basis LIKE ? OR rule_code LIKE ?)"
        )
        params.extend([q, q, q, q, q, q])
    sql = "SELECT * FROM provincial_audit_rules"
    if conds:
        sql += " WHERE " + " AND ".join(conds)
    sql += (
        " ORDER BY CASE rule_batch WHEN 'custom' THEN 0 WHEN 'grassroots_demo' THEN 1 ELSE 2 END, "
        "drug_seq ASC, rule_code ASC"
    )
    with get_conn() as conn:
        rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
    return [_normalize_audit_rule_row(r) for r in rows]


def query_provincial_audit_rules_knowledge(
    *,
    drug_keyword: str = "",
    category: str = "",
    popup_type: str = "",
    batch: str = "",
    limit: int = 80,
) -> dict[str, Any]:
    """面向智能体与接口的省级审方规则知识检索（默认返回官方批次口径、匹配细则与参考依据）。"""
    all_rules = list_provincial_audit_rules(only_enabled=False)
    matched = list_provincial_audit_rules(
        only_enabled=False,
        batch=batch,
        drug_keyword=drug_keyword,
        category=category,
        popup_type=popup_type,
    )
    by_popup: dict[str, int] = {}
    by_cat: dict[str, int] = {}
    drugs_seen: list[str] = []
    drug_set: set[str] = set()
    for r in matched:
        by_popup[r["popup_type"]] = by_popup.get(r["popup_type"], 0) + 1
        by_cat[r["category"]] = by_cat.get(r["category"], 0) + 1
        dn = r["drug_generic_name"]
        if dn and dn not in drug_set:
            drug_set.add(dn)
            drugs_seen.append(dn)

    batch1_drugs = sorted(
        {
            (r["drug_seq"], r["drug_generic_name"])
            for r in all_rules
            if r["rule_batch"] == "batch1_monitored" and r["drug_seq"] > 0
        }
    )
    safe_limit = max(1, min(300, int(limit or 80)))
    return {
        "doc_meta": BATCH1_DOC_META,
        "total_rules_in_library": len(all_rules),
        "batch1_drug_count": len(batch1_drugs),
        "batch1_drugs_index": [f"{seq}.{name}" for seq, name in batch1_drugs],
        "filters": {
            "drug_keyword": drug_keyword.strip(),
            "category": category.strip(),
            "popup_type": popup_type.strip(),
            "batch": batch.strip(),
        },
        "matched_count": len(matched),
        "matched_drug_count": len(drugs_seen),
        "matched_drugs": drugs_seen[:50],
        "by_popup_type": by_popup,
        "by_category": by_cat,
        "truncated": len(matched) > safe_limit,
        "items": [
            {
                "rule_code": r["rule_code"],
                "drug_seq": r["drug_seq"],
                "drug_generic_name": r["drug_generic_name"],
                "rule_name": r["rule_name"],
                "popup_type": r["popup_type"],
                "category": r["category"],
                "severity": r["severity"],
                "enabled": r["enabled"],
                "rule_batch": r["rule_batch"],
                "condition_desc": r["condition_desc"],
                "action_advice": r["action_advice"],
                "reference_basis": r["reference_basis"],
            }
            for r in matched[:safe_limit]
        ],
    }


def find_drug_id_in_master(keyword: str) -> str | None:
    """在完整药品主表（含重点监控抽查品规）中按关键词查找最匹配的 std_drug_id。"""
    kw = (keyword or "").strip()
    if not kw:
        return None
    q = f"%{kw}%"
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT std_drug_id FROM drug_master
            WHERE common_name LIKE ? OR trade_name LIKE ? OR license_info LIKE ? OR medicare_code LIKE ?
            ORDER BY CASE WHEN common_name = ? THEN 0 WHEN common_name LIKE ? THEN 1 ELSE 2 END, std_drug_id ASC
            LIMIT 1
            """,
            (q, q, q, q, kw, f"{kw}%"),
        ).fetchone()
    return row["std_drug_id"] if row else None


def create_provincial_audit_rule(
    *,
    rule_name: str,
    category: str,
    severity: str = "",
    popup_type: str = "",
    drug_generic_name: str = "",
    target_drug_keyword: str,
    target_diag_keyword: str = "",
    target_age_group: str = "",
    condition_desc: str,
    action_advice: str = "",
    reference_basis: str = "",
    actor_ctx: dict[str, Any] | None = None,
) -> dict[str, Any]:
    name_clean = rule_name.strip()
    drug_kw = target_drug_keyword.strip()
    diag_kw = target_diag_keyword.strip()
    age_clean = target_age_group.strip()
    popup_clean = popup_type.strip()
    sev_clean = severity.strip()

    if popup_clean:
        if popup_clean not in OFFICIAL_POPUP_TYPES:
            raise ValueError("弹框类型仅支持：拦截 / 拦截/警示 / 警示。")
        if not sev_clean:
            sev_clean = popup_to_severity(popup_clean)
    else:
        sev_clean = sev_clean or "警示"
        popup_clean = "拦截" if sev_clean in ("禁用", "重度") else "警示"

    if len(name_clean) < 2:
        raise ValueError("规则名称至少 2 个字。")
    if not drug_kw and not diag_kw:
        raise ValueError("请至少填写「目标药品关键词」或「目标诊断关键词」之一，用于处方抽查匹配。")
    if sev_clean not in ("禁用", "重度", "警示"):
        raise ValueError("拦截等级仅支持：禁用 / 重度 / 警示。")
    if age_clean and age_clean not in ("儿童", "成人", "老年"):
        raise ValueError("人群限定仅支持：留空（不限）、儿童、成人、老年。")

    now = datetime.now().astimezone().strftime("%Y-%m-%d %H:%M")
    actor_label = (actor_ctx or {}).get("display_name") or "省卫健委药政处"
    generic_clean = (drug_generic_name or drug_kw).strip()
    ref_clean = (reference_basis or "说明书").strip()
    advice_clean = action_advice.strip() or popup_action_advice(popup_clean)
    with get_conn() as conn:
        custom_cnt = conn.execute(
            "SELECT COUNT(*) FROM provincial_audit_rules WHERE is_builtin = 0"
        ).fetchone()[0]
        suffix = uuid4().hex[:4].upper()
        rule_id = f"RULE-HB-C{suffix}"
        rule_code = f"HB-C{custom_cnt + 1:02d}"
        while conn.execute("SELECT 1 FROM provincial_audit_rules WHERE rule_code = ?", (rule_code,)).fetchone():
            custom_cnt += 1
            rule_code = f"HB-C{custom_cnt + 1:02d}"
        conn.execute(
            """
            INSERT INTO provincial_audit_rules(
                id, rule_code, rule_name, category, severity, popup_type, rule_source,
                rule_batch, drug_seq, drug_generic_name,
                target_drug_keyword, target_diag_keyword, target_age_group,
                condition_desc, action_advice, reference_basis,
                enabled, is_builtin, updated_at, updated_by
            ) VALUES (?,?,?,?,?,?,'湖北省卫健委自定义规则库','custom',0,?,?,?,?,?,?,?,1,0,?,?)
            """,
            (
                rule_id,
                rule_code,
                name_clean,
                category.strip() or "适应症",
                sev_clean,
                popup_clean,
                generic_clean,
                drug_kw,
                diag_kw,
                age_clean,
                condition_desc.strip(),
                advice_clean,
                ref_clean,
                now,
                actor_label,
            ),
        )
        row = dict(conn.execute("SELECT * FROM provincial_audit_rules WHERE id = ?", (rule_id,)).fetchone())
    row = _normalize_audit_rule_row(row)
    if actor_ctx:
        record_audit_log(
            actor_ctx=actor_ctx,
            category="rule",
            action="新增省级自定义审核规则",
            target=f"{rule_code} {name_clean}",
            result="success",
            detail={"rule_id": rule_id, "drug_keyword": drug_kw, "severity": sev_clean, "popup_type": popup_clean},
        )
    return row


def update_provincial_audit_rule(
    rule_id: str,
    *,
    enabled: bool | None = None,
    rule_name: str | None = None,
    category: str | None = None,
    severity: str | None = None,
    popup_type: str | None = None,
    drug_generic_name: str | None = None,
    target_drug_keyword: str | None = None,
    target_diag_keyword: str | None = None,
    target_age_group: str | None = None,
    condition_desc: str | None = None,
    action_advice: str | None = None,
    reference_basis: str | None = None,
    actor_ctx: dict[str, Any] | None = None,
) -> dict[str, Any]:
    now = datetime.now().astimezone().strftime("%Y-%m-%d %H:%M")
    actor_label = (actor_ctx or {}).get("display_name") or "省卫健委药政处"
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM provincial_audit_rules WHERE id = ?", (rule_id,)).fetchone()
        if not row:
            raise LookupError("指定的省级审核规则不存在。")
        cur = _normalize_audit_rule_row(dict(row))

        next_enabled = bool(cur["enabled"]) if enabled is None else bool(enabled)
        next_name = cur["rule_name"] if rule_name is None else rule_name.strip()
        next_cat = cur["category"] if category is None else (category.strip() or "适应症")
        next_popup = cur["popup_type"] if popup_type is None else popup_type.strip()
        if popup_type is not None and severity is None:
            next_sev = popup_to_severity(next_popup)
        else:
            next_sev = cur["severity"] if severity is None else severity.strip()
            if severity is not None and popup_type is None:
                next_popup = "拦截" if next_sev in ("禁用", "重度") else "警示"
        next_drug = cur["target_drug_keyword"] if target_drug_keyword is None else target_drug_keyword.strip()
        next_generic = (
            cur["drug_generic_name"]
            if drug_generic_name is None
            else (drug_generic_name.strip() or next_drug)
        )
        next_diag = cur["target_diag_keyword"] if target_diag_keyword is None else target_diag_keyword.strip()
        next_age = cur["target_age_group"] if target_age_group is None else target_age_group.strip()
        next_desc = cur["condition_desc"] if condition_desc is None else condition_desc.strip()
        next_adv = cur["action_advice"] if action_advice is None else action_advice.strip()
        next_ref = cur["reference_basis"] if reference_basis is None else (reference_basis.strip() or "说明书")

        edited_fields = any(
            v is not None
            for v in (
                rule_name,
                category,
                severity,
                popup_type,
                drug_generic_name,
                target_drug_keyword,
                target_diag_keyword,
                target_age_group,
                condition_desc,
                action_advice,
                reference_basis,
            )
        )
        if edited_fields:
            if len(next_name) < 2:
                raise ValueError("规则名称至少 2 个字。")
            if not next_drug and not next_diag:
                raise ValueError("请至少填写「目标药品关键词」或「目标诊断关键词」之一，用于处方抽查匹配。")
            if next_popup not in OFFICIAL_POPUP_TYPES:
                raise ValueError("弹框类型仅支持：拦截 / 拦截/警示 / 警示。")
            if next_sev not in ("禁用", "重度", "警示"):
                raise ValueError("拦截等级仅支持：禁用 / 重度 / 警示。")
            if next_age and next_age not in ("儿童", "成人", "老年"):
                raise ValueError("人群限定仅支持：留空（不限）、儿童、成人、老年。")
            if len(next_desc) < 4:
                raise ValueError("规则口径与提示内容至少 4 个字。")

        conn.execute(
            """
            UPDATE provincial_audit_rules
            SET rule_name = ?, category = ?, severity = ?, popup_type = ?,
                drug_generic_name = ?, target_drug_keyword = ?, target_diag_keyword = ?, target_age_group = ?,
                condition_desc = ?, action_advice = ?, reference_basis = ?, enabled = ?,
                updated_at = ?, updated_by = ?
            WHERE id = ?
            """,
            (
                next_name,
                next_cat,
                next_sev,
                next_popup,
                next_generic,
                next_drug,
                next_diag,
                next_age,
                next_desc,
                next_adv or popup_action_advice(next_popup),
                next_ref,
                1 if next_enabled else 0,
                now,
                actor_label,
                rule_id,
            ),
        )
        updated = _normalize_audit_rule_row(
            dict(conn.execute("SELECT * FROM provincial_audit_rules WHERE id = ?", (rule_id,)).fetchone())
        )
    if actor_ctx:
        action_label = (
            "编辑省级审核规则"
            if edited_fields
            else ("启用省级审核规则" if next_enabled else "暂停省级审核规则")
        )
        record_audit_log(
            actor_ctx=actor_ctx,
            category="rule",
            action=action_label,
            target=f"{updated['rule_code']} {updated['rule_name']}",
            result="success",
            detail={"rule_id": rule_id, "enabled": next_enabled, "edited": edited_fields},
        )
    return updated


def delete_provincial_audit_rule(
    rule_id: str,
    *,
    actor_ctx: dict[str, Any] | None = None,
) -> dict[str, Any]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM provincial_audit_rules WHERE id = ?", (rule_id,)).fetchone()
        if not row:
            raise LookupError("指定的省级审核规则不存在。")
        cur = dict(row)
        if cur.get("is_builtin"):
            raise ValueError("省预置审核规则不可删除，支持编辑参数或暂停启用。")
        conn.execute("DELETE FROM provincial_audit_rules WHERE id = ?", (rule_id,))
    cur["enabled"] = bool(cur["enabled"])
    cur["is_builtin"] = bool(cur["is_builtin"])
    if actor_ctx:
        record_audit_log(
            actor_ctx=actor_ctx,
            category="rule",
            action="删除自定义审核规则",
            target=f"{cur['rule_code']} {cur['rule_name']}",
            result="success",
            detail={"rule_id": rule_id},
        )
    return cur


def _strip_drug_salts(text: str) -> str:
    """移除药品通用名中的常见盐基字符，避免「头孢哌酮钠舒巴坦钠」无法命中「头孢哌酮舒巴坦」。"""
    cleaned = (text or "").lower().replace(" ", "")
    for token in ("钠", "钾", "钙", "镁"):
        cleaned = cleaned.replace(token, "")
    return cleaned


def _drug_kw_matches(drug_kw: str, hay_drug: str) -> bool:
    if not drug_kw:
        return True
    if drug_kw in hay_drug:
        return True
    return _strip_drug_salts(drug_kw) in _strip_drug_salts(hay_drug)


def _match_provincial_rule(rule: dict[str, Any], pres: dict[str, Any]) -> bool:
    drug_kw = (rule.get("target_drug_keyword") or "").strip().lower()
    diag_kw = (rule.get("target_diag_keyword") or "").strip().lower()
    age_req = (rule.get("target_age_group") or "").strip()

    if age_req and pres["age_group"] != age_req:
        return False
    if drug_kw:
        hay_drug = f"{pres['common_name']} {pres['trade_name']} {pres['category_l1']} {pres['release_type']} {pres['drug_prob_type']}".lower()
        if not _drug_kw_matches(drug_kw, hay_drug):
            return False
    if diag_kw:
        hay_diag = f"{pres['diag_name']} {pres['drug_prob_type']}".lower()
        if diag_kw not in hay_diag:
            return False
    # 内置红线与第一批重点监控规则优先锚定高风险/违规处方，避免将全部常规合规处方误判为违规；管理员新增规则实时命中对应处方
    if rule.get("is_builtin"):
        if rule.get("rule_batch") == "batch1_monitored":
            if pres["drug_warn_level"] == "合理":
                return False
            cat = (rule.get("category") or "").strip()
            hint = (pres.get("rule_target_hint") or "").strip()
            if hint:
                return hint == cat
            prob = pres.get("drug_prob_type") or ""
            if cat and cat in prob:
                return True
            if cat == "适应症" and ("超适应症" in prob or "无指征" in prob):
                return True
            if cat == "疗程" and "疗程" in prob:
                return True
            if cat == "禁忌证" and ("禁忌" in prob or "禁用" in prob or "过敏" in prob):
                return True
            if cat == "相互作用" and ("相互作用" in prob or "合用" in prob):
                return True
            if cat == "溶媒选择" and "溶媒" in prob:
                return True
            if cat == "特殊药品处方量" and ("精神药品" in prob or "处方量" in prob):
                return True
            if cat == "皮试要求" and "皮试" in prob:
                return True
            return False
        return pres["drug_warn_level"] != "合理"
    return True


def _build_rule_dispatch_map(
    eval_rules: list[dict[str, Any]],
    pres_rows: list[dict[str, Any]],
) -> dict[str, list[dict[str, Any]]]:
    """按药品名预过滤候选省级规则，将 260+ 条规则的逐方评估复杂度压缩 30 倍以上。"""
    always_check: list[dict[str, Any]] = []
    batch1_rules: list[tuple[str, dict[str, Any]]] = []
    for r in eval_rules:
        kw = (r.get("target_drug_keyword") or "").strip().lower()
        if r.get("rule_batch") == "batch1_monitored" and kw:
            batch1_rules.append((kw, r))
        else:
            always_check.append(r)

    dispatch: dict[str, list[dict[str, Any]]] = {}
    for p in pres_rows:
        key = p["common_name"]
        if key in dispatch:
            continue
        hay = f"{p['common_name']} {p['trade_name']} {p['category_l1']}".lower()
        cand = list(always_check)
        for kw, r in batch1_rules:
            if _drug_kw_matches(kw, hay):
                cand.append(r)
        dispatch[key] = cand
    return dispatch


def _query_scoped_prescriptions(org_ids: list[str], start_d: str, cutoff: str) -> list[dict[str, Any]]:
    ph = ",".join("?" for _ in org_ids)
    with get_conn() as conn:
        return [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT * FROM (
                    SELECT p.id, p.std_org_id, p.lic_no, p.pres_no, p.pres_date, p.visit_type, p.dept_name,
                           p.patient_hash, p.gender, p.age_group, p.diag_name, p.diag_code,
                           p.std_drug_id, p.raw_drug_code, p.disp_qty, p.disp_unit,
                           p.pres_warn_level, p.drug_warn_level, p.drug_prob_type,
                           '' AS rule_target_hint, p.phar_status,
                           p.is_narcotic, p.is_psychotropic,
                           d.common_name, d.trade_name, d.spec, d.dose_form, d.category_l1,
                           d.release_type, d.license_info, d.medicare_code AS std_medicare_code,
                           d.storage_mode, d.storage_note, d.amend_date,
                           COALESCE(m.indication, '') AS indication,
                           COALESCE(m.dosage, '') AS dosage,
                           COALESCE(m.contraindication, '') AS contraindication,
                           COALESCE(m.interaction, '') AS interaction
                    FROM outp_pres_detail_clean p
                    JOIN drug_master d ON d.std_drug_id = p.std_drug_id
                    LEFT JOIN drug_monographs m ON m.std_drug_id = d.std_drug_id
                    WHERE p.std_org_id IN ({ph}) AND p.pres_date BETWEEN ? AND ?
                    UNION ALL
                    SELECT p.id, p.std_org_id, p.lic_no, p.pres_no, p.pres_date, p.visit_type, p.dept_name,
                           p.patient_hash, p.gender, p.age_group, p.diag_name, p.diag_code,
                           p.std_drug_id, p.raw_drug_code, p.disp_qty, p.disp_unit,
                           p.pres_warn_level, p.drug_warn_level, p.drug_prob_type,
                           p.rule_target_hint, p.phar_status,
                           p.is_narcotic, p.is_psychotropic,
                           d.common_name, d.trade_name, d.spec, d.dose_form, d.category_l1,
                           d.release_type, d.license_info, d.medicare_code AS std_medicare_code,
                           d.storage_mode, d.storage_note, d.amend_date,
                           COALESCE(m.indication, '') AS indication,
                           COALESCE(m.dosage, '') AS dosage,
                           COALESCE(m.contraindication, '') AS contraindication,
                           COALESCE(m.interaction, '') AS interaction
                    FROM monitored_audit_prescriptions p
                    JOIN drug_master d ON d.std_drug_id = p.std_drug_id
                    LEFT JOIN drug_monographs m ON m.std_drug_id = d.std_drug_id
                    WHERE p.std_org_id IN ({ph}) AND p.pres_date BETWEEN ? AND ?
                ) merged
                ORDER BY merged.pres_date DESC, merged.id DESC
                """,
                (*org_ids, start_d, cutoff, *org_ids, start_d, cutoff),
            ).fetchall()
        ]


def _evaluate_prescription_dual_track(
    p: dict[str, Any],
    eval_rules: list[dict[str, Any]],
) -> tuple[dict[str, Any], list[dict[str, Any]], bool, bool, str, str, str]:
    mono_hit = p["drug_warn_level"] != "合理"
    fake_code = p["raw_drug_code"] == "11111111111111111111111"
    matched_rules = [r for r in eval_rules if _match_provincial_rule(r, p)]
    is_flagged = mono_hit or fake_code or bool(matched_rules)

    batch1_hit = next((r for r in matched_rules if r.get("rule_batch") == "batch1_monitored"), None)
    gap_type = ""
    gap_reason = ""
    monograph_basis = ""
    if fake_code:
        gap_type = "审方码表映射缺失"
        gap_reason = "院内上报 23 位全 1 假医保码，基层审方引擎无法关联说明书成分表导致规则失效"
        monograph_basis = f"《{p['common_name']}》批准文号与标准成分映射（修订 {p['amend_date']}）"
    elif batch1_hit is not None:
        pt = batch1_hit.get("popup_type") or "警示"
        gap_type = f"省第一批重点监控规则命中（{batch1_hit['category']}·{pt}）"
        gap_reason = f"命中《{BATCH1_DOC_META['title']}》{batch1_hit['rule_code']}「{batch1_hit['rule_name']}」：{batch1_hit['action_advice']}"
        monograph_basis = f"{batch1_hit['condition_desc']}（参考依据：{batch1_hit['reference_basis']}）"
    elif "缓释片" in (p["drug_prob_type"] or ""):
        gap_type = "基层审方规则漏拦（剂型用法未校验）"
        gap_reason = "基层审方规则仅校验单次总量，未解析「掰开/半片」文本，缓控释制剂误放行至发药环节"
        monograph_basis = f"《{p['common_name']}》用法用量：整片吞服，不得掰开或嚼碎（修订 {p['amend_date']}）"
    elif "重复用药" in (p["drug_prob_type"] or ""):
        gap_type = "拦截级别偏低（仅软提示未拦截）"
        gap_reason = "基层审方中心未将复方制剂中的对乙酰氨基酚与单方退热药做成分拆解合并计算，仅作低级提醒"
        monograph_basis = f"《{p['common_name']}》成份与注意事项：避免与其他含对乙酰氨基酚药品同用（修订 {p['amend_date']}）"
    elif "超适应症" in (p["drug_prob_type"] or ""):
        gap_type = "规则库未联动临床诊断"
        gap_reason = "基层审方未启用诊断—抗菌谱联动规则，支原体肺炎单用头孢克肟未在开方端阻断"
        monograph_basis = f"《{p['common_name']}》适应症：对敏感菌有效，肺炎支原体无效（修订 {p['amend_date']}）"
    elif "相互作用" in (p["drug_prob_type"] or ""):
        gap_type = "高危禁用规则已生效（建议同步全医共体）"
        gap_reason = "系统已成功触发禁用拦截，但需核对乡镇分院是否同步更新该 DDI 规则版本"
        monograph_basis = f"《{p['common_name']}》药物相互作用：合用华法林显著增加出血风险（修订 {p['amend_date']}）"
    elif matched_rules:
        top_r = matched_rules[0]
        gap_type = f"省级规则新增检出（{top_r['rule_code']}）"
        gap_reason = f"基层审方原未配置「{top_r['rule_name']}」，本次由省级自定义规则库抽查发现"
        monograph_basis = top_r["condition_desc"]

    if not is_flagged:
        severity = "合理"
        problem_summary = "双轨核查通过（未发现异常）"
    elif p["drug_warn_level"] == "禁用" or any(r["severity"] == "禁用" for r in matched_rules):
        severity = "禁用"
        problem_summary = p["drug_prob_type"] or (matched_rules[0]["rule_name"] if matched_rules else "假医保码占位")
    elif p["drug_warn_level"] == "不推荐" or any(r["severity"] == "重度" for r in matched_rules):
        severity = "重度"
        problem_summary = p["drug_prob_type"] or (matched_rules[0]["rule_name"] if matched_rules else "假医保码占位")
    else:
        severity = "警示"
        problem_summary = p["drug_prob_type"] or (matched_rules[0]["rule_name"] if matched_rules else "假医保码占位")

    ygt_name = p.get("ygt_name") or ""
    center_name = f"{ygt_name}区域审方中心" if ygt_name else "县域医共体区域审方中心"
    phar_status_str = str(p.get("phar_status") or "").strip() or "系统自动通过"
    raw_warn = str(p.get("drug_warn_level") or p.get("pres_warn_level") or "").strip()
    non_normal_warn = raw_warn if raw_warn and raw_warn != "合理" else severity
    if not is_flagged:
        reg_result = "初审通过"
        reg_tone = "success"
        reg_warn = "合理"
        reg_detail = f"{center_name}系统前置规则（禁忌证、用法用量、疗程及医保码映射）核验通过，自动放行发药。"
    elif "系统拦截" in phar_status_str:
        reg_result = "系统黑灯拦截"
        reg_tone = "error"
        reg_warn = non_normal_warn
        reg_detail = f"开方提交时触发{center_name}强拦截规则，系统已阻断发药并退回临床医师作废重开。"
    elif "药师干预" in phar_status_str:
        reg_result = "弹窗警示 · 药师干预通过"
        reg_tone = "warning"
        reg_warn = non_normal_warn
        reg_detail = f"开方时触发{center_name}警示并转审方药师人工复核，经与开方医师沟通修改处方后放行。"
    else:
        reg_result = "系统自动放行（未拦截）"
        reg_tone = "error"
        reg_warn = non_normal_warn if non_normal_warn != "合理" else "未拦截"
        reg_detail = (
            f"开方时{center_name}自动通过未拦截（"
            f"{'假医保码占位致规则未能匹配' if fake_code else '院端规则未配置或阈值未覆盖'}），经省级双轨抽查复核检出。"
        )

    item = {
        "id": p["id"],
        "std_org_id": p["std_org_id"],
        "pres_no": p["pres_no"],
        "pres_date": p["pres_date"],
        "visit_type": p["visit_type"],
        "hospital": p["hospital"],
        "hosp_level": p["hosp_level"],
        "ygt_name": ygt_name,
        "area_name": p.get("area_name") or "",
        "dept_name": p["dept_name"],
        "gender": p["gender"],
        "age_group": p["age_group"],
        "patient_hash": p["patient_hash"],
        "diag_name": p["diag_name"],
        "diag_code": p["diag_code"] or "",
        "std_drug_id": p["std_drug_id"],
        "common_name": p["common_name"],
        "trade_name": p["trade_name"] or "",
        "spec": p["spec"],
        "dose_form": p["dose_form"],
        "release_type": p["release_type"],
        "category_l1": p["category_l1"],
        "license_info": p["license_info"],
        "raw_drug_code": p["raw_drug_code"],
        "std_medicare_code": p["std_medicare_code"],
        "is_fake_code": fake_code,
        "storage_mode": p["storage_mode"],
        "storage_note": p["storage_note"],
        "disp_qty": p["disp_qty"],
        "disp_unit": p["disp_unit"],
        "pres_warn_level": p["pres_warn_level"],
        "drug_warn_level": p["drug_warn_level"],
        "is_narcotic": p["is_narcotic"] == "1",
        "is_psychotropic": p["is_psychotropic"] == "1",
        "is_flagged": is_flagged,
        "track_monograph": mono_hit or fake_code,
        "track_provincial": len(matched_rules) > 0,
        "matched_rule_codes": [r["rule_code"] for r in matched_rules],
        "matched_rule_names": [r["rule_name"] for r in matched_rules],
        "matched_rules": [
            {
                "id": r["id"],
                "rule_code": r["rule_code"],
                "rule_name": r["rule_name"],
                "category": r["category"],
                "severity": r["severity"],
                "popup_type": r.get("popup_type", "警示"),
                "reference_basis": r.get("reference_basis", "说明书"),
                "condition_desc": r["condition_desc"],
                "action_advice": r["action_advice"],
            }
            for r in matched_rules
        ],
        "severity": severity,
        "problem_summary": problem_summary,
        "issue_category": (
            "医保编码规范" if fake_code
            else (matched_rules[0]["category"] if matched_rules
                  else ("适应症" if "适应症" in problem_summary
                        else ("相互作用" if "相互作用" in problem_summary
                              else ("重复用药" if "重复" in problem_summary
                                    else ("药品用量" if any(k in problem_summary for k in ("剂量", "用量", "缓释", "掰", "超量"))
                                          else ("特殊人群" if any(k in problem_summary for k in ("儿童", "老年", "孕妇", "慎用")) else "合理用药规范"))))))
        ) if is_flagged else "合理",
        "is_rule_discrepancy": bool(is_flagged and "自动放行" in reg_result),
        "grassroots_gap": gap_type,
        "gap_reason": gap_reason,
        "monograph_basis": monograph_basis,
        "phar_status": phar_status_str,
        "regional_review": {
            "center_name": center_name,
            "system_result": reg_result,
            "result_tone": reg_tone,
            "system_warn_level": reg_warn,
            "phar_status": phar_status_str,
            "detail": reg_detail,
            "audit_date": p["pres_date"],
        },
        "amend_date": p["amend_date"],
        "indication": p["indication"],
        "dosage": p["dosage"],
        "contraindication": p["contraindication"],
        "interaction": p["interaction"],
    }
    return item, matched_rules, mono_hit, fake_code, gap_type, gap_reason, monograph_basis


def get_prescription_audit_sample(
    scope: str,
    month: str = DEFAULT_MONTH,
    rule_id: str = "",
) -> dict[str, Any]:
    """智能体 2.1 + 2.2：按药品说明书与湖北省自定义审核规则库双轨抽查医共体处方，并探查基层审方中心规则缺陷。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    scope_name, orgs = resolve_scope_orgs(scope)
    start_d, cutoff = month_bounds(m)
    org_ids = [o["std_org_id"] for o in orgs]
    org_map = {o["std_org_id"]: o for o in orgs}

    all_rules = list_provincial_audit_rules(only_enabled=False)
    active_rules = [r for r in all_rules if r["enabled"]]
    if rule_id.strip():
        eval_rules = [r for r in active_rules if r["id"] == rule_id.strip() or r["rule_code"] == rule_id.strip()]
    else:
        eval_rules = active_rules

    pres_rows = _query_scoped_prescriptions(org_ids, start_d, cutoff)
    for p in pres_rows:
        org_meta = org_map.get(p["std_org_id"], {})
        p["hosp_level"] = org_meta.get("hosp_level", "")
        p["hospital"] = org_meta.get("dept_name", p["std_org_id"])
        p["ygt_name"] = org_meta.get("ygt_name", "")
        p["area_name"] = org_meta.get("area_name", "")

    dispatch_map = _build_rule_dispatch_map(eval_rules, pres_rows)
    rule_hits: dict[str, int] = {r["id"]: 0 for r in all_rules}
    flagged: list[dict[str, Any]] = []
    monograph_issues = 0
    fake_code_issues = 0
    flagged_count_all = 0
    discrepancy_count_all = 0
    issue_cat_counter: dict[str, int] = defaultdict(int)
    city_acc: dict[str, dict[str, Any]] = {}
    discrepancy_counter: dict[tuple[str, str], dict[str, Any]] = {}

    def _org_city_meta(oid: str) -> tuple[str, str]:
        area = str(org_map.get(oid, {}).get("area_code") or "")
        if area.startswith("4212"):
            return ("CITY_4212", "咸宁市")
        if area.startswith("4228"):
            return ("CITY_4228", "恩施州")
        return (f"CITY_{area[:4]}", str(org_map.get(oid, {}).get("area_name") or "试点区域"))

    for o in orgs:
        cid, cname = _org_city_meta(o["std_org_id"])
        city_acc.setdefault(
            cid,
            {
                "city_id": cid,
                "city_name": cname,
                "sampled": 0,
                "flagged": 0,
                "discrepancies": 0,
                "intercepted": 0,
                "issue_cats": defaultdict(int),
                "org_ids": [],
            },
        )
        city_acc[cid]["org_ids"].append(o["std_org_id"])

    for p in pres_rows:
        item, matched_rules, mono_hit, fake_code, gap_type, gap_reason, monograph_basis = _evaluate_prescription_dual_track(
            p, dispatch_map.get(p["common_name"], eval_rules)
        )
        for r in matched_rules:
            rule_hits[r["id"]] += 1

        cid, cname = _org_city_meta(p["std_org_id"])
        c_bucket = city_acc[cid]
        c_bucket["sampled"] += 1

        if mono_hit:
            monograph_issues += 1
        if fake_code:
            fake_code_issues += 1

        if not item["is_flagged"]:
            continue

        flagged_count_all += 1
        c_bucket["flagged"] += 1
        cat_label = item.get("issue_category") or "合理用药规范"
        issue_cat_counter[cat_label] += 1
        c_bucket["issue_cats"][cat_label] += 1
        if "系统拦截" in str(item.get("phar_status") or ""):
            c_bucket["intercepted"] += 1

        if item.get("is_rule_discrepancy"):
            discrepancy_count_all += 1
            c_bucket["discrepancies"] += 1
            neutral_type = f"区域初审放行 · 省标复核检出（{cat_label}）"
            neutral_detail = (
                gap_reason.replace("基层审方", "区域审方")
                if gap_reason
                else f"开方时区域审方中心自动通过，经省级规则与说明书双轨复核检出{cat_label}口径差异。"
            )
            dkey = (p["std_org_id"], neutral_type)
            if dkey not in discrepancy_counter:
                discrepancy_counter[dkey] = {
                    "city_id": cid,
                    "city_name": cname,
                    "std_org_id": p["std_org_id"],
                    "hospital": p["hospital"],
                    "ygt_name": p.get("ygt_name") or "",
                    "hosp_level": p["hosp_level"],
                    "discrepancy_type": neutral_type,
                    "issue_category": cat_label,
                    "sample_drug": f"{p['common_name']} {p['spec']}",
                    "count": 0,
                    "detail": neutral_detail,
                    "monograph_basis": monograph_basis,
                }
            discrepancy_counter[dkey]["count"] += 1

        if len(flagged) < 500:
            flagged.append(item)

    rule_discrepancies = sorted(discrepancy_counter.values(), key=lambda x: (-x["count"], x["city_name"], x["hospital"]))
    total_sampled = len(pres_rows)
    qualified_total = max(0, total_sampled - flagged_count_all)
    qualified_rate_pct = round(qualified_total / total_sampled * 100, 1) if total_sampled else 100.0
    discrepancy_rate_pct = round(discrepancy_count_all / flagged_count_all * 100, 1) if flagged_count_all else 0.0

    by_issue_category = [
        {
            "category": cat,
            "count": cnt,
            "share_pct": round(cnt / flagged_count_all * 100, 1) if flagged_count_all else 0.0,
        }
        for cat, cnt in sorted(issue_cat_counter.items(), key=lambda kv: (-kv[1], kv[0]))
    ]

    by_city = []
    for cb in city_acc.values():
        s_cnt = cb["sampled"]
        f_cnt = cb["flagged"]
        q_rate = round((s_cnt - f_cnt) / s_cnt * 100, 1) if s_cnt else 100.0
        top_cats = [k for k, _ in sorted(cb["issue_cats"].items(), key=lambda kv: -kv[1])[:2]]
        by_city.append(
            {
                "city_id": cb["city_id"],
                "city_name": cb["city_name"],
                "sampled_prescriptions": s_cnt,
                "flagged_count": f_cnt,
                "qualified_rate_pct": q_rate,
                "discrepancy_count": cb["discrepancies"],
                "intercepted_count": cb["intercepted"],
                "top_issues": top_cats,
                "focus_monitor": q_rate < 96.0 or cb["discrepancies"] >= 5,
            }
        )
    by_city.sort(key=lambda x: (x["qualified_rate_pct"], -x["discrepancy_count"], x["city_name"]))

    provincial_rule_summary = [
        {
            **r,
            "hit_count": rule_hits.get(r["id"], 0),
        }
        for r in all_rules
    ]
    total_prov_hits = sum(rule_hits.values())
    intercept_cases = sum(1 for r in flagged if "系统拦截" in str(r.get("phar_status") or ""))
    pharmacist_intervened_cases = sum(1 for r in flagged if "药师干预" in str(r.get("phar_status") or ""))
    batch1_rules = [r for r in all_rules if r["rule_batch"] == "batch1_monitored"]
    batch1_drugs = {r["drug_generic_name"] for r in batch1_rules if r["drug_generic_name"]}
    grassroots_rules = [r for r in all_rules if r["rule_batch"] == "grassroots_demo"]
    custom_rules = [r for r in all_rules if not r["is_builtin"]]
    intercept_rules = [r for r in all_rules if "拦截" in (r.get("popup_type") or "")]

    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": m,
        "as_of": cutoff,
        "rule_doc_meta": BATCH1_DOC_META,
        "rule_types": list(OFFICIAL_RULE_TYPES),
        "popup_types": list(OFFICIAL_POPUP_TYPES),
        "summary": {
            "sampled_prescriptions": total_sampled,
            "qualified_prescriptions": qualified_total,
            "qualified_rate_pct": qualified_rate_pct,
            "flagged_total": flagged_count_all,
            "monograph_issue_count": monograph_issues,
            "fake_code_count": fake_code_issues,
            "intercept_case_count": intercept_cases,
            "pharmacist_intervened_count": pharmacist_intervened_cases,
            "discrepancy_count": discrepancy_count_all,
            "discrepancy_rate_pct": discrepancy_rate_pct,
            "discrepancy_types_count": len(rule_discrepancies),
            "grassroots_gap_types": len(rule_discrepancies),
            "grassroots_gap_cases": discrepancy_count_all,
            "provincial_rule_hits": total_prov_hits,
            "enabled_rules_count": len(active_rules),
            "total_rules_count": len(all_rules),
            "batch1_drug_count": len(batch1_drugs),
            "batch1_rule_count": len(batch1_rules),
            "grassroots_rule_count": len(grassroots_rules),
            "custom_rule_count": len(custom_rules),
            "intercept_rule_count": len(intercept_rules),
        },
        "hospitals": [
            {"std_org_id": o["std_org_id"], "hospital": o["dept_name"], "hosp_level": o["hosp_level"], "area_name": o.get("area_name", "")}
            for o in orgs
        ],
        "by_city": by_city,
        "by_issue_category": by_issue_category,
        "rule_discrepancies": rule_discrepancies,
        "grassroots_rule_gaps": rule_discrepancies,
        "provincial_rules": provincial_rule_summary,
        "flagged_prescriptions": flagged,
    }


def list_audit_prescriptions(
    scope: str,
    month: str = DEFAULT_MONTH,
    *,
    hospital: str = "",
    track: str = "all",
    query: str = "",
    page: int = 1,
    page_size: int = 20,
) -> dict[str, Any]:
    """分页浏览本期全部抽查处方（支持按医院、双轨状态与关键词筛选，每条均附完整处方详情）。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    scope_name, orgs = resolve_scope_orgs(scope)
    start_d, cutoff = month_bounds(m)
    org_ids = [o["std_org_id"] for o in orgs]
    org_map = {o["std_org_id"]: o for o in orgs}

    active_rules = list_provincial_audit_rules(only_enabled=True)
    pres_rows = _query_scoped_prescriptions(org_ids, start_d, cutoff)
    dispatch_map = _build_rule_dispatch_map(active_rules, pres_rows)

    hosp_kw = (hospital or "").strip()
    q_kw = (query or "").strip().lower()
    track_mode = (track or "all").strip().lower()

    filtered: list[dict[str, Any]] = []
    flagged_total = 0
    normal_total = 0
    for p in pres_rows:
        org_meta = org_map.get(p["std_org_id"], {})
        p["hosp_level"] = org_meta.get("hosp_level", "")
        p["hospital"] = org_meta.get("dept_name", p["std_org_id"])
        p["ygt_name"] = org_meta.get("ygt_name", "")
        p["area_name"] = org_meta.get("area_name", "")
        if hosp_kw and p["std_org_id"] != hosp_kw and p["hospital"] != hosp_kw:
            continue

        item, _, _, _, _, _, _ = _evaluate_prescription_dual_track(p, dispatch_map.get(p["common_name"], active_rules))
        if item["is_flagged"]:
            flagged_total += 1
        else:
            normal_total += 1

        if track_mode == "flagged" and not item["is_flagged"]:
            continue
        if track_mode == "monograph" and not item["track_monograph"]:
            continue
        if track_mode == "provincial" and not item["track_provincial"]:
            continue
        if track_mode == "discrepancy" and not item.get("is_rule_discrepancy"):
            continue
        if track_mode == "normal" and item["is_flagged"]:
            continue

        if q_kw:
            hay = (
                f"{item['pres_no']} {item['hospital']} {item['dept_name']} {item['common_name']} "
                f"{item['diag_name']} {item['problem_summary']} {item['grassroots_gap']} "
                f"{' '.join(item['matched_rule_codes'])}"
            ).lower()
            if q_kw not in hay:
                continue
        filtered.append(item)

    safe_page_size = max(5, min(100, int(page_size or 20)))
    total = len(filtered)
    total_pages = max(1, (total + safe_page_size - 1) // safe_page_size)
    safe_page = max(1, min(total_pages, int(page or 1)))
    start_idx = (safe_page - 1) * safe_page_size
    page_items = filtered[start_idx : start_idx + safe_page_size]

    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": m,
        "total": total,
        "flagged_total": flagged_total,
        "normal_total": normal_total,
        "page": safe_page,
        "page_size": safe_page_size,
        "hospitals": [
            {"std_org_id": o["std_org_id"], "hospital": o["dept_name"], "hosp_level": o["hosp_level"]}
            for o in orgs
        ],
        "items": page_items,
    }


def _parse_syndrome_rule_row(row: dict[str, Any]) -> dict[str, Any]:
    try:
        drugs = json.loads(row.get("sentinel_drugs_json") or "[]")
        if not isinstance(drugs, list):
            drugs = []
    except json.JSONDecodeError:
        drugs = []
    return {
        "syndrome_code": row["syndrome_code"],
        "syndrome_name": row["syndrome_name"],
        "enabled": bool(row["enabled"]),
        "red_yoy_pct": float(row["red_yoy_pct"]),
        "red_mom_pct": float(row["red_mom_pct"]),
        "amber_yoy_pct": float(row["amber_yoy_pct"]),
        "amber_mom_pct": float(row["amber_mom_pct"]),
        "sentinel_drugs": [str(x).strip() for x in drugs if str(x).strip()],
        "clinical_signal_note": row.get("clinical_signal_note") or "",
        "response_advice": row.get("response_advice") or "",
        "sort_order": int(row.get("sort_order") or 10),
        "updated_at": row.get("updated_at") or "",
        "updated_by": row.get("updated_by") or "省卫健委药政处",
    }


def list_syndrome_monitoring_rules() -> list[dict[str, Any]]:
    """读取五大症候群监测规则配置（若表为空则自动补齐省级默认规则）。"""
    from .seed_data import _seed_syndrome_monitoring_rules

    with get_conn() as conn:
        cnt = conn.execute("SELECT COUNT(*) FROM syndrome_monitoring_rules").fetchone()[0]
        if cnt == 0:
            _seed_syndrome_monitoring_rules(conn, force_reset=False)
        rows = [
            _parse_syndrome_rule_row(dict(r))
            for r in conn.execute(
                "SELECT * FROM syndrome_monitoring_rules ORDER BY sort_order ASC, syndrome_code ASC"
            ).fetchall()
        ]
    return rows


def update_syndrome_monitoring_rule(
    syndrome_code: str,
    *,
    enabled: bool | None = None,
    red_yoy_pct: float | None = None,
    red_mom_pct: float | None = None,
    amber_yoy_pct: float | None = None,
    amber_mom_pct: float | None = None,
    sentinel_drugs: list[str] | None = None,
    clinical_signal_note: str | None = None,
    response_advice: str | None = None,
    actor_ctx: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """更新指定症候群的预警阈值、哨点药品、启停状态与研判口径。"""
    from .seed_data import _seed_syndrome_monitoring_rules

    now = datetime.now().astimezone().strftime("%Y-%m-%d %H:%M")
    actor_label = (actor_ctx or {}).get("display_name") or "省卫健委药政处"
    with get_conn() as conn:
        if conn.execute("SELECT COUNT(*) FROM syndrome_monitoring_rules").fetchone()[0] == 0:
            _seed_syndrome_monitoring_rules(conn, force_reset=False)
        row = conn.execute(
            "SELECT * FROM syndrome_monitoring_rules WHERE syndrome_code = ?",
            (syndrome_code,),
        ).fetchone()
        if not row:
            raise LookupError("指定的症候群监测规则不存在。")
        cur = _parse_syndrome_rule_row(dict(row))

        next_enabled = cur["enabled"] if enabled is None else bool(enabled)
        next_red_yoy = cur["red_yoy_pct"] if red_yoy_pct is None else round(float(red_yoy_pct), 1)
        next_red_mom = cur["red_mom_pct"] if red_mom_pct is None else round(float(red_mom_pct), 1)
        next_amber_yoy = cur["amber_yoy_pct"] if amber_yoy_pct is None else round(float(amber_yoy_pct), 1)
        next_amber_mom = cur["amber_mom_pct"] if amber_mom_pct is None else round(float(amber_mom_pct), 1)
        next_drugs = (
            cur["sentinel_drugs"]
            if sentinel_drugs is None
            else list(dict.fromkeys(str(x).strip() for x in sentinel_drugs if str(x).strip()))
        )
        next_signal = cur["clinical_signal_note"] if clinical_signal_note is None else clinical_signal_note.strip()
        next_advice = cur["response_advice"] if response_advice is None else response_advice.strip()

        for val, label in (
            (next_red_yoy, "红色预警同比阈值"),
            (next_red_mom, "红色预警环比阈值"),
            (next_amber_yoy, "橙色关注同比阈值"),
            (next_amber_mom, "橙色关注环比阈值"),
        ):
            if val < 0 or val > 500:
                raise ValueError(f"{label}需在 0% 至 500% 之间。")
        if next_red_yoy <= next_amber_yoy:
            raise ValueError("红色预警同比阈值必须大于橙色关注同比阈值。")
        if next_red_mom <= next_amber_mom:
            raise ValueError("红色预警环比阈值必须大于橙色关注环比阈值。")
        if next_enabled and not next_drugs:
            raise ValueError("启用监测时至少保留 1 种哨点药品。")

        conn.execute(
            """
            UPDATE syndrome_monitoring_rules
            SET enabled = ?, red_yoy_pct = ?, red_mom_pct = ?,
                amber_yoy_pct = ?, amber_mom_pct = ?,
                sentinel_drugs_json = ?, clinical_signal_note = ?, response_advice = ?,
                updated_at = ?, updated_by = ?
            WHERE syndrome_code = ?
            """,
            (
                1 if next_enabled else 0,
                next_red_yoy,
                next_red_mom,
                next_amber_yoy,
                next_amber_mom,
                json.dumps(next_drugs, ensure_ascii=False),
                next_signal,
                next_advice,
                now,
                actor_label,
                syndrome_code,
            ),
        )
        updated = _parse_syndrome_rule_row(
            dict(
                conn.execute(
                    "SELECT * FROM syndrome_monitoring_rules WHERE syndrome_code = ?",
                    (syndrome_code,),
                ).fetchone()
            )
        )

    if actor_ctx:
        only_toggle = all(
            v is None
            for v in (
                red_yoy_pct,
                red_mom_pct,
                amber_yoy_pct,
                amber_mom_pct,
                sentinel_drugs,
                clinical_signal_note,
                response_advice,
            )
        )
        action_label = (
            ("启用症候群监测" if next_enabled else "暂停症候群监测")
            if only_toggle
            else "调整症候群监测规则"
        )
        record_audit_log(
            actor_ctx=actor_ctx,
            category="rule",
            action=action_label,
            target=updated["syndrome_name"],
            result="success",
            detail={
                "syndrome_code": syndrome_code,
                "enabled": next_enabled,
                "red": [next_red_yoy, next_red_mom],
                "amber": [next_amber_yoy, next_amber_mom],
            },
        )
    return updated


def reset_syndrome_monitoring_rules(*, actor_ctx: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """一键恢复湖北省五大症候群默认监测规则。"""
    from .seed_data import _seed_syndrome_monitoring_rules

    with get_conn() as conn:
        _seed_syndrome_monitoring_rules(conn, force_reset=True)
    items = list_syndrome_monitoring_rules()
    if actor_ctx:
        record_audit_log(
            actor_ctx=actor_ctx,
            category="rule",
            action="恢复五大症候群默认监测规则",
            target="全量五大症候群规则",
            result="success",
            detail={"count": len(items)},
        )
    return items


# 公卫五大症候群核心适应症用药归类（以退烧药、抗病毒药、止泻药等必需对症用药为主预警信号）
SYNDROME_INDICATION_GROUPS: tuple[dict[str, Any], ...] = (
    {
        "group_code": "antipyretic",
        "group_name": "退烧药",
        "group_tag": "解热对症",
        "syndrome_code": "respiratory_fever",
        "syndrome_name": "发热呼吸道症候群",
        "drug_ids": ("YP-1001", "YP-1002", "YP-1008", "YP-1009"),
        "clinical_rationale": "无论基层诊断写成发热待查、咽炎还是普通感冒，发热患者均需开具退烧缓解药，用药异动更早且抗诊断噪音更强。",
    },
    {
        "group_code": "antiviral",
        "group_name": "抗病毒药",
        "group_tag": "抗流感病毒",
        "syndrome_code": "respiratory_fever",
        "syndrome_name": "发热呼吸道症候群",
        "drug_ids": ("YP-1020", "YP-1007"),
        "clinical_rationale": "基层缺乏病原检测时常将流感记为普通感冒或上感，磷酸奥司他韦等抗病毒用药飙升可先于确诊报卡捕捉流行波峰。",
    },
    {
        "group_code": "antidiarrheal",
        "group_name": "止泻药",
        "group_tag": "止泻补液",
        "syndrome_code": "diarrhea",
        "syndrome_name": "腹泻症候群",
        "drug_ids": ("YP-1021", "YP-1022"),
        "clinical_rationale": "秋冬季病毒性腹泻在基层常笼统记为消化不良或腹痛待查，但蒙脱石散与口服补液盐散(Ⅲ)属必开对症药，能直接暴露聚集抬头。",
    },
)

SYNDROME_DRUG_META: dict[str, dict[str, str]] = {
    "YP-1001": {"indication_group_code": "antipyretic", "indication_group_label": "退烧药", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
    "YP-1002": {"indication_group_code": "antipyretic", "indication_group_label": "退烧药", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
    "YP-1008": {"indication_group_code": "antipyretic", "indication_group_label": "退烧药", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
    "YP-1009": {"indication_group_code": "antipyretic", "indication_group_label": "退烧药", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
    "YP-1020": {"indication_group_code": "antiviral", "indication_group_label": "抗病毒药", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
    "YP-1007": {"indication_group_code": "antiviral", "indication_group_label": "抗病毒药", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
    "YP-1021": {"indication_group_code": "antidiarrheal", "indication_group_label": "止泻药", "syndrome_code": "diarrhea", "syndrome_name": "腹泻症候群"},
    "YP-1022": {"indication_group_code": "antidiarrheal", "indication_group_label": "止泻药", "syndrome_code": "diarrhea", "syndrome_name": "腹泻症候群"},
    "YP-1004": {"indication_group_code": "respiratory_support", "indication_group_label": "呼吸抗感染", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
    "YP-1003": {"indication_group_code": "respiratory_support", "indication_group_label": "呼吸平喘", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
    "YP-1006": {"indication_group_code": "respiratory_support", "indication_group_label": "呼吸平喘", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
    "YP-1005": {"indication_group_code": "respiratory_support", "indication_group_label": "呼吸抗感染", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
    "YP-1018": {"indication_group_code": "respiratory_support", "indication_group_label": "呼吸抗感染", "syndrome_code": "respiratory_fever", "syndrome_name": "发热呼吸道症候群"},
}

# 各适应症哨点药对应的笼统/疑似偏离诊断集合（用于量化基层诊断噪声，辅助印证对症用药预警价值）
_VAGUE_DIAG_BY_DRUG: dict[str, frozenset[str]] = {
    "YP-1020": frozenset({"普通感冒", "发热待查", "急性上呼吸道感染"}),
    "YP-1007": frozenset({"普通感冒", "咽痛不适", "发热待查"}),
    "YP-1001": frozenset({"发热待查", "急性咽炎", "小儿不适待查", "普通感冒"}),
    "YP-1002": frozenset({"发热待查", "普通感冒", "小儿不适待查"}),
    "YP-1008": frozenset({"发热待查", "普通感冒", "急性咽炎"}),
    "YP-1009": frozenset({"发热待查", "急性咽炎"}),
    "YP-1021": frozenset({"功能性消化不良", "腹痛待查", "胃肠功能紊乱"}),
    "YP-1022": frozenset({"功能性消化不良", "腹痛待查", "胃肠功能紊乱"}),
}


def _syndrome_alert_level(
    yoy_pct: float | None,
    mom_pct: float | None,
    rule: dict[str, Any] | None = None,
) -> tuple[str, str]:
    """公卫五大症候群聚合哨点用药预警判定（读取省级监测规则表阈值，支持暂停监测）。"""
    if rule is not None and not rule.get("enabled", True):
        return "paused", "已暂停监测"
    red_yoy = float(rule["red_yoy_pct"]) if rule else 35.0
    red_mom = float(rule["red_mom_pct"]) if rule else 30.0
    amber_yoy = float(rule["amber_yoy_pct"]) if rule else 18.0
    amber_mom = float(rule["amber_mom_pct"]) if rule else 15.0

    yoy = yoy_pct if yoy_pct is not None else 0.0
    mom = mom_pct if mom_pct is not None else 0.0
    if yoy >= red_yoy or mom >= red_mom:
        return "red", "红色高预警"
    if yoy >= amber_yoy or mom >= amber_mom:
        return "amber", "橙色关注"
    return "normal", "绿色平稳"


def get_syndrome_warning(scope: str, month: str = DEFAULT_MONTH) -> dict[str, Any]:
    """药政管理 2.3.1：公卫五大症候群预警（聚焦退烧药、抗病毒药、止泻药等必需对症用药异动，处方诊断作辅助核验）。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    scope_name, orgs = resolve_scope_orgs(scope)
    _, cutoff = month_bounds(m)
    org_ids = [o["std_org_id"] for o in orgs]
    org_map = {o["std_org_id"]: o for o in orgs}
    ph = ",".join("?" for _ in org_ids)
    next_month = _next_month_str(m)

    ordered_months = sorted(MONTHS)
    trend_months = [mm for mm in ordered_months if mm <= m]
    prev_month = trend_months[-2] if len(trend_months) >= 2 else ""

    monitoring_rules = list_syndrome_monitoring_rules()
    rule_map = {r["syndrome_code"]: r for r in monitoring_rules}
    focus_drug_ids = tuple(
        dict.fromkeys(did for grp in SYNDROME_INDICATION_GROUPS for did in grp["drug_ids"])
    )
    ph_focus = ",".join("?" for _ in focus_drug_ids)

    with get_conn() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT * FROM syndrome_warning_snapshots
                WHERE std_org_id IN ({ph}) AND stat_month <= ?
                ORDER BY stat_month, syndrome_code
                """,
                (*org_ids, m),
            ).fetchall()
        ]
        available_drugs = [
            r[0]
            for r in conn.execute(
                "SELECT DISTINCT common_name FROM drug_master ORDER BY common_name ASC"
            ).fetchall()
        ]
        focus_pres_monthly = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT substr(p.pres_date, 1, 7) AS ym, p.std_drug_id,
                       COUNT(DISTINCT p.pres_no) AS pres_cnt,
                       SUM(p.disp_qty) AS qty
                FROM outp_pres_detail_clean p
                WHERE p.std_org_id IN ({ph}) AND substr(p.pres_date, 1, 7) <= ?
                  AND p.std_drug_id IN ({ph_focus})
                GROUP BY ym, p.std_drug_id
                """,
                (*org_ids, m, *focus_drug_ids),
            ).fetchall()
        ]
        focus_yoy_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT std_drug_id, SUM(yoy_disp_qty) AS yoy_qty
                FROM drug_usage_yoy_baseline
                WHERE std_org_id IN ({ph}) AND stat_month = ?
                  AND std_drug_id IN ({ph_focus})
                GROUP BY std_drug_id
                """,
                (*org_ids, m, *focus_drug_ids),
            ).fetchall()
        ]
        focus_diag_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT p.std_drug_id, p.std_org_id, p.diag_name,
                       COUNT(DISTINCT p.pres_no) AS pres_cnt,
                       SUM(p.disp_qty) AS qty
                FROM outp_pres_detail_clean p
                WHERE p.std_org_id IN ({ph}) AND substr(p.pres_date, 1, 7) = ?
                  AND p.std_drug_id IN ({ph_focus})
                GROUP BY p.std_drug_id, p.std_org_id, p.diag_name
                """,
                (*org_ids, m, *focus_drug_ids),
            ).fetchall()
        ]

    syn_order = [r["syndrome_code"] for r in monitoring_rules] or [
        "respiratory_fever",
        "diarrhea",
        "fever_rash",
        "fever_hemorrhage",
        "encephalitis_meningitis",
    ]
    cur_acc: dict[str, dict[str, Any]] = {}
    trend_acc: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    syn_by_region: dict[str, dict[tuple[str, str], dict[str, float]]] = defaultdict(
        lambda: defaultdict(lambda: {"cur": 0.0, "prev": 0.0, "yoy": 0.0})
    )
    syn_by_org: dict[str, list[dict[str, Any]]] = defaultdict(list)

    admin_meta = COMMISSION_ADMIN_SCOPE_MAP.get(scope)
    if scope == PROVINCE_SCOPE:
        region_level = "市州"

        def _reg(oid: str) -> tuple[str, str]:
            area = str(org_map.get(oid, {}).get("area_code") or "")
            return ("CITY_4212", "咸宁市") if area.startswith("4212") else ("CITY_4228", "恩施州")

    elif admin_meta and admin_meta["tier"] == "city":
        region_level = "区县"

        def _reg(oid: str) -> tuple[str, str]:
            o = org_map.get(oid, {})
            return (
                f"COUNTY_{o.get('area_code', '')}",
                str(o.get("area_name") or "").replace("咸宁市", "").replace("恩施州", "") or oid,
            )

    else:
        region_level = "医疗机构"

        def _reg(oid: str) -> tuple[str, str]:
            return (oid, org_map.get(oid, {}).get("dept_name", oid))

    for r in rows:
        ym = r["stat_month"]
        code = r["syndrome_code"]
        syn_rule = rule_map.get(code)
        trend_acc[ym][code] += float(r["current_qty"])
        if ym == m:
            if code not in cur_acc:
                try:
                    drugs_lst = json.loads(r.get("sentinel_drugs_json") or "[]")
                except json.JSONDecodeError:
                    drugs_lst = []
                cur_acc[code] = {
                    "syndrome_code": code,
                    "syndrome_name": (syn_rule or {}).get("syndrome_name") or r["syndrome_name"],
                    "current_qty": 0.0,
                    "prev_qty": 0.0,
                    "yoy_qty": 0.0,
                    "sentinel_drugs": (syn_rule or {}).get("sentinel_drugs") or drugs_lst,
                    "clinical_signal": (syn_rule or {}).get("clinical_signal_note") or r["clinical_signal"],
                }
            acc = cur_acc[code]
            o_cur = float(r["current_qty"])
            o_prev = float(r["prev_qty"])
            o_yoy = float(r["yoy_qty"])
            acc["current_qty"] += o_cur
            acc["prev_qty"] += o_prev
            acc["yoy_qty"] += o_yoy

            o_meta = org_map.get(r["std_org_id"], {})
            o_mom_p = round((o_cur - o_prev) / o_prev * 100, 1) if o_prev > 0 else None
            o_yoy_p = round((o_cur - o_yoy) / o_yoy * 100, 1) if o_yoy > 0 else None
            o_lvl, o_lbl = _syndrome_alert_level(o_yoy_p, o_mom_p, syn_rule)
            syn_by_org[code].append(
                {
                    "std_org_id": r["std_org_id"],
                    "hospital": o_meta.get("dept_name", r["std_org_id"]),
                    "hosp_level": o_meta.get("hosp_level", ""),
                    "ygt_name": o_meta.get("ygt_name", ""),
                    "area_name": o_meta.get("area_name", ""),
                    "current_qty": round(o_cur, 1),
                    "prev_qty": round(o_prev, 1),
                    "yoy_qty": round(o_yoy, 1),
                    "mom_pct": o_mom_p,
                    "yoy_pct": o_yoy_p,
                    "alert_level": o_lvl,
                    "alert_label": o_lbl,
                }
            )
            rk = _reg(r["std_org_id"])
            syn_by_region[code][rk]["cur"] += o_cur
            syn_by_region[code][rk]["prev"] += o_prev
            syn_by_region[code][rk]["yoy"] += o_yoy

    # 结合真实处方明细构建全部症候群驱动品规（彻底剔除痛风/慢病等无关药品）
    usage_anm = get_usage_anomaly_analysis(scope, month=m)
    usage_by_drug = {d["std_drug_id"]: d for d in usage_anm.get("top_surge_drugs") or []}
    # top_surge_drugs 仅取前 12，若 22 个品规中有部分止泻/补液药不在前 12，补充直接聚合
    missing_syn_ids = [did for did in SYNDROME_DRUG_META if did not in usage_by_drug]
    if missing_syn_ids:
        ph_miss = ",".join("?" for _ in missing_syn_ids)
        with get_conn() as conn:
            miss_pres = [
                dict(r)
                for r in conn.execute(
                    f"""
                    SELECT substr(p.pres_date, 1, 7) AS ym, p.std_drug_id, p.age_group,
                           COUNT(DISTINCT p.pres_no) AS pres_cnt, SUM(p.disp_qty) AS qty,
                           d.common_name, d.spec, d.pkg_unit, d.category_l1, d.storage_mode,
                           COALESCE(m.indication, '') AS indication
                    FROM outp_pres_detail_clean p
                    JOIN drug_master d ON d.std_drug_id = p.std_drug_id
                    LEFT JOIN drug_monographs m ON m.std_drug_id = d.std_drug_id
                    WHERE p.std_org_id IN ({ph}) AND substr(p.pres_date, 1, 7) <= ?
                      AND p.std_drug_id IN ({ph_miss})
                    GROUP BY ym, p.std_drug_id, p.age_group
                    """,
                    (*org_ids, m, *missing_syn_ids),
                ).fetchall()
            ]
            miss_yoy = {
                r["std_drug_id"]: float(r["yoy_qty"] or 0.0)
                for r in conn.execute(
                    f"""
                    SELECT std_drug_id, SUM(yoy_disp_qty) AS yoy_qty
                    FROM drug_usage_yoy_baseline
                    WHERE std_org_id IN ({ph}) AND stat_month = ?
                      AND std_drug_id IN ({ph_miss})
                    GROUP BY std_drug_id
                    """,
                    (*org_ids, m, *missing_syn_ids),
                ).fetchall()
            }
            miss_inv = {
                r["std_drug_id"]: dict(r)
                for r in conn.execute(
                    f"""
                    SELECT std_drug_id, SUM(inventory_num) AS total_inv, SUM(expend_num) AS total_exp30
                    FROM his_hos_drug_inventory
                    WHERE std_org_id IN ({ph}) AND std_drug_id IN ({ph_miss})
                    GROUP BY std_drug_id
                    """,
                    (*org_ids, *missing_syn_ids),
                ).fetchall()
            }
        cur_m_acc: dict[str, dict[str, Any]] = {}
        prev_m_acc: dict[str, float] = defaultdict(float)
        for r in miss_pres:
            did = r["std_drug_id"]
            if r["ym"] == m:
                if did not in cur_m_acc:
                    cur_m_acc[did] = {
                        "std_drug_id": did,
                        "common_name": r["common_name"],
                        "spec": r["spec"],
                        "pkg_unit": r["pkg_unit"],
                        "category_l1": r["category_l1"],
                        "storage_mode": r["storage_mode"],
                        "indication": str(r["indication"] or "").strip()[:52].rstrip("，。；; "),
                        "qty": 0.0,
                        "pres": 0,
                        "ped_qty": 0.0,
                    }
                cur_m_acc[did]["qty"] += float(r["qty"])
                cur_m_acc[did]["pres"] += int(r["pres_cnt"])
                if r["age_group"] == "儿童":
                    cur_m_acc[did]["ped_qty"] += float(r["qty"])
            elif prev_month and r["ym"] == prev_month:
                prev_m_acc[did] += float(r["qty"])
        for did, dc in cur_m_acc.items():
            q_cur = round(dc["qty"], 1)
            q_prev = round(prev_m_acc.get(did, 0.0), 1)
            q_yoy = round(miss_yoy.get(did, 0.0), 1)
            inv = miss_inv.get(did, {})
            t_inv = float(inv.get("total_inv") or 0.0)
            t_exp = float(inv.get("total_exp30") or 0.0)
            cover_days = round(t_inv / (t_exp / 30.0), 1) if t_exp > 0 else 999.0
            usage_by_drug[did] = {
                "std_drug_id": did,
                "common_name": dc["common_name"],
                "spec": dc["spec"],
                "pkg_unit": dc["pkg_unit"],
                "category_l1": dc["category_l1"],
                "storage_mode": dc["storage_mode"],
                "indication": dc["indication"],
                "current_qty": q_cur,
                "prev_qty": q_prev,
                "mom_pct": round((q_cur - q_prev) / q_prev * 100, 1) if q_prev > 0 else None,
                "yoy_qty": q_yoy,
                "yoy_pct": round((q_cur - q_yoy) / q_yoy * 100, 1) if q_yoy > 0 else None,
                "pres_count": dc["pres"],
                "pediatric_share_pct": round(dc["ped_qty"] / q_cur * 100, 1) if q_cur > 0 else 0.0,
                "total_inventory": round(t_inv, 1),
                "estimated_cover_days": cover_days,
            }

    syndrome_drivers: list[dict[str, Any]] = []
    for did, meta in SYNDROME_DRUG_META.items():
        base_d = usage_by_drug.get(did)
        if not base_d:
            continue
        syndrome_drivers.append({**base_d, **meta})
    syndrome_drivers.sort(
        key=lambda x: (
            0 if x["indication_group_code"] in ("antipyretic", "antiviral", "antidiarrheal") else 1,
            -(x.get("yoy_pct") if x.get("yoy_pct") is not None else -999.0),
            -float(x.get("current_qty") or 0.0),
        )
    )
    # 展示前 10 个核心症候群驱动单品，完整覆盖退烧药、抗病毒药、止泻药及呼吸道配套品规
    top_driver_drugs = syndrome_drivers[:10]

    # 构建三类重点适应症用药（退烧药 / 抗病毒药 / 止泻药）及基层处方诊断辅助核验
    focus_monthly_map: dict[tuple[str, str], tuple[float, int]] = {}
    for r in focus_pres_monthly:
        focus_monthly_map[(r["ym"], r["std_drug_id"])] = (float(r["qty"] or 0.0), int(r["pres_cnt"] or 0))
    focus_yoy_map = {r["std_drug_id"]: float(r["yoy_qty"] or 0.0) for r in focus_yoy_rows}

    diag_by_drug: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in focus_diag_rows:
        diag_by_drug[r["std_drug_id"]].append(r)

    indication_groups: list[dict[str, Any]] = []
    indication_by_syn: dict[str, list[dict[str, Any]]] = defaultdict(list)
    total_symp_pres = 0
    total_gr_pres = 0
    total_gr_vague = 0
    total_lead_pres = 0
    total_lead_vague = 0

    for grp in SYNDROME_INDICATION_GROUPS:
        g_dids = grp["drug_ids"]
        g_cur = round(sum(focus_monthly_map.get((m, d), (0.0, 0))[0] for d in g_dids), 1)
        g_pres = sum(focus_monthly_map.get((m, d), (0.0, 0))[1] for d in g_dids)
        g_prev = round(
            sum(focus_monthly_map.get((prev_month, d), (0.0, 0))[0] for d in g_dids), 1
        ) if prev_month else 0.0
        g_yoy = round(sum(focus_yoy_map.get(d, 0.0) for d in g_dids), 1)
        g_mom_pct = round((g_cur - g_prev) / g_prev * 100, 1) if g_prev > 0 else None
        g_yoy_pct = round((g_cur - g_yoy) / g_yoy * 100, 1) if g_yoy > 0 else None
        syn_rule = rule_map.get(grp["syndrome_code"])
        g_lvl, g_lbl = _syndrome_alert_level(g_yoy_pct, g_mom_pct, syn_rule)

        # 汇总该类适应症用药在基层 vs 牵头院的处方诊断分布
        gr_pres = 0
        gr_vague = 0
        lead_pres = 0
        lead_vague = 0
        diag_counter: dict[str, dict[str, Any]] = {}
        for d in g_dids:
            vague_set = _VAGUE_DIAG_BY_DRUG.get(d, frozenset())
            for dr in diag_by_drug.get(d, []):
                cnt = int(dr["pres_cnt"] or 0)
                dname = str(dr["diag_name"] or "未填诊断").strip() or "未填诊断"
                is_vague = dname in vague_set
                o_lvl_str = org_map.get(dr["std_org_id"], {}).get("hosp_level", "")
                if o_lvl_str == "基层":
                    gr_pres += cnt
                    if is_vague:
                        gr_vague += cnt
                else:
                    lead_pres += cnt
                    if is_vague:
                        lead_vague += cnt
                if dname not in diag_counter:
                    diag_counter[dname] = {"diag_name": dname, "pres_count": 0, "grassroots_count": 0, "is_vague": is_vague}
                diag_counter[dname]["pres_count"] += cnt
                if o_lvl_str == "基层":
                    diag_counter[dname]["grassroots_count"] += cnt
                diag_counter[dname]["is_vague"] = diag_counter[dname]["is_vague"] or is_vague

        g_diag_total = gr_pres + lead_pres
        total_symp_pres += g_diag_total
        total_gr_pres += gr_pres
        total_gr_vague += gr_vague
        total_lead_pres += lead_pres
        total_lead_vague += lead_vague

        top_diags = sorted(diag_counter.values(), key=lambda x: (-x["pres_count"], x["diag_name"]))[:5]
        for td in top_diags:
            td["share_pct"] = round(td["pres_count"] / g_diag_total * 100, 1) if g_diag_total > 0 else 0.0

        gr_vague_pct = round(gr_vague / gr_pres * 100, 1) if gr_pres > 0 else 0.0
        lead_vague_pct = round(lead_vague / lead_pres * 100, 1) if lead_pres > 0 else 0.0

        grp_drugs = [
            {
                "std_drug_id": d,
                "common_name": usage_by_drug[d]["common_name"],
                "spec": usage_by_drug[d]["spec"],
                "pkg_unit": usage_by_drug[d]["pkg_unit"],
                "current_qty": usage_by_drug[d]["current_qty"],
                "yoy_pct": usage_by_drug[d]["yoy_pct"],
                "mom_pct": usage_by_drug[d]["mom_pct"],
                "estimated_cover_days": usage_by_drug[d]["estimated_cover_days"],
            }
            for d in g_dids
            if d in usage_by_drug
        ]
        grp_drugs.sort(key=lambda x: -(x["yoy_pct"] if x["yoy_pct"] is not None else -999.0))

        item = {
            "group_code": grp["group_code"],
            "group_name": grp["group_name"],
            "group_tag": grp["group_tag"],
            "syndrome_code": grp["syndrome_code"],
            "syndrome_name": grp["syndrome_name"],
            "current_qty": g_cur,
            "prev_qty": g_prev,
            "mom_pct": g_mom_pct,
            "yoy_qty": g_yoy,
            "yoy_pct": g_yoy_pct,
            "pres_count": g_pres,
            "alert_level": g_lvl,
            "alert_label": g_lbl,
            "clinical_rationale": grp["clinical_rationale"],
            "drugs": grp_drugs,
            "monthly_series": [
                {
                    "month": mm,
                    "qty": round(sum(focus_monthly_map.get((mm, d), (0.0, 0))[0] for d in g_dids), 1),
                }
                for mm in trend_months
            ],
            "diagnosis_check": {
                "total_pres": g_diag_total,
                "grassroots_pres": gr_pres,
                "grassroots_vague_count": gr_vague,
                "grassroots_vague_pct": gr_vague_pct,
                "lead_pres": lead_pres,
                "lead_vague_count": lead_vague,
                "lead_vague_pct": lead_vague_pct,
                "top_diagnoses": top_diags,
            },
        }
        indication_groups.append(item)
        indication_by_syn[grp["syndrome_code"]].append(item)

    overall_gr_vague_pct = round(total_gr_vague / total_gr_pres * 100, 1) if total_gr_pres > 0 else 0.0
    overall_lead_vague_pct = round(total_lead_vague / total_lead_pres * 100, 1) if total_lead_pres > 0 else 0.0

    diagnosis_crosscheck = {
        "methodology_title": "监测口径：适应症用药异动为主，处方诊断作辅助核验",
        "methodology_note": (
            "门急诊处方虽记录临床诊断，但基层机构易出现笼统或偏离诊断（如将流感写成普通感冒、病毒性腹泻写成消化不良）；"
            "退烧药、抗病毒药、止泻药等缓解症状用药为临床必开品规，以此为主预警锚点更早且更抗干扰。"
        ),
        "total_symptomatic_pres": total_symp_pres,
        "grassroots_pres_count": total_gr_pres,
        "grassroots_vague_count": total_gr_vague,
        "grassroots_vague_pct": overall_gr_vague_pct,
        "lead_pres_count": total_lead_pres,
        "lead_vague_count": total_lead_vague,
        "lead_vague_pct": overall_lead_vague_pct,
        "by_group": [
            {
                "group_code": g["group_code"],
                "group_name": g["group_name"],
                "group_tag": g["group_tag"],
                "syndrome_name": g["syndrome_name"],
                "current_qty": g["current_qty"],
                "yoy_pct": g["yoy_pct"],
                "mom_pct": g["mom_pct"],
                "alert_level": g["alert_level"],
                "alert_label": g["alert_label"],
                "total_pres": g["diagnosis_check"]["total_pres"],
                "grassroots_pres": g["diagnosis_check"]["grassroots_pres"],
                "grassroots_vague_pct": g["diagnosis_check"]["grassroots_vague_pct"],
                "lead_vague_pct": g["diagnosis_check"]["lead_vague_pct"],
                "top_diagnoses": g["diagnosis_check"]["top_diagnoses"],
                "clinical_rationale": g["clinical_rationale"],
            }
            for g in indication_groups
        ],
    }

    syndromes: list[dict[str, Any]] = []
    for code in syn_order:
        acc = cur_acc.get(code)
        if not acc:
            continue
        syn_rule = rule_map.get(code)
        cur_q = round(acc["current_qty"], 1)
        prev_q = round(acc["prev_qty"], 1)
        yoy_q = round(acc["yoy_qty"], 1)
        mom_pct = round((cur_q - prev_q) / prev_q * 100, 1) if prev_q > 0 else None
        yoy_pct = round((cur_q - yoy_q) / yoy_q * 100, 1) if yoy_q > 0 else None
        lvl, lbl = _syndrome_alert_level(yoy_pct, mom_pct, syn_rule)
        momentum = 1.0 + max(-0.08, min(0.28, ((mom_pct or 0.0) / 100.0) * 0.55))
        next_q = round(cur_q * momentum, 1)
        hospitals_list = sorted(
            syn_by_org.get(code, []),
            key=lambda x: (-(x["yoy_pct"] or 0), -x["current_qty"]),
        )
        linked_groups = indication_by_syn.get(code, [])
        syn_gr_pres = sum(g["diagnosis_check"]["grassroots_pres"] for g in linked_groups)
        syn_gr_vague = sum(g["diagnosis_check"]["grassroots_vague_count"] for g in linked_groups)
        syn_lead_pres = sum(g["diagnosis_check"]["lead_pres"] for g in linked_groups)
        syn_lead_vague = sum(g["diagnosis_check"]["lead_vague_count"] for g in linked_groups)
        diagnosis_insight = (
            {
                "has_prescription_crosscheck": True,
                "grassroots_pres": syn_gr_pres,
                "grassroots_vague_pct": round(syn_gr_vague / syn_gr_pres * 100, 1) if syn_gr_pres > 0 else 0.0,
                "lead_vague_pct": round(syn_lead_vague / syn_lead_pres * 100, 1) if syn_lead_pres > 0 else 0.0,
                "note": (
                    f"关联对症处方基层笼统/疑似偏离诊断占 {round(syn_gr_vague / syn_gr_pres * 100, 1) if syn_gr_pres else 0.0}%，"
                    f"二/三级牵头院占 {round(syn_lead_vague / syn_lead_pres * 100, 1) if syn_lead_pres else 0.0}%，以必需对症用药异动为主信号可避免漏警。"
                ),
            }
            if linked_groups
            else {
                "has_prescription_crosscheck": False,
                "grassroots_pres": 0,
                "grassroots_vague_pct": None,
                "lead_vague_pct": None,
                "note": "该类属低发重症法定症候群，当前哨点用药处于基线平稳区间，出现单院突增时再联动急诊诊断与传染病报卡复核。",
            }
        )
        syndromes.append(
            {
                "syndrome_code": code,
                "syndrome_name": acc["syndrome_name"],
                "enabled": bool(syn_rule["enabled"]) if syn_rule else True,
                "current_qty": cur_q,
                "prev_qty": prev_q,
                "mom_pct": mom_pct,
                "yoy_qty": yoy_q,
                "yoy_pct": yoy_pct,
                "alert_level": lvl,
                "alert_label": lbl,
                "next_month_forecast_qty": next_q,
                "sentinel_drugs": acc["sentinel_drugs"],
                "indication_group_names": [g["group_name"] for g in linked_groups],
                "clinical_signal": acc["clinical_signal"],
                "response_advice": (syn_rule or {}).get("response_advice") or "",
                "rule": syn_rule,
                "diagnosis_insight": diagnosis_insight,
                "by_hospital": hospitals_list,
                "monthly_series": [
                    {"month": mm, "qty": round(trend_acc[mm].get(code, 0.0), 1)}
                    for mm in trend_months
                ],
            }
        )

    by_region_by_syndrome: dict[str, list[dict[str, Any]]] = {}
    for code in syn_order:
        code_rule = rule_map.get(code)
        reg_items: list[dict[str, Any]] = []
        for (rid, rname), vals in syn_by_region.get(code, {}).items():
            mom_p = round((vals["cur"] - vals["prev"]) / vals["prev"] * 100, 1) if vals["prev"] > 0 else None
            yoy_p = round((vals["cur"] - vals["yoy"]) / vals["yoy"] * 100, 1) if vals["yoy"] > 0 else None
            lvl, lbl = _syndrome_alert_level(yoy_p, mom_p, code_rule)
            reg_items.append(
                {
                    "region_id": rid,
                    "region_name": rname,
                    "qty": round(vals["cur"], 1),
                    "respiratory_qty": round(vals["cur"], 1),
                    "mom_pct": mom_p,
                    "yoy_pct": yoy_p,
                    "alert_level": lvl,
                    "alert_label": lbl,
                }
            )
        reg_items.sort(key=lambda x: (-(x["yoy_pct"] if x["yoy_pct"] is not None else -999.0), -x["qty"]))
        by_region_by_syndrome[code] = reg_items
    by_region = by_region_by_syndrome.get("respiratory_fever", [])

    monthly_trend = [
        {
            "month": mm,
            "respiratory_fever": round(trend_acc[mm].get("respiratory_fever", 0.0), 1),
            "diarrhea": round(trend_acc[mm].get("diarrhea", 0.0), 1),
            "fever_rash": round(trend_acc[mm].get("fever_rash", 0.0), 1),
            "fever_hemorrhage": round(trend_acc[mm].get("fever_hemorrhage", 0.0), 1),
            "encephalitis_meningitis": round(trend_acc[mm].get("encephalitis_meningitis", 0.0), 1),
        }
        for mm in trend_months
    ]

    active_syndromes = [s for s in syndromes if s.get("enabled", True)]
    lead_item = active_syndromes[0] if active_syndromes else (syndromes[0] if syndromes else None)
    lead_ind = max(
        indication_groups,
        key=lambda g: g["yoy_pct"] if g["yoy_pct"] is not None else -999.0,
        default=None,
    )
    all_sentinel_drugs = {d for r in monitoring_rules if r["enabled"] for d in r["sentinel_drugs"]}

    from .province_macro_service import SYNDROME_DISEASE_CLUES, build_hubei_syndrome_map_data

    province_map_by_syndrome, active_region_alerts_by_syndrome = build_hubei_syndrome_map_data(
        month=m,
        rule_map=rule_map,
        by_region_by_syndrome=by_region_by_syndrome,
        syn_by_org=syn_by_org,
        alert_evaluator=_syndrome_alert_level,
    )

    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": m,
        "next_month": next_month,
        "as_of": cutoff,
        "region_level": region_level,
        "summary": {
            "total_syndromes": len(syndromes),
            "enabled_count": sum(1 for r in monitoring_rules if r["enabled"]),
            "paused_count": sum(1 for r in monitoring_rules if not r["enabled"]),
            "sentinel_drug_count": len(all_sentinel_drugs),
            "red_count": sum(1 for s in syndromes if s["alert_level"] == "red"),
            "amber_count": sum(1 for s in syndromes if s["alert_level"] == "amber"),
            "normal_count": sum(1 for s in syndromes if s["alert_level"] == "normal"),
            "lead_syndrome": lead_item["syndrome_name"] if lead_item else "",
            "lead_yoy_pct": lead_item["yoy_pct"] if lead_item else None,
            "focus_indication_count": len(indication_groups),
            "lead_indication_group": lead_ind["group_name"] if lead_ind else "",
            "lead_indication_yoy_pct": lead_ind["yoy_pct"] if lead_ind else None,
            "grassroots_vague_diag_pct": overall_gr_vague_pct,
            "lead_vague_diag_pct": overall_lead_vague_pct,
        },
        "syndromes": syndromes,
        "indication_groups": indication_groups,
        "diagnosis_crosscheck": diagnosis_crosscheck,
        "monitoring_rules": monitoring_rules,
        "available_drugs": available_drugs,
        "top_driver_drugs": top_driver_drugs,
        "by_region": by_region,
        "by_region_by_syndrome": by_region_by_syndrome,
        "province_map_by_syndrome": province_map_by_syndrome,
        "active_region_alerts_by_syndrome": active_region_alerts_by_syndrome,
        "disease_clue_map": SYNDROME_DISEASE_CLUES,
        "monthly_trend": monthly_trend,
    }


def get_syndrome_drug_detail(
    std_drug_id: str,
    scope: str,
    month: str = DEFAULT_MONTH,
) -> dict[str, Any]:
    """返回五大症候群/重点适应症下单一药品的整体监测数据（趋势、分院用量库存、诊断分布等）。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    scope_name, orgs = resolve_scope_orgs(scope)
    _, cutoff = month_bounds(m)
    org_ids = [o["std_org_id"] for o in orgs]
    org_map = {o["std_org_id"]: o for o in orgs}
    ph = ",".join("?" for _ in org_ids)
    next_month = _next_month_str(m)

    ordered_months = sorted(MONTHS)
    trend_months = [mm for mm in ordered_months if mm <= m]
    prev_month = trend_months[-2] if len(trend_months) >= 2 else ""

    monitoring_rules = list_syndrome_monitoring_rules()
    rule_map = {r["syndrome_code"]: r for r in monitoring_rules}
    meta = SYNDROME_DRUG_META.get(std_drug_id, {})
    syn_code = meta.get("syndrome_code", "")
    syn_rule = rule_map.get(syn_code) if syn_code else None
    vague_set = _VAGUE_DIAG_BY_DRUG.get(std_drug_id, frozenset())

    with get_conn() as conn:
        drug_row = conn.execute(
            """
            SELECT d.*, COALESCE(m.indication, '') AS indication,
                   COALESCE(m.dosage, '') AS dosage
            FROM drug_master d
            LEFT JOIN drug_monographs m ON m.std_drug_id = d.std_drug_id
            WHERE d.std_drug_id = ?
            """,
            (std_drug_id,),
        ).fetchone()
        if not drug_row:
            raise LookupError(f"未找到药品：{std_drug_id}")
        drug_d = dict(drug_row)

        pres_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT substr(p.pres_date, 1, 7) AS ym, p.std_org_id, p.age_group,
                       COUNT(DISTINCT p.pres_no) AS pres_cnt, SUM(p.disp_qty) AS qty
                FROM outp_pres_detail_clean p
                WHERE p.std_org_id IN ({ph}) AND p.std_drug_id = ?
                  AND substr(p.pres_date, 1, 7) <= ?
                GROUP BY ym, p.std_org_id, p.age_group
                """,
                (*org_ids, std_drug_id, m),
            ).fetchall()
        ]
        yoy_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT std_org_id, SUM(yoy_disp_qty) AS yoy_qty
                FROM drug_usage_yoy_baseline
                WHERE std_org_id IN ({ph}) AND stat_month = ? AND std_drug_id = ?
                GROUP BY std_org_id
                """,
                (*org_ids, m, std_drug_id),
            ).fetchall()
        ]
        diag_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT p.std_org_id, p.diag_name,
                       COUNT(DISTINCT p.pres_no) AS pres_cnt, SUM(p.disp_qty) AS qty
                FROM outp_pres_detail_clean p
                WHERE p.std_org_id IN ({ph}) AND p.std_drug_id = ?
                  AND substr(p.pres_date, 1, 7) = ?
                GROUP BY p.std_org_id, p.diag_name
                """,
                (*org_ids, std_drug_id, m),
            ).fetchall()
        ]
        inv_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT std_org_id, SUM(inventory_num) AS inv_qty, SUM(expend_num) AS exp30_qty,
                       SUM(threshold_num) AS threshold_qty
                FROM his_hos_drug_inventory
                WHERE std_org_id IN ({ph}) AND std_drug_id = ?
                GROUP BY std_org_id
                """,
                (*org_ids, std_drug_id),
            ).fetchall()
        ]

    month_qty: dict[str, float] = defaultdict(float)
    month_pres: dict[str, int] = defaultdict(int)
    org_cur_qty: dict[str, float] = defaultdict(float)
    org_cur_pres: dict[str, int] = defaultdict(int)
    org_prev_qty: dict[str, float] = defaultdict(float)
    cur_ped_qty = 0.0
    cur_elder_qty = 0.0

    for r in pres_rows:
        ym = r["ym"]
        oid = r["std_org_id"]
        q = float(r["qty"] or 0.0)
        pc = int(r["pres_cnt"] or 0)
        month_qty[ym] += q
        month_pres[ym] += pc
        if ym == m:
            org_cur_qty[oid] += q
            org_cur_pres[oid] += pc
            if r["age_group"] == "儿童":
                cur_ped_qty += q
            elif r["age_group"] == "老年":
                cur_elder_qty += q
        elif prev_month and ym == prev_month:
            org_prev_qty[oid] += q

    org_yoy_qty = {r["std_org_id"]: float(r["yoy_qty"] or 0.0) for r in yoy_rows}
    inv_by_org = {r["std_org_id"]: r for r in inv_rows}

    total_cur = round(month_qty.get(m, 0.0), 1)
    total_prev = round(month_qty.get(prev_month, 0.0), 1) if prev_month else 0.0
    total_yoy = round(sum(org_yoy_qty.values()), 1)
    mom_pct = round((total_cur - total_prev) / total_prev * 100, 1) if total_prev > 0 else None
    yoy_pct = round((total_cur - total_yoy) / total_yoy * 100, 1) if total_yoy > 0 else None
    lvl, lbl = _syndrome_alert_level(yoy_pct, mom_pct, syn_rule)
    momentum = 1.0 + max(-0.08, min(0.28, ((mom_pct or 0.0) / 100.0) * 0.55))
    next_qty = round(total_cur * momentum, 1)

    total_inv = round(sum(float(r["inv_qty"] or 0.0) for r in inv_rows), 1)
    total_exp30 = sum(float(r["exp30_qty"] or 0.0) for r in inv_rows)
    cover_days = round(total_inv / (total_exp30 / 30.0), 1) if total_exp30 > 0 else 999.0

    # 诊断分布与基层偏离统计
    gr_pres = 0
    gr_vague = 0
    lead_pres = 0
    lead_vague = 0
    diag_counter: dict[str, dict[str, Any]] = {}
    for dr in diag_rows:
        oid = dr["std_org_id"]
        cnt = int(dr["pres_cnt"] or 0)
        dname = str(dr["diag_name"] or "未填诊断").strip() or "未填诊断"
        is_vague = dname in vague_set
        o_lvl = org_map.get(oid, {}).get("hosp_level", "")
        if o_lvl == "基层":
            gr_pres += cnt
            if is_vague:
                gr_vague += cnt
        else:
            lead_pres += cnt
            if is_vague:
                lead_vague += cnt
        if dname not in diag_counter:
            diag_counter[dname] = {
                "diag_name": dname,
                "pres_count": 0,
                "grassroots_count": 0,
                "lead_count": 0,
                "is_vague": is_vague,
            }
        diag_counter[dname]["pres_count"] += cnt
        if o_lvl == "基层":
            diag_counter[dname]["grassroots_count"] += cnt
        else:
            diag_counter[dname]["lead_count"] += cnt

    total_diag_pres = gr_pres + lead_pres
    top_diagnoses = sorted(diag_counter.values(), key=lambda x: (-x["pres_count"], x["diag_name"]))[:8]
    for td in top_diagnoses:
        td["share_pct"] = round(td["pres_count"] / total_diag_pres * 100, 1) if total_diag_pres > 0 else 0.0

    by_hospital: list[dict[str, Any]] = []
    for o in orgs:
        oid = o["std_org_id"]
        o_cur = round(org_cur_qty.get(oid, 0.0), 1)
        o_prev = round(org_prev_qty.get(oid, 0.0), 1)
        o_yoy = round(org_yoy_qty.get(oid, 0.0), 1)
        inv = inv_by_org.get(oid, {})
        o_inv = round(float(inv.get("inv_qty") or 0.0), 1)
        o_exp = float(inv.get("exp30_qty") or 0.0)
        if o_cur == 0 and o_inv == 0:
            continue
        o_mom_p = round((o_cur - o_prev) / o_prev * 100, 1) if o_prev > 0 else None
        o_yoy_p = round((o_cur - o_yoy) / o_yoy * 100, 1) if o_yoy > 0 else None
        o_cover = round(o_inv / (o_exp / 30.0), 1) if o_exp > 0 else 999.0
        o_lvl, o_lbl = _syndrome_alert_level(o_yoy_p, o_mom_p, syn_rule)
        by_hospital.append(
            {
                "std_org_id": oid,
                "hospital": o.get("dept_name", oid),
                "hosp_level": o.get("hosp_level", ""),
                "ygt_name": o.get("ygt_name", ""),
                "area_name": o.get("area_name", ""),
                "current_qty": o_cur,
                "prev_qty": o_prev,
                "yoy_qty": o_yoy,
                "mom_pct": o_mom_p,
                "yoy_pct": o_yoy_p,
                "pres_count": org_cur_pres.get(oid, 0),
                "inventory_num": o_inv,
                "estimated_cover_days": o_cover,
                "alert_level": o_lvl,
                "alert_label": o_lbl,
            }
        )
    by_hospital.sort(key=lambda x: (-(x["yoy_pct"] if x["yoy_pct"] is not None else -999.0), -x["current_qty"]))

    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": m,
        "next_month": next_month,
        "as_of": cutoff,
        "drug": {
            "std_drug_id": drug_d["std_drug_id"],
            "common_name": drug_d["common_name"],
            "trade_name": drug_d.get("trade_name") or "",
            "spec": drug_d.get("spec") or "",
            "dosage_form": drug_d.get("dosage_form") or "",
            "pkg_unit": drug_d.get("pkg_unit") or "盒",
            "category_l1": drug_d.get("category_l1") or "",
            "is_essential_drug": bool(drug_d.get("is_essential_drug")),
            "storage_mode": drug_d.get("storage_mode") or "常温",
            "indication_summary": str(drug_d.get("indication") or "").strip()[:120],
            "indication_group_code": meta.get("indication_group_code", ""),
            "indication_group_label": meta.get("indication_group_label", drug_d.get("category_l1") or ""),
            "syndrome_code": syn_code,
            "syndrome_name": meta.get("syndrome_name", ""),
        },
        "summary": {
            "current_qty": total_cur,
            "prev_qty": total_prev,
            "mom_pct": mom_pct,
            "yoy_qty": total_yoy,
            "yoy_pct": yoy_pct,
            "next_month_forecast_qty": next_qty,
            "pres_count": month_pres.get(m, 0),
            "pediatric_share_pct": round(cur_ped_qty / total_cur * 100, 1) if total_cur > 0 else 0.0,
            "elderly_share_pct": round(cur_elder_qty / total_cur * 100, 1) if total_cur > 0 else 0.0,
            "total_inventory": total_inv,
            "estimated_cover_days": cover_days,
            "grassroots_pres": gr_pres,
            "grassroots_vague_pct": round(gr_vague / gr_pres * 100, 1) if gr_pres > 0 else 0.0,
            "lead_pres": lead_pres,
            "lead_vague_pct": round(lead_vague / lead_pres * 100, 1) if lead_pres > 0 else 0.0,
            "hospital_count": len(by_hospital),
            "alert_level": lvl,
            "alert_label": lbl,
        },
        "monthly_series": [
            {
                "month": mm,
                "qty": round(month_qty.get(mm, 0.0), 1),
                "pres_count": month_pres.get(mm, 0),
            }
            for mm in trend_months
        ],
        "by_hospital": by_hospital,
        "top_diagnoses": top_diagnoses,
    }


def get_essential_drug_analysis(scope: str, month: str = DEFAULT_MONTH) -> dict[str, Any]:
    """药政管理 2.3.3：基本药物配备使用情况分析（配备率、处方量占比、金额占比及分等级医院达标考核）。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    scope_name, orgs = resolve_scope_orgs(scope)
    start_d, cutoff = month_bounds(m)
    org_ids = [o["std_org_id"] for o in orgs]
    org_map = {o["std_org_id"]: o for o in orgs}
    ph = ",".join("?" for _ in org_ids)

    ordered_months = sorted(MONTHS)
    trend_months = [mm for mm in ordered_months if mm <= m]

    # 按医院级别设定国家基药考核参考目标线（配备率%, 使用金额/处方占比%）
    level_targets = {
        "基层": (65.0, 60.0),
        "二级": (55.0, 50.0),
        "三级": (45.0, 40.0),
    }

    with get_conn() as conn:
        dir_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT d.std_org_id, d.std_drug_id, m.is_essential_drug, m.essential_batch,
                       m.common_name, m.spec, m.category_l1
                FROM ygt_drug_directory d
                JOIN {ACTIVE_DRUG_CATALOG} m ON m.std_drug_id = d.std_drug_id
                WHERE d.std_org_id IN ({ph})
                """,
                org_ids,
            ).fetchall()
        ]
        pres_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT substr(p.pres_date, 1, 7) AS ym, p.std_org_id, p.std_drug_id,
                       COUNT(DISTINCT p.pres_no) AS pres_cnt,
                       SUM(p.disp_qty) AS qty,
                       SUM(p.disp_qty * m.retail_price) AS amt,
                       m.is_essential_drug, m.common_name, m.spec, m.pkg_unit,
                       m.category_l1, m.substitution_group
                FROM outp_pres_detail_clean p
                JOIN drug_master m ON m.std_drug_id = p.std_drug_id
                WHERE p.std_org_id IN ({ph}) AND substr(p.pres_date, 1, 7) <= ?
                GROUP BY ym, p.std_org_id, p.std_drug_id
                """,
                (*org_ids, m),
            ).fetchall()
        ]

    # 目录配备统计
    dir_by_org: dict[str, dict[str, int]] = {oid: {"total": 0, "ess": 0} for oid in org_ids}
    ess_drugs_in_scope: set[str] = set()
    all_drugs_in_scope: set[str] = set()
    for r in dir_rows:
        dir_by_org[r["std_org_id"]]["total"] += 1
        all_drugs_in_scope.add(r["std_drug_id"])
        if r["is_essential_drug"]:
            dir_by_org[r["std_org_id"]]["ess"] += 1
            ess_drugs_in_scope.add(r["std_drug_id"])

    # 当月处方与金额使用统计
    org_use: dict[str, dict[str, float]] = {
        oid: {"pres": 0.0, "ess_pres": 0.0, "qty": 0.0, "ess_qty": 0.0, "amt": 0.0, "ess_amt": 0.0}
        for oid in org_ids
    }
    cat_use: dict[str, dict[str, float]] = defaultdict(lambda: {"qty": 0.0, "ess_qty": 0.0, "amt": 0.0, "ess_amt": 0.0})
    non_ess_drugs: dict[str, dict[str, Any]] = {}
    org_drug_details: dict[str, list[dict[str, Any]]] = defaultdict(list)
    trend_use: dict[str, dict[str, float]] = defaultdict(lambda: {"qty": 0.0, "ess_qty": 0.0, "amt": 0.0, "ess_amt": 0.0})

    for r in pres_rows:
        ym = r["ym"]
        qty = float(r["qty"])
        amt = float(r["amt"])
        pres = float(r["pres_cnt"])
        is_ess = bool(r["is_essential_drug"])
        trend_use[ym]["qty"] += qty
        trend_use[ym]["amt"] += amt
        if is_ess:
            trend_use[ym]["ess_qty"] += qty
            trend_use[ym]["ess_amt"] += amt

        if ym == m:
            ou = org_use[r["std_org_id"]]
            ou["pres"] += pres
            ou["qty"] += qty
            ou["amt"] += amt
            cu = cat_use[r["category_l1"]]
            cu["qty"] += qty
            cu["amt"] += amt
            org_drug_details[r["std_org_id"]].append(
                {
                    "std_drug_id": r["std_drug_id"],
                    "common_name": r["common_name"],
                    "spec": r["spec"],
                    "pkg_unit": r["pkg_unit"],
                    "category_l1": r["category_l1"],
                    "is_essential_drug": is_ess,
                    "pres_cnt": int(pres),
                    "qty": round(qty, 1),
                    "amt": round(amt, 1),
                }
            )
            if is_ess:
                ou["ess_pres"] += pres
                ou["ess_qty"] += qty
                ou["ess_amt"] += amt
                cu["ess_qty"] += qty
                cu["ess_amt"] += amt
            else:
                did = r["std_drug_id"]
                if did not in non_ess_drugs:
                    non_ess_drugs[did] = {
                        "std_drug_id": did,
                        "common_name": r["common_name"],
                        "spec": r["spec"],
                        "pkg_unit": r["pkg_unit"],
                        "category_l1": r["category_l1"],
                        "qty": 0.0,
                        "amt": 0.0,
                        "pres_cnt": 0,
                    }
                non_ess_drugs[did]["qty"] += qty
                non_ess_drugs[did]["amt"] += amt
                non_ess_drugs[did]["pres_cnt"] += int(pres)

    by_hospital: list[dict[str, Any]] = []
    compliant_cnt = 0
    for o in orgs:
        oid = o["std_org_id"]
        lvl = o["hosp_level"]
        target_eq, target_use = level_targets.get(lvl, (55.0, 50.0))
        d_info = dir_by_org[oid]
        u_info = org_use[oid]
        eq_rate = round(d_info["ess"] / d_info["total"] * 100, 1) if d_info["total"] else 0.0
        pres_rate = round(u_info["ess_pres"] / u_info["pres"] * 100, 1) if u_info["pres"] else 0.0
        qty_rate = round(u_info["ess_qty"] / u_info["qty"] * 100, 1) if u_info["qty"] else 0.0
        amt_rate = round(u_info["ess_amt"] / u_info["amt"] * 100, 1) if u_info["amt"] else 0.0
        is_ok = eq_rate >= target_eq and qty_rate >= target_use
        if is_ok:
            compliant_cnt += 1
        hosp_drugs = sorted(org_drug_details.get(oid, []), key=lambda x: (-x["amt"], -x["qty"]))
        by_hospital.append(
            {
                "std_org_id": oid,
                "hospital": o["dept_name"],
                "hosp_level": lvl,
                "ygt_name": o["ygt_name"],
                "essential_catalog": d_info["ess"],
                "total_catalog": d_info["total"],
                "equipping_rate_pct": eq_rate,
                "target_equipping_pct": target_eq,
                "pres_share_pct": pres_rate,
                "qty_share_pct": qty_rate,
                "amount_share_pct": amt_rate,
                "target_usage_pct": target_use,
                "total_amount": round(u_info["amt"], 1),
                "essential_amount": round(u_info["ess_amt"], 1),
                "compliance_status": "达标" if is_ok else "待提升",
                "drugs": hosp_drugs,
            }
        )
    by_hospital.sort(key=lambda x: (0 if x["compliance_status"] == "待提升" else 1, x["qty_share_pct"]))

    tot_pres = sum(v["pres"] for v in org_use.values())
    tot_ess_pres = sum(v["ess_pres"] for v in org_use.values())
    tot_qty = sum(v["qty"] for v in org_use.values())
    tot_ess_qty = sum(v["ess_qty"] for v in org_use.values())
    tot_amt = sum(v["amt"] for v in org_use.values())
    tot_ess_amt = sum(v["ess_amt"] for v in org_use.values())

    by_category = []
    for cat, vals in cat_use.items():
        by_category.append(
            {
                "category_l1": cat,
                "total_qty": round(vals["qty"], 1),
                "essential_qty": round(vals["ess_qty"], 1),
                "qty_share_pct": round(vals["ess_qty"] / vals["qty"] * 100, 1) if vals["qty"] else 0.0,
                "amount_share_pct": round(vals["ess_amt"] / vals["amt"] * 100, 1) if vals["amt"] else 0.0,
            }
        )
    by_category.sort(key=lambda x: x["qty_share_pct"])

    top_non_essential = sorted(
        (
            {
                **v,
                "qty": round(v["qty"], 1),
                "amt": round(v["amt"], 1),
            }
            for v in non_ess_drugs.values()
        ),
        key=lambda x: -x["amt"],
    )[:8]

    monthly_trend = [
        {
            "month": mm,
            "qty_share_pct": round(trend_use[mm]["ess_qty"] / trend_use[mm]["qty"] * 100, 1) if trend_use[mm]["qty"] else 0.0,
            "amount_share_pct": round(trend_use[mm]["ess_amt"] / trend_use[mm]["amt"] * 100, 1) if trend_use[mm]["amt"] else 0.0,
            "total_amount": round(trend_use[mm]["amt"], 1),
        }
        for mm in trend_months
    ]

    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": m,
        "as_of": cutoff,
        "summary": {
            "essential_catalog_count": len(ess_drugs_in_scope),
            "total_catalog_count": len(all_drugs_in_scope),
            "equipping_rate_pct": round(len(ess_drugs_in_scope) / max(1, len(all_drugs_in_scope)) * 100, 1),
            "pres_share_pct": round(tot_ess_pres / tot_pres * 100, 1) if tot_pres else 0.0,
            "qty_share_pct": round(tot_ess_qty / tot_qty * 100, 1) if tot_qty else 0.0,
            "amount_share_pct": round(tot_ess_amt / tot_amt * 100, 1) if tot_amt else 0.0,
            "total_amount": round(tot_amt, 1),
            "essential_amount": round(tot_ess_amt, 1),
            "compliant_hospitals": compliant_cnt,
            "total_hospitals": len(by_hospital),
        },
        "by_hospital": by_hospital,
        "by_category": by_category,
        "non_essential_top_drugs": top_non_essential,
        "monthly_trend": monthly_trend,
    }
