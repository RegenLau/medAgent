"""三源融合仿真数据集（2 医共体 × 4 医院 × 20 品规 × 2026年9-11月）与一键复位能力。

数据严格埋入 3 条真实感演示剧情：
1. 剧情A（秋冬季儿科呼吸道/支原体高峰）：10-11月儿科退热/呼吸处方飙升，布洛芬混悬液、孟鲁司特钠、阿奇霉素告急。
2. 剧情B（基层短缺 vs 牵头院积压 + 冷链/规格核查）：容美镇/隽水镇缺预混胰岛素与二甲双胍，牵头院正好有余量与近效期库存。
3. 剧情C（审方警示 + 说明书溯源 + 数据质量体检）：含重复用药/DDI/特殊人群慎用警示、3条23个1假医保码、1条审方日报率值勾稽偏差。
"""

from __future__ import annotations

import hashlib
import random
from datetime import date, timedelta

from .config import MONOGRAPH_FIELD_KEYS, SNAPSHOT_DATE
from .db import get_conn, init_schema
from .ops_service import seed_ops_data
from .seed_monographs import DDI_RULES, DRUG_CATALOG, DRUG_IMAGE_URLS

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

# 每家医院对19个品规的库存、预警线、30天净消耗、效期、提前期设计：(qty, threshold, expend30, expire_date, lead_days)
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
]


def _hash_patient(raw_id_card: str) -> str:
    return hashlib.sha256(f"hb-dsh-salt::{raw_id_card}".encode()).hexdigest()[:16]


def seed_all(*, force_reset: bool = False) -> dict[str, int]:
    """初始化或一键复位全部三源仿真数据。"""
    init_schema()
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        existing_orgs = {r[0] for r in conn.execute("SELECT std_org_id FROM orgs")}
        upgrading = bool(existing_orgs) and not force_reset
        new_orgs = [o for o in ORGS_SEED if not upgrading or o["std_org_id"] not in existing_orgs]
        new_org_ids = {o["std_org_id"] for o in new_orgs}
        if upgrading:
            for drug_id, img_url in DRUG_IMAGE_URLS.items():
                if img_url:
                    conn.execute(
                        "UPDATE drug_master SET image_url = ? WHERE std_drug_id = ? AND COALESCE(image_url, '') = ''",
                        (img_url, drug_id),
                    )
            if not new_orgs:
                seed_ops_data(conn, force_reset=False)
                return _row_counts(conn)

        if force_reset:
            for tbl in (
                "agent_attachments",
                "agent_threads",
                "agent_sessions",
                "reports",
                "audit_intervention_summary",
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
        dirty_code_targets = {
            ("hf_rm", "YP-1009", "2026-11-12"),
            ("tc_js", "YP-1018", "2026-11-16"),
            ("hf_rm", "YP-1008", "2026-11-20"),
        }

        def _populate_org_group(group_orgs: list[dict[str, str]], group_rng: random.Random) -> None:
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
                        if month == 11 and cur.day >= 15 and drug_id in ("YP-1001", "YP-1003", "YP-1004", "YP-1008"):
                            mult *= 1.32
                        expected_lines = max(0, round(base_qty * scale * mult * group_rng.uniform(0.75, 1.25)))
                        if expected_lines == 0:
                            continue
                        m = master_by_id[drug_id]
                        n_pres = 1 if expected_lines <= 2 else 2
                        per_qty = max(1, round(expected_lines / n_pres))
                        for k in range(n_pres):
                            pres_no = f"RX{cur.strftime('%Y%m%d')}{org_id[:2].upper()}{seq:05d}"
                            pid_hash = _hash_patient(f"42000019900101{seq:04d}")
                            raw_code = (
                                "11111111111111111111111"
                                if (org_id, drug_id, d_str) in dirty_code_targets and k == 0
                                else m["medicare_code"]
                            )
                            warn_lvl = "合理"
                            prob_type = ""
                            phar_st = "系统自动通过"
                            if drug_id == "YP-1009" and cur.day in (4, 11, 18, 24) and k == 0:
                                warn_lvl = "不推荐"
                                prob_type = "重复用药（与对乙酰氨基酚混悬液同含对乙酰氨基酚）"
                                phar_st = "药师干预后医生修改"
                            elif drug_id == "YP-1016" and cur.day in (6, 17, 25) and k == 0:
                                warn_lvl = "禁用"
                                prob_type = "药物相互作用（合用华法林出血风险）"
                                phar_st = "系统拦截-医生作废重写"
                            elif drug_id == "YP-1005" and cur.day in (9, 21) and month == 11 and k == 0:
                                warn_lvl = "慎用"
                                prob_type = "超适应症（支原体肺炎单用头孢克肟无效）"
                                phar_st = "药师干预后医生修改"
                            elif drug_id == "YP-1012" and cur.day in (14, 26) and k == 0:
                                warn_lvl = "慎用"
                                prob_type = "用法用量异常（缓释片嘱掰开半片服用）"
                                phar_st = "药师干预后医生修改"

                            day_total_pres += 1
                            if warn_lvl != "合理":
                                day_bad_pres += 1
                                if warn_lvl == "禁用":
                                    day_stop_pres += 1
                                else:
                                    day_fix_pres += 1
                                    day_fix_ok += 1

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
                                    diag,
                                    diag_code,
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

        # 保持前 4 家核心机构随机数流不变，新增基层卫生院使用独立随机种子补充消耗数据
        _populate_org_group(ORGS_SEED[:4], random.Random(20261128))
        _populate_org_group(ORGS_SEED[4:], random.Random(20261129))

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
        seed_ops_data(conn, force_reset=force_reset)
        return _row_counts(conn)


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
        "audit_intervention_summary",
    ]
    return {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}
