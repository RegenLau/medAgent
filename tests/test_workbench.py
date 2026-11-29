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
            # 未登录或非管理员禁止访问运营后台
            self.assertEqual(client.get("/api/admin/overview").status_code, 403)
            admin_sess = client.post("/api/session", json={"scope": "hubei"}).json()
            admin_hdr = {"x-dsh-session": admin_sess["ticket"]}

            ov = client.get("/api/admin/overview", headers=admin_hdr)
            self.assertEqual(ov.status_code, 200)
            self.assertGreaterEqual(ov.json()["kpi"]["accounts_active"], 8)
            self.assertEqual(ov.json()["kpi"]["skills_enabled"], 4)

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
            admin_sess = client.post("/api/session", json={"scope": "hubei"}).json()
            admin_hdr = {"x-dsh-session": admin_sess["ticket"]}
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

            surplus_resp = client.post(
                "/api/surplus",
                headers=hf_hdr,
                json={
                    "std_org_id": "hf_lead",
                    "std_drug_id": "YP-1019",
                    "document_type": "1",
                    "report_quantity": 60,
                    "batch_no": "ORS202608",
                    "expire_date": "2027-06-30",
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
                403,
            )
            hosp_sess = client.post("/api/session", json={"scope": "hf_lead"}).json()
            hosp_hdr = {"x-dsh-session": hosp_sess["ticket"]}
            self.assertEqual(
                client.put("/api/admin/runtime/secret", headers=hosp_hdr, json={"api_key": fake_secret}).status_code,
                403,
            )
            self.assertEqual(client.delete("/api/admin/runtime/secret", headers=hosp_hdr).status_code, 403)

            admin_sess = client.post("/api/session", json={"scope": "hubei"}).json()
            admin_hdr = {"x-dsh-session": admin_sess["ticket"]}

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
            # 1. 公共标准目录不含院内制剂，仅保留 19 个带实拍图的上市商品药
            all_resp = client.get("/api/drugs")
            self.assertEqual(all_resp.status_code, 200)
            all_items = all_resp.json()["items"]
            self.assertEqual(len(all_items), 19)
            self.assertFalse(any(d["std_drug_id"] == "YP-1020" or d["drug_type"] == "3" for d in all_items))
            self.assertTrue(all(d.get("image_url", "").startswith("/drugs/") for d in all_items))

            west_items = client.get("/api/drugs?drug_type=1").json()["items"]
            tcm_items = client.get("/api/drugs?drug_type=2").json()["items"]
            self.assertEqual(len(west_items) + len(tcm_items), 19)
            self.assertEqual(len(tcm_items), 2)

            # 2. 未选择工作台身份访问单院目录应被拒绝
            self.assertEqual(client.get("/api/drugs?org_id=hf_lead").status_code, 403)

            # 3. 医院身份只能查看本院目录与本院实时库存、HIS 编码、配送企业
            self.assertEqual(client.post("/api/session", json={"scope": "hf_lead"}).status_code, 200)
            hf_resp = client.get("/api/drugs?org_id=hf_lead")
            self.assertEqual(hf_resp.status_code, 200)
            hf_items = {d["std_drug_id"]: d for d in hf_resp.json()["items"]}
            self.assertEqual(len(hf_items), 19)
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
                self.assertEqual(len(hf_rm_ids), 18)
                self.assertNotIn("YP-1019", hf_rm_ids)
                self.assertEqual(len(client.get("/api/drugs").json()["items"]), 19)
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


if __name__ == "__main__":
    unittest.main()
