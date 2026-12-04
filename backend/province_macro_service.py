"""省级宏观药政监测服务：
1. 湖北省 17 市州症候群热力地图数据与县/乡镇主动预警清单（与阈值规则实时联动）；
2. 易短缺 / 急抢救 / 季节性重点药品的省—市州—区县宏观大盘储备预警（县内可调过滤）；
3. 配送企业监管季度通报邮件推送留痕与默认协同接收部门。
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from typing import Any
from uuid import uuid4

from .config import COMMISSION_ADMIN_SCOPE_MAP, DEFAULT_MONTH, MONTHS, PROVINCE_SCOPE
from .db import get_conn
from .ops_service import record_audit_log

# 五大症候群对应常见传染病线索说明（用于与疾控信息交叉佐证，不替代疾控确诊口径）
SYNDROME_DISEASE_CLUES: dict[str, dict[str, str]] = {
    "respiratory_fever": {
        "disease_clue": "流感、肺炎支原体感染、新冠等呼吸道传染病线索",
        "driver_hint": "退烧药（布洛芬/对乙酰氨基酚）、抗病毒药（奥司他韦）",
        "cdc_note": "当县/乡镇退热及抗病毒药同比突增时，可先于传染病报卡提示流感或支原体聚集苗头，建议与疾控哨点核验。",
    },
    "diarrhea": {
        "disease_clue": "诺如病毒胃肠炎、轮状病毒等食源性/肠道传染病线索",
        "driver_hint": "止泻药（蒙脱石散）、口服补液盐散(Ⅲ)",
        "cdc_note": "基层常将病毒性腹泻记为消化不良，但止泻补液药属必开对症药，可及时暴露托幼/校园肠道聚集苗头。",
    },
    "fever_rash": {
        "disease_clue": "基孔肯雅热、登革热（虫媒）、麻疹/水痘等发热出疹线索",
        "driver_hint": "退热药合并抗过敏/抗组胺用药异动",
        "cdc_note": "重点关注退热药在局部乡镇异常爬坡且伴皮疹对症用药上升区域，便于提前发现虫媒传染病未报卡风险。",
    },
    "fever_hemorrhage": {
        "disease_clue": "肾综合征出血热、发热伴血小板减少综合征（虫媒/鼠媒）线索",
        "driver_hint": "急诊退热联合止血/升血小板支持用药",
        "cdc_note": "低发高危症候群，一旦县域急诊相关用药连续异常放大，建议立即联动疾控开展流调复核。",
    },
    "encephalitis_meningitis": {
        "disease_clue": "流行性乙型脑炎、病毒性脑膜炎等中枢感染线索",
        "driver_hint": "急诊脱水降颅压与神经系统抗感染支持用药",
        "cdc_note": "季节性重症监测，保持常态平稳基线监控，出现县域突增立即预警。",
    },
}

# 湖北省 17 个市州标准行政区划名称（与离线标准 GeoJSON properties.name 完全一致）
HUBEI_17_CITIES: tuple[tuple[str, str], ...] = (
    ("420100", "武汉市"),
    ("420200", "黄石市"),
    ("420300", "十堰市"),
    ("420500", "宜昌市"),
    ("420600", "襄阳市"),
    ("420700", "鄂州市"),
    ("420800", "荆门市"),
    ("420900", "孝感市"),
    ("421000", "荆州市"),
    ("421100", "黄冈市"),
    ("421200", "咸宁市"),
    ("421300", "随州市"),
    ("422800", "恩施土家族苗族自治州"),
    ("429004", "仙桃市"),
    ("429005", "潜江市"),
    ("429006", "天门市"),
    ("429021", "神农架林区"),
)

# 其余 15 个地市在 2026-11 的省级监测基准分布（咸宁市、恩施州直接取数据库 6 家试点院实时汇总）
# 每项：(qty, yoy_pct, mom_pct, counties_list)
_OTHER_CITY_PROFILES: dict[str, dict[str, dict[str, Any]]] = {
    "respiratory_fever": {
        "黄石市": {
            "qty": 1680, "yoy_pct": 54.2, "mom_pct": 38.6,
            "counties": [
                {"county": "阳新县", "town": "兴国镇 / 富池镇", "qty": 842, "yoy_pct": 68.4, "mom_pct": 44.2, "driver": "布洛芬混悬液、磷酸奥司他韦颗粒", "clue": "乡镇退烧药与抗病毒药同步激增，建议与黄石疾控核查发热聚集苗头"},
                {"county": "大冶市", "town": "东岳路街道", "qty": 510, "yoy_pct": 41.5, "mom_pct": 29.8, "driver": "对乙酰氨基酚混悬液、阿奇霉素", "clue": "儿科退热处方较去年同期明显抬头"},
                {"county": "下陆区", "town": "团城山街道", "qty": 328, "yoy_pct": 24.6, "mom_pct": 16.4, "driver": "布洛芬混悬液", "clue": "城区门诊平稳偏高"},
            ],
        },
        "孝感市": {
            "qty": 1520, "yoy_pct": 46.8, "mom_pct": 33.4,
            "counties": [
                {"county": "应城市", "town": "城中街道 / 郎君镇", "qty": 648, "yoy_pct": 58.6, "mom_pct": 39.2, "driver": "磷酸奥司他韦颗粒、布洛芬混悬液", "clue": "应城样板医共体基层退热与抗流感用药上升显著，需联动备药保供"},
                {"county": "汉川市", "town": "仙女山街道", "qty": 524, "yoy_pct": 38.2, "mom_pct": 26.5, "driver": "阿奇霉素干混悬剂、对乙酰氨基酚", "clue": "儿科支原体/流感混合用药升高"},
                {"county": "孝南区", "town": "广场街道", "qty": 348, "yoy_pct": 27.4, "mom_pct": 19.1, "driver": "布洛芬混悬液", "clue": "常规秋冬爬坡"},
            ],
        },
        "武汉市": {
            "qty": 4260, "yoy_pct": 39.4, "mom_pct": 28.5,
            "counties": [
                {"county": "黄陂区", "town": "前川街道", "qty": 1120, "yoy_pct": 45.8, "mom_pct": 32.1, "driver": "磷酸奥司他韦颗粒、布洛芬混悬液", "clue": "远城区乡镇退热处方增长较快"},
                {"county": "江夏区", "town": "纸坊街道", "qty": 980, "yoy_pct": 37.2, "mom_pct": 26.4, "driver": "对乙酰氨基酚、阿奇霉素", "clue": "校园周边社区卫生服务中心需求抬升"},
            ],
        },
        "黄冈市": {
            "qty": 1390, "yoy_pct": 32.6, "mom_pct": 24.1,
            "counties": [
                {"county": "蕲春县", "town": "漕河镇", "qty": 560, "yoy_pct": 39.8, "mom_pct": 28.4, "driver": "布洛芬混悬液、小儿氨酚黄那敏", "clue": "县域基层退热药开具连续两周偏高"},
                {"county": "麻城市", "town": "龙池桥街道", "qty": 480, "yoy_pct": 26.4, "mom_pct": 18.9, "driver": "阿奇霉素干混悬剂", "clue": "处于橙色关注区间"},
            ],
        },
        "襄阳市": {
            "qty": 1610, "yoy_pct": 29.5, "mom_pct": 21.8,
            "counties": [
                {"county": "枣阳市", "town": "北城街道", "qty": 612, "yoy_pct": 34.2, "mom_pct": 24.5, "driver": "磷酸奥司他韦颗粒、布洛芬", "clue": "接近红色警戒线，建议持续跟踪"},
            ],
        },
        "宜昌市": {
            "qty": 1340, "yoy_pct": 25.4, "mom_pct": 19.2,
            "counties": [
                {"county": "枝江市", "town": "马家店街道", "qty": 470, "yoy_pct": 28.9, "mom_pct": 20.6, "driver": "布洛芬混悬液", "clue": "温和上升，橙色关注"},
            ],
        },
        "荆州市": {
            "qty": 1290, "yoy_pct": 22.8, "mom_pct": 17.6,
            "counties": [
                {"county": "公安县", "town": "斗湖堤镇", "qty": 495, "yoy_pct": 26.5, "mom_pct": 19.4, "driver": "对乙酰氨基酚、奥司他韦", "clue": "县域监测橙色关注"},
            ],
        },
        "十堰市": {"qty": 980, "yoy_pct": 19.4, "mom_pct": 14.2, "counties": [{"county": "丹江口市", "town": "均州路街道", "qty": 360, "yoy_pct": 21.8, "mom_pct": 15.6, "driver": "布洛芬混悬液", "clue": "山区降温致常规呼吸道用药小幅上行"}]},
        "荆门市": {"qty": 860, "yoy_pct": 15.8, "mom_pct": 11.4, "counties": [{"county": "京山市", "town": "新市街道", "qty": 310, "yoy_pct": 16.5, "mom_pct": 12.1, "driver": "对乙酰氨基酚", "clue": "平稳"}]},
        "随州市": {"qty": 740, "yoy_pct": 14.2, "mom_pct": 9.8, "counties": [{"county": "广水市", "town": "应山街道", "qty": 295, "yoy_pct": 15.1, "mom_pct": 10.4, "driver": "布洛芬混悬液", "clue": "平稳"}]},
        "鄂州市": {"qty": 620, "yoy_pct": 18.6, "mom_pct": 13.5, "counties": [{"county": "鄂城区", "town": "凤凰街道", "qty": 280, "yoy_pct": 20.4, "mom_pct": 14.9, "driver": "奥司他韦颗粒", "clue": "临近黄石区域联动关注"}]},
        "仙桃市": {"qty": 690, "yoy_pct": 16.1, "mom_pct": 12.0, "counties": [{"county": "仙桃城区", "town": "干河街道", "qty": 340, "yoy_pct": 17.2, "mom_pct": 12.5, "driver": "布洛芬混悬液", "clue": "平稳"}]},
        "潜江市": {"qty": 540, "yoy_pct": 12.4, "mom_pct": 8.6, "counties": [{"county": "潜江城区", "town": "园林街道", "qty": 265, "yoy_pct": 13.0, "mom_pct": 9.1, "driver": "对乙酰氨基酚", "clue": "平稳"}]},
        "天门市": {"qty": 610, "yoy_pct": 14.9, "mom_pct": 10.8, "counties": [{"county": "天门城区", "town": "竟陵街道", "qty": 290, "yoy_pct": 15.8, "mom_pct": 11.2, "driver": "布洛芬混悬液", "clue": "平稳"}]},
        "神农架林区": {"qty": 180, "yoy_pct": 9.2, "mom_pct": 6.4, "counties": [{"county": "松柏镇", "town": "松柏镇卫生院片区", "qty": 96, "yoy_pct": 10.1, "mom_pct": 6.8, "driver": "对乙酰氨基酚", "clue": "基线平稳"}]},
    },
    "diarrhea": {
        "孝感市": {
            "qty": 760, "yoy_pct": 38.4, "mom_pct": 26.2,
            "counties": [
                {"county": "应城市", "town": "长江埠街道 / 城中街道", "qty": 334, "yoy_pct": 44.6, "mom_pct": 31.8, "driver": "蒙脱石散、口服补液盐散(Ⅲ)", "clue": "校园周边止泻补液药同比增长明显，提示排查诺如病毒聚集"},
                {"county": "安陆市", "town": "府城街道", "qty": 218, "yoy_pct": 24.5, "mom_pct": 17.2, "driver": "蒙脱石散", "clue": "橙色关注"},
            ],
        },
        "荆州市": {
            "qty": 690, "yoy_pct": 27.6, "mom_pct": 21.4,
            "counties": [
                {"county": "监利市", "town": "容城镇", "qty": 286, "yoy_pct": 33.4, "mom_pct": 24.8, "driver": "蒙脱石散、口服补液盐", "clue": "腹泻对症用药增长偏快"},
            ],
        },
        "武汉市": {"qty": 1840, "yoy_pct": 22.1, "mom_pct": 16.8, "counties": [{"county": "新洲区", "town": "邾城街道", "qty": 412, "yoy_pct": 26.8, "mom_pct": 19.5, "driver": "蒙脱石散", "clue": "局部橙色关注"}]},
        "黄石市": {"qty": 610, "yoy_pct": 19.5, "mom_pct": 14.3, "counties": [{"county": "阳新县", "town": "龙港镇", "qty": 245, "yoy_pct": 22.6, "mom_pct": 16.4, "driver": "口服补液盐散(Ⅲ)", "clue": "温和偏高"}]},
        "宜昌市": {"qty": 590, "yoy_pct": 16.4, "mom_pct": 11.2, "counties": [{"county": "长阳县", "town": "龙舟坪镇", "qty": 210, "yoy_pct": 17.2, "mom_pct": 12.0, "driver": "蒙脱石散", "clue": "平稳"}]},
        "黄冈市": {"qty": 630, "yoy_pct": 18.8, "mom_pct": 13.7, "counties": [{"county": "黄梅县", "town": "黄梅镇", "qty": 238, "yoy_pct": 21.2, "mom_pct": 15.8, "driver": "蒙脱石散", "clue": "橙色关注"}]},
        "襄阳市": {"qty": 680, "yoy_pct": 14.2, "mom_pct": 10.5, "counties": []},
        "十堰市": {"qty": 430, "yoy_pct": 11.6, "mom_pct": 8.4, "counties": []},
        "荆门市": {"qty": 390, "yoy_pct": 10.8, "mom_pct": 7.9, "counties": []},
        "随州市": {"qty": 320, "yoy_pct": 9.5, "mom_pct": 6.8, "counties": []},
        "鄂州市": {"qty": 290, "yoy_pct": 12.1, "mom_pct": 8.6, "counties": []},
        "仙桃市": {"qty": 340, "yoy_pct": 13.4, "mom_pct": 9.2, "counties": []},
        "潜江市": {"qty": 260, "yoy_pct": 8.7, "mom_pct": 5.9, "counties": []},
        "天门市": {"qty": 310, "yoy_pct": 11.2, "mom_pct": 7.6, "counties": []},
        "神农架林区": {"qty": 86, "yoy_pct": 5.4, "mom_pct": 3.2, "counties": []},
    },
    "fever_rash": {
        "黄石市": {
            "qty": 318, "yoy_pct": 48.6, "mom_pct": 34.2,
            "counties": [
                {"county": "阳新县", "town": "富池镇 / 兴国镇", "qty": 176, "yoy_pct": 62.5, "mom_pct": 42.1, "driver": "退热药合并抗过敏对症用药", "clue": "阳新局部乡镇退热伴皮疹对症用药显著异动，高度契合基孔肯雅热/登革热等虫媒传染病早期预警场景"},
                {"county": "大冶市", "town": "还地桥镇", "qty": 84, "yoy_pct": 26.4, "mom_pct": 18.2, "driver": "布洛芬混悬液、抗组胺药", "clue": "周边联动橙色关注"},
            ],
        },
        "黄冈市": {
            "qty": 264, "yoy_pct": 23.4, "mom_pct": 16.8,
            "counties": [
                {"county": "武穴市", "town": "刊江街道", "qty": 118, "yoy_pct": 28.1, "mom_pct": 20.5, "driver": "退热及抗过敏用药", "clue": "邻近黄石江北区域，纳入橙色重点排查"},
            ],
        },
        "武汉市": {"qty": 520, "yoy_pct": 14.5, "mom_pct": 10.2, "counties": []},
        "孝感市": {"qty": 210, "yoy_pct": 12.8, "mom_pct": 9.4, "counties": []},
        "宜昌市": {"qty": 195, "yoy_pct": 11.2, "mom_pct": 7.6, "counties": []},
        "襄阳市": {"qty": 205, "yoy_pct": 9.8, "mom_pct": 6.9, "counties": []},
        "荆州市": {"qty": 188, "yoy_pct": 13.1, "mom_pct": 8.8, "counties": []},
        "十堰市": {"qty": 132, "yoy_pct": 7.4, "mom_pct": 5.1, "counties": []},
        "荆门市": {"qty": 124, "yoy_pct": 8.6, "mom_pct": 5.8, "counties": []},
        "随州市": {"qty": 108, "yoy_pct": 6.9, "mom_pct": 4.5, "counties": []},
        "鄂州市": {"qty": 116, "yoy_pct": 19.2, "mom_pct": 14.1, "counties": [{"county": "华容区", "town": "华容镇", "qty": 54, "yoy_pct": 21.5, "mom_pct": 15.8, "driver": "退热及皮疹对症用药", "clue": "橙色关注"}]},
        "仙桃市": {"qty": 112, "yoy_pct": 8.2, "mom_pct": 5.4, "counties": []},
        "潜江市": {"qty": 92, "yoy_pct": 6.5, "mom_pct": 4.2, "counties": []},
        "天门市": {"qty": 104, "yoy_pct": 7.8, "mom_pct": 5.0, "counties": []},
        "神农架林区": {"qty": 32, "yoy_pct": 3.1, "mom_pct": 1.8, "counties": []},
    },
    "fever_hemorrhage": {
        "黄冈市": {"qty": 94, "yoy_pct": 21.6, "mom_pct": 15.4, "counties": [{"county": "英山县", "town": "温泉镇", "qty": 42, "yoy_pct": 24.8, "mom_pct": 17.6, "driver": "急诊退热与支持监测用药", "clue": "大别山区秋冬季虫媒/鼠媒常规重点监测，橙色关注"}]},
        "随州市": {"qty": 76, "yoy_pct": 19.4, "mom_pct": 13.2, "counties": [{"county": "随县", "town": "厉山镇", "qty": 38, "yoy_pct": 22.1, "mom_pct": 15.5, "driver": "急诊退热支持用药", "clue": "丘陵林区常规关注"}]},
    },
    "encephalitis_meningitis": {},
}

_MONTH_FACTOR = {"2026-09": 0.66, "2026-10": 0.84, "2026-11": 1.0}


def build_hubei_syndrome_map_data(
    *,
    month: str,
    rule_map: dict[str, dict[str, Any]],
    by_region_by_syndrome: dict[str, list[dict[str, Any]]],
    syn_by_org: dict[str, list[dict[str, Any]]],
    alert_evaluator: Any,
) -> tuple[dict[str, list[dict[str, Any]]], dict[str, list[dict[str, Any]]]]:
    """构建湖北省 17 市州地图热力图数据及按严重程度排序的地区主动预警清单。"""
    m_scale = _MONTH_FACTOR.get(month, 1.0)
    province_map_by_syndrome: dict[str, list[dict[str, Any]]] = {}
    active_alerts_by_syndrome: dict[str, list[dict[str, Any]]] = {}

    syn_codes = list(SYNDROME_DISEASE_CLUES.keys())
    for code in syn_codes:
        syn_rule = rule_map.get(code)
        clue_meta = SYNDROME_DISEASE_CLUES[code]
        real_regions = {r["region_name"]: r for r in by_region_by_syndrome.get(code, [])}
        org_rows = syn_by_org.get(code, [])

        # 从真实库中抽取咸宁通城、恩施鹤峰的县/乡镇级下钻条目
        xn_orgs = [o for o in org_rows if "咸宁" in str(o.get("area_name") or "")]
        es_orgs = [o for o in org_rows if "恩施" in str(o.get("area_name") or "")]

        city_list: list[dict[str, Any]] = []
        alert_items: list[dict[str, Any]] = []

        for adcode, city_name in HUBEI_17_CITIES:
            if city_name == "咸宁市" and "咸宁市" in real_regions:
                rr = real_regions["咸宁市"]
                qty = rr.get("qty", 0)
                yoy_pct = rr.get("yoy_pct")
                mom_pct = rr.get("mom_pct")
                lvl, lbl = alert_evaluator(yoy_pct, mom_pct, syn_rule)
                counties = [
                    {
                        "county": "通城县",
                        "town": o["hospital"].replace("通城县", ""),
                        "qty": o["current_qty"],
                        "yoy_pct": o["yoy_pct"],
                        "mom_pct": o["mom_pct"],
                        "alert_level": alert_evaluator(o["yoy_pct"], o["mom_pct"], syn_rule)[0],
                        "alert_label": alert_evaluator(o["yoy_pct"], o["mom_pct"], syn_rule)[1],
                        "driver": clue_meta["driver_hint"],
                        "clue": "来自通城县试点医共体真实脱敏仿真库实时核算",
                    }
                    for o in xn_orgs
                ]
                source_tag = "试点医共体实算"
            elif city_name == "恩施土家族苗族自治州" and "恩施州" in real_regions:
                rr = real_regions["恩施州"]
                qty = rr.get("qty", 0)
                yoy_pct = rr.get("yoy_pct")
                mom_pct = rr.get("mom_pct")
                lvl, lbl = alert_evaluator(yoy_pct, mom_pct, syn_rule)
                counties = [
                    {
                        "county": "鹤峰县",
                        "town": o["hospital"].replace("鹤峰县", ""),
                        "qty": o["current_qty"],
                        "yoy_pct": o["yoy_pct"],
                        "mom_pct": o["mom_pct"],
                        "alert_level": alert_evaluator(o["yoy_pct"], o["mom_pct"], syn_rule)[0],
                        "alert_label": alert_evaluator(o["yoy_pct"], o["mom_pct"], syn_rule)[1],
                        "driver": clue_meta["driver_hint"],
                        "clue": "来自鹤峰县试点医共体真实脱敏仿真库实时核算",
                    }
                    for o in es_orgs
                ]
                source_tag = "试点医共体实算"
            else:
                prof = _OTHER_CITY_PROFILES.get(code, {}).get(city_name)
                if prof:
                    qty = round(prof["qty"] * m_scale, 1)
                    yoy_pct = round(prof["yoy_pct"] * (0.72 + 0.28 * m_scale), 1)
                    mom_pct = round(prof["mom_pct"] * (0.76 + 0.24 * m_scale), 1)
                    counties = []
                    for c in prof.get("counties", []):
                        c_yoy = round(c["yoy_pct"] * (0.72 + 0.28 * m_scale), 1)
                        c_mom = round(c["mom_pct"] * (0.76 + 0.24 * m_scale), 1)
                        c_lvl, c_lbl = alert_evaluator(c_yoy, c_mom, syn_rule)
                        counties.append(
                            {
                                "county": c["county"],
                                "town": c["town"],
                                "qty": round(c["qty"] * m_scale, 1),
                                "yoy_pct": c_yoy,
                                "mom_pct": c_mom,
                                "alert_level": c_lvl,
                                "alert_label": c_lbl,
                                "driver": c["driver"],
                                "clue": c["clue"],
                            }
                        )
                else:
                    # 其余平稳市州给出确定性低波动基线
                    seed_num = int(adcode[-3:])
                    qty = round((52 + (seed_num % 19) * 4.5) * m_scale, 1)
                    yoy_pct = round((2.4 + (seed_num % 9) * 1.1) * m_scale, 1)
                    mom_pct = round((1.5 + (seed_num % 7) * 0.9) * m_scale, 1)
                    counties = []
                lvl, lbl = alert_evaluator(yoy_pct, mom_pct, syn_rule)
                source_tag = "全省监测仿真视图"

            city_entry = {
                "adcode": adcode,
                "name": city_name,
                "short_name": "恩施州" if city_name.startswith("恩施") else city_name.replace("林区", ""),
                "qty": qty,
                "yoy_pct": yoy_pct,
                "mom_pct": mom_pct,
                "alert_level": lvl,
                "alert_label": lbl,
                "severity_score": 3 if lvl == "red" else (2 if lvl == "amber" else (0 if lvl == "paused" else 1)),
                "source_tag": source_tag,
                "disease_clue": clue_meta["disease_clue"],
                "counties": counties,
            }
            city_list.append(city_entry)

            if lvl in ("red", "amber"):
                top_c = max(counties, key=lambda x: x.get("yoy_pct") or -999, default=None)
                alert_items.append(
                    {
                        "id": f"{code}-{adcode}",
                        "city_name": city_name,
                        "short_name": city_entry["short_name"],
                        "county_name": top_c["county"] if top_c else city_entry["short_name"],
                        "town_name": top_c["town"] if top_c else "辖区医疗机构汇总",
                        "qty": top_c["qty"] if top_c else qty,
                        "city_qty": qty,
                        "yoy_pct": top_c["yoy_pct"] if top_c else yoy_pct,
                        "city_yoy_pct": yoy_pct,
                        "mom_pct": top_c["mom_pct"] if top_c else mom_pct,
                        "alert_level": lvl,
                        "alert_label": lbl,
                        "driver_drugs": top_c["driver"] if top_c else clue_meta["driver_hint"],
                        "clue": top_c["clue"] if top_c else clue_meta["cdc_note"],
                        "source_tag": source_tag,
                    }
                )

        city_list.sort(key=lambda x: (-x["severity_score"], -(x["yoy_pct"] or -999), x["adcode"]))
        alert_items.sort(
            key=lambda x: (0 if x["alert_level"] == "red" else 1, -(x["yoy_pct"] or -999), x["city_name"])
        )
        province_map_by_syndrome[code] = city_list
        active_alerts_by_syndrome[code] = alert_items

    return province_map_by_syndrome, active_alerts_by_syndrome


# ---------------------------------------------------------------------------
# 短缺药宏观储备预警（易短缺 / 急抢救 / 季节性重点药品 × 省—市—县宏观大盘）
# ---------------------------------------------------------------------------

WATCH_CATEGORIES: tuple[str, ...] = (
    "易短缺药品目录",
    "急抢救关键药品",
    "季节性重点药品",
)

# 补充孝感应城、黄石阳新两个省级对照县的宏观储备样例（不污染数据库 6 院基线）
_MACRO_BENCHMARK_COUNTIES: list[dict[str, Any]] = [
    {
        "city_code": "CITY_4209", "city_name": "孝感市",
        "county_code": "COUNTY_420981", "county_name": "应城市",
        "std_drug_id": "YP-1020", "total_stock": 42, "daily_consumption": 9.8,
        "org_total": 14, "low_org_count": 9, "lead_surplus_qty": 12,
        "source_tag": "应城样板宏观对照",
    },
    {
        "city_code": "CITY_4209", "city_name": "孝感市",
        "county_code": "COUNTY_420981", "county_name": "应城市",
        "std_drug_id": "YP-1003", "total_stock": 28, "daily_consumption": 4.9,
        "org_total": 14, "low_org_count": 7, "lead_surplus_qty": 8,
        "source_tag": "应城样板宏观对照",
    },
    {
        "city_code": "CITY_4209", "city_name": "孝感市",
        "county_code": "COUNTY_420981", "county_name": "应城市",
        "std_drug_id": "YP-1010", "total_stock": 186, "daily_consumption": 7.2,
        "org_total": 14, "low_org_count": 3, "lead_surplus_qty": 95,
        "source_tag": "应城样板宏观对照",
    },
    {
        "city_code": "CITY_4202", "city_name": "黄石市",
        "county_code": "COUNTY_420222", "county_name": "阳新县",
        "std_drug_id": "YP-1001", "total_stock": 64, "daily_consumption": 12.6,
        "org_total": 18, "low_org_count": 11, "lead_surplus_qty": 15,
        "source_tag": "省级宏观对照",
    },
    {
        "city_code": "CITY_4202", "city_name": "黄石市",
        "county_code": "COUNTY_420222", "county_name": "阳新县",
        "std_drug_id": "YP-1006", "total_stock": 152, "daily_consumption": 6.4,
        "org_total": 18, "low_org_count": 4, "lead_surplus_qty": 76,
        "source_tag": "省级宏观对照",
    },
]


def _macro_risk_meta(cover_days: float, low_org_count: int) -> tuple[str, str, str]:
    if cover_days < 7.0:
        return "red", "县域短缺高危", "启动跨县/跨市应急调剂或省招采紧急保供"
    if cover_days < 14.0:
        return "amber", "县域储备偏紧", "提示县域中心药房提前备货并关注配送履约"
    if low_org_count > 0:
        return "intra_adjustable", "县内可调剂（无需省级告警）", "个别基层院库存偏低，但全县总盘充裕，由县中心药房内部余缺调剂即可"
    return "normal", "宏观储备平稳", "区域库存充足，维持常态监测"


def get_shortage_reserve_warning(
    scope: str,
    month: str = DEFAULT_MONTH,
    *,
    watch_category: str = "",
    level: str = "county",
) -> dict[str, Any]:
    """易短缺、急抢救与季节性重点药品的省—市州—区县宏观大盘储备预警（不向省级铺陈单院零散流水）。"""
    from .analytics import resolve_scope_orgs

    m = month if month in MONTHS else DEFAULT_MONTH
    scope_name, orgs = resolve_scope_orgs(scope)
    org_ids = [o["std_org_id"] for o in orgs]
    org_map = {o["std_org_id"]: o for o in orgs}
    ph = ",".join("?" for _ in org_ids)

    with get_conn() as conn:
        drug_rows = {
            r["std_drug_id"]: dict(r)
            for r in conn.execute(
                """
                SELECT std_drug_id, common_name, trade_name, spec, pkg_unit, category_l1,
                       storage_mode, is_essential_drug, shortage_watch_category
                FROM drug_master
                WHERE COALESCE(shortage_watch_category, '') <> ''
                ORDER BY std_drug_id
                """
            ).fetchall()
        }
        inv_rows = [
            dict(r)
            for r in conn.execute(
                f"""
                SELECT i.std_org_id, i.std_drug_id, i.inventory_num, i.threshold_num, i.expend_num,
                       i.expire_date, i.batch_no
                FROM his_hos_drug_inventory i
                WHERE i.std_org_id IN ({ph})
                """,
                org_ids,
            ).fetchall()
        ]

    # 1. 先按（区县 × 重点药品）汇总库内真实试点机构数据
    county_buckets: dict[tuple[str, str], dict[str, Any]] = {}
    for inv in inv_rows:
        did = inv["std_drug_id"]
        if did not in drug_rows:
            continue
        o = org_map.get(inv["std_org_id"], {})
        area_code = str(o.get("area_code") or "")
        city_code = f"CITY_{area_code[:4]}" if len(area_code) >= 4 else "CITY_OTHER"
        city_name = "咸宁市" if area_code.startswith("4212") else ("恩施州" if area_code.startswith("4228") else str(o.get("area_name") or ""))
        county_code = f"COUNTY_{area_code}"
        county_name = str(o.get("area_name") or "").replace("咸宁市", "").replace("恩施州", "") or county_code

        bkey = (county_code, did)
        b = county_buckets.setdefault(
            bkey,
            {
                "city_code": city_code,
                "city_name": city_name,
                "county_code": county_code,
                "county_name": county_name,
                "std_drug_id": did,
                "total_stock": 0.0,
                "expend_30d": 0.0,
                "org_total": 0,
                "low_org_count": 0,
                "lead_surplus_qty": 0.0,
                "org_breakdown": [],
                "source_tag": "试点医共体实算",
            },
        )
        stock = float(inv["inventory_num"] or 0.0)
        exp30 = float(inv["expend_num"] or 0.0)
        thresh = float(inv["threshold_num"] or 0.0)
        b["total_stock"] += stock
        b["expend_30d"] += exp30
        b["org_total"] += 1
        if stock <= thresh or (exp30 > 0 and stock / (exp30 / 30.0) < 10.0):
            b["low_org_count"] += 1
        if o.get("is_ld_org") == "1" and stock > thresh:
            b["lead_surplus_qty"] += max(0.0, stock - thresh)
        b["org_breakdown"].append(
            {
                "std_org_id": inv["std_org_id"],
                "hospital": o.get("dept_name", inv["std_org_id"]),
                "hosp_level": o.get("hosp_level", ""),
                "stock": round(stock, 1),
                "expend_30d": round(exp30, 1),
                "threshold": round(thresh, 1),
            }
        )

    county_items: list[dict[str, Any]] = []
    for b in county_buckets.values():
        d = drug_rows[b["std_drug_id"]]
        daily = round(b["expend_30d"] / 30.0, 2)
        cover_days = round(b["total_stock"] / daily, 1) if daily > 0 else 999.0
        lvl, lbl, advice = _macro_risk_meta(cover_days, b["low_org_count"])
        county_items.append(
            {
                "id": f"{b['county_code']}-{b['std_drug_id']}",
                "level": "county",
                "region_code": b["county_code"],
                "region_name": f"{b['city_name']} · {b['county_name']}",
                "city_code": b["city_code"],
                "city_name": b["city_name"],
                "county_name": b["county_name"],
                "std_drug_id": d["std_drug_id"],
                "common_name": d["common_name"],
                "trade_name": d["trade_name"] or "",
                "spec": d["spec"],
                "pkg_unit": d["pkg_unit"],
                "storage_mode": d["storage_mode"],
                "watch_category": d["shortage_watch_category"],
                "total_stock": round(b["total_stock"], 1),
                "daily_consumption": daily,
                "cover_days": cover_days,
                "org_total": b["org_total"],
                "low_org_count": b["low_org_count"],
                "lead_surplus_qty": round(b["lead_surplus_qty"], 1),
                "alert_level": lvl,
                "alert_label": lbl,
                "advice": advice,
                "provincial_alert": lvl in ("red", "amber"),
                "source_tag": b["source_tag"],
                "org_breakdown": b["org_breakdown"],
            }
        )

    # 省级视图附加应城、阳新对照县域宏观储备记录
    if scope == PROVINCE_SCOPE:
        for bm in _MACRO_BENCHMARK_COUNTIES:
            d = drug_rows.get(bm["std_drug_id"])
            if not d:
                continue
            daily = float(bm["daily_consumption"])
            cover_days = round(float(bm["total_stock"]) / daily, 1) if daily > 0 else 999.0
            lvl, lbl, advice = _macro_risk_meta(cover_days, int(bm["low_org_count"]))
            county_items.append(
                {
                    "id": f"{bm['county_code']}-{bm['std_drug_id']}",
                    "level": "county",
                    "region_code": bm["county_code"],
                    "region_name": f"{bm['city_name']} · {bm['county_name']}",
                    "city_code": bm["city_code"],
                    "city_name": bm["city_name"],
                    "county_name": bm["county_name"],
                    "std_drug_id": d["std_drug_id"],
                    "common_name": d["common_name"],
                    "trade_name": d["trade_name"] or "",
                    "spec": d["spec"],
                    "pkg_unit": d["pkg_unit"],
                    "storage_mode": d["storage_mode"],
                    "watch_category": d["shortage_watch_category"],
                    "total_stock": float(bm["total_stock"]),
                    "daily_consumption": daily,
                    "cover_days": cover_days,
                    "org_total": int(bm["org_total"]),
                    "low_org_count": int(bm["low_org_count"]),
                    "lead_surplus_qty": float(bm["lead_surplus_qty"]),
                    "alert_level": lvl,
                    "alert_label": lbl,
                    "advice": advice,
                    "provincial_alert": lvl in ("red", "amber"),
                    "source_tag": bm["source_tag"],
                    "org_breakdown": [],
                }
            )

    def _aggregate_level(src_items: list[dict[str, Any]], target_level: str) -> list[dict[str, Any]]:
        if target_level == "county":
            return src_items
        groups: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
        for it in src_items:
            if target_level == "city":
                gkey = (it["city_code"], it["std_drug_id"])
            else:
                gkey = ("PROVINCE_HB", it["std_drug_id"])
            groups[gkey].append(it)
        out: list[dict[str, Any]] = []
        for (rcode, did), grp in groups.items():
            ref = grp[0]
            tot_stock = round(sum(x["total_stock"] for x in grp), 1)
            tot_daily = round(sum(x["daily_consumption"] for x in grp), 2)
            cover = round(tot_stock / tot_daily, 1) if tot_daily > 0 else 999.0
            low_cnt = sum(x["low_org_count"] for x in grp)
            org_cnt = sum(x["org_total"] for x in grp)
            surplus = round(sum(x["lead_surplus_qty"] for x in grp), 1)
            lvl, lbl, advice = _macro_risk_meta(cover, low_cnt)
            if target_level == "city":
                rname = ref["city_name"]
                if lvl == "red":
                    lbl = "市域短缺高危"
                elif lvl == "amber":
                    lbl = "市域储备偏紧"
                elif lvl == "intra_adjustable":
                    lbl = "市内可调剂（无需省级告警）"
            else:
                rname = "湖北省汇总大盘"
                if lvl == "red":
                    lbl = "全省短缺高危"
                elif lvl == "amber":
                    lbl = "全省储备偏紧"
                elif lvl == "intra_adjustable":
                    lbl = "省内可跨市县调剂"
            out.append(
                {
                    "id": f"{rcode}-{did}",
                    "level": target_level,
                    "region_code": rcode,
                    "region_name": rname,
                    "city_code": ref["city_code"] if target_level == "city" else "PROVINCE_HB",
                    "city_name": ref["city_name"] if target_level == "city" else "湖北省",
                    "county_name": f"汇总 {len(grp)} 个区县",
                    "std_drug_id": did,
                    "common_name": ref["common_name"],
                    "trade_name": ref["trade_name"],
                    "spec": ref["spec"],
                    "pkg_unit": ref["pkg_unit"],
                    "storage_mode": ref["storage_mode"],
                    "watch_category": ref["watch_category"],
                    "total_stock": tot_stock,
                    "daily_consumption": tot_daily,
                    "cover_days": cover,
                    "org_total": org_cnt,
                    "low_org_count": low_cnt,
                    "lead_surplus_qty": surplus,
                    "alert_level": lvl,
                    "alert_label": lbl,
                    "advice": advice,
                    "provincial_alert": lvl in ("red", "amber"),
                    "source_tag": "区域大盘聚合",
                    "org_breakdown": [],
                }
            )
        return out

    norm_level = level if level in ("province", "city", "county") else "county"
    leveled = _aggregate_level(county_items, norm_level)
    if watch_category and watch_category in WATCH_CATEGORIES:
        filtered = [x for x in leveled if x["watch_category"] == watch_category]
    else:
        filtered = leveled

    prio = {"red": 0, "amber": 1, "intra_adjustable": 2, "normal": 3}
    filtered.sort(key=lambda x: (prio.get(x["alert_level"], 9), x["cover_days"], x["region_name"]))

    by_category = []
    for cat in WATCH_CATEGORIES:
        cat_rows = [x for x in leveled if x["watch_category"] == cat]
        by_category.append(
            {
                "watch_category": cat,
                "total_count": len(cat_rows),
                "red_count": sum(1 for x in cat_rows if x["alert_level"] == "red"),
                "amber_count": sum(1 for x in cat_rows if x["alert_level"] == "amber"),
                "intra_adjustable_count": sum(1 for x in cat_rows if x["alert_level"] == "intra_adjustable"),
            }
        )

    return {
        "scope": scope,
        "scope_name": scope_name,
        "month": m,
        "level": norm_level,
        "watch_categories": list(WATCH_CATEGORIES),
        "methodology_note": (
            "省级短缺药储备预警聚焦易短缺药品目录、急抢救关键药品与季节性重点药品，按省—市州—区县三级宏观大盘监测；"
            "县域总库存充足时由县中心药房内部余缺调剂，不向省级重复告警。"
        ),
        "summary": {
            "watched_drug_count": len(drug_rows),
            "total_region_drug_rows": len(leveled),
            "red_count": sum(1 for x in leveled if x["alert_level"] == "red"),
            "amber_count": sum(1 for x in leveled if x["alert_level"] == "amber"),
            "intra_adjustable_count": sum(1 for x in leveled if x["alert_level"] == "intra_adjustable"),
            "normal_count": sum(1 for x in leveled if x["alert_level"] == "normal"),
            "region_count": len({x["region_code"] for x in leveled}),
        },
        "by_category": by_category,
        "items": filtered,
    }


# ---------------------------------------------------------------------------
# 配送企业监管：季度通报邮件推送留痕与协同接收部门
# ---------------------------------------------------------------------------

DEFAULT_DELIVERY_RECIPIENTS: list[dict[str, str]] = [
    {
        "dept": "湖北省医疗保障局（医药价格和招标采购处）",
        "email": "jgzcc@ybj.hubei.gov.cn",
        "default_format": "pdf",
    },
    {
        "dept": "湖北省药品监督管理局（药品经营监管处）",
        "email": "ypjy@mpa.hubei.gov.cn",
        "default_format": "docx",
    },
    {
        "dept": "湖北省卫健委药政处（内部归档抄送）",
        "email": "yzc@wjw.hubei.gov.cn",
        "default_format": "pdf",
    },
]


def list_delivery_dispatches(scope: str = PROVINCE_SCOPE, limit: int = 30) -> dict[str, Any]:
    with get_conn() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT * FROM delivery_report_dispatches
                WHERE scope = ? OR ? = 'hubei'
                ORDER BY dispatched_at DESC, id DESC
                LIMIT ?
                """,
                (scope, scope, max(1, min(100, int(limit or 30)))),
            ).fetchall()
        ]
    return {
        "default_recipients": DEFAULT_DELIVERY_RECIPIENTS,
        "items": rows,
    }


