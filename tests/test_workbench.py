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
os.environ["PHARMACY_SAMPLES_DIR"] = str(Path(_TMP_DIR.name) / "samples")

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
        self.assertEqual(west["master"]["image_url"], "/drugs/YP-1001.jpg")
        self.assertTrue((config.ROOT / "frontend" / "public" / "drugs" / "YP-1001.jpg").is_file())
        rows = analytics.list_patient_shortages("hubei", month="2026-11")
        self.assertTrue(rows and all("image_url" in r for r in rows))
        self.assertTrue(any(r["image_url"].startswith("/drugs/") for r in rows))

        tcm = analytics.get_monograph_detail("YP-1007")
        self.assertEqual(tcm["fields_count"], 37)
        self.assertEqual(tcm["display_indication_label"], "功能主治")
        self.assertIn("注意事项", tcm["population_fallback_note"])
        self.assertEqual(tcm["master"]["image_url"], "/drugs/YP-1007.jpg")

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

    def test_04_prescription_demand_excludes_audit_features(self) -> None:
        demand = analytics.get_prescription_demand_summary("hubei", "2026-11")
        self.assertGreater(demand["prescription_demand"]["total_pres_count"], 0)
        self.assertGreater(demand["prescription_demand"]["total_disp_qty"], 0)
        self.assertGreater(len(demand["by_category"]), 0)
        self.assertNotIn("audit_kpis", demand)
        self.assertNotIn("warning_evidence_cases", demand)
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope": "hubei"})
            self.assertEqual(client.get("/api/audit?scope=hubei").status_code, 404)
            self.assertEqual(client.get("/api/data-quality?scope=hubei").status_code, 404)

    def test_05_number_whitelist_catches_hallucination(self) -> None:
        facts = analytics.build_monthly_facts("hubei", "2026-11")
        kpi = facts["shortage_kpi"]
        valid_text = [
            f"本期试点4家医院共登记缺药{kpi['registered']}笔，待处理{kpi['pending']}笔，总处方{facts['prescription_demand']['total_pres_count']}张。"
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
            "followup_actions": "建议各院依据37字段说明书与DDI库核查替代红线，并落实未来14天备药复核。",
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
            self.assertNotIn("审方高风险警示复核", xml)
            self.assertNotIn("数据质量体检", xml)

    def test_07_api_end_to_end_live_loop_and_reset(self) -> None:
        with TestClient(main.app) as client:
            self.assertEqual(client.get("/api/health").status_code, 200)
            boot = client.get("/api/bootstrap").json()
            self.assertEqual(len(boot["orgs"]), 6)
            self.assertEqual(len(boot["dsh_skills"]), 3)
            skill_ids = {s["id"] for s in boot["dsh_skills"]}
            self.assertNotIn("audit-evidence", skill_ids)
            self.assertNotIn("data-quality-check", skill_ids)

            # 验证省级供需全景固定返回最新有记录的 5 家医院（共 6 家有记录，排第 6 的 tc_ms 不在前 5）
            self.assertEqual(client.post("/api/session", json={"scope": "hubei"}).status_code, 200)
            prov_ov = client.get("/api/overview?scope=hubei&month=2026-11").json()
            self.assertEqual(prov_ov["hospital_count"], 6)
            top5 = prov_ov["recent_active_coverage"]
            self.assertEqual(len(top5), 5)
            self.assertTrue(all(r["registered"] > 0 for r in top5))
            self.assertEqual([r["latest_created_at"] for r in top5], sorted([r["latest_created_at"] for r in top5], reverse=True))
            self.assertNotIn("tc_ms", [r["org_id"] for r in top5])

            # 当第 6 家医院 tc_ms 新增一笔缺药登记时，实时跃居前 5 榜首，且列表仍固定 5 家
            res_ms = client.post(
                "/api/miniapp/shortages",
                json={
                    "std_org_id": "tc_ms",
                    "std_drug_id": "YP-1014",
                    "patient_alias": "黎**",
                    "age_group": "老年",
                    "source_channel": "处方码识别",
                    "requested_qty": 1,
                    "expected_date": "2026-11-30",
                },
            )
            self.assertEqual(res_ms.status_code, 201)
            top5_after = client.get("/api/overview?scope=hubei&month=2026-11").json()["recent_active_coverage"]
            self.assertEqual(len(top5_after), 5)
            self.assertEqual(top5_after[0]["org_id"], "tc_ms")
            self.assertEqual(client.post("/api/demo/reset").status_code, 200)

            self.assertEqual(client.post("/api/session", json={"scope": "hf_lead"}).status_code, 200)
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

            self.assertEqual(client.post("/api/demo/reset").status_code, 403)
            self.assertEqual(client.post("/api/session", json={"scope": "hubei"}).status_code, 200)
            # 4. 专题 Word 导出并验证下载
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
                on_event({"type": "tool_result", "tool": "query_inventory_forecast", "label": "测算库存效期与14天需求", "summary": "高危3条"})
            return {
                "question": question,
                "skill": skill_hint,
                "answer": "布洛芬混悬液备药测算完成。",
                "tools_used": ["query_inventory_forecast"],
                "trace_steps": [],
                "monograph_citations": [{"std_drug_id": "YP-1001", "common_name": "布洛芬混悬液", "amend_date": "2024-09-12"}],
                "model": "deepseek-flash",
                "scope": scope,
                "scope_name": "湖北省",
                "month": month,
                "can_export_brief": True,
                "_facts": analytics.build_monthly_facts(scope, month),
            }

        with patch.object(main, "run_workbuddy_chat", side_effect=fake_chat):
            with TestClient(main.app) as client:
                client.post("/api/session", json={"scope": "hubei"})
                with client.stream(
                    "POST",
                    "/api/agent/chat/stream",
                    json={"scope": "hubei", "month": "2026-11", "skill_hint": "restock-dispatch", "question": "备药测算"},
                ) as resp:
                    self.assertEqual(resp.status_code, 200)
                    body = "".join(resp.iter_text())
        self.assertIn("event: tool_result\n", body)
        self.assertIn("event: done\n", body)
        self.assertIn("布洛芬混悬液备药测算完成", body)

    def test_09_agent_exported_word_is_plain_report_without_redhead(self) -> None:
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope": "hubei"})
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

    def test_10_matching_respects_expiry_and_shared_batch_quantity(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        totals = {}
        for match in analytics.get_surplus_matching("hubei")["matches"]:
            key = (match["donor_org_id"], match["std_drug_id"], match["donor_batch_no"])
            totals[key] = totals.get(key, 0) + match["suggested_transfer_qty"]
            self.assertLessEqual(totals[key], match["donor_surplus"])
        key = ("tc_lead", "YP-1003", "B20250803")
        self.assertIn(key, totals)
        with db.get_conn() as conn:
            conn.execute("""UPDATE his_hos_drug_inventory SET expire_date='2026-11-27'
                         WHERE std_org_id=? AND std_drug_id=? AND batch_no=?""", key)
        matches = analytics.get_surplus_matching("hubei")["matches"]
        self.assertFalse(any((m["donor_org_id"], m["std_drug_id"], m["donor_batch_no"]) == key for m in matches))
        sources = analytics.get_shortage_substitution_check("YP-1003", "hf_lead")["same_drug_transfer_sources"]
        self.assertFalse(any(s["std_org_id"] == key[0] for s in sources))

    def test_11_monthly_cutoff_and_inventory_snapshot(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        sept = analytics.build_monthly_facts("hf_lead", "2026-09")
        self.assertFalse(sept["inventory_summary"]["snapshot_available"])
        self.assertEqual([r["month"] for r in sept["monthly_pres_trend"]], ["2026-09"])
        self.assertEqual([r["month"] for r in sept["monthly_shortage_trend"]], ["2026-09"])
        initial = analytics.get_inventory_and_forecast("hf_lead")["items"]
        with db.get_conn() as conn:
            row = dict(conn.execute("""SELECT * FROM his_hos_drug_inventory
                WHERE std_org_id='hf_lead' AND std_drug_id='YP-1001'""").fetchone())
            row.update(id="test-earlier", inventory_date="2026-11-27", inventory_num=999)
            conn.execute(f"INSERT INTO his_hos_drug_inventory({','.join(row)}) VALUES({','.join('?' for _ in row)})",
                         tuple(row.values()))
        self.assertEqual(analytics.get_inventory_and_forecast("hf_lead")["items"], initial)
        self.assertEqual(analytics.build_monthly_facts("hf_lead", "2026-09"), sept)

    def test_12_patient_receipts_and_patient_notes(self):
        from backend import mcp_server
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as alice, TestClient(main.app) as bob:
            progress = "/api/miniapp/shortages?org_id=hf_lead"
            self.assertEqual(alice.get(progress).json()["items"], [])
            data = {"std_org_id": "hf_lead", "std_drug_id": "YP-1001", "age_group": "成人"}
            submitted = alice.post("/api/miniapp/shortages", json=data).json()["item"]
            self.assertEqual([i["id"] for i in alice.get(progress).json()["items"]], [submitted["id"]])
            self.assertEqual(bob.get(progress).json()["items"], [])
            self.assertEqual(alice.post("/api/demo/reset").status_code, 403)
            analytics.update_patient_shortage(submitted["id"], scope="hf_lead", verify_type="临时断货",
                                              status="处理中", resolution_note="仅患者可见的测试备注")
            self.assertEqual(alice.get(progress).json()["items"][0]["resolution_note"], "仅患者可见的测试备注")
            from unittest.mock import patch
            with patch.object(mcp_server, "SCOPE", "hf_lead"), patch.object(mcp_server, "TRACE_FILE", None):
                self.assertNotIn("仅患者可见的测试备注", str(mcp_server.query_supply_shortage()))

    def test_13_report_counts_and_server_side_turn(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        facts = analytics.build_monthly_facts("hubei")
        for claim in ("本期患者缺药登记100笔", "登记 100 笔"):
            self.assertFalse(dsh_agent.verify_numbers_against_facts([claim], facts)[0])
        source = {"scope": "hubei", "month": "2026-11", "question": "查本期登记",
                  "answer": "使用原回答及其锁定的统计范围。", "tools_used": ["query_supply_shortage"],
                  "monograph_citations": []}
        turn_id = report_service.archive_answer(source, facts)
        payload = {"scope": "hubei", "month": "2026-11", "title": "核对", "question": "查本期登记",
                   "answer": "本期患者缺药登记为999999笔。", "tools_used": ["未执行的工具"], "monograph_citations": []}
        with self.assertRaisesRegex(ValueError, "登记数"):
            report_service.export_topic_brief(**payload)
        out = report_service.export_topic_brief(**payload, turn_id=turn_id)
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope": "hubei"})
            archived = client.post("/api/reports/topic-brief", json={"scope": "hubei", "turn_id": turn_id})
            self.assertEqual(archived.status_code, 201)
        row = report_service.get_report(out["id"], "hubei")
        self.assertEqual(row["verified_numbers"], 0)
        self.assertEqual(row["tools_used"], source["tools_used"])
        self.assertEqual(row["draft"]["answer"], source["answer"])
        self.assertEqual(row["facts"], facts)
        with self.assertRaises(ValueError):
            report_service.read_answer(turn_id, "hf_lead", "2026-11")

    def test_14_monograph_review_guard_blocks_incomplete_records(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with db.get_conn() as conn:
            conn.execute("DELETE FROM drug_monographs WHERE std_drug_id='YP-1001'")
            conn.execute("UPDATE drug_monographs SET dosage='' WHERE std_drug_id='YP-1002'")
        with self.assertRaisesRegex(ValueError, "dosage"):
            analytics.get_shortage_substitution_check("YP-1002", "hf_lead")
        row = next(r for r in analytics.list_patient_shortages("hf_lead") if r["std_drug_id"] == "YP-1001")
        with self.assertRaisesRegex(ValueError, "说明书"):
            analytics.update_patient_shortage(row["id"], scope="hf_lead", verify_type="临时断货", status="已满足")

    def test_15_staff_scope_and_parallel_portals(self):
        with TestClient(main.app) as client:
            self.assertEqual(client.get("/api/shortages").status_code, 403)
            selected = client.post("/api/session", json={"scope": "hf_lead"}).json()
            hospital_tab = {"x-dsh-session": selected["ticket"]}
            client.post("/api/session", json={"scope": "hubei"})
            self.assertEqual(client.get("/api/shortages?scope=hf_lead", headers=hospital_tab).status_code, 200)
            self.assertEqual(client.get("/api/shortages?scope=hubei", headers=hospital_tab).status_code, 403)
            self.assertEqual(client.post("/api/demo/reset", headers=hospital_tab).status_code, 403)
            self.assertEqual(client.get("/api/shortages?scope=hubei").status_code, 200)


if __name__ == "__main__":
    unittest.main()
