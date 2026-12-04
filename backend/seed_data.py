"""三源融合仿真数据集（2 医共体 × 4 医院 × 20 品规 × 2026年9-11月）与一键复位能力。

数据严格埋入 3 条真实感演示剧情：
1. 剧情A（秋冬季儿科呼吸道/支原体高峰）：10-11月儿科退热/呼吸处方飙升，布洛芬混悬液、孟鲁司特钠、阿奇霉素告急。
2. 剧情B（基层短缺 vs 牵头院积压 + 冷链/规格核查）：容美镇/隽水镇缺预混胰岛素与二甲双胍，牵头院正好有余量与近效期库存。
3. 剧情C（审方警示 + 说明书溯源 + 数据质量体检）：含重复用药/DDI/特殊人群慎用警示、3条23个1假医保码、1条审方日报率值勾稽偏差。
"""

from __future__ import annotations

import hashlib
import json
import random
from datetime import date, timedelta

from .config import MONOGRAPH_FIELD_KEYS, SNAPSHOT_DATE
from .db import get_conn, init_schema
from .hubei_audit_rules_batch1 import iter_batch1_rule_records
from .ops_service import seed_ops_data
from .seed_monographs import DDI_RULES, DRUG_CATALOG, DRUG_IMAGE_URLS, ESSENTIAL_DRUG_MAP

# 省级短缺药宏观储备预警三类重点监测目录映射（易短缺 / 急抢救 / 季节性重点）
SHORTAGE_WATCH_CATEGORY_MAP: dict[str, str] = {
    "YP-1001": "季节性重点药品",   # 布洛芬混悬液（秋冬季退热高发）
    "YP-1002": "季节性重点药品",   # 对乙酰氨基酚口服混悬液（退热备选）
    "YP-1020": "季节性重点药品",   # 磷酸奥司他韦颗粒（抗流感核心药）
    "YP-1021": "季节性重点药品",   # 蒙脱石散（秋冬季腹泻止泻）
    "YP-1003": "易短缺药品目录",   # 孟鲁司特钠咀嚼片（儿童哮喘/过敏易短缺）
    "YP-1010": "易短缺药品目录",   # 精蛋白锌重组人胰岛素混合注射液（冷链保供重点）
    "YP-1016": "易短缺药品目录",   # 苯溴马隆片（易短缺基础慢病药）
    "YP-1017": "易短缺药品目录",   # 华法林钠片（临床必需低价易短缺抗凝药）
    "YP-1004": "急抢救关键药品",   # 阿奇霉素干混悬剂（重症支原体抗感染）
    "YP-1005": "急抢救关键药品",   # 头孢克洛颗粒（急性细菌感染）
    "YP-1006": "急抢救关键药品",   # 吸入用布地奈德混悬液（急性喘息/喉炎雾化急救）
    "YP-1022": "急抢救关键药品",   # 口服补液盐散(Ⅲ)（急性腹泻脱水急救）
}

# AI 说明书知识库自动打标：药品 -> 疾病与五大症候群监测标签（串联目录清洗与五大症候群预警）
DRUG_SYNDROME_TAGS_MAP: dict[str, tuple[str, list[str]]] = {
    "YP-1001": ("respiratory_fever", ["解热镇痛", "发热呼吸道症候群"]),
    "YP-1002": ("respiratory_fever", ["解热镇痛", "发热呼吸道症候群"]),
    "YP-1020": ("respiratory_fever", ["抗病毒·流感", "发热呼吸道症候群"]),
    "YP-1004": ("respiratory_fever", ["抗感染·呼吸", "发热呼吸道症候群"]),
    "YP-1005": ("respiratory_fever", ["抗感染·呼吸", "发热呼吸道症候群"]),
    "YP-1006": ("respiratory_fever", ["呼吸系统用药", "发热呼吸道症候群"]),
    "YP-1007": ("respiratory_fever", ["呼吸系统用药", "发热呼吸道症候群"]),
    "YP-1008": ("respiratory_fever", ["呼吸系统用药", "发热呼吸道症候群"]),
    "YP-1009": ("respiratory_fever", ["解热镇痛", "发热呼吸道症候群"]),
    "YP-1003": ("fever_rash", ["抗过敏/喘息", "发热伴出疹症候群"]),
    "YP-1021": ("diarrhea", ["止泻用药", "腹泻症候群"]),
    "YP-1022": ("diarrhea", ["补液防脱水", "腹泻症候群"]),
    "YP-1017": ("fever_hemorrhage", ["出血风险监测", "发热伴出血症候群"]),
    "YP-1010": ("", ["慢病·糖尿病用药"]),
    "YP-1011": ("", ["慢病·糖尿病用药"]),
    "YP-1012": ("", ["慢病·糖尿病用药"]),
    "YP-1013": ("", ["慢病·糖尿病用药"]),
    "YP-1014": ("", ["慢病·高血压用药"]),
    "YP-1015": ("", ["慢病·高血压用药"]),
}

ORGS_SEED: list[dict[str, str]] = [
    {
        "std_org_id": "hf_lead",
        "dept_id": "422828001",
        "ygt_id": "YGT_HF",
        "ygt_name": "鹤峰县人民医院医共体",
        "dept_name": "鹤峰中心医院",
        "hosp_level": "二级",
        "hospital_id": "H42282800001",
        "uscc": "12422828421890012X",
        "lead_id": "",
        "is_ld_org": "1",
        "area_code": "422828",
        "area_name": "恩施州鹤峰县",
        "lic_no": "422828A1001",
        "qany_hospital_id": "QANY_HB_019",
        "address": "湖北省恩施土家族苗族自治州鹤峰县容美镇满山红大道12号",
        "leader": "向主任",
        "phone": "0718-5282120",
    },
    {
        "std_org_id": "hf_rm",
        "dept_id": "422828002",
        "ygt_id": "YGT_HF",
        "ygt_name": "鹤峰县人民医院医共体",
        "dept_name": "鹤峰县容美镇中心卫生院",
        "hosp_level": "基层",
        "hospital_id": "H42282800102",
        "uscc": "12422828421890108Q",
        "lead_id": "422828001",
        "is_ld_org": "0",
        "area_code": "422828",
        "area_name": "恩施州鹤峰县",
        "lic_no": "422828B2002",
        "qany_hospital_id": "QANY_HB_020",
        "address": "湖北省恩施土家族苗族自治州鹤峰县容美镇后坝路36号",
        "leader": "田药师",
        "phone": "0718-5283102",
    },
    {
        "std_org_id": "tc_lead",
        "dept_id": "421222001",
        "ygt_id": "YGT_TC",
        "ygt_name": "通城县人民医院医共体",
        "dept_name": "通城县人民医院",
        "hosp_level": "三级",
        "hospital_id": "H42122200001",
        "uscc": "12421222421B90123A",
        "lead_id": "",
        "is_ld_org": "1",
        "area_code": "421222",
        "area_name": "咸宁市通城县",
        "lic_no": "421222A1001",
        "qany_hospital_id": "QANY_HB_041",
        "address": "湖北省咸宁市通城县隽水镇民主路168号",
        "leader": "张明远",
        "phone": "0715-4322120",
    },
    {
        "std_org_id": "tc_js",
        "dept_id": "421222002",
        "ygt_id": "YGT_TC",
        "ygt_name": "通城县人民医院医共体",
        "dept_name": "通城县隽水镇社区卫生服务中心",
        "hosp_level": "基层",
        "hospital_id": "H42122200101",
        "uscc": "12421222421B90211K",
        "lead_id": "421222001",
        "is_ld_org": "0",
        "area_code": "421222",
        "area_name": "咸宁市通城县",
        "lic_no": "421222B2002",
        "qany_hospital_id": "QANY_HB_042",
        "address": "湖北省咸宁市通城县隽水镇湘汉路88号",
        "leader": "陈志强",
        "phone": "0715-4323108",
    },
    {
        "std_org_id": "hf_zm",
        "dept_id": "422828003",
        "ygt_id": "YGT_HF",
        "ygt_name": "鹤峰县人民医院医共体",
        "dept_name": "鹤峰县走马镇中心卫生院",
        "hosp_level": "基层",
        "hospital_id": "H42282800103",
        "uscc": "12422828421890216M",
        "lead_id": "422828001",
        "is_ld_org": "0",
        "area_code": "422828",
        "area_name": "恩施州鹤峰县",
        "lic_no": "422828B2003",
        "qany_hospital_id": "QANY_HB_021",
        "address": "湖北省恩施土家族苗族自治州鹤峰县走马镇白果大道25号",
        "leader": "覃药师",
        "phone": "0718-5291120",
    },
    {
        "std_org_id": "tc_ms",
        "dept_id": "421222003",
        "ygt_id": "YGT_TC",
        "ygt_name": "通城县人民医院医共体",
        "dept_name": "通城县麦市镇卫生院",
        "hosp_level": "基层",
        "hospital_id": "H42122200102",
        "uscc": "12421222421B90305W",
        "lead_id": "421222001",
        "is_ld_org": "0",
        "area_code": "421222",
        "area_name": "咸宁市通城县",
        "lic_no": "421222B2003",
        "qany_hospital_id": "QANY_HB_043",
        "address": "湖北省咸宁市通城县麦市镇振兴路46号",
        "leader": "黎主任",
        "phone": "0715-4361120",
    },
]

# 每家医院对22个品规的库存、预警线、30天净消耗、效期、提前期设计：(qty, threshold, expend30, expire_date, lead_days)
INVENTORY_PLAN: dict[str, dict[str, tuple[float, float, float, str, int]]] = {
    "hf_lead": {
        "YP-1001": (4, 30, 142, "2027-08-15", 5),    # 剧情A：布洛芬混悬液极低高危！
        "YP-1002": (96, 25, 68, "2027-06-20", 5),    # 泰诺林库存充足（可做儿科退热临床备选参考）
        "YP-1003": (0, 24, 94, "2027-05-10", 6),     # 剧情A：孟鲁司特钠零库存断货！
        "YP-1004": (14, 35, 138, "2027-09-01", 5),   # 剧情A：阿奇霉素干混悬剂高危！
        "YP-1005": (88, 25, 64, "2027-03-18", 5),
        "YP-1006": (18, 22, 42, "2027-04-30", 6),
        "YP-1007": (140, 40, 118, "2027-07-22", 4),
        "YP-1008": (22, 28, 76, "2027-03-12", 5),
        "YP-1009": (110, 30, 52, "2027-02-28", 4),
        "YP-1010": (135, 30, 58, "2027-02-10", 4),   # 剧情B：牵头院预混胰岛素余量+近效期74天（冷链2-8℃）！
        "YP-1011": (190, 60, 128, "2027-11-30", 5),
        "YP-1012": (124, 30, 44, "2027-10-15", 5),   # 缓释片充足（与普通片演示剂型红线）
        "YP-1013": (156, 35, 48, "2027-02-18", 5),   # 0.25g小规格临期积压（82天）
        "YP-1014": (210, 60, 146, "2027-12-20", 4),
        "YP-1015": (64, 24, 38, "2027-08-30", 5),
        "YP-1016": (58, 18, 32, "2028-04-15", 5),
        "YP-1017": (72, 20, 26, "2027-09-10", 5),
        "YP-1018": (220, 50, 134, "2027-10-01", 4),
        "YP-1019": (460, 120, 310, "2027-07-01", 3),
        "YP-1020": (18, 30, 108, "2027-07-15", 5),   # 剧情A：磷酸奥司他韦颗粒流感季紧缺偏低！
        "YP-1021": (54, 24, 62, "2028-04-10", 5),    # 蒙脱石散（腹泻止泻哨点）
        "YP-1022": (46, 20, 48, "2027-11-20", 5),    # 口服补液盐散(Ⅲ)（腹泻补液哨点）
    },
    "hf_rm": {
        "YP-1001": (0, 18, 62, "2027-06-15", 6),     # 剧情A：容美镇卫生院布洛芬混悬液零库存！
        "YP-1002": (36, 15, 28, "2027-05-20", 6),
        "YP-1003": (3, 15, 38, "2027-04-10", 6),     # 高危
        "YP-1004": (6, 20, 54, "2027-08-12", 6),     # 高危
        "YP-1005": (44, 15, 30, "2027-03-01", 5),
        "YP-1006": (9, 12, 18, "2027-05-15", 6),
        "YP-1007": (62, 20, 48, "2027-06-30", 5),
        "YP-1008": (8, 16, 36, "2027-03-10", 6),
        "YP-1009": (48, 15, 22, "2027-02-25", 5),
        "YP-1010": (2, 16, 34, "2027-04-20", 5),     # 剧情B：基层预混胰岛素告急，需鹤峰牵头院冷链调剂！
        "YP-1011": (12, 30, 74, "2027-09-18", 5),    # 剧情B：基层二甲双胍0.5g偏低！
        "YP-1012": (24, 15, 16, "2027-09-10", 5),
        "YP-1013": (18, 20, 26, "2027-07-22", 5),
        "YP-1014": (76, 30, 68, "2027-11-12", 5),
        "YP-1015": (22, 12, 18, "2027-06-18", 6),
        "YP-1016": (16, 10, 12, "2028-01-20", 6),
        "YP-1017": (24, 10, 10, "2027-08-10", 6),
        "YP-1018": (84, 25, 56, "2027-08-30", 5),
        "YP-1019": (180, 60, 124, "2027-06-01", 4),
        "YP-1020": (8, 16, 46, "2027-06-20", 6),     # 基层抗病毒哨点紧缺
        "YP-1021": (16, 18, 34, "2028-02-15", 6),    # 基层止泻药偏低
        "YP-1022": (14, 15, 28, "2027-10-12", 6),
    },
    "tc_lead": {
        "YP-1001": (118, 35, 112, "2027-02-15", 4),  # 剧情A+B：通城县人民医院有布洛芬余量且近效期79天，可跨院调剂！
        "YP-1002": (132, 30, 74, "2027-08-10", 4),
        "YP-1003": (94, 28, 72, "2027-02-20", 5),    # 通城牵头院有孟鲁司特钠近效期84天余量！
        "YP-1004": (126, 40, 114, "2027-09-25", 4),
        "YP-1005": (115, 30, 76, "2027-05-11", 4),
        "YP-1006": (62, 24, 46, "2027-07-08", 5),
        "YP-1007": (186, 45, 132, "2027-08-18", 4),
        "YP-1008": (92, 30, 64, "2027-05-22", 4),
        "YP-1009": (140, 35, 62, "2027-04-15", 4),
        "YP-1010": (148, 35, 76, "2027-06-12", 4),
        "YP-1011": (280, 70, 162, "2027-12-10", 4),
        "YP-1012": (112, 35, 58, "2027-11-01", 4),
        "YP-1013": (164, 40, 52, "2027-02-14", 4),   # 0.25g近效期78天积压
        "YP-1014": (260, 70, 168, "2028-01-15", 4),
        "YP-1015": (98, 28, 48, "2027-09-20", 4),
        "YP-1016": (82, 22, 42, "2028-03-10", 4),
        "YP-1017": (96, 25, 34, "2027-10-15", 4),
        "YP-1018": (265, 60, 152, "2027-11-20", 4),
        "YP-1019": (620, 150, 390, "2027-08-01", 3),
        "YP-1020": (118, 36, 98, "2027-08-25", 4),   # 牵头院奥司他韦库存充裕
        "YP-1021": (96, 30, 68, "2028-05-01", 4),
        "YP-1022": (82, 24, 52, "2027-12-15", 4),
    },
    "tc_js": {
        "YP-1001": (12, 20, 52, "2027-07-10", 5),
        "YP-1002": (46, 18, 34, "2027-07-22", 5),
        "YP-1003": (8, 16, 36, "2027-06-15", 5),
        "YP-1004": (15, 22, 48, "2027-08-28", 5),
        "YP-1005": (52, 18, 32, "2027-04-12", 5),
        "YP-1006": (24, 15, 20, "2027-06-05", 5),
        "YP-1007": (78, 25, 56, "2027-07-19", 4),
        "YP-1008": (26, 18, 34, "2027-04-28", 5),
        "YP-1009": (54, 18, 28, "2027-03-30", 4),
        "YP-1010": (6, 18, 32, "2027-05-14", 5),     # 隽水镇预混胰岛素偏低
        "YP-1011": (0, 32, 68, "2027-10-05", 5),     # 剧情B：隽水镇二甲双胍0.5g零库存，可由通城牵头院调剂或核对0.25g规格！
        "YP-1012": (38, 15, 20, "2027-10-12", 5),
        "YP-1013": (28, 20, 24, "2027-08-18", 5),
        "YP-1014": (14, 30, 62, "2027-12-01", 5),    # 氨氯地平偏低
        "YP-1015": (40, 15, 22, "2027-07-25", 5),
        "YP-1016": (22, 12, 16, "2028-02-10", 5),
        "YP-1017": (30, 12, 14, "2027-09-12", 5),
        "YP-1018": (0, 28, 54, "2027-09-20", 5),     # 阿莫西林零库存
        "YP-1019": (210, 60, 130, "2027-07-05", 4),
        "YP-1020": (14, 18, 44, "2027-06-30", 5),
        "YP-1021": (20, 18, 36, "2028-03-10", 5),
        "YP-1022": (18, 15, 30, "2027-11-05", 5),
    },
    "hf_zm": {
        "YP-1001": (32, 22, 16, "2027-08-20", 5),
        "YP-1002": (30, 20, 14, "2027-08-20", 5),
        "YP-1003": (28, 18, 12, "2027-08-20", 5),
        "YP-1004": (32, 22, 15, "2027-08-20", 5),
        "YP-1005": (28, 18, 12, "2027-08-20", 5),
        "YP-1006": (24, 14, 10, "2027-08-20", 5),
        "YP-1007": (34, 24, 18, "2027-08-20", 5),
        "YP-1008": (28, 18, 12, "2027-08-20", 5),
        "YP-1009": (26, 16, 12, "2027-08-20", 5),
        "YP-1010": (26, 16, 10, "2027-08-20", 5),
        "YP-1011": (36, 26, 20, "2027-09-20", 5),
        "YP-1012": (26, 16, 10, "2027-09-20", 5),
        "YP-1013": (26, 16, 10, "2027-09-20", 5),
        "YP-1014": (38, 28, 22, "2027-09-20", 5),
        "YP-1015": (26, 16, 10, "2027-09-20", 5),
        "YP-1016": (24, 14, 8, "2027-09-20", 5),
        "YP-1017": (24, 14, 8, "2027-09-20", 5),
        "YP-1018": (34, 24, 18, "2027-09-20", 5),
        "YP-1019": (86, 76, 48, "2027-09-20", 4),
        "YP-1020": (22, 16, 18, "2027-08-10", 5),
        "YP-1021": (24, 16, 16, "2028-03-20", 5),
        "YP-1022": (22, 14, 14, "2027-11-18", 5),
    },
    "tc_ms": {
        "YP-1001": (30, 20, 15, "2027-08-25", 5),
        "YP-1002": (28, 18, 13, "2027-08-25", 5),
        "YP-1003": (26, 16, 11, "2027-08-25", 5),
        "YP-1004": (30, 20, 14, "2027-08-25", 5),
        "YP-1005": (26, 16, 11, "2027-08-25", 5),
        "YP-1006": (22, 12, 9, "2027-08-25", 5),
        "YP-1007": (32, 22, 16, "2027-08-25", 5),
        "YP-1008": (26, 16, 11, "2027-08-25", 5),
        "YP-1009": (24, 14, 10, "2027-08-25", 5),
        "YP-1010": (24, 14, 9, "2027-08-25", 5),
        "YP-1011": (34, 24, 18, "2027-09-25", 5),
        "YP-1012": (24, 14, 9, "2027-09-25", 5),
        "YP-1013": (24, 14, 9, "2027-09-25", 5),
        "YP-1014": (36, 26, 20, "2027-09-25", 5),
        "YP-1015": (24, 14, 9, "2027-09-25", 5),
        "YP-1016": (22, 12, 8, "2027-09-25", 5),
        "YP-1017": (22, 12, 8, "2027-09-25", 5),
        "YP-1018": (32, 22, 16, "2027-09-25", 5),
        "YP-1019": (82, 72, 44, "2027-09-25", 4),
        "YP-1020": (20, 15, 16, "2027-08-18", 5),
        "YP-1021": (22, 16, 15, "2028-04-05", 5),
        "YP-1022": (20, 14, 13, "2027-11-28", 5),
    },
}

