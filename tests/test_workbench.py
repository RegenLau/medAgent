"""全链路自动化回归测试（数据底座、37字段说明书、预测与红线、脱敏、数字校验、红头Word与API）。"""

from __future__ import annotations

import os
import re
import tempfile
import unittest
import zipfile
from pathlib import Path

# 强制使用独立临时数据目录，避免污染本机演示库
_TMP_DIR = tempfile.TemporaryDirectory(prefix="pharmacy-dsh-test-")
os.environ["PHARMACY_DATA_DIR"] = _TMP_DIR.name

from fastapi.testclient import TestClient

from backend import analytics, config, db, dsh_agent, main, redhead_docx, report_service, seed_data


class PharmacyWorkbenchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        seed_data.seed_all(force_reset=True)

    @classmethod
    def tearDownClass(cls) -> None:
        _TMP_DIR.cleanup()

    def test_01_monographs_have_full_37_fields_and_tcm_fallback(self) -> None:
        west = analytics.get_monograph_detail("YP-1001")
        self.assertEqual(west["fields_count"], 37)
        self.assertEqual(west["display_indication_label"], "适应症")
        self.assertEqual(len(config.MONOGRAPH_37_FIELDS), 37)

        tcm = analytics.get_monograph_detail("YP-1007")
        self.assertEqual(tcm["fields_count"], 37)
        self.assertEqual(tcm["display_indication_label"], "功能主治")
        self.assertIn("注意事项", tcm["population_fallback_note"])

    def test_02_privacy_no_raw_id_card_stored(self) -> None:
        id_card_pattern = re.compile(r"\b\d{17}[\dXx]\b")
        with db.get_conn() as conn:
            rows = conn.execute("SELECT patient_hash FROM outp_pres_detail_clean LIMIT 200").fetchall()
        self.assertGreater(len(rows), 50)
        for r in rows:
            self.assertIsNone(id_card_pattern.search(r["patient_hash"]))
            self.assertEqual(len(r["patient_hash"]), 16)

    def test_03_clinical_guardrails_and_spec_warnings(self) -> None:
        # 二甲双胍 0.5g 缺货：必须检出缓控释片不可 1:1 互换 + 0.25g 规格换算警告
        sub_met = analytics.get_shortage_substitution_check("YP-1011", "tc_js")
        self.assertIn("须经医师及药师临床评估", sub_met["clinical_disclaimer"])
        all_cautions = " ".join(c for cand in sub_met["backup_candidates"] for c in cand["cautions"])
        self.assertIn("缓控释制剂", all_cautions)
        self.assertIn("规格换算", all_cautions)

        # 阿奇霉素干混悬剂：必须提醒头孢克肟对肺炎支原体无效
        sub_az = analytics.get_shortage_substitution_check("YP-1004", "hf_lead")
        az_cautions = " ".join(c for cand in sub_az["backup_candidates"] for c in cand["cautions"])
        self.assertIn("支原体无效", az_cautions)

        # 预混胰岛素：必须标注 2-8℃ 冷链运输核查
        sub_ins = analytics.get_shortage_substitution_check("YP-1010", "hf_rm")
        self.assertGreaterEqual(len(sub_ins["same_drug_transfer_sources"]), 1)
        ins_checks = " ".join(sub_ins["same_drug_transfer_sources"][0]["monograph_checks"])
        self.assertIn("2-8℃", ins_checks)

    def test_04_data_quality_catches_fake_codes_and_rate_mismatch(self) -> None:
        dq = analytics.run_data_quality_check("hubei", "2026-11")
        codes = {i["code"] for i in dq["issues"]}
        self.assertIn("DQ_FAKE_MEDICARE_CODE", codes)
        self.assertIn("DQ_AUDIT_RATE_MISMATCH", codes)

    def test_05_number_whitelist_catches_hallucination(self) -> None:
        facts = analytics.build_monthly_facts("hubei", "2026-11")
        kpi = facts["shortage_kpi"]
        valid_text = [
            f"本期试点4家医院共登记缺药{kpi['registered']}笔，待处理{kpi['pending']}笔，总处方{facts['audit_kpis']['total_cnt']}张。"
        ]
        ok, unknown = dsh_agent.verify_numbers_against_facts(valid_text, facts)
        self.assertTrue(ok, f"Unexpected rejected numbers: {unknown}")

        bad_text = ["本期全省共新增缺药98765笔，预计节约预算4321.5万元。"]
        ok2, unknown2 = dsh_agent.verify_numbers_against_facts(bad_text, facts)
        self.assertFalse(ok2)
        self.assertIn("98765", unknown2)

    def test_06_redhead_docx_all_three_templates(self) -> None:
        facts = analytics.build_monthly_facts("hubei", "2026-11")
        draft = {
            "overview": "本期试点4家医疗机构运行总体平稳，儿童退热与呼吸道用药需求明显上升。",
            "disease_population_analysis": "门急诊实际诊断相关处方量与14+11治疗大类分布一致，未重复累加。",
            "forecast_and_matching": "预测引擎识别高危品规并形成医共体余缺撮合及冷链核查清单。",
            "audit_and_safety": "审方中心指标按分子分母重算，高风险警示均关联37字段说明书原文。",
            "followup_actions": "建议各院核实假医保码并落实未来14天备药复核。",
            "title": "专题研判测试专报",
            "question": "儿科用药风险专题测试",
            "answer": "经核查，布洛芬混悬液与孟鲁司特钠处于断货高危。",
            "tools_used": ["query_supply_shortage", "lookup_drug_monograph"],
            "key_metrics": [{"label": "新增登记", "value": "15笔", "source": "患者台账"}],
            "monograph_citations": [{"drug": "布洛芬混悬液", "field": "儿童用药", "excerpt": "1-12岁按体重给药"}],
        }
        out_dir = Path(_TMP_DIR.name) / "docx_out"
        for tpl in ("provincial_monthly", "hospital_monthly", "topic_brief"):
            p = redhead_docx.render_redhead_docx(out_dir / f"{tpl}.docx", facts, draft, template_type=tpl)
            self.assertTrue(p.is_file())
            self.assertGreater(p.stat().st_size, 100_000)
            with zipfile.ZipFile(p) as z:
                media = [n for n in z.namelist() if n.startswith("word/media/")]
                xml = z.read("word/document.xml").decode("utf-8")
            self.assertGreaterEqual(len(media), 2)
            self.assertIn("湖北省药品供需监测", xml)

    def test_07_api_end_to_end_live_loop_and_reset(self) -> None:
        with TestClient(main.app) as client:
            self.assertEqual(client.get("/api/health").status_code, 200)
            boot = client.get("/api/bootstrap").json()
            self.assertEqual(len(boot["orgs"]), 4)
            self.assertEqual(len(boot["dsh_skills"]), 5)

            before = client.get("/api/overview?scope=hf_lead&month=2026-11").json()["shortage_kpi"]["registered"]
            # 1. 患者端提交缺药单
            res_sub = client.post(
                "/api/miniapp/shortages",
                json={
                    "std_org_id": "hf_lead",
                    "std_drug_id": "YP-1001",
                    "patient_alias": "测试患者**",
                    "age_group": "儿童",
                    "source_channel": "拍药盒OCR",
                    "requested_qty": 1,
                    "expected_date": "2026-11-30",
                },
            )
            self.assertEqual(res_sub.status_code, 201)
            new_id = res_sub.json()["item"]["id"]

            # 2. 医院端实时 +1
            after = client.get("/api/overview?scope=hf_lead&month=2026-11").json()["shortage_kpi"]["registered"]
            self.assertEqual(after, before + 1)

            # 3. 医院药师核实并更新状态
            upd = client.patch(
                f"/api/shortages/{new_id}?scope=hf_lead",
                json={
                    "verify_type": "临时断货",
                    "status": "已满足",
                    "resolution_note": "经医师评估改用泰诺林并已完成发药",
                    "alternative_drug_id": "YP-1002",
                    "pharmacist_reviewed": True,
                },
            )
            self.assertEqual(upd.status_code, 200)
            self.assertEqual(upd.json()["item"]["status"], "已满足")

            # 4. 专题红头专报导出并验证下载
            exp = client.post(
                "/api/reports/topic-brief",
                json={
                    "scope": "hubei",
                    "month": "2026-11",
                    "title": "接口测试专题简报",
                    "question": "测试儿科用药风险",
                    "answer": "经核查，布洛芬混悬液在鹤峰中心医院处于高危状态，建议协调调剂。",
                    "tools_used": ["query_supply_shortage"],
                    "monograph_citations": [{"std_drug_id": "YP-1001"}],
                },
            )
            self.assertEqual(exp.status_code, 201)
            dl = client.get(exp.json()["download_url"] + "?scope=hubei")
            self.assertEqual(dl.status_code, 200)
            self.assertGreater(len(dl.content), 100_000)

            # 5. 一键复位演示数据恢复原计数
            rst = client.post("/api/demo/reset")
            self.assertEqual(rst.status_code, 200)
            restored = client.get("/api/overview?scope=hf_lead&month=2026-11").json()["shortage_kpi"]["registered"]
            self.assertEqual(restored, before)

    def test_08_sse_stream_frames_are_cleanly_delimited(self) -> None:
        from unittest.mock import patch

        def fake_chat(scope, question, *, skill_hint="", month="2026-11", on_event=None):
            if on_event:
                on_event({"type": "status", "message": "测试连接"})
                on_event({"type": "tool_result", "tool": "check_data_quality", "label": "数据体检", "summary": "检出2项"})
            return {
                "question": question,
                "skill": skill_hint,
                "answer": "布洛芬混悬液数据体检完成。",
                "tools_used": ["check_data_quality"],
                "trace_steps": [],
                "monograph_citations": [{"std_drug_id": "YP-1001", "common_name": "布洛芬混悬液", "amend_date": "2024-09-12"}],
                "model": "deepseek-flash",
                "scope": scope,
                "scope_name": "湖北省",
                "month": month,
                "can_export_brief": True,
            }

        with patch.object(main, "run_workbuddy_chat", side_effect=fake_chat):
            with TestClient(main.app) as client:
                with client.stream(
                    "POST",
                    "/api/agent/chat/stream",
                    json={"scope": "hubei", "month": "2026-11", "skill_hint": "data-quality-check", "question": "数据体检"},
                ) as resp:
                    self.assertEqual(resp.status_code, 200)
                    body = "".join(resp.iter_text())
        self.assertIn("event: tool_result\n", body)
        self.assertIn("event: done\n", body)
        self.assertIn("布洛芬混悬液数据体检完成", body)

    def test_09_agent_exported_word_is_plain_report_without_redhead(self) -> None:
        with TestClient(main.app) as client:
            exp = client.post(
                "/api/reports/topic-brief",
                json={
                    "scope": "hubei",
                    "month": "2026-11",
                    "title": "",
                    "question": "儿科缺药趋势分析",
                    "answer": "### 一、供需情况\n11月儿科退热药需求上升，建议调拨。",
                    "tools_used": ["query_supply_shortage"],
                    "monograph_citations": [{"std_drug_id": "YP-1001"}],
                },
            )
            self.assertEqual(exp.status_code, 201)
            dl = client.get(exp.json()["download_url"] + "?scope=hubei")
            self.assertEqual(dl.status_code, 200)
            with zipfile.ZipFile(Path(_TMP_DIR.name) / "reports" / f"{exp.json()['id']}.docx") as z:
                xml = z.read("word/document.xml").decode("utf-8")
            self.assertIn("药事数据分析报告", xml)
            self.assertNotIn("thickThinSmallGap", xml)
            self.assertNotIn("鄂药监专", xml)


if __name__ == "__main__":
    unittest.main()
