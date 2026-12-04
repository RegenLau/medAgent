"""运营后台核心服务：账号与 RBAC 权限、技能生命周期与工具授权、模型算力配置及安全审计留痕。"""

from __future__ import annotations

import json
import re
import socket
import time
from contextlib import nullcontext
from datetime import datetime
from sqlite3 import Connection
from typing import Any
from urllib.parse import urlsplit
from uuid import uuid4

from .config import (
    COMMISSION_ADMIN_SCOPES,
    COMMISSION_ADMIN_SCOPE_MAP,
    DEFAULT_REASONING_EFFORT,
    MODEL_CATALOG,
    PROVINCE_NAME,
    PROVINCE_SCOPE,
    REASONING_EFFORT_OPTIONS,
    ROOT,
    SKILLS_DIR,
    VALID_REASONING_EFFORTS,
    clear_local_llm_secret,
    get_llm_settings,
    is_commission_scope,
    write_local_llm_secret,
)
from .db import get_conn


def _get_office_status() -> dict[str, Any]:
    from . import office_service

    return office_service.get_office_status()

SKILL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,38}$")
USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,32}$")

ALL_PERMISSIONS: tuple[dict[str, str], ...] = (
    {
        "key": "view_overview",
        "label": "查看供需全景与库存",
        "group": "业务查看",
        "description": "查看权限范围内的供需全景、缺药明细、库存效期与药品说明书。",
    },
    {
        "key": "approve_shortage",
        "label": "缺药核查与批准处置",
        "group": "临床处置",
        "description": "核实患者缺药登记、选择备选参考或意向调出方并更新处置结果。",
    },
    {
        "key": "use_agent",
        "label": "调用药事智能体问数",
        "group": "智能体使用",
        "description": "发起药事智能体多轮问数并调用已授权的只读药学技能。",
    },
    {
        "key": "generate_report",
        "label": "生成与导出 Word 报告",
        "group": "智能体使用",
        "description": "触发月度供需报告编制并将智能体专题结论导出为 Word 文档。",
    },
    {
        "key": "manage_accounts",
        "label": "管理账号、角色与机构",
        "group": "平台治理",
        "description": "维护运营账号、调整角色权限矩阵、启停账号与编辑机构三源映射。",
    },
    {
        "key": "manage_skills",
        "label": "管理技能与模型算力",
        "group": "平台治理",
        "description": "编辑或新建药事技能、配置绑定工具、维护模型密钥与切换推理算力端点。",
    },
    {
        "key": "view_audit_log",
        "label": "查看安全审计与拦截日志",
        "group": "平台治理",
        "description": "检索账号变更、技能发布、缺药审批、智能体调用与越权拦截留痕。",
    },
)
VALID_PERMISSION_KEYS: frozenset[str] = frozenset(p["key"] for p in ALL_PERMISSIONS)

MCP_TOOL_CATALOG: tuple[dict[str, str], ...] = (
    {
        "id": "query_catalog_governance",
        "label": "核查目录清洗与数字人标注",
        "access": "只读 · 数据治理底座",
        "description": "检索医疗机构原始药品目录经 AI 数字人知识库清洗、异常纠偏与标签标注进展。",
    },
    {
        "id": "query_prescription_audit_sample",
        "label": "双轨处方抽查与审方探查",
        "access": "只读 · 说明书 + 省规则库",
        "description": "按药品说明书和湖北省自定义规则库双轨抽查医共体处方，汇总全省合格率及区域初审放行与省标复核的规则差异。",
    },
    {
        "id": "query_provincial_audit_rules",
        "label": "检索湖北省自定义审方规则库（第一批）",
        "access": "只读 · 43种重点监控药品 / 257条细则",
        "description": "按药品通用名、规则类型（适应症/用量/疗程/禁忌证/相互作用/溶媒/皮试等）或弹框类型检索省卫健委官方审方口径与参考依据。",
    },
    {
        "id": "query_syndrome_warning",
        "label": "监测五大症候群药品预警",
        "access": "只读 · 按省市县权限隔离",
        "description": "聚焦退烧药、抗病毒药、止泻药等必需对症用药异动研判五大症候群预警，并对照基层处方诊断做辅助核验。",
    },
    {
        "id": "query_delivery_performance",
        "label": "核查配送企业履约与招采时效",
        "access": "只读 · 按省市县权限隔离",
        "description": "统计医疗机构采购计划与配送企业完成率、配送时效、市州横向对比及近三月纵向走势。",
    },
    {
        "id": "query_essential_drug_analysis",
        "label": "分析国家基本药物配备使用",
        "access": "只读 · 按医院级别对标考核",
        "description": "统计基本药物目录配备率、处方量占比、使用金额占比及各级医院达标情况。",
    },
    {
        "id": "query_usage_anomaly",
        "label": "监测说明书分类用量异动",
        "access": "只读 · 结合说明书药理分类",
        "description": "按说明书药理大类计算当月/当季用量同比与环比异动、单品飙升告警及下月趋势预测。",
    },
    {
        "id": "query_supply_shortage",
        "label": "查询缺药登记台账",
        "access": "只读 · 按机构范围隔离",
        "description": "读取患者缺药登记统计、核实分类、机构分布与近三月趋势。",
    },
    {
        "id": "query_inventory_forecast",
        "label": "测算库存与 14 天备药",
        "access": "只读 · 按机构范围隔离",
        "description": "测算当前库存可撑天数、临期批次、14 天备药量与跨院余缺撮合。",
    },
    {
        "id": "query_prescription_demand",
        "label": "汇总脱敏处方消耗",
        "access": "只读 · 身份证单向脱敏",
        "description": "统计脱敏门急诊处方消耗结构、诊断相关趋势与重点人群占比。",
    },
    {
        "id": "lookup_drug_monograph",
        "label": "检索说明书与 DDI",
        "access": "只读 · 药学知识库",
        "description": "检索结构化说明书、DDI 相互作用与临床替代安全红线。",
    },
    {
        "id": "get_locked_monthly_facts",
        "label": "读取月度锁定快照",
        "access": "只读 · 月报数字白名单",
        "description": "专用于月度供需报告编制，锁定全量脱敏统计快照防止幻觉。",
    },
)
VALID_MCP_TOOLS: frozenset[str] = frozenset(t["id"] for t in MCP_TOOL_CATALOG)
VALID_PORTALS: frozenset[str] = frozenset(("commission", "hospital"))

RUNTIME_PRESETS: tuple[dict[str, str], ...] = (
    {
        "id": "deepseek-cloud",
        "label": "DeepSeek 官方接口（当前演示默认）",
        "base_url": "https://api.deepseek.com/anthropic",
        "model": "deepseek-flash",
        "note": "适合外网演示环境，优先读取运营后台本机密钥，未配置时回退 .env 中的 DEEPSEEK_API_KEY。",
    },
    {
        "id": "hubei-local-example",
        "label": "省大数据中心本地算力（政务内网示例）",
        "base_url": "http://10.42.88.12:8000/anthropic",
        "model": "deepseek-r1-32b-hubei",
        "note": "切入省内私有推理集群时使用，无需修改业务代码。",
    },
)

BUILTIN_ROLES: tuple[dict[str, Any], ...] = (
    {
        "role_id": "platform_admin",
        "role_name": "平台运营管理员",
        "portal_type": "admin",
        "description": "省大数据中心系统与安全运维，负责账号权限、技能发布、算力切换与合规审计。",
        "permissions": [p["key"] for p in ALL_PERMISSIONS],
    },
    {
        "role_id": "province_regulator",
        "role_name": "省级药政监管员",
        "portal_type": "commission",
        "description": "省卫健委药政处业务人员，查看全省配送履约、用量异动监测、智能体研判与定期报告编制。",
        "permissions": [
            "view_overview",
            "approve_shortage",
            "use_agent",
            "generate_report",
            "view_audit_log",
        ],
    },
    {
        "role_id": "city_regulator",
        "role_name": "市州卫健委药政员",
        "portal_type": "commission",
        "description": "市州卫健委药政科业务人员，查看本市州辖区配送履约、用量同环比异动监测与专题报告生成。",
        "permissions": [
            "view_overview",
            "use_agent",
            "generate_report",
        ],
    },
    {
        "role_id": "county_regulator",
        "role_name": "区县卫健局药政员",
        "portal_type": "commission",
        "description": "区县卫健局药政股业务人员，查看本区县医疗机构配送履约、缺药进展与用量异动监测。",
        "permissions": [
            "view_overview",
            "use_agent",
            "generate_report",
        ],
    },
    {
        "role_id": "ygt_manager",
        "role_name": "医共体药学管理员",
        "portal_type": "commission",
        "description": "医共体牵头院药学负责人，查看本医共体成员院供需、统筹余缺调剂与专题分析。",
        "permissions": [
            "view_overview",
            "approve_shortage",
            "use_agent",
            "generate_report",
        ],
    },
    {
        "role_id": "hospital_pharmacist",
        "role_name": "医院审批药师",
        "portal_type": "hospital",
        "description": "试点医院药剂科值班与审批药师，处理本院患者缺药登记、备药预警与智能体核查。",
        "permissions": [
            "view_overview",
            "approve_shortage",
            "use_agent",
            "generate_report",
        ],
    },
    {
        "role_id": "hospital_viewer",
        "role_name": "院内只读观察员",
        "portal_type": "hospital",
        "description": "实习药师或科室只读角色，仅可查看本院库存与说明书，禁止审批缺药和导出报告。",
        "permissions": [
            "view_overview",
        ],
    },
)

