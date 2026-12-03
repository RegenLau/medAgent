"""路径、模型端点、演示身份与系统常量配置。"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import tempfile
from pathlib import Path
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.environ.get("PHARMACY_DATA_DIR", ROOT / ".local")).resolve()
DB_PATH = DATA_DIR / "pharmacy_dsh.sqlite3"
REPORTS_DIR = DATA_DIR / "reports"
DSH_SESSIONS_DIR = DATA_DIR / "dsh_sessions"
UPLOADS_DIR = DATA_DIR / "uploads"
OFFICE_CACHE_DIR = DATA_DIR / "office_cache"
DSH_RESOURCES_DIR = DATA_DIR / "dsh_resources"
LLM_SECRETS_PATH = DATA_DIR / "llm_secrets.json"
PACKAGED_SAMPLES_DIR = ROOT / "样例"
SAMPLES_DIR = Path(os.environ.get("PHARMACY_SAMPLES_DIR", DATA_DIR / "samples")).resolve()
SKILLS_DIR = ROOT / ".dsh" / "skills"
STATIC_DIR = ROOT / "backend" / "static"
SHORTAGE_STATIC_DIR = ROOT / "backend" / "static_shortage"
AGENT_STATIC_DIR = ROOT / "backend" / "static_agent"

SHORTAGE_SERVICE_URL = os.environ.get("SHORTAGE_SERVICE_URL", "http://127.0.0.1:8916").rstrip("/")
AGENT_SERVICE_URL = os.environ.get("AGENT_SERVICE_URL", "http://127.0.0.1:8917").rstrip("/")
ALLOWED_HOSTS: list[str] = [
    h.strip()
    for h in os.environ.get("PHARMACY_ALLOWED_HOSTS", "127.0.0.1,localhost,[::1],testserver").split(",")
    if h.strip()
]

SNAPSHOT_DATE = "2026-11-28"
MONTHS = ("2026-11", "2026-10", "2026-09")
DEFAULT_MONTH = "2026-11"

PROVINCE_SCOPE = "hubei"
PROVINCE_NAME = "湖北省卫生健康委员会（试点监测）"
REDHEAD_TITLE = "湖北省药品供需监测与智能分析简报"

# 卫健委三级监管行政区划范围：省卫健委 -> 市州卫健委 -> 区县卫健局
COMMISSION_ADMIN_SCOPES: tuple[dict[str, str], ...] = (
    {
        "id": PROVINCE_SCOPE,
        "label": "湖北省卫健委药政处（全省试点）",
        "short_label": "省卫健委",
        "tier": "province",
        "tier_label": "省级",
        "area_prefix": "",
        "parent_id": "",
    },
    {
        "id": "CITY_4212",
        "label": "咸宁市卫健委",
        "short_label": "咸宁市",
        "tier": "city",
        "tier_label": "市州级",
        "area_prefix": "4212",
        "parent_id": PROVINCE_SCOPE,
    },
    {
        "id": "CITY_4228",
        "label": "恩施州卫健委",
        "short_label": "恩施州",
        "tier": "city",
        "tier_label": "市州级",
        "area_prefix": "4228",
        "parent_id": PROVINCE_SCOPE,
    },
    {
        "id": "COUNTY_421222",
        "label": "通城县卫健局",
        "short_label": "通城县",
        "tier": "county",
        "tier_label": "区县级",
        "area_prefix": "421222",
        "parent_id": "CITY_4212",
    },
    {
        "id": "COUNTY_422828",
        "label": "鹤峰县卫健局",
        "short_label": "鹤峰县",
        "tier": "county",
        "tier_label": "区县级",
        "area_prefix": "422828",
        "parent_id": "CITY_4228",
    },
)
COMMISSION_ADMIN_SCOPE_MAP: dict[str, dict[str, str]] = {item["id"]: item for item in COMMISSION_ADMIN_SCOPES}


def is_commission_scope(scope: str) -> bool:
    return scope == PROVINCE_SCOPE or scope.startswith(("CITY_", "COUNTY_", "YGT_"))

DEFAULT_MODEL = "deepseek-flash"
DEFAULT_BASE_URL = "https://api.deepseek.com/anthropic"
DEFAULT_REASONING_EFFORT = ""

# 经本地 deepseek-harness-sdk 0.2.2rc2 初始化实测：DeepSeek 官方模型支持 off / low / high / max（省略则使用模型默认）
REASONING_EFFORT_OPTIONS: tuple[dict[str, str], ...] = (
    {"value": "", "label": "模型默认", "short": "默认"},
    {"value": "off", "label": "关闭思考", "short": "Off"},
    {"value": "low", "label": "轻度思考", "short": "Low"},
    {"value": "high", "label": "深度思考", "short": "High"},
    {"value": "max", "label": "极致思考", "short": "Max"},
)
VALID_REASONING_EFFORTS: frozenset[str] = frozenset(opt["value"] for opt in REASONING_EFFORT_OPTIONS)

MODEL_CATALOG: tuple[dict[str, str], ...] = (
    {"value": "deepseek-flash", "label": "DeepSeek-Flash", "description": "快速响应 · 默认推荐"},
    {"value": "deepseek-chat", "label": "DeepSeek-Chat", "description": "均衡对话 · 公文与专题分析"},
    {"value": "deepseek-reasoner", "label": "DeepSeek-Reasoner", "description": "深度推理 · 复杂药学研判"},
)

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


def read_local_llm_secret() -> dict[str, str]:
    """读取运营后台写入的本机密钥文件（位于 .local/ 下，不入库、已被 Git 忽略）。"""
    if not LLM_SECRETS_PATH.is_file():
        return {}
    try:
        raw = json.loads(LLM_SECRETS_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(raw, dict):
        return {}
    return {
        "api_key": str(raw.get("api_key") or "").strip(),
        "updated_at": str(raw.get("updated_at") or "").strip(),
        "updated_by": str(raw.get("updated_by") or "").strip(),
    }


def write_local_llm_secret(api_key: str, *, updated_at: str, updated_by: str) -> None:
    """以 0600 权限原子写入本机模型密钥文件。"""
    DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        os.chmod(DATA_DIR, 0o700)
    except OSError:
        pass
    payload = json.dumps(
        {
            "api_key": api_key.strip(),
            "updated_at": updated_at,
            "updated_by": updated_by,
        },
        ensure_ascii=False,
        indent=2,
    )
    fd, tmp_name = tempfile.mkstemp(prefix=".llm_secrets.", suffix=".tmp", dir=str(DATA_DIR))
    tmp_path = Path(tmp_name)
    try:
        os.chmod(tmp_path, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload + "\n")
        os.replace(tmp_path, LLM_SECRETS_PATH)
        os.chmod(LLM_SECRETS_PATH, 0o600)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def clear_local_llm_secret() -> bool:
    """删除运营后台保存的本机密钥文件。"""
    if not LLM_SECRETS_PATH.is_file():
        return False
    LLM_SECRETS_PATH.unlink()
    return True


def get_llm_settings() -> dict[str, str | bool]:
    """实时读取本机运营后台密钥、环境变量与 .env 配置。

    密钥读取优先级：运营后台本机密钥文件 > 进程环境变量 > 项目根目录 .env。
    """
    local = dotenv_values(ROOT / ".env") if (ROOT / ".env").is_file() else {}
    local_secret = read_local_llm_secret()
    secret_key = local_secret.get("api_key", "")
    env_var_key = (os.environ.get("DEEPSEEK_API_KEY") or "").strip()
    dotenv_key = (local.get("DEEPSEEK_API_KEY") or "").strip()

    if secret_key:
        api_key = secret_key
        api_key_source = "admin_local"
    elif env_var_key:
        api_key = env_var_key
        api_key_source = "env_var"
    elif dotenv_key:
        api_key = dotenv_key
        api_key_source = "dotenv"
    else:
        api_key = ""
        api_key_source = "none"

    if env_var_key:
        env_fallback_source = "env_var"
    elif dotenv_key:
        env_fallback_source = "dotenv"
    else:
        env_fallback_source = "none"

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
        "api_key_source": api_key_source,
        "has_local_secret": bool(secret_key),
        "local_secret_updated_at": local_secret.get("updated_at", ""),
        "local_secret_updated_by": local_secret.get("updated_by", ""),
        "has_env_fallback": bool(env_var_key or dotenv_key),
        "env_fallback_source": env_fallback_source,
        "model": model,
        "base_url": base_url,
        "deployment_mode": "省内私有本地算力" if is_local_endpoint else "DeepSeek API（支持一键切换省内本地算力）",
    }


DEFAULT_ADMIN_USERNAME = "admin"
_ADMIN_PASSWORD_SALT = b"pharmacy-dsh-ops-admin-v1"
_ADMIN_PASSWORD_ITERATIONS = 120_000
_DEFAULT_ADMIN_PASSWORD_HASH = "abc5b84217055588bbd11b6bd7bffc9dbaee1e773e92ac87d3a4a7711b4604fb"


def verify_admin_credentials(username: str, password: str) -> bool:
    """校验运营后台管理员账号密码（支持环境变量覆盖，默认账号 admin）。"""
    local = dotenv_values(ROOT / ".env") if (ROOT / ".env").is_file() else {}
    expected_user = (
        os.environ.get("ADMIN_LOGIN_USERNAME")
        or local.get("ADMIN_LOGIN_USERNAME")
        or DEFAULT_ADMIN_USERNAME
    ).strip()
    env_password = (
        os.environ.get("ADMIN_LOGIN_PASSWORD")
        or local.get("ADMIN_LOGIN_PASSWORD")
        or ""
    )
    user_ok = hmac.compare_digest((username or "").strip(), expected_user)
    raw_pwd = password or ""
    if env_password:
        pass_ok = hmac.compare_digest(raw_pwd, env_password)
    else:
        derived = hashlib.pbkdf2_hmac(
            "sha256",
            raw_pwd.encode("utf-8"),
            _ADMIN_PASSWORD_SALT,
            _ADMIN_PASSWORD_ITERATIONS,
        ).hex()
        pass_ok = hmac.compare_digest(derived, _DEFAULT_ADMIN_PASSWORD_HASH)
    return user_ok and pass_ok
