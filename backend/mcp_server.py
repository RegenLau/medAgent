"""药事智能体 DSH 专属只读 MCP 工具服务器（4 个核心药学工具 + 锁定月报快照工具）。

所有工具强制绑定启动参数指定的权限范围 scope，严禁越权跨院查询，严禁写库。
每次工具调用均写入 trace 文件，供前端实时展示调用轨迹与数字溯源。
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

from mcp.server.fastmcp import FastMCP

# 确保以子进程运行时能正确导入 backend 包
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.analytics import (
    build_monthly_facts,
    find_drug_id_in_master,
    get_catalog_governance,
    get_delivery_performance,
    get_essential_drug_analysis,
    get_inventory_and_forecast,
    get_monograph_detail,
    get_prescription_audit_sample,
    get_prescription_demand_summary,
    get_shortage_substitution_check,
    get_surplus_matching,
    get_syndrome_warning,
    get_usage_anomaly_analysis,
    month_bounds,
    list_drugs,
    list_patient_shortages,
    query_provincial_audit_rules_knowledge,
)
from backend.config import DEFAULT_MONTH, MONTHS, is_commission_scope

_IS_MCP_CLI = Path(sys.argv[0]).name == "mcp_server.py" if sys.argv else False
SCOPE = sys.argv[1] if (_IS_MCP_CLI and len(sys.argv) > 1) else "hubei"
TRACE_FILE = Path(sys.argv[2]) if (_IS_MCP_CLI and len(sys.argv) > 2 and sys.argv[2]) else None
LOCKED_FACTS_FILE = Path(sys.argv[3]) if (_IS_MCP_CLI and len(sys.argv) > 3 and sys.argv[3]) else None
ALLOWED_TOOLS = {
    t.strip() for t in (sys.argv[4] if (_IS_MCP_CLI and len(sys.argv) > 4) else "").split(",") if t.strip()
}

# 模型省略月份时，沿用当前任务的截止日。
if LOCKED_FACTS_FILE and LOCKED_FACTS_FILE.is_file():
    DEFAULT_MONTH = json.loads(LOCKED_FACTS_FILE.read_text(encoding="utf-8"))["month"]

TOOL_LABELS = {
    "get_locked_monthly_facts": "读取本期锁定月度事实快照",
    "query_catalog_governance": "核查医疗机构药品目录清洗与数字人标注",
    "query_prescription_audit_sample": "双轨抽查处方（说明书+省自定义规则库）",
    "query_provincial_audit_rules": "检索湖北省自定义审方规则库（第一批 43 种药品）",
    "query_syndrome_warning": "监测公卫五大症候群药品异动预警",
    "query_delivery_performance": "核查供应商配送完成率、时效与市州对比",
    "query_essential_drug_analysis": "分析国家基本药物配备率与使用占比",
    "query_usage_anomaly": "监测说明书药理分类用量同比与环比异动",
    "query_supply_shortage": "查询患者缺药登记与处置台账",
    "query_inventory_forecast": "测算重点药品库存预警、14天需求与余缺撮合",
    "query_prescription_demand": "汇总脱敏门急诊处方消耗与人群需求",
    "lookup_drug_monograph": "检索药品说明书与 DDI",
}

server = FastMCP("pharmacy")


def _register_tool(fn):
    if not ALLOWED_TOOLS or fn.__name__ in ALLOWED_TOOLS:
        server.tool()(fn)
    return fn


def _record_trace(tool_name: str, args: dict[str, Any], summary: str, payload: Any) -> None:
    if not TRACE_FILE:
        return
    entry = {
        "ts": round(time.time(), 3),
        "tool": tool_name,
        "label": TOOL_LABELS.get(tool_name, tool_name),
        "args": args,
        "summary": summary,
        "snapshot_excerpt": _compact_excerpt(payload),
    }
    TRACE_FILE.parent.mkdir(parents=True, exist_ok=True)
    with TRACE_FILE.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, ensure_ascii=False) + "\n")


def _compact_excerpt(payload: Any) -> Any:
    raw = json.dumps(payload, ensure_ascii=False)
    if len(raw) <= 12000:
        return payload
    return {"truncated": True, "size": len(raw)}


@_register_tool
def get_locked_monthly_facts() -> dict[str, Any]:
    """读取本次定期红头月报任务锁定的全量脱敏统计快照（仅用于月报编制技能）。"""
    if LOCKED_FACTS_FILE and LOCKED_FACTS_FILE.is_file():
        facts = json.loads(LOCKED_FACTS_FILE.read_text(encoding="utf-8"))
    else:
        facts = build_monthly_facts(SCOPE, DEFAULT_MONTH)
    _record_trace(
        "get_locked_monthly_facts",
        {"scope": SCOPE},
        f"读取 {facts['scope_name']} {facts['month']} 月度快照（登记 {facts['shortage_kpi']['registered']} 笔，门急诊处方 {facts['prescription_demand']['total_pres_count']} 张）",
        facts,
    )
    return facts


@_register_tool
def query_catalog_governance(issue_filter: str = "") -> dict[str, Any]:
    """数据治理 1.1：查询基于 AI 数字人知识库的医疗机构药品目录清洗、假医保码/重复建档检出与多维标签标注情况。"""
    res = get_catalog_governance(SCOPE, issue_filter=issue_filter)
    sm = res["summary"]
    compact = {**res, "items": (res.get("items") or [])[:30]}
    _record_trace(
        "query_catalog_governance",
        {"issue_filter": issue_filter},
        f"核查 {res['scope_name']} 目录 {sm['total_records']} 条（检出异常 {sm['issue_records']} 条，已清洗标注 {sm['clean_rate_pct']}%）",
        compact,
    )
    return compact


@_register_tool
def query_prescription_audit_sample(month: str = DEFAULT_MONTH, rule_id: str = "") -> dict[str, Any]:
    """智能体 2.1+2.2：按药品说明书与湖北省自定义审核规则库双轨抽查医共体处方，探查基层审方中心规则漏拦或映射问题。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    res = get_prescription_audit_sample(SCOPE, month=m, rule_id=rule_id)
    sm = res["summary"]
    compact_flagged = [
        {
            k: v
            for k, v in item.items()
            if k not in ("indication", "dosage", "contraindication", "interaction", "matched_rules")
        }
        for item in (res.get("flagged_prescriptions") or [])[:25]
    ]
    all_rules = res.get("provincial_rules") or []
    hit_or_custom = [r for r in all_rules if (r.get("hit_count") or 0) > 0 or not r.get("is_builtin")]
    if rule_id.strip():
        hit_or_custom = [
            r for r in all_rules if r["id"] == rule_id.strip() or r["rule_code"] == rule_id.strip()
        ] or hit_or_custom
    compact_rules = [
        {
            "rule_code": r["rule_code"],
            "rule_name": r["rule_name"],
            "drug_generic_name": r.get("drug_generic_name", ""),
            "category": r["category"],
            "popup_type": r.get("popup_type", "警示"),
            "severity": r["severity"],
            "rule_batch": r.get("rule_batch", ""),
            "enabled": r["enabled"],
            "hit_count": r.get("hit_count", 0),
            "condition_desc": (r.get("condition_desc") or "")[:240],
            "reference_basis": (r.get("reference_basis") or "")[:180],
        }
        for r in sorted(hit_or_custom, key=lambda x: (-int(x.get("hit_count") or 0), x["rule_code"]))[:25]
    ]
    compact = {
        **res,
        "provincial_rules": compact_rules,
        "provincial_rules_overview": {
            "total_rules_count": sm.get("total_rules_count", len(all_rules)),
            "enabled_rules_count": sm.get("enabled_rules_count", 0),
            "batch1_drug_count": sm.get("batch1_drug_count", 43),
            "batch1_rule_count": sm.get("batch1_rule_count", 0),
            "grassroots_rule_count": sm.get("grassroots_rule_count", 0),
            "custom_rule_count": sm.get("custom_rule_count", 0),
            "intercept_rule_count": sm.get("intercept_rule_count", 0),
            "tip": "如需查阅某重点监控药品的完整审方细则与参考依据，请调用 query_provincial_audit_rules。",
        },
        "flagged_prescriptions": compact_flagged,
    }
    _record_trace(
        "query_prescription_audit_sample",
        {"month": m, "rule_id": rule_id},
        f"抽查 {res['scope_name']} {m} 处方 {sm['sampled_prescriptions']} 条（说明书检出 {sm['monograph_issue_count']}、省规则命中 {sm['provincial_rule_hits']}、基层规则缺陷 {sm['grassroots_gap_types']} 类）",
        compact,
    )
    return compact