BUILTIN_ACCOUNTS: tuple[dict[str, str], ...] = (
    {
        "account_id": "acc_admin_ops",
        "username": "ops.admin",
        "display_name": "周明（平台运营管理员）",
        "role_id": "platform_admin",
        "scope_id": PROVINCE_SCOPE,
        "org_label": "湖北省大数据中心 · 药事平台运维组",
        "phone": "027-87576100",
        "status": "active",
        "last_login_at": "2026-11-28T16:40:00+08:00",
    },
    {
        "account_id": "acc_prov_director",
        "username": "wjw.chen",
        "display_name": "陈处长（省卫健委药政处）",
        "role_id": "province_regulator",
        "scope_id": PROVINCE_SCOPE,
        "org_label": PROVINCE_NAME,
        "phone": "027-87576312",
        "status": "active",
        "last_login_at": "2026-11-28T15:18:00+08:00",
    },
    {
        "account_id": "acc_city_xn",
        "username": "wjw.xn.liu",
        "display_name": "刘科长（咸宁市卫健委药政科）",
        "role_id": "city_regulator",
        "scope_id": "CITY_4212",
        "org_label": "咸宁市卫健委",
        "phone": "0715-8126301",
        "status": "active",
        "last_login_at": "2026-11-28T14:52:00+08:00",
    },
    {
        "account_id": "acc_city_es",
        "username": "wjw.es.wu",
        "display_name": "吴科长（恩施州卫健委药政科）",
        "role_id": "city_regulator",
        "scope_id": "CITY_4228",
        "org_label": "恩施州卫健委",
        "phone": "0718-8222618",
        "status": "active",
        "last_login_at": "2026-11-28T14:35:00+08:00",
    },
    {
        "account_id": "acc_county_tc",
        "username": "wjj.tc.huang",
        "display_name": "黄股长（通城县卫健局药政股）",
        "role_id": "county_regulator",
        "scope_id": "COUNTY_421222",
        "org_label": "通城县卫健局",
        "phone": "0715-4328106",
        "status": "active",
        "last_login_at": "2026-11-28T13:18:00+08:00",
    },
    {
        "account_id": "acc_county_hf",
        "username": "wjj.hf.tang",
        "display_name": "唐股长（鹤峰县卫健局药政股）",
        "role_id": "county_regulator",
        "scope_id": "COUNTY_422828",
        "org_label": "鹤峰县卫健局",
        "phone": "0718-5286109",
        "status": "active",
        "last_login_at": "2026-11-28T12:40:00+08:00",
    },
    {
        "account_id": "acc_ygt_hf",
        "username": "ygt.hf.xiang",
        "display_name": "向主任（鹤峰医共体药学统筹）",
        "role_id": "ygt_manager",
        "scope_id": "YGT_HF",
        "org_label": "鹤峰县人民医院医共体",
        "phone": "0718-5282120",
        "status": "active",
        "last_login_at": "2026-11-28T14:05:00+08:00",
    },
    {
        "account_id": "acc_ygt_tc",
        "username": "ygt.tc.zhang",
        "display_name": "张明远（通城医共体药学统筹）",
        "role_id": "ygt_manager",
        "scope_id": "YGT_TC",
        "org_label": "通城县人民医院医共体",
        "phone": "0715-4322120",
        "status": "active",
        "last_login_at": "2026-11-28T11:22:00+08:00",
    },
    {
        "account_id": "acc_hf_lead_pharm",
        "username": "hf.pharm.wang",
        "display_name": "王药师（鹤峰中心医院）",
        "role_id": "hospital_pharmacist",
        "scope_id": "hf_lead",
        "org_label": "鹤峰中心医院",
        "phone": "0718-5282188",
        "status": "active",
        "last_login_at": "2026-11-28T16:12:00+08:00",
    },
    {
        "account_id": "acc_hf_lead_viewer",
        "username": "hf.viewer.lin",
        "display_name": "林实习（鹤峰只读观察员）",
        "role_id": "hospital_viewer",
        "scope_id": "hf_lead",
        "org_label": "鹤峰中心医院",
        "phone": "0718-5282199",
        "status": "active",
        "last_login_at": "2026-11-28T09:45:00+08:00",
    },
    {
        "account_id": "acc_hf_rm_pharm",
        "username": "hfrm.pharm.tian",
        "display_name": "田药师（容美镇卫生院）",
        "role_id": "hospital_pharmacist",
        "scope_id": "hf_rm",
        "org_label": "鹤峰县容美镇中心卫生院",
        "phone": "0718-5283102",
        "status": "active",
        "last_login_at": "2026-11-28T13:30:00+08:00",
    },
    {
        "account_id": "acc_tc_js_pharm",
        "username": "tcjs.pharm.chen",
        "display_name": "陈志强（隽水镇社区中心）",
        "role_id": "hospital_pharmacist",
        "scope_id": "tc_js",
        "org_label": "通城县隽水镇社区卫生服务中心",
        "phone": "0715-4323108",
        "status": "active",
        "last_login_at": "2026-11-28T10:50:00+08:00",
    },
)

