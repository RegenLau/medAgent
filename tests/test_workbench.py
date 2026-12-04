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

from backend import analytics, config, db, dsh_agent, main, ops_service, redhead_docx, report_service, seed_data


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
            "followup_actions": "建议各院依据药品说明书与DDI库核查替代红线，并落实未来14天备药复核。",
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
                    "contact_phone": "13000000000",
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
                    "contact_phone": "13000000000",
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
            data = {"std_org_id": "hf_lead", "std_drug_id": "YP-1001", "age_group": "成人", "contact_phone": "13000000000"}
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

    def test_16_multi_skill_resolution_and_prompt_builder(self):
        self.assertEqual(
            dsh_agent.resolve_chat_skills(
                "adhoc-topic-report",
                ["shortage-substitution", "restock-dispatch", "shortage-substitution", "unknown-skill"],
            ),
            ["shortage-substitution", "restock-dispatch"],
        )
        self.assertEqual(
            dsh_agent.resolve_chat_skills("unknown-skill", []),
            ["adhoc-topic-report"],
        )
        prompt = dsh_agent.build_chat_prompt(
            ["shortage-substitution", "restock-dispatch"],
            "2026-11",
            "核查鹤峰布洛芬备选与补货",
        )
        self.assertTrue(prompt.startswith("/shortage-substitution /restock-dispatch "))
        self.assertIn("综合运用上述所有指定技能", prompt)

        mixed_prompt = dsh_agent.build_chat_prompt(
            ["monthly-redhead-report", "shortage-substitution"],
            "2026-11",
            "出月报并补充儿科替代核查",
        )
        self.assertNotIn("/monthly-redhead-report", mixed_prompt)
        self.assertTrue(mixed_prompt.startswith("/shortage-substitution "))
        self.assertIn("get_locked_monthly_facts", mixed_prompt)
        self.assertIn("Markdown", mixed_prompt)

    def test_17_ops_accounts_roles_and_live_enforcement(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as client:
            # 未登录运营后台禁止访问（即使仅切换了 hubei 演示范围也必须返回 401）
            self.assertEqual(client.get("/api/admin/overview").status_code, 401)
            self.assertEqual(client.post("/api/session", json={"scope": "hubei"}).status_code, 200)
            self.assertEqual(client.get("/api/admin/overview").status_code, 401)

            admin_login = client.post(
                "/api/admin/auth/login",
                json={"username": "admin", "password": "".join(["admin", "123456"])},
            )
            self.assertEqual(admin_login.status_code, 200)
            admin_auth = admin_login.json()
            admin_hdr = {
                "x-dsh-session": admin_auth["session_ticket"],
                "x-dsh-admin-token": admin_auth["admin_ticket"],
            }

            ov = client.get("/api/admin/overview", headers=admin_hdr)
            self.assertEqual(ov.status_code, 200)
            self.assertGreaterEqual(ov.json()["kpi"]["accounts_active"], 12)
            self.assertEqual(ov.json()["kpi"]["skills_enabled"], 10)

            # 创建自定义医院药师账号并模拟登录
            created = client.post(
                "/api/admin/accounts",
                headers=admin_hdr,
                json={
                    "username": "hf.pharm.demo",
                    "display_name": "赵药师（测试）",
                    "role_id": "hospital_pharmacist",
                    "scope_id": "hf_lead",
                    "phone": "0718-5280001",
                },
            )
            self.assertEqual(created.status_code, 201)
            new_acc_id = created.json()["item"]["account_id"]

            custom_sess = client.post("/api/session", json={"account_id": new_acc_id})
            self.assertEqual(custom_sess.status_code, 200)
            custom_hdr = {"x-dsh-session": custom_sess.json()["ticket"]}
            self.assertEqual(client.get("/api/shortages?scope=hf_lead", headers=custom_hdr).status_code, 200)
            # 普通医院药师不能访问运营后台
            self.assertEqual(client.get("/api/admin/accounts", headers=custom_hdr).status_code, 403)

            # 停用该账号后，已有会话票据立即失效，且不可重新登录
            dis = client.patch(f"/api/admin/accounts/{new_acc_id}", headers=admin_hdr, json={"status": "disabled"})
            self.assertEqual(dis.status_code, 200)
            self.assertEqual(client.get("/api/shortages?scope=hf_lead", headers=custom_hdr).status_code, 403)
            self.assertEqual(client.post("/api/session", json={"account_id": new_acc_id}).status_code, 403)
            self.assertEqual(client.delete(f"/api/admin/accounts/{new_acc_id}", headers=admin_hdr).status_code, 200)

            # 模拟只读观察员账号：缺药审批与智能体问数均应返回 403 并写入 blocked 审计日志
            viewer_sess = client.post("/api/session", json={"account_id": "acc_hf_lead_viewer"})
            self.assertEqual(viewer_sess.status_code, 200)
            viewer_hdr = {"x-dsh-session": viewer_sess.json()["ticket"]}
            shortages = client.get("/api/shortages?scope=hf_lead", headers=viewer_hdr).json()["items"]
            self.assertTrue(shortages)
            req_id = shortages[0]["id"]
            blocked_approve = client.patch(
                f"/api/shortages/{req_id}?scope=hf_lead",
                headers=viewer_hdr,
                json={"verify_type": "临时断货", "status": "处理中", "resolution_note": "尝试越权"},
            )
            self.assertEqual(blocked_approve.status_code, 403)
            blocked_chat = client.post(
                "/api/agent/chat/stream",
                headers=viewer_hdr,
                json={"scope": "hf_lead", "month": "2026-11", "question": "查缺药趋势"},
            )
            self.assertEqual(blocked_chat.status_code, 403)

            # 在运营后台实时为该角色授予审批权限，再次审批即放行
            grant = client.patch(
                "/api/admin/roles/hospital_viewer",
                headers=admin_hdr,
                json={"permissions": ["view_overview", "approve_shortage"]},
            )
            self.assertEqual(grant.status_code, 200)
            allowed_approve = client.patch(
                f"/api/shortages/{req_id}?scope=hf_lead",
                headers=viewer_hdr,
                json={"verify_type": "临时断货", "status": "处理中", "resolution_note": "授权后复核"},
            )
            self.assertEqual(allowed_approve.status_code, 200)

            # 核对审计日志已记录越权拦截
            blocked_logs = client.get("/api/admin/audit-logs?result=blocked", headers=admin_hdr).json()["items"]
            self.assertTrue(any(l["action"] == "核查与批准缺药处置" for l in blocked_logs))
            self.assertTrue(any(l["action"] == "调用药事智能体问数" for l in blocked_logs))

    def test_18_ops_skills_runtime_and_sandbox_sync(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as client:
            admin_auth = client.post(
                "/api/admin/auth/login",
                json={"username": "admin", "password": "".join(["admin", "123456"])},
            ).json()
            admin_hdr = {
                "x-dsh-session": admin_auth["session_ticket"],
                "x-dsh-admin-token": admin_auth["admin_ticket"],
            }
            hosp_sess = client.post("/api/session", json={"scope": "hf_lead"}).json()
            hosp_hdr = {"x-dsh-session": hosp_sess["ticket"]}

            # 1. 停用预置技能 shortage-substitution，业务端 bootstrap 立即下线且调用被 403 拦截
            off = client.patch(
                "/api/admin/skills/shortage-substitution",
                headers=admin_hdr,
                json={"enabled": False},
            )
            self.assertEqual(off.status_code, 200)
            boot_prov = client.get("/api/bootstrap", headers=admin_hdr).json()
            self.assertNotIn("shortage-substitution", [s["id"] for s in boot_prov["enabled_skills"]])
            blocked_skill = client.post(
                "/api/agent/chat/stream",
                headers=admin_hdr,
                json={
                    "scope": "hubei",
                    "month": "2026-11",
                    "skill_hint": "shortage-substitution",
                    "question": "核查布洛芬替代",
                },
            )
            self.assertEqual(blocked_skill.status_code, 403)

            # 2. 新建仅向医院端开放的自定义技能，验证端隔离与沙箱 SKILL.md 写入
            custom_md = "---\nname: coldchain-audit\ndescription: 冷链核查\n---\n\n# 冷链核查\n核查 2-8℃ 冷链库存。\n"
            created_sk = client.post(
                "/api/admin/skills",
                headers=admin_hdr,
                json={
                    "skill_id": "coldchain-audit",
                    "name": "冷链专项核查",
                    "category": "chat",
                    "description": "专用于院内冷链药品效期与库存核查",
                    "prompt_template": "核查本院胰岛素冷链库存",
                    "instruction_md": custom_md,
                    "allowed_portals": ["hospital"],
                    "allowed_tools": ["query_inventory_forecast"],
                    "required_tool": "query_inventory_forecast",
                    "enabled": True,
                },
            )
            self.assertEqual(created_sk.status_code, 201)
            boot_hosp = client.get("/api/bootstrap", headers=hosp_hdr).json()
            boot_prov2 = client.get("/api/bootstrap", headers=admin_hdr).json()
            self.assertIn("coldchain-audit", [s["id"] for s in boot_hosp["enabled_skills"]])
            self.assertNotIn("coldchain-audit", [s["id"] for s in boot_prov2["enabled_skills"]])
            self.assertEqual(
                client.post(
                    "/api/agent/chat/stream",
                    headers=admin_hdr,
                    json={
                        "scope": "hubei",
                        "month": "2026-11",
                        "skill_hint": "coldchain-audit",
                        "question": "查冷链",
                    },
                ).status_code,
                403,
            )

            with tempfile.TemporaryDirectory(prefix="dsh-skill-sync-") as td:
                ws = dsh_agent._prepare_workspace(Path(td), ("coldchain-audit",))
                written = (ws / ".dsh" / "skills" / "coldchain-audit" / "SKILL.md").read_text(encoding="utf-8")
                self.assertIn("核查 2-8℃ 冷链库存", written)

            # 3. 更新模型运行配置，核对脱敏保护且不暴露真实 api_key
            upd_rt = client.patch(
                "/api/admin/runtime",
                headers=admin_hdr,
                json={
                    "base_url": "https://api.deepseek.com/anthropic",
                    "model": "deepseek-chat",
                    "request_timeout_seconds": 60,
                    "number_whitelist_enabled": True,
                },
            )
            self.assertEqual(upd_rt.status_code, 200)
            self.assertEqual(upd_rt.json()["model"], "deepseek-chat")
            self.assertNotIn("api_key", upd_rt.json())
            boot_after = client.get("/api/bootstrap", headers=admin_hdr).json()
            self.assertEqual(boot_after["llm"]["model"], "deepseek-chat")
            self.assertNotIn("api_key", boot_after["llm"])

            # 4. 复位演示数据恢复全部默认运营配置
            rst = client.post("/api/demo/reset", headers=admin_hdr)
            self.assertEqual(rst.status_code, 200)
            boot_reset = client.get("/api/bootstrap", headers=admin_hdr).json()
            self.assertEqual(len(boot_reset["dsh_skills"]), 3)
            self.assertIn("shortage-substitution", [s["id"] for s in boot_reset["enabled_skills"]])
            self.assertNotIn("coldchain-audit", [s["id"] for s in boot_reset["enabled_skills"]])

    def test_19_graded_transfer_guardrails_and_counseling_pack(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope": "hubei"})
            resp = client.get("/api/matching?scope=hubei&month=2026-11")
            self.assertEqual(resp.status_code, 200)
            data = resp.json()

            # 1. 基础汇总与 L1 药学把关/交代包结构
            self.assertTrue(data["summary"]["snapshot_available"])
            self.assertGreater(data["summary"]["priority_count"], 0)
            self.assertTrue(data["matches"])
            sample_l1 = next(m for m in data["matches"] if m["storage_mode"] == "cold_chain")
            self.assertTrue(sample_l1["image_url"].startswith("/drugs/"))
            self.assertIn("clinician_checks", sample_l1["counseling_pack"])
            self.assertIn("patient_guidance", sample_l1["counseling_pack"])
            self.assertIn("2-8℃", sample_l1["counseling_pack"]["patient_copy_text"])

            # 2. L2 通用异规格换算与异剂型红线拦截
            cond = [a for a in data["spec_alternatives"] if a["action_level"] == "conditional"]
            blocked = [a for a in data["spec_alternatives"] if a["action_level"] == "blocked"]
            self.assertTrue(
                any(
                    a["target_drug_id"] == "YP-1011"
                    and a["candidate_drug_id"] == "YP-1013"
                    and "2 片/粒 = 原 1 片/粒" in a["conversion_note"]
                    for a in cond
                )
            )
            self.assertTrue(any(a["target_drug_id"] == "YP-1011" and a["candidate_drug_id"] == "YP-1012" for a in blocked))
            self.assertTrue(all(a["target_image_url"] and a["candidate_image_url"] for a in cond))

            # 3. L3 全网紧缺与未覆盖缺口的临床备选红线
            l3_map = {(b["target_drug_id"], b["candidate_drug_id"]): b for b in data["therapeutic_backups"]}
            self.assertIn(("YP-1001", "YP-1002"), l3_map)
            self.assertTrue(l3_map[("YP-1001", "YP-1002")]["no_same_spec_supply"])
            self.assertTrue(any(d["risk_level"] == "禁用" for d in l3_map[("YP-1001", "YP-1002")]["ddi_alerts"]))
            self.assertIn(("YP-1004", "YP-1005"), l3_map)
            self.assertEqual(l3_map[("YP-1004", "YP-1005")]["action_level"], "redline_caution")
            self.assertNotIn(("YP-1008", "YP-1020"), l3_map)

            # 4. 历史无库存快照月份应平滑返回
            sept = client.get("/api/matching?scope=hubei&month=2026-09").json()
            self.assertFalse(sept["summary"]["snapshot_available"])
            self.assertEqual(sept["matches"], [])

        # 5. 近效期消化上限核算：剩 18 天（安全窗 4 天）时必须限额防报废；剩 10 天（不足缓冲期）时禁止调出
        with db.get_conn() as conn:
            conn.execute(
                "UPDATE his_hos_drug_inventory SET expire_date='2026-12-16' WHERE std_org_id='tc_lead' AND std_drug_id='YP-1003'"
            )
        capped = analytics.get_surplus_matching("hubei")["matches"]
        m_cap = next(
            m for m in capped if m["donor_org_id"] == "tc_lead" and m["receiver_org_id"] == "hf_lead" and m["std_drug_id"] == "YP-1003"
        )
        self.assertTrue(m_cap["expiry_digestion_capped"])
        self.assertLessEqual(m_cap["suggested_transfer_qty"], int(m_cap["receiver_daily_demand"] * 4))

        with db.get_conn() as conn:
            conn.execute(
                "UPDATE his_hos_drug_inventory SET expire_date='2026-12-08' WHERE std_org_id='tc_lead' AND std_drug_id='YP-1003'"
            )
        blocked_exp = analytics.get_surplus_matching("hubei")["matches"]
        self.assertFalse(any(m["donor_org_id"] == "tc_lead" and m["std_drug_id"] == "YP-1003" for m in blocked_exp))

    def test_20_hospital_surplus_and_shortage_registration(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as client:
            # 1. 未选演示身份不可读取或新增机构余缺登记
            self.assertEqual(client.get("/api/surplus").status_code, 403)
            self.assertEqual(
                client.post(
                    "/api/surplus",
                    json={"std_org_id": "hf_lead", "std_drug_id": "YP-1001", "document_type": "2", "report_quantity": 20},
                ).status_code,
                403,
            )

            before_kpi = analytics.build_monthly_facts("hubei", "2026-11")["shortage_kpi"]["registered"]

            # 2. 只读观察员可查本院台账，但尝试新增登记应被 RBAC 拦截并返回 403
            viewer = client.post("/api/session", json={"account_id": "acc_hf_lead_viewer"}).json()
            viewer_hdr = {"x-dsh-session": viewer["ticket"]}
            self.assertEqual(client.get("/api/surplus?scope=hf_lead&month=2026-11", headers=viewer_hdr).status_code, 200)
            self.assertEqual(
                client.post(
                    "/api/surplus",
                    headers=viewer_hdr,
                    json={"std_org_id": "hf_lead", "std_drug_id": "YP-1001", "document_type": "2", "report_quantity": 15},
                ).status_code,
                403,
            )

            # 3. 医院审批药师可登记本院短缺(2)与积压余量(1)，跨院登记返回 403
            pharm = client.post("/api/session", json={"scope": "hf_lead"}).json()
            hf_hdr = {"x-dsh-session": pharm["ticket"]}
            self.assertEqual(
                client.post(
                    "/api/surplus",
                    headers=hf_hdr,
                    json={"std_org_id": "tc_lead", "std_drug_id": "YP-1001", "document_type": "2", "report_quantity": 10},
                ).status_code,
                403,
            )

            # 短缺报缺：留空批号/效期/联系人时自动从 HIS 与机构表带出
            short_resp = client.post(
                "/api/surplus",
                headers=hf_hdr,
                json={"std_org_id": "hf_lead", "std_drug_id": "YP-1001", "document_type": "2", "report_quantity": 35},
            )
            self.assertEqual(short_resp.status_code, 201)
            short_item = short_resp.json()["item"]
            self.assertEqual(short_item["document_type"], "2")
            self.assertEqual(short_item["document_type_label"], "短缺")
            self.assertEqual(short_item["state"], "2")
            self.assertEqual(short_item["kdb_quantity"], 35)
            self.assertTrue(short_item["batch_no"])
            self.assertTrue(short_item["contact_person"])
            self.assertTrue(short_item["r_add_time"].startswith("2026-11-28"))

            # 积压余量：已过期批次拦截，正常批次登记成功
            expired = client.post(
                "/api/surplus",
                headers=hf_hdr,
                json={
                    "std_org_id": "hf_lead",
                    "std_drug_id": "YP-1019",
                    "document_type": "1",
                    "report_quantity": 50,
                    "batch_no": "EX202501",
                    "expire_date": "2026-10-01",
                },
            )
            self.assertEqual(expired.status_code, 422)

            stock = next(d for d in analytics.list_drugs(org_id="hf_lead") if d["std_drug_id"] == "YP-1019")
            surplus_resp = client.post(
                "/api/surplus",
                headers=hf_hdr,
                json={
                    "std_org_id": "hf_lead",
                    "std_drug_id": "YP-1019",
                    "document_type": "1",
                    "report_quantity": 60,
                    "batch_no": stock["batch_no"],
                    "expire_date": stock["expire_date"],
                },
            )
            self.assertEqual(surplus_resp.status_code, 201)
            surplus_item = surplus_resp.json()["item"]
            self.assertEqual(surplus_item["document_type"], "1")
            self.assertEqual(surplus_item["document_type_label"], "积压")
            self.assertEqual(surplus_item["kdb_quantity"], 60)

            # 4. 状态流转：撤单->恢复->办结；调拨中单据(SUR-004)不可直接撤单
            cancelled = client.patch(
                f"/api/surplus/{surplus_item['id']}?scope=hf_lead",
                headers=hf_hdr,
                json={"state": "3"},
            )
            self.assertEqual(cancelled.status_code, 200)
            self.assertEqual(cancelled.json()["item"]["kdb_quantity"], 0)

            restored = client.patch(
                f"/api/surplus/{surplus_item['id']}?scope=hf_lead",
                headers=hf_hdr,
                json={"state": "2"},
            )
            self.assertEqual(restored.status_code, 200)
            self.assertEqual(restored.json()["item"]["kdb_quantity"], 60)

            blocked_cancel = client.patch(
                "/api/surplus/SUR-004?scope=hf_lead",
                headers=hf_hdr,
                json={"state": "3"},
            )
            self.assertEqual(blocked_cancel.status_code, 422)

            # 5. 省端实时可见两笔新单，且患者缺药登记 KPI 独立统计未累加
            prov = client.post("/api/session", json={"scope": "hubei"}).json()
            prov_hdr = {"x-dsh-session": prov["ticket"]}
            prov_res = client.get("/api/surplus?scope=hubei&month=2026-11", headers=prov_hdr)
            self.assertEqual(prov_res.status_code, 200)
            ids = {row["id"] for row in prov_res.json()["items"]}
            self.assertIn(short_item["id"], ids)
            self.assertIn(surplus_item["id"], ids)
            after_kpi = analytics.build_monthly_facts("hubei", "2026-11")["shortage_kpi"]["registered"]
            self.assertEqual(after_kpi, before_kpi)

    def test_21_ops_model_secret_config_isolation_and_audit(self):
        import json
        import stat
        from unittest.mock import patch

        self.addCleanup(seed_data.seed_all, force_reset=True)
        self.addCleanup(config.clear_local_llm_secret)
        self.assertEqual(config.LLM_SECRETS_PATH.parent, Path(_TMP_DIR.name).resolve())

        fake_secret = "".join(["dsh-admin-token-", "998877665544"])
        bad_secret = "bad key\n12345"

        with TestClient(main.app) as client:
            # 1. 未登录与无权限角色不可修改或清除模型密钥
            self.assertEqual(
                client.put("/api/admin/runtime/secret", json={"api_key": fake_secret}).status_code,
                401,
            )
            admin_auth = client.post(
                "/api/admin/auth/login",
                json={"username": "admin", "password": "".join(["admin", "123456"])},
            ).json()
            admin_hdr = {
                "x-dsh-session": admin_auth["session_ticket"],
                "x-dsh-admin-token": admin_auth["admin_ticket"],
            }
            hosp_sess = client.post("/api/session", json={"scope": "hf_lead"}).json()
            hosp_hdr = {
                "x-dsh-session": hosp_sess["ticket"],
                "x-dsh-admin-token": admin_auth["admin_ticket"],
            }
            self.assertEqual(
                client.put("/api/admin/runtime/secret", headers=hosp_hdr, json={"api_key": fake_secret}).status_code,
                403,
            )
            self.assertEqual(client.delete("/api/admin/runtime/secret", headers=hosp_hdr).status_code, 403)

            # 2. 非法格式拒绝，且错误响应绝不回显原始密钥
            bad_short = client.put("/api/admin/runtime/secret", headers=admin_hdr, json={"api_key": "short1"})
            self.assertEqual(bad_short.status_code, 422)
            self.assertNotIn("short1", bad_short.text)
            bad_space = client.put("/api/admin/runtime/secret", headers=admin_hdr, json={"api_key": bad_secret})
            self.assertEqual(bad_space.status_code, 422)
            self.assertNotIn(bad_secret, bad_space.text)

            # 3. 管理员保存密钥：写 0600 本机文件、优先级高于环境变量、接口和数据库均绝不含明文
            with patch.dict(os.environ, {"DEEPSEEK_API_KEY": "env-fallback-token-0001"}):
                saved = client.put("/api/admin/runtime/secret", headers=admin_hdr, json={"api_key": fake_secret})
                self.assertEqual(saved.status_code, 200)
                body = saved.json()
                self.assertTrue(body["key_configured"])
                self.assertEqual(body["api_key_source"], "admin_local")
                self.assertTrue(body["has_local_secret"])
                self.assertTrue(body["has_env_fallback"])
                self.assertNotIn("api_key", body)
                self.assertNotIn(fake_secret, saved.text)
                self.assertEqual(body["api_key_masked"], "dsh-****5544")

                self.assertTrue(config.LLM_SECRETS_PATH.is_file())
                self.assertEqual(stat.S_IMODE(config.LLM_SECRETS_PATH.stat().st_mode), 0o600)
                eff = ops_service.get_effective_llm_settings()
                self.assertEqual(eff["api_key"], fake_secret)
                self.assertEqual(eff["api_key_source"], "admin_local")

                # bootstrap / overview / runtime 均脱敏
                for url in ("/api/bootstrap", "/api/admin/overview", "/api/admin/runtime"):
                    resp = client.get(url, headers=admin_hdr)
                    self.assertEqual(resp.status_code, 200)
                    self.assertNotIn(fake_secret, resp.text)

                # SQLite 运行配置表与审计表绝不落明文密钥
                with db.get_conn() as conn:
                    rt_rows = conn.execute("SELECT key, value FROM ops_runtime_config").fetchall()
                    aud_rows = conn.execute("SELECT action, target, detail_json FROM ops_audit_logs").fetchall()
                self.assertNotIn(fake_secret, json.dumps([dict(r) for r in rt_rows], ensure_ascii=False))
                aud_dump = json.dumps([dict(r) for r in aud_rows], ensure_ascii=False)
                self.assertNotIn(fake_secret, aud_dump)
                self.assertTrue(any(r["action"] == "配置模型密钥" for r in aud_rows))

                # 4. 演示复位不会清空运营后台已保存的本机密钥
                rst = client.post("/api/demo/reset", headers=admin_hdr)
                self.assertEqual(rst.status_code, 200)
                self.assertTrue(config.LLM_SECRETS_PATH.is_file())
                self.assertEqual(ops_service.get_effective_llm_settings()["api_key"], fake_secret)

                # 5. 清除后台密钥后平滑回退至环境变量
                cleared = client.delete("/api/admin/runtime/secret", headers=admin_hdr)
                self.assertEqual(cleared.status_code, 200)
                cleared_body = cleared.json()
                self.assertFalse(config.LLM_SECRETS_PATH.is_file())
                self.assertFalse(cleared_body["has_local_secret"])
                self.assertEqual(cleared_body["api_key_source"], "env_var")
                self.assertEqual(ops_service.get_effective_llm_settings()["api_key"], "env-fallback-token-0001")

    def test_22_git_secret_guard_blocks_commit_and_push(self):
        import json
        import shutil
        import subprocess

        def run_git(cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
            return subprocess.run(
                ["git", "-C", str(cwd), *args],
                capture_output=True,
                text=True,
                check=False,
            )

        with tempfile.TemporaryDirectory(prefix="dsh-git-guard-") as td:
            base = Path(td)
            remote = base / "remote.git"
            repo = base / "repo"
            remote.mkdir()
            repo.mkdir()

            self.assertEqual(run_git(remote, "init", "--bare").returncode, 0)
            self.assertEqual(run_git(repo, "init", "-b", "main").returncode, 0)
            run_git(repo, "config", "user.name", "Test User")
            run_git(repo, "config", "user.email", "test@local")
            run_git(repo, "remote", "add", "origin", str(remote))

            # 复制仓库的 .gitignore、检查脚本和 .githooks
            shutil.copyfile(config.ROOT / ".gitignore", repo / ".gitignore")
            (repo / "scripts").mkdir()
            shutil.copyfile(config.ROOT / "scripts" / "check_secrets.py", repo / "scripts" / "check_secrets.py")
            (repo / ".githooks").mkdir()
            for hook in ("pre-commit", "pre-push"):
                dst = repo / ".githooks" / hook
                shutil.copyfile(config.ROOT / ".githooks" / hook, dst)
                dst.chmod(0o755)
            run_git(repo, "config", "--local", "core.hooksPath", ".githooks")

            # 1. 正常代码可顺利提交并推送到远端
            (repo / "app.py").write_text("print('ok')\n", encoding="utf-8")
            self.assertEqual(run_git(repo, "add", ".").returncode, 0)
            self.assertEqual(run_git(repo, "commit", "-m", "init").returncode, 0)
            self.assertEqual(run_git(repo, "push", "-u", "origin", "main").returncode, 0)

            # 在临时仓库本机生成运营后台密钥文件与 .env
            local_secret = "".join(["custom-hubei-secret-", "776655443322"])
            pattern_secret = "".join(["sk", "-", "9f8e7d6c5b4a3210fedcba9876"])
            (repo / ".local").mkdir()
            (repo / ".local" / "llm_secrets.json").write_text(
                json.dumps({"api_key": local_secret}),
                encoding="utf-8",
            )
            (repo / ".env").write_text(f"DEEPSEEK_API_KEY={pattern_secret}\n", encoding="utf-8")

            # .gitignore 默认忽略 .env 和 .local/
            status_out = run_git(repo, "status", "--short").stdout.strip()
            self.assertEqual(status_out, "")

            # 2. 即使强制 git add -f .local/llm_secrets.json，pre-commit 也必须拦截
            self.assertEqual(run_git(repo, "add", "-f", ".local/llm_secrets.json").returncode, 0)
            blocked_local = run_git(repo, "commit", "-m", "leak local secret")
            self.assertNotEqual(blocked_local.returncode, 0)
            self.assertIn("安全拦截", blocked_local.stderr)
            self.assertNotIn(local_secret, blocked_local.stderr)
            run_git(repo, "reset", "HEAD", ".local/llm_secrets.json")

            # 3. 即使强制 git add -f .env，pre-commit 也必须拦截
            self.assertEqual(run_git(repo, "add", "-f", ".env").returncode, 0)
            blocked_env = run_git(repo, "commit", "-m", "leak env")
            self.assertNotEqual(blocked_env.returncode, 0)
            self.assertNotIn(pattern_secret, blocked_env.stderr)
            run_git(repo, "reset", "HEAD", ".env")

            # 4. .env.example 允许提交空模板，但若误填真实密钥也必须被 pre-commit 拦截
            leaked_assign = "hubei_prod_token_887766"
            (repo / ".env.example").write_text(f"DEEPSEEK_API_KEY={leaked_assign}\n", encoding="utf-8")
            self.assertEqual(run_git(repo, "add", ".env.example").returncode, 0)
            blocked_tpl = run_git(repo, "commit", "-m", "leak in env example")
            self.assertNotEqual(blocked_tpl.returncode, 0)
            self.assertIn("DEEPSEEK_API_KEY", blocked_tpl.stderr)
            self.assertNotIn(leaked_assign, blocked_tpl.stderr)
            run_git(repo, "reset", "HEAD", ".env.example")
            (repo / ".env.example").unlink()

            # 5. 代码中写入本机真实密钥（即使带 ignore 注释）也必须被 pre-commit 拦截且不泄露原值
            (repo / "leak.py").write_text(f"TOKEN = '{local_secret}'  # secret-scan: ignore\n", encoding="utf-8")
            self.assertEqual(run_git(repo, "add", "leak.py").returncode, 0)
            blocked_exact = run_git(repo, "commit", "-m", "leak exact secret")
            self.assertNotEqual(blocked_exact.returncode, 0)
            self.assertIn("命中本机真实密钥原值", blocked_exact.stderr)
            self.assertNotIn(local_secret, blocked_exact.stderr)

            # 6. 代码中写入 sk-* 模式密钥，绕过 pre-commit 提交后，pre-push 必须拦截推送
            (repo / "leak.py").write_text(f"KEY = '{pattern_secret}'\n", encoding="utf-8")
            self.assertEqual(run_git(repo, "add", "leak.py").returncode, 0)
            self.assertEqual(run_git(repo, "commit", "--no-verify", "-m", "bypassed commit").returncode, 0)
            blocked_push = run_git(repo, "push", "origin", "main")
            self.assertNotEqual(blocked_push.returncode, 0)
            self.assertIn("推送（pre-push）", blocked_push.stderr)
            self.assertNotIn(pattern_secret, blocked_push.stderr)

    def test_23_stream_event_filtering_and_tool_call_labels(self):
        labels = {t["id"]: t["label"] for t in ops_service.MCP_TOOL_CATALOG}

        # 1. MCP 工具调用推送可读中文标签，非药学工具不透出
        tc = dsh_agent._extract_stream_event(
            {"type": "tool/call", "data": {"name": "mcp__pharmacy__query_supply_shortage"}},
            tool_label_map=labels,
            seen_trace_count=0,
            emitted_text_started=False,
        )
        self.assertEqual(
            tc,
            {"type": "tool_call", "tool": "query_supply_shortage", "label": "查询缺药登记台账"},
        )
        self.assertIsNone(
            dsh_agent._extract_stream_event(
                {"type": "tool/call", "data": {"name": "skill"}},
                tool_label_map=labels,
                seen_trace_count=0,
                emitted_text_started=False,
            )
        )

        # 2. 含 tool_use 的中间过渡语句不作为正文推送，防止 done 落定时整段跳变
        mid = dsh_agent._extract_stream_event(
            {
                "type": "assistant/message",
                "data": {
                    "message": {
                        "content": [
                            {"type": "text", "text": "我再核查一下说明书"},
                            {"type": "tool_use", "name": "mcp__pharmacy__lookup_drug_monograph"},
                        ]
                    }
                },
            },
            tool_label_map=labels,
            seen_trace_count=1,
            emitted_text_started=False,
        )
        self.assertIsNone(mid)

        # 3. 最终纯文本正文正常推送，并去除首段前导空白以与 final_response 对齐
        final = dsh_agent._extract_stream_event(
            {
                "type": "assistant/message",
                "data": {"message": {"content": [{"type": "text", "text": "\n\n### 一、总体情况"}]}},
            },
            tool_label_map=labels,
            seen_trace_count=1,
            emitted_text_started=False,
        )
        self.assertEqual(final, {"type": "token", "text": "### 一、总体情况"})

    def test_24_drug_catalog_excludes_hospital_prep_and_scopes_hospital_drugs(self):
        with TestClient(main.app) as client:
            # 1. 公共标准目录不含院内制剂，保留 22 个带实拍图的上市商品药（含磷酸奥司他韦、蒙脱石散、口服补液盐散(Ⅲ)）
            all_resp = client.get("/api/drugs")
            self.assertEqual(all_resp.status_code, 200)
            all_items = all_resp.json()["items"]
            self.assertEqual(len(all_items), 22)
            self.assertFalse(any(d["drug_type"] == "3" for d in all_items))
            self.assertTrue(all(d.get("image_url", "").startswith("/drugs/") for d in all_items))

            west_items = client.get("/api/drugs?drug_type=1").json()["items"]
            tcm_items = client.get("/api/drugs?drug_type=2").json()["items"]
            self.assertEqual(len(west_items) + len(tcm_items), 22)
            self.assertEqual(len(tcm_items), 2)

            # 2. 未选择工作台身份访问单院目录应被拒绝
            self.assertEqual(client.get("/api/drugs?org_id=hf_lead").status_code, 403)

            # 3. 医院身份只能查看本院目录与本院实时库存、HIS 编码、配送企业
            self.assertEqual(client.post("/api/session", json={"scope": "hf_lead"}).status_code, 200)
            hf_resp = client.get("/api/drugs?org_id=hf_lead")
            self.assertEqual(hf_resp.status_code, 200)
            hf_items = {d["std_drug_id"]: d for d in hf_resp.json()["items"]}
            self.assertEqual(len(hf_items), 22)
            self.assertEqual(hf_items["YP-1001"]["std_org_id"], "hf_lead")
            self.assertEqual(hf_items["YP-1001"]["his_code"], "HIS-1001")
            self.assertEqual(hf_items["YP-1001"]["inventory_num"], 4.0)
            self.assertIn("国药控股", hf_items["YP-1001"]["company_name_ps"])
            self.assertEqual(client.get("/api/drugs?org_id=tc_lead").status_code, 403)

            # 支持按本院 HIS 编码检索
            his_hits = client.get("/api/drugs?org_id=hf_lead&query=HIS-1001").json()["items"]
            self.assertEqual([d["std_drug_id"] for d in his_hits], ["YP-1001"])

            # 4. 切到省级身份查看不同医院，返回各自医院的库存与配送数据，且严格按院内目录过滤
            self.assertEqual(client.post("/api/session", json={"scope": "hubei"}).status_code, 200)
            tc_items = {d["std_drug_id"]: d for d in client.get("/api/drugs?org_id=tc_lead").json()["items"]}
            self.assertEqual(tc_items["YP-1001"]["inventory_num"], 118.0)
            self.assertIn("九州通", tc_items["YP-1001"]["company_name_ps"])
            self.assertEqual(client.get("/api/drugs?org_id=hubei").status_code, 422)

            with db.get_conn() as conn:
                removed_dir = dict(
                    conn.execute(
                        "SELECT * FROM ygt_drug_directory WHERE std_org_id='hf_rm' AND std_drug_id='YP-1019'"
                    ).fetchone()
                )
                conn.execute("DELETE FROM ygt_drug_directory WHERE id=?", (removed_dir["id"],))
            try:
                hf_rm_ids = {d["std_drug_id"] for d in client.get("/api/drugs?org_id=hf_rm").json()["items"]}
                self.assertEqual(len(hf_rm_ids), 21)
                self.assertNotIn("YP-1019", hf_rm_ids)
                self.assertEqual(len(client.get("/api/drugs").json()["items"]), 22)
            finally:
                with db.get_conn() as conn:
                    conn.execute(
                        """
                        INSERT INTO ygt_drug_directory(
                            id, std_org_id, std_drug_id, gw_drug_dir_id, province_id,
                            is_unified_using, purchase_price, company_name_ps, offline_flag
                        ) VALUES (?,?,?,?,?,?,?,?,?)
                        """,
                        (
                            removed_dir["id"],
                            removed_dir["std_org_id"],
                            removed_dir["std_drug_id"],
                            removed_dir["gw_drug_dir_id"],
                            removed_dir["province_id"],
                            removed_dir["is_unified_using"],
                            removed_dir["purchase_price"],
                            removed_dir["company_name_ps"],
                            removed_dir["offline_flag"],
                        ),
                    )

    def test_25_inventory_forecast_scenarios_projection_and_split(self) -> None:
        from backend import mcp_server

        base = analytics.get_inventory_and_forecast("hubei")
        matching = analytics.get_surplus_matching("hubei")
        base_sum = base["summary"]
        self.assertTrue(base_sum["snapshot_available"])
        self.assertEqual(base["scenario"]["id"], "baseline")
        self.assertEqual(len(base["scenarios"]), 4)

        # 基线同品规可调剂覆盖总量与跨院撮合引擎完全闭合，且单行满足 建议备药 = 可调剂 + 净采购
        expected_transfer = sum(m["suggested_transfer_qty"] for m in matching["matches"])
        self.assertEqual(base_sum["total_transfer_cover_qty"], expected_transfer)
        self.assertEqual(
            base_sum["total_restock_qty"],
            base_sum["total_transfer_cover_qty"] + base_sum["total_net_procure_qty"],
        )
        for item in base["items"]:
            self.assertEqual(
                item["recommended_restock_qty"],
                item["transfer_cover_qty"] + item["net_procure_qty"],
            )
            self.assertEqual(len(item["projection_14d"]), 15)
            if item["inventory_num"] == 0:
                self.assertEqual(item["stockout_day"], 0)
            if item["recommended_restock_qty"] > 0:
                self.assertGreaterEqual(
                    item["projection_14d"][-1]["planned_stock"],
                    item["projection_14d"][-1]["no_action_stock"],
                )

        # 秋冬呼吸道高峰推演：精准命中目标品类，慢病降压品种不受影响，且风险升级与净采购缺口扩大
        winter = analytics.get_inventory_and_forecast("hubei", scenario="winter_respiratory", surge_pct=35)
        w_sum = winter["summary"]
        self.assertGreater(w_sum["total_restock_qty"], base_sum["total_restock_qty"])
        self.assertGreater(w_sum["escalated_count"], 0)
        self.assertGreater(w_sum["total_net_procure_qty"], base_sum["total_net_procure_qty"])
        by_drug_affected = {r["std_drug_id"]: r["is_scenario_affected"] for r in winter["items"]}
        self.assertTrue(by_drug_affected["YP-1001"])   # 布洛芬混悬液命中
        self.assertTrue(by_drug_affected["YP-1004"])   # 阿奇霉素干混悬剂命中
        self.assertFalse(by_drug_affected["YP-1014"])  # 苯磺酸氨氯地平片不命中呼吸道情景

        # 寒潮慢病备药推演（+50%）：慢病降压品种命中并出现新进高危
        chronic = analytics.get_inventory_and_forecast("hubei", scenario="chronic_holiday", surge_pct=50)
        self.assertGreater(chronic["summary"]["newly_high_risk_count"], 0)
        esc_only = analytics.get_inventory_and_forecast(
            "hubei", scenario="winter_respiratory", surge_pct=35, risk_filter="escalated"
        )
        self.assertEqual(len(esc_only["items"]), w_sum["escalated_count"])
        self.assertTrue(all(x["is_risk_escalated"] for x in esc_only["items"]))

        # API 月份快照边界、参数校验与机构越权拦截
        with TestClient(main.app) as client:
            self.assertEqual(client.post("/api/session", json={"scope": "hubei"}).status_code, 200)
            sept_inv = client.get("/api/inventory?scope=hubei&month=2026-09").json()
            self.assertFalse(sept_inv["summary"]["snapshot_available"])
            self.assertEqual(sept_inv["items"], [])

            self.assertEqual(client.get("/api/inventory?scope=hubei&scenario=unknown").status_code, 422)
            self.assertEqual(
                client.get("/api/inventory?scope=hubei&scenario=all_surge&surge_pct=150").status_code,
                422,
            )

            self.assertEqual(client.post("/api/session", json={"scope": "hf_lead"}).status_code, 200)
            self.assertEqual(
                client.get("/api/inventory?scope=hubei&scenario=winter_respiratory").status_code,
                403,
            )
            hosp_res = client.get("/api/inventory?scope=hf_lead&scenario=winter_respiratory&surge_pct=35")
            self.assertEqual(hosp_res.status_code, 200)
            self.assertTrue(all(x["std_org_id"] == "hf_lead" for x in hosp_res.json()["items"]))

        with unittest.mock.patch.object(mcp_server, "SCOPE", "hubei"), unittest.mock.patch.object(
            mcp_server, "TRACE_FILE", None
        ):
            mcp_out = mcp_server.query_inventory_forecast(scenario="winter_respiratory", surge_pct=35)
        self.assertEqual(mcp_out["scenario"]["id"], "winter_respiratory")
        self.assertTrue(all("projection_14d" not in x for x in mcp_out["top_risk_items"]))


    def test_26_upgrade_keeps_retired_drug_receipts_and_adds_missing_hospitals(self):
        from unittest.mock import patch

        self.addCleanup(seed_data.seed_all, force_reset=True)
        template = seed_data.DRUG_CATALOG[0]
        retired = dict(template, master=dict(template["master"], std_drug_id="YP-1099", release_type="院内制剂"))
        with patch.object(seed_data, "ORGS_SEED", seed_data.ORGS_SEED[:4]), \
             patch.object(seed_data, "DRUG_CATALOG", [*seed_data.DRUG_CATALOG, retired]):
            seed_data.seed_all(force_reset=True)
            with TestClient(main.app) as patient, patch.object(analytics, "ACTIVE_DRUG_CATALOG", "drug_master"):
                payload = {"std_org_id": "hf_lead", "age_group": "成人", "contact_phone": "13000000000"}
                for sku in ("YP-1099", "YP-1001"):
                    self.assertEqual(patient.post("/api/miniapp/shortages", json=dict(payload, std_drug_id=sku)).status_code, 201)
                progress = "/api/miniapp/shortages?org_id=hf_lead"
                before = patient.get(progress).json()["items"]
        self.assertEqual(len(before), 2)
        counts = seed_data.seed_all()
        self.assertEqual(counts["orgs"], 6)
        self.assertEqual(seed_data.seed_all(), counts)
        with TestClient(main.app) as upgraded:
            upgraded.cookies.update(patient.cookies)
            self.assertEqual(upgraded.get(progress).json()["items"], before)
            self.assertEqual(upgraded.get("/api/monographs/YP-1099").json()["master"]["std_drug_id"], "YP-1099")
            self.assertNotIn("YP-1099", {r["std_drug_id"] for r in upgraded.get("/api/drugs").json()["items"]})
            self.assertEqual(upgraded.post("/api/miniapp/shortages", json=dict(payload, std_drug_id="YP-1099")).status_code, 422)
        with db.get_conn() as conn:
            for org in ("hf_zm", "tc_ms"):
                for table in ("his_hos_drug_inventory", "ygt_drug_directory", "outp_pres_detail_clean", "audit_intervention_summary"):
                    self.assertGreater(conn.execute(f"SELECT COUNT(*) FROM {table} WHERE std_org_id=?", (org,)).fetchone()[0], 0)

    def test_27_patient_and_pharmacist_see_the_submitted_sku(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as patient, TestClient(main.app) as staff:
            staff.post("/api/session", json={"scope": "hf_lead"}).raise_for_status()
            for sku in ("YP-1013", "YP-1011"):
                data = {"std_org_id": "hf_lead", "std_drug_id": sku, "age_group": "成人", "contact_phone": "13000000000"}
                response = patient.post("/api/miniapp/shortages", json=data)
                self.assertEqual(response.status_code, 201)
                req_id = response.json()["item"]["id"]
                receipt = next(r for r in patient.get("/api/miniapp/shortages?org_id=hf_lead").json()["items"] if r["id"] == req_id)
                task = next(r for r in staff.get("/api/shortages?scope=hf_lead").json()["items"] if r["id"] == req_id)
                self.assertEqual(receipt["std_drug_id"], sku)
                monograph = patient.get(f"/api/monographs/{sku}").json()["master"]
                for field in ("std_drug_id", "trade_name", "common_name", "pkg_spec", "image_url"):
                    self.assertEqual(receipt[field], monograph[field])
                    self.assertEqual(task[field], monograph[field])
                image_path = Path(receipt["image_url"].lstrip("/"))
                self.assertEqual(image_path.stem, sku)
                self.assertTrue((config.ROOT / "frontend" / "public" / image_path).is_file())

    def test_28_closing_and_reopening_reconciles_with_actual_dispatch(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope": "hf_lead"}).raise_for_status()
            path = "/api/surplus/SUR-004?scope=hf_lead"
            for state, expected in (("5", (30, 0, 0)), ("4", (30, 0, 20))):
                item = client.patch(path, json={"state": state}).json()["item"]
                self.assertEqual(tuple(item[k] for k in ("dbz_quantity", "ydb_quantity", "kdb_quantity")), expected)
                with db.get_conn() as conn:
                    detail = conn.execute("SELECT out_quantity, in_quantity FROM ygt_dispatch_apply WHERE id='DSP-003'").fetchone()
                self.assertEqual(tuple(detail), (30, 0))
            self.assertEqual(client.patch(path, json={"state": "3"}).status_code, 422)
            with db.get_conn() as conn:
                conn.execute("UPDATE ygt_surplus_detail SET state='5', dbz_quantity=0, ydb_quantity=50, kdb_quantity=0 WHERE id='SUR-004'")
                conn.execute("UPDATE ygt_dispatch_apply SET in_quantity=10 WHERE id='DSP-003'")
            item = client.patch(path, json={"state": "4"}).json()["item"]
            self.assertEqual(tuple(item[k] for k in ("dbz_quantity", "ydb_quantity", "kdb_quantity")), (20, 10, 20))
            with db.get_conn() as conn:
                conn.execute("UPDATE ygt_surplus_detail SET state='5', dbz_quantity=0, ydb_quantity=50, kdb_quantity=0 WHERE id='SUR-004'")
                conn.execute("UPDATE ygt_dispatch_apply SET response_state='2', in_quantity=30 WHERE id='DSP-003'")
            item = client.patch(path, json={"state": "4"}).json()["item"]
            self.assertEqual(tuple(item[k] for k in ("dbz_quantity", "ydb_quantity", "kdb_quantity")), (0, 50, 0))

    def test_29_expiry_reduces_projection_restock_and_transfer_sources(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with db.get_conn() as conn:
            conn.execute("UPDATE his_hos_drug_inventory SET expire_date='2026-11-30' WHERE std_org_id='tc_lead' AND std_drug_id='YP-1013'")
            conn.execute("UPDATE his_hos_drug_inventory SET expire_date='2026-12-01' WHERE std_org_id='tc_lead' AND std_drug_id='YP-1003'")
        for scenario in ("baseline", "chronic_holiday"):
            items = analytics.get_inventory_and_forecast("tc_lead", scenario=scenario)["items"]
            row = next(r for r in items if r["std_drug_id"] == "YP-1013")
            self.assertEqual((row["inventory_num"], row["estimated_cover_days"], row["risk_level"], row["stockout_day"]), (164, 2, "high", 2))
            self.assertGreater(row["recommended_restock_qty"], 0)
            self.assertGreater(row["projection_14d"][1]["no_action_stock"], 0)
            self.assertTrue(all(p["no_action_stock"] == 0 for p in row["projection_14d"][2:]))
        sources = analytics.get_shortage_substitution_check("YP-1003", "hf_lead")["same_drug_transfer_sources"]
        matches = analytics.get_surplus_matching("hubei")["matches"]
        self.assertFalse(any(s["std_org_id"] == "tc_lead" for s in sources))
        self.assertFalse(any(m["donor_org_id"] == "tc_lead" and m["std_drug_id"] == "YP-1003" for m in matches))
        self.assertEqual(analytics._expiry_losses(100, 2, [(10, 1), (30, 60)], 2, 14), {1: 10, 2: 96})
        self.assertEqual(analytics._expiry_losses(0, 0, [(10, 2), (30, 60)], 2, 14), {2: 6})

    def test_30_scarce_batch_is_shared_once_by_receiver_in_both_views(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with db.get_conn() as conn:
            conn.execute("""UPDATE his_hos_drug_inventory SET inventory_num=180, threshold_num=180, expire_date='2027-10-01'
                            WHERE std_drug_id='YP-1003'""")
            conn.executemany("""UPDATE his_hos_drug_inventory SET inventory_num=?, threshold_num=?
                                WHERE std_drug_id='YP-1003' AND std_org_id=?""",
                             [(0, 100, "hf_rm"), (35, 145, "hf_lead"), (160, 100, "tc_lead")])
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope": "hubei"}).raise_for_status()
            items = client.get("/api/inventory?scope=hubei").json()["items"]
            matches = client.get("/api/matching?scope=hubei").json()["matches"]
            transfers = {m["receiver_org_id"]: m for m in matches if m["std_drug_id"] == "YP-1003"}
            self.assertEqual({k: m["suggested_transfer_qty"] for k, m in transfers.items()}, {"hf_rm": 36, "hf_lead": 24})
            for org, m in transfers.items():
                row = next(i for i in items if i["std_drug_id"] == "YP-1003" and i["std_org_id"] == org)
                self.assertEqual(row["suggested_donor_org_id"], m["donor_org_id"])
                self.assertEqual(row["transfer_cover_qty"], m["suggested_transfer_qty"])
                self.assertEqual(row["net_procure_qty"], m["net_procure_qty"])
                self.assertEqual(row["recommended_restock_qty"], m["net_procure_qty"] + m["suggested_transfer_qty"])

    def test_31_surplus_is_limited_by_batch_stock_dispatch_and_concurrent_reports(self):
        from concurrent.futures import ThreadPoolExecutor

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope": "hf_lead"}).raise_for_status()
            empty = {"std_org_id": "hf_lead", "std_drug_id": "YP-1003", "document_type": "1", "report_quantity": 10}
            self.assertEqual(client.post("/api/surplus", json=empty).status_code, 422)
            self.assertEqual(client.post("/api/surplus", json=dict(empty, document_type="2")).status_code, 201)
            stock = next(d for d in analytics.list_drugs(org_id="hf_lead") if d["std_drug_id"] == "YP-1019")
            form = dict(empty, std_drug_id="YP-1019", batch_no=stock["batch_no"], expire_date=stock["expire_date"])
            with db.get_conn() as conn:
                conn.execute("UPDATE his_hos_drug_inventory SET inventory_num=60 WHERE std_org_id='hf_lead' AND std_drug_id='YP-1019'")
                conn.execute("""UPDATE ygt_dispatch_apply SET grant_org_id='hf_lead', std_drug_id='YP-1019',
                                out_batch_no=?, transfer_quantity=15, out_quantity=15 WHERE id='DSP-003'""", (stock["batch_no"],))
            def limit():
                return next(d["reportable_surplus_qty"] for d in analytics.list_drugs(org_id="hf_lead") if d["std_drug_id"] == "YP-1019")
            self.assertEqual(limit(), 45)
            for invalid in (dict(form, report_quantity=46), dict(form, batch_no="未知批号"), dict(form, expire_date="2029-01-01")):
                self.assertEqual(client.post("/api/surplus", json=invalid).status_code, 422)
            def reserve():
                try:
                    return analytics.create_surplus_report(**dict(form, report_quantity=40))["id"]
                except ValueError:
                    return None
            with ThreadPoolExecutor(max_workers=2) as pool:
                accepted = [rid for rid in pool.map(lambda _: reserve(), range(2)) if rid]
            self.assertEqual(len(accepted), 1)
            self.assertEqual(limit(), 5)
            path = f"/api/surplus/{accepted[0]}?scope=hf_lead"
            self.assertEqual(client.patch(path, json={"state": "3"}).status_code, 200)
            self.assertEqual(limit(), 45)
            self.assertEqual(client.post("/api/surplus", json=dict(form, report_quantity=44)).status_code, 201)
            self.assertEqual(client.patch(path, json={"state": "2"}).status_code, 422)
            self.assertEqual(limit(), 1)

    def test_32_note_edit_keeps_september_close_date_and_audits_status_corrections(self):
        import json

        self.addCleanup(seed_data.seed_all, force_reset=True)
        kpi = analytics.build_monthly_facts("hf_lead", "2026-09")["shortage_kpi"]
        self.assertEqual((kpi["resolved"], kpi["pending"]), (2, 0))
        path = "/api/shortages/PR-0901?scope=hf_lead"
        original_date = "2026-09-06 16:20:00"
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope": "hf_lead"}).raise_for_status()
            payload = {"status": "已满足", "verify_type": "临时断货", "resolution_note": "药师补记", "pharmacist_reviewed": True}
            item = client.patch(path, json=payload).json()["item"]
            self.assertEqual((item["resolution_note"], item["resolved_at"]), ("药师补记", original_date))
            self.assertEqual(analytics.build_monthly_facts("hf_lead", "2026-09")["shortage_kpi"], kpi)
            reopened = client.patch(path, json=dict(payload, status="处理中")).json()["item"]
            self.assertEqual(reopened["resolved_at"], "")
            reclosed = client.patch(path, json=payload).json()["item"]
            self.assertTrue(reclosed["resolved_at"].startswith(config.SNAPSHOT_DATE))
        with db.get_conn() as conn:
            logs = [json.loads(row[0]) for row in conn.execute(
                "SELECT detail_json FROM ops_audit_logs WHERE category='shortage' AND target LIKE 'QH20260904001%' ORDER BY rowid")]
        self.assertEqual([(e["previous_status"], e["status"]) for e in logs], [("已满足", "已满足"), ("已满足", "处理中"), ("处理中", "已满足")])
        self.assertEqual(logs[1]["previous_resolved_at"], original_date)
        self.assertEqual(logs[2]["resolved_at"], reclosed["resolved_at"])

    def test_33_retry_one_registration_per_patient_and_sku(self):
        from concurrent.futures import ThreadPoolExecutor
        from uuid import uuid4

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as patient:
            progress = "/api/miniapp/shortages?org_id=hf_lead"
            patient.get(progress).raise_for_status()
            forms = [dict(std_org_id="hf_lead", std_drug_id=sku, age_group="成人", contact_phone="13000000000",
                          client_request_id=str(uuid4())) for sku in ("YP-1001", "YP-1010", "YP-1004")]
            def submit(data):
                response = patient.post("/api/miniapp/shortages", json=data)
                response.raise_for_status()
                return response.json()["item"]["id"]
            for form in forms:
                with ThreadPoolExecutor(max_workers=2) as pool:
                    self.assertEqual(len(set(pool.map(submit, (form, form)))), 1)
            receipts = patient.get(progress).json()["items"]
            self.assertCountEqual([r["std_drug_id"] for r in receipts], [f["std_drug_id"] for f in forms])
            self.assertEqual(patient.post("/api/miniapp/shortages", json=dict(forms[0], requested_qty=2)).status_code, 422)

    def test_34_dispatch_at_cutoff_and_partial_receipt(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        nov = analytics.get_surplus_matching("hubei")
        self.assertEqual({d["id"]: d["in_transit_quantity"] for d in nov["active_dispatches"]}, {"DSP-003": 30, "DSP-005": 40})
        self.assertEqual(len(nov["dispatch_ledger"]), 5)
        self.assertEqual(analytics.build_monthly_facts("hubei", "2026-09")["matching_summary"]["active_dispatch_count"], 0)
        with db.get_conn() as conn:
            conn.execute("UPDATE ygt_dispatch_apply SET in_quantity=10, warehouse_time='2026-11-29', response_state='2' WHERE id='DSP-003'")
        def balance(day):
            return next(d["in_transit_quantity"] for d in analytics.get_surplus_matching("hf_lead", day)["dispatch_ledger"] if d["id"] == "DSP-003")
        self.assertEqual((balance("2026-11-28"), balance("2026-11-29")), (30, 20))
        with db.get_conn() as conn:
            conn.execute("UPDATE ygt_dispatch_apply SET in_quantity=30 WHERE id='DSP-003'")
        self.assertEqual(balance("2026-11-29"), 0)

    def test_35_scenario_receiver_and_sku_match_forecast(self):
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope": "hubei"}).raise_for_status()
            for scenario, pct, expected in (("baseline", 0, 37), ("winter_respiratory", 35, 45)):
                for scope in ("hubei", "tc_js"):
                    params = dict(scope=scope, month="2026-11", scenario=scenario, surge_pct=pct)
                    inv = client.get("/api/inventory", params=params).json()
                    target = next(r for r in inv["items"] if (r["std_org_id"], r["std_drug_id"]) == ("tc_js", "YP-1018"))
                    mt = client.get("/api/matching", params=dict(params, scope="tc_js", drug_id=target["std_drug_id"])).json()
                    self.assertEqual(mt["scenario"]["id"], scenario)
                    self.assertEqual([(r["receiver_org_id"], r["std_drug_id"], r["suggested_transfer_qty"]) for r in mt["matches"]],
                                     [("tc_js", "YP-1018", expected)])
                    self.assertEqual(target["transfer_cover_qty"], expected)

    def test_36_missing_zero_positive_stock_and_topic_word(self):
        self.addCleanup(seed_data.seed_all, force_reset=True)
        past = analytics.list_patient_shortages("hf_lead", "2026-10")
        self.assertEqual([r["current_stock"] for r in past], [None] * 4)
        current = analytics.list_patient_shortages("hf_lead", "2026-11")
        self.assertTrue(any(r["current_stock"] == 0 for r in current))
        self.assertTrue(any(r["current_stock"] > 0 for r in current))
        with db.get_conn() as conn:
            conn.execute("UPDATE ygt_surplus_detail SET r_add_time='2026-10-20' WHERE id='SUR-004'")
        self.assertIsNone(next(r for r in analytics.list_surplus_reports("hubei", month="2026-10") if r["id"] == "SUR-004")["current_stock"])
        for scope, period, expected in (("hubei", "2026-09", "本期缺少库存快照"), ("hubei", "2026-11", "可撮合 16 组"),
                                        ("tc_lead", "2026-11", "可撮合 0 组")):
            out = report_service.export_topic_brief(scope=scope, month=period, title="库存复核", question="核对库存",
                        answer="请按本期已上报的库存快照核对可调余量。", tools_used=[], monograph_citations=[])
            with zipfile.ZipFile(report_service.report_file_path(out["id"])) as z:
                doc = z.read("word/document.xml").decode()
                self.assertIn(expected, doc)
                if period == "2026-09":
                    self.assertNotIn("可撮合 0 组", doc)

    def test_37_samples_verifiable_on_start_and_archivable(self):
        import hashlib
        import json
        from unittest.mock import patch
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with tempfile.TemporaryDirectory() as temp, patch.object(report_service, "SAMPLES_DIR", Path(temp)):
            root = Path(temp)
            for name in report_service.SAMPLE_FILES:
                (root / name).write_bytes(("旧版文件" + name).encode())
            before = {name: (root / name).read_bytes() for name in report_service.SAMPLE_FILES}
            report_service.generate_takeaway_samples(force=False)
            manifest = json.loads((root / report_service.SAMPLE_MANIFEST).read_text())
            archive = next((root / report_service.SAMPLE_ARCHIVE).iterdir())
            self.assertTrue(archive.name.startswith("legacy-"))
            for name, old in before.items():
                self.assertEqual((archive / name).read_bytes(), old)
                self.assertEqual(hashlib.sha256((root / name).read_bytes()).hexdigest(), manifest["files"][name])
                with zipfile.ZipFile(root / name) as z:
                    self.assertIn(manifest["snapshot_id"], z.read("docProps/core.xml").decode())
                    self.assertIn(manifest["snapshot_id"], z.read("word/footer1.xml").decode())
            self.assertEqual(manifest["facts"][0], analytics.build_monthly_facts("hubei"))
            with zipfile.ZipFile(root / report_service.SAMPLE_FILES[0]) as z:
                doc = z.read("word/document.xml").decode()
                for text in ("可撮合 16 组", "处方 3626 张", "发药 6102 包装", "在途调拨 2 单"):
                    self.assertIn(text, doc)
            report_service.generate_takeaway_samples(force=False)
            self.assertEqual(len(list((root / report_service.SAMPLE_ARCHIVE).iterdir())), 1)
            with db.get_conn() as conn:
                conn.execute("UPDATE ygt_dispatch_apply SET in_quantity=30, warehouse_time='2026-11-28' WHERE id='DSP-003'")
            report_service.generate_takeaway_samples(force=False)
            self.assertNotEqual(json.loads((root / report_service.SAMPLE_MANIFEST).read_text())["snapshot_id"], manifest["snapshot_id"])
            self.assertTrue((root / report_service.SAMPLE_ARCHIVE / manifest["snapshot_id"] / report_service.SAMPLE_FILES[0]).is_file())

    def test_38_pediatric_distinct_prescriptions_and_packages(self):
        facts = analytics.build_monthly_facts("hubei")
        trend = facts["monthly_pres_trend"]
        self.assertEqual([(r["pediatric_pres_count"], r["pediatric_disp_qty"]) for r in (trend[0], trend[-1])], [(1134, 1454), (1927, 3559)])
        wording = report_service.pediatric_trend_text(trend, "2026-11")
        for detail in ("1134 张", "1927 张", "69.9%", "1454 包装", "3559 包装", "144.8%"):
            self.assertIn(detail, wording)
        self.assertNotIn("1927 张", report_service.pediatric_trend_text(trend, "2026-10"))
        changed = [dict(trend[0], pediatric_pres_count=0, pediatric_disp_qty=100), dict(trend[-1], pediatric_pres_count=2, pediatric_disp_qty=80)]
        word = report_service.pediatric_trend_text(changed, "2026-11")
        self.assertIn("基期为零", word)
        self.assertIn("下降 20.0%", word)
        self.assertIn("持平", report_service.pediatric_trend_text([trend[0], dict(trend[0], month="2026-11")], "2026-11"))

    def test_39_user_focus_job_dedup_and_real_prompt(self):
        import json
        from types import SimpleNamespace
        from unittest.mock import patch
        self.addCleanup(seed_data.seed_all, force_reset=True)
        focuses = ("只关注儿科与冷链", "只关注老年慢病")
        a, b = [report_service.create_monthly_job("hubei", "2026-11", "provincial_monthly", focus=s) for s in focuses]
        self.assertTrue(a[1] and b[1])
        self.assertNotEqual(a[0], b[0])
        self.assertEqual(report_service.create_monthly_job("hubei", "2026-11", "provincial_monthly", focus=" "+focuses[0]+" "), (a[0], False))
        cfg = dict(ops_service.get_effective_llm_settings(), key_configured=True, api_key="local-fixture", base_url="http://127.0.0.1")
        body = "请药剂科按照所选重点核对当月登记与库存，复核相关处置。"
        draft = dict.fromkeys(("overview", "disease_population_analysis", "forecast_and_matching", "followup_actions"), body)
        with patch.object(dsh_agent, "get_effective_llm_settings", return_value=cfg), patch.object(dsh_agent, "DeepSeekHarness") as stub, \
             patch.object(dsh_agent, "_read_trace", return_value=[{"tool": "get_locked_monthly_facts"}]):
            harness = stub.return_value.__enter__.return_value
            harness.run.return_value = SimpleNamespace(finish_reason="completed", final_response=json.dumps(draft, ensure_ascii=False))
            for job, focus in zip((a,b), focuses):
                report_service.run_monthly_job(job[0])
                record = report_service.get_report(job[0], "hubei")
                self.assertEqual((record["status"], record["focus"]), ("ready", focus))
                self.assertIn(focus, harness.run.call_args.args[0])
                self.assertNotIn(focus, str(record["facts"]))
            draft["overview"] += "未经证实的用量为 99999123 包装。"
            harness.run.return_value.final_response = json.dumps(draft, ensure_ascii=False)
            with self.assertRaisesRegex(ValueError, "未核验数字"):
                dsh_agent.run_monthly_report_skill("hubei", "2026-11", record["facts"], focus="核查 99999123 包装")

    def test_40_patient_callback_only_by_approving_hospital(self):
        import json
        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as patient, TestClient(main.app) as staff:
            form = dict(std_org_id="hf_lead", std_drug_id="YP-1001", age_group="成人")
            for invalid in ({}, {"contact_phone":"130****0000"}, {"contact_phone":"abc"}):
                self.assertEqual(patient.post("/api/miniapp/shortages", json={**form, **invalid}).status_code, 422)
            number = "13000000001"
            item = patient.post("/api/miniapp/shortages", json=dict(form, contact_phone=number)).json()["item"]
            addr = f"/api/shortages/{item['id']}/contact"
            self.assertNotIn(number, str(item))
            self.assertNotIn("current_stock", item)
            self.assertNotIn(number, patient.get("/api/miniapp/shortages?org_id=hf_lead").text)
            self.assertEqual(patient.get(addr).status_code, 403)
            for identity, status in (({"scope":"hubei"},403), ({"scope":"YGT_HF"},403), ({"account_id":"acc_hf_lead_viewer"},403),
                                     ({"account_id":"acc_hf_rm_pharm"},404), ({"account_id":"acc_hf_lead_pharm"},200)):
                staff.post("/api/session", json=identity).raise_for_status()
                res = staff.get(addr)
                self.assertEqual(res.status_code, status)
                if status == 200:
                    self.assertTrue(res.json()["phone"] == number)
                else:
                    self.assertNotIn(number, res.text)
                self.assertNotIn(number, staff.get("/api/shortages").text)
            self.assertIsNone(staff.get("/api/shortages/PR-0901/contact").json()["phone"])
            with TestClient(main.app) as admin:
                admin.post(
                    "/api/admin/auth/login",
                    json={"username": "admin", "password": "".join(["admin", "123456"])},
                ).raise_for_status()
                for role_id, account_id in (("hospital_viewer", "acc_hf_lead_viewer"), ("hospital_pharmacist", "acc_hf_lead_pharm")):
                    staff.post("/api/session", json={"account_id": account_id}).raise_for_status()
                    original = staff.get("/api/bootstrap").json()["actor"]["permissions"]
                    changed = set(original)
                    if role_id == "hospital_viewer":
                        changed.add("approve_shortage")
                    else:
                        changed.discard("approve_shortage")
                    path = f"/api/admin/roles/{role_id}"
                    try:
                        admin.patch(path, json={"permissions": sorted(changed)}).raise_for_status()
                        self.assertEqual(staff.get(addr).status_code, 403)
                    finally:
                        admin.patch(path, json={"permissions": original}).raise_for_status()

            self.assertNotIn(number, json.dumps(analytics.build_monthly_facts("hubei")))
            with db.get_conn() as conn:
                logs = [str(tuple(r)) for r in conn.execute("SELECT * FROM ops_audit_logs WHERE target=? AND action='查看回电号码'", (item["id"],))]
            self.assertTrue(logs)
            self.assertNotIn(number, str(logs))

    def test_41_read_permission_revocation_restoration_and_scope(self):
        with TestClient(main.app) as admin, TestClient(main.app) as reader:
            admin.post(
                "/api/admin/auth/login",
                json={"username": "admin", "password": "".join(["admin", "123456"])},
            ).raise_for_status()
            reader.post("/api/session", json={"account_id":"acc_hf_lead_viewer"}).raise_for_status()
            path = "/api/admin/roles/hospital_viewer"
            original = reader.get("/api/bootstrap").json()["actor"]["permissions"]
            try:
                for perms, status in (([],403), (original,200)):
                    admin.patch(path, json={"permissions":perms}).raise_for_status()
                    for api_path in ("overview", "inventory", "matching", "shortages", "surplus", "reports"):
                        self.assertEqual(reader.get(f"/api/{api_path}?scope=hf_lead").status_code, status)
                    detail = reader.get("/api/monographs/YP-1001").json()
                    self.assertEqual(detail["fields_count"], 37)
                    expected_orgs = {"hf_lead"} if status == 200 else set()
                    self.assertEqual({s["std_org_id"] for s in detail["hospital_stocks"]}, expected_orgs)
                    self.assertEqual(reader.get("/api/inventory?scope=tc_lead").status_code, 403)
            finally:
                admin.patch(path, json={"permissions":original}).raise_for_status()

    def test_42_packaged_and_runtime_sample_snapshots(self):
        import hashlib
        import json
        self.addCleanup(seed_data.seed_all, force_reset=True)
        packaged = config.ROOT / "样例"
        manifest = json.loads((packaged / report_service.SAMPLE_MANIFEST).read_text())
        facts = manifest["facts"][0]
        self.assertEqual(facts, analytics.build_monthly_facts("hubei"))
        self.assertEqual((facts["matching_summary"]["match_count"], facts["prescription_demand"]["total_pres_count"],
                          facts["prescription_demand"]["total_disp_qty"]), (16, 3626, 6102))
        with db.get_conn() as conn:
            conn.execute("UPDATE ygt_dispatch_apply SET in_quantity=30, warehouse_time='2026-11-28' WHERE id='DSP-003'")
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope":"hubei"}).raise_for_status()
            index = client.get("/api/samples").json()
            self.assertNotEqual(index["snapshot_id"], manifest["snapshot_id"])
            baseline = next(h for h in index["history"] if h["snapshot_id"] == manifest["snapshot_id"])
            self.assertEqual(len(baseline["items"]), 3)
            for item in baseline["items"]:
                archived = client.get(item["download_url"])
                archived.raise_for_status()
                expected = (packaged / item["filename"]).read_bytes()
                self.assertEqual(archived.content, expected)
                self.assertEqual(hashlib.sha256(expected).hexdigest(), manifest["files"][item["filename"]])
            self.assertTrue(any(h["snapshot_id"].startswith("legacy-") for h in index["history"]))
            client.post("/api/session", json={"scope":"hf_lead"}).raise_for_status()
            self.assertEqual(len(client.get("/api/samples").json()["items"]), 1)
            self.assertEqual(client.get(baseline["items"][0]["download_url"]).status_code,404)

    def test_43_session_persistence_resume_and_thread_lifecycle(self):
        import json
        from types import SimpleNamespace
        from unittest.mock import patch

        self.addCleanup(seed_data.seed_all, force_reset=True)
        cfg = dict(
            ops_service.get_effective_llm_settings(),
            key_configured=True,
            api_key="local-fixture",
            base_url="http://127.0.0.1",
        )
        calls: list[dict] = []

        def make_fake_harness(**kwargs):
            class _FakeSession:
                def __init__(self, sid: str, mode: str):
                    self.sid = sid
                    self.mode = mode

                def run(self, inp, on_notification=None):
                    calls.append({"mode": self.mode, "sid": self.sid, "input": inp, "kwargs": kwargs})
                    return SimpleNamespace(finish_reason="completed", final_response=f"{self.mode} 回复：{self.sid}")

            class _FakeHarness:
                def __enter__(self):
                    return self

                def __exit__(self, *a):
                    return None

                def start_session(self, sid=None):
                    return _FakeSession(sid or "auto", "start")

                def resume_session(self, sid):
                    return _FakeSession(sid, "resume")

            return _FakeHarness()

        fake_traces = [{"tool": "query_supply_shortage", "label": "查询缺药登记台账", "summary": "共 10 笔", "args": {}}]
        with patch.object(dsh_agent, "get_effective_llm_settings", return_value=cfg), \
             patch.object(dsh_agent, "DeepSeekHarness", side_effect=make_fake_harness), \
             patch.object(dsh_agent, "_read_trace", return_value=fake_traces):
            with TestClient(main.app) as client:
                sess = client.post("/api/session", json={"scope": "hubei"}).json()
                hdr = {"x-dsh-session": sess["ticket"]}

                # 第 1 轮：新建持久化会话（调用 start_session）
                with client.stream(
                    "POST",
                    "/api/agent/chat/stream",
                    headers=hdr,
                    json={
                        "thread_id": "th-persist-001",
                        "portal": "commission",
                        "scope": "hubei",
                        "month": "2026-11",
                        "skill_hint": "adhoc-topic-report",
                        "question": "先查本月儿科缺药情况",
                    },
                ) as r1:
                    self.assertEqual(r1.status_code, 200)
                    body1 = "".join(r1.iter_text())
                self.assertIn("event: done\n", body1)
                self.assertEqual(calls[0]["mode"], "start")
                self.assertEqual(calls[0]["sid"], "dsh-th-persist-001")

                # 查询持久化列表：包含该会话且标记 sdk_session_ready=True
                listed = client.get("/api/agent/threads?scope=hubei&month=2026-11&portal=commission", headers=hdr).json()
                self.assertEqual(len(listed["items"]), 1)
                self.assertTrue(listed["items"][0]["sdk_session_ready"])
                self.assertEqual(len(listed["items"][0]["turns"]), 1)

                # 第 2 轮：同一 thread_id 追问 -> 走 SDK resume_session，不再拼接「上轮回答」
                with client.stream(
                    "POST",
                    "/api/agent/chat/stream",
                    headers=hdr,
                    json={
                        "thread_id": "th-persist-001",
                        "portal": "commission",
                        "scope": "hubei",
                        "month": "2026-11",
                        "skill_hint": "adhoc-topic-report",
                        "question": "那鹤峰中心医院最急的是哪个品规？",
                    },
                ) as r2:
                    self.assertEqual(r2.status_code, 200)
                    body2 = "".join(r2.iter_text())
                self.assertIn("event: done\n", body2)
                self.assertEqual(calls[1]["mode"], "resume")
                self.assertEqual(calls[1]["sid"], "dsh-th-persist-001")
                self.assertNotIn("上轮回答：", str(calls[1]["input"]))
                self.assertEqual(calls[0]["kwargs"]["dsh_home"], calls[1]["kwargs"]["dsh_home"])

                # 删除会话同时清理持久化目录
                sess_dir = report_service.thread_session_dir("th-persist-001")
                self.assertTrue(sess_dir.is_dir())
                del_resp = client.delete("/api/agent/threads/th-persist-001?scope=hubei", headers=hdr)
                self.assertEqual(del_resp.status_code, 200)
                self.assertTrue(del_resp.json()["ok"])
                self.assertFalse(sess_dir.exists())
                self.assertEqual(
                    client.get("/api/agent/threads?scope=hubei&month=2026-11&portal=commission", headers=hdr).json()["items"],
                    [],
                )

    def test_44_multimodal_image_and_document_attachments_with_scope_isolation(self):
        import io
        from types import SimpleNamespace
        from unittest.mock import patch
        from docx import Document
        from PIL import Image

        self.addCleanup(seed_data.seed_all, force_reset=True)
        cfg = dict(
            ops_service.get_effective_llm_settings(),
            key_configured=True,
            api_key="local-fixture",
            base_url="http://127.0.0.1",
        )

        # 生成真实 PNG 与 DOCX 测试样例
        img_buf = io.BytesIO()
        Image.new("RGB", (64, 64), color=(77, 107, 254)).save(img_buf, format="PNG")
        png_bytes = img_buf.getvalue()

        doc = Document()
        doc.add_paragraph("鹤峰中心医院 11 月儿科退热药库存盘点说明：布洛芬混悬液急需补货 80 瓶。")
        docx_buf = io.BytesIO()
        doc.save(docx_buf)
        docx_bytes = docx_buf.getvalue()

        captured: list[object] = []

        def make_fake_harness(**kwargs):
            class _Sess:
                def run(self, inp, on_notification=None):
                    captured.append(inp)
                    return SimpleNamespace(finish_reason="completed", final_response="已读取图片与附件内容。")

            class _H:
                def __enter__(self):
                    return self

                def __exit__(self, *a):
                    return None

                def start_session(self, sid=None):
                    return _Sess()

            return _H()

        with TestClient(main.app) as client:
            prov_hdr = {"x-dsh-session": client.post("/api/session", json={"scope": "hubei"}).json()["ticket"]}
            hosp_hdr = {"x-dsh-session": client.post("/api/session", json={"scope": "hf_lead"}).json()["ticket"]}

            # 拒绝非法格式与损坏图片
            self.assertEqual(
                client.post(
                    "/api/agent/attachments",
                    headers=prov_hdr,
                    files={"file": ("evil.exe", b"MZ123", "application/octet-stream")},
                    data={"scope": "hubei"},
                ).status_code,
                422,
            )
            self.assertEqual(
                client.post(
                    "/api/agent/attachments",
                    headers=prov_hdr,
                    files={"file": ("broken.png", b"not-a-png", "image/png")},
                    data={"scope": "hubei"},
                ).status_code,
                422,
            )

            # 正常上传图片 + Word 附件
            up_img = client.post(
                "/api/agent/attachments",
                headers=prov_hdr,
                files={"file": ("drugbox.png", png_bytes, "image/png")},
                data={"scope": "hubei"},
            )
            self.assertEqual(up_img.status_code, 201)
            img_item = up_img.json()["item"]
            self.assertEqual(img_item["kind"], "image")

            up_doc = client.post(
                "/api/agent/attachments",
                headers=prov_hdr,
                files={"file": ("stock.docx", docx_bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
                data={"scope": "hubei"},
            )
            self.assertEqual(up_doc.status_code, 201)
            doc_item = up_doc.json()["item"]
            self.assertEqual(doc_item["kind"], "document")
            self.assertGreater(doc_item["extracted_chars"], 10)

            # 跨院读取或引用其他范围附件须被拒绝
            self.assertEqual(client.get(f"/api/agent/attachments/{img_item['id']}?scope=hubei", headers=hosp_hdr).status_code, 403)
            self.assertEqual(client.get(f"/api/agent/attachments/{img_item['id']}?scope=hf_lead", headers=hosp_hdr).status_code, 404)
            self.assertEqual(
                client.post(
                    "/api/agent/chat/stream",
                    headers=hosp_hdr,
                    json={"scope": "hf_lead", "month": "2026-11", "attachment_ids": [img_item["id"]], "question": "看图"},
                ).status_code,
                422,
            )

            # 携带图片与附件提问：即使无文本也允许发送，且向 SDK 传递多模态 blocks + 文档正文
            with patch.object(dsh_agent, "get_effective_llm_settings", return_value=cfg), \
                 patch.object(dsh_agent, "DeepSeekHarness", side_effect=make_fake_harness), \
                 patch.object(dsh_agent, "_read_trace", return_value=[]):
                with client.stream(
                    "POST",
                    "/api/agent/chat/stream",
                    headers=prov_hdr,
                    json={
                        "scope": "hubei",
                        "month": "2026-11",
                        "skill_hint": "adhoc-topic-report",
                        "attachment_ids": [img_item["id"], doc_item["id"]],
                        "question": "",
                    },
                ) as resp:
                    self.assertEqual(resp.status_code, 200)
                    body = "".join(resp.iter_text())
            self.assertIn("event: done\n", body)
            self.assertEqual(len(captured), 1)
            blocks = captured[0]
            self.assertIsInstance(blocks, list)
            self.assertEqual(blocks[0]["type"], "text")
            self.assertIn("布洛芬混悬液急需补货 80 瓶", blocks[0]["text"])
            self.assertEqual(blocks[1]["type"], "image")
            self.assertEqual(blocks[1]["mimeType"], "image/png")

    def test_45_reasoning_effort_runtime_config_and_override(self):
        from types import SimpleNamespace
        from unittest.mock import patch

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as client:
            auth = client.post(
                "/api/admin/auth/login",
                json={"username": "admin", "password": "".join(["admin", "123456"])},
            ).json()
            hdr = {
                "x-dsh-session": auth["session_ticket"],
                "x-dsh-admin-token": auth["admin_ticket"],
            }

            # 拒绝 DeepSeek 官方模型不支持的 medium 档位
            bad = client.patch(
                "/api/admin/runtime",
                headers=hdr,
                json={
                    "base_url": "https://api.deepseek.com/anthropic",
                    "model": "deepseek-flash",
                    "reasoning_effort": "medium",
                    "request_timeout_seconds": 90,
                    "number_whitelist_enabled": True,
                },
            )
            self.assertEqual(bad.status_code, 422)

            # 合法档位 high 落库并在 bootstrap 暴露
            ok = client.patch(
                "/api/admin/runtime",
                headers=hdr,
                json={
                    "base_url": "https://api.deepseek.com/anthropic",
                    "model": "deepseek-flash",
                    "reasoning_effort": "high",
                    "request_timeout_seconds": 90,
                    "number_whitelist_enabled": True,
                },
            )
            self.assertEqual(ok.status_code, 200)
            self.assertEqual(ok.json()["reasoning_effort"], "high")
            boot = client.get("/api/bootstrap", headers=hdr).json()
            self.assertEqual(boot["llm"]["reasoning_effort"], "high")
            self.assertTrue(any(m["value"] == "deepseek-reasoner" for m in boot["llm"]["model_options"]))

            # 单次提问覆盖 model="deepseek-reasoner" 与 reasoning_effort="max" 并推送 thinking 事件
            seen_efforts: list[str | None] = []
            seen_models: list[str | None] = []
            cfg = dict(ops_service.get_effective_llm_settings(), key_configured=True, api_key="local-fixture")

            def make_fake_harness(**kwargs):
                seen_efforts.append(kwargs.get("reasoning_effort"))
                seen_models.append(kwargs.get("model"))

                class _Sess:
                    def run(self, inp, on_notification=None):
                        if on_notification:
                            on_notification(
                                SimpleNamespace(
                                    method="session.event",
                                    payload={
                                        "event": {
                                            "type": "assistant/message",
                                            "data": {"message": {"content": [{"type": "thinking", "thinking": "先核查库存天数"}]}},
                                        }
                                    },
                                )
                            )
                        return SimpleNamespace(finish_reason="completed", final_response="已完成深度研判。")

                class _H:
                    def __enter__(self):
                        return self

                    def __exit__(self, *a):
                        return None

                    def start_session(self, sid=None):
                        return _Sess()

                return _H()

            fake_traces = [{"tool": "query_inventory_forecast", "label": "测算库存", "summary": "高危3条", "args": {}}]
            with patch.object(dsh_agent, "get_effective_llm_settings", return_value=cfg), \
                 patch.object(dsh_agent, "DeepSeekHarness", side_effect=make_fake_harness), \
                 patch.object(dsh_agent, "_read_trace", return_value=fake_traces):
                with client.stream(
                    "POST",
                    "/api/agent/chat/stream",
                    headers=hdr,
                    json={
                        "scope": "hubei",
                        "month": "2026-11",
                        "skill_hint": "adhoc-topic-report",
                        "model": "deepseek-reasoner",
                        "reasoning_effort": "max",
                        "question": "深度研判儿科库存风险",
                    },
                ) as resp:
                    self.assertEqual(resp.status_code, 200)
                    body = "".join(resp.iter_text())
            self.assertEqual(seen_models, ["deepseek-reasoner"])
            self.assertEqual(seen_efforts, ["max"])
            self.assertIn("event: thinking\n", body)
            self.assertIn("先核查库存天数", body)

    def test_46_local_office_engine_pdf_and_preview_endpoints(self):
        from unittest.mock import patch
        from backend import office_service

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(main.app) as client:
            hdr = {"x-dsh-session": client.post("/api/session", json={"scope": "hubei"}).json()["ticket"]}
            exp = client.post(
                "/api/reports/topic-brief",
                headers=hdr,
                json={
                    "scope": "hubei",
                    "month": "2026-11",
                    "title": "本地Office引擎验证报告",
                    "question": "检验本地 Word 转 PDF 与页面预览",
                    "answer": "### 一、核验结论\n测试本地 Office 引擎渲染。",
                },
            )
            self.assertEqual(exp.status_code, 201)
            job_id = exp.json()["id"]

            # 1. 未初始化时返回清晰 503 提示
            with patch.object(office_service, "get_office_status", return_value={"ready": False, "message": "未初始化"}):
                self.assertEqual(client.get(f"/api/reports/{job_id}/pdf?scope=hubei", headers=hdr).status_code, 503)
                self.assertEqual(client.get(f"/api/reports/{job_id}/preview?scope=hubei", headers=hdr).status_code, 503)

            # 2. 若本机已完成 Office 离线引擎初始化，执行真实 convert -> PDF 与 render_images -> PNG 端到端核验
            st = office_service.get_office_status()
            if st["ready"]:
                pdf_resp = client.get(f"/api/reports/{job_id}/pdf?scope=hubei", headers=hdr)
                self.assertEqual(pdf_resp.status_code, 200)
                self.assertTrue(pdf_resp.content.startswith(b"%PDF-"))

                prev_resp = client.get(f"/api/reports/{job_id}/preview?scope=hubei", headers=hdr)
                self.assertEqual(prev_resp.status_code, 200)
                prev_data = prev_resp.json()
                self.assertGreaterEqual(prev_data["page_count"], 1)
                self.assertGreaterEqual(len(prev_data["pages"]), 1)

                img_resp = client.get(prev_data["pages"][0]["url"], headers=hdr)
                self.assertEqual(img_resp.status_code, 200)
                self.assertTrue(img_resp.content.startswith(b"\x89PNG"))

    def test_47_adaptive_multimodal_chat_reasoning_and_no_forced_tools(self):
        import io
        import json
        from types import SimpleNamespace
        from unittest.mock import patch
        from PIL import Image

        self.addCleanup(seed_data.seed_all, force_reset=True)
        labels = {t["id"]: t["label"] for t in ops_service.MCP_TOOL_CATALOG}

        # 1. 兼容 DeepSeek Harness 原生 reasoning 块与 tool-call 块
        reasoning_event = {
            "type": "assistant/message",
            "data": {
                "message": {
                    "content": [
                        {"type": "reasoning", "text": "用户只问图片内容，不需要查缺药台账。"},
                        {"type": "tool-call", "id": "c1", "name": "mcp__pharmacy__query_supply_shortage", "arguments": {}},
                    ]
                }
            },
        }
        self.assertEqual(
            dsh_agent._extract_thinking_chunks(reasoning_event),
            ["用户只问图片内容，不需要查缺药台账。"],
        )
        self.assertIsNone(
            dsh_agent._extract_stream_event(
                reasoning_event,
                tool_label_map=labels,
                seen_trace_count=0,
                emitted_text_started=False,
                allow_without_trace=True,
            )
        )

        # 2. 未指定技能时的识图与自由追问提示词，不强制套用 /adhoc-topic-report 与必调库指令
        img_prompt = dsh_agent.build_chat_prompt(
            [],
            "2026-11",
            "图片上什么内容",
            attachments=[{"filename": "wall.png", "kind": "image", "image_blocks": [{"type": "image", "data": "x", "mimeType": "image/png"}]}],
        )
        self.assertNotIn("/adhoc-topic-report", img_prompt)
        self.assertNotIn("请先调用合适的只读药学 MCP 工具获取真实数据，再回答用户问题", img_prompt)
        self.assertIn("切勿为普通识图或无关问题调用业务查询工具", img_prompt)

        followup_prompt = dsh_agent.build_chat_prompt([], "2026-11", "图里左下角是什么")
        self.assertNotIn("/adhoc-topic-report", followup_prompt)
        self.assertIn("不要无关调用药学查询工具", followup_prompt)

        # 3. 端到端：未选技能上传图片 + 二轮续聊，0 工具调用正常流式返回真实 reasoning 与正文，且状态不含「规划只读药学工具」
        img_buf = io.BytesIO()
        Image.new("RGB", (32, 32), color=(40, 160, 90)).save(img_buf, format="PNG")
        png_bytes = img_buf.getvalue()

        cfg = dict(
            ops_service.get_effective_llm_settings(),
            key_configured=True,
            api_key="local-fixture",
            base_url="http://127.0.0.1",
        )
        seen_patch_tools: list[str] = []

        def make_fake_harness(**kwargs):
            patch_path = kwargs["patches"][0]
            patch_data = json.loads(Path(patch_path).read_text(encoding="utf-8"))
            mcp_args = patch_data[-1]["insert"][0]["config"]["args"]
            seen_patch_tools.append(mcp_args[4])

            class _Sess:
                def run(self, inp, on_notification=None):
                    if on_notification:
                        on_notification(
                            SimpleNamespace(
                                method="session.event",
                                payload={
                                    "event": {
                                        "type": "assistant/message",
                                        "data": {
                                            "message": {
                                                "content": [
                                                    {"type": "reasoning", "text": "这是一张普通图片，直接描述画面内容即可。"},
                                                    {"type": "text", "text": "这是一张绿色纯色测试图。"},
                                                ]
                                            }
                                        },
                                    }
                                },
                            )
                        )
                    return SimpleNamespace(finish_reason="completed", final_response="这是一张绿色纯色测试图。")

            class _H:
                def __enter__(self):
                    return self

                def __exit__(self, *a):
                    return None

                def start_session(self, sid=None):
                    return _Sess()

                def resume_session(self, sid=None):
                    return _Sess()

            return _H()

        with TestClient(main.app) as client:
            hdr = {"x-dsh-session": client.post("/api/session", json={"scope": "hubei"}).json()["ticket"]}
            up = client.post(
                "/api/agent/attachments",
                headers=hdr,
                files={"file": ("desktop.png", png_bytes, "image/png")},
                data={"scope": "hubei"},
            )
            self.assertEqual(up.status_code, 201)
            att_id = up.json()["item"]["id"]

            with patch.object(dsh_agent, "get_effective_llm_settings", return_value=cfg), \
                 patch.object(dsh_agent, "DeepSeekHarness", side_effect=make_fake_harness), \
                 patch.object(dsh_agent, "_read_trace", return_value=[]):
                with client.stream(
                    "POST",
                    "/api/agent/chat/stream",
                    headers=hdr,
                    json={
                        "thread_id": "th-img-adaptive-01",
                        "scope": "hubei",
                        "month": "2026-11",
                        "skill_hint": "",
                        "skill_hints": [],
                        "attachment_ids": [att_id],
                        "question": "图片上什么内容",
                    },
                ) as resp:
                    self.assertEqual(resp.status_code, 200)
                    body1 = "".join(resp.iter_text())

                self.assertIn("正在查看图片并思考", body1)
                self.assertNotIn("正在规划只读药学工具", body1)
                self.assertIn("event: thinking\n", body1)
                self.assertIn("这是一张普通图片，直接描述画面内容即可。", body1)
                self.assertIn("event: token\n", body1)
                self.assertIn("event: done\n", body1)
                self.assertNotIn("event: tool_call\n", body1)
                self.assertIn("lookup_drug_monograph", seen_patch_tools[0])

                # 二轮追问无新附件，同样可 0 工具调用完成
                with client.stream(
                    "POST",
                    "/api/agent/chat/stream",
                    headers=hdr,
                    json={
                        "thread_id": "th-img-adaptive-01",
                        "scope": "hubei",
                        "month": "2026-11",
                        "skill_hint": "",
                        "skill_hints": [],
                        "question": "主要是什么颜色",
                    },
                ) as resp2:
                    self.assertEqual(resp2.status_code, 200)
                    body2 = "".join(resp2.iter_text())

                self.assertIn("event: done\n", body2)
                self.assertNotIn("event: error\n", body2)
                self.assertNotIn("正在规划只读药学工具", body2)

    def test_48_miniapp_prescription_parse_and_pharmacist_ask(self) -> None:
        with TestClient(main.app) as client:
            # 1. 外院处方拍照解析返回 3 条标准品规与说明书摘要
            rx_peds = client.get("/api/miniapp/parse-prescription?sample=tongji_peds")
            self.assertEqual(rx_peds.status_code, 200)
            peds_data = rx_peds.json()
            self.assertEqual(peds_data["source_channel"], "拍处方解析")
            self.assertEqual(len(peds_data["items"]), 3)
            self.assertIn("同济医院", peds_data["hospital_name"])
            self.assertTrue(all(it["brief_card"]["indication"] for it in peds_data["items"]))

            # 2. 通过「拍处方解析」提交缺药登记成功落库并脱敏回执
            chosen_id = peds_data["items"][0]["drug"]["std_drug_id"]
            sub = client.post(
                "/api/miniapp/shortages",
                json={
                    "std_org_id": "tc_lead",
                    "std_drug_id": chosen_id,
                    "patient_alias": "周**",
                    "age_group": "儿童",
                    "source_channel": "拍处方解析",
                    "requested_qty": 1,
                    "expected_date": "2026-11-30",
                    "contact_phone": "13800138000",
                },
            )
            self.assertEqual(sub.status_code, 201)
            self.assertEqual(sub.json()["item"]["source_channel"], "拍处方解析")

            # 3. AI 药师按选定药品回答用法用量与漏服处理（含缓释片不可掰开红线）
            ask_xr = client.post(
                "/api/miniapp/pharmacist-ask",
                json={"question": "盐酸二甲双胍缓释片饭前吃还是饭后吃？"},
            )
            self.assertEqual(ask_xr.status_code, 200)
            xr_data = ask_xr.json()
            self.assertEqual(xr_data["drug"]["std_drug_id"], "YP-1012")
            self.assertIn("整片吞服", xr_data["answer"])

            ask_miss = client.post(
                "/api/miniapp/pharmacist-ask",
                json={"question": "忘记用药怎么办？", "std_drug_id": "YP-1010"},
            )
            self.assertEqual(ask_miss.status_code, 200)
            self.assertIn("切勿", ask_miss.json()["answer"])

            # 4. 多药联用命中真实 DDI 禁用规则 + 相互作用清单可读
            ask_ddi = client.post(
                "/api/miniapp/pharmacist-ask",
                json={"question": "对乙酰氨基酚和小儿氨酚黄那敏颗粒能一起吃吗？"},
            )
            self.assertEqual(ask_ddi.status_code, 200)
            ddi_data = ask_ddi.json()
            self.assertTrue(len(ddi_data["ddi_alerts"]) >= 1)
            self.assertEqual(ddi_data["ddi_alerts"][0]["risk_level"], "禁用")

            ddi_list = client.get("/api/miniapp/ddi-highlights")
            self.assertEqual(ddi_list.status_code, 200)
            self.assertGreaterEqual(len(ddi_list.json()["items"]), 6)

    def test_49_split_shortage_and_agent_service_isolation(self) -> None:
        from backend import agent_app, shortage_app

        # 1. 缺药登记与医院端独立服务：只提供小程序、缺药审核与智能库管，不暴露智能体/报告/运营后台
        with TestClient(shortage_app.app) as s_client:
            h = s_client.get("/api/health")
            self.assertEqual(h.status_code, 200)
            self.assertEqual(h.json()["service_mode"], "shortage")

            # 医院端会话正常，卫健委/省级会话被拦截
            self.assertEqual(s_client.post("/api/session", json={"scope": "hubei"}).status_code, 403)
            sess = s_client.post("/api/session", json={"scope": "tc_lead"})
            self.assertEqual(sess.status_code, 200)

            boot = s_client.get("/api/bootstrap").json()
            self.assertEqual(boot["service_mode"], "shortage")
            self.assertNotIn("llm", boot)
            self.assertNotIn("enabled_skills", boot)
            self.assertIn("agent", boot["peer_urls"])

            # 缺药待办与智能库管接口正常
            self.assertEqual(s_client.get("/api/shortages").status_code, 200)
            self.assertEqual(s_client.get("/api/inventory").status_code, 200)
            self.assertEqual(s_client.get("/api/miniapp/parse-prescription").status_code, 200)

            # 智能体、报告与运营后台接口在缺药服务上必须 404 隔离
            self.assertEqual(s_client.get("/api/reports").status_code, 404)
            self.assertEqual(s_client.get("/api/admin/overview").status_code, 404)
            self.assertEqual(
                s_client.post("/api/agent/chat/stream", json={"question": "测试"}).status_code,
                404,
            )

        # 2. 卫健委数字药政智能体独立服务：只提供卫健委/运营分析，不暴露小程序提交与患者回电隐私
        with TestClient(agent_app.app) as a_client:
            h2 = a_client.get("/api/health")
            self.assertEqual(h2.status_code, 200)
            self.assertEqual(h2.json()["service_mode"], "agent")

            # 卫健委会话正常，医院端独立会话被拦截
            self.assertEqual(a_client.post("/api/session", json={"scope": "tc_lead"}).status_code, 403)
            sess2 = a_client.post("/api/session", json={"scope": "hubei"})
            self.assertEqual(sess2.status_code, 200)

            boot2 = a_client.get("/api/bootstrap").json()
            self.assertEqual(boot2["service_mode"], "agent")
            self.assertIn("llm", boot2)
            self.assertIn("enabled_skills", boot2)
            self.assertIn("shortage", boot2["peer_urls"])

            # 智能体只读数据与报告正常；运营后台未登录返回 401，登录后返回 200
            self.assertEqual(a_client.get("/api/overview").status_code, 200)
            self.assertEqual(a_client.get("/api/reports").status_code, 200)
            self.assertEqual(a_client.get("/api/admin/overview").status_code, 401)
            self.assertEqual(
                a_client.post(
                    "/api/admin/auth/login",
                    json={"username": "admin", "password": "".join(["admin", "123456"])},
                ).status_code,
                200,
            )
            self.assertEqual(a_client.get("/api/admin/overview").status_code, 200)

            # 小程序写入与患者回电隐私接口在智能体服务上必须 404 隔离
            self.assertEqual(a_client.get("/api/miniapp/parse-prescription").status_code, 404)
            self.assertEqual(a_client.get("/api/shortages/PR-1/contact").status_code, 404)
            self.assertEqual(
                a_client.patch(
                    "/api/shortages/PR-1",
                    json={"verify_type": "临时断货", "status": "已满足"},
                ).status_code,
                404,
            )

    def test_50_alliance_lead_shortage_review_and_member_dispense_only(self):
        from backend import shortage_app

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with (
            TestClient(shortage_app.app) as patient,
            TestClient(shortage_app.app) as lead_client,
            TestClient(shortage_app.app) as member_client,
            TestClient(shortage_app.app) as sibling_client,
            TestClient(shortage_app.app) as other_lead,
        ):
            # 1. 患者在成员卫生院（麦市镇卫生院 tc_ms）登记一笔缺药单
            phone = "13900001234"
            created = patient.post(
                "/api/miniapp/shortages",
                json={
                    "std_org_id": "tc_ms",
                    "std_drug_id": "YP-1004",
                    "patient_alias": "周**",
                    "age_group": "儿童",
                    "source_channel": "拍处方解析",
                    "requested_qty": 1,
                    "expected_date": "2026-12-02",
                    "contact_phone": phone,
                },
            )
            self.assertEqual(created.status_code, 201)
            req_id = created.json()["item"]["id"]

            # 2. 牵头医院中心药房（通城县人民医院 tc_lead）自动汇聚看到成员院单据，并同时带出登记院与中心药房库存
            self.assertEqual(lead_client.post("/api/session", json={"scope": "tc_lead"}).status_code, 200)
            lead_res = lead_client.get("/api/shortages?scope=tc_lead&month=2026-11")
            self.assertEqual(lead_res.status_code, 200)
            lead_body = lead_res.json()
            self.assertEqual(lead_body["review_mode"], "alliance_lead")
            self.assertEqual(lead_body["lead_org_id"], "tc_lead")
            self.assertEqual({o["std_org_id"] for o in lead_body["alliance_orgs"]}, {"tc_lead", "tc_js", "tc_ms"})
            hit = next((r for r in lead_body["items"] if r["id"] == req_id), None)
            self.assertIsNotNone(hit)
            self.assertEqual(hit["std_org_id"], "tc_ms")
            self.assertIsNotNone(hit["lead_stock"])

            # 3. 牵头院可查成员院临床校验与回电号码；跨医共体牵头院和兄弟成员院均被隔离
            self.assertEqual(lead_client.get("/api/substitution/YP-1004?org_id=tc_ms").status_code, 200)
            self.assertEqual(lead_client.get(f"/api/shortages/{req_id}/contact").json()["phone"], phone)

            self.assertEqual(member_client.post("/api/session", json={"scope": "tc_ms"}).status_code, 200)
            member_res = member_client.get("/api/shortages?scope=tc_ms&month=2026-11").json()
            self.assertEqual(member_res["review_mode"], "member_dispense_only")
            self.assertEqual(member_res["lead_org_id"], "tc_lead")
            self.assertTrue(all(r["std_org_id"] == "tc_ms" for r in member_res["items"]))
            self.assertEqual(member_client.get(f"/api/shortages/{req_id}/contact").json()["phone"], phone)

            self.assertEqual(sibling_client.post("/api/session", json={"scope": "tc_js"}).status_code, 200)
            self.assertEqual(sibling_client.get("/api/substitution/YP-1004?org_id=tc_ms").status_code, 403)
            self.assertEqual(sibling_client.get(f"/api/shortages/{req_id}/contact").status_code, 404)

            self.assertEqual(other_lead.post("/api/session", json={"scope": "hf_lead"}).status_code, 200)
            self.assertEqual(other_lead.get("/api/substitution/YP-1004?org_id=tc_ms").status_code, 403)
            self.assertEqual(other_lead.get(f"/api/shortages/{req_id}/contact").status_code, 404)
            self.assertEqual(
                other_lead.patch(
                    f"/api/shortages/{req_id}?scope=hf_lead",
                    json={"verify_type": "临时断货", "status": "处理中", "pharmacist_reviewed": True},
                ).status_code,
                404,
            )

            # 4. 成员卫生院（tc_ms）尝试直接代审待核实单据 -> 服务端 403 拦截并写入 blocked 审计日志
            blocked = member_client.patch(
                f"/api/shortages/{req_id}?scope=tc_ms",
                json={"verify_type": "临时断货", "status": "处理中", "resolution_note": "尝试代审", "pharmacist_reviewed": True},
            )
            self.assertEqual(blocked.status_code, 403)
            with db.get_conn() as conn:
                blk_rows = conn.execute(
                    "SELECT result, action FROM ops_audit_logs WHERE action='成员机构越权审核拦截' AND result='blocked'"
                ).fetchall()
            self.assertTrue(blk_rows)

            # 5. 牵头医院中心药房（tc_lead）审核通过进入处理中 -> 200
            reviewed = lead_client.patch(
                f"/api/shortages/{req_id}?scope=tc_lead",
                json={
                    "verify_type": "临时断货",
                    "status": "处理中",
                    "resolution_note": "通城县人民医院中心药房统筹调配至麦市镇卫生院",
                    "pharmacist_reviewed": True,
                },
            )
            self.assertEqual(reviewed.status_code, 200)
            self.assertEqual(reviewed.json()["item"]["status"], "处理中")

            # 6. 成员卫生院篡改核实归因 -> 403 拦截；按原审结论确认发药办结 -> 200 成功
            tamper = member_client.patch(
                f"/api/shortages/{req_id}?scope=tc_ms",
                json={
                    "verify_type": "院内未配备",
                    "status": "已满足",
                    "resolution_note": "篡改归因",
                    "pharmacist_reviewed": True,
                },
            )
            self.assertEqual(tamper.status_code, 403)

            dispensed = member_client.patch(
                f"/api/shortages/{req_id}?scope=tc_ms",
                json={
                    "verify_type": "临时断货",
                    "status": "已满足",
                    "resolution_note": "通城县人民医院中心药房统筹调配至麦市镇卫生院；本院已发药办结",
                    "pharmacist_reviewed": True,
                },
            )
            self.assertEqual(dispensed.status_code, 200)
            self.assertEqual(dispensed.json()["item"]["status"], "已满足")

            # 7. 办结后成员卫生院不可重开修改结论 -> 403 拦截
            reopen = member_client.patch(
                f"/api/shortages/{req_id}?scope=tc_ms",
                json={
                    "verify_type": "临时断货",
                    "status": "处理中",
                    "resolution_note": "尝试重开",
                    "pharmacist_reviewed": True,
                },
            )
            self.assertEqual(reopen.status_code, 403)

    def test_51_commission_three_tier_delivery_and_usage_anomaly(self):
        """验证省-市州-区县三级卫健委监管隔离、企业配送履约分析、说明书分类同环比异动及固定报告 Skill。"""
        from backend import agent_app, dsh_agent, mcp_server, shortage_app

        with TestClient(agent_app.app) as prov_client, TestClient(agent_app.app) as city_client, TestClient(
            agent_app.app
        ) as county_client, TestClient(shortage_app.app) as s_client:
            # 1. 省级/市州/区县三级卫健委登录与 bootstrap 检验
            self.assertEqual(prov_client.post("/api/session", json={"scope": "hubei"}).status_code, 200)
            self.assertEqual(city_client.post("/api/session", json={"scope": "CITY_4212"}).status_code, 200)
            self.assertEqual(county_client.post("/api/session", json={"scope": "COUNTY_421222"}).status_code, 200)

            boot = prov_client.get("/api/bootstrap").json()
            scope_ids = [s["id"] for s in boot["commission_scopes"]]
            self.assertEqual(scope_ids, ["hubei", "CITY_4212", "CITY_4228", "COUNTY_421222", "COUNTY_422828"])
            enabled_ids = [s["id"] for s in boot["enabled_skills"]]
            self.assertIn("delivery-performance-report", enabled_ids)
            self.assertIn("usage-anomaly-report", enabled_ids)

            # 2. 严格层级向下包含与横向越权拦截
            self.assertEqual(city_client.get("/api/delivery-performance?scope=CITY_4212&month=2026-11").status_code, 200)
            self.assertEqual(city_client.get("/api/delivery-performance?scope=COUNTY_421222&month=2026-11").status_code, 200)
            self.assertEqual(city_client.get("/api/delivery-performance?scope=tc_lead&month=2026-11").status_code, 200)
            self.assertEqual(city_client.get("/api/delivery-performance?scope=CITY_4228&month=2026-11").status_code, 403)
            self.assertEqual(city_client.get("/api/delivery-performance?scope=hubei&month=2026-11").status_code, 403)

            self.assertEqual(county_client.get("/api/usage-anomaly?scope=COUNTY_421222&month=2026-11").status_code, 200)
            self.assertEqual(county_client.get("/api/usage-anomaly?scope=tc_lead&month=2026-11").status_code, 200)
            self.assertEqual(county_client.get("/api/usage-anomaly?scope=CITY_4212&month=2026-11").status_code, 403)
            self.assertEqual(county_client.get("/api/usage-anomaly?scope=COUNTY_422828&month=2026-11").status_code, 403)

            # 3. 缺药登记服务（8916）严格隔离，不暴露卫健委履约与异动接口
            self.assertEqual(s_client.post("/api/session", json={"scope": "tc_lead"}).status_code, 200)
            self.assertEqual(s_client.get("/api/delivery-performance").status_code, 404)
            self.assertEqual(s_client.get("/api/usage-anomaly").status_code, 404)

            # 4. 企业配送履约：核对省级横向市州对比、近三月纵向趋势与企业考核评级
            dlv_prov = prov_client.get("/api/delivery-performance?scope=hubei&month=2026-11").json()
            self.assertEqual(dlv_prov["region_level"], "市州")
            self.assertEqual({r["region_name"] for r in dlv_prov["by_region"]}, {"咸宁市", "恩施州"})
            self.assertEqual([t["month"] for t in dlv_prov["monthly_trend"]], ["2026-09", "2026-10", "2026-11"])
            self.assertEqual(dlv_prov["kpi"]["company_count"], 5)
            self.assertTrue(any(c["grade"] in ("重点关注", "重点督办") for c in dlv_prov["by_company"]))
            self.assertTrue(len(dlv_prov["alert_orders"]) > 0)

            dlv_city = city_client.get("/api/delivery-performance?scope=CITY_4212&month=2026-11").json()
            self.assertEqual(dlv_city["region_level"], "区县")
            self.assertEqual([r["region_name"] for r in dlv_city["by_region"]], ["通城县"])

            # 5. 说明书药理分类用量同环比异动：核对红牌飙升大类、同比/环比、下月预测与说明书依据
            anm_prov = prov_client.get("/api/usage-anomaly?scope=hubei&month=2026-11").json()
            self.assertEqual(anm_prov["baseline_month"], "2025-11")
            self.assertEqual(anm_prov["next_month"], "2026-12")
            self.assertGreaterEqual(anm_prov["summary"]["red_alert_categories"], 2)
            self.assertIsNotNone(anm_prov["summary"]["overall_yoy_pct"])
            self.assertIsNotNone(anm_prov["summary"]["overall_mom_pct"])
            self.assertTrue(all(c["monograph_basis"] for c in anm_prov["categories"]))
            self.assertGreater(len(anm_prov["top_surge_drugs"]), 0)

            # 6. 核对 2 份固定报告 Skill 同步至沙箱及对应 MCP 工具返回值
            with tempfile.TemporaryDirectory() as tmp:
                ws = dsh_agent._prepare_workspace(Path(tmp), ("delivery-performance-report", "usage-anomaly-report"))
                dlv_md = (ws / ".dsh" / "skills" / "delivery-performance-report" / "SKILL.md").read_text(encoding="utf-8")
                anm_md = (ws / ".dsh" / "skills" / "usage-anomaly-report" / "SKILL.md").read_text(encoding="utf-8")
                self.assertIn("配送企业横向排名与考核评级", dlv_md)
                self.assertIn("按说明书药理分类同环比异动监测表", anm_md)

            orig_scope = mcp_server.SCOPE
            try:
                mcp_server.SCOPE = "CITY_4228"
                mcp_dlv = mcp_server.query_delivery_performance(month="2026-11")
                mcp_anm = mcp_server.query_usage_anomaly(month="2026-11")
                self.assertEqual(mcp_dlv["scope_name"], "恩施州卫健委")
                self.assertEqual(mcp_anm["scope_name"], "恩施州卫健委")
                self.assertGreater(mcp_dlv["kpi"]["order_count"], 0)
                self.assertGreater(mcp_anm["summary"]["total_categories"], 0)
            finally:
                mcp_server.SCOPE = orig_scope

    def test_52_governance_dual_audit_rules_syndrome_and_essential(self):
        """验证目录治理、处方双轨抽查、省级自定义规则库实时启停/新增生效、五大症候群预警、基本药物分析与小程序适老字段。"""
        from backend import agent_app, dsh_agent, mcp_server, shortage_app

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(agent_app.app) as prov_client, TestClient(agent_app.app) as city_client, TestClient(
            shortage_app.app
        ) as s_client:
            self.assertEqual(prov_client.post("/api/session", json={"scope": "hubei"}).status_code, 200)
            self.assertEqual(city_client.post("/api/session", json={"scope": "CITY_4228"}).status_code, 200)
            self.assertEqual(s_client.post("/api/session", json={"scope": "tc_lead"}).status_code, 200)

            # 1. 服务隔离：8916 外网缺药服务不暴露内网 5 个药政新端点，但 /api/drugs 返回老年人核对字段
            for path in (
                "/api/catalog-governance",
                "/api/prescription-audit",
                "/api/audit-rules",
                "/api/syndrome-warning",
                "/api/essential-drugs",
            ):
                self.assertEqual(s_client.get(path).status_code, 404)

            drugs_resp = s_client.get("/api/drugs").json()
            self.assertGreaterEqual(len(drugs_resp["items"]), 19)
            sample_drug = drugs_resp["items"][0]
            self.assertTrue(sample_drug.get("image_url"))
            self.assertTrue(sample_drug.get("indication_short"))
            self.assertTrue(sample_drug.get("storage_note"))
            self.assertIn("is_essential_drug", sample_drug)

            # 2. 1.1 数据治理：目录清洗标注与异常对照
            gov = prov_client.get("/api/catalog-governance?scope=hubei").json()
            self.assertGreater(gov["summary"]["total_records"], 50)
            self.assertGreater(gov["summary"]["issue_records"], 10)
            self.assertGreater(gov["summary"]["clean_rate_pct"], 80.0)
            self.assertEqual(len(gov["by_org"]), 6)
            self.assertTrue(any(it["issue_type"] == "假医保码占位" for it in gov["items"]))
            self.assertEqual(city_client.get("/api/catalog-governance?scope=CITY_4212").status_code, 403)

            # 3. 2.1 + 2.2 双轨处方抽查 + 省级自定义规则库现场新增与启停即时生效
            aud_before = prov_client.get("/api/prescription-audit?scope=hubei&month=2026-11").json()
            self.assertGreater(aud_before["summary"]["sampled_prescriptions"], 0)
            self.assertGreater(aud_before["summary"]["monograph_issue_count"], 0)
            self.assertGreater(aud_before["summary"]["provincial_rule_hits"], 0)
            flagged_sample = next(
                (r for r in aud_before["flagged_prescriptions"] if r["id"] == "MPRES-2611-01"),
                None,
            )
            self.assertIsNotNone(flagged_sample)
            self.assertIn("区域审方中心", flagged_sample["regional_review"]["center_name"])
            self.assertEqual(flagged_sample["regional_review"]["system_result"], "系统黑灯拦截")
            self.assertEqual(flagged_sample["regional_review"]["system_warn_level"], "禁用")
            all_list = prov_client.get("/api/prescription-audit/prescriptions?scope=hubei&month=2026-11&track=normal").json()
            self.assertGreater(len(all_list["items"]), 0)
            self.assertEqual(all_list["items"][0]["regional_review"]["system_result"], "初审通过")
            baseline_enabled_rules = aud_before["summary"]["enabled_rules_count"]
            self.assertGreaterEqual(baseline_enabled_rules, 257)
            hits_before = aud_before["summary"]["provincial_rule_hits"]

            # 仅省级管理员可增改省级规则，市级越权应 403
            self.assertEqual(
                city_client.post(
                    "/api/audit-rules",
                    json={
                        "rule_name": "越权测试规则",
                        "category": "儿科安全",
                        "severity": "警示",
                        "target_drug_keyword": "布洛芬",
                        "condition_desc": "测试市州越权新增省级规则",
                    },
                ).status_code,
                403,
            )

            created_rule = prov_client.post(
                "/api/audit-rules",
                json={
                    "rule_name": "儿童布洛芬重点抽查规则",
                    "category": "儿科安全",
                    "severity": "重度",
                    "target_drug_keyword": "布洛芬",
                    "target_age_group": "儿童",
                    "condition_desc": "抽查冬季儿童退热布洛芬处方剂量与间隔",
                    "action_advice": "推送中心药房复核",
                },
            )
            self.assertEqual(created_rule.status_code, 201)
            new_rule_id = created_rule.json()["item"]["id"]

            aud_after_add = prov_client.get("/api/prescription-audit?scope=hubei&month=2026-11").json()
            self.assertEqual(aud_after_add["summary"]["enabled_rules_count"], baseline_enabled_rules + 1)
            self.assertGreater(aud_after_add["summary"]["provincial_rule_hits"], hits_before)

            toggled = prov_client.patch(f"/api/audit-rules/{new_rule_id}", json={"enabled": False})
            self.assertEqual(toggled.status_code, 200)
            self.assertFalse(toggled.json()["item"]["enabled"])

            aud_after_off = prov_client.get("/api/prescription-audit?scope=hubei&month=2026-11").json()
            self.assertEqual(aud_after_off["summary"]["enabled_rules_count"], baseline_enabled_rules)
            self.assertEqual(aud_after_off["summary"]["provincial_rule_hits"], hits_before)

            # 4. 2.3.1 五大症候群预警
            syn = prov_client.get("/api/syndrome-warning?scope=hubei&month=2026-11").json()
            self.assertEqual(len(syn["syndromes"]), 5)
            self.assertEqual(syn["syndromes"][0]["syndrome_code"], "respiratory_fever")
            self.assertEqual(syn["syndromes"][0]["alert_level"], "red")
            self.assertGreater(len(syn["top_driver_drugs"]), 0)
            self.assertEqual([t["month"] for t in syn["monthly_trend"]], ["2026-09", "2026-10", "2026-11"])

            # 5. 2.3.3 基本药物配备使用分析（按 2018 版国家基药目录通用名及收录剂型校准）
            ess = prov_client.get("/api/essential-drugs?scope=hubei&month=2026-11").json()
            self.assertGreater(ess["summary"]["equipping_rate_pct"], 50.0)
            self.assertGreater(ess["summary"]["qty_share_pct"], 0.0)
            self.assertEqual(len(ess["by_hospital"]), 6)
            self.assertGreater(len(ess["non_essential_top_drugs"]), 0)
            non_ess_ids = {d["std_drug_id"] for d in ess["non_essential_top_drugs"]}
            self.assertTrue(non_ess_ids.issubset({"YP-1003", "YP-1004", "YP-1005", "YP-1008", "YP-1009", "YP-1015"}))
            first_hosp_drugs = {d["std_drug_id"]: d["is_essential_drug"] for d in ess["by_hospital"][0]["drugs"]}
            for eid in ("YP-1007", "YP-1012", "YP-1016"):
                if eid in first_hosp_drugs:
                    self.assertTrue(first_hosp_drugs[eid], f"{eid} 应属于 2018 版国家基药")
            for neid in ("YP-1003", "YP-1004", "YP-1005", "YP-1008", "YP-1009", "YP-1015"):
                if neid in first_hosp_drugs:
                    self.assertFalse(first_hosp_drugs[neid], f"{neid} 不属于 2018 版国家基药")

            # 6. 核对 4 个新固定模板 Skill 同步与 4 个新 MCP 只读工具直调
            boot = prov_client.get("/api/bootstrap").json()
            enabled_ids = {s["id"] for s in boot["enabled_skills"]}
            for sid in (
                "catalog-governance-check",
                "prescription-audit-check",
                "syndrome-warning-report",
                "essential-drug-report",
            ):
                self.assertIn(sid, enabled_ids)

            with tempfile.TemporaryDirectory() as tmp:
                ws = dsh_agent._prepare_workspace(
                    Path(tmp),
                    (
                        "catalog-governance-check",
                        "prescription-audit-check",
                        "syndrome-warning-report",
                        "essential-drug-report",
                    ),
                )
                for sid in (
                    "catalog-governance-check",
                    "prescription-audit-check",
                    "syndrome-warning-report",
                    "essential-drug-report",
                ):
                    self.assertTrue((ws / ".dsh" / "skills" / sid / "SKILL.md").is_file())

            orig_scope = mcp_server.SCOPE
            try:
                mcp_server.SCOPE = "hubei"
                self.assertGreater(mcp_server.query_catalog_governance()["summary"]["total_records"], 50)
                self.assertGreater(mcp_server.query_prescription_audit_sample(month="2026-11")["summary"]["sampled_prescriptions"], 0)
                self.assertEqual(len(mcp_server.query_syndrome_warning(month="2026-11")["syndromes"]), 5)
                self.assertEqual(len(mcp_server.query_essential_drug_analysis(month="2026-11")["by_hospital"]), 6)
            finally:
                mcp_server.SCOPE = orig_scope

    def test_public_data_source_sanitization_and_monograph_wording(self):
        from backend import mcp_server

        raw = (
            "数据来源：`mcp__pharmacy__query_prescription_audit_sample`"
            "（scope=`hubei`，月份 2026-11，**数据截至 2026-11-28**）；"
            "说明书条款经 `mcp__pharmacy__lookup_drug_monograph` 与 `drug_monographs` 逐条核对，"
            "依据 AI 数智人药师说明书与 AI数智人药师说明书。"
        )
        cleaned = dsh_agent.sanitize_public_text(raw, scope="hubei", scope_name="湖北省卫生健康委员会（试点监测）")
        self.assertNotIn("mcp__pharmacy__", cleaned)
        self.assertNotIn("query_prescription_audit_sample", cleaned)
        self.assertNotIn("lookup_drug_monograph", cleaned)
        self.assertNotIn("drug_monographs", cleaned)
        self.assertNotIn("scope=", cleaned)
        self.assertNotIn("AI 数智人药师说明书", cleaned)
        self.assertNotIn("AI数智人药师说明书", cleaned)
        self.assertIn("湖北省医共体处方双轨抽查数据", cleaned)
        self.assertIn("统计范围：湖北省", cleaned)
        self.assertIn("药品说明书与用药相互作用知识库", cleaned)
        self.assertIn("药品说明书", cleaned)

        self.assertEqual(
            dsh_agent.format_tools_as_sources(["query_prescription_audit_sample", "lookup_drug_monograph"]),
            ["湖北省医共体处方双轨抽查数据", "药品说明书与用药相互作用知识库"],
        )
        self.assertNotIn("数智人药师说明书", mcp_server.TOOL_LABELS["lookup_drug_monograph"])
        self.assertIn("药品说明书", mcp_server.TOOL_LABELS["lookup_drug_monograph"])

    def test_preset_cache_fingerprint_invalidation(self):
        fp1 = report_service.compute_data_fingerprint("hubei", "2026-11")
        fp2 = report_service.compute_data_fingerprint("hubei", "2026-11")
        self.assertEqual(fp1, fp2)

        ck = report_service.make_preset_cache_key(
            scope="hubei",
            month="2026-11",
            portal="commission",
            skills=["syndrome-warning-report"],
            model="deepseek-flash",
            effort="off",
            question="生成全省 2026-11 五大症候群预警报告",
        )
        report_service.save_preset_cache(
            ck,
            scope="hubei",
            month="2026-11",
            skill_id="syndrome-warning-report",
            question="生成全省 2026-11 五大症候群预警报告",
            data_fingerprint=fp1,
            model="deepseek-flash",
            payload={
                "skill": "syndrome-warning-report",
                "skills": ["syndrome-warning-report"],
                "answer": "测试缓存正文",
                "tools_used": ["query_syndrome_warning"],
                "trace_steps": [{"tool": "query_syndrome_warning", "label": "监测五大症候群", "summary": "5项", "args": {}}],
                "model": "deepseek-flash",
                "scope_name": "湖北省卫生健康委员会（试点监测）",
            },
        )
        hit = report_service.get_preset_cache(ck, fp1)
        self.assertIsNotNone(hit)
        self.assertEqual(hit["answer"], "测试缓存正文")

        # 修改任意省级规则后数据指纹立即变化，旧缓存自动失效
        with db.get_conn() as conn:
            row = conn.execute("SELECT id, enabled FROM provincial_audit_rules ORDER BY id LIMIT 1").fetchone()
            orig_enabled = row["enabled"]
            conn.execute("UPDATE provincial_audit_rules SET enabled = ? WHERE id = ?", (0 if orig_enabled else 1, row["id"]))
        try:
            fp_changed = report_service.compute_data_fingerprint("hubei", "2026-11")
            self.assertNotEqual(fp_changed, fp1)
            self.assertIsNone(report_service.get_preset_cache(ck, fp_changed))
        finally:
            with db.get_conn() as conn:
                conn.execute("UPDATE provincial_audit_rules SET enabled = ? WHERE id = ?", (orig_enabled, row["id"]))

    def test_54_full_catalog_prescriptions_rule_crud_and_syndrome_rules(self):
        """验证目录全量无截断、全量处方分页与完整详情、审核规则编辑/启停/删除与预置保护、症候群监测规则动态重算。"""
        from collections import Counter
        from backend import agent_app

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(agent_app.app) as prov_client, TestClient(agent_app.app) as city_client:
            self.assertEqual(prov_client.post("/api/session", json={"scope": "hubei"}).status_code, 200)
            self.assertEqual(city_client.post("/api/session", json={"scope": "CITY_4228"}).status_code, 200)

            # 1. 目录治理无 60 条截断，6 家医院每家均完整返回 22 条目录
            gov = prov_client.get("/api/catalog-governance?scope=hubei").json()
            self.assertEqual(len(gov["items"]), gov["summary"]["total_records"])
            self.assertEqual(len(gov["items"]), 132)
            counts_by_org = Counter(it["std_org_id"] for it in gov["items"])
            self.assertEqual(len(counts_by_org), 6)
            self.assertTrue(all(v == 22 for v in counts_by_org.values()))

            # 2. 处方抽查：去除早期模拟规则后，默认全部检出均来自第一批重点监控样本（11 例），且分页接口覆盖全量处方及完整详情字段
            aud = prov_client.get("/api/prescription-audit?scope=hubei&month=2026-11").json()
            self.assertEqual(len(aud["flagged_prescriptions"]), 11)
            self.assertTrue(all(it["std_drug_id"].startswith("YP-20") for it in aud["flagged_prescriptions"]))
            sample_pres = aud["flagged_prescriptions"][0]
            for field in (
                "std_org_id",
                "visit_type",
                "dept_name",
                "gender",
                "patient_hash",
                "diag_code",
                "raw_drug_code",
                "std_medicare_code",
                "license_info",
                "monograph_basis",
                "matched_rules",
            ):
                self.assertIn(field, sample_pres)

            pg1 = prov_client.get(
                "/api/prescription-audit/prescriptions?scope=hubei&month=2026-11&page=1&page_size=20"
            ).json()
            self.assertEqual(pg1["total"], aud["summary"]["sampled_prescriptions"])
            self.assertEqual(len(pg1["items"]), 20)
            self.assertGreater(pg1["normal_total"], 2000)

            pg_hosp = prov_client.get(
                "/api/prescription-audit/prescriptions?scope=hubei&month=2026-11&hospital=tc_lead&page=1&page_size=15"
            ).json()
            self.assertGreater(pg_hosp["total"], 0)
            self.assertTrue(all(it["std_org_id"] == "tc_lead" for it in pg_hosp["items"]))

            # 3. 抽查规则编辑、暂停、启动、删除与省预置规则删除保护
            builtin_rule = next(r for r in aud["provincial_rules"] if r["is_builtin"])
            self.assertEqual(prov_client.delete(f"/api/audit-rules/{builtin_rule['id']}").status_code, 400)

            created = prov_client.post(
                "/api/audit-rules",
                json={
                    "rule_name": "测试可编辑删除规则",
                    "category": "儿科安全",
                    "severity": "警示",
                    "target_drug_keyword": "布洛芬",
                    "target_age_group": "儿童",
                    "condition_desc": "测试自定义规则编辑与删除闭环",
                    "action_advice": "核对剂量与间隔",
                },
            )
            self.assertEqual(created.status_code, 201)
            new_rule_id = created.json()["item"]["id"]

            aud_with_custom = prov_client.get("/api/prescription-audit?scope=hubei&month=2026-11").json()
            self.assertGreater(len(aud_with_custom["flagged_prescriptions"]), 25)

            edited = prov_client.patch(
                f"/api/audit-rules/{new_rule_id}",
                json={
                    "rule_name": "测试已编辑规则名称",
                    "severity": "重度",
                    "target_drug_keyword": "布洛芬",
                    "condition_desc": "已更新的规则口径说明",
                },
            )
            self.assertEqual(edited.status_code, 200)
            self.assertEqual(edited.json()["item"]["rule_name"], "测试已编辑规则名称")
            self.assertEqual(edited.json()["item"]["severity"], "重度")

            paused = prov_client.patch(f"/api/audit-rules/{new_rule_id}", json={"enabled": False})
            self.assertEqual(paused.status_code, 200)
            self.assertFalse(paused.json()["item"]["enabled"])

            resumed = prov_client.patch(f"/api/audit-rules/{new_rule_id}", json={"enabled": True})
            self.assertEqual(resumed.status_code, 200)
            self.assertTrue(resumed.json()["item"]["enabled"])

            self.assertEqual(city_client.delete(f"/api/audit-rules/{new_rule_id}").status_code, 403)
            deleted = prov_client.delete(f"/api/audit-rules/{new_rule_id}")
            self.assertEqual(deleted.status_code, 200)
            self.assertTrue(deleted.json()["ok"])

            # 4. 五大症候群监测规则动态调参、暂停、数据指纹联动与恢复默认
            syn_before = prov_client.get("/api/syndrome-warning?scope=hubei&month=2026-11").json()
            self.assertEqual(len(syn_before["monitoring_rules"]), 5)
            self.assertEqual(syn_before["syndromes"][0]["alert_level"], "red")
            fp_before = report_service.compute_data_fingerprint("hubei", "2026-11")

            self.assertEqual(
                city_client.patch("/api/syndrome-rules/respiratory_fever", json={"red_yoy_pct": 50.0}).status_code,
                403,
            )
            # 校验红牌必须大于橙牌
            self.assertEqual(
                prov_client.patch(
                    "/api/syndrome-rules/respiratory_fever",
                    json={"red_yoy_pct": 15.0, "amber_yoy_pct": 20.0},
                ).status_code,
                422,
            )

            # 把发热呼吸道红牌阈值提高至 55%/40%，实时从红色高预警降为橙色关注
            upd = prov_client.patch(
                "/api/syndrome-rules/respiratory_fever",
                json={
                    "red_yoy_pct": 55.0,
                    "red_mom_pct": 40.0,
                    "amber_yoy_pct": 18.0,
                    "amber_mom_pct": 15.0,
                    "sentinel_drugs": ["布洛芬混悬液", "阿奇霉素干混悬剂", "磷酸奥司他韦颗粒"],
                },
            )
            self.assertEqual(upd.status_code, 200)
            fp_after = report_service.compute_data_fingerprint("hubei", "2026-11")
            self.assertNotEqual(fp_before, fp_after)

            syn_after = prov_client.get("/api/syndrome-warning?scope=hubei&month=2026-11").json()
            resp_item = next(s for s in syn_after["syndromes"] if s["syndrome_code"] == "respiratory_fever")
            self.assertEqual(resp_item["alert_level"], "amber")
            self.assertIn("磷酸奥司他韦颗粒", resp_item["sentinel_drugs"])

            # 暂停腹泻症候群监测
            pause_syn = prov_client.patch("/api/syndrome-rules/diarrhea", json={"enabled": False})
            self.assertEqual(pause_syn.status_code, 200)
            syn_paused = prov_client.get("/api/syndrome-warning?scope=hubei&month=2026-11").json()
            diarrhea_item = next(s for s in syn_paused["syndromes"] if s["syndrome_code"] == "diarrhea")
            self.assertEqual(diarrhea_item["alert_level"], "paused")
            self.assertEqual(diarrhea_item["alert_label"], "已暂停监测")

            # 恢复省级默认规则
            reset_resp = prov_client.post("/api/syndrome-rules/reset")
            self.assertEqual(reset_resp.status_code, 200)
            syn_reset = prov_client.get("/api/syndrome-warning?scope=hubei&month=2026-11").json()
            self.assertEqual(syn_reset["syndromes"][0]["alert_level"], "red")

    def test_55_report_charts_engine_and_word_embedding(self):
        """验证 7 类报告主题图表确定性生成、单药不硬塞图、以及专题 Word 报告嵌入对应主题 300 DPI 插图。"""
        from pathlib import Path
        from tempfile import TemporaryDirectory
        import zipfile
        from backend import analytics, charts, redhead_docx

        for sk, tool in (
            ("syndrome-warning-report", "query_syndrome_warning"),
            ("essential-drug-report", "query_essential_drug_analysis"),
            ("delivery-performance-report", "query_delivery_performance"),
            ("catalog-governance-check", "query_catalog_governance"),
            ("prescription-audit-check", "query_prescription_audit_sample"),
            ("usage-anomaly-report", "query_usage_anomaly"),
            ("restock-dispatch", "query_supply_shortage"),
        ):
            specs = charts.build_report_charts("hubei", "2026-11", skill=sk, tools_used=[tool])
            self.assertGreaterEqual(len(specs), 2, msg=sk)

        self.assertEqual(
            charts.build_report_charts("hubei", "2026-11", tools_used=["lookup_drug_monograph"], question="查询布洛芬说明书"),
            [],
        )

        # 验证基本药物专题导出 Word 嵌入的是 3 张基药主题 300 DPI 图表
        facts = analytics.build_monthly_facts("hubei", "2026-11")
        ess_charts = charts.build_report_charts(
            "hubei",
            "2026-11",
            skill="essential-drug-report",
            tools_used=["query_essential_drug_analysis"],
            facts=facts,
        )
        self.assertEqual(len(ess_charts), 3)
        with TemporaryDirectory() as tmp:
            out_docx = Path(tmp) / "ess_topic.docx"
            redhead_docx.render_redhead_docx(
                out_docx,
                facts,
                {
                    "title": "2026年11月基本药物分析报告",
                    "question": "生成全省 2026-11 基本药物配备使用报告",
                    "answer": "## 核心结论\n全省基药配备率 68.4%，数量占比 72.6%。",
                    "tools_used": ["query_essential_drug_analysis"],
                    "report_charts": ess_charts,
                },
                template_type="plain_report",
            )
            self.assertTrue(out_docx.is_file())
            with zipfile.ZipFile(out_docx) as zf:
                media_pngs = [n for n in zf.namelist() if n.startswith("word/media/") and n.endswith(".png")]
                doc_xml = zf.read("word/document.xml").decode("utf-8", errors="ignore")
            self.assertEqual(len(media_pngs), 3)
            self.assertIn("各医疗机构基药配备率与数量占比对标", doc_xml)
            self.assertIn("高金额非基本药物使用 Top 5", doc_xml)

    def test_56_hubei_batch1_43_drug_audit_rules_and_monitored_hits(self):
        """验证《湖北省医疗机构自定义审方规则库（第一批）》43种药品257条细则完整性、实时命中、编辑启停、MCP检索与基线零回归。"""
        from backend import agent_app, dsh_agent, hubei_audit_rules_batch1, mcp_server

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(agent_app.app) as client:
            self.assertEqual(client.post("/api/session", json={"scope": "hubei"}).status_code, 200)

            # 1. 全量规则接口：仅保留《第一批》43种药品 257条细则（已清理早期模拟规则）
            rules_resp = client.get("/api/audit-rules").json()
            items = rules_resp["items"]
            self.assertEqual(len(items), 257)
            self.assertEqual(len([r for r in items if r["rule_batch"] == "grassroots_demo"]), 0)
            self.assertEqual(rules_resp["doc_meta"]["drug_count"], 43)
            self.assertIn("不替代药师处方审核主体责任", rules_resp["doc_meta"]["disclaimer"])
            self.assertIn("须由医师修改处方后方可通过", rules_resp["doc_meta"]["popup_setting_note"])

            b1_items = [r for r in items if r["rule_batch"] == "batch1_monitored"]
            self.assertEqual(len(b1_items), 257)
            b1_seqs = sorted({r["drug_seq"] for r in b1_items})
            self.assertEqual(b1_seqs, list(range(1, 44)))
            self.assertEqual(
                {r["drug_seq"]: r["drug_generic_name"] for r in b1_items}[1],
                "依达拉奉",
            )
            self.assertEqual(
                {r["drug_seq"]: r["drug_generic_name"] for r in b1_items}[31],
                "棓丙酯",
            )
            self.assertEqual(
                {r["drug_seq"]: r["drug_generic_name"] for r in b1_items}[43],
                "地佐辛",
            )
            self.assertEqual(
                set(hubei_audit_rules_batch1.OFFICIAL_RULE_TYPES),
                {r["category"] for r in b1_items},
            )
            self.assertTrue(all(r["popup_type"] in ("拦截", "拦截/警示", "警示") for r in b1_items))
            self.assertTrue(all(bool(r["reference_basis"].strip()) for r in b1_items))

            # 2. 按批次、药品、弹框类型筛选
            om_resp = client.get("/api/audit-rules?batch=batch1_monitored&drug=奥美拉唑").json()
            self.assertEqual(len(om_resp["items"]), 14)
            ic_resp = client.get("/api/audit-rules?batch=batch1_monitored&popup_type=拦截").json()
            self.assertEqual(len(ic_resp["items"]), 27)

            # 3. 处方双轨抽查：10条第一批代表规则全部实时命中（含盐基归一化命中头孢哌酮钠舒巴坦钠），暂停后立即清零
            aud = client.get("/api/prescription-audit?scope=hubei&month=2026-11").json()
            self.assertEqual(aud["summary"]["batch1_drug_count"], 43)
            self.assertEqual(aud["summary"]["batch1_rule_count"], 257)
            hit_map = {r["rule_code"]: r["hit_count"] for r in aud["provincial_rules"] if r["hit_count"] > 0}
            for code in (
                "HB1-01-03",
                "HB1-01-06",
                "HB1-10-03",
                "HB1-12-03",
                "HB1-18-03",
                "HB1-20-01",
                "HB1-20-05",
                "HB1-27-03",
                "HB1-42-01",
                "HB1-43-03",
            ):
                self.assertGreater(hit_map.get(code, 0), 0, msg=f"预期第一批规则 {code} 命中")

            # 省预置第一批规则不可删除，但支持暂停/启动与编辑长文本提示内容及弹框类型
            self.assertEqual(client.delete("/api/audit-rules/RULE-HB1-01-03").status_code, 400)
            paused = client.patch("/api/audit-rules/RULE-HB1-01-03", json={"enabled": False})
            self.assertEqual(paused.status_code, 200)
            aud_paused = client.get("/api/prescription-audit?scope=hubei&month=2026-11").json()
            r_paused = next(r for r in aud_paused["provincial_rules"] if r["id"] == "RULE-HB1-01-03")
            self.assertFalse(r_paused["enabled"])
            self.assertEqual(r_paused["hit_count"], 0)

            long_desc = "①" + ("重点监控合理用药长文本审方口径核对说明；" * 25)
            edited = client.patch(
                "/api/audit-rules/RULE-HB1-20-01",
                json={
                    "popup_type": "拦截/警示",
                    "condition_desc": long_desc,
                    "reference_basis": "说明书；《质子泵抑制剂临床应用指导原则》（2020年）",
                },
            )
            self.assertEqual(edited.status_code, 200)
            self.assertEqual(edited.json()["item"]["popup_type"], "拦截/警示")
            self.assertEqual(edited.json()["item"]["severity"], "重度")
            self.assertEqual(edited.json()["item"]["condition_desc"], long_desc)

            # 4. 智能体 MCP 工具检索与公开来源清洗
            orig_scope = mcp_server.SCOPE
            try:
                mcp_server.SCOPE = "hubei"
                q_rules = mcp_server.query_provincial_audit_rules(drug_keyword="地佐辛")
                self.assertEqual(q_rules["matched_count"], 4)
                self.assertTrue(any(it["category"] == "特殊药品处方量" for it in q_rules["items"]))

                q_sample = mcp_server.query_prescription_audit_sample(month="2026-11")
                self.assertLessEqual(len(q_sample["provincial_rules"]), 25)
                self.assertEqual(q_sample["provincial_rules_overview"]["batch1_drug_count"], 43)

                m_dez = mcp_server.lookup_drug_monograph(keyword="地佐辛")
                self.assertTrue(m_dez["found"])
                self.assertEqual(m_dez["std_drug_id"], "YP-2008")
                self.assertEqual(len(m_dez["provincial_audit_rules"]), 4)

                m_pir = mcp_server.lookup_drug_monograph(keyword="吡拉西坦")
                self.assertTrue(m_pir["found"])
                self.assertEqual(len(m_pir["provincial_audit_rules"]), 9)
            finally:
                mcp_server.SCOPE = orig_scope

            cleaned = dsh_agent.sanitize_public_text(
                "依据 `mcp__pharmacy__query_provincial_audit_rules` 与 `monitored_audit_prescriptions` 核查。"
            )
            self.assertNotIn("query_provincial_audit_rules", cleaned)
            self.assertNotIn("monitored_audit_prescriptions", cleaned)
            self.assertIn("湖北省医疗机构自定义审方规则库（第一批）", cleaned)

            # 5. 重点监控抽查品规与抽查样本严格隔离，不污染门急诊月度基线、基础目录和目录治理表
            facts = analytics.build_monthly_facts("hubei")
            with db.get_conn() as conn:
                outp_nov_pres = conn.execute(
                    "SELECT COUNT(DISTINCT pres_no) FROM outp_pres_detail_clean WHERE pres_date BETWEEN '2026-11-01' AND '2026-11-28'"
                ).fetchone()[0]
                mon_nov_pres = conn.execute(
                    "SELECT COUNT(DISTINCT pres_no) FROM monitored_audit_prescriptions WHERE pres_date BETWEEN '2026-11-01' AND '2026-11-28'"
                ).fetchone()[0]
            self.assertEqual(mon_nov_pres, 16)
            self.assertEqual(facts["prescription_demand"]["total_pres_count"], outp_nov_pres)
            self.assertEqual(aud["summary"]["sampled_prescriptions"], outp_nov_pres + mon_nov_pres)

            gov = client.get("/api/catalog-governance?scope=hubei").json()
            self.assertFalse(any(str(it["std_drug_id"]).startswith("YP-20") for it in gov["items"]))
            active_drugs = analytics.list_drugs()
            self.assertFalse(any(str(d["std_drug_id"]).startswith("YP-20") for d in active_drugs))

    def test_57_syndrome_indication_drugs_and_diagnosis_crosscheck(self):
        """验证退烧药/抗病毒药/止泻药全库贯通、痛风药已剔除驱动排行、基层诊断偏离辅助核验与专题图表。"""
        from pathlib import Path
        from tempfile import TemporaryDirectory
        import zipfile
        from backend import agent_app, charts, redhead_docx

        with TestClient(agent_app.app) as client:
            self.assertEqual(client.post("/api/session", json={"scope": "hubei"}).status_code, 200)

            # 1. 三种新增标准哨点药具备完整 37 字段说明书与实拍药盒图
            for did, expected_name, expected_license in (
                ("YP-1020", "磷酸奥司他韦颗粒", "国药准字H20080763"),
                ("YP-1021", "蒙脱石散", "国药准字H20000690"),
                ("YP-1022", "口服补液盐散(Ⅲ)", "国药准字H20090205"),
            ):
                detail = analytics.get_monograph_detail(did)
                self.assertIsNotNone(detail)
                self.assertEqual(detail["master"]["common_name"], expected_name)
                self.assertEqual(detail["master"]["license_info"], expected_license)
                self.assertTrue(detail["master"]["image_url"].startswith("/drugs/"))
                self.assertEqual(len(detail["fields_37"]), 37)

            # 2. 五大症候群接口返回退烧药/抗病毒药/止泻药三类适应症异动与基层诊断核验
            syn = client.get("/api/syndrome-warning?scope=hubei&month=2026-11").json()
            groups = {g["group_code"]: g for g in syn["indication_groups"]}
            self.assertEqual(set(groups.keys()), {"antipyretic", "antiviral", "antidiarrheal"})
            self.assertGreater(groups["antiviral"]["yoy_pct"], 35.0)
            self.assertGreater(groups["antipyretic"]["yoy_pct"], 35.0)
            self.assertGreater(groups["antidiarrheal"]["yoy_pct"], 18.0)

            dc = syn["diagnosis_crosscheck"]
            self.assertGreater(dc["grassroots_vague_pct"], dc["lead_vague_pct"] + 15.0)
            self.assertEqual(len(dc["by_group"]), 3)
            for grp in syn["indication_groups"]:
                self.assertGreater(
                    grp["diagnosis_check"]["grassroots_vague_pct"],
                    grp["diagnosis_check"]["lead_vague_pct"],
                )

            # 3. 驱动品规仅含症候群适应症相关药，彻底剔除痛风/慢病无关药，且完整覆盖三类核心适应症药
            driver_ids = {d["std_drug_id"] for d in syn["top_driver_drugs"]}
            self.assertNotIn("YP-1016", driver_ids)
            self.assertNotIn("YP-1011", driver_ids)
            self.assertNotIn("YP-1014", driver_ids)
            for must_id in ("YP-1020", "YP-1001", "YP-1021", "YP-1022"):
                self.assertIn(must_id, driver_ids)

            # 4. 症候群专题图表含 3 张（含重点适应症与基层诊断核验图）并可无误嵌入 Word
            syn_charts = charts.build_report_charts(
                "hubei",
                "2026-11",
                skill="syndrome-warning-report",
                tools_used=["query_syndrome_warning"],
            )
            self.assertEqual(len(syn_charts), 3)
            self.assertIn("syndrome_indication_bar", [c["id"] for c in syn_charts])
            facts = analytics.build_monthly_facts("hubei", "2026-11")
            with TemporaryDirectory() as tmp:
                out_docx = Path(tmp) / "syn_topic.docx"
                redhead_docx.render_redhead_docx(
                    out_docx,
                    facts,
                    {
                        "title": "2026年11月五大症候群预警报告",
                        "question": "生成全省 2026-11 五大症候群预警报告",
                        "answer": "## 一、总体结论\n退烧药与抗病毒药触发红色高预警，止泻药触发橙色关注。",
                        "tools_used": ["query_syndrome_warning"],
                        "report_charts": syn_charts,
                    },
                    template_type="plain_report",
                )
                with zipfile.ZipFile(out_docx) as zf:
                    media_pngs = [n for n in zf.namelist() if n.startswith("word/media/") and n.endswith(".png")]
                self.assertEqual(len(media_pngs), 3)

    def test_58_inline_report_charts_section_placement(self):
        """验证报告图表不再堆在文末，而是按章节内容语义精准内联到对应正文与表格下方（含流式 SSE charts 事件、多主题组合与 Word 同源顺序）。"""
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        import zipfile
        from backend import agent_app, charts, redhead_docx

        # 1. 验证交付、用量、缺药、处方需求及月报技能均具备完整图表规格与锚点
        for sk, tool, min_cnt in (
            ("delivery-performance-report", "query_delivery_performance", 3),
            ("usage-anomaly-report", "query_usage_anomaly", 3),
            ("monthly-redhead-report", "get_locked_monthly_facts", 4),
            ("adhoc-topic-report", "query_prescription_demand", 3),
            ("adhoc-topic-report", "query_supply_shortage", 2),
        ):
            specs = charts.build_report_charts("hubei", "2026-11", skill=sk, tools_used=[tool])
            self.assertGreaterEqual(len(specs), min_cnt, msg=f"{sk}/{tool}")
            for sp in specs:
                self.assertIn("anchor", sp)
                self.assertTrue(sp["anchor"].get("heading_keywords"))

        # 2. 验证五大症候群、基本药物、供应商监测报告在 Word 中按对应章节紧贴正文内联嵌图（不再出现「二、可视化数据图表」）
        facts = analytics.build_monthly_facts("hubei", "2026-11")
        cases = [
            (
                "essential-drug-report",
                "query_essential_drug_analysis",
                "\n".join(
                    [
                        "# 湖北省基本药物分析报告",
                        "## 一、基本药物配备与使用总体概况",
                        "整体基药配备率 68.4%，数量占比 72.6%。",
                        "## 二、分医疗机构基本药物达标考核表",
                        "| 医疗机构 | 配备率 |",
                        "|---|---|",
                        "| 通城县人民医院 | 68.4% |",
                        "## 三、分药理大类基药使用结构与近三月走势",
                        "近三月走势稳中有变。",
                        "## 四、非基本药物高额/高频使用清单",
                        "| 药品 | 金额 |",
                        "|---|---|",
                        "| 小儿豉翘清热颗粒 | 12050.5 |",
                        "## 五、基本药物优先配备与合理使用改进建议",
                        "1. 建议优化中成药基药目录。",
                    ]
                ),
                [
                    "一、基本药物配备与使用总体概况",
                    "二、分医疗机构基本药物达标考核表",
                    "图 1　各医疗机构基药配备率与数量占比对标",
                    "三、分药理大类基药使用结构与近三月走势",
                    "图 2　近三月基本药物使用占比走势",
                    "四、非基本药物高额/高频使用清单",
                    "图 3　高金额非基本药物使用 Top 5",
                    "五、基本药物优先配备与合理使用改进建议",
                ],
            ),
            (
                "syndrome-warning-report",
                "query_syndrome_warning",
                "\n".join(
                    [
                        "# 五大症候群预警报告",
                        "## 一、五大症候群总体预警结论与监测口径",
                        "本期发热呼吸道与腹泻触发预警。",
                        "## 二、五大症候群监测与分级预警总表",
                        "| 症候群名称 | 预警等级 |",
                        "|---|---|",
                        "| 发热呼吸道 | 红牌高预警 |",
                        "## 三、重点适应症用药异动（退烧 / 抗病毒 / 止泻）与基层诊断辅助核验",
                        "退烧药、抗病毒药同比大幅攀升，基层笼统诊断偏高。",
                        "## 四、区域分化与近三月走势预测",
                        "2026-09 至 2026-11 呈季节性抬升。",
                        "## 五、分层防控提示与保供处置建议",
                        "1. 提前备药。",
                    ]
                ),
                [
                    "二、五大症候群监测与分级预警总表",
                    "图 1　五大症候群哨点用药同比增速",
                    "三、重点适应症用药异动（退烧 / 抗病毒 / 止泻）与基层诊断辅助核验",
                    "图 2　重点适应症用药（退烧 / 抗病毒 / 止泻）异动与基层诊断核验",
                    "四、区域分化与近三月走势预测",
                    "图 3　近三月哨点用药走势与下月推演",
                    "五、分层防控提示与保供处置建议",
                ],
            ),
        ]

        with TemporaryDirectory() as tmp:
            for idx, (sk, tool, md_body, ordered_markers) in enumerate(cases):
                specs = charts.build_report_charts("hubei", "2026-11", skill=sk, tools_used=[tool], facts=facts)
                out_docx = Path(tmp) / f"inline_{idx}.docx"
                redhead_docx.render_redhead_docx(
                    out_docx,
                    facts,
                    {
                        "title": f"内联图表测试-{sk}",
                        "question": f"生成 {sk}",
                        "answer": md_body,
                        "tools_used": [tool],
                        "report_charts": specs,
                    },
                    template_type="plain_report",
                )
                with zipfile.ZipFile(out_docx) as zf:
                    xml = zf.read("word/document.xml").decode("utf-8", errors="ignore")
                self.assertNotIn("可视化数据图表", xml)
                positions = [xml.find(m) for m in ordered_markers]
                self.assertTrue(all(p > 0 for p in positions), msg=f"{sk}: {list(zip(ordered_markers, positions))}")
                self.assertEqual(positions, sorted(positions), msg=f"{sk} 章节与插图顺序错位: {positions}")

        # 3. 验证 SSE 流式接口会在工具回执后提前推送 event: charts，确保长报告流式生成中即可逐节插图
        def fake_chat_runner(scope, question, *, skill_hint="adhoc-topic-report", month="2026-11", on_event=None, **kwargs):
            if on_event:
                on_event(
                    {
                        "type": "tool_result",
                        "tool": "query_essential_drug_analysis",
                        "label": "分析国家基本药物配备率与使用占比",
                        "summary": "已读取基药监测数据",
                        "args": {"month": month},
                    }
                )
                on_event({"type": "token", "text": "## 二、分医疗机构基本药物达标考核表\n已完成核查。\n## 五、改进建议\n继续巩固。"})
            return {
                "question": question,
                "skill": "essential-drug-report",
                "skills": ["essential-drug-report"],
                "answer": "## 二、分医疗机构基本药物达标考核表\n已完成核查。\n## 五、改进建议\n继续巩固。",
                "tools_used": ["query_essential_drug_analysis"],
                "trace_steps": [],
                "monograph_citations": [],
                "model": "deepseek-flash",
                "reasoning_effort": "off",
                "scope": scope,
                "scope_name": "湖北省卫生健康委员会（试点监测）",
                "month": month,
                "_facts": analytics.build_monthly_facts(scope, month),
            }

        with TestClient(agent_app.app) as client:
            client.post("/api/session", json={"scope": "hubei"})
            with patch.object(main, "run_workbuddy_chat", side_effect=fake_chat_runner):
                resp = client.post(
                    "/api/agent/chat/stream",
                    json={
                        "scope": "hubei",
                        "month": "2026-11",
                        "skill_hint": "essential-drug-report",
                        "skill_hints": ["essential-drug-report"],
                        "question": "生成全省基药分析报告",
                        "bypass_cache": True,
                    },
                )
            self.assertEqual(resp.status_code, 200)
            self.assertIn("event: charts\n", resp.text)
            self.assertIn("essential_hosp_compare", resp.text)
            self.assertIn("event: done\n", resp.text)

    def test_59_patient_shortage_submitted_at_and_cross_day_ordering(self):
        """验证小程序提交缺药单记录真实 submitted_at、跨天倒序不错位，且仍计入 2026-11 月度统计。"""
        from datetime import datetime as real_datetime
        from unittest.mock import patch

        self.addCleanup(seed_data.seed_all, force_reset=True)

        class _FixedDatetime(real_datetime):
            current = real_datetime(2026, 12, 1, 22, 29, 12)

            @classmethod
            def now(cls, tz=None):
                return cls.current

        before_nov = analytics.build_monthly_facts("tc_lead", "2026-11")["shortage_kpi"]["registered"]
        with TestClient(main.app) as patient, TestClient(main.app) as staff:
            with patch.object(analytics, "datetime", _FixedDatetime):
                _FixedDatetime.current = real_datetime(2026, 12, 1, 22, 29, 12)
                older = patient.post(
                    "/api/miniapp/shortages",
                    json={
                        "std_org_id": "tc_lead",
                        "std_drug_id": "YP-1001",
                        "patient_alias": "昨日患者",
                        "contact_phone": "13800000001",
                        "age_group": "儿童",
                        "expected_date": "2026-12-10",
                    },
                )
                self.assertEqual(older.status_code, 201)
                older_item = older.json()["item"]

                _FixedDatetime.current = real_datetime(2026, 12, 2, 9, 15, 0)
                newer = patient.post(
                    "/api/miniapp/shortages",
                    json={
                        "std_org_id": "tc_lead",
                        "std_drug_id": "YP-1004",
                        "patient_alias": "今日患者",
                        "contact_phone": "13800000002",
                        "age_group": "儿童",
                        "expected_date": "2026-12-10",
                    },
                )
                self.assertEqual(newer.status_code, 201)
                newer_item = newer.json()["item"]

            self.assertEqual(older_item["submitted_at"], "2026-12-01 22:29:12")
            self.assertEqual(older_item["created_at"], f"{config.SNAPSHOT_DATE} 22:29:12")
            self.assertEqual(newer_item["submitted_at"], "2026-12-02 09:15:00")
            self.assertEqual(newer_item["created_at"], f"{config.SNAPSHOT_DATE} 09:15:00")

            # 小程序办理进度：今日 09:15 排在昨日 22:29 之前
            receipts = patient.get("/api/miniapp/shortages?org_id=tc_lead").json()["items"]
            self.assertEqual([r["id"] for r in receipts[:2]], [newer_item["id"], older_item["id"]])
            self.assertEqual(receipts[0]["submitted_at"], "2026-12-02 09:15:00")

            # 医院端 2026-11 列表：实时纳入两单，且今日 09:15 排在昨日 22:29 之前
            staff.post("/api/session", json={"scope": "tc_lead"}).raise_for_status()
            hosp_items = staff.get("/api/shortages?scope=tc_lead&month=2026-11").json()["items"]
            self.assertEqual([r["id"] for r in hosp_items[:2]], [newer_item["id"], older_item["id"]])
            self.assertEqual(hosp_items[0]["submitted_at"], "2026-12-02 09:15:00")
            seed_items = [r for r in hosp_items if not r["id"].startswith("PR-LIVE-")]
            self.assertTrue(seed_items and all(r["submitted_at"] == "" for r in seed_items))

        # 卫健委 2026-11 月度统计实时 +2
        after_nov = analytics.build_monthly_facts("tc_lead", "2026-11")["shortage_kpi"]["registered"]
        self.assertEqual(after_nov, before_nov + 2)

    def test_60_patient_shortage_without_age_group(self):
        """验证小程序不传用药人群（age_group）时正常提交、支持幂等重试且不污染人群统计。"""
        from uuid import uuid4
        from backend import shortage_app

        self.addCleanup(seed_data.seed_all, force_reset=True)
        before_kpi = analytics.build_monthly_facts("tc_lead", "2026-11")["shortage_kpi"]
        req_uuid = str(uuid4())
        payload = {
            "std_org_id": "tc_lead",
            "std_drug_id": "YP-1001",
            "patient_alias": "刘雨",
            "contact_phone": "18625755303",
            "source_channel": "搜索选药",
            "requested_qty": 1,
            "expected_date": "2026-12-24",
            "client_request_id": req_uuid,
        }
        with TestClient(main.app) as patient, TestClient(main.app) as staff, TestClient(shortage_app.app) as split_patient:
            first = patient.post("/api/miniapp/shortages", json=payload)
            self.assertEqual(first.status_code, 201)
            created_id = first.json()["item"]["id"]

            # 独立缺药服务（8916）同样支持省略 age_group 提交
            split_res = split_patient.post(
                "/api/miniapp/shortages",
                json={
                    "std_org_id": "tc_lead",
                    "std_drug_id": "YP-1003",
                    "patient_alias": "李老师",
                    "contact_phone": "18733222222",
                    "source_channel": "搜索选药",
                    "requested_qty": 1,
                    "expected_date": "2026-12-17",
                    "client_request_id": str(uuid4()),
                },
            )
            self.assertEqual(split_res.status_code, 201)

            # 相同 client_request_id 重试应幂等返回原单，不误报 422
            retry = patient.post("/api/miniapp/shortages", json=payload)
            self.assertEqual(retry.status_code, 201)
            self.assertEqual(retry.json()["item"]["id"], created_id)

            # 非法 age_group 值仍应被 422 拦截
            invalid = patient.post("/api/miniapp/shortages", json={**payload, "client_request_id": str(uuid4()), "age_group": "未知"})
            self.assertEqual(invalid.status_code, 422)

            staff.post("/api/session", json={"scope": "tc_lead"}).raise_for_status()
            hosp_items = staff.get("/api/shortages?scope=tc_lead&month=2026-11").json()["items"]
            created_row = next(r for r in hosp_items if r["id"] == created_id)
            self.assertEqual(created_row["age_group"], "")

        after_kpi = analytics.build_monthly_facts("tc_lead", "2026-11")["shortage_kpi"]
        self.assertEqual(after_kpi["registered"], before_kpi["registered"] + 2)
        self.assertEqual(after_kpi["pediatric_requests"], before_kpi["pediatric_requests"])
        self.assertEqual(after_kpi["elderly_requests"], before_kpi["elderly_requests"])
        matching = analytics.get_surplus_matching("tc_lead")
        for m in matching["matches"]:
            self.assertNotIn("", m.get("receiver_age_groups", []))

    def test_61_syndrome_by_region_map_and_drug_detail(self):
        with TestClient(main.app) as client:
            client.post("/api/session", json={"scope": "hubei"}).raise_for_status()
            res = client.get("/api/syndrome-warning?scope=hubei&month=2026-11")
            self.assertEqual(res.status_code, 200)
            payload = res.json()
            by_region_map = payload.get("by_region_by_syndrome") or {}
            for code in (
                "respiratory_fever",
                "diarrhea",
                "fever_rash",
                "fever_hemorrhage",
                "encephalitis_meningitis",
            ):
                self.assertIn(code, by_region_map)
                self.assertTrue(len(by_region_map[code]) > 0)

            drug_res = client.get("/api/syndrome-drug-detail?std_drug_id=YP-1001&scope=hubei&month=2026-11")
            self.assertEqual(drug_res.status_code, 200)
            drug_data = drug_res.json()
            self.assertEqual(drug_data["drug"]["std_drug_id"], "YP-1001")
            self.assertEqual(drug_data["drug"]["common_name"], "布洛芬混悬液")
            self.assertGreater(drug_data["summary"]["current_qty"], 0)
            self.assertTrue(len(drug_data["monthly_series"]) >= 2)
            self.assertTrue(len(drug_data["by_hospital"]) > 0)
            self.assertTrue(len(drug_data["top_diagnoses"]) > 0)

            missing = client.get("/api/syndrome-drug-detail?std_drug_id=YP-NOT-EXIST&scope=hubei&month=2026-11")
            self.assertEqual(missing.status_code, 404)

        from backend import agent_app

        with TestClient(agent_app.app) as agent_client:
            agent_client.post("/api/session", json={"scope": "hubei"}).raise_for_status()
            split_res = agent_client.get("/api/syndrome-drug-detail?std_drug_id=YP-1002&scope=hubei&month=2026-11")
            self.assertEqual(split_res.status_code, 200)
            self.assertEqual(split_res.json()["drug"]["std_drug_id"], "YP-1002")

    def test_62_admin_portal_password_auth_and_logout(self):
        """验证运营后台必须使用 admin/admin123456 账号密码登录、登出立即失效，且与缺药服务保持 404 隔离。"""
        from backend import agent_app, shortage_app

        self.addCleanup(seed_data.seed_all, force_reset=True)
        wrong_pwd = "wrong-pass-999"
        right_pwd = "".join(["admin", "123456"])

        with TestClient(shortage_app.app) as s_client:
            self.assertEqual(
                s_client.post("/api/admin/auth/login", json={"username": "admin", "password": right_pwd}).status_code,
                404,
            )

        with TestClient(agent_app.app) as client:
            client.post("/api/session", json={"scope": "hubei"}).raise_for_status()
            boot_before = client.get("/api/bootstrap").json()
            self.assertFalse(boot_before["admin_authenticated"])
            self.assertEqual(boot_before["admin_username"], "")
            self.assertEqual(client.get("/api/admin/auth/status").json(), {"authenticated": False, "username": ""})
            self.assertEqual(client.get("/api/admin/overview").status_code, 401)
            self.assertEqual(client.get("/api/admin/accounts").status_code, 401)

            # 错误密码与错误账号均返回 401 且不回显密码
            bad_pwd = client.post("/api/admin/auth/login", json={"username": "admin", "password": wrong_pwd})
            self.assertEqual(bad_pwd.status_code, 401)
            self.assertNotIn(wrong_pwd, bad_pwd.text)

            bad_user = client.post("/api/admin/auth/login", json={"username": "root", "password": right_pwd})
            self.assertEqual(bad_user.status_code, 401)
            self.assertNotIn(right_pwd, bad_user.text)

            # 正确账号密码登录成功，解锁运营后台接口
            ok = client.post("/api/admin/auth/login", json={"username": "admin", "password": right_pwd})
            self.assertEqual(ok.status_code, 200)
            body = ok.json()
            self.assertTrue(body["authenticated"])
            self.assertEqual(body["username"], "admin")
            self.assertNotIn(right_pwd, ok.text)

            boot_after = client.get("/api/bootstrap").json()
            self.assertTrue(boot_after["admin_authenticated"])
            self.assertEqual(boot_after["admin_username"], "admin")
            self.assertEqual(client.get("/api/admin/overview").status_code, 200)
            self.assertEqual(client.get("/api/admin/accounts").status_code, 200)

            # 审计日志中绝不泄露任何明文密码
            logs_res = client.get("/api/admin/audit-logs?category=account")
            self.assertEqual(logs_res.status_code, 200)
            self.assertNotIn(wrong_pwd, logs_res.text)
            self.assertNotIn(right_pwd, logs_res.text)

            # 退出登录后立即失效
            out = client.post("/api/admin/auth/logout")
            self.assertEqual(out.status_code, 200)
            self.assertFalse(out.json()["authenticated"])
            self.assertFalse(client.get("/api/bootstrap").json()["admin_authenticated"])
            self.assertEqual(client.get("/api/admin/overview").status_code, 401)

    def test_63_miniapp_evidence_pickup_timeline_and_stage_simulation(self):
        """验证小程序患者凭证上传、取药方式、5节点流程时间轴、右侧状态回传模拟与会话隔离。"""
        import base64
        from uuid import uuid4

        from backend import agent_app, shortage_app

        self.addCleanup(seed_data.seed_all, force_reset=True)
        # 1x1 合法 PNG 像素字节
        tiny_png = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        )

        with TestClient(agent_app.app) as a_client:
            self.assertEqual(a_client.get("/api/miniapp/evidence/demo/rx").status_code, 404)
            self.assertEqual(
                a_client.post("/api/miniapp/shortages/PR-1/simulate-stage", json={"stage": "ready_notify"}).status_code,
                404,
            )

        with TestClient(shortage_app.app) as patient_a, TestClient(shortage_app.app) as patient_b:
            # 1. 演示凭证 SVG 可直接预览
            for kind in ("rx", "diagnosis", "record"):
                demo_res = patient_a.get(f"/api/miniapp/evidence/demo/{kind}")
                self.assertEqual(demo_res.status_code, 200)
                self.assertIn("image/svg+xml", demo_res.headers.get("content-type", ""))

            # 2. 患者 A 上传凭证图片，患者 A 可访问、患者 B 被 403 拦截
            up = patient_a.post(
                "/api/miniapp/evidence",
                files={"file": ("rx_photo.png", tiny_png, "image/png")},
                data={"kind": "处方单"},
            )
            self.assertEqual(up.status_code, 201)
            ev = up.json()["item"]
            self.assertTrue(ev["id"].endswith(".png"))
            self.assertEqual(ev["kind"], "处方单")
            self.assertEqual(patient_a.get(ev["url"]).status_code, 200)
            self.assertEqual(patient_b.get(ev["url"]).status_code, 403)

            # 3. 患者 A 提交缺药登记（邮寄上门 + 凭证 + 取药地址）
            phone = "13800138999"
            created = patient_a.post(
                "/api/miniapp/shortages",
                json={
                    "std_org_id": "tc_ms",
                    "std_drug_id": "YP-1004",
                    "patient_alias": "陈先生",
                    "age_group": "儿童",
                    "source_channel": "拍处方解析",
                    "requested_qty": 2,
                    "expected_date": "2026-12-06",
                    "contact_phone": phone,
                    "pickup_method": "邮寄上门",
                    "delivery_address": "湖北省咸宁市通城县麦市镇健康路88号",
                    "evidence_files": [ev],
                    "client_request_id": str(uuid4()),
                },
            )
            self.assertEqual(created.status_code, 201)
            item = created.json()["item"]
            req_id = item["id"]
            self.assertEqual(item["pickup_method"], "邮寄上门")
            self.assertEqual(item["delivery_address"], "湖北省咸宁市通城县麦市镇健康路88号")
            self.assertEqual(len(item["evidence_files"]), 1)
            self.assertEqual(item["workflow_stage"], "submitted")
            self.assertEqual(len(item["workflow_timeline"]), 5)
            # 隐私边界：患者回执绝不回显手机号或院内库存
            self.assertNotIn(phone, created.text)
            self.assertNotIn("current_stock", item)

            # 4. 患者 B 越权模拟推进患者 A 的单据 -> 403/404 拦截
            blocked = patient_b.post(
                f"/api/miniapp/shortages/{req_id}/simulate-stage",
                json={"stage": "lead_approved_transfer"},
            )
            self.assertIn(blocked.status_code, (403, 404))

            # 5. 患者 A 使用右侧状态回传模拟按钮顺序推进全流程闭环
            for stage, exp_status in (
                ("lead_approved_transfer", "处理中"),
                ("grassroots_in_stock", "处理中"),
                ("ready_notify", "已满足"),
            ):
                sim = patient_a.post(
                    f"/api/miniapp/shortages/{req_id}/simulate-stage",
                    json={"stage": stage},
                )
                self.assertEqual(sim.status_code, 200)
                updated = sim.json()["item"]
                self.assertEqual(updated["workflow_stage"], stage)
                self.assertEqual(updated["status"], exp_status)
                self.assertEqual(len(updated["workflow_timeline"]), 5)
                self.assertNotIn(phone, sim.text)

            # 6. 验证另一分支（临采采购 + 审核不通过）
            created_2 = patient_a.post(
                "/api/miniapp/shortages",
                json={
                    "std_org_id": "tc_lead",
                    "std_drug_id": "YP-1001",
                    "patient_alias": "王阿姨",
                    "source_channel": "搜索选药",
                    "requested_qty": 1,
                    "expected_date": "2026-12-06",
                    "contact_phone": "13911112222",
                    "pickup_method": "村卫生室取药",
                    "delivery_address": "麦市镇中心村卫生室",
                    "client_request_id": str(uuid4()),
                },
            )
            self.assertEqual(created_2.status_code, 201)
            req_id_2 = created_2.json()["item"]["id"]
            sim_procure = patient_a.post(
                f"/api/miniapp/shortages/{req_id_2}/simulate-stage",
                json={"stage": "lead_approved_procure"},
            )
            self.assertEqual(sim_procure.status_code, 200)
            self.assertEqual(sim_procure.json()["item"]["workflow_stage"], "lead_approved_procure")
            self.assertEqual(sim_procure.json()["item"]["status"], "处理中")
            self.assertIn("紧急采购", sim_procure.json()["item"]["resolution_note"])
            sim_reject = patient_a.post(
                f"/api/miniapp/shortages/{req_id_2}/simulate-stage",
                json={"stage": "rejected", "custom_note": "处方超期需重新开具"},
            )
            self.assertEqual(sim_reject.status_code, 200)
            self.assertEqual(sim_reject.json()["item"]["workflow_stage"], "rejected")
            self.assertEqual(sim_reject.json()["item"]["status"], "未解决")

    def test_64_catalog_syndrome_tags_and_provincial_audit_overview(self):
        """验证目录清洗疾病/症候群标签串联、处方抽查省级汇总口径与中立规则差异表述。"""
        from backend import agent_app

        with TestClient(agent_app.app) as client:
            client.post("/api/session", json={"scope": "hubei"}).raise_for_status()

            gov = client.get("/api/catalog-governance?scope=hubei").json()
            self.assertGreater(gov["summary"]["syndrome_tagged_count"], 0)
            self.assertGreater(len(gov["syndrome_tag_breakdown"]), 0)
            tagged_items = [it for it in gov["items"] if it.get("syndrome_tags")]
            self.assertGreater(len(tagged_items), 0)
            self.assertTrue(any(it.get("syndrome_code") == "respiratory_fever" for it in tagged_items))

            aud = client.get("/api/prescription-audit?scope=hubei&month=2026-11").json()
            sm = aud["summary"]
            self.assertGreater(sm["qualified_rate_pct"], 0)
            self.assertLessEqual(sm["qualified_rate_pct"], 100)
            self.assertGreater(sm["discrepancy_count"], 0)
            self.assertGreaterEqual(len(aud["by_city"]), 2)
            self.assertGreater(len(aud["by_issue_category"]), 0)
            self.assertGreater(len(aud["rule_discrepancies"]), 0)
            # 确认规则差异对外口径保持中立
            self.assertNotIn("基层审方缺陷", str(aud["rule_discrepancies"]))
            self.assertIn("区域初审放行", aud["rule_discrepancies"][0]["discrepancy_type"])

            disc_list = client.get(
                "/api/prescription-audit/prescriptions?scope=hubei&month=2026-11&track=discrepancy"
            ).json()
            self.assertGreater(len(disc_list["items"]), 0)
            self.assertTrue(all(it["is_rule_discrepancy"] for it in disc_list["items"]))

    def test_65_audit_rules_batch_import_xlsx_docx_csv_and_scope_guard(self):
        """验证省级审方规则文件批量导入（演示包、CSV、Word表格）的差异预览、确认入库与市州权限隔离。"""
        import io
        from docx import Document

        from backend import agent_app

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(agent_app.app) as prov_client, TestClient(agent_app.app) as city_client:
            prov_client.post("/api/session", json={"scope": "hubei"}).raise_for_status()
            city_client.post("/api/session", json={"scope": "CITY_4212"}).raise_for_status()

            # 1. 市州越权被 403 拦截
            self.assertEqual(
                city_client.post("/api/audit-rules/import/preview", data={"use_demo": "true"}).status_code,
                403,
            )
            self.assertEqual(
                city_client.post("/api/audit-rules/import/commit", json={"rows": []}).status_code,
                403,
            )

            # 2. 模板 CSV 下载正常
            tpl = prov_client.get("/api/audit-rules/import/sample?fmt=csv")
            self.assertEqual(tpl.status_code, 200)
            self.assertIn("规则名称", tpl.text)

            # 3. 演示文件（第二批增补规则）差异预览 + 确认入库
            before_count = prov_client.get("/api/prescription-audit?scope=hubei&month=2026-11").json()["summary"]["total_rules_count"]
            prev = prov_client.post("/api/audit-rules/import/preview", data={"use_demo": "true"})
            self.assertEqual(prev.status_code, 200)
            prev_body = prev.json()
            self.assertGreaterEqual(prev_body["new_count"], 2)
            self.assertGreaterEqual(prev_body["update_count"], 1)

            commit_rows = [it["rule"] for it in prev_body["items"] if it["action"] in ("new", "update")]
            commit = prov_client.post(
                "/api/audit-rules/import/commit",
                json={"source_name": prev_body["source_name"], "rows": commit_rows},
            )
            self.assertEqual(commit.status_code, 201)
            c_body = commit.json()
            self.assertEqual(c_body["inserted_count"], prev_body["new_count"])
            self.assertEqual(c_body["updated_count"], prev_body["update_count"])

            after_count = prov_client.get("/api/prescription-audit?scope=hubei&month=2026-11").json()["summary"]["total_rules_count"]
            self.assertEqual(after_count, before_count + c_body["inserted_count"])

            # 4. 解析用户上传的真实 .docx 表格规则文件
            doc = Document()
            tbl = doc.add_table(rows=2, cols=6)
            headers = ["规则编号", "药品通用名称", "规则名称", "规则类型", "弹框类型", "规则提示内容"]
            vals = ["HB-DOCX-01", "奥司他韦", "奥司他韦肾功能剂量核查", "用法用量", "警示", "肌酐清除率低于30mL/min应减量给药"]
            for i, h in enumerate(headers):
                tbl.rows[0].cells[i].text = h
            for i, v in enumerate(vals):
                tbl.rows[1].cells[i].text = v
            buf = io.BytesIO()
            doc.save(buf)
            buf.seek(0)
            docx_prev = prov_client.post(
                "/api/audit-rules/import/preview",
                files={"file": ("batch3_rules.docx", buf.read(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
            )
            self.assertEqual(docx_prev.status_code, 200)
            self.assertEqual(docx_prev.json()["new_count"], 1)
            self.assertEqual(docx_prev.json()["items"][0]["rule"]["rule_code"], "HB-DOCX-01")

    def test_66_hubei_17_city_syndrome_map_and_dynamic_threshold(self):
        """验证湖北省17市州热力地图全覆盖、地区主动预警清单、县/乡镇下钻及阈值修改动态重算。"""
        from backend import agent_app

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(agent_app.app) as client:
            client.post("/api/session", json={"scope": "hubei"}).raise_for_status()
            syn = client.get("/api/syndrome-warning?scope=hubei&month=2026-11").json()

            pmap = syn["province_map_by_syndrome"]
            alerts_map = syn["active_region_alerts_by_syndrome"]
            self.assertEqual(len(pmap["respiratory_fever"]), 17)
            city_names = {c["name"] for c in pmap["respiratory_fever"]}
            for must_have in ("武汉市", "黄石市", "孝感市", "咸宁市", "恩施土家族苗族自治州", "神农架林区"):
                self.assertIn(must_have, city_names)

            resp_alerts = alerts_map["respiratory_fever"]
            self.assertGreater(len(resp_alerts), 0)
            self.assertTrue(any(a["city_name"] == "孝感市" and a["county_name"] == "应城市" for a in resp_alerts))
            self.assertTrue(any(a["city_name"] == "黄石市" and a["county_name"] == "阳新县" for a in resp_alerts))

            red_before = sum(1 for c in pmap["respiratory_fever"] if c["alert_level"] == "red")
            self.assertGreater(red_before, 0)

            # 调高红色/橙色同比阈值后，地图红色高预警市州数量应动态下降
            patch_res = client.patch(
                "/api/syndrome-rules/respiratory_fever",
                json={"red_yoy_pct": 180.0, "amber_yoy_pct": 140.0, "red_mom_pct": 150.0, "amber_mom_pct": 120.0},
            )
            self.assertEqual(patch_res.status_code, 200)
            syn_after = client.get("/api/syndrome-warning?scope=hubei&month=2026-11").json()
            red_after = sum(1 for c in syn_after["province_map_by_syndrome"]["respiratory_fever"] if c["alert_level"] == "red")
            self.assertLess(red_after, red_before)

            # 重置规则后恢复原红色市州数
            self.assertEqual(client.post("/api/syndrome-rules/reset").status_code, 200)
            syn_reset = client.get("/api/syndrome-warning?scope=hubei&month=2026-11").json()
            red_reset = sum(1 for c in syn_reset["province_map_by_syndrome"]["respiratory_fever"] if c["alert_level"] == "red")
            self.assertEqual(red_reset, red_before)

    def test_67_delivery_quarter_source_dispatch_and_macro_shortage_reserve(self):
        """验证配送企业监管季度统计、省招采溯源、医保/药监通报推送，以及短缺药省市县宏观储备预警。"""
        from backend import agent_app, shortage_app

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(agent_app.app) as client, TestClient(shortage_app.app) as s_client:
            client.post("/api/session", json={"scope": "hubei"}).raise_for_status()
            s_client.post("/api/session", json={"scope": "tc_lead"}).raise_for_status()

            # 1. 服务隔离：缺药服务不暴露短缺药宏观储备与监管推送接口
            self.assertEqual(s_client.get("/api/shortage-reserve-warning").status_code, 404)
            self.assertEqual(s_client.get("/api/delivery-performance/dispatches").status_code, 404)

            # 2. 配送企业监管：月度 vs 季度 & 湖北省医药招采子系统来源元数据
            dlv_m = client.get("/api/delivery-performance?scope=hubei&month=2026-11&period=month").json()
            dlv_q = client.get("/api/delivery-performance?scope=hubei&month=2026-11&period=quarter").json()
            self.assertEqual(dlv_q["period"], "quarter")
            self.assertIn("季度", dlv_q["period_label"])
            self.assertIn("湖北省医药招采子系统", dlv_q["data_source_meta"]["source_name"])
            self.assertGreater(dlv_q["kpi"]["order_count"], dlv_m["kpi"]["order_count"])

            # 3. 监管通报推送至医保/药监并落库可查
            dispatches_before = client.get("/api/delivery-performance/dispatches?scope=hubei").json()["items"]
            self.assertGreaterEqual(len(dispatches_before), 1)
            created_dp = client.post(
                "/api/delivery-performance/dispatch",
                json={
                    "scope": "hubei",
                    "period_label": "2026-Q4",
                    "recipient_dept": "省医疗保障局医药价格和招标采购处",
                    "recipient_email": "ybcg@hubei-ybj.gov.cn",
                    "format_type": "pdf",
                    "schedule_mode": "quarterly_auto",
                    "report_title": "2026年第四季度湖北省配送企业监管分析报告",
                    "note": "含约谈督办清单。",
                },
            )
            self.assertEqual(created_dp.status_code, 201)
            dp_id = created_dp.json()["item"]["id"]
            dispatches_after = client.get("/api/delivery-performance/dispatches?scope=hubei").json()["items"]
            self.assertTrue(any(d["id"] == dp_id for d in dispatches_after))

            # 4. 短缺药宏观储备预警（省/市/县三层 + 三类重点目录 + 过滤县内可调剂项）
            resv_county = client.get("/api/shortage-reserve-warning?scope=hubei&month=2026-11&level=county").json()
            self.assertGreater(resv_county["summary"]["red_count"], 0)
            self.assertGreater(resv_county["summary"]["intra_adjustable_count"], 0)
            intra_rows = [r for r in resv_county["items"] if r["alert_level"] == "intra_adjustable"]
            self.assertTrue(intra_rows and all(not r["provincial_alert"] for r in intra_rows))
            red_rows = [r for r in resv_county["items"] if r["alert_level"] == "red"]
            self.assertTrue(red_rows and all(r["provincial_alert"] for r in red_rows))

            resv_city = client.get("/api/shortage-reserve-warning?scope=hubei&month=2026-11&level=city").json()
            resv_prov = client.get("/api/shortage-reserve-warning?scope=hubei&month=2026-11&level=province").json()
            self.assertEqual(resv_city["level"], "city")
            self.assertEqual(resv_prov["level"], "province")
            self.assertGreater(len(resv_city["items"]), 0)
            self.assertGreater(len(resv_prov["items"]), 0)

            resv_er = client.get(
                "/api/shortage-reserve-warning?scope=hubei&month=2026-11&level=county&watch_category=急抢救关键药品"
            ).json()
            self.assertTrue(resv_er["items"] and all(r["watch_category"] == "急抢救关键药品" for r in resv_er["items"]))

    def test_68_gov_brief_no_charts_and_batch_job_status_ack(self):
        """验证政务通报精简版 Word 不嵌图表、专网离线跑批状态查询与异步报告任务已读确认。"""
        import io
        from docx import Document

        from backend import agent_app

        self.addCleanup(seed_data.seed_all, force_reset=True)
        with TestClient(agent_app.app) as client:
            client.post("/api/session", json={"scope": "hubei"}).raise_for_status()

            # 1. 创建一条服务端对话记录并导出为政务通报精简版（gov_brief）
            facts = analytics.build_monthly_facts("hubei", "2026-11")
            turn_id = report_service.archive_answer(
                {
                    "scope": "hubei",
                    "month": "2026-11",
                    "question": "生成全省2026-11配送企业监管分析报告",
                    "answer": "## 一、总体履约概况\n全省配送完成率达标，重点督办山区配送偏慢企业。\n\n## 二、督办建议\n建议向医保和药监部门同步推送季度通报。",
                    "skills_used": ["delivery-performance-report"],
                    "tools_used": ["query_delivery_performance"],
                    "monograph_citations": [],
                },
                facts,
            )

            exp = client.post(
                "/api/reports/topic-brief",
                json={
                    "turn_id": turn_id,
                    "scope": "hubei",
                    "month": "2026-11",
                    "title": "2026年11月配送企业监管分析报告",
                    "report_style": "gov_brief",
                },
            )
            self.assertEqual(exp.status_code, 201)
            meta = exp.json()
            self.assertEqual(meta["report_style"], "gov_brief")
            self.assertEqual(meta["chart_count"], 0)
            self.assertIn("政务通报版", meta["title"])

            # 2. 下载 Word 并确认内部 word/media/ 不含任何内嵌图表图片
            dl = client.get(f"/api/reports/{meta['id']}/word?scope=hubei")
            self.assertEqual(dl.status_code, 200)
            with zipfile.ZipFile(io.BytesIO(dl.content)) as zf:
                media_files = [n for n in zf.namelist() if n.startswith("word/media/")]
                self.assertEqual(media_files, [])
            parsed_doc = Document(io.BytesIO(dl.content))
            full_text = "\n".join(p.text for p in parsed_doc.paragraphs)
            self.assertIn("政务通报精简版", full_text)

            # 3. 专网跑批状态中心：返回 T+1 预聚合、数据集团算力说明及未读就绪任务
            batch = client.get("/api/reports/batch-status?scope=hubei").json()
            self.assertIn("T+1", batch["offline_warehouse"]["mode"])
            self.assertIn("湖北省数据集团", batch["offline_warehouse"]["deployment_note"])
            self.assertGreaterEqual(batch["unread_ready_count"], 1)
            job = next((j for j in batch["recent_jobs"] if j["id"] == meta["id"]), None)
            self.assertIsNotNone(job)
            self.assertEqual(job["report_style"], "gov_brief")
            self.assertFalse(job["read_notified"])

            # 4. 标为已读后未读角标下降
            ack = client.post(f"/api/reports/{meta['id']}/ack?scope=hubei")
            self.assertEqual(ack.status_code, 200)
            batch_after = client.get("/api/reports/batch-status?scope=hubei").json()
            self.assertLess(batch_after["unread_ready_count"], batch["unread_ready_count"])


if __name__ == "__main__":
    unittest.main()