@_register_tool
def query_provincial_audit_rules(
    drug_keyword: str = "",
    category: str = "",
    popup_type: str = "",
    batch: str = "",
) -> dict[str, Any]:
    """检索《湖北省医疗机构自定义审方规则库（第一批）》（43种重点监控药品）与基层通用规则的弹框类型、提示内容和参考依据。"""
    res = query_provincial_audit_rules_knowledge(
        drug_keyword=drug_keyword,
        category=category,
        popup_type=popup_type,
        batch=batch,
        limit=60,
    )
    _record_trace(
        "query_provincial_audit_rules",
        {"drug_keyword": drug_keyword, "category": category, "popup_type": popup_type, "batch": batch},
        f"检索湖北省自定义审方规则库：命中 {res['matched_count']} 条规则（涉及 {res['matched_drug_count']} 种药品，第一批共 {res['batch1_drug_count']} 种）",
        res,
    )
    return res


@_register_tool
def query_syndrome_warning(month: str = DEFAULT_MONTH) -> dict[str, Any]:
    """药政管理 2.3.1：聚焦退烧药、抗病毒药、止泻药等适应症用药异动开展公卫五大症候群预警，处方诊断作辅助核验。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    res = get_syndrome_warning(SCOPE, month=m)
    sm = res["summary"]
    compact = {k: v for k, v in res.items() if k != "available_drugs"}
    _record_trace(
        "query_syndrome_warning",
        {"month": m},
        (
            f"监测 {res['scope_name']} {m} 五大症候群（红牌 {sm['red_count']}、橙牌 {sm['amber_count']}，"
            f"领涨适应症用药：{sm.get('lead_indication_group') or sm['lead_syndrome']}，"
            f"基层模糊/偏离诊断占 {sm.get('grassroots_vague_diag_pct', 0)}%）"
        ),
        compact,
    )
    return compact


@_register_tool
def query_essential_drug_analysis(month: str = DEFAULT_MONTH) -> dict[str, Any]:
    """药政管理 2.3.3：统计各级医疗机构国家基本药物配备率、处方量占比、金额占比及政策达标考核情况。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    res = get_essential_drug_analysis(SCOPE, month=m)
    sm = res["summary"]
    _record_trace(
        "query_essential_drug_analysis",
        {"month": m},
        f"核算 {res['scope_name']} {m} 基药配备率 {sm['equipping_rate_pct']}%、数量占比 {sm['qty_share_pct']}%、金额占比 {sm['amount_share_pct']}%（达标 {sm['compliant_hospitals']}/{sm['total_hospitals']} 家）",
        res,
    )
    return res