BUILTIN_SKILLS_META: tuple[dict[str, Any], ...] = (
    {
        "skill_id": "catalog-governance-check",
        "name": "数据治理 · 目录清洗标注",
        "category": "report",
        "description": "依据数字人药师权威知识库，核查医疗机构药品目录清洗率、异常项对照及自动标注覆盖情况。",
        "prompt_template": "核查本期医共体医疗机构药品目录数据治理情况，列出各院清洗率、典型脏数据对照与待复核项。",
        "allowed_portals": ["commission"],
        "allowed_tools": [
            "query_catalog_governance",
        ],
        "required_tool": "query_catalog_governance",
        "sort_order": 2,
        "version": "v1.0",
    },
    {
        "skill_id": "prescription-audit-check",
        "name": "处方双轨抽查与审方探查",
        "category": "report",
        "description": "结合药品说明书与湖北省自定义审核规则库，开展省级处方抽查汇总并核查区域初审放行与省标复核的规则差异。",
        "prompt_template": "结合药品说明书与湖北省自定义审核规则库，汇总本期省级处方抽查合格率、不合理大类及区域初审放行与省标复核的规则差异。",
        "allowed_portals": ["commission"],
        "allowed_tools": [
            "query_prescription_audit_sample",
            "query_provincial_audit_rules",
            "lookup_drug_monograph",
        ],
        "required_tool": "query_prescription_audit_sample",
        "sort_order": 4,
        "version": "v1.0",
    },
    {
        "skill_id": "syndrome-warning-report",
        "name": "五大症候群预警报告",
        "category": "report",
        "description": "聚焦退烧药、抗病毒药、止泻药等必需对症用药异动监测五大法定症候群走势，并用基层处方诊断做辅助核验。",
        "prompt_template": "聚焦退烧药、抗病毒药、止泻药等适应症用药异动编制本期五大症候群预警报告，列出各症候群等级、三类对症用药走势、基层诊断辅助核验、区域分化与下月预测。",
        "allowed_portals": ["commission"],
        "allowed_tools": [
            "query_syndrome_warning",
            "lookup_drug_monograph",
        ],
        "required_tool": "query_syndrome_warning",
        "sort_order": 6,
        "version": "v1.1",
    },
    {
        "skill_id": "delivery-performance-report",
        "name": "配送企业监管分析报告",
        "category": "report",
        "description": "固定 5 节卫健委通报模板：基于省招采子系统数据，分析配送企业完成率、配送时效、市州横向对比、近三月/季度走势及超期督办清单，支持向医保与药监推送。",
        "prompt_template": "按固定报告模板编制本期配送企业监管分析报告，列出配送企业横向排名、区域对比、近三月走势及重点超期督办单据。",
        "allowed_portals": ["commission"],
        "allowed_tools": [
            "query_delivery_performance",
        ],
        "required_tool": "query_delivery_performance",
        "sort_order": 7,
        "version": "v1.1",
    },
    {
        "skill_id": "essential-drug-report",
        "name": "基本药物配备使用分析报告",
        "category": "report",
        "description": "固定 4 节考核模板：统计国家基本药物目录配备率、处方量/数量/金额占比与各级别医疗机构达标排查。",
        "prompt_template": "按固定模板编制本期基本药物配备使用情况分析报告，核查各级别医疗机构配备率、处方量与金额占比达标情况。",
        "allowed_portals": ["commission"],
        "allowed_tools": [
            "query_essential_drug_analysis",
        ],
        "required_tool": "query_essential_drug_analysis",
        "sort_order": 9,
        "version": "v1.0",
    },
    {
        "skill_id": "adhoc-topic-report",
        "name": "自定主题报告",
        "category": "chat",
        "description": "按自然语言描述的需求，自主组合目录清洗、处方双轨抽查、五大症候群预警、配送企业监管、基本药物与短缺药储备预警等只读工具，输出专题报告。",
        "prompt_template": "结合本期五大症候群预警、配送企业履约监管、基本药物配备使用及易短缺重点药品储备风险，按自然语言需求编制综合药政专题报告。",
        "allowed_portals": ["commission", "hospital"],
        "allowed_tools": [
            "query_catalog_governance",
            "query_prescription_audit_sample",
            "query_provincial_audit_rules",
            "query_syndrome_warning",
            "query_delivery_performance",
            "query_essential_drug_analysis",
            "query_usage_anomaly",
            "query_supply_shortage",
            "query_inventory_forecast",
            "query_prescription_demand",
            "lookup_drug_monograph",
        ],
        "required_tool": "",
        "sort_order": 10,
        "version": "v1.4",
    },
    {
        "skill_id": "restock-dispatch",
        "name": "重点药品库存预警",
        "category": "chat",
        "description": "输出 14 天断货高危清单、备药测算依据、跨院余缺调剂及冷链临期核查预警单。",
        "prompt_template": "生成本期重点药品库存预警与跨院余缺调剂建议单，重点标注 14 天断货高危品规、冷链核查与临期批次优先消化。",
        "allowed_portals": ["commission", "hospital"],
        "allowed_tools": [
            "query_inventory_forecast",
            "query_supply_shortage",
            "lookup_drug_monograph",
        ],
        "required_tool": "query_inventory_forecast",
        "sort_order": 12,
        "version": "v1.2",
    },
    {
        "skill_id": "shortage-substitution",
        "name": "缺药替代安全核查",
        "category": "chat",
        "description": "结合库存、药品说明书与 DDI 库输出带合规红线的临床备选参考卡。",
        "prompt_template": "鹤峰中心医院布洛芬混悬液告急、隽水镇社区卫生服务中心二甲双胍0.5g零库存，请结合药品说明书和DDI库给出带合规红线的临床备选参考。",
        "allowed_portals": ["commission", "hospital"],
        "allowed_tools": [
            "lookup_drug_monograph",
            "query_supply_shortage",
            "query_inventory_forecast",
        ],
        "required_tool": "lookup_drug_monograph",
        "sort_order": 20,
        "version": "v1.1",
    },
    {
        "skill_id": "usage-anomaly-report",
        "name": "药品用量异动监测报告",
        "category": "report",
        "description": "固定 5 节卫健委监测模板：按说明书药理分类统计当月用量同比/环比异动、飙升单品临床解读及下月用量预测。",
        "prompt_template": "按固定报告模板编制本期药品用量同环比异动监测报告，结合药品说明书药理分类列出红橙牌飙升大类、单品异动与下月预测。",
        "allowed_portals": ["commission"],
        "allowed_tools": [
            "query_usage_anomaly",
            "lookup_drug_monograph",
        ],
        "required_tool": "query_usage_anomaly",
        "sort_order": 25,
        "version": "v1.0",
    },
    {
        "skill_id": "monthly-redhead-report",
        "name": "月度供需报告",
        "category": "report",
        "description": "锁定当期脱敏统计快照并执行数字白名单核验，编制四段式供需监测月报与 Word 文档。",
        "prompt_template": "编制本期药品供需监测、14天断货预警与跨院余缺撮合月度分析报告。",
        "allowed_portals": ["commission", "hospital"],
        "allowed_tools": ["get_locked_monthly_facts"],
        "required_tool": "get_locked_monthly_facts",
        "sort_order": 40,
        "version": "v1.3",
    },
)

INITIAL_AUDIT_LOGS: tuple[dict[str, Any], ...] = (
    {
        "id": "AUD-20261128-001",
        "created_at": "2026-11-28T09:15:00+08:00",
        "actor_id": "acc_admin_ops",
        "actor_name": "周明（平台运营管理员）",
        "actor_role": "平台运营管理员",
        "scope": PROVINCE_SCOPE,
        "category": "skill",
        "action": "发布预置技能",
        "target": "monthly-redhead-report (v1.3)",
        "result": "success",
        "detail": {"tools": ["get_locked_monthly_facts"], "note": "启用月报数字白名单防幻觉核验"},
    },
    {
        "id": "AUD-20261128-002",
        "created_at": "2026-11-28T10:02:00+08:00",
        "actor_id": "acc_admin_ops",
        "actor_name": "周明（平台运营管理员）",
        "actor_role": "平台运营管理员",
        "scope": PROVINCE_SCOPE,
        "category": "account",
        "action": "分配只读观察账号",
        "target": "hf.viewer.lin (鹤峰中心医院)",
        "result": "success",
        "detail": {"role_id": "hospital_viewer", "permissions": ["view_overview"]},
    },
    {
        "id": "AUD-20261128-003",
        "created_at": "2026-11-28T10:36:00+08:00",
        "actor_id": "acc_hf_lead_viewer",
        "actor_name": "林实习（鹤峰只读观察员）",
        "actor_role": "院内只读观察员",
        "scope": "hf_lead",
        "category": "shortage",
        "action": "尝试审批缺药登记",
        "target": "REQ-202611-001",
        "result": "blocked",
        "detail": {"reason": "角色「院内只读观察员」缺少 approve_shortage 权限"},
    },
    {
        "id": "AUD-20261128-004",
        "created_at": "2026-11-28T11:18:00+08:00",
        "actor_id": "acc_hf_lead_pharm",
        "actor_name": "王药师（鹤峰中心医院）",
        "actor_role": "医院审批药师",
        "scope": "hf_lead",
        "category": "shortage",
        "action": "核查并更新缺药处置",
        "target": "布洛芬混悬液（鹤峰中心医院）",
        "result": "success",
        "detail": {"status": "处理中", "verify_type": "临时断货"},
    },
    {
        "id": "AUD-20261128-005",
        "created_at": "2026-11-28T14:20:00+08:00",
        "actor_id": "acc_prov_director",
        "actor_name": "陈处长（省卫健委药政处）",
        "actor_role": "省级药政监管员",
        "scope": PROVINCE_SCOPE,
        "category": "agent",
        "action": "调用智能体专题问数",
        "target": "adhoc-topic-report",
        "result": "success",
        "detail": {
            "month": "2026-11",
            "tools_used": ["query_supply_shortage", "query_prescription_demand"],
            "question": "分析 11 月试点医共体儿科呼吸道与退热用药缺药与处方消耗趋势",
        },
    },
    {
        "id": "AUD-20261128-006",
        "created_at": "2026-11-28T15:05:00+08:00",
        "actor_id": "acc_prov_director",
        "actor_name": "陈处长（省卫健委药政处）",
        "actor_role": "省级药政监管员",
        "scope": PROVINCE_SCOPE,
        "category": "report",
        "action": "生成红头月报预置样稿",
        "target": "01_湖北省试点医共体_2026年11月红头月报.docx",
        "result": "success",
        "detail": {"template_type": "provincial_monthly", "month": "2026-11"},
    },
)


def _now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _read_builtin_skill_md(skill_id: str, fallback_desc: str) -> str:
    path = SKILLS_DIR / skill_id / "SKILL.md"
    if path.is_file():
        return path.read_text(encoding="utf-8").strip()
    return f"---\nname: {skill_id}\ndescription: {fallback_desc}\n---\n\n# {skill_id}\n\n{fallback_desc}\n"


def _bump_version(ver: str) -> str:
    m = re.match(r"^v(\d+)\.(\d+)$", (ver or "").strip())
    if not m:
        return "v1.1"
    return f"v{m.group(1)}.{int(m.group(2)) + 1}"


def _mask_api_key(raw: str) -> str:
    clean = (raw or "").strip()
    if not clean:
        return "未配置"
    if len(clean) <= 8:
        return "已配置（已脱敏）"
    if len(clean) <= 12:
        return f"{clean[:2]}****{clean[-2:]}"
    return f"{clean[:4]}****{clean[-4:]}"