PATIENT_SHORTAGES_SEED: list[tuple] = [
    # (id, req_no, org, drug, alias, age_group, channel, qty, unit, exp_date, created_at, verify_type, status, note, surplus_id, dispatch_id, alt_drug, reviewed, resolved_at)
    # --- 2026-09 ---
    ("PR-0901", "QH20260904001", "hf_lead", "YP-1001", "向**", "儿童", "拍药盒OCR", 1, "瓶", "2026-09-06", "2026-09-04 09:15:00", "临时断货", "已满足", "已紧急补货到院并通知患儿家长取药", "SUR-001", "DSP-001", "", 1, "2026-09-06 16:20:00"),
    ("PR-0902", "QH20260909002", "hf_lead", "YP-1003", "田**", "儿童", "搜索选药", 2, "盒", "2026-09-12", "2026-09-09 14:10:00", "临时断货", "已满足", "调剂到货后已发放", "", "", "", 1, "2026-09-11 11:00:00"),
    ("PR-0903", "QH20260915003", "hf_rm", "YP-1010", "周**", "老年", "扫69码", 2, "支", "2026-09-18", "2026-09-15 10:05:00", "临时断货", "已满足", "经鹤峰医共体冷链调剂到院", "", "", "", 1, "2026-09-17 15:40:00"),
    ("PR-0904", "QH20260921004", "tc_js", "YP-1011", "陈**", "老年", "搜索选药", 2, "盒", "2026-09-24", "2026-09-21 08:40:00", "临时断货", "已满足", "由通城县人民医院调剂解决", "", "", "", 1, "2026-09-23 14:10:00"),
    ("PR-0905", "QH20260926005", "tc_lead", "YP-1006", "吴**", "成人", "处方码识别", 1, "支", "2026-09-29", "2026-09-26 16:30:00", "临时断货", "已满足", "次月初采购入库并办结", "", "", "", 1, "2026-10-02 10:00:00"),

    # --- 2026-10 ---
    ("PR-1001", "QH20261005001", "hf_lead", "YP-1001", "李**", "儿童", "拍药盒OCR", 1, "瓶", "2026-10-07", "2026-10-05 09:30:00", "临时断货", "已满足", "药师复核后医师改开对乙酰氨基酚口服混悬液并随访退热良好", "", "", "YP-1002", 1, "2026-10-06 11:20:00"),
    ("PR-1002", "QH20261009002", "hf_lead", "YP-1003", "张**", "儿童", "扫69码", 2, "盒", "2026-10-12", "2026-10-09 10:15:00", "临时断货", "已满足", "紧急采购入库已领药", "", "", "", 1, "2026-10-12 15:00:00"),
    ("PR-1003", "QH20261012003", "hf_lead", "YP-1004", "王**", "儿童", "处方码识别", 1, "盒", "2026-10-14", "2026-10-12 15:20:00", "临时断货", "已满足", "已到货发放", "", "", "", 1, "2026-10-14 09:40:00"),
    ("PR-1004", "QH20261016004", "hf_lead", "YP-1001", "黄**", "儿童", "拍药盒OCR", 1, "瓶", "2026-10-18", "2026-10-16 11:05:00", "临时断货", "已满足", "已到货发放", "", "", "", 1, "2026-10-19 10:30:00"),
    ("PR-1005", "QH20261021005", "hf_rm", "YP-1001", "刘**", "儿童", "拍药盒OCR", 1, "瓶", "2026-10-23", "2026-10-21 14:40:00", "临时断货", "处理中", "已关联医共体余缺报缺，等待调入", "SUR-002", "", "", 1, ""),
    ("PR-1006", "QH20261024006", "hf_rm", "YP-1010", "赵**", "老年", "扫69码", 2, "支", "2026-10-27", "2026-10-24 08:55:00", "临时断货", "已满足", "已由鹤峰中心医院冷链调拨入库", "SUR-003", "DSP-002", "", 1, "2026-10-26 16:40:00"),
    ("PR-1007", "QH20261026007", "tc_lead", "YP-1004", "孙**", "儿童", "搜索选药", 1, "盒", "2026-10-28", "2026-10-26 10:12:00", "临时断货", "已满足", "已采购补货完成", "", "", "", 1, "2026-10-28 17:00:00"),
    ("PR-1008", "QH20261028008", "tc_js", "YP-1011", "胡**", "老年", "扫69码", 2, "盒", "2026-10-30", "2026-10-28 09:20:00", "规格不符", "已满足", "院内有0.25g规格，药师核对换算（2片=0.5g）后经医师调整发药", "", "", "YP-1013", 1, "2026-10-29 14:15:00"),
    ("PR-1009", "QH20261029009", "tc_js", "YP-1018", "徐**", "成人", "搜索选药", 2, "盒", "2026-11-01", "2026-10-29 16:05:00", "临时断货", "处理中", "已向通城县人民医院申请调拨", "SUR-006", "DSP-004", "", 1, ""),

    # --- 2026-11（演示当前月，高光剧情）---
    ("PR-1101", "QH20261104001", "hf_lead", "YP-1001", "谭**", "儿童", "拍药盒OCR", 1, "瓶", "2026-11-06", "2026-11-04 09:10:00", "临时断货", "已满足", "医师评估后使用泰诺林（对乙酰氨基酚混悬液）退热", "", "", "YP-1002", 1, "2026-11-05 14:20:00"),
    ("PR-1102", "QH20261108002", "hf_lead", "YP-1003", "杨**", "儿童", "拍药盒OCR", 2, "盒", "2026-11-11", "2026-11-08 10:42:00", "临时断货", "处理中", "4mg儿童咀嚼片全院断货，已上报省平台并拟向通城县人民医院跨院调剂", "SUR-004", "DSP-003", "", 1, ""),
    ("PR-1103", "QH20261112003", "hf_lead", "YP-1003", "彭**", "儿童", "扫69码", 1, "盒", "2026-11-15", "2026-11-12 15:18:00", "临时断货", "处理中", "关联同一批次调拨申请，待入库后短信通知", "SUR-004", "DSP-003", "", 1, ""),
    ("PR-1104", "QH20261116004", "hf_lead", "YP-1004", "邓**", "儿童", "处方码识别", 1, "盒", "2026-11-18", "2026-11-16 11:25:00", "临时断货", "已满足", "临时紧急采购到货并完成发药", "", "", "", 1, "2026-11-18 16:05:00"),
    ("PR-1105", "QH20261120005", "hf_lead", "YP-1001", "罗**", "儿童", "拍药盒OCR", 1, "瓶", "2026-11-22", "2026-11-20 08:50:00", "待核实", "待核实", "", "", "", "", 0, ""),
    ("PR-1106", "QH20261123006", "hf_lead", "YP-1004", "谢**", "儿童", "拍药盒OCR", 2, "盒", "2026-11-26", "2026-11-23 13:45:00", "待核实", "待核实", "", "", "", "", 0, ""),
    ("PR-1107", "QH20261125007", "hf_lead", "YP-1003", "高**", "儿童", "搜索选药", 2, "盒", "2026-11-28", "2026-11-25 16:12:00", "待核实", "待核实", "", "", "", "", 0, ""),
    ("PR-1108", "QH20261114008", "hf_rm", "YP-1001", "宋**", "儿童", "拍药盒OCR", 1, "瓶", "2026-11-16", "2026-11-14 09:30:00", "临时断货", "处理中", "基层零库存，已提交医共体调拨需求", "SUR-002", "", "", 1, ""),
    ("PR-1109", "QH20261119009", "hf_rm", "YP-1010", "何**", "老年", "扫69码", 2, "支", "2026-11-22", "2026-11-19 10:18:00", "临时断货", "待核实", "", "", "", "", 0, ""),
    ("PR-1110", "QH20261124010", "hf_rm", "YP-1001", "曹**", "儿童", "拍药盒OCR", 1, "瓶", "2026-11-27", "2026-11-24 14:22:00", "待核实", "待核实", "", "", "", "", 0, ""),
    ("PR-1111", "QH20261115011", "tc_lead", "YP-1008", "冯**", "儿童", "搜索选药", 2, "盒", "2026-11-18", "2026-11-15 11:00:00", "临时断货", "已满足", "配送企业已补齐入库", "", "", "", 1, "2026-11-17 15:30:00"),
    ("PR-1112", "QH20261122012", "tc_lead", "YP-1004", "汪**", "儿童", "处方码识别", 1, "盒", "2026-11-25", "2026-11-22 09:40:00", "临时断货", "已满足", "药房调配完成并已通知领药", "", "", "", 1, "2026-11-24 10:10:00"),
    ("PR-1113", "QH20261117013", "tc_js", "YP-1011", "朱**", "老年", "扫69码", 2, "盒", "2026-11-20", "2026-11-17 08:35:00", "临时断货", "处理中", "0.5g普通片缺货，已核查本院缓释片不可直接1:1替换，正向通城县人民医院申请调拨", "SUR-005", "DSP-005", "", 1, ""),
    ("PR-1114", "QH20261121014", "tc_js", "YP-1018", "林**", "成人", "搜索选药", 1, "盒", "2026-11-24", "2026-11-21 15:08:00", "临时断货", "待核实", "", "", "", "", 0, ""),
    ("PR-1115", "QH20261126015", "tc_js", "YP-1010", "马**", "老年", "扫69码", 2, "支", "2026-11-29", "2026-11-26 10:50:00", "待核实", "待核实", "", "", "", "", 0, ""),
    ("PR-1116", "QH20261118016", "hf_zm", "YP-1007", "覃**", "成人", "搜索选药", 2, "盒", "2026-11-21", "2026-11-18 11:20:00", "临时断货", "已满足", "走马镇卫生院次日配送补齐并发放", "", "", "", 1, "2026-11-19 16:00:00"),
    ("PR-1117", "QH20261106017", "tc_ms", "YP-1014", "黎**", "老年", "处方码识别", 2, "盒", "2026-11-09", "2026-11-06 09:35:00", "临时断货", "已满足", "麦市镇卫生院周转入库已领药", "", "", "", 1, "2026-11-07 15:10:00"),
]

SURPLUS_SEED: list[tuple] = [
    # (id, apply_no, org, drug, doc_type(1积压/2短缺), state, batch, exp, report_qty, dbz, ydb, kdb, contact, phone, add_time)
    ("SUR-001", "YQ20260904001", "hf_lead", "YP-1001", "2", "5", "20260301", "2027-08-15", 40, 0, 40, 0, "向主任", "0718-5282120", "2026-09-04 11:00:00"),
    ("SUR-002", "YQ20261021002", "hf_rm", "YP-1001", "2", "2", "20260412", "2027-06-15", 30, 0, 0, 30, "田药师", "0718-5283102", "2026-10-21 15:30:00"),
    ("SUR-003", "YQ20261024003", "hf_lead", "YP-1010", "1", "4", "INS202602", "2027-02-10", 60, 20, 20, 20, "向主任", "0718-5282120", "2026-10-24 11:00:00"),
    ("SUR-004", "YQ20261108004", "hf_lead", "YP-1003", "2", "4", "ML202605", "2027-05-10", 50, 30, 0, 20, "向主任", "0718-5282120", "2026-11-08 14:00:00"),
    ("SUR-005", "YQ20261117005", "tc_js", "YP-1011", "2", "4", "DM202606", "2027-10-05", 60, 40, 0, 20, "陈志强", "0715-4323108", "2026-11-17 11:20:00"),
    ("SUR-006", "YQ20261029006", "tc_js", "YP-1018", "2", "4", "AM202607", "2027-09-20", 40, 25, 0, 15, "陈志强", "0715-4323108", "2026-10-29 17:10:00"),
    ("SUR-007", "YQ20261110007", "tc_lead", "YP-1001", "1", "2", "BL202602", "2027-02-15", 50, 0, 0, 50, "张明远", "0715-4322120", "2026-11-10 09:40:00"),
    ("SUR-008", "YQ20261112008", "tc_lead", "YP-1003", "1", "4", "ML202602", "2027-02-20", 45, 30, 0, 15, "张明远", "0715-4322120", "2026-11-12 10:15:00"),
    ("SUR-009", "YQ20261115009", "tc_lead", "YP-1013", "1", "2", "DM250214", "2027-02-14", 70, 0, 0, 70, "张明远", "0715-4322120", "2026-11-15 16:00:00"),
]

DISPATCH_SEED: list[tuple] = [
    # (id, apply_id, no, req_org, grant_org, drug, transfer_qty, state, resp_state, submit, out_t, in_t, out_q, in_q, batch, exp, ym_o, ym_i, his_c)
    ("DSP-001", "SUR-001", "DB20260904001", "hf_lead", "tc_lead", "YP-1001", 40, "2", "2", "2026-09-04 14:00:00", "2026-09-05 09:00:00", "2026-09-06 10:30:00", 40, 40, "BL202601", "2027-08-15", "1", "1", "1"),
    ("DSP-002", "SUR-003", "DB20261024002", "hf_rm", "hf_lead", "YP-1010", 20, "2", "2", "2026-10-24 13:30:00", "2026-10-25 08:30:00", "2026-10-26 11:20:00", 20, 20, "INS202602", "2027-02-10", "1", "1", "1"),
    ("DSP-003", "SUR-004", "DB20261113003", "hf_lead", "tc_lead", "YP-1003", 30, "2", "1", "2026-11-13 09:15:00", "2026-11-26 15:20:00", "", 30, 0, "ML202602", "2027-02-20", "1", "0", "1"),
    ("DSP-004", "SUR-006", "DB20261102004", "tc_js", "tc_lead", "YP-1018", 25, "1", "0", "2026-11-02 10:00:00", "", "", 0, 0, "", "", "0", "0", "0"),
    ("DSP-005", "SUR-005", "DB20261118005", "tc_js", "tc_lead", "YP-1011", 40, "2", "1", "2026-11-18 09:00:00", "2026-11-27 10:00:00", "", 40, 0, "DM202608", "2027-12-10", "1", "0", "1"),
]