@_register_tool
def query_delivery_performance(month: str = DEFAULT_MONTH, company: str = "") -> dict[str, Any]:
    """查询当前权限范围内医院采购计划与配送企业的配送完成率、配送时效、区域横纵向对比与重点超期单据。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    res = get_delivery_performance(SCOPE, month=m, company=company)
    kpi = res["kpi"]
    _record_trace(
        "query_delivery_performance",
        {"month": m, "company": company},
        f"核查 {res['scope_name']} {m} 配送 {kpi['order_count']} 单（完成率 {kpi['completion_rate']}%、均时 {kpi['avg_delivery_hours']}h、及时率 {kpi['on_time_rate']}%）",
        res,
    )
    return res


@_register_tool
def query_usage_anomaly(month: str = DEFAULT_MONTH, category: str = "") -> dict[str, Any]:
    """结合药品说明书药理分类监测当月用量同比（YoY）与环比（MoM）异动、单品飙升与下月趋势预测。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    res = get_usage_anomaly_analysis(SCOPE, month=m, category=category)
    sm = res["summary"]
    yoy_txt = f"{sm['overall_yoy_pct']:+.1f}%" if sm["overall_yoy_pct"] is not None else "—"
    mom_txt = f"{sm['overall_mom_pct']:+.1f}%" if sm["overall_mom_pct"] is not None else "—"
    _record_trace(
        "query_usage_anomaly",
        {"month": m, "category": category},
        f"监测 {res['scope_name']} {m} 共 {sm['total_categories']} 个药理大类（红牌飙升 {sm['red_alert_categories']} 类，整体同比 {yoy_txt} / 环比 {mom_txt}）",
        res,
    )
    return res


