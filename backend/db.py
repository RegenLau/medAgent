"""SQLite 三源融合数据底座（对齐云药房 v1.8、审方中心 v1.5 与 AI 数智人药师 37 字段说明书）。"""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from typing import Iterator

from .config import DATA_DIR, DB_PATH, MONOGRAPH_FIELD_KEYS, REPORTS_DIR


def _monograph_columns_sql() -> str:
    return ",\n    ".join(f'"{k}" TEXT DEFAULT \'\'' for k in MONOGRAPH_FIELD_KEYS)


SCHEMA_SQL = f"""
-- 1. 机构映射与云药房 2.1 医共体成员信息 (ygt_org_info + 审方 licNo + AI药师医院ID)
CREATE TABLE IF NOT EXISTS orgs (
    std_org_id TEXT PRIMARY KEY,
    dept_id TEXT NOT NULL UNIQUE,
    ygt_id TEXT NOT NULL,
    ygt_name TEXT NOT NULL,
    dept_name TEXT NOT NULL,
    hosp_level TEXT NOT NULL,
    hospital_id TEXT NOT NULL,
    uscc TEXT NOT NULL,
    lead_id TEXT DEFAULT '',
    is_ld_org TEXT NOT NULL,
    area_code TEXT NOT NULL,
    area_name TEXT NOT NULL,
    lic_no TEXT NOT NULL UNIQUE,
    qany_hospital_id TEXT DEFAULT '',
    address TEXT DEFAULT '',
    leader TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    status TEXT DEFAULT '0'
);

-- 2. AI 数智人药师药品主数据与三源编码映射 (/medicines/base + /ins/category)
CREATE TABLE IF NOT EXISTS drug_master (
    std_drug_id TEXT PRIMARY KEY,
    gw_drug_dir_id TEXT NOT NULL,
    medicare_code TEXT NOT NULL,
    license_info TEXT NOT NULL,
    barcode_69 TEXT NOT NULL,
    common_name TEXT NOT NULL,
    trade_name TEXT DEFAULT '',
    dose_form TEXT NOT NULL,
    spec TEXT NOT NULL,
    pkg_spec TEXT NOT NULL,
    pkg_unit TEXT NOT NULL,
    convrat INTEGER NOT NULL DEFAULT 1,
    manufacturer TEXT NOT NULL,
    drug_type TEXT NOT NULL,            -- 1西药 2中成药 3中草药（对齐云药房 v1.8）
    category_l1 TEXT NOT NULL,          -- 14类西药 / 11类中成药
    category_l2 TEXT NOT NULL,
    release_type TEXT NOT NULL,         -- 普通制剂 / 缓控释制剂 / 口服液体 / 吸入制剂 / 注射剂
    storage_mode TEXT NOT NULL,         -- normal / cool / cold_chain / light_shield
    storage_note TEXT NOT NULL,
    pediatric_tag TEXT NOT NULL,        -- 适用 / 慎用 / 禁用 / 未明确
    pregnancy_tag TEXT NOT NULL,
    elderly_tag TEXT NOT NULL,
    substitution_group TEXT NOT NULL,   -- 同成分/同治疗备选组
    purchase_price REAL NOT NULL,
    retail_price REAL NOT NULL,
    audit_status TEXT NOT NULL DEFAULT '已审核',
    reviewed_by TEXT NOT NULL DEFAULT '湖北省药学专家审核组',
    amend_date TEXT NOT NULL,
    image_url TEXT DEFAULT '',
    is_essential_drug INTEGER NOT NULL DEFAULT 0,
    essential_batch TEXT DEFAULT '',
    shortage_watch_category TEXT NOT NULL DEFAULT ''
);

-- 3. AI 数智人药师完整 37 字段说明书表 (/medicines/quick-config)
CREATE TABLE IF NOT EXISTS drug_monographs (
    std_drug_id TEXT PRIMARY KEY REFERENCES drug_master(std_drug_id),
    display_indication_label TEXT NOT NULL DEFAULT '适应症',
    population_fallback_note TEXT DEFAULT '',
    source_system TEXT NOT NULL DEFAULT 'AI数智人药师知识库 v3.1.26',
    {_monograph_columns_sql()}
);

-- 4. AI 数智人药师用药相互作用表 (/interactionList)
CREATE TABLE IF NOT EXISTS drug_interactions (
    id TEXT PRIMARY KEY,
    drug_a_common TEXT NOT NULL,
    drug_b_common TEXT NOT NULL,
    risk_level TEXT NOT NULL,           -- 禁用 / 重度 / 监测治疗 / 关注
    detail TEXT NOT NULL,
    monograph_basis TEXT NOT NULL,
    source_hospital TEXT NOT NULL
);

-- 5. 云药房 2.2 & 2.3 医共体统一目录与成员单位院内目录
CREATE TABLE IF NOT EXISTS ygt_drug_directory (
    id TEXT PRIMARY KEY,
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    std_drug_id TEXT NOT NULL REFERENCES drug_master(std_drug_id),
    gw_drug_dir_id TEXT NOT NULL,
    province_id TEXT NOT NULL,
    is_unified_using TEXT NOT NULL DEFAULT '1',
    purchase_price REAL NOT NULL,
    company_name_ps TEXT NOT NULL,
    offline_flag TEXT NOT NULL DEFAULT '0'
);

-- 6. 云药房 2.6 HIS 院内库存 (his_hos_drug_inventory)
CREATE TABLE IF NOT EXISTS his_hos_drug_inventory (
    id TEXT PRIMARY KEY,
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    hosp_id TEXT NOT NULL,
    hosp_name TEXT NOT NULL,
    hosp_campus_area_name TEXT NOT NULL DEFAULT '总院区',
    std_drug_id TEXT NOT NULL REFERENCES drug_master(std_drug_id),
    procurecatalog_id TEXT NOT NULL,
    center_code TEXT NOT NULL,
    drug_code TEXT DEFAULT '',
    his_code TEXT NOT NULL,
    hosp_list_id TEXT NOT NULL,
    inventory_num REAL NOT NULL,
    threshold_num REAL NOT NULL,
    expend_num REAL NOT NULL,           -- 核定口径：近30天发药净消耗（包装单位）
    batch_no TEXT NOT NULL,
    produce_date TEXT NOT NULL,
    expire_date TEXT NOT NULL,
    inventory_date TEXT NOT NULL,
    remaining_days_raw INTEGER NOT NULL,
    lead_time_days INTEGER NOT NULL DEFAULT 5,
    review_cycle_days INTEGER NOT NULL DEFAULT 7,
    company_name_ps TEXT NOT NULL
);

-- 7. 患者小程序缺药登记表（独立于机构余缺登记，防重复计量）
CREATE TABLE IF NOT EXISTS patient_shortage_requests (
    id TEXT PRIMARY KEY,
    request_no TEXT NOT NULL UNIQUE,
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    std_drug_id TEXT NOT NULL REFERENCES drug_master(std_drug_id),
    patient_alias TEXT NOT NULL,
    age_group TEXT NOT NULL,            -- 儿童 / 成人 / 老年
    source_channel TEXT NOT NULL,       -- 拍药盒OCR / 扫69码 / 搜索选药 / 处方码识别
    requested_qty INTEGER NOT NULL DEFAULT 1,
    requested_unit TEXT NOT NULL,
    expected_date TEXT NOT NULL,
    created_at TEXT NOT NULL,
    submitted_at TEXT NOT NULL DEFAULT '',
    verify_type TEXT NOT NULL DEFAULT '待核实', -- 待核实 / 临时断货 / 院内未配备 / 规格不符
    status TEXT NOT NULL DEFAULT '待核实',      -- 待核实 / 处理中 / 已满足 / 未解决
    resolution_note TEXT DEFAULT '',
    linked_surplus_id TEXT DEFAULT '',
    linked_dispatch_id TEXT DEFAULT '',
    alternative_drug_id TEXT DEFAULT '',
    pharmacist_reviewed INTEGER NOT NULL DEFAULT 0,
    resolved_at TEXT DEFAULT '',
    pickup_method TEXT NOT NULL DEFAULT '乡镇卫生院取药',
    delivery_address TEXT NOT NULL DEFAULT '',
    evidence_files_json TEXT NOT NULL DEFAULT '[]',
    workflow_stage TEXT NOT NULL DEFAULT 'submitted',
    workflow_timeline_json TEXT NOT NULL DEFAULT '[]'
);

-- 患者演示浏览器与登记回执关联。只保存随机凭据摘要。
CREATE TABLE IF NOT EXISTS patient_receipts (
    request_id TEXT PRIMARY KEY REFERENCES patient_shortage_requests(id) ON DELETE CASCADE,
    owner_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_receipt_owner ON patient_receipts(owner_hash);

-- 供本院审批药师按单回电。联系方式与台账、报表和智能体数据分开读取。
CREATE TABLE IF NOT EXISTS patient_shortage_contacts (
    request_id TEXT PRIMARY KEY REFERENCES patient_shortage_requests(id) ON DELETE CASCADE,
    phone TEXT NOT NULL
);

-- 8. 云药房 2.4 余缺药品登记表 (ygt_hos_drug_dir_surplus_detail)
CREATE TABLE IF NOT EXISTS ygt_surplus_detail (
    id TEXT PRIMARY KEY,
    apply_no TEXT NOT NULL,
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    yljg_id TEXT NOT NULL,
    yljg_name TEXT NOT NULL,
    std_drug_id TEXT NOT NULL REFERENCES drug_master(std_drug_id),
    gw_drug_dir_id TEXT NOT NULL,
    document_type TEXT NOT NULL,        -- 1积压 2短缺
    state TEXT NOT NULL,                -- 0待提交 1已提交 2已上报 3已撤单 4调拨中 5已完成
    batch_no TEXT NOT NULL,
    expire_date TEXT NOT NULL,
    report_quantity INTEGER NOT NULL,
    dbz_quantity INTEGER NOT NULL DEFAULT 0,
    ydb_quantity INTEGER NOT NULL DEFAULT 0,
    kdb_quantity INTEGER NOT NULL DEFAULT 0,
    contact_person TEXT NOT NULL,
    contact_phone TEXT NOT NULL,
    r_add_time TEXT NOT NULL
);

-- 9. 云药房 2.5 余缺调度申请表 (ygt_hos_drug_dir_dispatch_apply)
CREATE TABLE IF NOT EXISTS ygt_dispatch_apply (
    id TEXT PRIMARY KEY,
    apply_id TEXT NOT NULL REFERENCES ygt_surplus_detail(id),
    dispatch_apply_no TEXT NOT NULL,
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    grant_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    std_drug_id TEXT NOT NULL REFERENCES drug_master(std_drug_id),
    transfer_quantity INTEGER NOT NULL,
    state TEXT NOT NULL,                -- 0待提交 1待审核 2审核通过 3审核不通过
    response_state TEXT NOT NULL,       -- 0待响应 1出库响应 2入库响应
    submit_time TEXT NOT NULL,
    outbound_time TEXT DEFAULT '',
    warehouse_time TEXT DEFAULT '',
    out_quantity INTEGER NOT NULL DEFAULT 0,
    in_quantity INTEGER NOT NULL DEFAULT 0,
    out_batch_no TEXT DEFAULT '',
    out_expire_date TEXT DEFAULT '',
    ym_out_status TEXT NOT NULL DEFAULT '0',
    ym_in_status TEXT NOT NULL DEFAULT '0',
    his_call_status TEXT NOT NULL DEFAULT '0'
);

-- 10. 审方中心 2.1 脱敏门急诊处方明细 (outp_pres_detail，强制去标识化，不落真实身份证号)
CREATE TABLE IF NOT EXISTS outp_pres_detail_clean (
    id TEXT PRIMARY KEY,
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    lic_no TEXT NOT NULL,
    pres_no TEXT NOT NULL,
    pres_date TEXT NOT NULL,
    visit_type TEXT NOT NULL,           -- 门诊 / 急诊
    dept_name TEXT NOT NULL,
    patient_hash TEXT NOT NULL,         -- SHA-256 脱敏哈希，严禁存真实身份证号
    gender TEXT NOT NULL,
    age_group TEXT NOT NULL,            -- 儿童 / 成人 / 老年
    diag_name TEXT NOT NULL,
    diag_code TEXT DEFAULT '',
    std_drug_id TEXT NOT NULL REFERENCES drug_master(std_drug_id),
    raw_drug_code TEXT NOT NULL,        -- 保留原始上报码（用于检出 23个1 占位脏数据）
    disp_qty REAL NOT NULL,
    disp_unit TEXT NOT NULL,
    pres_warn_level TEXT NOT NULL,      -- 禁用 / 不推荐 / 慎用 / 关注 / 合理
    drug_warn_level TEXT NOT NULL,
    drug_prob_type TEXT DEFAULT '',
    phar_status TEXT NOT NULL,
    is_narcotic TEXT NOT NULL DEFAULT '0',
    is_psychotropic TEXT NOT NULL DEFAULT '0'
);

-- 11. 审方中心 2.2 审方干预日报汇总 (audit_intervention_summary)
CREATE TABLE IF NOT EXISTS audit_intervention_summary (
    id TEXT PRIMARY KEY,                -- licNo-YYYY-MM-DD（原表无机构列，靠ID/审计映射）
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    stat_date TEXT NOT NULL,
    total_cnt INTEGER NOT NULL,
    sys_bad_cnt INTEGER NOT NULL,
    sys_bad_rate_reported TEXT NOT NULL,
    sys_stop_cnt INTEGER NOT NULL,
    sys_stop_rate_reported TEXT NOT NULL,
    phar_audit_cnt INTEGER NOT NULL,
    phar_audit_rate_reported TEXT NOT NULL,
    phar_fix_cnt INTEGER NOT NULL,
    phar_fix_rate_reported TEXT NOT NULL,
    phar_fix_ok_cnt INTEGER NOT NULL,
    phar_fix_ok_rate_reported TEXT NOT NULL,
    void_cnt INTEGER NOT NULL DEFAULT 0,
    left_cnt INTEGER NOT NULL DEFAULT 0,
    ok_cnt INTEGER NOT NULL,
    ok_rate_reported TEXT NOT NULL
);

-- 12. 红头报告与专报任务表
CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    template_type TEXT NOT NULL,        -- provincial_monthly / hospital_monthly / topic_brief
    month TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL,               -- queued / running / ready / failed
    facts_json TEXT NOT NULL,
    draft_json TEXT DEFAULT '',
    docx_path TEXT DEFAULT '',
    error TEXT DEFAULT '',
    model TEXT DEFAULT '',
    tools_used_json TEXT DEFAULT '[]',
    verified_numbers INTEGER NOT NULL DEFAULT 0,
    report_style TEXT NOT NULL DEFAULT 'visual',
    read_notified INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS monthly_report_focus (
    report_id TEXT PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
    focus TEXT NOT NULL
);

-- 13. 药事智能体 DSH 对话与专题归档表
CREATE TABLE IF NOT EXISTS agent_sessions (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    messages_json TEXT NOT NULL DEFAULT '[]',
    last_facts_json TEXT NOT NULL DEFAULT '{{}}'
);

-- 13B. 药事智能体持久化多轮会话线程表（关联 DeepSeek Harness JSONL 会话）
CREATE TABLE IF NOT EXISTS agent_threads (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    portal TEXT NOT NULL DEFAULT 'commission',
    month TEXT NOT NULL,
    title TEXT NOT NULL,
    sdk_session_id TEXT NOT NULL,
    sdk_session_ready INTEGER NOT NULL DEFAULT 0,
    reasoning_effort TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    turns_json TEXT NOT NULL DEFAULT '[]'
);

-- 13C. 工作台上传图片与文档附件索引表（按机构范围隔离）
CREATE TABLE IF NOT EXISTS agent_attachments (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    kind TEXT NOT NULL,                -- image / document
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_path TEXT NOT NULL,
    extracted_text TEXT NOT NULL DEFAULT '',
    preview_images_json TEXT NOT NULL DEFAULT '[]',
    office_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

-- 13D. 预设问数结果缓存表（按数据指纹自动校验与失效，不存假数据）
CREATE TABLE IF NOT EXISTS agent_preset_cache (
    cache_key TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    month TEXT NOT NULL,
    skill_id TEXT NOT NULL,
    question TEXT NOT NULL,
    data_fingerprint TEXT NOT NULL,
    model TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- 14. 运营后台：角色与权限矩阵表
CREATE TABLE IF NOT EXISTS ops_roles (
    role_id TEXT PRIMARY KEY,
    role_name TEXT NOT NULL,
    portal_type TEXT NOT NULL,          -- admin / commission / hospital
    description TEXT NOT NULL DEFAULT '',
    permissions_json TEXT NOT NULL DEFAULT '[]',
    is_builtin INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

-- 15. 运营后台：演示与试点账号表
CREATE TABLE IF NOT EXISTS ops_accounts (
    account_id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    role_id TEXT NOT NULL REFERENCES ops_roles(role_id),
    scope_id TEXT NOT NULL,
    org_label TEXT NOT NULL DEFAULT '',
    phone TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active', -- active / disabled
    last_login_at TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 16. 运营后台：药事智能体技能配置表
CREATE TABLE IF NOT EXISTS ops_skills (
    skill_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'chat', -- chat / report
    description TEXT NOT NULL DEFAULT '',
    prompt_template TEXT NOT NULL DEFAULT '',
    instruction_md TEXT NOT NULL DEFAULT '',
    allowed_portals_json TEXT NOT NULL DEFAULT '["commission","hospital"]',
    allowed_tools_json TEXT NOT NULL DEFAULT '[]',
    required_tool TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    version TEXT NOT NULL DEFAULT 'v1.0',
    is_builtin INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 100,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '系统预置'
);

-- 17. 运营后台：模型与合规运行配置表（严禁落库 API Key）
CREATE TABLE IF NOT EXISTS ops_runtime_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '系统预置'
);

-- 18. 运营后台：安全审计与操作留痕表
CREATE TABLE IF NOT EXISTS ops_audit_logs (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    scope TEXT NOT NULL,
    category TEXT NOT NULL,             -- account / role / skill / runtime / org / shortage / agent / report / system
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    result TEXT NOT NULL,               -- success / blocked / failed
    detail_json TEXT NOT NULL DEFAULT '{{}}'
);

-- 19. 卫健委监管：医疗机构采购计划与企业配送履约记录表（支持完成率、时效、市州横纵向对比）
CREATE TABLE IF NOT EXISTS drug_delivery_orders (
    id TEXT PRIMARY KEY,
    order_no TEXT NOT NULL UNIQUE,
    order_month TEXT NOT NULL,          -- YYYY-MM (2026-09 / 2026-10 / 2026-11)
    order_date TEXT NOT NULL,           -- YYYY-MM-DD
    expected_delivery_date TEXT NOT NULL,
    actual_delivery_date TEXT DEFAULT '',
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    city_code TEXT NOT NULL,            -- 4212 / 4228
    city_name TEXT NOT NULL,            -- 咸宁市 / 恩施州
    county_code TEXT NOT NULL,          -- 421222 / 422828
    county_name TEXT NOT NULL,          -- 通城县 / 鹤峰县
    std_drug_id TEXT NOT NULL REFERENCES drug_master(std_drug_id),
    company_name_ps TEXT NOT NULL,      -- 配送企业名称
    plan_qty INTEGER NOT NULL,          -- 采购计划数量（包装单位）
    delivered_qty INTEGER NOT NULL,     -- 实际配送入库数量
    delivery_hours REAL NOT NULL,       -- 实际配送响应时长（小时）
    sla_hours INTEGER NOT NULL DEFAULT 48, -- 承诺配送时限（急抢救/冷链24h，常规48h，山区基层72h）
    status TEXT NOT NULL,               -- 按期足量 / 延迟送达 / 部分缺配 / 超期未到
    is_shortage_drug INTEGER NOT NULL DEFAULT 0,
    delay_reason TEXT DEFAULT ''
);

-- 20. 卫健委监管：去年同期门急诊药品用量基线表（支持按说明书药理分类计算同比/环比异动）
CREATE TABLE IF NOT EXISTS drug_usage_yoy_baseline (
    id TEXT PRIMARY KEY,
    stat_month TEXT NOT NULL,           -- 对应当年月份 2026-09 / 2026-10 / 2026-11
    baseline_month TEXT NOT NULL,       -- 去年同期月份 2025-09 / 2025-10 / 2025-11
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    std_drug_id TEXT NOT NULL REFERENCES drug_master(std_drug_id),
    yoy_pres_count INTEGER NOT NULL,
    yoy_disp_qty REAL NOT NULL
);

-- 21. 数据治理：医疗机构原始药品目录清洗与 AI 数字人知识库标准标注记录表
CREATE TABLE IF NOT EXISTS catalog_governance_records (
    id TEXT PRIMARY KEY,
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    std_drug_id TEXT NOT NULL REFERENCES drug_master(std_drug_id),
    raw_his_code TEXT NOT NULL,
    raw_drug_name TEXT NOT NULL,
    raw_spec TEXT NOT NULL,
    raw_medicare_code TEXT NOT NULL,
    issue_type TEXT NOT NULL,           -- 正常映射 / 假医保码占位 / 规格书写不规范 / 商品名混填 / 重复建档 / 缺失警示标注
    governance_status TEXT NOT NULL,    -- 已清洗标注 / 待人工复核
    annotated_tags_json TEXT NOT NULL DEFAULT '[]',
    cleaned_summary TEXT NOT NULL DEFAULT '',
    cleaned_at TEXT NOT NULL
);

-- 22. 省级自定义处方审核规则库（内置湖北省第一批 43 种重点监控药品规则与基层通用规则，支持实时启停与新增）
CREATE TABLE IF NOT EXISTS provincial_audit_rules (
    id TEXT PRIMARY KEY,
    rule_code TEXT NOT NULL UNIQUE,
    rule_name TEXT NOT NULL,
    category TEXT NOT NULL,             -- 官方 10 类（适应症/药品用量/疗程/禁忌证/相互作用/溶媒选择/给药途径/特殊人群/皮试要求/特殊药品处方量）或基层通用分类
    severity TEXT NOT NULL,             -- 禁用 / 重度 / 警示
    popup_type TEXT NOT NULL DEFAULT '警示', -- 拦截 / 拦截/警示 / 警示（省卫健委审方弹框口径）
    rule_source TEXT NOT NULL DEFAULT '湖北省卫健委自定义规则库',
    rule_batch TEXT NOT NULL DEFAULT 'custom', -- batch1_monitored / grassroots_demo / custom
    drug_seq INTEGER NOT NULL DEFAULT 0, -- 官方第一批序号 1-43，其余为 0
    drug_generic_name TEXT NOT NULL DEFAULT '', -- 官方药品通用名称
    target_drug_keyword TEXT NOT NULL DEFAULT '',
    target_diag_keyword TEXT NOT NULL DEFAULT '',
    target_age_group TEXT NOT NULL DEFAULT '',
    condition_desc TEXT NOT NULL,
    action_advice TEXT NOT NULL,
    reference_basis TEXT NOT NULL DEFAULT '说明书',
    enabled INTEGER NOT NULL DEFAULT 1,
    is_builtin INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '省卫健委药政处'
);

-- 25. 配送企业监管：季度/月度通报邮件推送留痕表（推送医保、药监等协同部门）
CREATE TABLE IF NOT EXISTS delivery_report_dispatches (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    period_label TEXT NOT NULL,
    recipient_dept TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    format_type TEXT NOT NULL DEFAULT 'pdf',
    schedule_mode TEXT NOT NULL DEFAULT 'manual',
    report_title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '已推送（演练留痕）',
    dispatched_at TEXT NOT NULL,
    dispatched_by TEXT NOT NULL DEFAULT '省卫健委药政处',
    note TEXT NOT NULL DEFAULT ''
);

-- 22b. 重点监控合理用药专题抽查处方样本表（独立于门急诊基础统计基线，专供双轨处方抽查与第一批 43 种规则实时命中演示）
CREATE TABLE IF NOT EXISTS monitored_audit_prescriptions (
    id TEXT PRIMARY KEY,
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    lic_no TEXT NOT NULL,
    pres_no TEXT NOT NULL,
    pres_date TEXT NOT NULL,
    visit_type TEXT NOT NULL,
    dept_name TEXT NOT NULL,
    patient_hash TEXT NOT NULL,
    gender TEXT NOT NULL,
    age_group TEXT NOT NULL,
    diag_name TEXT NOT NULL,
    diag_code TEXT NOT NULL,
    std_drug_id TEXT NOT NULL REFERENCES drug_master(std_drug_id),
    raw_drug_code TEXT NOT NULL,
    disp_qty REAL NOT NULL,
    disp_unit TEXT NOT NULL,
    pres_warn_level TEXT NOT NULL,
    drug_warn_level TEXT NOT NULL,
    drug_prob_type TEXT DEFAULT '',
    rule_target_hint TEXT NOT NULL DEFAULT '',
    phar_status TEXT NOT NULL,
    is_narcotic TEXT DEFAULT '0',
    is_psychotropic TEXT DEFAULT '0'
);

-- 23. 卫健委公卫监测：五大症候群药品异动预警表（基于药品销量异动研判疾病趋势）
CREATE TABLE IF NOT EXISTS syndrome_warning_snapshots (
    id TEXT PRIMARY KEY,
    stat_month TEXT NOT NULL,           -- 2026-09 / 2026-10 / 2026-11
    std_org_id TEXT NOT NULL REFERENCES orgs(std_org_id),
    syndrome_code TEXT NOT NULL,        -- respiratory_fever / diarrhea / fever_rash / fever_hemorrhage / encephalitis_meningitis
    syndrome_name TEXT NOT NULL,
    current_qty REAL NOT NULL,
    prev_qty REAL NOT NULL,
    yoy_qty REAL NOT NULL,
    sentinel_drugs_json TEXT NOT NULL DEFAULT '[]',
    clinical_signal TEXT NOT NULL DEFAULT ''
);

-- 24. 卫健委公卫监测：五大症候群预警阈值与哨点监测规则配置表（支持现场调参、启停与即时重算）
CREATE TABLE IF NOT EXISTS syndrome_monitoring_rules (
    syndrome_code TEXT PRIMARY KEY,
    syndrome_name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    red_yoy_pct REAL NOT NULL DEFAULT 35.0,
    red_mom_pct REAL NOT NULL DEFAULT 30.0,
    amber_yoy_pct REAL NOT NULL DEFAULT 18.0,
    amber_mom_pct REAL NOT NULL DEFAULT 15.0,
    sentinel_drugs_json TEXT NOT NULL DEFAULT '[]',
    clinical_signal_note TEXT NOT NULL DEFAULT '',
    response_advice TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 10,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '省卫健委药政处'
);

-- 25. 配送企业监管：季度/月度通报邮件推送留痕表（推送医保、药监等协同部门）
CREATE TABLE IF NOT EXISTS delivery_report_dispatches (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    period_label TEXT NOT NULL,
    recipient_dept TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    format_type TEXT NOT NULL DEFAULT 'pdf',
    schedule_mode TEXT NOT NULL DEFAULT 'manual',
    report_title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '已推送（演练留痕）',
    dispatched_at TEXT NOT NULL,
    dispatched_by TEXT NOT NULL DEFAULT '省卫健委药政处',
    note TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_inv_org_drug ON his_hos_drug_inventory(std_org_id, std_drug_id);
CREATE INDEX IF NOT EXISTS idx_req_org_created ON patient_shortage_requests(std_org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pres_org_date ON outp_pres_detail_clean(std_org_id, pres_date);
CREATE INDEX IF NOT EXISTS idx_pres_drug_date ON outp_pres_detail_clean(std_drug_id, pres_date);
CREATE INDEX IF NOT EXISTS idx_audit_org_date ON audit_intervention_summary(std_org_id, stat_date);
CREATE INDEX IF NOT EXISTS idx_ops_acc_scope ON ops_accounts(scope_id, status);
CREATE INDEX IF NOT EXISTS idx_ops_audit_created ON ops_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ops_audit_cat ON ops_audit_logs(category, result);
CREATE INDEX IF NOT EXISTS idx_agent_threads_scope ON agent_threads(scope, portal, month, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_att_scope ON agent_attachments(scope, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_month_org ON drug_delivery_orders(order_month, std_org_id);
CREATE INDEX IF NOT EXISTS idx_delivery_company ON drug_delivery_orders(order_month, company_name_ps);
CREATE INDEX IF NOT EXISTS idx_yoy_month_org ON drug_usage_yoy_baseline(stat_month, std_org_id);
CREATE INDEX IF NOT EXISTS idx_gov_org_issue ON catalog_governance_records(std_org_id, issue_type);
CREATE INDEX IF NOT EXISTS idx_syn_month_org ON syndrome_warning_snapshots(stat_month, std_org_id);
CREATE INDEX IF NOT EXISTS idx_mon_pres_org_date ON monitored_audit_prescriptions(std_org_id, pres_date);
"""


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def init_schema() -> None:
    with get_conn() as conn:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.executescript(SCHEMA_SQL)
        cols = {r[1] for r in conn.execute("PRAGMA table_info(drug_master)").fetchall()}
        if "image_url" not in cols:
            conn.execute("ALTER TABLE drug_master ADD COLUMN image_url TEXT DEFAULT ''")
        if "is_essential_drug" not in cols:
            conn.execute("ALTER TABLE drug_master ADD COLUMN is_essential_drug INTEGER NOT NULL DEFAULT 0")
        if "essential_batch" not in cols:
            conn.execute("ALTER TABLE drug_master ADD COLUMN essential_batch TEXT DEFAULT ''")
        if "shortage_watch_category" not in cols:
            conn.execute("ALTER TABLE drug_master ADD COLUMN shortage_watch_category TEXT NOT NULL DEFAULT ''")

        req_cols = {r[1] for r in conn.execute("PRAGMA table_info(patient_shortage_requests)").fetchall()}
        if "submitted_at" not in req_cols:
            conn.execute("ALTER TABLE patient_shortage_requests ADD COLUMN submitted_at TEXT NOT NULL DEFAULT ''")
        if "pickup_method" not in req_cols:
            conn.execute("ALTER TABLE patient_shortage_requests ADD COLUMN pickup_method TEXT NOT NULL DEFAULT '乡镇卫生院取药'")
        if "delivery_address" not in req_cols:
            conn.execute("ALTER TABLE patient_shortage_requests ADD COLUMN delivery_address TEXT NOT NULL DEFAULT ''")
        if "evidence_files_json" not in req_cols:
            conn.execute("ALTER TABLE patient_shortage_requests ADD COLUMN evidence_files_json TEXT NOT NULL DEFAULT '[]'")
        if "workflow_stage" not in req_cols:
            conn.execute("ALTER TABLE patient_shortage_requests ADD COLUMN workflow_stage TEXT NOT NULL DEFAULT 'submitted'")
        if "workflow_timeline_json" not in req_cols:
            conn.execute("ALTER TABLE patient_shortage_requests ADD COLUMN workflow_timeline_json TEXT NOT NULL DEFAULT '[]'")

        rep_cols = {r[1] for r in conn.execute("PRAGMA table_info(reports)").fetchall()}
        if "report_style" not in rep_cols:
            conn.execute("ALTER TABLE reports ADD COLUMN report_style TEXT NOT NULL DEFAULT 'visual'")
        if "read_notified" not in rep_cols:
            conn.execute("ALTER TABLE reports ADD COLUMN read_notified INTEGER NOT NULL DEFAULT 0")

        rule_cols = {r[1] for r in conn.execute("PRAGMA table_info(provincial_audit_rules)").fetchall()}
        if "popup_type" not in rule_cols:
            conn.execute("ALTER TABLE provincial_audit_rules ADD COLUMN popup_type TEXT NOT NULL DEFAULT '警示'")
        if "reference_basis" not in rule_cols:
            conn.execute("ALTER TABLE provincial_audit_rules ADD COLUMN reference_basis TEXT NOT NULL DEFAULT '说明书'")
        if "rule_batch" not in rule_cols:
            conn.execute("ALTER TABLE provincial_audit_rules ADD COLUMN rule_batch TEXT NOT NULL DEFAULT 'custom'")
        if "drug_seq" not in rule_cols:
            conn.execute("ALTER TABLE provincial_audit_rules ADD COLUMN drug_seq INTEGER NOT NULL DEFAULT 0")
        if "drug_generic_name" not in rule_cols:
            conn.execute("ALTER TABLE provincial_audit_rules ADD COLUMN drug_generic_name TEXT NOT NULL DEFAULT ''")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_prov_rule_batch_seq ON provincial_audit_rules(rule_batch, drug_seq, rule_code)"
        )

        conn.execute(
            """
            UPDATE reports
            SET status = 'failed', error = '服务重启导致任务中断，可重新生成。'
            WHERE status IN ('queued', 'running')
            """
        )