# 诊断与处方模式：映射 (std_drug_id -> dept, diag_name, diag_code, age_group, base_daily_lead, oct_mult, nov_mult)
PRESCRIPTION_PROFILES: list[tuple[str, str, str, str, str, float, float, float]] = [
    ("YP-1001", "儿科", "急性上呼吸道感染", "J06.900", "儿童", 2.2, 1.85, 2.75),
    ("YP-1002", "儿科", "急性上呼吸道感染", "J06.900", "儿童", 1.5, 1.35, 1.75),
    ("YP-1003", "儿科", "支气管哮喘（非急性发作期）", "J45.900", "儿童", 1.4, 1.65, 2.35),
    ("YP-1004", "儿科", "肺炎支原体肺炎", "J15.700", "儿童", 1.6, 2.05, 3.10),
    ("YP-1005", "儿科", "急性支气管炎", "J20.900", "儿童", 1.4, 1.30, 1.60),
    ("YP-1006", "呼吸内科", "支气管哮喘", "J45.900", "成人", 1.1, 1.25, 1.45),
    ("YP-1007", "呼吸内科", "流行性感冒", "J11.100", "成人", 2.2, 1.55, 2.15),
    ("YP-1008", "儿科", "小儿急性上呼吸道感染（风热挟滞）", "J06.901", "儿童", 1.2, 1.50, 2.05),
    ("YP-1009", "儿科", "普通感冒", "J00.x00", "儿童", 1.1, 1.25, 1.45),
    ("YP-1010", "内分泌科", "2型糖尿病", "E11.900", "老年", 1.5, 1.05, 1.12),
    ("YP-1011", "内分泌科", "2型糖尿病", "E11.900", "老年", 2.8, 1.04, 1.10),
    ("YP-1012", "内分泌科", "2型糖尿病", "E11.900", "成人", 1.1, 1.05, 1.08),
    ("YP-1013", "内分泌科", "2型糖尿病", "E11.900", "老年", 1.0, 1.02, 1.05),
    ("YP-1014", "心血管内科", "原发性高血压", "I10.x00", "老年", 3.2, 1.04, 1.09),
    ("YP-1015", "心血管内科", "原发性高血压", "I10.x00", "老年", 1.0, 1.02, 1.06),
    ("YP-1016", "风湿免疫科", "高尿酸血症", "E79.000", "成人", 0.9, 1.04, 1.06),
    ("YP-1017", "心血管内科", "心房颤动", "I48.x00", "老年", 0.8, 1.02, 1.04),
    ("YP-1018", "呼吸内科", "急性扁桃体炎", "J03.900", "成人", 2.4, 1.18, 1.32),
    ("YP-1019", "急诊科", "急性胃肠炎", "K52.900", "成人", 3.6, 1.08, 1.12),
    ("YP-1020", "儿科", "流行性感冒", "J11.100", "儿童", 1.5, 1.90, 2.85),
    ("YP-1021", "儿科", "急性病毒性肠炎", "A08.400", "儿童", 1.4, 1.18, 1.52),
    ("YP-1022", "儿科", "急性胃肠炎伴轻度脱水", "K52.900", "儿童", 1.1, 1.15, 1.44),
]


# 模拟基层机构对症用药处方中常见的“笼统/疑似偏离诊断”分布（二/三级牵头院则多能规范落诊断），
# 用于支撑“以退烧/抗病毒/止泻等必需对症用药异动为主、处方诊断仅作辅助核验”的公卫监测口径。
_GRASSROOTS_VAGUE_DIAG_MAP: dict[str, tuple[tuple[str, str], ...]] = {
    "YP-1020": (("普通感冒", "J00.x00"), ("发热待查", "R50.900"), ("急性上呼吸道感染", "J06.900")),
    "YP-1007": (("普通感冒", "J00.x00"), ("咽痛不适", "R07.000"), ("发热待查", "R50.900")),
    "YP-1001": (("发热待查", "R50.900"), ("急性咽炎", "J02.900"), ("小儿不适待查", "R69.x00")),
    "YP-1002": (("发热待查", "R50.900"), ("普通感冒", "J00.x00"), ("小儿不适待查", "R69.x00")),
    "YP-1008": (("发热待查", "R50.900"), ("普通感冒", "J00.x00"), ("急性咽炎", "J02.900")),
    "YP-1009": (("发热待查", "R50.900"), ("普通感冒", "J00.x00"), ("急性咽炎", "J02.900")),
    "YP-1021": (("功能性消化不良", "K30.x00"), ("腹痛待查", "R10.400"), ("胃肠功能紊乱", "K59.900")),
    "YP-1022": (("功能性消化不良", "K30.x00"), ("腹痛待查", "R10.400"), ("胃肠功能紊乱", "K59.900")),
}


def _resolve_prescription_diag(
    org: dict[str, str],
    drug_id: str,
    default_diag: str,
    default_code: str,
    seq: int,
) -> tuple[str, str]:
    vague_pool = _GRASSROOTS_VAGUE_DIAG_MAP.get(drug_id)
    if not vague_pool:
        return default_diag, default_code
    is_grassroots = org.get("hosp_level") == "基层"
    if is_grassroots:
        if drug_id in ("YP-1020", "YP-1021", "YP-1022"):
            hit = (seq % 9) in (0, 2, 5, 7)
        else:
            hit = (seq % 11) in (1, 4, 7, 10)
    else:
        hit = (seq % 13) == 0
    if hit:
        return vague_pool[seq % len(vague_pool)]
    return default_diag, default_code


def _hash_patient(raw_id_card: str) -> str:
    return hashlib.sha256(f"hb-dsh-salt::{raw_id_card}".encode()).hexdigest()[:16]


