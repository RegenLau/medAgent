"""路径、模型端点、演示身份与系统常量配置。"""

from __future__ import annotations

import os
from pathlib import Path
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.environ.get("PHARMACY_DATA_DIR", ROOT / ".local")).resolve()
DB_PATH = DATA_DIR / "pharmacy_dsh.sqlite3"
REPORTS_DIR = DATA_DIR / "reports"
SAMPLES_DIR = Path(os.environ.get("PHARMACY_SAMPLES_DIR", ROOT / "样例")).resolve()
SKILLS_DIR = ROOT / ".dsh" / "skills"
STATIC_DIR = ROOT / "backend" / "static"

SNAPSHOT_DATE = "2026-11-28"
MONTHS = ("2026-11", "2026-10", "2026-09")
DEFAULT_MONTH = "2026-11"

PROVINCE_SCOPE = "hubei"
PROVINCE_NAME = "湖北省卫生健康委员会（试点监测）"
REDHEAD_TITLE = "湖北省药品供需监测与智能分析简报"

DEFAULT_MODEL = "deepseek-flash"
DEFAULT_BASE_URL = "https://api.deepseek.com/anthropic"

# AI 数智人药师后台 /medicines/quick-config 实测全量 37 个说明书配置字段（按官方序号 1-37）
MONOGRAPH_37_FIELDS: tuple[tuple[str, str, str], ...] = (
    ("commonName", "通用名", "名称与标识"),
    ("drugName", "药品名称", "名称与标识"),
    ("ingredients", "成份", "成分与临床适应"),
    ("indication", "适应症", "成分与临床适应"),
    ("spec", "规格", "成分与临床适应"),
    ("dosage", "用法用量", "用法与安全警示"),
    ("adverseReaction", "不良反应", "用法与安全警示"),
    ("contraindication", "禁忌", "用法与安全警示"),
    ("warnings", "警示语", "用法与安全警示"),
    ("precaution", "注意事项", "用法与安全警示"),
    ("warningsPregnancy", "孕妇及哺乳期妇女用药", "特殊人群专项"),
    ("warningsChildren", "儿童用药", "特殊人群专项"),
    ("warningsOlder", "老年用药", "特殊人群专项"),
    ("warningsSpecial", "其他特殊人群用药", "特殊人群专项"),
    ("interaction", "药物相互作用", "用法与安全警示"),
    ("overUse", "药物过量", "用法与安全警示"),
    ("clinicalResearch", "临床试验", "药理与临床研究"),
    ("toxicology", "药理毒理", "药理与临床研究"),
    ("dmpk", "药代动力学", "药理与临床研究"),
    ("isRx", "处方药", "名称与标识"),
    ("functionCategory", "作用类别", "成分与临床适应"),
    ("characters", "性状", "成分与临床适应"),
    ("storage", "贮藏", "储运与效期标准"),
    ("expireDate", "有效期", "储运与效期标准"),
    ("approvalDate", "核准日期", "储运与效期标准"),
    ("executiveStandard", "执行标准", "储运与效期标准"),
    ("licenseInfo", "批准文号", "名称与标识"),
    ("en", "英文名称", "名称与标识"),
    ("mahFullName", "名称", "版本与企业主体"),
    ("mahPhone", "电话号码", "版本与企业主体"),
    ("presType", "处方类型", "名称与标识"),
    ("packageMethod", "包装", "储运与效期标准"),
    ("amendDate", "说明书修订日期", "版本与企业主体"),
    ("mahFax", "传真号码", "版本与企业主体"),
    ("mahName", "上市许可持有人", "版本与企业主体"),
    ("domesticContact", "境内联系机构", "版本与企业主体"),
    ("enterpriseName", "生产企业", "版本与企业主体"),
)

MONOGRAPH_FIELD_KEYS: tuple[str, ...] = tuple(k for k, _, _ in MONOGRAPH_37_FIELDS)


def get_llm_settings() -> dict[str, str | bool]:
    """实时读取环境变量与 .env 配置；环境变量优先。"""
    local = dotenv_values(ROOT / ".env") if (ROOT / ".env").is_file() else {}
    api_key = (
        os.environ.get("DEEPSEEK_API_KEY") or local.get("DEEPSEEK_API_KEY") or ""
    ).strip()
    model = (
        os.environ.get("DEEPSEEK_MODEL")
        or local.get("DEEPSEEK_MODEL")
        or DEFAULT_MODEL
    ).strip()
    base_url = (
        os.environ.get("DEEPSEEK_BASE_URL")
        or local.get("DEEPSEEK_BASE_URL")
        or DEFAULT_BASE_URL
    ).strip()
    is_local_endpoint = any(
        host in base_url.lower()
        for host in ("127.0.0.1", "localhost", "10.", "172.", "192.168.")
    )
    return {
        "api_key": api_key,
        "key_configured": bool(api_key),
        "model": model,
        "base_url": base_url,
        "deployment_mode": "省内私有本地算力" if is_local_endpoint else "DeepSeek API（支持一键切换省内本地算力）",
    }