@_register_tool
def query_supply_shortage(month: str = DEFAULT_MONTH, status: str = "") -> dict[str, Any]:
    """查询当前权限范围内的患者缺药登记、机构分布、核实原因与近三个月缺药趋势。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    facts = build_monthly_facts(SCOPE, m)
    rows = list_patient_shortages(SCOPE, month=m, status=status)
    result = {
        "scope_name": facts["scope_name"],
        "month": m,
        "as_of": facts["as_of"],
        "shortage_kpi": facts["shortage_kpi"],
        "coverage": facts["coverage"],
        "shortage_items": facts["shortage_items"],
        "shortage_categories": facts["shortage_categories"],
        "monthly_shortage_trend": facts["monthly_shortage_trend"],
        "recent_requests": [
            {
                "hospital": r["dept_name"],
                "drug": f"{r['common_name']}({r['spec']})",
                "age_group": r["age_group"],
                "source_channel": r["source_channel"],
                "verify_type": r["verify_type"],
                "status": r["status"],
            }
            for r in rows[:15]
        ],
    }
    _record_trace(
        "query_supply_shortage",
        {"month": m, "status": status},
        f"查得 {facts['scope_name']} {m} 缺药 {facts['shortage_kpi']['registered']} 笔（待处理 {facts['shortage_kpi']['pending']} 笔）",
        result,
    )
    return result


@_register_tool
def query_inventory_forecast(
    query: str = "",
    risk_filter: str = "",
    scenario: str = "baseline",
    surge_pct: int = -1,
) -> dict[str, Any]:
    """查询实时库存、近效期批次、预计可撑天数、未来 14 天需求预测、情景推演（baseline/winter_respiratory/chronic_holiday/all_surge）、调剂与采购缺口拆分及跨院余缺撮合清单。"""
    cutoff = month_bounds(DEFAULT_MONTH)[1]
    eff_surge = None if surge_pct < 0 else surge_pct
    fc = get_inventory_and_forecast(
        SCOPE,
        query=query,
        risk_filter=risk_filter,
        as_of=cutoff,
        scenario=scenario,
        surge_pct=eff_surge,
    )
    matching = get_surplus_matching(SCOPE, as_of=cutoff)
    compact_items = [
        {k: v for k, v in item.items() if k != "projection_14d"}
        for item in fc["items"][:12]
    ]
    result = {
        "scope_name": fc["scope_name"],
        "as_of": fc["as_of"],
        "scenario": fc["scenario"],
        "inventory_summary": fc["summary"],
        "matching_summary": matching["summary"],
        "top_risk_items": compact_items,
        "matching_suggestions": [
            {k: v for k, v in m.items() if k != "counseling_pack"}
            for m in matching["matches"][:8]
        ],
        "spec_alternatives": [
            {k: v for k, v in a.items() if k != "counseling_pack"}
            for a in matching["spec_alternatives"][:6]
        ],
        "therapeutic_backups": [
            {k: v for k, v in b.items() if k != "counseling_pack"}
            for b in matching["therapeutic_backups"][:6]
        ],
        "spec_conversion_alerts": matching["spec_conversion_alerts"],
        "active_dispatches": matching["active_dispatches"][:6],
    }
    scen_tag = (
        f"［{fc['scenario']['label']}+{fc['scenario']['surge_pct']}%］"
        if fc["scenario"]["id"] != "baseline"
        else ""
    )
    _record_trace(
        "query_inventory_forecast",
        {"query": query, "risk_filter": risk_filter, "scenario": scenario, "surge_pct": eff_surge},
        f"{scen_tag}识别高危 {fc['summary']['high_risk_count']} 条（可调剂覆盖 {fc['summary']['total_transfer_cover_qty']}、净需采购 {fc['summary']['total_net_procure_qty']}）、同品规调剂 {len(matching['matches'])} 对",
        result,
    )
    return result


@_register_tool
def query_prescription_demand(month: str = DEFAULT_MONTH) -> dict[str, Any]:
    """查询去标识化的门急诊处方消耗、关联诊断趋势、14西药/11中成药治疗领域及人群用药分布。"""
    m = month if month in MONTHS else DEFAULT_MONTH
    demand = get_prescription_demand_summary(SCOPE, month=m)
    pd = demand["prescription_demand"]
    _record_trace(
        "query_prescription_demand",
        {"month": m},
        f"汇总 {demand['scope_name']} {m} 门急诊处方 {pd['total_pres_count']} 张（发药 {pd['total_disp_qty']} 包装，儿童 {pd['pediatric_disp_qty']}）",
        demand,
    )
    return demand


@_register_tool
def lookup_drug_monograph(
    keyword: str = "",
    std_drug_id: str = "",
    check_substitution_for_org: str = "",
) -> dict[str, Any]:
    """检索药品说明书完整正文、DDI 用药相互作用，以及面向缺药医院的带合规红线临床备选参考卡。"""
    target_id = std_drug_id.strip()
    if not target_id and keyword.strip():
        hits = list_drugs(query=keyword.strip())
        if hits:
            target_id = hits[0]["std_drug_id"]
        else:
            target_id = find_drug_id_in_master(keyword.strip()) or ""
        if not target_id:
            prov_hits = query_provincial_audit_rules_knowledge(drug_keyword=keyword.strip(), limit=20)
            if prov_hits["matched_count"] > 0:
                return {
                    "found": True,
                    "monograph_in_catalog": False,
                    "message": f"未在试点医院基础目录找到「{keyword}」完整37项说明书，但在《湖北省医疗机构自定义审方规则库（第一批）》检索到 {prov_hits['matched_count']} 条官方审方规则。",
                    "provincial_audit_rules": prov_hits["items"],
                    "rule_doc_meta": prov_hits["doc_meta"],
                }
            return {"found": False, "message": f"未在说明书库与省级审方规则库中匹配到「{keyword}」。"}
    if not target_id:
        return {
            "found": True,
            "catalog_overview": [
                {
                    "std_drug_id": d["std_drug_id"],
                    "common_name": d["common_name"],
                    "spec": d["spec"],
                    "category_l1": d["category_l1"],
                    "storage_mode": d["storage_mode"],
                    "pediatric_tag": d["pediatric_tag"],
                    "amend_date": d["amend_date"],
                }
                for d in list_drugs()
            ],
        }

    cutoff = month_bounds(DEFAULT_MONTH)[1]
    detail = get_monograph_detail(target_id, cutoff)
    # 聚焦核心临床字段 + 标注完整 37 项已齐备
    key_fields = {
        f["key"]: {"label": f["label"], "value": f["value"]}
        for f in detail["fields_37"]
        if f["value"]
    }
    res: dict[str, Any] = {
        "found": True,
        "std_drug_id": target_id,
        "common_name": detail["master"]["common_name"],
        "trade_name": detail["master"]["trade_name"],
        "spec": detail["master"]["spec"],
        "category_l1": detail["master"]["category_l1"],
        "display_indication_label": detail["display_indication_label"],
        "population_fallback_note": detail["population_fallback_note"],
        "amend_date": detail["master"]["amend_date"],
        "fields_37_count": detail["fields_count"],
        "monograph_fields": key_fields,
        "ddi_rules": detail["ddi_rules"],
        "hospital_stocks": detail["hospital_stocks"],
    }
    prov_lookup_kw = keyword.strip() or detail["master"]["common_name"]
    prov_rules_match = query_provincial_audit_rules_knowledge(drug_keyword=prov_lookup_kw, limit=12)
    if prov_rules_match["matched_count"] > 0:
        res["provincial_audit_rules"] = prov_rules_match["items"]
        res["rule_doc_meta"] = prov_rules_match["doc_meta"]
    org_for_check = check_substitution_for_org.strip()
    if not org_for_check and not is_commission_scope(SCOPE):
        org_for_check = SCOPE
    if org_for_check:
        res["substitution_safety_card"] = get_shortage_substitution_check(target_id, org_for_check, as_of=cutoff)

    _record_trace(
        "lookup_drug_monograph",
        {"keyword": keyword, "std_drug_id": target_id, "org": org_for_check},
        f"检索《{detail['master']['common_name']}》完整说明书（修订 {detail['master']['amend_date']}，DDI {len(detail['ddi_rules'])} 条）",
        res,
    )
    return res


if __name__ == "__main__":
    server.run(transport="stdio")