def create_delivery_dispatch(
    *,
    scope: str,
    period_label: str,
    recipient_dept: str,
    recipient_email: str,
    format_type: str = "pdf",
    schedule_mode: str = "manual",
    report_title: str = "",
    note: str = "",
    actor_ctx: dict[str, Any] | None = None,
) -> dict[str, Any]:
    email = recipient_email.strip()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise ValueError("请填写有效的接收邮箱地址。")
    dept = recipient_dept.strip()[:80]
    if not dept:
        raise ValueError("请填写接收协同部门名称。")
    fmt = format_type if format_type in ("pdf", "docx") else "pdf"
    sched = schedule_mode if schedule_mode in ("manual", "quarterly_auto") else "manual"
    title = report_title.strip()[:120] or f"湖北省 {period_label} 配送企业履约监管通报"
    status = "已配置每季自动推送并完成本次发送" if sched == "quarterly_auto" else "已发送至协同部门邮箱（演示留痕）"
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    actor_name = (actor_ctx or {}).get("display_name") or "省卫健委药政处"
    did = f"DISP-{uuid4().hex[:10].upper()}"
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO delivery_report_dispatches(
                id, scope, period_label, recipient_dept, recipient_email, format_type,
                schedule_mode, report_title, status, dispatched_at, dispatched_by, note
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                did,
                scope,
                period_label[:24],
                dept,
                email[:120],
                fmt,
                sched,
                title,
                status,
                now_str,
                actor_name,
                note.strip()[:240] or "依据省医药招采子系统订单与履约验收数据生成。",
            ),
        )
        row = dict(conn.execute("SELECT * FROM delivery_report_dispatches WHERE id=?", (did,)).fetchone())
    if actor_ctx:
        record_audit_log(
            actor_ctx=actor_ctx,
            category="report",
            action="推送配送企业监管通报",
            target=f"{dept} <{email}>",
            result="success",
            detail={"period": period_label, "format": fmt, "schedule_mode": sched},
        )
    return row