def seed_ops_data(conn, *, force_reset: bool = False) -> None:
    """初始化或复位运营后台数据表（幂等，兼容已有业务库自动补齐）。"""
    if force_reset:
        for tbl in (
            "ops_audit_logs",
            "ops_runtime_config",
            "ops_skills",
            "ops_accounts",
            "ops_roles",
        ):
            conn.execute(f"DELETE FROM {tbl}")

    now = "2026-11-28T09:00:00+08:00"

    for role in BUILTIN_ROLES:
        conn.execute(
            """
            INSERT INTO ops_roles(
                role_id, role_name, portal_type, description, permissions_json, is_builtin, updated_at
            ) VALUES (?,?,?,?,?,1,?)
            ON CONFLICT(role_id) DO NOTHING
            """,
            (
                role["role_id"],
                role["role_name"],
                role["portal_type"],
                role["description"],
                json.dumps(role["permissions"], ensure_ascii=False),
                now,
            ),
        )

    for acc in BUILTIN_ACCOUNTS:
        conn.execute(
            """
            INSERT INTO ops_accounts(
                account_id, username, display_name, role_id, scope_id, org_label,
                phone, status, last_login_at, created_at, updated_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(account_id) DO NOTHING
            """,
            (
                acc["account_id"],
                acc["username"],
                acc["display_name"],
                acc["role_id"],
                acc["scope_id"],
                acc["org_label"],
                acc["phone"],
                acc["status"],
                acc["last_login_at"],
                now,
                now,
            ),
        )

    existing_skills = {r[0] for r in conn.execute("SELECT skill_id FROM ops_skills").fetchall()}
    for sk in BUILTIN_SKILLS_META:
        md_body = _read_builtin_skill_md(sk["skill_id"], sk["description"])
        if sk["skill_id"] not in existing_skills:
            conn.execute(
                """
                INSERT INTO ops_skills(
                    skill_id, name, category, description, prompt_template, instruction_md,
                    allowed_portals_json, allowed_tools_json, required_tool, enabled,
                    version, is_builtin, sort_order, updated_at, updated_by
                ) VALUES (?,?,?,?,?,?,?,?,?,1,?,1,?,?,?)
                """,
                (
                    sk["skill_id"],
                    sk["name"],
                    sk["category"],
                    sk["description"],
                    sk["prompt_template"],
                    md_body,
                    json.dumps(sk["allowed_portals"], ensure_ascii=False),
                    json.dumps(sk["allowed_tools"], ensure_ascii=False),
                    sk["required_tool"],
                    sk["version"],
                    sk["sort_order"],
                    now,
                    "系统预置",
                ),
            )
        else:
            # 仅对未被管理员手工修改过的预置技能同步最新名称、工具授权与口径
            conn.execute(
                """
                UPDATE ops_skills
                SET name = ?, description = ?, prompt_template = ?, instruction_md = ?,
                    allowed_tools_json = ?, sort_order = ?
                WHERE skill_id = ?
                  AND is_builtin = 1
                  AND updated_by = '系统预置'
                """,
                (
                    sk["name"],
                    sk["description"],
                    sk["prompt_template"],
                    md_body,
                    json.dumps(sk["allowed_tools"], ensure_ascii=False),
                    sk["sort_order"],
                    sk["skill_id"],
                ),
            )

    if conn.execute("SELECT COUNT(*) FROM ops_runtime_config").fetchone()[0] == 0:
        defaults = {
            "llm_base_url": "",
            "llm_model": "",
            "reasoning_effort": DEFAULT_REASONING_EFFORT,
            "request_timeout_seconds": "90",
            "number_whitelist_enabled": "true",
        }
        for k, v in defaults.items():
            conn.execute(
                "INSERT INTO ops_runtime_config(key, value, updated_at, updated_by) VALUES (?,?,?,?)",
                (k, v, now, "系统预置"),
            )
    else:
        conn.execute(
            "INSERT OR IGNORE INTO ops_runtime_config(key, value, updated_at, updated_by) VALUES (?,?,?,?)",
            ("reasoning_effort", DEFAULT_REASONING_EFFORT, now, "系统预置"),
        )

    if conn.execute("SELECT COUNT(*) FROM ops_audit_logs").fetchone()[0] == 0:
        for log in INITIAL_AUDIT_LOGS:
            conn.execute(
                """
                INSERT INTO ops_audit_logs(
                    id, created_at, actor_id, actor_name, actor_role, scope,
                    category, action, target, result, detail_json
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    log["id"],
                    log["created_at"],
                    log["actor_id"],
                    log["actor_name"],
                    log["actor_role"],
                    log["scope"],
                    log["category"],
                    log["action"],
                    log["target"],
                    log["result"],
                    json.dumps(log["detail"], ensure_ascii=False),
                ),
            )


def _scope_label_map(conn) -> dict[str, str]:
    labels: dict[str, str] = {PROVINCE_SCOPE: PROVINCE_NAME}
    for item in COMMISSION_ADMIN_SCOPES:
        if item["id"] != PROVINCE_SCOPE:
            labels[item["id"]] = item["label"]
    for row in conn.execute("SELECT std_org_id, dept_name, ygt_id, ygt_name FROM orgs").fetchall():
        labels[row["std_org_id"]] = row["dept_name"]
        labels[row["ygt_id"]] = row["ygt_name"]
    return labels


def _default_role_for_scope(scope: str) -> str:
    if scope == PROVINCE_SCOPE:
        return "platform_admin"
    meta = COMMISSION_ADMIN_SCOPE_MAP.get(scope)
    if meta:
        if meta["tier"] == "city":
            return "city_regulator"
        if meta["tier"] == "county":
            return "county_regulator"
    if scope.startswith("YGT_"):
        return "ygt_manager"
    return "hospital_pharmacist"


def resolve_actor_context(scope: str, account_id: str | None = None) -> dict[str, Any]:
    """解析当前会话的身份上下文（包含机构范围、角色和实时权限集合）。"""
    if scope == "patient":
        return {
            "scope": "patient",
            "account_id": "",
            "username": "",
            "display_name": "患者小程序访客",
            "role_id": "patient",
            "role_name": "患者访客",
            "portal_type": "miniapp",
            "org_label": "患者端",
            "permissions": [],
            "status": "active",
            "is_simulated_account": False,
        }

    with get_conn() as conn:
        labels = _scope_label_map(conn)
        if account_id:
            row = conn.execute(
                """
                SELECT a.*, r.role_name, r.portal_type, r.permissions_json
                FROM ops_accounts a
                JOIN ops_roles r ON r.role_id = a.role_id
                WHERE a.account_id = ?
                """,
                (account_id,),
            ).fetchone()
            if not row:
                raise PermissionError("所选账号不存在，请重新选择工作台身份。")
            if row["status"] != "active":
                raise PermissionError(f"账号「{row['display_name']}」已被停用，请联系平台运营管理员。")
            return {
                "scope": row["scope_id"],
                "account_id": row["account_id"],
                "username": row["username"],
                "display_name": row["display_name"],
                "role_id": row["role_id"],
                "role_name": row["role_name"],
                "portal_type": row["portal_type"],
                "org_label": row["org_label"] or labels.get(row["scope_id"], row["scope_id"]),
                "permissions": json.loads(row["permissions_json"] or "[]"),
                "status": row["status"],
                "is_simulated_account": True,
            }

        role_id = _default_role_for_scope(scope)
        role_row = conn.execute("SELECT * FROM ops_roles WHERE role_id = ?", (role_id,)).fetchone()
        perms = json.loads(role_row["permissions_json"] or "[]") if role_row else [p["key"] for p in ALL_PERMISSIONS]
        role_name = role_row["role_name"] if role_row else "演示管理员"
        portal_type = role_row["portal_type"] if role_row else ("commission" if is_commission_scope(scope) else "hospital")
        return {
            "scope": scope,
            "account_id": "",
            "username": "",
            "display_name": labels.get(scope, scope),
            "role_id": role_id,
            "role_name": role_name,
            "portal_type": portal_type,
            "org_label": labels.get(scope, scope),
            "permissions": perms,
            "status": "active",
            "is_simulated_account": False,
        }


def touch_account_login(account_id: str) -> None:
    if not account_id:
        return
    with get_conn() as conn:
        conn.execute(
            "UPDATE ops_accounts SET last_login_at = ? WHERE account_id = ?",
            (_now_iso(), account_id),
        )


def has_permission(actor_ctx: dict[str, Any], perm: str) -> bool:
    return perm in set(actor_ctx.get("permissions") or [])


def record_audit_log(
    *,
    actor_ctx: dict[str, Any],
    category: str,
    action: str,
    target: str,
    result: str = "success",
    detail: dict[str, Any] | None = None,
    connection: Connection | None = None,
) -> dict[str, Any]:
    log_id = f"AUD-{uuid4().hex[:10].upper()}"
    created_at = _now_iso()
    detail_payload = detail or {}
    with (nullcontext(connection) if connection is not None else get_conn()) as conn:
        conn.execute(
            """
            INSERT INTO ops_audit_logs(
                id, created_at, actor_id, actor_name, actor_role, scope,
                category, action, target, result, detail_json
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                log_id,
                created_at,
                actor_ctx.get("account_id") or actor_ctx.get("scope") or "system",
                actor_ctx.get("display_name") or "系统",
                actor_ctx.get("role_name") or "系统",
                actor_ctx.get("scope") or PROVINCE_SCOPE,
                category,
                action,
                target,
                result,
                json.dumps(detail_payload, ensure_ascii=False),
            ),
        )
    return {
        "id": log_id,
        "created_at": created_at,
        "category": category,
        "action": action,
        "target": target,
        "result": result,
    }


