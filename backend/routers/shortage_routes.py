"""缺药登记与医院端路由模块：核心药品/库存只读数据路由 + 患者小程序与医院缺药审批路由。

本模块不依赖大模型 SDK、Word/PDF 报告或离线 Office 引擎，可部署在独立外网/医院节点。
"""

from __future__ import annotations

from pathlib import Path
import re
from typing import Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field, SecretStr

from .. import analytics, ops_service
from ..config import DATA_DIR, DEFAULT_MONTH, PROVINCE_SCOPE
from ..db import get_conn
from ..service_common import (
    current_actor_ctx,
    overview_actor,
    patient_owner,
    require_permission,
    staff_scope,
)

core_data_router = APIRouter()
shortage_router = APIRouter()


class EvidenceFileItem(BaseModel):
    id: str = Field(default="", max_length=40)
    kind: Literal["处方单", "医生诊断", "病历资料"] = "处方单"
    name: str = Field(default="审核凭证.png", max_length=80)
    url: str = Field(..., min_length=1, max_length=240)


class PatientShortageCreate(BaseModel):
    std_org_id: str
    std_drug_id: str
    patient_alias: str = Field(default="李**", max_length=20)
    age_group: Literal["", "儿童", "成人", "老年"] = ""
    source_channel: Literal["拍药盒OCR", "扫69码", "搜索选药", "处方码识别", "拍处方解析"] = "拍药盒OCR"
    requested_qty: int = Field(default=1, ge=1, le=20)
    expected_date: str = "2026-11-30"
    contact_phone: SecretStr
    pickup_method: Literal["村卫生室取药", "乡镇卫生院取药", "邮寄上门"] = "乡镇卫生院取药"
    delivery_address: str = Field(default="", max_length=120)
    evidence_files: list[EvidenceFileItem] = Field(default_factory=list, max_length=3)
    client_request_id: UUID | None = None


class SimulateShortageStageRequest(BaseModel):
    stage: Literal[
        "submitted",
        "lead_approved_transfer",
        "lead_approved_procure",
        "grassroots_in_stock",
        "ready_notify",
        "rejected",
    ]
    custom_note: str = Field(default="", max_length=240)


class MiniappPharmacistAsk(BaseModel):
    question: str = Field(..., min_length=1, max_length=400)
    std_drug_id: str = ""
    std_org_id: str = ""


class ShortageUpdate(BaseModel):
    verify_type: Literal["待核实", "临时断货", "院内未配备", "规格不符"]
    status: Literal["待核实", "处理中", "已满足", "未解决"]
    resolution_note: str = Field(default="", max_length=300)
    alternative_drug_id: str = ""
    pharmacist_reviewed: bool = True


class SurplusReportCreate(BaseModel):
    std_org_id: str
    std_drug_id: str
    document_type: Literal["1", "2"]
    report_quantity: int = Field(ge=1, le=10000)
    batch_no: str = Field(default="", max_length=40)
    expire_date: str = Field(default="", max_length=20)
    contact_person: str = Field(default="", max_length=30)
    contact_phone: str = Field(default="", max_length=30)
    state: Literal["0", "1", "2"] = "2"


class SurplusStateUpdate(BaseModel):
    state: Literal["0", "1", "2", "3", "4", "5"]


# ---------------- Shared Read-Only Catalog, Overview & Inventory APIs ----------------