def _backfill_new_drugs(conn, missing_drugs: list[dict], existing_org_ids: set[str]) -> None:
    """增量升级旧库时补齐新增标准品规的主数据、说明书、目录、库存与门急诊处方明细。"""
    if not missing_drugs:
        return
    mono_cols = ["std_drug_id", "display_indication_label", "population_fallback_note"] + list(MONOGRAPH_FIELD_KEYS)
    mono_sql = (
        f"INSERT INTO drug_monographs({','.join(f'\"{c}\"' for c in mono_cols)}) "
        f"VALUES ({','.join('?' for _ in mono_cols)}) ON CONFLICT(std_drug_id) DO NOTHING"
    )
    master_by_id: dict[str, dict] = {}
    new_drug_ids: set[str] = set()
    for entry in missing_drugs:
        m = entry["master"]
        mono = entry["monograph"]
        did = m["std_drug_id"]
        master_by_id[did] = m
        new_drug_ids.add(did)
        is_ess, batch_lbl = ESSENTIAL_DRUG_MAP.get(did, (0, "非基药"))
        conn.execute(
            """
            INSERT INTO drug_master(
                std_drug_id, gw_drug_dir_id, medicare_code, license_info, barcode_69,
                common_name, trade_name, dose_form, spec, pkg_spec, pkg_unit, convrat,
                manufacturer, drug_type, category_l1, category_l2, release_type,
                storage_mode, storage_note, pediatric_tag, pregnancy_tag, elderly_tag,
                substitution_group, purchase_price, retail_price, amend_date, image_url,
                is_essential_drug, essential_batch
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(std_drug_id) DO NOTHING
            """,
            (
                did,
                m["gw_drug_dir_id"],
                m["medicare_code"],
                m["license_info"],
                m["barcode_69"],
                m["common_name"],
                m["trade_name"],
                m["dose_form"],
                m["spec"],
                m["pkg_spec"],
                m["pkg_unit"],
                m["convrat"],
                m["manufacturer"],
                m["drug_type"],
                m["category_l1"],
                m["category_l2"],
                m["release_type"],
                m["storage_mode"],
                m["storage_note"],
                m["pediatric_tag"],
                m["pregnancy_tag"],
                m["elderly_tag"],
                m["substitution_group"],
                m["purchase_price"],
                m["retail_price"],
                m["amend_date"],
                DRUG_IMAGE_URLS.get(did, ""),
                is_ess,
                batch_lbl,
            ),
        )
        conn.execute(
            mono_sql,
            [
                did,
                mono["display_indication_label"],
                mono["population_fallback_note"],
                *(mono[k] for k in MONOGRAPH_FIELD_KEYS),
            ],
        )

    org_by_id = {o["std_org_id"]: o for o in ORGS_SEED}
    snap_dt = date.fromisoformat(SNAPSHOT_DATE)
    for org_id in sorted(existing_org_ids):
        plan = INVENTORY_PLAN.get(org_id, {})
        org = org_by_id.get(org_id)
        if not org:
            continue
        distributor = "国药控股湖北有限公司" if org_id.startswith("hf") else "九州通医药集团股份有限公司"
        for drug_id in sorted(new_drug_ids):
            if drug_id not in plan:
                continue
            qty, threshold, expend30, exp_str, lead_days = plan[drug_id]
            m = master_by_id[drug_id]
            dir_id = f"DIR-{org_id}-{drug_id}"
            prov_id = f"PRV-{org_id}-{drug_id}"
            conn.execute(
                """
                INSERT INTO ygt_drug_directory(
                    id, std_org_id, std_drug_id, gw_drug_dir_id, province_id,
                    is_unified_using, purchase_price, company_name_ps, offline_flag
                ) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING
                """,
                (dir_id, org_id, drug_id, m["gw_drug_dir_id"], prov_id, "1", m["purchase_price"], distributor, "0"),
            )
            exp_dt = date.fromisoformat(exp_str)
            prod_dt = exp_dt - timedelta(days=540)
            rem_days = (exp_dt - snap_dt).days
            conn.execute(
                """
                INSERT INTO his_hos_drug_inventory(
                    id, std_org_id, hosp_id, hosp_name, hosp_campus_area_name,
                    std_drug_id, procurecatalog_id, center_code, drug_code,
                    his_code, hosp_list_id, inventory_num, threshold_num, expend_num,
                    batch_no, produce_date, expire_date, inventory_date,
                    remaining_days_raw, lead_time_days, review_cycle_days, company_name_ps
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING
                """,
                (
                    f"INV-{org_id}-{drug_id}",
                    org_id,
                    org["dept_id"],
                    org["dept_name"],
                    "总院区",
                    drug_id,
                    m["gw_drug_dir_id"],
                    f"CTR-{org_id.upper()}-{drug_id}",
                    m["medicare_code"],
                    f"HIS-{drug_id[-4:]}",
                    prov_id,
                    qty,
                    threshold,
                    expend30,
                    f"B{prod_dt.strftime('%Y%m')}{drug_id[-2:]}",
                    prod_dt.isoformat(),
                    exp_str,
                    SNAPSHOT_DATE,
                    rem_days,
                    lead_days,
                    7,
                    distributor,
                ),
            )

    org_scale = {"hf_lead": 1.0, "hf_rm": 0.42, "tc_lead": 1.15, "tc_js": 0.46, "hf_zm": 0.24, "tc_ms": 0.22}
    start_dt = date(2026, 9, 1)
    end_dt = date.fromisoformat(SNAPSHOT_DATE)
    seq = conn.execute(
        "SELECT COALESCE(MAX(CAST(substr(id, 7) AS INTEGER)), 0) + 1 FROM outp_pres_detail_clean WHERE id LIKE 'PITEM-%'"
    ).fetchone()[0]
    rng = random.Random(20261206)
    pres_rows: list[tuple] = []
    target_profiles = [p for p in PRESCRIPTION_PROFILES if p[0] in new_drug_ids]
    cur = start_dt
    while cur <= end_dt:
        d_str = cur.isoformat()
        month = cur.month
        for org in ORGS_SEED:
            org_id = org["std_org_id"]
            if org_id not in existing_org_ids:
                continue
            scale = org_scale.get(org_id, 0.35)
            for drug_id, dept, diag, diag_code, age_grp, base_qty, oct_m, nov_m in target_profiles:
                mult = 1.0 if month == 9 else (oct_m if month == 10 else nov_m)
                if month == 11 and cur.day >= 15 and drug_id == "YP-1020":
                    mult *= 1.32
                expected_lines = max(0, round(base_qty * scale * mult * rng.uniform(0.75, 1.25)))
                if expected_lines == 0:
                    continue
                m = master_by_id[drug_id]
                n_pres = 1 if expected_lines <= 2 else 2
                per_qty = max(1, round(expected_lines / n_pres))
                for _k in range(n_pres):
                    pres_no = f"RX{cur.strftime('%Y%m%d')}{org_id[:2].upper()}{seq:05d}"
                    pid_hash = _hash_patient(f"42000019900101{seq:04d}")
                    eff_diag, eff_diag_code = _resolve_prescription_diag(org, drug_id, diag, diag_code, seq)
                    pres_rows.append(
                        (
                            f"PITEM-{seq:06d}",
                            org_id,
                            org["lic_no"],
                            pres_no,
                            d_str,
                            "急诊" if dept == "急诊科" else "门诊",
                            dept,
                            pid_hash,
                            "男" if seq % 2 == 0 else "女",
                            age_grp,
                            eff_diag,
                            eff_diag_code,
                            drug_id,
                            m["medicare_code"],
                            float(per_qty),
                            m["pkg_unit"],
                            "合理",
                            "合理",
                            "",
                            "系统自动通过",
                            "0",
                            "0",
                        )
                    )
                    seq += 1
        cur += timedelta(days=1)
    if pres_rows:
        conn.executemany(
            """
            INSERT INTO outp_pres_detail_clean(
                id, std_org_id, lic_no, pres_no, pres_date, visit_type, dept_name,
                patient_hash, gender, age_group, diag_name, diag_code, std_drug_id,
                raw_drug_code, disp_qty, disp_unit, pres_warn_level, drug_warn_level,
                drug_prob_type, phar_status, is_narcotic, is_psychotropic
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            pres_rows,
        )


def _sync_symptomatic_diag_and_rules(conn) -> None:
    """增量升级旧库时，无损补齐退烧/抗病毒历史处方的基层笼统诊断样本并刷新未人工改动的默认症候群规则。"""
    has_vague_fever = conn.execute(
        "SELECT 1 FROM outp_pres_detail_clean WHERE std_drug_id = 'YP-1001' AND diag_name = '发热待查' LIMIT 1"
    ).fetchone()
    if not has_vague_fever:
        org_levels = {
            r["std_org_id"]: {"hosp_level": r["hosp_level"]}
            for r in conn.execute("SELECT std_org_id, hosp_level FROM orgs").fetchall()
        }
        target_ids = ("YP-1001", "YP-1002", "YP-1007", "YP-1008", "YP-1009")
        ph = ",".join("?" for _ in target_ids)
        rows = conn.execute(
            f"SELECT id, std_org_id, std_drug_id, diag_name, diag_code FROM outp_pres_detail_clean WHERE std_drug_id IN ({ph}) ORDER BY id",
            target_ids,
        ).fetchall()
        updates: list[tuple[str, str, str]] = []
        for idx, r in enumerate(rows, start=1):
            org = org_levels.get(r["std_org_id"], {})
            new_diag, new_code = _resolve_prescription_diag(org, r["std_drug_id"], r["diag_name"], r["diag_code"], idx)
            if new_diag != r["diag_name"] or new_code != r["diag_code"]:
                updates.append((new_diag, new_code, r["id"]))
        if updates:
            conn.executemany(
                "UPDATE outp_pres_detail_clean SET diag_name = ?, diag_code = ? WHERE id = ?",
                updates,
            )

    # 清理早期模拟的基层通用演示规则（RULE-HB-01~06）与门急诊模拟违规占位，处方抽查规则统一以《第一批》43种药品表为准
    conn.execute("DELETE FROM provincial_audit_rules WHERE rule_batch = 'grassroots_demo' OR id LIKE 'RULE-HB-0%'")
    legacy_bad = conn.execute(
        "SELECT 1 FROM outp_pres_detail_clean WHERE drug_warn_level != '合理' OR raw_drug_code = '11111111111111111111111' LIMIT 1"
    ).fetchone()
    if legacy_bad:
        conn.execute(
            """
            UPDATE outp_pres_detail_clean
            SET raw_drug_code = COALESCE((SELECT m.medicare_code FROM drug_master m WHERE m.std_drug_id = outp_pres_detail_clean.std_drug_id), raw_drug_code),
                drug_warn_level = '合理',
                drug_prob_type = '',
                phar_status = '系统自动通过'
            WHERE drug_warn_level != '合理' OR raw_drug_code = '11111111111111111111111'
            """
        )

    # 仅对未人工修改过的出厂默认症候群规则刷新哨点药品与研判口径
    for item in DEFAULT_SYNDROME_MONITORING_RULES:
        conn.execute(
            """
            UPDATE syndrome_monitoring_rules
            SET sentinel_drugs_json = ?, clinical_signal_note = ?, response_advice = ?
            WHERE syndrome_code = ? AND updated_at = '2026-11-28 09:00' AND updated_by = '省卫健委药政处'
            """,
            (
                json.dumps(item["sentinel_drugs"], ensure_ascii=False),
                item["clinical_signal_note"],
                item["response_advice"],
                item["syndrome_code"],
            ),
        )


def seed_all(*, force_reset: bool = False) -> dict[str, int]:
    """初始化或一键复位全部三源仿真数据。"""
    init_schema()
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        existing_orgs = {r[0] for r in conn.execute("SELECT std_org_id FROM orgs")}
        existing_drugs = {r[0] for r in conn.execute("SELECT std_drug_id FROM drug_master")}
        upgrading = bool(existing_orgs) and not force_reset
        new_orgs = [o for o in ORGS_SEED if not upgrading or o["std_org_id"] not in existing_orgs]
        new_org_ids = {o["std_org_id"] for o in new_orgs}
        missing_drugs = [
            entry for entry in DRUG_CATALOG if not upgrading or entry["master"]["std_drug_id"] not in existing_drugs
        ]
        if upgrading:
            for drug_id, img_url in DRUG_IMAGE_URLS.items():
                if img_url:
                    conn.execute(
                        "UPDATE drug_master SET image_url = ? WHERE std_drug_id = ? AND COALESCE(image_url, '') = ''",
                        (img_url, drug_id),
                    )
            essential_changed = False
            for drug_id, (is_ess, batch_lbl) in ESSENTIAL_DRUG_MAP.items():
                cur_row = conn.execute(
                    "SELECT is_essential_drug, COALESCE(essential_batch, '') FROM drug_master WHERE std_drug_id = ?",
                    (drug_id,),
                ).fetchone()
                if cur_row and (int(cur_row[0] or 0) != int(is_ess) or cur_row[1] != batch_lbl):
                    conn.execute(
                        "UPDATE drug_master SET is_essential_drug = ?, essential_batch = ? WHERE std_drug_id = ?",
                        (is_ess, batch_lbl, drug_id),
                    )
                    essential_changed = True
            for drug_id, watch_cat in SHORTAGE_WATCH_CATEGORY_MAP.items():
                conn.execute(
                    "UPDATE drug_master SET shortage_watch_category = ? WHERE std_drug_id = ? AND COALESCE(shortage_watch_category, '') <> ?",
                    (watch_cat, drug_id, watch_cat),
                )
            if missing_drugs:
                _backfill_new_drugs(conn, missing_drugs, existing_orgs)
            _sync_symptomatic_diag_and_rules(conn)
            if not new_orgs:
                _seed_delivery_orders(conn, force_reset=False)
                _seed_delivery_dispatches(conn, force_reset=False)
                _seed_usage_yoy_baseline(conn, force_reset=bool(missing_drugs))
                has_syn_tags = conn.execute(
                    "SELECT 1 FROM catalog_governance_records WHERE annotated_tags_json LIKE '%症候群%' LIMIT 1"
                ).fetchone()
                _seed_catalog_governance(conn, force_reset=bool(missing_drugs) or essential_changed or not has_syn_tags)
                _seed_provincial_audit_rules(conn, force_reset=False)
                _seed_monitored_audit_samples(conn, force_reset=False)
                _seed_syndrome_warning(conn, force_reset=bool(missing_drugs))
                _seed_syndrome_monitoring_rules(conn, force_reset=False)
                seed_ops_data(conn, force_reset=False)
                return _row_counts(conn)

        if force_reset:
            for tbl in (
                "delivery_report_dispatches",
                "syndrome_monitoring_rules",
                "syndrome_warning_snapshots",
                "provincial_audit_rules",
                "catalog_governance_records",
                "drug_usage_yoy_baseline",
                "drug_delivery_orders",
                "agent_preset_cache",
                "agent_attachments",
                "agent_threads",
                "agent_sessions",
                "reports",
                "audit_intervention_summary",
                "monitored_audit_prescriptions",
                "outp_pres_detail_clean",
                "ygt_dispatch_apply",
                "ygt_surplus_detail",
                "patient_shortage_requests",
                "his_hos_drug_inventory",
                "ygt_drug_directory",
                "drug_interactions",
                "drug_monographs",
                "drug_master",
                "orgs",
            ):
                conn.execute(f"DELETE FROM {tbl}")
            from .office_service import clear_uploads_and_sessions_storage

            clear_uploads_and_sessions_storage()

        # 1. 机构映射与云药房 2.1
        for org in new_orgs:
            conn.execute(
                """
                INSERT INTO orgs(
                    std_org_id, dept_id, ygt_id, ygt_name, dept_name, hosp_level,
                    hospital_id, uscc, lead_id, is_ld_org, area_code, area_name,
                    lic_no, qany_hospital_id, address, leader, phone
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    org["std_org_id"],
                    org["dept_id"],
                    org["ygt_id"],
                    org["ygt_name"],
                    org["dept_name"],
                    org["hosp_level"],
                    org["hospital_id"],
                    org["uscc"],
                    org["lead_id"],
                    org["is_ld_org"],
                    org["area_code"],
                    org["area_name"],
                    org["lic_no"],
                    org["qany_hospital_id"],
                    org["address"],
                    org["leader"],
                    org["phone"],
                ),
            )

        # 2. 药品主数据 & 完整 37 字段说明书
        master_by_id: dict[str, dict] = {}
        mono_cols = ["std_drug_id", "display_indication_label", "population_fallback_note"] + list(
            MONOGRAPH_FIELD_KEYS
        )
        mono_sql = (
            f"INSERT INTO drug_monographs({','.join(f'\"{c}\"' for c in mono_cols)}) "
            f"VALUES ({','.join('?' for _ in mono_cols)}) ON CONFLICT(std_drug_id) DO NOTHING"
        )
        for entry in DRUG_CATALOG:
            m = entry["master"]
            mono = entry["monograph"]
            master_by_id[m["std_drug_id"]] = m
            conn.execute(
                """
                INSERT INTO drug_master(
                    std_drug_id, gw_drug_dir_id, medicare_code, license_info, barcode_69,
                    common_name, trade_name, dose_form, spec, pkg_spec, pkg_unit, convrat,
                    manufacturer, drug_type, category_l1, category_l2, release_type,
                    storage_mode, storage_note, pediatric_tag, pregnancy_tag, elderly_tag,
                    substitution_group, purchase_price, retail_price, amend_date, image_url
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(std_drug_id) DO NOTHING
                """,
                (
                    m["std_drug_id"],
                    m["gw_drug_dir_id"],
                    m["medicare_code"],
                    m["license_info"],
                    m["barcode_69"],
                    m["common_name"],
                    m["trade_name"],
                    m["dose_form"],
                    m["spec"],
                    m["pkg_spec"],
                    m["pkg_unit"],
                    m["convrat"],
                    m["manufacturer"],
                    m["drug_type"],
                    m["category_l1"],
                    m["category_l2"],
                    m["release_type"],
                    m["storage_mode"],
                    m["storage_note"],
                    m["pediatric_tag"],
                    m["pregnancy_tag"],
                    m["elderly_tag"],
                    m["substitution_group"],
                    m["purchase_price"],
                    m["retail_price"],
                    m["amend_date"],
                    DRUG_IMAGE_URLS.get(m["std_drug_id"], ""),
                ),
            )
            conn.execute(
                mono_sql,
                [
                    m["std_drug_id"],
                    mono["display_indication_label"],
                    mono["population_fallback_note"],
                    *(mono[k] for k in MONOGRAPH_FIELD_KEYS),
                ],
            )

        # 3. DDI 用药相互作用
        for ddi in DDI_RULES:
            conn.execute(
                """
                INSERT INTO drug_interactions(
                    id, drug_a_common, drug_b_common, risk_level,
                    detail, monograph_basis, source_hospital
                ) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING
                """,
                (
                    ddi["id"],
                    ddi["drug_a_common"],
                    ddi["drug_b_common"],
                    ddi["risk_level"],
                    ddi["detail"],
                    ddi["monograph_basis"],
                    ddi["source_hospital"],
                ),
            )

        # 4. 云药房 2.2/2.3 目录与 2.6 HIS 库存
        org_by_id = {o["std_org_id"]: o for o in ORGS_SEED}
        snap_dt = date.fromisoformat(SNAPSHOT_DATE)
        for org_id, plan in INVENTORY_PLAN.items():
            if org_id not in new_org_ids:
                continue
            org = org_by_id[org_id]
            distributor = "国药控股湖北有限公司" if org_id.startswith("hf") else "九州通医药集团股份有限公司"
            for drug_id, (qty, threshold, expend30, exp_str, lead_days) in plan.items():
                m = master_by_id[drug_id]
                dir_id = f"DIR-{org_id}-{drug_id}"
                prov_id = f"PRV-{org_id}-{drug_id}"
                conn.execute(
                    """
                    INSERT INTO ygt_drug_directory(
                        id, std_org_id, std_drug_id, gw_drug_dir_id, province_id,
                        is_unified_using, purchase_price, company_name_ps, offline_flag
                    ) VALUES (?,?,?,?,?,?,?,?,?)
                    """,
                    (
                        dir_id,
                        org_id,
                        drug_id,
                        m["gw_drug_dir_id"],
                        prov_id,
                        "1",
                        m["purchase_price"],
                        distributor,
                        "0",
                    ),
                )
                exp_dt = date.fromisoformat(exp_str)
                prod_dt = exp_dt - timedelta(days=540)
                rem_days = (exp_dt - snap_dt).days
                conn.execute(
                    """
                    INSERT INTO his_hos_drug_inventory(
                        id, std_org_id, hosp_id, hosp_name, hosp_campus_area_name,
                        std_drug_id, procurecatalog_id, center_code, drug_code,
                        his_code, hosp_list_id, inventory_num, threshold_num, expend_num,
                        batch_no, produce_date, expire_date, inventory_date,
                        remaining_days_raw, lead_time_days, review_cycle_days, company_name_ps
                    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                    """,
                    (
                        f"INV-{org_id}-{drug_id}",
                        org_id,
                        org["dept_id"],
                        org["dept_name"],
                        "总院区",
                        drug_id,
                        m["gw_drug_dir_id"],
                        f"CTR-{org_id.upper()}-{drug_id}",
                        m["medicare_code"],
                        f"HIS-{drug_id[-4:]}",
                        prov_id,
                        qty,
                        threshold,
                        expend30,
                        f"B{prod_dt.strftime('%Y%m')}{drug_id[-2:]}",
                        prod_dt.isoformat(),
                        exp_str,
                        SNAPSHOT_DATE,
                        rem_days,
                        lead_days,
                        7,
                        distributor,
                    ),
                )

        # 5. 患者缺药登记、云药房 2.4 余缺登记、2.5 余缺调度申请
        for row in SURPLUS_SEED:
            sid, app_no, org_id, drug_id, doc_t, st, batch, exp, rq, dbz, ydb, kdb, cp, ph, at = row
            if org_id not in new_org_ids:
                continue
            org = org_by_id[org_id]
            m = master_by_id[drug_id]
            conn.execute(
                """
                INSERT INTO ygt_surplus_detail(
                    id, apply_no, std_org_id, yljg_id, yljg_name, std_drug_id,
                    gw_drug_dir_id, document_type, state, batch_no, expire_date,
                    report_quantity, dbz_quantity, ydb_quantity, kdb_quantity,
                    contact_person, contact_phone, r_add_time
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    sid,
                    app_no,
                    org_id,
                    org["dept_id"],
                    org["dept_name"],
                    drug_id,
                    m["gw_drug_dir_id"],
                    doc_t,
                    st,
                    batch,
                    exp,
                    rq,
                    dbz,
                    ydb,
                    kdb,
                    cp,
                    ph,
                    at,
                ),
            )

        for row in DISPATCH_SEED:
            if row[3] not in new_org_ids and row[4] not in new_org_ids:
                continue
            conn.execute(
                """
                INSERT INTO ygt_dispatch_apply(
                    id, apply_id, dispatch_apply_no, std_org_id, grant_org_id, std_drug_id,
                    transfer_quantity, state, response_state, submit_time, outbound_time,
                    warehouse_time, out_quantity, in_quantity, out_batch_no, out_expire_date,
                    ym_out_status, ym_in_status, his_call_status
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                row,
            )

        for row in PATIENT_SHORTAGES_SEED:
            if row[2] not in new_org_ids:
                continue
            conn.execute(
                """
                INSERT INTO patient_shortage_requests(
                    id, request_no, std_org_id, std_drug_id, patient_alias, age_group,
                    source_channel, requested_qty, requested_unit, expected_date, created_at,
                    verify_type, status, resolution_note, linked_surplus_id, linked_dispatch_id,
                    alternative_drug_id, pharmacist_reviewed, resolved_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                row,
            )

        # 6. 审方中心 2.1 脱敏门急诊处方明细（2026-09-01 ~ 2026-11-28）
        start_dt = date(2026, 9, 1)
        end_dt = date.fromisoformat(SNAPSHOT_DATE)
        org_scale = {
            "hf_lead": 1.0,
            "hf_rm": 0.42,
            "tc_lead": 1.15,
            "tc_js": 0.46,
            "hf_zm": 0.24,
            "tc_ms": 0.22,
        }
        daily_totals = {
            "hf_lead": 420,
            "hf_rm": 145,
            "tc_lead": 580,
            "tc_js": 170,
            "hf_zm": 95,
            "tc_ms": 88,
        }

        pres_rows: list[tuple] = []
        audit_rows: list[tuple] = []
        # 旧库的处方条数可能随版本不同。新机构的流水号从已有最大值之后开始。
        seq = conn.execute(
            "SELECT COALESCE(MAX(CAST(substr(id, 7) AS INTEGER)), 0) + 1 FROM outp_pres_detail_clean WHERE id LIKE 'PITEM-%'"
        ).fetchone()[0]

        _EXTRA_SYNDROME_DRUG_IDS = frozenset({"YP-1020", "YP-1021", "YP-1022"})

        def _populate_org_group(
            group_orgs: list[dict[str, str]],
            group_rng: random.Random,
            extra_rng: random.Random,
        ) -> None:
            nonlocal seq
            group_orgs = [o for o in group_orgs if o["std_org_id"] in new_org_ids]
            cur = start_dt
            while cur <= end_dt:
                d_str = cur.isoformat()
                month = cur.month
                for org in group_orgs:
                    org_id = org["std_org_id"]
                    scale = org_scale[org_id]
                    day_total_pres = 0
                    day_bad_pres = 0
                    day_stop_pres = 0
                    day_fix_pres = 0
                    day_fix_ok = 0

                    for drug_id, dept, diag, diag_code, age_grp, base_qty, oct_m, nov_m in PRESCRIPTION_PROFILES:
                        mult = 1.0 if month == 9 else (oct_m if month == 10 else nov_m)
                        if month == 11 and cur.day >= 15 and drug_id in ("YP-1001", "YP-1003", "YP-1004", "YP-1008", "YP-1020"):
                            mult *= 1.32
                        # 新增 3 个哨点品规使用独立随机流，保证原 19 个品规的日消耗序列零漂移
                        drug_rng = extra_rng if drug_id in _EXTRA_SYNDROME_DRUG_IDS else group_rng
                        expected_lines = max(0, round(base_qty * scale * mult * drug_rng.uniform(0.75, 1.25)))
                        if expected_lines == 0:
                            continue
                        m = master_by_id[drug_id]
                        n_pres = 1 if expected_lines <= 2 else 2
                        per_qty = max(1, round(expected_lines / n_pres))
                        for _k in range(n_pres):
                            pres_no = f"RX{cur.strftime('%Y%m%d')}{org_id[:2].upper()}{seq:05d}"
                            pid_hash = _hash_patient(f"42000019900101{seq:04d}")
                            eff_diag, eff_diag_code = _resolve_prescription_diag(org, drug_id, diag, diag_code, seq)
                            raw_code = m["medicare_code"]
                            warn_lvl = "合理"
                            prob_type = ""
                            phar_st = "系统自动通过"

                            day_total_pres += 1

                            pres_rows.append(
                                (
                                    f"PITEM-{seq:06d}",
                                    org_id,
                                    org["lic_no"],
                                    pres_no,
                                    d_str,
                                    "急诊" if dept == "急诊科" else "门诊",
                                    dept,
                                    pid_hash,
                                    "男" if seq % 2 == 0 else "女",
                                    age_grp,
                                    eff_diag,
                                    eff_diag_code,
                                    drug_id,
                                    raw_code,
                                    float(per_qty),
                                    m["pkg_unit"],
                                    "合理",
                                    warn_lvl,
                                    prob_type,
                                    phar_st,
                                    "0",
                                    "0",
                                )
                            )
                            seq += 1

                    base_daily_total = int(
                        daily_totals[org_id]
                        * (1.0 if month == 9 else (1.12 if month == 10 else 1.24))
                        * group_rng.uniform(0.92, 1.08)
                    )
                    sys_bad = max(day_bad_pres, round(base_daily_total * group_rng.uniform(0.085, 0.125)))
                    sys_stop = max(day_stop_pres, round(sys_bad * group_rng.uniform(0.06, 0.11)))
                    phar_audit = round(base_daily_total * group_rng.uniform(0.76, 0.86))
                    phar_fix = max(day_fix_pres, round(sys_bad * group_rng.uniform(0.28, 0.38)))
                    phar_fix_ok = max(day_fix_ok, round(phar_fix * group_rng.uniform(0.92, 0.98)))
                    void_cnt = round(sys_stop * 0.7)
                    left_cnt = group_rng.randint(0, 2)
                    ok_cnt = max(0, base_daily_total - void_cnt - left_cnt - (phar_fix - phar_fix_ok) - round(sys_bad * 0.08))

                    bad_rate = f"{(sys_bad / base_daily_total * 100):.2f}%"
                    if org_id == "hf_rm" and d_str == "2026-11-18":
                        bad_rate = "18.50%"

                    denom_ok = max(1, base_daily_total - void_cnt - left_cnt)
                    audit_rows.append(
                        (
                            f"{org['lic_no']}-{d_str}",
                            org_id,
                            d_str,
                            base_daily_total,
                            sys_bad,
                            bad_rate,
                            sys_stop,
                            f"{(sys_stop / base_daily_total * 100):.2f}%",
                            phar_audit,
                            f"{(phar_audit / base_daily_total * 100):.2f}%",
                            phar_fix,
                            f"{(phar_fix / max(1, phar_audit) * 100):.2f}%",
                            phar_fix_ok,
                            f"{(phar_fix_ok / max(1, phar_fix) * 100):.2f}%",
                            void_cnt,
                            left_cnt,
                            ok_cnt,
                            f"{(ok_cnt / denom_ok * 100):.2f}%",
                        )
                    )
                cur += timedelta(days=1)

        # 保持前 4 家核心机构与原 19 品规随机数流不变，新增基层卫生院及新增 3 哨点药使用独立随机种子
        _populate_org_group(ORGS_SEED[:4], random.Random(20261128), random.Random(20261206))
        _populate_org_group(ORGS_SEED[4:], random.Random(20261129), random.Random(20261207))

        conn.executemany(
            """
            INSERT INTO outp_pres_detail_clean(
                id, std_org_id, lic_no, pres_no, pres_date, visit_type, dept_name,
                patient_hash, gender, age_group, diag_name, diag_code, std_drug_id,
                raw_drug_code, disp_qty, disp_unit, pres_warn_level, drug_warn_level,
                drug_prob_type, phar_status, is_narcotic, is_psychotropic
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            pres_rows,
        )
        conn.executemany(
            """
            INSERT INTO audit_intervention_summary(
                id, std_org_id, stat_date, total_cnt, sys_bad_cnt, sys_bad_rate_reported,
                sys_stop_cnt, sys_stop_rate_reported, phar_audit_cnt, phar_audit_rate_reported,
                phar_fix_cnt, phar_fix_rate_reported, phar_fix_ok_cnt, phar_fix_ok_rate_reported,
                void_cnt, left_cnt, ok_cnt, ok_rate_reported
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            audit_rows,
        )
        for drug_id, (is_ess, batch_lbl) in ESSENTIAL_DRUG_MAP.items():
            conn.execute(
                "UPDATE drug_master SET is_essential_drug = ?, essential_batch = ? WHERE std_drug_id = ?",
                (is_ess, batch_lbl, drug_id),
            )
        for drug_id, watch_cat in SHORTAGE_WATCH_CATEGORY_MAP.items():
            conn.execute(
                "UPDATE drug_master SET shortage_watch_category = ? WHERE std_drug_id = ?",
                (watch_cat, drug_id),
            )
        _seed_delivery_orders(conn, force_reset=True)
        _seed_delivery_dispatches(conn, force_reset=True)
        _seed_usage_yoy_baseline(conn, force_reset=True)
        _seed_catalog_governance(conn, force_reset=True)
        _seed_provincial_audit_rules(conn, force_reset=True)
        _seed_monitored_audit_samples(conn, force_reset=True)
        _seed_syndrome_warning(conn, force_reset=True)
        _seed_syndrome_monitoring_rules(conn, force_reset=True)
        seed_ops_data(conn, force_reset=force_reset)
        return _row_counts(conn)


def _seed_delivery_orders(conn, *, force_reset: bool = False) -> None:
    """生成 2026-09 至 2026-11 库内试点机构 × 5 家配送企业的采购计划与配送履约仿真记录。"""
    present_orgs = {r[0] for r in conn.execute("SELECT std_org_id FROM orgs").fetchall()}
    present_drugs = {r[0] for r in conn.execute("SELECT std_drug_id FROM drug_master").fetchall()}
    if not force_reset:
        seeded_orgs = {r[0] for r in conn.execute("SELECT DISTINCT std_org_id FROM drug_delivery_orders").fetchall()}
        if present_orgs and present_orgs.issubset(seeded_orgs):
            return
    conn.execute("DELETE FROM drug_delivery_orders")

    rng = random.Random(20261201)
    org_meta = {
        "tc_lead": ("4212", "咸宁市", "421222", "通城县", False),
        "tc_js": ("4212", "咸宁市", "421222", "通城县", True),
        "tc_ms": ("4212", "咸宁市", "421222", "通城县", True),
        "hf_lead": ("4228", "恩施州", "422828", "鹤峰县", False),
        "hf_rm": ("4228", "恩施州", "422828", "鹤峰县", True),
        "hf_zm": ("4228", "恩施州", "422828", "鹤峰县", True),
    }
    # 5 家仿真湖北省医药配送企业（形成 优秀 -> 合格 -> 重点关注 -> 重点督办 合理梯队）
    # (企业名称, 覆盖市州集合, 基础履约率, 基础配送时效小时, 11月承压系数)
    distributors = [
        ("荆楚国控物流有限公司", {"4212", "4228"}, 0.992, 19.0, 0.015),
        ("楚天医药配送有限公司", {"4212", "4228"}, 0.982, 23.0, 0.025),
        ("鄂南康联医药有限公司", {"4212"}, 0.955, 28.5, 0.045),
        ("汉江冷链医药配送有限公司", {"4212", "4228"}, 0.942, 31.0, 0.075),
        ("武陵山医药供应链有限公司", {"4228"}, 0.915, 36.0, 0.165),
    ]
    focus_drugs = [
        ("YP-1001", True, 24),   # 布洛芬混悬液（儿科退热紧缺）
        ("YP-1002", True, 48),   # 孟鲁司特钠咀嚼片
        ("YP-1003", True, 24),   # 预混胰岛素（2-8℃冷链）
        ("YP-1004", True, 48),   # 二甲双胍 0.5g
        ("YP-1006", True, 24),   # 阿奇霉素干混悬剂
        ("YP-1007", False, 48),  # 小儿豉翘清热颗粒
        ("YP-1008", False, 48),  # 硫酸沙丁胺醇吸入气雾剂
        ("YP-1010", False, 48),  # 氨氯地平片
        ("YP-1011", False, 48),  # 阿托伐他汀钙片
        ("YP-1014", False, 48),  # 阿莫西林胶囊
    ]
    month_profiles = [
        ("2026-09", 28, 0.00, 1.00),
        ("2026-10", 29, 0.45, 1.14),
        ("2026-11", 27, 1.00, 1.32),
    ]
    delay_reasons_mountain = [
        "山区乡镇冷链干线运力紧张",
        "上游厂家儿科剂型产能排期延后",
        "偏远基层拼车发运凑单延迟",
        "季节性集中采购激增导致分拣积压",
    ]
    delay_reasons_plain = [
        "季节性高峰订单集中导致出库排队",
        "上游批签发到货晚于计划 24 小时",
        "冷链温控复核及交接耗时增加",
    ]

    rows: list[tuple] = []
    seq = 1
    for month_str, max_day, stress, qty_scale in month_profiles:
        year_i, mon_i = map(int, month_str.split("-"))
        for org_id, (city_code, city_name, county_code, county_name, is_grassroots) in org_meta.items():
            if org_id not in present_orgs:
                continue
            eligible = [d for d in distributors if city_code in d[1]]
            for idx, (drug_id, is_shortage, base_sla) in enumerate(focus_drugs):
                if drug_id not in present_drugs:
                    continue
                # 冷链胰岛素由冷链企业或武陵山承运，其余在辖区合规配送商中轮转
                if drug_id == "YP-1003":
                    comp = eligible[-1] if (city_code == "4228" and is_grassroots) else next(
                        (d for d in eligible if "冷链" in d[0]), eligible[0]
                    )
                else:
                    comp = eligible[(idx + (1 if is_grassroots else 0)) % len(eligible)]
                comp_name, _, base_rate, base_hours, comp_stress = comp
                sla_hours = base_sla + (24 if (is_grassroots and base_sla >= 48) else 0)

                base_plan = (120 if not is_grassroots else 48) if is_shortage else (90 if not is_grassroots else 36)
                plan_qty = max(16, int(round(base_plan * qty_scale * rng.uniform(0.84, 1.18))))

                # 计算当笔履约率与配送时效：仅在 11 月高峰对偏远基层/短缺药/承压企业叠加明显缺配
                area_penalty = 0.022 if city_code == "4228" else 0.0
                grassroots_penalty = 0.016 if is_grassroots else 0.0
                shortage_penalty = 0.028 * stress if is_shortage else 0.004 * stress
                eff_rate = base_rate - comp_stress * stress - area_penalty * stress - grassroots_penalty * stress - shortage_penalty
                eff_rate = max(0.55, min(1.0, eff_rate + rng.uniform(-0.02, 0.025)))

                rush_scale = 0.65 if base_sla == 24 else 1.0
                hour_extra = (
                    (4.5 if city_code == "4228" else 1.0)
                    + (3.0 if is_grassroots else 0.0)
                    + (7.5 * stress if is_shortage else 2.0 * stress)
                    + comp_stress * 85.0 * stress
                )
                delivery_hours = round(max(8.0, base_hours * rush_scale + hour_extra * rush_scale * rng.uniform(0.72, 1.18)), 1)

                day = min(max_day, 2 + ((idx * 3 + seq) % (max_day - 3)))
                order_dt = date(year_i, mon_i, day)
                exp_dt = order_dt + timedelta(days=max(1, sla_hours // 24))

                # 确定最终履约状态与实配量
                if month_str == "2026-11" and city_code == "4228" and is_grassroots and is_shortage and comp_name == "武陵山医药供应链有限公司" and drug_id in ("YP-1001", "YP-1003"):
                    delivered_qty = int(round(plan_qty * rng.uniform(0.45, 0.62)))
                    delivery_hours = round(max(delivery_hours, 64.0 + rng.uniform(4.0, 14.0)), 1)
                    status = "部分缺配"
                    actual_dt_str = (order_dt + timedelta(days=max(3, int(delivery_hours // 24)))).isoformat()
                    reason = "山区乡镇冷链/儿科紧缺品规分批断配，超承诺时限"
                elif eff_rate < 0.78 and month_str == "2026-11" and is_shortage:
                    delivered_qty = 0 if (seq % 11 == 0) else int(round(plan_qty * eff_rate))
                    status = "超期未到" if delivered_qty == 0 else "部分缺配"
                    actual_dt_str = "" if delivered_qty == 0 else (order_dt + timedelta(days=max(2, int(delivery_hours // 24)))).isoformat()
                    reason = rng.choice(delay_reasons_mountain if city_code == "4228" else delay_reasons_plain)
                elif eff_rate < 0.90:
                    delivered_qty = int(round(plan_qty * eff_rate))
                    status = "部分缺配"
                    actual_dt_str = (order_dt + timedelta(days=max(1, int(round(delivery_hours / 24))))).isoformat()
                    reason = rng.choice(delay_reasons_mountain if city_code == "4228" else delay_reasons_plain)
                elif delivery_hours > sla_hours:
                    delivered_qty = plan_qty
                    status = "延迟送达"
                    actual_dt_str = (order_dt + timedelta(days=max(2, int(round(delivery_hours / 24))))).isoformat()
                    reason = rng.choice(delay_reasons_mountain if city_code == "4228" else delay_reasons_plain)
                else:
                    delivered_qty = plan_qty
                    status = "按期足量"
                    actual_dt_str = min(exp_dt, order_dt + timedelta(days=max(1, int(round(delivery_hours / 24))))).isoformat()
                    reason = ""

                rows.append(
                    (
                        f"DLV-{month_str.replace('-', '')}-{seq:04d}",
                        f"CG{month_str.replace('-', '')}{seq:05d}",
                        month_str,
                        order_dt.isoformat(),
                        exp_dt.isoformat(),
                        actual_dt_str,
                        org_id,
                        city_code,
                        city_name,
                        county_code,
                        county_name,
                        drug_id,
                        comp_name,
                        plan_qty,
                        delivered_qty,
                        delivery_hours,
                        sla_hours,
                        status,
                        1 if is_shortage else 0,
                        reason,
                    )
                )
                seq += 1

    conn.executemany(
        """
        INSERT INTO drug_delivery_orders(
            id, order_no, order_month, order_date, expected_delivery_date, actual_delivery_date,
            std_org_id, city_code, city_name, county_code, county_name,
            std_drug_id, company_name_ps, plan_qty, delivered_qty,
            delivery_hours, sla_hours, status, is_shortage_drug, delay_reason
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        rows,
    )


def _seed_usage_yoy_baseline(conn, *, force_reset: bool = False) -> None:
    """基于现有门急诊处方明细生成去年同期（2025-09 至 2025-11）用量基线，区分症候群哨点药与慢病稳态药。"""
    present_orgs = {r[0] for r in conn.execute("SELECT std_org_id FROM orgs").fetchall()}
    present_drugs = {r[0] for r in conn.execute("SELECT DISTINCT std_drug_id FROM outp_pres_detail_clean").fetchall()}
    if not force_reset:
        seeded_orgs = {r[0] for r in conn.execute("SELECT DISTINCT std_org_id FROM drug_usage_yoy_baseline").fetchall()}
        seeded_drugs = {r[0] for r in conn.execute("SELECT DISTINCT std_drug_id FROM drug_usage_yoy_baseline").fetchall()}
        if present_orgs and present_orgs.issubset(seeded_orgs) and present_drugs.issubset(seeded_drugs):
            return
    conn.execute("DELETE FROM drug_usage_yoy_baseline")

    rng = random.Random(20261202)
    # 按适应症/临床属性精细设定去年同期增速倍数，避免痛风药等慢病品规误用退烧药同比系数
    drug_growth: dict[str, tuple[float, float, float]] = {
        "YP-1020": (1.12, 1.40, 1.68),  # 磷酸奥司他韦颗粒（抗病毒哨点）：11月同比领涨 ~+68%
        "YP-1001": (1.10, 1.36, 1.62),  # 布洛芬混悬液（退烧药）：~+62%
        "YP-1004": (1.08, 1.30, 1.52),  # 阿奇霉素干混悬剂（支原体抗感染）：~+52%
        "YP-1008": (1.07, 1.28, 1.50),  # 小儿豉翘清热颗粒（退热清热中成药）：~+50%
        "YP-1002": (1.06, 1.24, 1.46),  # 对乙酰氨基酚口服混悬液（退烧药）：~+46%
        "YP-1007": (1.06, 1.24, 1.42),  # 连花清瘟胶囊（清热抗病毒中成药）：~+42%
        "YP-1003": (1.05, 1.22, 1.40),  # 孟鲁司特钠咀嚼片：~+40%
        "YP-1009": (1.05, 1.20, 1.38),  # 小儿氨酚黄那敏颗粒（退烧复方）：~+38%
        "YP-1021": (1.06, 1.18, 1.34),  # 蒙脱石散（腹泻止泻哨点）：~+34%
        "YP-1006": (1.04, 1.16, 1.30),  # 硫酸沙丁胺醇吸入气雾剂：~+30%
        "YP-1022": (1.04, 1.14, 1.26),  # 口服补液盐散(Ⅲ)（腹泻补液哨点）：~+26%
        "YP-1005": (1.04, 1.14, 1.24),  # 头孢克肟颗粒：~+24%
        "YP-1018": (1.04, 1.12, 1.22),  # 阿莫西林胶囊：~+22%
        "YP-1016": (1.02, 1.04, 1.06),  # 苯溴马隆片（痛风慢病）：回归平稳 ~+6%
        "YP-1019": (1.02, 1.05, 1.08),  # 氯化钠注射液：~+8%
    }
    category_growth: dict[str, tuple[float, float, float]] = {
        "消化道和代谢": (1.03, 1.08, 1.14),     # 降糖慢病稳健增长
        "心血管系统": (1.03, 1.09, 1.15),       # 降压寒潮小幅增长
        "血液和造血器官": (1.02, 1.05, 1.08),   # 抗凝与基础输液平稳
    }
    month_idx = {"2026-09": 0, "2026-10": 1, "2026-11": 2}
    baseline_map = {"2026-09": "2025-09", "2026-10": "2025-10", "2026-11": "2025-11"}

    agg_rows = conn.execute(
        """
        SELECT substr(p.pres_date, 1, 7) AS ym, p.std_org_id, p.std_drug_id,
               d.category_l1, COUNT(DISTINCT p.pres_no) AS pres_cnt, SUM(p.disp_qty) AS qty
        FROM outp_pres_detail_clean p
        JOIN drug_master d ON d.std_drug_id = p.std_drug_id
        GROUP BY ym, p.std_org_id, p.std_drug_id, d.category_l1
        ORDER BY ym, p.std_org_id, p.std_drug_id
        """
    ).fetchall()

    out_rows: list[tuple] = []
    for r in agg_rows:
        ym = r["ym"]
        if ym not in month_idx:
            continue
        m_i = month_idx[ym]
        growth = drug_growth.get(
            r["std_drug_id"],
            category_growth.get(r["category_l1"], (1.02, 1.05, 1.08)),
        )[m_i]
        jitter = rng.uniform(0.95, 1.05)
        eff_growth = max(0.8, growth * jitter)
        yoy_qty = max(1.0, round(float(r["qty"]) / eff_growth, 1))
        yoy_pres = max(1, int(round(int(r["pres_cnt"]) / eff_growth)))
        out_rows.append(
            (
                f"YOY-{ym}-{r['std_org_id']}-{r['std_drug_id']}",
                ym,
                baseline_map[ym],
                r["std_org_id"],
                r["std_drug_id"],
                yoy_pres,
                yoy_qty,
            )
        )

    conn.executemany(
        """
        INSERT INTO drug_usage_yoy_baseline(
            id, stat_month, baseline_month, std_org_id, std_drug_id, yoy_pres_count, yoy_disp_qty
        ) VALUES (?,?,?,?,?,?,?)
        """,
        out_rows,
    )


def _seed_catalog_governance(conn, *, force_reset: bool = False) -> None:
    """生成数据治理 1.1：基于 AI 数字人知识库对医疗机构原始药品目录清洗去重与多维标签标注记录。"""
    present_orgs = {r[0] for r in conn.execute("SELECT std_org_id FROM orgs").fetchall()}
    present_drugs = {r[0] for r in conn.execute("SELECT DISTINCT std_drug_id FROM ygt_drug_directory").fetchall()}
    if not force_reset:
        seeded_orgs = {r[0] for r in conn.execute("SELECT DISTINCT std_org_id FROM catalog_governance_records").fetchall()}
        seeded_drugs = {r[0] for r in conn.execute("SELECT DISTINCT std_drug_id FROM catalog_governance_records").fetchall()}
        if present_orgs and present_orgs.issubset(seeded_orgs) and present_drugs.issubset(seeded_drugs):
            return
    conn.execute("DELETE FROM catalog_governance_records")

    dir_rows = conn.execute(
        """
        SELECT d.std_org_id, d.std_drug_id, m.common_name, m.trade_name, m.spec, m.pkg_spec,
               m.medicare_code, m.license_info, m.category_l1, m.storage_mode, m.pediatric_tag,
               m.is_essential_drug, m.essential_batch, COALESCE(inv.his_code, '') AS his_code
        FROM ygt_drug_directory d
        JOIN drug_master m ON m.std_drug_id = d.std_drug_id
        LEFT JOIN his_hos_drug_inventory inv ON inv.std_org_id = d.std_org_id AND inv.std_drug_id = d.std_drug_id
        ORDER BY d.std_org_id, d.std_drug_id
        """
    ).fetchall()

    # 针对不同机构和代表品规埋入典型目录脏数据（假医保码、规格缺单位、商品名混填、重复建档、缺警示标注）
    dirty_cases: dict[tuple[str, str], tuple[str, str, str, str, str, str]] = {
        ("hf_rm", "YP-1001"): ("美林(布洛芬混悬液)", "100ml*2g", "11111111111111111111111", "假医保码占位", "已清洗标注", "识别23位全1占位医保码，按数字人药典补齐国家标准医保码与儿童退热标注"),
        ("hf_rm", "YP-1010"): ("诺和灵30R笔芯", "3ml 300u", "XH-4228-1010", "缺失警示标注", "已清洗标注", "原HIS目录未标2-8℃冷链与老年低血糖高危警示，已按数字人说明书自动补标"),
        ("tc_js", "YP-1011"): ("格华止二甲双胍", "0.5/片", "11111111111111111111111", "假医保码占位", "已清洗标注", "检出全1假医保码及商品名混填，统一清洗为标准通用名并标注国基药(2018版)"),
        ("tc_js", "YP-1012"): ("二甲双胍缓释(不可掰)", "500mg", "XN-4212-1012", "规格书写不规范", "已清洗标注", "原规格500mg与0.5g口径不一，已按国药准字归一并标注「缓控释禁止掰服」红线"),
        ("hf_zm", "YP-1004"): ("希舒美干混悬剂", "100mg*6", "ES-4228-1004", "商品名混填", "已清洗标注", "原目录以商品名建档导致跨院目录难匹配，已清洗映射至标准通用名阿奇霉素干混悬剂"),
        ("hf_zm", "YP-1009"): ("小儿氨酚黄那敏冲剂", "12袋", "ES-4228-1009", "规格书写不规范", "待人工复核", "缺少对乙酰氨基酚含量标注，数字人知识库已补全含对乙酰氨基酚125mg/袋，待确认院内货位"),
        ("tc_ms", "YP-1014"): ("络活喜氨氯地平", "5mgx7", "XN-4212-1014", "商品名混填", "已清洗标注", "统一清洗商品名为苯磺酸氨氯地平片，补齐国家基药与老年起始剂量标注"),
        ("tc_ms", "YP-1017"): ("华法林片(老批号)", "2.5mg", "11111111111111111111111", "假医保码占位", "待人工复核", "发现全1假医保码且含重复历史档，已关联出血DDI高危标注并待院方停用旧码"),
        ("hf_lead", "YP-1013"): ("盐酸二甲双胍片(小规格)", "0.25g", "ES-4228-1013B", "重复建档", "已清洗标注", "识别同规格双院内码重复建档，已合并至标准主码并补齐规格换算提示"),
        ("tc_lead", "YP-1003"): ("顺尔宁咀嚼片", "4mg/片", "XN-4212-1003", "缺失警示标注", "已清洗标注", "补充数字人说明书儿童2-5岁适用与神经精神警示标签，对齐医共体统一目录"),
        ("tc_lead", "YP-1005"): ("世福素颗粒", "50mg", "XN-4212-1005", "重复建档", "待人工复核", "发现历史旧采购码与现用码并存，已完成标准药理分类与抗菌药分级标注，待核销旧码"),
        ("hf_lead", "YP-1016"): ("立加利仙片", "50mg", "ES-4228-1016", "缺失警示标注", "已清洗标注", "补齐与华法林合用出血禁用DDI标签及肝功能监测警示"),
    }

    records: list[tuple] = []
    for idx, r in enumerate(dir_rows, start=1):
        key = (r["std_org_id"], r["std_drug_id"])
        tags = [r["category_l1"]]
        _, syndrome_tags = DRUG_SYNDROME_TAGS_MAP.get(r["std_drug_id"], ("", []))
        for st in syndrome_tags:
            if st not in tags:
                tags.append(st)
        watch_cat = SHORTAGE_WATCH_CATEGORY_MAP.get(r["std_drug_id"], "")
        if watch_cat and watch_cat not in tags:
            tags.append(watch_cat)
        if r["is_essential_drug"]:
            tags.append(r["essential_batch"] or "国家基药")
        if r["storage_mode"] == "cold_chain":
            tags.append("2-8℃冷链")
        if r["pediatric_tag"] == "适用":
            tags.append("儿童适用")
        if key in dirty_cases:
            raw_name, raw_spec, raw_code, issue, status, summary = dirty_cases[key]
        else:
            raw_name = r["common_name"]
            raw_spec = r["spec"]
            raw_code = r["medicare_code"]
            issue = "正常映射"
            status = "已清洗标注"
            summary = f"已核验国药准字 {r['license_info']} 并自动补全说明书药理分类与人群标签"

        records.append(
            (
                f"GOV-{r['std_org_id']}-{r['std_drug_id']}-{idx:03d}",
                r["std_org_id"],
                r["std_drug_id"],
                r["his_code"] or f"HIS-{idx:04d}",
                raw_name,
                raw_spec,
                raw_code,
                issue,
                status,
                json.dumps(tags, ensure_ascii=False),
                summary,
                "2026-11-28 08:30",
            )
        )

    conn.executemany(
        """
        INSERT INTO catalog_governance_records(
            id, std_org_id, std_drug_id, raw_his_code, raw_drug_name, raw_spec,
            raw_medicare_code, issue_type, governance_status, annotated_tags_json,
            cleaned_summary, cleaned_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        records,
    )


def _seed_provincial_audit_rules(conn, *, force_reset: bool = False) -> None:
    """初始化湖北省卫健委自定义处方审核规则库（以《湖北省医疗机构自定义审方规则库（第一批）》43 种药品 257 条细则为准）。"""
    if force_reset:
        conn.execute("DELETE FROM provincial_audit_rules")
    else:
        conn.execute("DELETE FROM provincial_audit_rules WHERE rule_batch = 'grassroots_demo' OR id LIKE 'RULE-HB-0%'")

    batch1_now = "2026-11-27 09:00"
    for rec in iter_batch1_rule_records():
        conn.execute(
            """
            INSERT INTO provincial_audit_rules(
                id, rule_code, rule_name, category, severity, popup_type, rule_source,
                rule_batch, drug_seq, drug_generic_name,
                target_drug_keyword, target_diag_keyword, target_age_group,
                condition_desc, action_advice, reference_basis,
                enabled, is_builtin, updated_at, updated_by
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,1,?,'湖北省临床药学质控中心')
            ON CONFLICT(id) DO NOTHING
            """,
            (
                rec["id"],
                rec["rule_code"],
                rec["rule_name"],
                rec["category"],
                rec["severity"],
                rec["popup_type"],
                rec["rule_source"],
                rec["rule_batch"],
                rec["drug_seq"],
                rec["drug_generic_name"],
                rec["target_drug_keyword"],
                rec["target_diag_keyword"],
                rec["target_age_group"],
                rec["condition_desc"],
                rec["action_advice"],
                rec["reference_basis"],
                batch1_now,
            ),
        )


def _seed_monitored_audit_samples(conn, *, force_reset: bool = False) -> None:
    """补充 8 种第一批重点监控代表品规及脱敏抽查处方样本（独立于基础门急诊基线，用于演示省级规则库实时命中）。"""
    monitored_drugs: list[tuple[dict, dict]] = [
        (
            {
                "std_drug_id": "YP-2001",
                "gw_drug_dir_id": "GW-2001",
                "medicare_code": "XN07XX0241A001010100001",
                "license_info": "国药准字H20031342",
                "barcode_69": "6920001200011",
                "common_name": "依达拉奉注射液",
                "trade_name": "必存",
                "dose_form": "注射液",
                "spec": "20mL:30mg",
                "pkg_spec": "20mL×5支/盒",
                "pkg_unit": "支",
                "convrat": 1.0,
                "manufacturer": "先声药业有限公司",
                "drug_type": "重点监控抽查品规",
                "category_l1": "神经系统用药",
                "category_l2": "脑细胞保护剂",
                "release_type": "常释",
                "storage_mode": "light_shield",
                "storage_note": "遮光、密闭保存",
                "pediatric_tag": "慎用",
                "pregnancy_tag": "慎用",
                "elderly_tag": "慎用",
                "substitution_group": "monitored_neuro_edaravone",
                "purchase_price": 24.5,
                "retail_price": 24.5,
                "amend_date": "2026-06-15",
            },
            {
                "indication": "急性脑梗死、肌萎缩侧索硬化；线粒体代谢相关神经系统罕见病（如线粒体脑肌病）。",
                "dosage": "注射剂：30mg bid 或 60mg qd，以 0.9% 氯化钠注射液稀释后静脉滴注，疗程≤14天。",
                "contraindication": "严重肾功能障碍者禁用。",
                "interaction": "与葡萄糖注射液、高热量输液或氨基酸制剂混合会降低浓度；不能与抗痉挛药注射液（地西泮、苯妥英钠）或坎利酸钾混合（可产生白色浑浊）。",
                "precaution": "肾功能障碍、脱水、感染、肝功能障碍、心脏疾病、重度意识障碍患者及老年人慎用；须选用 0.9% 氯化钠注射液作溶媒。",
            },
        ),
        (
            {
                "std_drug_id": "YP-2002",
                "gw_drug_dir_id": "GW-2002",
                "medicare_code": "XR03BA0206A001010100002",
                "license_info": "国药准字H20203063",
                "barcode_69": "6920001200028",
                "common_name": "吸入用布地奈德混悬液",
                "trade_name": "普米克令舒",
                "dose_form": "吸入用混悬液",
                "spec": "2mL:1mg",
                "pkg_spec": "2mL×5支/盒",
                "pkg_unit": "支",
                "convrat": 1.0,
                "manufacturer": "正大天晴药业集团股份有限公司",
                "drug_type": "重点监控抽查品规",
                "category_l1": "呼吸系统用药",
                "category_l2": "吸入糖皮质激素",
                "release_type": "常释",
                "storage_mode": "light_shield",
                "storage_note": "遮光、不超过30℃保存，不可冷冻",
                "pediatric_tag": "适用",
                "pregnancy_tag": "慎用",
                "elderly_tag": "适用",
                "substitution_group": "monitored_resp_budesonide",
                "purchase_price": 8.6,
                "retail_price": 8.6,
                "amend_date": "2026-04-20",
            },
            {
                "indication": "支气管哮喘、慢性阻塞性肺疾病、嗜酸性支气管炎引起的慢性咳嗽、变应性咳嗽、围手术期气道管理。",
                "dosage": "雾化吸入：成人起始一次1～2mg，一日2次；维持一次0.5～1mg，一日2次。儿童起始一次0.5～1mg，一日2次。",
                "contraindication": "对布地奈德或本品中任何成分过敏者禁用。",
                "interaction": "与长期酮康唑、克拉霉素、伊曲康唑、利托那韦等强效 CYP3A4 抑制剂合用可显著升高布地奈德全身暴露量，应谨慎合用。",
                "precaution": "可用 0.9% 氯化钠注射液稀释，雾化后须漱口以防口腔念珠菌感染。",
            },
        ),
        (
            {
                "std_drug_id": "YP-2003",
                "gw_drug_dir_id": "GW-2003",
                "medicare_code": "XJ01DD6201A001010100003",
                "license_info": "国药准字H20020597",
                "barcode_69": "6920001200035",
                "common_name": "注射用头孢哌酮钠舒巴坦钠",
                "trade_name": "舒普深",
                "dose_form": "注射用无菌粉末",
                "spec": "1.5g(2:1)",
                "pkg_spec": "1.5g/瓶",
                "pkg_unit": "瓶",
                "convrat": 1.0,
                "manufacturer": "辉瑞制药有限公司",
                "drug_type": "重点监控抽查品规",
                "category_l1": "抗感染用药",
                "category_l2": "β-内酰胺类复方制剂",
                "release_type": "常释",
                "storage_mode": "cool",
                "storage_note": "密闭，在阴凉干燥处（不超过20℃）保存",
                "pediatric_tag": "适用",
                "pregnancy_tag": "慎用",
                "elderly_tag": "慎用",
                "substitution_group": "monitored_abx_cefoperazone_sulbactam",
                "purchase_price": 32.0,
                "retail_price": 32.0,
                "amend_date": "2026-05-10",
            },
            {
                "indication": "上、下呼吸道感染，泌尿道感染，腹腔内感染，败血症，脑膜炎，皮肤软组织及骨关节感染；肝胆围手术期感染预防。",
                "dosage": "成人 2:1 制剂常规一日 1.5～3g，分等量每 12 小时给药 1 次；严重感染可增至一日 12g（舒巴坦最大日剂量 4g）。",
                "contraindication": "对头孢哌酮、舒巴坦或同类药过敏者，以及对 β-内酰胺类药有严重超敏反应史的患者禁用。",
                "interaction": "与氨基糖苷类药、其他头孢菌素合用可增加肾毒性；与乙醇合用可出现双硫仑样反应。",
                "precaution": "无需常规皮试，但用药前必须仔细询问药物过敏史；用药期间及停药后至少5日内禁酒。",
            },
        ),
        (
            {
                "std_drug_id": "YP-2004",
                "gw_drug_dir_id": "GW-2004",
                "medicare_code": "XJ01MA1202A001010100004",
                "license_info": "国药准字H20040091",
                "barcode_69": "6920001200042",
                "common_name": "盐酸左氧氟沙星片",
                "trade_name": "可乐必妥",
                "dose_form": "片剂",
                "spec": "0.5g",
                "pkg_spec": "0.5g×6片/盒",
                "pkg_unit": "盒",
                "convrat": 1.0,
                "manufacturer": "第一三共制药（北京）有限公司",
                "drug_type": "重点监控抽查品规",
                "category_l1": "抗感染用药",
                "category_l2": "氟喹诺酮类抗菌药",
                "release_type": "常释",
                "storage_mode": "light_shield",
                "storage_note": "遮光、密封保存",
                "pediatric_tag": "禁用",
                "pregnancy_tag": "禁用",
                "elderly_tag": "慎用",
                "substitution_group": "monitored_abx_levofloxacin",
                "purchase_price": 18.8,
                "retail_price": 18.8,
                "amend_date": "2026-03-18",
            },
            {
                "indication": "敏感菌引起的呼吸系统、泌尿生殖系统、皮肤软组织及肠道感染；耐多药结核病及幽门螺杆菌感染（按共识评估）。",
                "dosage": "成人根据感染情况，口服每日 250mg～750mg，每日 1 次。",
                "contraindication": "对喹诺酮类药物过敏者、妊娠及哺乳期妇女禁用（拦截）；18岁以下患者避免使用（警示）。",
                "interaction": "与华法林合用应密切监测 INR；与茶碱合用应监测茶碱水平；与铁剂、硫糖铝、多维制剂须间隔至少 2 小时服用。",
                "precaution": "18岁以下儿童及青少年因软骨发育毒性原则上不予使用；警惕肌腱炎及 QT 间期延长风险。",
            },
        ),
        (
            {
                "std_drug_id": "YP-2005",
                "gw_drug_dir_id": "GW-2005",
                "medicare_code": "XA02BC0101A001010100005",
                "license_info": "国药准字H20033444",
                "barcode_69": "6920001200059",
                "common_name": "奥美拉唑肠溶胶囊",
                "trade_name": "洛赛克",
                "dose_form": "肠溶胶囊",
                "spec": "20mg",
                "pkg_spec": "20mg×14粒/盒",
                "pkg_unit": "盒",
                "convrat": 1.0,
                "manufacturer": "阿斯利康制药有限公司",
                "drug_type": "重点监控抽查品规",
                "category_l1": "消化系统用药",
                "category_l2": "质子泵抑制剂(PPI)",
                "release_type": "肠溶",
                "storage_mode": "normal",
                "storage_note": "遮光、密封，在干燥处保存",
                "pediatric_tag": "慎用",
                "pregnancy_tag": "慎用",
                "elderly_tag": "适用",
                "substitution_group": "monitored_ppi_omeprazole",
                "purchase_price": 14.2,
                "retail_price": 14.2,
                "amend_date": "2026-07-01",
            },
            {
                "indication": "十二指肠溃疡、胃溃疡、根除幽门螺杆菌、胃食管反流病（GERD）、反流性食管炎、卓-艾综合征及高危抗栓相关消化道损伤预防。",
                "dosage": "成人十二指肠溃疡、胃溃疡口服一次 20mg，一日 1～2 次，疗程 2～8 周；严重肝损日剂量不超过 20mg。",
                "contraindication": "禁止联合使用阿扎那韦和奈非那韦；对本药或其他苯并咪唑类化合物过敏者禁用。",
                "interaction": "与氯吡格雷合用可降低后者活性代谢产物浓度，减弱抗血小板作用；与华法林合用可升高 INR；与高剂量甲氨蝶呤合用增加中毒风险。",
                "precaution": "需严格把握适应症，无消化道出血或高危抗栓指征者不宜预防性长期联用；合用氯吡格雷时建议换用相互作用较小的泮托拉唑或雷贝拉唑。",
            },
        ),
        (
            {
                "std_drug_id": "YP-2006",
                "gw_drug_dir_id": "GW-2006",
                "medicare_code": "ZN06DX0201A001010100006",
                "license_info": "国药准字H20070226",
                "barcode_69": "6920001200066",
                "common_name": "银杏叶提取物注射液",
                "trade_name": "金纳多",
                "dose_form": "注射液",
                "spec": "5mL:17.5mg",
                "pkg_spec": "5mL×5支/盒",
                "pkg_unit": "支",
                "convrat": 1.0,
                "manufacturer": "济民可信药业有限公司",
                "drug_type": "重点监控抽查品规",
                "category_l1": "心脑血管用药",
                "category_l2": "活血化瘀/循环改善剂",
                "release_type": "常释",
                "storage_mode": "light_shield",
                "storage_note": "遮光、密闭保存",
                "pediatric_tag": "禁用",
                "pregnancy_tag": "慎用",
                "elderly_tag": "慎用",
                "substitution_group": "monitored_vaso_ginkgo",
                "purchase_price": 26.0,
                "retail_price": 26.0,
                "amend_date": "2026-02-28",
            },
            {
                "indication": "脑卒中、记忆力衰退、痴呆、耳鸣、眩晕、周围动脉闭塞症、间歇性跛行症；阿尔茨海默病、血管性痴呆、冠心病（按共识）。",
                "dosage": "静脉滴注：35～70mg，一日 1～2 次，以生理盐水或葡萄糖注射液稀释。",
                "contraindication": "新生儿、婴幼儿禁用（拦截）。",
                "interaction": "注射剂避免与小牛血去蛋白提取物类制剂合用；与抗凝抗血小板药联用注意出血风险。",
                "precaution": "老人、哺乳期妇女慎用，孕妇不建议使用；严禁用于新生儿及婴幼儿。",
            },
        ),
        (
            {
                "std_drug_id": "YP-2007",
                "gw_drug_dir_id": "GW-2007",
                "medicare_code": "XB05AA0101A001010100007",
                "license_info": "国药准字S10940024",
                "barcode_69": "6920001200073",
                "common_name": "人血白蛋白",
                "trade_name": "人血白蛋白",
                "dose_form": "注射液",
                "spec": "20%(50mL:10g)",
                "pkg_spec": "50mL/瓶",
                "pkg_unit": "瓶",
                "convrat": 1.0,
                "manufacturer": "国药集团武汉血液制品有限公司",
                "drug_type": "重点监控抽查品规",
                "category_l1": "血液制品",
                "category_l2": "血浆代用品与蛋白",
                "release_type": "常释",
                "storage_mode": "cold_chain",
                "storage_note": "2-8℃避光冷链保存，严禁冻结",
                "pediatric_tag": "适用",
                "pregnancy_tag": "慎用",
                "elderly_tag": "慎用",
                "substitution_group": "monitored_blood_albumin",
                "purchase_price": 410.0,
                "retail_price": 410.0,
                "amend_date": "2026-08-10",
            },
            {
                "indication": "血容量不足、显著低白蛋白血症（≤30g/L）、新生儿高胆红素血症、ARDS、休克、肝硬化腹水、肾病综合征、重症胰腺炎及烧伤等。",
                "dosage": "静脉滴注：严重烧伤或失血性休克一次 5～10g；肝硬化/肾病慢性白蛋白缺乏一日 5～10g。",
                "contraindication": "对白蛋白有严重过敏者、严重贫血或心力衰竭患者慎用或禁用。",
                "interaction": "不得与血管收缩药、蛋白水解酶或含酒精溶液混合输注。",
                "precaution": "严禁作为一般营养补充剂用于血清白蛋白正常（>30g/L）且无休克/腹水指征的患者。",
            },
        ),
        (
            {
                "std_drug_id": "YP-2008",
                "gw_drug_dir_id": "GW-2008",
                "medicare_code": "XN02AF0301A001010100008",
                "license_info": "国药准字H20080329",
                "barcode_69": "6920001200080",
                "common_name": "地佐辛注射液",
                "trade_name": "加罗宁",
                "dose_form": "注射液",
                "spec": "1mL:5mg",
                "pkg_spec": "1mL×5支/盒",
                "pkg_unit": "支",
                "convrat": 1.0,
                "manufacturer": "扬子江药业集团有限公司",
                "drug_type": "重点监控抽查品规",
                "category_l1": "麻醉镇痛用药",
                "category_l2": "第二类精神药品",
                "release_type": "常释",
                "storage_mode": "light_shield",
                "storage_note": "遮光、密闭保存，按第二类精神药品专柜管理",
                "pediatric_tag": "慎用",
                "pregnancy_tag": "慎用",
                "elderly_tag": "慎用",
                "substitution_group": "monitored_psych_dezocine",
                "purchase_price": 68.0,
                "retail_price": 68.0,
                "amend_date": "2026-07-12",
            },
            {
                "indication": "需阿片类镇痛药治疗的各种中重度疼痛（如术后镇痛、内脏痛及癌痛）。",
                "dosage": "肌注一次 5～20mg，最高日剂量不超过 120mg；静注初剂量 5mg。第二类精神药品门诊单张处方一般不超过 7 日常用量。",
                "contraindication": "对阿片类镇痛药过敏者禁用；严重呼吸抑制者慎用。",
                "interaction": "与中枢神经系统抑制剂（镇静催眠药、乙醇）合用可增强呼吸抑制与镇静风险。",
                "precaution": "严格执行《处方管理办法》：门诊二类精神药品每张处方不得超过7日常用量（特殊延长须医师注明理由），住院不超过一日常用量。",
            },
        ),
    ]

    mono_cols = ["std_drug_id", "display_indication_label", "population_fallback_note"] + list(MONOGRAPH_FIELD_KEYS)
    mono_sql = (
        f"INSERT INTO drug_monographs({','.join(f'\"{c}\"' for c in mono_cols)}) "
        f"VALUES ({','.join('?' for _ in mono_cols)}) ON CONFLICT(std_drug_id) DO NOTHING"
    )
    for m, mono_core in monitored_drugs:
        conn.execute(
            """
            INSERT INTO drug_master(
                std_drug_id, gw_drug_dir_id, medicare_code, license_info, barcode_69,
                common_name, trade_name, dose_form, spec, pkg_spec, pkg_unit, convrat,
                manufacturer, drug_type, category_l1, category_l2, release_type,
                storage_mode, storage_note, pediatric_tag, pregnancy_tag, elderly_tag,
                substitution_group, purchase_price, retail_price, amend_date, image_url,
                is_essential_drug, essential_batch
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(std_drug_id) DO NOTHING
            """,
            (
                m["std_drug_id"],
                m["gw_drug_dir_id"],
                m["medicare_code"],
                m["license_info"],
                m["barcode_69"],
                m["common_name"],
                m["trade_name"],
                m["dose_form"],
                m["spec"],
                m["pkg_spec"],
                m["pkg_unit"],
                m["convrat"],
                m["manufacturer"],
                m["drug_type"],
                m["category_l1"],
                m["category_l2"],
                m["release_type"],
                m["storage_mode"],
                m["storage_note"],
                m["pediatric_tag"],
                m["pregnancy_tag"],
                m["elderly_tag"],
                m["substitution_group"],
                m["purchase_price"],
                m["retail_price"],
                m["amend_date"],
                "",
                0,
                "重点监控合理用药（第一批）",
            ),
        )
        full_mono = {
            "commonName": m["common_name"],
            "drugName": m["trade_name"],
            "spec": m["spec"],
            "indication": mono_core["indication"],
            "dosage": mono_core["dosage"],
            "contraindication": mono_core["contraindication"],
            "interaction": mono_core["interaction"],
            "precaution": mono_core["precaution"],
            "storage": m["storage_note"],
            "licenseInfo": m["license_info"],
            "amendDate": m["amend_date"],
            "enterpriseName": m["manufacturer"],
            "isRx": "处方药",
            "functionCategory": f"{m['category_l1']} / {m['category_l2']}",
        }
        conn.execute(
            mono_sql,
            [
                m["std_drug_id"],
                "适应症",
                "依据《湖北省医疗机构自定义审方规则库（第一批）》及药品说明书整理。",
                *[full_mono.get(k, "") for k in MONOGRAPH_FIELD_KEYS],
            ],
        )

    if force_reset:
        conn.execute("DELETE FROM monitored_audit_prescriptions")
    else:
        existing_cnt = conn.execute("SELECT COUNT(*) FROM monitored_audit_prescriptions").fetchone()[0]
        if existing_cnt >= 24:
            return

    org_lic = {r["std_org_id"]: r["lic_no"] for r in conn.execute("SELECT std_org_id, lic_no FROM orgs").fetchall()}
    drug_meta = {
        r["std_drug_id"]: dict(r)
        for r in conn.execute("SELECT std_drug_id, medicare_code, pkg_unit FROM drug_master WHERE std_drug_id LIKE 'YP-20%'").fetchall()
    }
    if not org_lic or not drug_meta:
        return

    # 覆盖 2026-09 / 2026-10 / 2026-11 的脱敏重点监控抽查样本（含违规拦截/警示案例与正常合理案例）
    # (id, org_id, date, visit, dept, gender, age_group, diag, diag_code, drug_id, qty, warn_lvl, prob_type, rule_hint, phar_status, is_psych)
    sample_cases: list[tuple] = [
        # --- 2026-11 违规重点监控案例（11 例，命中 10 条第一批官方规则）---
        ("MPRES-2611-01", "tc_lead", "2026-11-26", "住院", "神经内科", "男", "老年", "急性脑梗死", "I63.900", "YP-2001", 32.0, "禁用", "超疗程（急性脑梗死静滴依达拉奉连续第16天，超出≤14天拦截红线）", "疗程", "系统拦截-医生作废重写", "0"),
        ("MPRES-2611-02", "hf_lead", "2026-11-25", "住院", "神经内科", "女", "老年", "急性脑梗死", "I63.900", "YP-2001", 10.0, "慎用", "溶媒选择不当（医嘱以5%葡萄糖注射液稀释依达拉奉，易致主药浓度降低）", "溶媒选择", "系统自动通过", "0"),
        ("MPRES-2611-03", "tc_lead", "2026-11-24", "住院", "呼吸与危重症科", "男", "成人", "社区获得性肺炎（β-内酰胺类过敏史）", "J15.900", "YP-2003", 6.0, "禁用", "禁忌证拦截（患者既往头孢/青霉素严重过敏史，禁止使用头孢哌酮舒巴坦）", "禁忌证", "系统拦截-医生作废重写", "0"),
        ("MPRES-2611-04", "hf_lead", "2026-11-23", "门诊", "急诊科", "女", "儿童", "急性细菌性支气管炎", "J20.900", "YP-2004", 1.0, "不推荐", "禁忌证/特殊人群（14岁未成年患儿开具左氧氟沙星，属18岁以下警示禁忌）", "禁忌证", "药师干预后医生修改", "0"),
        ("MPRES-2611-05", "hf_rm", "2026-11-22", "门诊", "全科门诊", "女", "成人", "妊娠期急性尿路感染", "O23.400", "YP-2004", 1.0, "禁用", "禁忌证拦截（妊娠期妇女绝对禁用左氧氟沙星等喹诺酮类抗菌药）", "禁忌证", "系统拦截-医生作废重写", "0"),
        ("MPRES-2611-06", "tc_lead", "2026-11-21", "门诊", "心血管内科", "男", "老年", "冠心病PCI术后（联用氯吡格雷）", "I25.103", "YP-2005", 2.0, "慎用", "药物相互作用（奥美拉唑与氯吡格雷合用降低抗血小板活性代谢产物）", "相互作用", "药师干预后医生修改", "0"),
        ("MPRES-2611-07", "tc_js", "2026-11-20", "门诊", "全科门诊", "男", "成人", "普通上呼吸道感染（无消化道指征预防用PPI）", "J06.900", "YP-2005", 2.0, "慎用", "超适应症（无消化性溃疡、出血或高危抗栓指征预防性开具奥美拉唑）", "适应症", "系统自动通过", "0"),
        ("MPRES-2611-08", "hf_lead", "2026-11-19", "门诊", "呼吸内科", "女", "成人", "支气管哮喘急性发作（合用克拉霉素）", "J45.900", "YP-2002", 5.0, "慎用", "药物相互作用（吸入用布地奈德与强效CYP3A4抑制剂克拉霉素合用未评估）", "相互作用", "系统自动通过", "0"),
        ("MPRES-2611-09", "hf_rm", "2026-11-18", "门诊", "儿科", "男", "儿童", "婴幼儿头晕待查", "R42.x00", "YP-2006", 2.0, "禁用", "禁忌证拦截（银杏叶提取物注射液禁用于新生儿及婴幼儿）", "禁忌证", "系统拦截-医生作废重写", "0"),
        ("MPRES-2611-10", "tc_lead", "2026-11-16", "住院", "普外科", "男", "老年", "术后营养支持（血清白蛋白36.5g/L）", "Z48.800", "YP-2007", 2.0, "慎用", "超适应症（血清白蛋白>30g/L且无休克/大量腹水指征，不宜常规用人血白蛋白）", "适应症", "系统自动通过", "0"),
        ("MPRES-2611-11", "hf_lead", "2026-11-15", "门诊", "疼痛门诊", "男", "成人", "慢性腰腿痛", "M54.500", "YP-2008", 12.0, "不推荐", "特殊药品处方量超限（第二类精神药品地佐辛门诊单张开具12日常用量且未注明理由）", "特殊药品处方量", "药师干预后医生修改", "1"),
        # --- 2026-11 规范合理重点监控样本（5 例）---
        ("MPRES-2611-12", "tc_lead", "2026-11-27", "住院", "神经内科", "男", "老年", "急性脑梗死（发病24h内，0.9%NS稀释，第5天）", "I63.900", "YP-2001", 10.0, "合理", "", "", "系统自动通过", "0"),
        ("MPRES-2611-13", "tc_lead", "2026-11-24", "住院", "重症医学科", "女", "老年", "失代偿期肝硬化伴低白蛋白血症（24g/L）", "K74.600", "YP-2007", 2.0, "合理", "", "", "系统自动通过", "0"),
        ("MPRES-2611-14", "hf_lead", "2026-11-21", "门诊", "消化内科", "男", "成人", "十二指肠溃疡（规范4周疗程）", "K26.900", "YP-2005", 1.0, "合理", "", "", "系统自动通过", "0"),
        ("MPRES-2611-15", "hf_lead", "2026-11-17", "门诊", "呼吸内科", "男", "成人", "慢性阻塞性肺疾病稳定期雾化", "J44.900", "YP-2002", 5.0, "合理", "", "", "系统自动通过", "0"),
        ("MPRES-2611-16", "tc_lead", "2026-11-14", "住院", "骨科", "女", "成人", "全膝置换术后急性镇痛（1日常用量）", "Z96.601", "YP-2008", 2.0, "合理", "", "", "系统自动通过", "1"),
        # --- 2026-10 重点监控抽查样本（6 例）---
        ("MPRES-2610-01", "tc_lead", "2026-10-22", "住院", "神经内科", "男", "老年", "急性脑梗死", "I63.900", "YP-2001", 30.0, "禁用", "超疗程（急性脑梗死静滴依达拉奉连续第15天，超出≤14天拦截红线）", "疗程", "系统拦截-医生作废重写", "0"),
        ("MPRES-2610-02", "hf_lead", "2026-10-19", "门诊", "心血管内科", "女", "老年", "冠心病支架术后（联用氯吡格雷）", "I25.103", "YP-2005", 2.0, "慎用", "药物相互作用（奥美拉唑与氯吡格雷合用降低抗血小板作用）", "相互作用", "药师干预后医生修改", "0"),
        ("MPRES-2610-03", "tc_lead", "2026-10-16", "住院", "呼吸内科", "男", "成人", "胆囊炎合并肺部感染（联用阿米卡星）", "K81.000", "YP-2003", 4.0, "慎用", "药物相互作用（头孢哌酮舒巴坦与氨基糖苷类合用增加肾毒性风险）", "相互作用", "系统自动通过", "0"),
        ("MPRES-2610-04", "hf_lead", "2026-10-12", "住院", "普外科", "女", "成人", "术后一般补液（血清白蛋白35.2g/L）", "Z48.800", "YP-2007", 1.0, "慎用", "超适应症（非显著低白蛋白血症常规输注人血白蛋白）", "适应症", "药师干预后医生修改", "0"),
        ("MPRES-2610-05", "tc_ms", "2026-10-09", "门诊", "全科门诊", "男", "成人", "细菌性社区获得性肺炎", "J15.900", "YP-2004", 1.0, "合理", "", "", "系统自动通过", "0"),
        ("MPRES-2610-06", "hf_zm", "2026-10-06", "门诊", "全科门诊", "女", "成人", "胃食管反流病", "K21.900", "YP-2005", 1.0, "合理", "", "", "系统自动通过", "0"),
        # --- 2026-09 重点监控抽查样本（4 例）---
        ("MPRES-2609-01", "tc_lead", "2026-09-21", "住院", "神经内科", "女", "老年", "急性脑梗死", "I63.900", "YP-2001", 10.0, "慎用", "溶媒选择不当（5%葡萄糖注射液稀释依达拉奉）", "溶媒选择", "系统自动通过", "0"),
        ("MPRES-2609-02", "hf_lead", "2026-09-17", "门诊", "疼痛门诊", "男", "成人", "术后切口痛", "R52.000", "YP-2008", 10.0, "不推荐", "特殊药品处方量超限（第二类精神药品地佐辛门诊超7日常用量）", "特殊药品处方量", "药师干预后医生修改", "1"),
        ("MPRES-2609-03", "tc_lead", "2026-09-12", "住院", "消化内科", "男", "成人", "十二指肠溃疡伴出血", "K26.400", "YP-2005", 2.0, "合理", "", "", "系统自动通过", "0"),
        ("MPRES-2609-04", "hf_lead", "2026-09-08", "住院", "呼吸内科", "女", "成人", "医院获得性肺炎", "J18.900", "YP-2003", 4.0, "合理", "", "", "系统自动通过", "0"),
    ]

    rows_to_insert = []
    for idx, c in enumerate(sample_cases, start=1):
        (
            rid,
            org_id,
            p_date,
            vtype,
            dept,
            gender,
            age_grp,
            diag,
            diag_code,
            drug_id,
            qty,
            warn_lvl,
            prob_type,
            rule_hint,
            phar_st,
            is_psych,
        ) = c
        if org_id not in org_lic or drug_id not in drug_meta:
            continue
        dm = drug_meta[drug_id]
        pres_no = f"MRX{p_date.replace('-', '')}{org_id[:2].upper()}{idx:03d}"
        rows_to_insert.append(
            (
                rid,
                org_id,
                org_lic[org_id],
                pres_no,
                p_date,
                vtype,
                dept,
                _hash_patient(f"42000019800101M{idx:04d}"),
                gender,
                age_grp,
                diag,
                diag_code,
                drug_id,
                dm["medicare_code"],
                float(qty),
                dm["pkg_unit"],
                "合理",
                warn_lvl,
                prob_type,
                rule_hint,
                phar_st,
                "0",
                is_psych,
            )
        )

    conn.executemany(
        """
        INSERT INTO monitored_audit_prescriptions(
            id, std_org_id, lic_no, pres_no, pres_date, visit_type, dept_name,
            patient_hash, gender, age_group, diag_name, diag_code, std_drug_id,
            raw_drug_code, disp_qty, disp_unit, pres_warn_level, drug_warn_level,
            drug_prob_type, rule_target_hint, phar_status, is_narcotic, is_psychotropic
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO NOTHING
        """,
        rows_to_insert,
    )
    # 兼容存量演示库：将用于展示「区域初审放行 · 省标复核检出（规则差异）」的代表处方同步为系统自动通过
    conn.execute(
        """
        UPDATE monitored_audit_prescriptions
        SET phar_status = '系统自动通过'
        WHERE id IN ('MPRES-2611-02', 'MPRES-2611-07', 'MPRES-2611-08', 'MPRES-2611-10', 'MPRES-2610-03', 'MPRES-2609-01')
        """
    )


def _seed_syndrome_warning(conn, *, force_reset: bool = False) -> None:
    """生成公卫「五大症候群」预警数据（发热呼吸道与腹泻均直连退烧/抗病毒/止泻真实处方异动，其余三大症候群配哨点基线）。"""
    present_orgs = {r[0] for r in conn.execute("SELECT std_org_id FROM orgs").fetchall()}
    if not force_reset:
        seeded_orgs = {r[0] for r in conn.execute("SELECT DISTINCT std_org_id FROM syndrome_warning_snapshots").fetchall()}
        if present_orgs and present_orgs.issubset(seeded_orgs):
            return
    conn.execute("DELETE FROM syndrome_warning_snapshots")

    rng = random.Random(20261205)

    def _agg_pres_and_yoy(drug_ids: tuple[str, ...]) -> tuple[dict[tuple[str, str], float], dict[tuple[str, str], float]]:
        ph_d = ",".join("?" for _ in drug_ids)
        cur_map: dict[tuple[str, str], float] = {}
        for r in conn.execute(
            f"""
            SELECT substr(pres_date, 1, 7) AS ym, std_org_id, SUM(disp_qty) AS qty
            FROM outp_pres_detail_clean
            WHERE std_drug_id IN ({ph_d})
            GROUP BY ym, std_org_id
            """,
            drug_ids,
        ).fetchall():
            cur_map[(r["ym"], r["std_org_id"])] = float(r["qty"])
        yoy_map: dict[tuple[str, str], float] = {}
        for r in conn.execute(
            f"""
            SELECT stat_month, std_org_id, SUM(yoy_disp_qty) AS qty
            FROM drug_usage_yoy_baseline
            WHERE std_drug_id IN ({ph_d})
            GROUP BY stat_month, std_org_id
            """,
            drug_ids,
        ).fetchall():
            yoy_map[(r["stat_month"], r["std_org_id"])] = float(r["qty"])
        return cur_map, yoy_map

    # 1. 发热呼吸道症候群直连退烧药、抗病毒药及呼吸道抗感染真实处方明细
    resp_drugs = (
        "YP-1001", "YP-1002", "YP-1020", "YP-1007", "YP-1008", "YP-1009",
        "YP-1003", "YP-1004", "YP-1005", "YP-1006", "YP-1018",
    )
    resp_cur, resp_yoy = _agg_pres_and_yoy(resp_drugs)

    # 2. 腹泻症候群直连蒙脱石散与口服补液盐散(Ⅲ)真实处方明细
    diarrhea_drugs = ("YP-1021", "YP-1022")
    diar_cur, diar_yoy = _agg_pres_and_yoy(diarrhea_drugs)

    org_scale = {
        "tc_lead": 1.35,
        "hf_lead": 1.25,
        "tc_js": 0.65,
        "hf_rm": 0.60,
        "tc_ms": 0.42,
        "hf_zm": 0.45,
    }
    months_seq = ("2026-09", "2026-10", "2026-11")
    prev_map = {"2026-09": "", "2026-10": "2026-09", "2026-11": "2026-10"}

    # 其余 3 大低发法定症候群哨点监测配置
    other_syndromes = [
        (
            "fever_rash",
            "发热伴出疹症候群",
            44.0,
            (1.00, 1.03, 1.06),
            (1.02, 1.04, 1.07),
            ["氯雷他定糖浆", "炉甘石洗剂", "阿昔洛韦片"],
            "抗组胺、外用止痒与抗病毒哨点用药波动平稳，未见聚集性出疹传播信号",
        ),
        (
            "fever_hemorrhage",
            "发热伴出血症候群",
            18.0,
            (1.00, 0.99, 1.01),
            (1.00, 1.01, 1.02),
            ["氨甲环酸注射液", "酚磺乙胺注射液", "升血小板监测品规"],
            "止血及出血支持哨点用药处于常态低位，无异常聚集风险",
        ),
        (
            "encephalitis_meningitis",
            "脑炎脑膜炎症候群",
            15.0,
            (1.00, 0.98, 0.99),
            (1.01, 1.00, 1.01),
            ["20%甘露醇注射液", "注射用头孢曲松钠"],
            "脱水降颅压及中枢抗感染哨点用药量平稳，未触发异常预警",
        ),
    ]

    rows: list[tuple] = []
    for org_id in sorted(present_orgs):
        scale = org_scale.get(org_id, 0.6)
        for m_idx, ym in enumerate(months_seq):
            prev_m = prev_map[ym]
            # 1. 发热呼吸道症候群（退烧药 + 抗病毒药 + 呼吸道抗感染真实处方）
            r_cur = round(resp_cur.get((ym, org_id), 0.0), 1)
            r_prev = round(resp_cur.get((prev_m, org_id), 0.0), 1) if prev_m else round(r_cur * 0.92, 1)
            r_yoy = round(resp_yoy.get((ym, org_id), max(1.0, r_cur / 1.45)), 1)
            rows.append(
                (
                    f"SYN-{ym}-{org_id}-respiratory_fever",
                    ym,
                    org_id,
                    "respiratory_fever",
                    "发热呼吸道症候群",
                    r_cur,
                    r_prev,
                    r_yoy,
                    json.dumps(["布洛芬混悬液", "对乙酰氨基酚口服混悬液", "磷酸奥司他韦颗粒", "连花清瘟胶囊", "阿奇霉素干混悬剂"], ensure_ascii=False),
                    "退烧药（布洛芬/对乙酰氨基酚）与抗病毒药（磷酸奥司他韦/连花清瘟）同比环比同步飙升，提示秋冬季流感与支原体呼吸道感染进入高发期；基层部分处方虽仅写普通感冒或发热待查，但必开对症用药信号已显著抬升",
                )
            )
            # 2. 腹泻症候群（蒙脱石散 + 口服补液盐散(Ⅲ) 真实处方）
            d_cur = round(diar_cur.get((ym, org_id), 0.0), 1)
            d_prev = round(diar_cur.get((prev_m, org_id), 0.0), 1) if prev_m else round(d_cur * 0.94, 1)
            d_yoy = round(diar_yoy.get((ym, org_id), max(1.0, d_cur / 1.28)), 1)
            rows.append(
                (
                    f"SYN-{ym}-{org_id}-diarrhea",
                    ym,
                    org_id,
                    "diarrhea",
                    "腹泻症候群",
                    d_cur,
                    d_prev,
                    d_yoy,
                    json.dumps(["蒙脱石散", "口服补液盐散(Ⅲ)", "盐酸小檗碱片"], ensure_ascii=False),
                    "止泻药（蒙脱石散）与低渗补液盐（口服补液盐散(Ⅲ)）环比同比双抬头，提示秋冬季轮状/诺如病毒性腹泻升温；基层常笼统诊断为消化不良或腹痛待查，对症止泻用药监测更具先行敏感度",
                )
            )
            # 3-5. 其余 3 大症候群
            for s_code, s_name, base_q, m_mults, yoy_mults, drugs_lst, signal in other_syndromes:
                cur_q = round(base_q * scale * m_mults[m_idx] * rng.uniform(0.94, 1.06), 1)
                prev_q = round(base_q * scale * (m_mults[m_idx - 1] if m_idx > 0 else 0.98) * rng.uniform(0.95, 1.05), 1)
                yoy_q = round(cur_q / (yoy_mults[m_idx] * rng.uniform(0.97, 1.03)), 1)
                rows.append(
                    (
                        f"SYN-{ym}-{org_id}-{s_code}",
                        ym,
                        org_id,
                        s_code,
                        s_name,
                        cur_q,
                        prev_q,
                        yoy_q,
                        json.dumps(drugs_lst, ensure_ascii=False),
                        signal,
                    )
                )

    conn.executemany(
        """
        INSERT INTO syndrome_warning_snapshots(
            id, stat_month, std_org_id, syndrome_code, syndrome_name,
            current_qty, prev_qty, yoy_qty, sentinel_drugs_json, clinical_signal
        ) VALUES (?,?,?,?,?,?,?,?,?,?)
        """,
        rows,
    )


DEFAULT_SYNDROME_MONITORING_RULES: list[dict[str, object]] = [
    {
        "syndrome_code": "respiratory_fever",
        "syndrome_name": "发热呼吸道症候群",
        "enabled": 1,
        "red_yoy_pct": 35.0,
        "red_mom_pct": 30.0,
        "amber_yoy_pct": 18.0,
        "amber_mom_pct": 15.0,
        "sentinel_drugs": ["布洛芬混悬液", "对乙酰氨基酚口服混悬液", "磷酸奥司他韦颗粒", "连花清瘟胶囊", "阿奇霉素干混悬剂"],
        "clinical_signal_note": "退烧药与抗病毒药同比环比同步飙升，提示秋冬季流感及支原体呼吸道感染高发；即使基层处方存在笼统或偏离诊断，必需对症用药异动仍可提前捕捉流行趋势",
        "response_advice": "触发红色高预警时，优先启动县域医共体退烧药、抗病毒药（磷酸奥司他韦颗粒）与儿科抗感染药动态备药，并结合基层诊断分布向疾控同步预警提示。",
        "sort_order": 10,
    },
    {
        "syndrome_code": "diarrhea",
        "syndrome_name": "腹泻症候群",
        "enabled": 1,
        "red_yoy_pct": 35.0,
        "red_mom_pct": 30.0,
        "amber_yoy_pct": 18.0,
        "amber_mom_pct": 15.0,
        "sentinel_drugs": ["蒙脱石散", "口服补液盐散(Ⅲ)", "盐酸小檗碱片"],
        "clinical_signal_note": "秋冬季病毒性腹泻（轮状/诺如）驱动蒙脱石散与口服补液盐散(Ⅲ)同比环比抬头；基层处方常泛化写成消化不良或腹痛待查，以必开止泻补液药为主信号更可靠",
        "response_advice": "触发橙色关注及以上时，重点巡检乡镇卫生院蒙脱石散与口服补液盐散(Ⅲ)周转库存，核查儿科门诊聚集性病例。",
        "sort_order": 20,
    },
    {
        "syndrome_code": "fever_rash",
        "syndrome_name": "发热伴出疹症候群",
        "enabled": 1,
        "red_yoy_pct": 35.0,
        "red_mom_pct": 30.0,
        "amber_yoy_pct": 18.0,
        "amber_mom_pct": 15.0,
        "sentinel_drugs": ["氯雷他定糖浆", "炉甘石洗剂", "阿昔洛韦片"],
        "clinical_signal_note": "抗组胺与外用止痒、抗病毒哨点用药波动平稳，未见聚集性出疹传播信号",
        "response_advice": "按月监测托幼与学龄儿童抗病毒及外用止痒用药趋势，异常聚集时联动发热门诊排查。",
        "sort_order": 30,
    },
    {
        "syndrome_code": "fever_hemorrhage",
        "syndrome_name": "发热伴出血症候群",
        "enabled": 1,
        "red_yoy_pct": 35.0,
        "red_mom_pct": 30.0,
        "amber_yoy_pct": 18.0,
        "amber_mom_pct": 15.0,
        "sentinel_drugs": ["氨甲环酸注射液", "酚磺乙胺注射液", "升血小板监测品规"],
        "clinical_signal_note": "止血及出血支持哨点用药处于常态低位，无异常聚集风险",
        "response_advice": "保持急诊止血与支持用药基线监测，如发现单院短期突增立即核对急诊诊断与传染病报卡。",
        "sort_order": 40,
    },
    {
        "syndrome_code": "encephalitis_meningitis",
        "syndrome_name": "脑炎脑膜炎症候群",
        "enabled": 1,
        "red_yoy_pct": 35.0,
        "red_mom_pct": 30.0,
        "amber_yoy_pct": 18.0,
        "amber_mom_pct": 15.0,
        "sentinel_drugs": ["20%甘露醇注射液", "注射用头孢曲松钠"],
        "clinical_signal_note": "脱水降颅压及中枢抗感染哨点用药量平稳，未触发异常预警",
        "response_advice": "持续跟踪县级总院急诊甘露醇与三代头孢用药异动，确保抢救药品库存不低于安全线。",
        "sort_order": 50,
    },
]


def _seed_delivery_dispatches(conn, *, force_reset: bool = False) -> None:
    """初始化配送企业监管季度通报推送留痕（演示推送省医保局与省药监局）。"""
    if force_reset:
        conn.execute("DELETE FROM delivery_report_dispatches")
    elif conn.execute("SELECT 1 FROM delivery_report_dispatches LIMIT 1").fetchone():
        return
    rows = [
        (
            "DISP-2026Q3-01",
            "hubei",
            "2026-Q3",
            "湖北省医疗保障局（医药价格和招标采购处）",
            "jgzcc@ybj.hubei.gov.cn",
            "pdf",
            "quarterly_auto",
            "湖北省 2026 年第三季度配送企业履约监管通报",
            "已推送（季度自动）",
            "2026-10-08 09:00:00",
            "省卫健委药政处（定时推送）",
            "依据省招采子系统 2026-Q3 订单与验收数据生成，已同步抄送协同监管。",
        ),
        (
            "DISP-2026Q3-02",
            "hubei",
            "2026-Q3",
            "湖北省药品监督管理局（药品经营监管处）",
            "ypjy@mpa.hubei.gov.cn",
            "docx",
            "quarterly_auto",
            "湖北省 2026 年第三季度配送企业履约监管通报",
            "已推送（季度自动）",
            "2026-10-08 09:02:00",
            "省卫健委药政处（定时推送）",
            "附重点关注配送企业超期与冷链履约督办清单。",
        ),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO delivery_report_dispatches(
            id, scope, period_label, recipient_dept, recipient_email, format_type,
            schedule_mode, report_title, status, dispatched_at, dispatched_by, note
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        rows,
    )


def _seed_syndrome_monitoring_rules(conn, *, force_reset: bool = False) -> None:
    """初始化湖北省公卫五大症候群监测预警规则表（支持现场调参与一键复位）。"""
    if force_reset:
        conn.execute("DELETE FROM syndrome_monitoring_rules")
    now = "2026-11-28 09:00"
    for item in DEFAULT_SYNDROME_MONITORING_RULES:
        conn.execute(
            """
            INSERT OR IGNORE INTO syndrome_monitoring_rules(
                syndrome_code, syndrome_name, enabled,
                red_yoy_pct, red_mom_pct, amber_yoy_pct, amber_mom_pct,
                sentinel_drugs_json, clinical_signal_note, response_advice,
                sort_order, updated_at, updated_by
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                item["syndrome_code"],
                item["syndrome_name"],
                item["enabled"],
                item["red_yoy_pct"],
                item["red_mom_pct"],
                item["amber_yoy_pct"],
                item["amber_mom_pct"],
                json.dumps(item["sentinel_drugs"], ensure_ascii=False),
                item["clinical_signal_note"],
                item["response_advice"],
                item["sort_order"],
                now,
                "省卫健委药政处",
            ),
        )


def _row_counts(conn) -> dict[str, int]:
    tables = [
        "orgs",
        "drug_master",
        "drug_monographs",
        "drug_interactions",
        "his_hos_drug_inventory",
        "patient_shortage_requests",
        "ygt_surplus_detail",
        "ygt_dispatch_apply",
        "outp_pres_detail_clean",
        "monitored_audit_prescriptions",
        "audit_intervention_summary",
        "drug_delivery_orders",
        "drug_usage_yoy_baseline",
        "catalog_governance_records",
        "provincial_audit_rules",
        "syndrome_warning_snapshots",
        "syndrome_monitoring_rules",
    ]
    return {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}