def list_audit_logs(
    *,
    category: str = "",
    result: str = "",
    query: str = "",
    limit: int = 120,
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if category:
        clauses.append("category = ?")
        params.append(category)
    if result:
        clauses.append("result = ?")
        params.append(result)
    if query:
        like = f"%{query.strip()}%"
        clauses.append("(actor_name LIKE ? OR action LIKE ? OR target LIKE ? OR detail_json LIKE ?)")
        params.extend([like, like, like, like])
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    safe_limit = max(1, min(int(limit), 300))
    params.append(safe_limit)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT * FROM ops_audit_logs {where} ORDER BY created_at DESC, rowid DESC LIMIT ?",
            params,
        ).fetchall()
    items = []
    for r in rows:
        item = dict(r)
        try:
            item["detail"] = json.loads(item.pop("detail_json") or "{}")
        except json.JSONDecodeError:
            item["detail"] = {}
        items.append(item)
    return items


# ---------------- Roles & Accounts ----------------


def list_roles() -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT r.*,
                   (SELECT COUNT(*) FROM ops_accounts a WHERE a.role_id = r.role_id) AS account_count
            FROM ops_roles r
            ORDER BY CASE r.role_id
                WHEN 'platform_admin' THEN 1
                WHEN 'province_regulator' THEN 2
                WHEN 'city_regulator' THEN 3
                WHEN 'county_regulator' THEN 4
                WHEN 'ygt_manager' THEN 5
                WHEN 'hospital_pharmacist' THEN 6
                WHEN 'hospital_viewer' THEN 7
                ELSE 99 END, r.role_id
            """
        ).fetchall()
    result = []
    for r in rows:
        item = dict(r)
        item["permissions"] = json.loads(item.pop("permissions_json") or "[]")
        item["is_builtin"] = bool(item["is_builtin"])
        result.append(item)
    return result


def update_role_permissions(
    role_id: str,
    *,
    role_name: str | None = None,
    description: str | None = None,
    permissions: list[str],
    actor_ctx: dict[str, Any],
) -> dict[str, Any]:
    clean_perms = [p for p in dict.fromkeys(permissions) if p in VALID_PERMISSION_KEYS]
    if role_id == "platform_admin":
        for required in ("manage_accounts", "manage_skills", "view_audit_log"):
            if required not in clean_perms:
                raise ValueError("平台运营管理员必须保留账号管理、技能管理与审计查看权限，防止后台锁死。")
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM ops_roles WHERE role_id = ?", (role_id,)).fetchone()
        if not row:
            raise ValueError("未找到指定角色。")
        next_name = (role_name or row["role_name"]).strip()
        next_desc = row["description"] if description is None else description.strip()
        now = _now_iso()
        conn.execute(
            """
            UPDATE ops_roles
            SET role_name = ?, description = ?, permissions_json = ?, updated_at = ?
            WHERE role_id = ?
            """,
            (next_name, next_desc, json.dumps(clean_perms, ensure_ascii=False), now, role_id),
        )
    record_audit_log(
        actor_ctx=actor_ctx,
        category="role",
        action="更新角色权限",
        target=f"{next_name} ({role_id})",
        result="success",
        detail={"permissions": clean_perms},
    )
    return next(r for r in list_roles() if r["role_id"] == role_id)


def list_accounts(
    *,
    scope_id: str = "",
    role_id: str = "",
    status: str = "",
    query: str = "",
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if scope_id:
        clauses.append("a.scope_id = ?")
        params.append(scope_id)
    if role_id:
        clauses.append("a.role_id = ?")
        params.append(role_id)
    if status:
        clauses.append("a.status = ?")
        params.append(status)
    if query:
        like = f"%{query.strip()}%"
        clauses.append("(a.username LIKE ? OR a.display_name LIKE ? OR a.org_label LIKE ? OR a.phone LIKE ?)")
        params.extend([like, like, like, like])
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with get_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT a.*, r.role_name, r.portal_type, r.permissions_json
            FROM ops_accounts a
            JOIN ops_roles r ON r.role_id = a.role_id
            {where}
            ORDER BY CASE a.status WHEN 'active' THEN 0 ELSE 1 END, a.created_at ASC, a.account_id ASC
            """,
            params,
        ).fetchall()
    items = []
    for r in rows:
        item = dict(r)
        item["permissions"] = json.loads(item.pop("permissions_json") or "[]")
        item["is_builtin"] = item["account_id"].startswith("acc_")
        items.append(item)
    return items


def create_account(
    *,
    username: str,
    display_name: str,
    role_id: str,
    scope_id: str,
    phone: str = "",
    actor_ctx: dict[str, Any],
) -> dict[str, Any]:
    clean_user = username.strip()
    if not USERNAME_RE.match(clean_user):
        raise ValueError("登录账号需为 3-32 位字母、数字或 ._- 组合。")
    clean_name = display_name.strip()
    if len(clean_name) < 2 or len(clean_name) > 40:
        raise ValueError("显示名称长度需在 2-40 字之间。")
    with get_conn() as conn:
        labels = _scope_label_map(conn)
        if scope_id not in labels:
            raise ValueError("所选机构或数据范围无效。")
        role = conn.execute("SELECT * FROM ops_roles WHERE role_id = ?", (role_id,)).fetchone()
        if not role:
            raise ValueError("所选角色不存在。")
        dup = conn.execute("SELECT 1 FROM ops_accounts WHERE username = ?", (clean_user,)).fetchone()
        if dup:
            raise ValueError(f"账号名「{clean_user}」已存在。")
        acc_id = f"usr_{uuid4().hex[:10]}"
        now = _now_iso()
        conn.execute(
            """
            INSERT INTO ops_accounts(
                account_id, username, display_name, role_id, scope_id, org_label,
                phone, status, last_login_at, created_at, updated_at
            ) VALUES (?,?,?,?,?,?,?,'active','',?,?)
            """,
            (
                acc_id,
                clean_user,
                clean_name,
                role_id,
                scope_id,
                labels[scope_id],
                phone.strip()[:30],
                now,
                now,
            ),
        )
    record_audit_log(
        actor_ctx=actor_ctx,
        category="account",
        action="新建运营账号",
        target=f"{clean_name} ({clean_user})",
        result="success",
        detail={"role_id": role_id, "scope_id": scope_id},
    )
    return next(a for a in list_accounts() if a["account_id"] == acc_id)


def update_account(
    account_id: str,
    *,
    display_name: str | None = None,
    role_id: str | None = None,
    scope_id: str | None = None,
    phone: str | None = None,
    status: str | None = None,
    actor_ctx: dict[str, Any],
) -> dict[str, Any]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM ops_accounts WHERE account_id = ?", (account_id,)).fetchone()
        if not row:
            raise ValueError("未找到指定账号。")
        labels = _scope_label_map(conn)
        next_name = (display_name if display_name is not None else row["display_name"]).strip()
        if len(next_name) < 2 or len(next_name) > 40:
            raise ValueError("显示名称长度需在 2-40 字之间。")
        next_role = role_id if role_id is not None else row["role_id"]
        if not conn.execute("SELECT 1 FROM ops_roles WHERE role_id = ?", (next_role,)).fetchone():
            raise ValueError("所选角色不存在。")
        next_scope = scope_id if scope_id is not None else row["scope_id"]
        if next_scope not in labels:
            raise ValueError("所选机构范围无效。")
        next_status = status if status is not None else row["status"]
        if next_status not in ("active", "disabled"):
            raise ValueError("账号状态仅支持 active 或 disabled。")

        # 防止停用或降级最后一个启用的平台运营管理员
        if row["role_id"] == "platform_admin" and row["status"] == "active":
            if next_role != "platform_admin" or next_status != "active":
                other_admins = conn.execute(
                    """
                    SELECT COUNT(*) FROM ops_accounts
                    WHERE role_id = 'platform_admin' AND status = 'active' AND account_id != ?
                    """,
                    (account_id,),
                ).fetchone()[0]
                if other_admins == 0:
                    raise ValueError("系统至少需保留 1 个启用状态的平台运营管理员。")

        next_phone = (phone if phone is not None else row["phone"]).strip()[:30]
        now = _now_iso()
        conn.execute(
            """
            UPDATE ops_accounts
            SET display_name = ?, role_id = ?, scope_id = ?, org_label = ?,
                phone = ?, status = ?, updated_at = ?
            WHERE account_id = ?
            """,
            (next_name, next_role, next_scope, labels[next_scope], next_phone, next_status, now, account_id),
        )

    action = "停用账号" if status == "disabled" and row["status"] == "active" else (
        "启用账号" if status == "active" and row["status"] == "disabled" else "更新账号配置"
    )
    record_audit_log(
        actor_ctx=actor_ctx,
        category="account",
        action=action,
        target=f"{next_name} ({row['username']})",
        result="success",
        detail={"role_id": next_role, "scope_id": next_scope, "status": next_status},
    )
    return next(a for a in list_accounts() if a["account_id"] == account_id)