@core_data_router.get("/api/drugs")
def search_drugs(
    query: str = "",
    category: str = "",
    drug_type: str = "",
    org_id: str = "",
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    scoped_org = ""
    if org_id.strip():
        scoped_org = staff_scope(overview_actor(actor_ctx), org_id.strip())
        if not any(o["std_org_id"] == scoped_org for o in analytics.list_orgs()):
            raise HTTPException(422, "所选机构无效。")
    return {
        "items": analytics.list_drugs(
            query=query,
            category=category,
            drug_type=drug_type,
            org_id=scoped_org,
        )
    }


@core_data_router.get("/api/monographs/{std_drug_id}")
def monograph_detail(std_drug_id: str, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    try:
        detail = analytics.get_monograph_detail(std_drug_id)
        if not ops_service.has_permission(actor_ctx, "view_overview"):
            detail["hospital_stocks"] = []
        elif actor_ctx["scope"] != PROVINCE_SCOPE:
            _, orgs = analytics.resolve_scope_orgs(actor_ctx["scope"])
            allowed = {org["std_org_id"] for org in orgs}
            detail["hospital_stocks"] = [row for row in detail["hospital_stocks"] if row["std_org_id"] in allowed]
        return detail
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from None


def _assert_substitution_scope(actor: str, org_id: str) -> None:
    """允许牵头医院中心药房查看本医共体成员院的缺药临床校验与调出源。"""
    try:
        staff_scope(actor, org_id)
        return
    except HTTPException as exc:
        if exc.status_code != 403:
            raise
    actor_org = analytics.get_org(actor)
    target_org = analytics.get_org(org_id)
    if actor_org and target_org and actor_org["is_ld_org"] == "1" and actor_org["ygt_id"] == target_org["ygt_id"]:
        return
    raise HTTPException(403, "当前演示身份不能访问该机构。")


@core_data_router.get("/api/substitution/{std_drug_id}")
def substitution_card(std_drug_id: str, org_id: str = Query(default="hf_lead"), actor: str = Depends(overview_actor)):
    _assert_substitution_scope(actor, org_id)
    try:
        return analytics.get_shortage_substitution_check(std_drug_id, org_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from None


@core_data_router.get("/api/shortages")
def get_shortages(
    scope: str | None = None,
    month: str = "",
    status: str = "",
    include_alliance: bool = True,
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    try:
        items = analytics.list_patient_shortages(
            target_scope,
            month=month,
            status=status,
            include_alliance=include_alliance,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    scope_org = analytics.get_org(target_scope)
    if scope_org:
        lead_org = analytics.get_alliance_lead_org(target_scope)
        _, review_orgs = analytics.resolve_shortage_review_orgs(target_scope)
        review_mode = "alliance_lead" if scope_org["is_ld_org"] == "1" else "member_dispense_only"
        alliance_orgs = [
            {
                "std_org_id": o["std_org_id"],
                "dept_name": o["dept_name"],
                "is_ld_org": o["is_ld_org"],
                "hosp_level": o["hosp_level"],
            }
            for o in review_orgs
        ]
        lead_org_id = lead_org["std_org_id"] if lead_org else target_scope
        lead_org_name = lead_org["dept_name"] if lead_org else scope_org["dept_name"]
    else:
        review_mode = "oversight"
        alliance_orgs = []
        lead_org_id = ""
        lead_org_name = ""
    return {
        "scope": target_scope,
        "review_mode": review_mode,
        "lead_org_id": lead_org_id,
        "lead_org_name": lead_org_name,
        "alliance_orgs": alliance_orgs,
        "items": items,
    }


@core_data_router.get("/api/surplus")
def get_surplus_reports(
    scope: str | None = None,
    month: str = "",
    document_type: str = "",
    state: str = "",
    actor: str = Depends(overview_actor),
):
    """查询云药房 2.4 医疗机构余缺药品登记台账（积压/短缺，与患者登记独立建账）。"""
    target_scope = staff_scope(actor, scope)
    try:
        items = analytics.list_surplus_reports(
            target_scope,
            month=month,
            document_type=document_type,
            state=state,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    summary = {
        "total": len(items),
        "shortage_count": sum(1 for r in items if r["document_type"] == "2"),
        "surplus_count": sum(1 for r in items if r["document_type"] == "1"),
        "active_count": sum(1 for r in items if r["state"] in ("0", "1", "2", "4")),
    }
    return {"scope": target_scope, "summary": summary, "items": items}


@core_data_router.get("/api/overview")
def overview(
    scope: str | None = None,
    month: str = DEFAULT_MONTH,
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    try:
        return analytics.build_monthly_facts(target_scope, month)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@core_data_router.get("/api/inventory")
def inventory_forecast(
    scope: str | None = None,
    month: str = "",
    query: str = "",
    risk_filter: str = "",
    category: str = "",
    scenario: str = "baseline",
    surge_pct: int | None = None,
    actor: str = Depends(overview_actor),
):
    target_scope = staff_scope(actor, scope)
    try:
        as_of = analytics.month_bounds(month)[1] if month.strip() else analytics.SNAPSHOT_DATE
        return analytics.get_inventory_and_forecast(
            target_scope,
            query=query,
            risk_filter=risk_filter,
            category=category,
            as_of=as_of,
            scenario=scenario,
            surge_pct=surge_pct,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@core_data_router.get("/api/matching")
def surplus_matching(
    scope: str | None = None,
    actor: str = Depends(overview_actor),
    month: str = DEFAULT_MONTH,
    scenario: str = "baseline",
    surge_pct: int | None = None,
    drug_id: str = "",
):
    target_scope = staff_scope(actor, scope)
    try:
        return analytics.get_surplus_matching(
            target_scope,
            as_of=analytics.month_bounds(month)[1],
            scenario=scenario,
            surge_pct=surge_pct,
            drug_id=drug_id,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


# ---------------- Miniapp & Hospital Shortage Workflow APIs ----------------


def _miniapp_brief_card(detail: dict[str, Any]) -> dict[str, Any]:
    fmap = {f["key"]: f["value"] for f in detail["fields_37"]}
    return {
        "indication_label": detail["display_indication_label"],
        "indication": fmap.get("indication", ""),
        "dosage": fmap.get("dosage", ""),
        "warnings": fmap.get("warnings", ""),
        "children": fmap.get("warningsChildren", "") or detail["population_fallback_note"],
        "storage": fmap.get("storage", ""),
        "amend_date": detail["master"]["amend_date"],
    }


@shortage_router.get("/api/miniapp/recognize")
def miniapp_simulate_recognize(mode: Literal["box_ocr", "barcode", "rx_code"] = "box_ocr"):
    """模拟 AI 数智人药师拍药盒 OCR / 扫 69 码 / 处方码识药，直接带出标准品规与说明书摘要。"""
    presets = {
        "box_ocr": ("YP-1001", "拍药盒OCR", "识别到药盒文字：美林® 布洛芬混悬液 100mL:2g（上海强生），匹配度 99.2%"),
        "barcode": ("YP-1010", "扫69码", "扫描 EAN-13 条码 6901294120107：诺和灵30R 精蛋白生物合成人胰岛素注射液（冷链 2-8℃）"),
        "rx_code": ("YP-1004", "处方码识别", "解析院内处方二维码：希舒美 阿奇霉素干混悬剂 0.1g×6袋（儿童肺炎支原体处方）"),
    }
    drug_id, channel, msg = presets[mode]
    detail = analytics.get_monograph_detail(drug_id)
    return {
        "source_channel": channel,
        "recognition_note": msg,
        "drug": detail["master"],
        "brief_card": _miniapp_brief_card(detail),
    }


@shortage_router.get("/api/miniapp/parse-prescription")
def miniapp_parse_prescription(
    sample: Literal["tongji_peds", "tongji_chronic"] = "tongji_peds",
    filename: str = "",
):
    """模拟外院纸质处方拍照解析，识别出多条标准药品供患者勾选缺药品规或进入 AI 药师咨询。"""
    rx_presets = {
        "tongji_peds": {
            "rx_no": "TJ-OP-20261128-0418",
            "hospital_name": "华中科技大学同济医学院附属同济医院",
            "department": "儿科呼吸门诊",
            "diagnosis": "急性上呼吸道感染；肺炎支原体感染复诊",
            "rx_date": "2026-11-28",
            "age_group": "儿童",
            "items": [
                ("YP-1001", 1, "体温 ≥38.5℃ 时按体重口服，间隔 4–6 小时，24 小时不超过 4 次"),
                ("YP-1004", 1, "口服，每日 1 次，连服 3 日（餐前 1 小时或餐后 2 小时）"),
                ("YP-1003", 1, "每晚睡前嚼服 1 片（4mg），遵医嘱疗程使用"),
            ],
        },
        "tongji_chronic": {
            "rx_no": "TJ-OP-20261128-0892",
            "hospital_name": "华中科技大学同济医学院附属同济医院",
            "department": "内分泌内科门诊",
            "diagnosis": "2型糖尿病；原发性高血压",
            "rx_date": "2026-11-28",
            "age_group": "老年",
            "items": [
                ("YP-1010", 2, "早、晚餐前 30 分钟皮下注射，未开封须 2–8℃ 冷藏保存"),
                ("YP-1011", 2, "随餐口服，每次 0.5g，每日 2 次，监测空腹及餐后血糖"),
                ("YP-1014", 1, "口服，每次 5mg，每日 1 次，固定时间服药并监测血压"),
            ],
        },
    }
    preset = rx_presets[sample]
    parsed_items = []
    for drug_id, qty, sig in preset["items"]:
        detail = analytics.get_monograph_detail(drug_id)
        parsed_items.append(
            {
                "drug": detail["master"],
                "qty": qty,
                "sig": sig,
                "brief_card": _miniapp_brief_card(detail),
            }
        )
    clean_file = filename.strip()[:80]
    note = (
        f"已识别上传处方「{clean_file}」中的 {len(parsed_items)} 个药品，请勾选需要登记或咨询的品规。"
        if clean_file
        else f"已解析「{preset['hospital_name']}」处方笺中的 {len(parsed_items)} 个标准品规，请按需勾选。"
    )
    return {
        "sample": sample,
        "source_channel": "拍处方解析",
        "rx_no": preset["rx_no"],
        "hospital_name": preset["hospital_name"],
        "department": preset["department"],
        "diagnosis": preset["diagnosis"],
        "rx_date": preset["rx_date"],
        "age_group": preset["age_group"],
        "note": note,
        "items": parsed_items,
    }


@shortage_router.get("/api/miniapp/ddi-highlights")
def miniapp_ddi_highlights():
    """返回 AI 数智人药师 DDI 相互作用重点警示清单，供小程序「相互作用」快捷核查。"""
    with get_conn() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                "SELECT id, drug_a_common, drug_b_common, risk_level, detail, monograph_basis, source_hospital "
                "FROM drug_interactions ORDER BY CASE risk_level WHEN '禁用' THEN 1 WHEN '重度' THEN 2 WHEN '监测治疗' THEN 3 ELSE 4 END, id"
            )
        ]
    return {"items": rows}


def _match_drugs_in_question(question: str) -> list[dict[str, Any]]:
    q_low = question.lower()
    drugs = analytics.list_drugs()
    alias_map: list[tuple[str, str]] = [
        ("盐酸二甲双胍缓释片", "YP-1012"),
        ("二甲双胍缓释片", "YP-1012"),
        ("格华止xr", "YP-1012"),
        ("盐酸二甲双胍片0.25", "YP-1013"),
        ("盐酸二甲双胍片", "YP-1011"),
        ("二甲双胍", "YP-1011"),
        ("格华止", "YP-1011"),
        ("布洛芬混悬液", "YP-1001"),
        ("布洛芬", "YP-1001"),
        ("美林", "YP-1001"),
        ("对乙酰氨基酚", "YP-1002"),
        ("泰诺林", "YP-1002"),
        ("孟鲁司特", "YP-1003"),
        ("顺尔宁", "YP-1003"),
        ("阿奇霉素", "YP-1004"),
        ("希舒美", "YP-1004"),
        ("头孢克肟", "YP-1005"),
        ("世福素", "YP-1005"),
        ("头孢", "YP-1005"),
        ("沙丁胺醇", "YP-1006"),
        ("万托林", "YP-1006"),
        ("连花清瘟", "YP-1007"),
        ("小儿豉翘", "YP-1008"),
        ("豉翘", "YP-1008"),
        ("氨酚黄那敏", "YP-1009"),
        ("护彤", "YP-1009"),
        ("诺和灵", "YP-1010"),
        ("胰岛素", "YP-1010"),
        ("氨氯地平", "YP-1014"),
        ("络活喜", "YP-1014"),
        ("硝苯地平", "YP-1015"),
        ("拜新同", "YP-1015"),
        ("降压药", "YP-1014"),
        ("苯溴马隆", "YP-1016"),
        ("立加利仙", "YP-1016"),
        ("华法林", "YP-1017"),
        ("阿莫西林", "YP-1018"),
        ("阿莫仙", "YP-1018"),
    ]
    by_id = {d["std_drug_id"]: d for d in drugs}
    matched_ids: list[str] = []
    # 先匹配较长的药名/别名，避免“二甲双胍”误吞“二甲双胍缓释片”
    for kw, did in sorted(alias_map, key=lambda x: len(x[0]), reverse=True):
        if kw in q_low and did in by_id and did not in matched_ids:
            if did == "YP-1011" and "YP-1012" in matched_ids and "普通片" not in q_low:
                continue
            matched_ids.append(did)
    for d in drugs:
        if d["std_drug_id"] in matched_ids:
            continue
        if d["common_name"].lower() in q_low or (d.get("trade_name") and d["trade_name"].lower() in q_low):
            matched_ids.append(d["std_drug_id"])
    return [by_id[i] for i in matched_ids]


@shortage_router.post("/api/miniapp/pharmacist-ask")
def miniapp_pharmacist_ask(body: MiniappPharmacistAsk):
    """患者端 AI 数智人药师问药接口：严格基于 37 字段结构化说明书与 DDI 库即时作答。"""
    q = body.question.strip()
    detail = None
    matched_list: list[dict[str, Any]] = []

    if body.std_drug_id:
        try:
            detail = analytics.get_monograph_detail(body.std_drug_id)
        except ValueError as exc:
            raise HTTPException(404, str(exc)) from None
    else:
        matched_list = _match_drugs_in_question(q)
        if matched_list:
            detail = analytics.get_monograph_detail(matched_list[0]["std_drug_id"])

    if not body.std_drug_id and len(matched_list) >= 2 and any(
        k in q for k in ("一起", "联用", "合用", "同时", "相互作用", "冲突")
    ):
        a, b = matched_list[0], matched_list[1]
        with get_conn() as conn:
            pair_rules = [
                dict(r)
                for r in conn.execute(
                    """SELECT * FROM drug_interactions
                       WHERE (drug_a_common=? AND drug_b_common=?) OR (drug_a_common=? AND drug_b_common=?)""",
                    (a["common_name"], b["common_name"], b["common_name"], a["common_name"]),
                )
            ]
        name_a = f"{a['trade_name']}·{a['common_name']}" if a.get("trade_name") else a["common_name"]
        name_b = f"{b['trade_name']}·{b['common_name']}" if b.get("trade_name") else b["common_name"]
        if pair_rules:
            rule = pair_rules[0]
            sections = [
                {"title": f"相互作用分级：{rule['risk_level']}", "content": rule["detail"]},
                {
                    "title": "安全建议",
                    "content": "请勿自行合并使用。若正在同时使用上述药品，请先联系开方医师或医院药师复核用药方案。",
                },
            ]
            citations = [f"{rule['monograph_basis']}（{rule['source_hospital']}）"]
        else:
            det_a = analytics.get_monograph_detail(a["std_drug_id"])
            det_b = analytics.get_monograph_detail(b["std_drug_id"])
            fmap_a = {f["key"]: f["value"] for f in det_a["fields_37"]}
            fmap_b = {f["key"]: f["value"] for f in det_b["fields_37"]}
            sections = [
                {
                    "title": "核查结论",
                    "content": f"经核查 AI 数智人药师 DDI 库，暂未检出「{name_a}」与「{name_b}」的禁忌级相互作用；若均由医师针对本次病情开具，一般可在医师指导下错开时段服用。",
                },
                {
                    "title": "联用注意要点",
                    "content": f"1）{a['common_name']}：{fmap_a.get('warnings') or fmap_a.get('precaution') or '请遵医嘱按剂量使用。'}\n2）{b['common_name']}：{fmap_b.get('warnings') or fmap_b.get('precaution') or '请按疗程规范使用。'}",
                },
            ]
            citations = [
                f"《{a['common_name']}》说明书（修订 {a['amend_date']}）",
                f"《{b['common_name']}》说明书（修订 {b['amend_date']}）",
            ]
        return {
            "answer": "\n".join(f"{s['title']}：{s['content']}" for s in sections),
            "sections": sections,
            "drug": a,
            "citations": citations,
            "ddi_alerts": pair_rules,
            "followups": [
                f"{a['common_name']}常规用法用量是什么？",
                f"{b['common_name']}有哪些注意事项？",
                "服用抗菌药期间可以喝酒吗？",
            ],
        }

    if not detail:
        sections = [
            {
                "title": "先选定具体药品，回答更准确",
                "content": "不同厂家、剂型和规格的用法用量差别较大。您可以点击上方「药盒识别」「处方识别」「条码识别」或「药品查询」选定药品，我再对照 37 字段官方说明书为您逐项解答。",
            }
        ]
        return {
            "answer": sections[0]["content"],
            "sections": sections,
            "drug": None,
            "citations": ["AI 数智人药师知识库 v3.1.26（当前已接入 22 个试点常用标准品规）"],
            "ddi_alerts": [],
            "followups": [
                "服用头孢克肟颗粒后可以喝酒吗？",
                "盐酸二甲双胍缓释片饭前吃还是饭后吃？",
                "降压药应该早上吃还是晚上吃？",
            ],
        }

    m = detail["master"]
    fmap = {f["key"]: f["value"] for f in detail["fields_37"]}
    ddi_rules = detail.get("ddi_rules") or []
    drug_label = f"{m['trade_name']} · {m['common_name']}" if m.get("trade_name") else m["common_name"]
    amend = m["amend_date"]

    sections: list[dict[str, str]] = []
    citations: list[str] = []

    if any(k in q for k in ("酒", "饮酒", "啤酒", "白酒", "酒精")):
        warn_txt = fmap.get("warnings") or fmap.get("precaution") or ""
        if "头孢" in m["common_name"]:
            sections.append(
                {
                    "title": "不建议饮酒",
                    "content": f"服用「{drug_label}」等头孢类抗菌药期间及停药后至少 7 天内应避免饮酒及含酒精饮品/食品，以防双硫仑样反应或加重肝肾与胃肠负担。",
                }
            )
        else:
            sections.append(
                {
                    "title": "用药期间避免饮酒",
                    "content": f"使用「{drug_label}」期间建议戒酒，避免酒精影响药效、加重胃肠道刺激、低血糖或肝肾损伤风险。",
                }
            )
        if warn_txt:
            sections.append({"title": "说明书注意事项", "content": warn_txt})
        citations.append(f"《{m['common_name']}》说明书 · 注意事项与警示语（修订 {amend}）")
    elif any(k in q for k in ("忘记", "漏服", "漏吃", "漏打", "忘了")):
        if m["storage_mode"] == "cold_chain" or "注射" in m["dose_form"]:
            tip = "若不慎漏打胰岛素，切勿在下次加倍补打，以免诱发严重低血糖。请先测指尖血糖，并按开方医师或药师制定的补救方案处理。"
        else:
            tip = "想起时若距离下一次正常服药时间还较远，可按常规单次剂量补服；若已临近下一次服药时间，请直接跳过漏服的这一次，切勿一次服用双倍剂量。"
        sections.append({"title": "漏服处理原则", "content": tip})
        if fmap.get("dosage"):
            sections.append({"title": "常规用法用量参考", "content": fmap["dosage"]})
        if fmap.get("overUse"):
            sections.append({"title": "过量提醒", "content": fmap["overUse"]})
        citations.append(f"《{m['common_name']}》说明书 · 用法用量与药物过量（修订 {amend}）")
    elif any(k in q for k in ("适应症", "病症", "治什么", "治疗", "主治", "高血压", "发烧", "退热")):
        sections.append(
            {
                "title": detail["display_indication_label"],
                "content": fmap.get("indication") or "请以药品包装内说明书适应症栏目为准。",
            }
        )
        if fmap.get("contraindication"):
            sections.append({"title": "禁忌提醒", "content": fmap["contraindication"]})
        citations.append(f"《{m['common_name']}》说明书 · {detail['display_indication_label']}（修订 {amend}）")
    elif any(k in q for k in ("用法", "用量", "怎么吃", "怎么用", "饭前", "饭后", "早上", "晚上", "多久", "剂量")):
        sections.append(
            {
                "title": "常规用法用量",
                "content": fmap.get("dosage") or "请遵医嘱按药品说明书规格服用。",
            }
        )
        tips = []
        if m["release_type"] == "缓控释制剂":
            tips.append("本品为缓控释制剂，须整片吞服，切勿掰开、压碎或咀嚼。")
        if "氨氯地平" in m["common_name"] or "硝苯地平" in m["common_name"]:
            tips.append("长效降压药建议每日固定时间服药，一般多在晨起服用；若夜间血压偏高需调整时间，请先咨询医师。")
        if "二甲双胍" in m["common_name"]:
            tips.append("建议随餐或餐后立即服用，可明显减少恶心、腹泻等胃肠道不适。")
        if m["storage_mode"] == "cold_chain":
            tips.append(f"储存要求：{fmap.get('storage') or m['storage_note']}。")
        if fmap.get("warnings"):
            tips.append(fmap["warnings"])
        if tips:
            sections.append({"title": "药师服用要点", "content": " ".join(tips)})
        citations.append(f"《{m['common_name']}》说明书 · 用法用量（修订 {amend}）")
    elif any(k in q for k in ("不良反应", "副作用", "拉肚子", "头晕", "过敏")):
        sections.append(
            {
                "title": "常见不良反应",
                "content": fmap.get("adverseReaction") or "请参考说明书不良反应栏目；如出现皮疹、呼吸困难等过敏表现请立即停药就医。",
            }
        )
        if fmap.get("precaution"):
            sections.append({"title": "监护提示", "content": fmap["precaution"]})
        citations.append(f"《{m['common_name']}》说明书 · 不良反应（修订 {amend}）")
    elif any(k in q for k in ("保存", "储存", "冷藏", "冷链", "冰箱", "开封", "过期", "效期")):
        sections.append(
            {
                "title": "贮藏与效期标准",
                "content": f"{fmap.get('storage') or m['storage_note']}。{('有效期：' + fmap['expireDate']) if fmap.get('expireDate') else ''}",
            }
        )
        if m["storage_mode"] == "cold_chain":
            sections.append(
                {
                    "title": "冷链核查红线",
                    "content": "未开封须全程 2–8℃ 冷藏，严禁冷冻；若发现药液结冰、絮状物或变色，严禁继续注射。",
                }
            )
        citations.append(f"《{m['common_name']}》说明书 · 贮藏（修订 {amend}）")
    elif any(k in q for k in ("儿童", "小孩", "宝宝", "孕妇", "哺乳", "老人", "老年")):
        pop_blocks = []
        if any(k in q for k in ("儿童", "小孩", "宝宝")):
            pop_blocks.append(("儿童用药", fmap.get("warningsChildren") or detail["population_fallback_note"] or "请遵儿科医师按体重核定剂量。"))
        if any(k in q for k in ("孕妇", "哺乳")):
            pop_blocks.append(("孕妇及哺乳期用药", fmap.get("warningsPregnancy") or "使用前请由产科医师及药师权衡获益与风险。"))
        if any(k in q for k in ("老人", "老年")):
            pop_blocks.append(("老年用药", fmap.get("warningsOlder") or "老年患者请结合肝肾功能及合并用药遵医嘱调整。"))
        for title, content in pop_blocks:
            sections.append({"title": title, "content": content})
        citations.append(f"《{m['common_name']}》说明书 · 特殊人群用药（修订 {amend}）")
    elif any(k in q for k in ("相互作用", "一起吃", "联用", "冲突", "禁忌", "注意")):
        if ddi_rules:
            ddi_lines = [
                f"【{r['risk_level']}】与 {r['drug_b_common'] if r['drug_a_common'] == m['common_name'] else r['drug_a_common']}：{r['detail']}"
                for r in ddi_rules
            ]
            sections.append({"title": "重点相互作用警示（DDI 库）", "content": "\n".join(ddi_lines)})
        if fmap.get("interaction"):
            sections.append({"title": "说明书相互作用", "content": fmap["interaction"]})
        if fmap.get("contraindication"):
            sections.append({"title": "禁忌", "content": fmap["contraindication"]})
        citations.append(f"《{m['common_name']}》说明书 · 相互作用与禁忌（修订 {amend}）")
    else:
        sections.append({"title": detail["display_indication_label"], "content": fmap.get("indication") or "—"})
        sections.append({"title": "常规用法用量", "content": fmap.get("dosage") or "—"})
        if fmap.get("warnings") or fmap.get("contraindication"):
            sections.append({"title": "重点警示与禁忌", "content": fmap.get("warnings") or fmap.get("contraindication")})
        citations.append(f"《{m['common_name']}》37 字段结构化说明书（修订 {amend}）")

    return {
        "answer": "\n".join(f"{s['title']}：{s['content']}" for s in sections),
        "sections": sections,
        "drug": m,
        "citations": citations,
        "ddi_alerts": ddi_rules,
        "followups": [
            "该药适用于哪些病症？",
            "该药常规的用法用量？",
            "忘记用药怎么办？",
        ],
    }


def _patient_receipt(row: dict) -> dict:
    fields = (
        "id",
        "request_no",
        "std_org_id",
        "dept_name",
        "lead_org_name",
        "std_drug_id",
        "common_name",
        "trade_name",
        "pkg_spec",
        "image_url",
        "requested_qty",
        "requested_unit",
        "source_channel",
        "created_at",
        "submitted_at",
        "status",
        "resolution_note",
        "pickup_method",
        "delivery_address",
        "evidence_files",
        "workflow_stage",
        "workflow_timeline",
    )
    out = {key: row.get(key, "") for key in fields}
    if not isinstance(out.get("evidence_files"), list):
        out["evidence_files"] = []
    if not isinstance(out.get("workflow_timeline"), list):
        out["workflow_timeline"] = []
    return out


_EVIDENCE_EXT_MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}


def _evidence_dir() -> Path:
    d = DATA_DIR / "miniapp_evidence"
    d.mkdir(parents=True, exist_ok=True, mode=0o700)
    return d


@shortage_router.get("/api/miniapp/evidence/demo/{sample_kind}")
def miniapp_demo_evidence_svg(sample_kind: Literal["rx", "diagnosis", "record"]):
    meta = {
        "rx": ("湖北省医疗机构门诊处方笺（演示凭证）", "临床诊断：急性上呼吸道感染 / 发热", "Rp: 1. 布洛芬混悬液 100mL:2g ×1瓶  2. 磷酸奥司他韦颗粒 ×1盒", "开具医师：张** · 审核药师复核依据"),
        "diagnosis": ("门诊疾病诊断证明书（演示凭证）", "初步诊断：2型糖尿病 · 社区慢病长期续方", "诊疗意见：建议规律使用二甲双胍片 0.5g bid，随访空腹血糖", "主治医师：王** · 医疗机构诊断专用章"),
        "record": ("门急诊电子病历摘要（演示凭证）", "主诉：反复咳嗽喘息 5 天，夜间加重", "现病史及处方计划：拟加用孟鲁司特钠咀嚼片 4mg qn，需医共体调配", "接诊科室：儿科/全科门诊 · 演示脱敏样本"),
    }[sample_kind]
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="520" height="320" viewBox="0 0 520 320">
      <rect width="520" height="320" rx="16" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>
      <rect x="0" y="0" width="520" height="54" rx="16" fill="#1d4ed8"/>
      <text x="24" y="34" fill="#ffffff" font-size="17" font-weight="600" font-family="PingFang SC, sans-serif">{meta[0]}</text>
      <rect x="24" y="76" width="472" height="56" rx="10" fill="#ffffff" stroke="#e2e8f0"/>
      <text x="40" y="109" fill="#0f172a" font-size="14" font-weight="600" font-family="PingFang SC, sans-serif">{meta[1]}</text>
      <rect x="24" y="148" width="472" height="84" rx="10" fill="#ffffff" stroke="#e2e8f0"/>
      <text x="40" y="182" fill="#1e293b" font-size="13.5" font-family="PingFang SC, sans-serif">{meta[2]}</text>
      <text x="40" y="212" fill="#64748b" font-size="12" font-family="PingFang SC, sans-serif">患者已脱敏 · 仅供中心药房审核缺药需求依据核验</text>
      <text x="24" y="284" fill="#475569" font-size="12.5" font-family="PingFang SC, sans-serif">{meta[3]}</text>
      <circle cx="448" cy="264" r="28" fill="none" stroke="#dc2626" stroke-width="2" stroke-dasharray="4 3" opacity="0.65"/>
      <text x="448" y="269" text-anchor="middle" fill="#dc2626" font-size="11" font-weight="600" opacity="0.8">审方凭证</text>
    </svg>"""
    return Response(content=svg.encode("utf-8"), media_type="image/svg+xml")


@shortage_router.post("/api/miniapp/evidence", status_code=201)
async def upload_miniapp_evidence(
    file: UploadFile = File(...),
    kind: Literal["处方单", "医生诊断", "病历资料"] = Form(default="处方单"),
    owner: str = Depends(patient_owner),
):
    raw_name = Path(file.filename or "evidence.png").name
    ext = Path(raw_name).suffix.lower()
    if ext not in _EVIDENCE_EXT_MIME:
        raise HTTPException(422, "仅支持上传 PNG / JPG / WEBP 图片作为审核依据。")
    content = await file.read()
    if not content:
        raise HTTPException(422, "上传文件为空。")
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(413, "单张审核凭证图片不能超过 5MB。")
    file_id = f"{owner[:12]}_{uuid4().hex[:12]}{ext}"
    target = _evidence_dir() / file_id
    target.write_bytes(content)
    return {
        "item": {
            "id": file_id,
            "kind": kind,
            "name": raw_name[:80],
            "url": f"/api/miniapp/evidence/{file_id}",
        }
    }


@shortage_router.get("/api/miniapp/evidence/{file_id}")
def get_miniapp_evidence(file_id: str, owner: str = Depends(patient_owner)):
    if not re.fullmatch(r"[a-f0-9]{12}_[a-f0-9]{12}\.(png|jpg|jpeg|webp)", file_id):
        raise HTTPException(404, "凭证图片不存在。")
    if not file_id.startswith(f"{owner[:12]}_"):
        raise HTTPException(403, "仅可查看本会话上传的审核凭证。")
    target = _evidence_dir() / file_id
    if not target.is_file():
        raise HTTPException(404, "凭证图片不存在。")
    return FileResponse(target, media_type=_EVIDENCE_EXT_MIME.get(target.suffix.lower(), "application/octet-stream"))


@shortage_router.get("/api/miniapp/shortages")
def patient_progress(org_id: str, owner: str = Depends(patient_owner)):
    try:
        rows = analytics.list_patient_shortages(org_id, owner_hash=owner)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"items": [_patient_receipt(row) for row in rows]}


@shortage_router.post("/api/miniapp/shortages", status_code=201)
def submit_patient_shortage(body: PatientShortageCreate, owner: str = Depends(patient_owner)):
    try:
        created = analytics.create_patient_shortage(
            std_org_id=body.std_org_id,
            std_drug_id=body.std_drug_id,
            patient_alias=body.patient_alias,
            age_group=body.age_group,
            source_channel=body.source_channel,
            requested_qty=body.requested_qty,
            expected_date=body.expected_date,
            contact_phone=body.contact_phone.get_secret_value(),
            pickup_method=body.pickup_method,
            delivery_address=body.delivery_address,
            evidence_files=[e.model_dump() for e in body.evidence_files],
            owner_hash=owner,
            client_request_id=str(body.client_request_id) if body.client_request_id else "",
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return {"item": _patient_receipt(created)}


@shortage_router.post("/api/miniapp/shortages/{req_id}/simulate-stage")
def simulate_miniapp_shortage_stage(
    req_id: str,
    body: SimulateShortageStageRequest,
    owner: str = Depends(patient_owner),
):
    try:
        updated = analytics.simulate_patient_shortage_stage(
            req_id,
            owner_hash=owner,
            stage=body.stage,
            custom_note=body.custom_note,
        )
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from None
    return {"item": _patient_receipt(updated)}


@shortage_router.get("/api/shortages/{req_id}/contact")
def patient_callback_number(req_id: str, actor_ctx: dict[str, Any] = Depends(current_actor_ctx)):
    if actor_ctx["portal_type"] != "hospital" or actor_ctx["role_id"] != "hospital_pharmacist":
        raise HTTPException(403, "仅牵头医院审批药师或登记医院发药药师可查看回电号码。")
    require_permission(actor_ctx, "approve_shortage", category="shortage", action="查看回电号码", target=req_id)
    _, review_orgs = analytics.resolve_shortage_review_orgs(str(actor_ctx["scope"]))
    allowed_org_ids = [o["std_org_id"] for o in review_orgs]
    marks = ",".join("?" for _ in allowed_org_ids)
    with get_conn() as conn:
        row = conn.execute(
            f"""SELECT c.phone FROM patient_shortage_requests r
                LEFT JOIN patient_shortage_contacts c ON c.request_id=r.id
                WHERE r.id=? AND r.std_org_id IN ({marks})""",
            (req_id, *allowed_org_ids),
        ).fetchone()
        if not row:
            raise HTTPException(404, "本院及所属审批范围内没有这笔登记。")
        ops_service.record_audit_log(
            connection=conn,
            actor_ctx=actor_ctx,
            category="shortage",
            action="查看回电号码",
            target=req_id,
        )
        return {"phone": row["phone"]}


@shortage_router.patch("/api/shortages/{req_id}")
def resolve_patient_shortage(
    req_id: str,
    body: ShortageUpdate,
    scope: str | None = None,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    target_scope = staff_scope(str(actor_ctx["scope"]), scope)
    require_permission(
        actor_ctx,
        "approve_shortage",
        category="shortage",
        action="核查与批准缺药处置",
        target=req_id,
    )
    try:
        updated = analytics.update_patient_shortage(
            req_id,
            scope=target_scope,
            verify_type=body.verify_type,
            status=body.status,
            resolution_note=body.resolution_note,
            alternative_drug_id=body.alternative_drug_id,
            pharmacist_reviewed=body.pharmacist_reviewed,
            actor_ctx=actor_ctx,
        )
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from None
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from None
    return {"item": updated}


@shortage_router.post("/api/surplus", status_code=201)
def create_surplus_report(
    body: SurplusReportCreate,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """医院内部登记云药房 2.4 余缺药品（同时支持短缺=2 与积压余量=1）。"""
    target_scope = staff_scope(str(actor_ctx["scope"]), body.std_org_id)
    if target_scope == PROVINCE_SCOPE or target_scope.startswith("YGT_"):
        raise HTTPException(422, "余缺登记须指定具体医疗机构。")
    doc_label = analytics.SURPLUS_DOC_TYPES.get(body.document_type, body.document_type)
    require_permission(
        actor_ctx,
        "approve_shortage",
        category="shortage",
        action=f"登记院内余缺（{doc_label}）",
        target=f"{target_scope} · {body.std_drug_id}",
    )
    try:
        created = analytics.create_surplus_report(
            std_org_id=target_scope,
            std_drug_id=body.std_drug_id,
            document_type=body.document_type,
            report_quantity=body.report_quantity,
            batch_no=body.batch_no,
            expire_date=body.expire_date,
            contact_person=body.contact_person,
            contact_phone=body.contact_phone,
            state=body.state,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    ops_service.record_audit_log(
        actor_ctx=actor_ctx,
        category="shortage",
        action=f"登记院内余缺（{doc_label}）",
        target=f"{created.get('apply_no') or created['id']} · {created.get('common_name') or ''}".strip(" ·"),
        result="success",
        detail={
            "scope": target_scope,
            "document_type": body.document_type,
            "report_quantity": body.report_quantity,
            "state": created.get("state"),
        },
    )
    return {"item": created}


@shortage_router.patch("/api/surplus/{surplus_id}")
def update_surplus_state(
    surplus_id: str,
    body: SurplusStateUpdate,
    scope: str | None = None,
    actor_ctx: dict[str, Any] = Depends(current_actor_ctx),
):
    """更新医院内部余缺登记单状态（上报、撤单、办结等）。"""
    target_scope = staff_scope(str(actor_ctx["scope"]), scope)
    require_permission(
        actor_ctx,
        "approve_shortage",
        category="shortage",
        action="更新余缺登记状态",
        target=surplus_id,
    )
    try:
        updated = analytics.update_surplus_report_state(
            surplus_id,
            scope=target_scope,
            state=body.state,
        )
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    ops_service.record_audit_log(
        actor_ctx=actor_ctx,
        category="shortage",
        action="更新余缺登记状态",
        target=f"{updated.get('apply_no') or surplus_id} · {updated.get('common_name') or ''}".strip(" ·"),
        result="success",
        detail={
            "scope": target_scope,
            "state": body.state,
            "state_label": updated.get("state_label"),
        },
    )
    return {"item": updated}