def delete_account(account_id: str, *, actor_ctx: dict[str, Any]) -> None:
    if account_id.startswith("acc_"):
        raise ValueError("预置演示账号不支持删除，可停用或编辑。")
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM ops_accounts WHERE account_id = ?", (account_id,)).fetchone()
        if not row:
            raise ValueError("未找到指定账号。")
        conn.execute("DELETE FROM ops_accounts WHERE account_id = ?", (account_id,))
    record_audit_log(
        actor_ctx=actor_ctx,
        category="account",
        action="删除自定义账号",
        target=f"{row['display_name']} ({row['username']})",
        result="success",
        detail={"account_id": account_id},
    )


# ---------------- Organization Three-Source Mapping ----------------


def list_orgs_mapping() -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT o.*,
                   (SELECT COUNT(*) FROM ops_accounts a WHERE a.scope_id = o.std_org_id AND a.status = 'active') AS active_accounts,
                   (SELECT COUNT(*) FROM his_hos_drug_inventory i WHERE i.std_org_id = o.std_org_id) AS inventory_rows
            FROM orgs o
            ORDER BY o.ygt_id, o.is_ld_org DESC, o.std_org_id
            """
        ).fetchall()
    return [dict(r) for r in rows]


def update_org_mapping(
    std_org_id: str,
    *,
    leader: str,
    phone: str,
    status: str,
    actor_ctx: dict[str, Any],
) -> dict[str, Any]:
    if status not in ("0", "1"):
        raise ValueError("机构同步状态仅支持 0（正常）或 1（暂停同步）。")
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM orgs WHERE std_org_id = ?", (std_org_id,)).fetchone()
        if not row:
            raise ValueError("未找到指定医疗机构。")
        conn.execute(
            "UPDATE orgs SET leader = ?, phone = ?, status = ? WHERE std_org_id = ?",
            (leader.strip()[:30], phone.strip()[:30], status, std_org_id),
        )
    record_audit_log(
        actor_ctx=actor_ctx,
        category="org",
        action="维护机构三源映射",
        target=f"{row['dept_name']} ({std_org_id})",
        result="success",
        detail={"leader": leader.strip(), "phone": phone.strip(), "status": status},
    )
    return next(o for o in list_orgs_mapping() if o["std_org_id"] == std_org_id)


# ---------------- Skills Lifecycle ----------------


def _hydrate_skill_row(r) -> dict[str, Any]:
    item = dict(r)
    item["allowed_portals"] = json.loads(item.pop("allowed_portals_json") or "[]")
    item["allowed_tools"] = json.loads(item.pop("allowed_tools_json") or "[]")
    item["enabled"] = bool(item["enabled"])
    item["is_builtin"] = bool(item["is_builtin"])
    return item


def list_skills(
    *,
    portal: str = "",
    only_enabled: bool = False,
    category: str = "",
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if only_enabled:
        clauses.append("enabled = 1")
    if category:
        clauses.append("category = ?")
        params.append(category)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT * FROM ops_skills {where} ORDER BY sort_order ASC, skill_id ASC",
            params,
        ).fetchall()
    items = [_hydrate_skill_row(r) for r in rows]
    if portal:
        items = [s for s in items if portal in s["allowed_portals"]]
    return items


def get_skill(skill_id: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM ops_skills WHERE skill_id = ?", (skill_id,)).fetchone()
    return _hydrate_skill_row(row) if row else None


def create_skill(
    *,
    skill_id: str,
    name: str,
    category: str,
    description: str,
    prompt_template: str,
    instruction_md: str,
    allowed_portals: list[str],
    allowed_tools: list[str],
    required_tool: str = "",
    enabled: bool = True,
    actor_ctx: dict[str, Any],
) -> dict[str, Any]:
    clean_id = skill_id.strip().lower()
    if not SKILL_ID_RE.match(clean_id):
        raise ValueError("技能标识须为 2-39 位小写字母、数字、连字符或下划线。")
    clean_name = name.strip()
    if len(clean_name) < 2 or len(clean_name) > 30:
        raise ValueError("技能名称长度须在 2-30 字之间。")
    if category not in ("chat", "report"):
        raise ValueError("技能分类仅支持 chat 或 report。")
    portals = [p for p in dict.fromkeys(allowed_portals) if p in VALID_PORTALS]
    if not portals:
        raise ValueError("请至少勾选一个适用工作台端（省级/医共体端或医院药师端）。")
    tools = [t for t in dict.fromkeys(allowed_tools) if t in VALID_MCP_TOOLS]
    if not tools:
        raise ValueError("请至少绑定 1 个只读药学 MCP 工具，防止模型无依据作答。")
    req_tool = required_tool.strip()
    if req_tool and req_tool not in tools:
        raise ValueError("必调核查工具必须包含在已授权工具列表中。")
    body = instruction_md.strip()
    if not body:
        raise ValueError("请填写技能规范正文（SKILL.md）。")

    with get_conn() as conn:
        if conn.execute("SELECT 1 FROM ops_skills WHERE skill_id = ?", (clean_id,)).fetchone():
            raise ValueError(f"技能标识「{clean_id}」已存在。")
        max_order = conn.execute("SELECT COALESCE(MAX(sort_order), 100) FROM ops_skills").fetchone()[0]
        now = _now_iso()
        conn.execute(
            """
            INSERT INTO ops_skills(
                skill_id, name, category, description, prompt_template, instruction_md,
                allowed_portals_json, allowed_tools_json, required_tool, enabled,
                version, is_builtin, sort_order, updated_at, updated_by
            ) VALUES (?,?,?,?,?,?,?,?,?,?, 'v1.0', 0, ?, ?, ?)
            """,
            (
                clean_id,
                clean_name,
                category,
                description.strip()[:240],
                prompt_template.strip()[:400],
                body,
                json.dumps(portals, ensure_ascii=False),
                json.dumps(tools, ensure_ascii=False),
                req_tool,
                1 if enabled else 0,
                max_order + 10,
                now,
                actor_ctx.get("display_name") or "运营管理员",
            ),
        )
    record_audit_log(
        actor_ctx=actor_ctx,
        category="skill",
        action="新建自定义技能",
        target=f"{clean_name} ({clean_id})",
        result="success",
        detail={"portals": portals, "tools": tools, "enabled": enabled},
    )
    created = get_skill(clean_id)
    assert created is not None
    return created


def update_skill(
    skill_id: str,
    *,
    name: str | None = None,
    description: str | None = None,
    prompt_template: str | None = None,
    instruction_md: str | None = None,
    allowed_portals: list[str] | None = None,
    allowed_tools: list[str] | None = None,
    required_tool: str | None = None,
    enabled: bool | None = None,
    actor_ctx: dict[str, Any],
) -> dict[str, Any]:
    existing = get_skill(skill_id)
    if not existing:
        raise ValueError("未找到指定技能。")
    next_name = (name if name is not None else existing["name"]).strip()
    if len(next_name) < 2 or len(next_name) > 30:
        raise ValueError("技能名称长度须在 2-30 字之间。")
    next_desc = (description if description is not None else existing["description"]).strip()[:240]
    next_prompt = (prompt_template if prompt_template is not None else existing["prompt_template"]).strip()[:400]
    next_md = (instruction_md if instruction_md is not None else existing["instruction_md"]).strip()
    if not next_md:
        raise ValueError("技能规范正文不能为空。")
    next_portals = (
        [p for p in dict.fromkeys(allowed_portals) if p in VALID_PORTALS]
        if allowed_portals is not None
        else existing["allowed_portals"]
    )
    if not next_portals:
        raise ValueError("请至少保留一个适用工作台端。")
    next_tools = (
        [t for t in dict.fromkeys(allowed_tools) if t in VALID_MCP_TOOLS]
        if allowed_tools is not None
        else existing["allowed_tools"]
    )
    if not next_tools:
        raise ValueError("请至少绑定 1 个只读药学 MCP 工具。")
    next_req_tool = existing["required_tool"] if required_tool is None else required_tool.strip()
    if next_req_tool and next_req_tool not in next_tools:
        next_req_tool = ""
    next_enabled = existing["enabled"] if enabled is None else bool(enabled)

    content_changed = (
        next_name != existing["name"]
        or next_md != existing["instruction_md"]
        or next_tools != existing["allowed_tools"]
        or next_portals != existing["allowed_portals"]
        or next_prompt != existing["prompt_template"]
    )
    next_ver = _bump_version(existing["version"]) if content_changed else existing["version"]
    now = _now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE ops_skills
            SET name = ?, description = ?, prompt_template = ?, instruction_md = ?,
                allowed_portals_json = ?, allowed_tools_json = ?, required_tool = ?,
                enabled = ?, version = ?, updated_at = ?, updated_by = ?
            WHERE skill_id = ?
            """,
            (
                next_name,
                next_desc,
                next_prompt,
                next_md,
                json.dumps(next_portals, ensure_ascii=False),
                json.dumps(next_tools, ensure_ascii=False),
                next_req_tool,
                1 if next_enabled else 0,
                next_ver,
                now,
                actor_ctx.get("display_name") or "运营管理员",
                skill_id,
            ),
        )
    action = (
        "停用技能"
        if (enabled is False and existing["enabled"])
        else ("启用技能" if (enabled is True and not existing["enabled"]) else "更新技能配置")
    )
    record_audit_log(
        actor_ctx=actor_ctx,
        category="skill",
        action=action,
        target=f"{next_name} ({skill_id} · {next_ver})",
        result="success",
        detail={"enabled": next_enabled, "portals": next_portals, "tools": next_tools},
    )
    updated = get_skill(skill_id)
    assert updated is not None
    return updated


def reset_builtin_skill(skill_id: str, *, actor_ctx: dict[str, Any]) -> dict[str, Any]:
    meta = next((s for s in BUILTIN_SKILLS_META if s["skill_id"] == skill_id), None)
    if not meta:
        raise ValueError("仅预置技能支持恢复默认配置。")
    md_body = _read_builtin_skill_md(skill_id, meta["description"])
    now = _now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE ops_skills
            SET name = ?, description = ?, prompt_template = ?, instruction_md = ?,
                allowed_portals_json = ?, allowed_tools_json = ?, required_tool = ?,
                enabled = 1, version = ?, updated_at = ?, updated_by = ?
            WHERE skill_id = ?
            """,
            (
                meta["name"],
                meta["description"],
                meta["prompt_template"],
                md_body,
                json.dumps(meta["allowed_portals"], ensure_ascii=False),
                json.dumps(meta["allowed_tools"], ensure_ascii=False),
                meta["required_tool"],
                meta["version"],
                now,
                actor_ctx.get("display_name") or "运营管理员",
                skill_id,
            ),
        )
    record_audit_log(
        actor_ctx=actor_ctx,
        category="skill",
        action="恢复技能默认配置",
        target=f"{meta['name']} ({skill_id})",
        result="success",
        detail={"version": meta["version"]},
    )
    restored = get_skill(skill_id)
    assert restored is not None
    return restored


def delete_skill(skill_id: str, *, actor_ctx: dict[str, Any]) -> None:
    existing = get_skill(skill_id)
    if not existing:
        raise ValueError("未找到指定技能。")
    if existing["is_builtin"]:
        raise ValueError("预置技能不可删除，可停用或恢复默认。")
    with get_conn() as conn:
        conn.execute("DELETE FROM ops_skills WHERE skill_id = ?", (skill_id,))
    record_audit_log(
        actor_ctx=actor_ctx,
        category="skill",
        action="删除自定义技能",
        target=f"{existing['name']} ({skill_id})",
        result="success",
        detail={"skill_id": skill_id},
    )


# ---------------- Model & Sandbox Runtime Config ----------------

API_KEY_SOURCE_LABELS: dict[str, str] = {
    "admin_local": "运营后台本机密钥（.local/llm_secrets.json）",
    "env_var": "系统环境变量（DEEPSEEK_API_KEY）",
    "dotenv": "本机 .env 文件（DEEPSEEK_API_KEY）",
    "none": "未配置",
}

SECRET_STORAGE_NOTE = "仅保存在本机 .local/llm_secrets.json（0600 权限），绝不写入数据库，且已被 Git 忽略与提交/推送钩子拦截。"


def get_effective_llm_settings() -> dict[str, Any]:
    """合并本机运营后台密钥、.env 与运营后台覆盖配置（API Key 绝不入库）。"""
    base = get_llm_settings()
    overrides: dict[str, str] = {}
    try:
        with get_conn() as conn:
            for r in conn.execute("SELECT key, value FROM ops_runtime_config").fetchall():
                overrides[r["key"]] = r["value"]
    except Exception:
        pass

    eff_base_url = (overrides.get("llm_base_url") or "").strip() or str(base["base_url"])
    eff_model = (overrides.get("llm_model") or "").strip() or str(base["model"])
    eff_effort = (overrides.get("reasoning_effort") or "").strip().lower()
    if eff_effort not in VALID_REASONING_EFFORTS:
        eff_effort = DEFAULT_REASONING_EFFORT
    try:
        timeout_sec = max(15, min(300, int(overrides.get("request_timeout_seconds") or "90")))
    except ValueError:
        timeout_sec = 90
    whitelist_on = (overrides.get("number_whitelist_enabled") or "true").lower() != "false"
    is_local = any(
        host in eff_base_url.lower()
        for host in ("127.0.0.1", "localhost", "10.", "172.", "192.168.")
    )
    key_source = str(base.get("api_key_source") or "none")
    fallback_source = str(base.get("env_fallback_source") or "none")
    model_options = [dict(item) for item in MODEL_CATALOG]
    if eff_model and not any(item["value"] == eff_model for item in model_options):
        model_options.insert(0, {"value": eff_model, "label": eff_model, "description": "当前配置模型"})
    return {
        "api_key": base["api_key"],
        "key_configured": bool(base["key_configured"]),
        "api_key_masked": _mask_api_key(str(base["api_key"])),
        "api_key_source": key_source,
        "api_key_source_label": API_KEY_SOURCE_LABELS.get(key_source, key_source),
        "has_local_secret": bool(base.get("has_local_secret")),
        "local_secret_updated_at": str(base.get("local_secret_updated_at") or ""),
        "local_secret_updated_by": str(base.get("local_secret_updated_by") or ""),
        "has_env_fallback": bool(base.get("has_env_fallback")),
        "env_fallback_source": fallback_source,
        "env_fallback_source_label": API_KEY_SOURCE_LABELS.get(fallback_source, fallback_source),
        "model": eff_model,
        "model_options": model_options,
        "base_url": eff_base_url,
        "reasoning_effort": eff_effort,
        "reasoning_effort_options": list(REASONING_EFFORT_OPTIONS),
        "env_model": str(base["model"]),
        "env_base_url": str(base["base_url"]),
        "deployment_mode": "省内私有本地算力" if is_local else "DeepSeek API（支持一键切换省内本地算力）",
        "is_local_endpoint": is_local,
        "request_timeout_seconds": timeout_sec,
        "number_whitelist_enabled": whitelist_on,
    }


def get_runtime_config_public() -> dict[str, Any]:
    """返回不含真实 API Key 的运营后台配置视图。"""
    eff = get_effective_llm_settings()
    updated_at = ""
    updated_by = "系统预置"
    with get_conn() as conn:
        row = conn.execute(
            "SELECT updated_at, updated_by FROM ops_runtime_config ORDER BY updated_at DESC LIMIT 1"
        ).fetchone()
        if row:
            updated_at = row["updated_at"]
            updated_by = row["updated_by"]
    return {
        "base_url": eff["base_url"],
        "model": eff["model"],
        "reasoning_effort": eff["reasoning_effort"],
        "reasoning_effort_options": eff["reasoning_effort_options"],
        "env_base_url": eff["env_base_url"],
        "env_model": eff["env_model"],
        "key_configured": eff["key_configured"],
        "api_key_masked": eff["api_key_masked"],
        "api_key_source": eff["api_key_source"],
        "api_key_source_label": eff["api_key_source_label"],
        "has_local_secret": eff["has_local_secret"],
        "local_secret_updated_at": eff["local_secret_updated_at"],
        "local_secret_updated_by": eff["local_secret_updated_by"],
        "has_env_fallback": eff["has_env_fallback"],
        "env_fallback_source": eff["env_fallback_source"],
        "env_fallback_source_label": eff["env_fallback_source_label"],
        "secret_storage_note": SECRET_STORAGE_NOTE,
        "deployment_mode": eff["deployment_mode"],
        "is_local_endpoint": eff["is_local_endpoint"],
        "request_timeout_seconds": eff["request_timeout_seconds"],
        "number_whitelist_enabled": eff["number_whitelist_enabled"],
        "desensitize_locked": True,
        "sandbox_readonly_locked": True,
        "session_persistence_enabled": True,
        "image_input_enabled": True,
        "office": _get_office_status(),
        "updated_at": updated_at,
        "updated_by": updated_by,
        "presets": list(RUNTIME_PRESETS),
    }


def update_runtime_secret(
    *,
    api_key: str,
    actor_ctx: dict[str, Any],
) -> dict[str, Any]:
    """保存模型 API Key 至本机 .local/llm_secrets.json（不入库、绝不记录明文）。"""
    clean_key = (api_key or "").strip()
    if not clean_key:
        raise ValueError("请输入模型 API Key。")
    if len(clean_key) < 8 or len(clean_key) > 256:
        raise ValueError("模型 API Key 长度须在 8 至 256 个字符之间。")
    if any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in clean_key):
        raise ValueError("模型 API Key 不能包含空格、换行符或控制字符。")

    now = _now_iso()
    actor_name = actor_ctx.get("display_name") or "运营管理员"
    write_local_llm_secret(clean_key, updated_at=now, updated_by=actor_name)
    masked = _mask_api_key(clean_key)
    record_audit_log(
        actor_ctx=actor_ctx,
        category="runtime",
        action="配置模型密钥",
        target="本机模型密钥（.local/llm_secrets.json）",
        result="success",
        detail={
            "api_key_masked": masked,
            "source": "admin_local",
            "stored_in_db": False,
            "git_ignored": True,
        },
    )
    return get_runtime_config_public()


def clear_runtime_secret(*, actor_ctx: dict[str, Any]) -> dict[str, Any]:
    """清除运营后台保存的本机模型密钥，若环境变量或 .env 已配置则自动回退。"""
    cleared = clear_local_llm_secret()
    public_cfg = get_runtime_config_public()
    record_audit_log(
        actor_ctx=actor_ctx,
        category="runtime",
        action="清除运营后台模型密钥",
        target="本机模型密钥（.local/llm_secrets.json）",
        result="success",
        detail={
            "cleared_local_secret": cleared,
            "fallback_source": public_cfg["api_key_source"],
            "key_configured": public_cfg["key_configured"],
        },
    )
    return public_cfg


def update_runtime_config(
    *,
    base_url: str,
    model: str,
    request_timeout_seconds: int,
    number_whitelist_enabled: bool,
    reasoning_effort: str | None = None,
    actor_ctx: dict[str, Any],
) -> dict[str, Any]:
    clean_url = base_url.strip()
    if clean_url:
        parsed = urlsplit(clean_url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError("推理端点 URL 必须以 http:// 或 https:// 开头并包含有效主机名。")
    clean_model = model.strip()
    if len(clean_model) > 80:
        raise ValueError("模型标识长度不能超过 80 个字符。")
    if not (15 <= int(request_timeout_seconds) <= 300):
        raise ValueError("请求超时时间须设置在 15 至 300 秒之间。")

    now = _now_iso()
    actor_name = actor_ctx.get("display_name") or "运营管理员"
    pairs = {
        "llm_base_url": clean_url,
        "llm_model": clean_model,
        "request_timeout_seconds": str(int(request_timeout_seconds)),
        "number_whitelist_enabled": "true" if number_whitelist_enabled else "false",
    }
    clean_effort: str | None = None
    if reasoning_effort is not None:
        clean_effort = reasoning_effort.strip().lower()
        if clean_effort not in VALID_REASONING_EFFORTS:
            raise ValueError("思考深度仅支持：默认（留空）、off、low、high、max。")
        pairs["reasoning_effort"] = clean_effort

    with get_conn() as conn:
        for k, v in pairs.items():
            conn.execute(
                """
                INSERT INTO ops_runtime_config(key, value, updated_at, updated_by)
                VALUES (?,?,?,?)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = excluded.updated_at,
                    updated_by = excluded.updated_by
                """,
                (k, v, now, actor_name),
            )
    record_audit_log(
        actor_ctx=actor_ctx,
        category="runtime",
        action="更新模型与沙箱配置",
        target=clean_model or "恢复 .env 默认模型",
        result="success",
        detail={
            "base_url": clean_url or "(沿用 .env 默认)",
            "reasoning_effort": clean_effort if clean_effort is not None else "(未变更)",
            "request_timeout_seconds": int(request_timeout_seconds),
            "number_whitelist_enabled": bool(number_whitelist_enabled),
        },
    )
    return get_runtime_config_public()


def test_runtime_connectivity(actor_ctx: dict[str, Any]) -> dict[str, Any]:
    """执行只读运行环境与推理端点连通性检测（不暴露密钥，不写业务库）。"""
    eff = get_effective_llm_settings()
    checks: list[dict[str, Any]] = []

    checks.append(
        {
            "item": "模型 API Key 凭据状态",
            "ok": eff["key_configured"],
            "detail": (
                f"已配置（{eff['api_key_masked']} · 来源：{eff['api_key_source_label']}）"
                if eff["key_configured"]
                else "未配置模型密钥，请在运营后台「模型与密钥配置」填写或在本机 .env 配置 DEEPSEEK_API_KEY"
            ),
        }
    )

    mcp_script = ROOT / "backend" / "mcp_server.py"
    checks.append(
        {
            "item": "只读药学 MCP 工具服务",
            "ok": mcp_script.is_file(),
            "detail": f"共 {len(MCP_TOOL_CATALOG)} 个只读工具就绪" if mcp_script.is_file() else "未找到 mcp_server.py",
        }
    )

    with get_conn() as conn:
        enabled_skills = conn.execute("SELECT COUNT(*) FROM ops_skills WHERE enabled = 1").fetchone()[0]
        org_count = conn.execute("SELECT COUNT(*) FROM orgs").fetchone()[0]
    checks.append(
        {
            "item": "数据底座与技能表状态",
            "ok": org_count > 0 and enabled_skills > 0,
            "detail": f"已映射 {org_count} 家机构，已启用 {enabled_skills} 个药事技能",
        }
    )

    parsed = urlsplit(str(eff["base_url"]))
    host = parsed.hostname or ""
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    t0 = time.monotonic()
    tcp_ok = False
    tcp_detail = ""
    if not host:
        tcp_detail = "推理端点主机名为空"
    else:
        try:
            with socket.create_connection((host, port), timeout=3.0):
                ms = round((time.monotonic() - t0) * 1000)
                tcp_ok = True
                tcp_detail = f"已连通 {host}:{port}（TCP 耗时 {ms} ms）"
        except OSError as exc:
            tcp_detail = f"无法连接 {host}:{port}（{exc.__class__.__name__}，若为内网示例地址属预期）"
    checks.append(
        {
            "item": f"推理端点连通性（{eff['deployment_mode']}）",
            "ok": tcp_ok,
            "detail": tcp_detail,
        }
    )

    office_st = _get_office_status()
    checks.append(
        {
            "item": "本地 Office 离线引擎",
            "ok": bool(office_st["ready"]),
            "detail": office_st["message"],
        }
    )

    overall_ok = all(c["ok"] for c in checks)
    record_audit_log(
        actor_ctx=actor_ctx,
        category="runtime",
        action="执行模型与沙箱自检",
        target=str(eff["base_url"]),
        result="success" if overall_ok else "failed",
        detail={"passed": sum(1 for c in checks if c["ok"]), "total": len(checks)},
    )
    return {"ok": overall_ok, "checked_at": _now_iso(), "checks": checks}


def get_ops_overview() -> dict[str, Any]:
    with get_conn() as conn:
        acc_total = conn.execute("SELECT COUNT(*) FROM ops_accounts").fetchone()[0]
        acc_active = conn.execute("SELECT COUNT(*) FROM ops_accounts WHERE status = 'active'").fetchone()[0]
        role_total = conn.execute("SELECT COUNT(*) FROM ops_roles").fetchone()[0]
        skill_total = conn.execute("SELECT COUNT(*) FROM ops_skills").fetchone()[0]
        skill_enabled = conn.execute("SELECT COUNT(*) FROM ops_skills WHERE enabled = 1").fetchone()[0]
        org_total = conn.execute("SELECT COUNT(*) FROM orgs").fetchone()[0]
        ygt_total = conn.execute("SELECT COUNT(DISTINCT ygt_id) FROM orgs").fetchone()[0]
        audit_total = conn.execute("SELECT COUNT(*) FROM ops_audit_logs").fetchone()[0]
        audit_blocked = conn.execute("SELECT COUNT(*) FROM ops_audit_logs WHERE result = 'blocked'").fetchone()[0]
        agent_runs = conn.execute("SELECT COUNT(*) FROM ops_audit_logs WHERE category = 'agent'").fetchone()[0]
        shortage_open = conn.execute(
            "SELECT COUNT(*) FROM patient_shortage_requests WHERE status IN ('待核实', '处理中')"
        ).fetchone()[0]

    return {
        "kpi": {
            "accounts_active": acc_active,
            "accounts_total": acc_total,
            "roles_total": role_total,
            "skills_enabled": skill_enabled,
            "skills_total": skill_total,
            "orgs_total": org_total,
            "ygt_total": ygt_total,
            "audit_total": audit_total,
            "audit_blocked": audit_blocked,
            "agent_runs": agent_runs,
            "shortage_open": shortage_open,
        },
        "runtime": get_runtime_config_public(),
        "recent_audits": list_audit_logs(limit=8),
        "permission_catalog": list(ALL_PERMISSIONS),
        "mcp_tools": list(MCP_TOOL_CATALOG),
    }
