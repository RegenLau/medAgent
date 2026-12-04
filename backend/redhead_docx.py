"""药事智能体 DSH 专属红头公文出稿工具（render_redhead_docx）。

参考党政机关公文版式规范（GB/T 9704）：
- 红色套红版头 + 红色双隔线 + 期号与统计截止日
- 标题小标宋/宋体、一级黑体、二级楷体、正文仿宋首行缩进、页脚页码
- 自动嵌入 300 DPI 高清中文图表与跨页重复表头对账明细表
- 支持三套模板：provincial_monthly（省级红头月报）/ hospital_monthly（医院月报）/ topic_brief（专题研判专报）
"""

from __future__ import annotations

from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

from .charts import (
    plan_chart_placements,
    render_category_population_chart,
    render_monthly_trend_chart,
    render_report_chart_spec,
    render_risk_restock_chart,
)
from .config import REDHEAD_TITLE
from .dsh_agent import format_tools_as_sources, sanitize_public_text

CRIMSON_HEX = "C00000"
CRIMSON_RGB = RGBColor(0xC0, 0x00, 0x00)
DARK_RGB = RGBColor(0x11, 0x18, 0x27)
MUTED_RGB = RGBColor(0x4B, 0x55, 0x63)
NAVY_HEX = "1E3A5F"

FONT_TITLE = "STSong"       # 宋体 / 近似小标宋
FONT_H1 = "STHeiti"         # 黑体
FONT_H2 = "STKaiti"         # 楷体
FONT_BODY = "STFangsong"    # 仿宋


def _set_run_font(run, font_name: str, size_pt: float, *, bold: bool = False, color: RGBColor = DARK_RGB) -> None:
    run.font.name = font_name
    run.font.size = Pt(size_pt)
    run.bold = bold
    run.font.color.rgb = color
    rpr = run._r.get_or_add_rPr()
    rfonts = rpr.rFonts
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    rfonts.set(qn("w:eastAsia"), font_name)
    rfonts.set(qn("w:ascii"), "Times New Roman")
    rfonts.set(qn("w:hAnsi"), "Times New Roman")


def _add_page_number_footer(section) -> None:
    footer = section.footer
    p = footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r1 = p.add_run("—  ")
    _set_run_font(r1, FONT_BODY, 9.5, color=MUTED_RGB)
    fld = OxmlElement("w:fldSimple")
    fld.set(qn("w:instr"), "PAGE")
    r_num = OxmlElement("w:r")
    t_num = OxmlElement("w:t")
    t_num.text = "1"
    r_num.append(t_num)
    fld.append(r_num)
    p._p.append(fld)
    r2 = p.add_run("  —")
    _set_run_font(r2, FONT_BODY, 9.5, color=MUTED_RGB)


def _add_redhead_banner(doc: Document, masthead: str, issue_text: str, date_text: str, badge_text: str) -> None:
    # 右上角试点演示与清稿标注
    p_badge = doc.add_paragraph()
    p_badge.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    p_badge.paragraph_format.space_before = Pt(0)
    p_badge.paragraph_format.space_after = Pt(6)
    rb = p_badge.add_run(badge_text)
    _set_run_font(rb, FONT_H2, 10, color=CRIMSON_RGB)

    # 套红大字版头
    p_head = doc.add_paragraph()
    p_head.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_head.paragraph_format.space_before = Pt(2)
    p_head.paragraph_format.space_after = Pt(10)
    rh = p_head.add_run(masthead)
    _set_run_font(rh, FONT_TITLE, 24, bold=True, color=CRIMSON_RGB)

    # 期号 + 日期双栏无框表格
    meta_tbl = doc.add_table(rows=1, cols=2)
    meta_tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    meta_tbl.autofit = False
    _set_table_borders(meta_tbl, none_all=True)
    left_cell, right_cell = meta_tbl.rows[0].cells
    left_cell.width, right_cell.width = Cm(8.0), Cm(7.6)

    pl = left_cell.paragraphs[0]
    pl.paragraph_format.space_after = Pt(4)
    rl = pl.add_run(issue_text)
    _set_run_font(rl, FONT_BODY, 11, color=DARK_RGB)

    pr = right_cell.paragraphs[0]
    pr.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    pr.paragraph_format.space_after = Pt(4)
    rr = pr.add_run(date_text)
    _set_run_font(rr, FONT_BODY, 11, color=DARK_RGB)

    # 经典红色粗细双隔线
    p_rule = doc.add_paragraph()
    p_rule.paragraph_format.space_before = Pt(0)
    p_rule.paragraph_format.space_after = Pt(14)
    ppr = p_rule._p.get_or_add_pPr()
    pbdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "thickThinSmallGap")
    bottom.set(qn("w:sz"), "24")
    bottom.set(qn("w:space"), "2")
    bottom.set(qn("w:color"), CRIMSON_HEX)
    pbdr.append(bottom)
    ppr.append(pbdr)


def _add_doc_title(doc: Document, title: str, subtitle: str) -> None:
    pt = doc.add_paragraph()
    pt.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pt.paragraph_format.space_before = Pt(4)
    pt.paragraph_format.space_after = Pt(6)
    rt = pt.add_run(title)
    _set_run_font(rt, FONT_TITLE, 18, bold=True, color=DARK_RGB)

    ps = doc.add_paragraph()
    ps.alignment = WD_ALIGN_PARAGRAPH.CENTER
    ps.paragraph_format.space_before = Pt(0)
    ps.paragraph_format.space_after = Pt(12)
    rs = ps.add_run(subtitle)
    _set_run_font(rs, FONT_H2, 11, color=MUTED_RGB)


def _add_h1(doc: Document, text: str) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(12)
    p.paragraph_format.space_after = Pt(5)
    p.paragraph_format.keep_with_next = True
    r = p.add_run(text)
    _set_run_font(r, FONT_H1, 13.5, bold=True, color=DARK_RGB)


def _add_h2(doc: Document, text: str) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(8)
    p.paragraph_format.space_after = Pt(3)
    p.paragraph_format.keep_with_next = True
    r = p.add_run(text)
    _set_run_font(r, FONT_H2, 12.5, bold=True, color=DARK_RGB)


def _add_body(doc: Document, text: str, *, indent: bool = True, color: RGBColor = DARK_RGB, size: float = 11.5) -> None:
    for line in str(text or "").splitlines():
        clean = line.strip()
        if not clean:
            continue
        p = doc.add_paragraph()
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(4)
        p.paragraph_format.line_spacing = 1.45
        if indent:
            p.paragraph_format.first_line_indent = Pt(size * 2)
        r = p.add_run(clean)
        _set_run_font(r, FONT_BODY, size, color=color)


def _add_callout_box(doc: Document, title: str, body: str) -> None:
    tbl = doc.add_table(rows=1, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    tbl.autofit = False
    cell = tbl.rows[0].cells[0]
    cell.width = Cm(15.6)
    tcpr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), "FEF2F2")
    tcpr.append(shd)
    tc_bdr = OxmlElement("w:tcBorders")
    for side, val, sz, col in (
        ("left", "single", "18", CRIMSON_HEX),
        ("top", "none", "0", "FFFFFF"),
        ("right", "none", "0", "FFFFFF"),
        ("bottom", "none", "0", "FFFFFF"),
    ):
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:val"), val)
        el.set(qn("w:sz"), sz)
        el.set(qn("w:color"), col)
        tc_bdr.append(el)
    tcpr.append(tc_bdr)

    p = cell.paragraphs[0]
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.line_spacing = 1.35
    r1 = p.add_run(f"{title}：")
    _set_run_font(r1, FONT_H1, 10.5, bold=True, color=CRIMSON_RGB)
    r2 = p.add_run(body)
    _set_run_font(r2, FONT_BODY, 10.5, color=DARK_RGB)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def _set_table_borders(table, *, none_all: bool = False) -> None:
    tbl_pr = table._tbl.tblPr
    bdr = OxmlElement("w:tblBorders")
    if none_all:
        for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
            el = OxmlElement(f"w:{side}")
            el.set(qn("w:val"), "none")
            bdr.append(el)
    else:
        spec = {
            "top": ("single", "12", NAVY_HEX),
            "bottom": ("single", "12", NAVY_HEX),
            "left": ("none", "0", "FFFFFF"),
            "right": ("none", "0", "FFFFFF"),
            "insideH": ("single", "4", "CBD5E1"),
            "insideV": ("single", "4", "E2E8F0"),
        }
        for side, (val, sz, col) in spec.items():
            el = OxmlElement(f"w:{side}")
            el.set(qn("w:val"), val)
            el.set(qn("w:sz"), sz)
            el.set(qn("w:color"), col)
            bdr.append(el)
    tbl_pr.append(bdr)


def _add_data_table(
    doc: Document,
    rows: list[list[Any]],
    widths_cm: list[float],
    *,
    center_from: int = 1,
    bold_last: bool = False,
) -> None:
    table = doc.add_table(rows=0, cols=len(widths_cm))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    _set_table_borders(table)

    for col, w in zip(table.columns, widths_cm, strict=True):
        col.width = Cm(w)

    for i, row_vals in enumerate(rows):
        tr = table.add_row()
        tr_pr = tr._tr.get_or_add_trPr()
        tr_pr.append(OxmlElement("w:cantSplit"))
        if i == 0:
            tr_pr.append(OxmlElement("w:tblHeader"))
        is_head = i == 0
        is_total = bold_last and i == len(rows) - 1
        bg = "F1F5F9" if is_head else ("F8FAFC" if i % 2 == 0 else "FFFFFF")
        if is_total:
            bg = "FEF2F2"

        for j, (cell, val) in enumerate(zip(tr.cells, row_vals, strict=True)):
            cell.width = Cm(widths_cm[j])
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            shd = OxmlElement("w:shd")
            shd.set(qn("w:fill"), bg)
            cell._tc.get_or_add_tcPr().append(shd)
            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(3)
            p.paragraph_format.space_after = Pt(3)
            p.paragraph_format.line_spacing = 1.2
            if j >= center_from or is_head:
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            run = p.add_run(str(val))
            _set_run_font(
                run,
                FONT_H1 if is_head else FONT_BODY,
                9.5,
                bold=is_head or is_total,
                color=DARK_RGB,
            )

    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_before = Pt(0)
    spacer.paragraph_format.space_after = Pt(4)


def _add_figure(doc: Document, img_path: Path, caption: str, width_cm: float = 15.2) -> None:
    p_img = doc.add_paragraph()
    p_img.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_img.paragraph_format.space_before = Pt(4)
    p_img.paragraph_format.space_after = Pt(2)
    p_img.paragraph_format.keep_with_next = True
    p_img.add_run().add_picture(str(img_path), width=Cm(width_cm))

    p_cap = doc.add_paragraph()
    p_cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_cap.paragraph_format.space_before = Pt(0)
    p_cap.paragraph_format.space_after = Pt(8)
    rc = p_cap.add_run(caption)
    _set_run_font(rc, FONT_H2, 9.5, color=MUTED_RGB)


def _init_a4_document() -> Document:
    doc = Document()
    sec = doc.sections[0]
    sec.page_width = Cm(21.0)
    sec.page_height = Cm(29.7)
    sec.top_margin = Cm(2.8)
    sec.bottom_margin = Cm(2.4)
    sec.left_margin = Cm(2.7)
    sec.right_margin = Cm(2.7)
    _add_page_number_footer(sec)
    return doc


def render_redhead_docx(
    output_path: Path | str,
    facts: dict[str, Any],
    draft: dict[str, Any],
    *,
    template_type: str = "provincial_monthly",
    snapshot_id: str = "",
) -> Path:
    """药事智能体 DSH 专属出稿工具：将已校验事实快照与智能体分析正文渲染为红头 Word 清稿。"""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    doc = _init_a4_document()

    month = facts.get("month", "2026-11")
    year_s, mon_s = month.split("-")
    scope_name = facts.get("scope_name", "湖北省卫生健康委员会（试点监测）")
    as_of = facts.get("as_of", "2026-11-28")
    period_start = facts.get("period_start", f"{month}-01")

    if template_type == "plain_report":
        doc_title = draft.get("title") or f"{year_s}年{int(mon_s)}月药事数据分析报告"
        _render_plain_report(doc, doc_title, facts, draft)
    elif template_type == "topic_brief":
        masthead = REDHEAD_TITLE
        doc_title = draft.get("title") or f"{year_s}年{int(mon_s)}月药事专题研判简报"
        issue_text = f"专报期号：鄂药监专〔{year_s}〕{int(mon_s):02d}号"
        badge_text = "试点模拟数据 · 药事智能体专报清稿版"
        _render_topic_brief(doc, masthead, doc_title, issue_text, badge_text, facts, draft)
    else:
        is_prov = template_type in ("provincial_monthly", "plain_provincial_monthly") or facts.get("scope_type") == "province"
        use_redhead = not template_type.startswith("plain_")
        masthead = REDHEAD_TITLE if is_prov else f"{scope_name}药品供需监测简报"
        doc_title = (
            f"{year_s}年{int(mon_s)}月湖北省试点医共体药品供需监测与智能分析月报"
            if is_prov
            else f"{scope_name}{year_s}年{int(mon_s)}月缺药监测与智能备药月报"
        )
        issue_text = (
            f"期号：鄂药监〔{year_s}〕第 {int(mon_s)} 期"
            if is_prov
            else f"院内简报：{year_s}年第 {int(mon_s)} 期"
        )
        badge_text = "试点模拟数据 · 药师复核清稿版"
        _render_monthly_report(
            doc,
            masthead,
            doc_title,
            issue_text,
            badge_text,
            period_start,
            as_of,
            facts,
            draft,
            is_prov,
            use_redhead=use_redhead,
        )

    if snapshot_id:
        doc.core_properties.identifier = snapshot_id
        run = doc.sections[0].footer.paragraphs[0].add_run(f"　数据快照 {snapshot_id}")
        _set_run_font(run, FONT_BODY, 9, color=MUTED_RGB)
    doc.core_properties.title = doc_title
    doc.core_properties.author = "药事智能体（AI数智人药师知识底座）"
    doc.save(str(out))
    return out


def _render_monthly_report(
    doc: Document,
    masthead: str,
    doc_title: str,
    issue_text: str,
    badge_text: str,
    period_start: str,
    as_of: str,
    facts: dict[str, Any],
    draft: dict[str, Any],
    is_prov: bool,
    *,
    use_redhead: bool = True,
) -> None:
    if use_redhead:
        _add_redhead_banner(doc, masthead, issue_text, f"统计截止：{as_of}", badge_text)
    hospitals_list = "、".join(c["hospital"] for c in facts.get("coverage", []))
    subtitle = f"统计期间：{period_start} 至 {as_of}　｜　监测范围：{facts.get('hospital_count', 1)}家机构（{hospitals_list}）"
    _add_doc_title(doc, doc_title, subtitle)

    kpi = facts["shortage_kpi"]
    inv = facts["inventory_summary"]
    demand = facts.get("prescription_demand", {})
    ms = facts.get("matching_summary", {})

    # 一、总体概况
    _add_h1(doc, "一、本期药品供需监测总体情况")
    _add_body(doc, draft.get("overview", ""))

    kpi_rows = [
        ["监测维度", "核心指标", "本期数值", "口径与说明"],
        ["患者缺药闭环", "新增患者缺药登记 / 已满足", f"{kpi['registered']} 笔 / {kpi['resolved']} 笔（满足率 {kpi['resolve_rate']}%）", f"未满足 {kpi['pending']} 笔，涉及 {kpi['varieties']} 个品规"],
        ["重点人群需求", "儿童 / 老年患者缺药登记", f"儿童 {kpi['pediatric_requests']} 笔 / 老年 {kpi['elderly_requests']} 笔", "独立建账，与机构余缺报缺不重复累加"],
        ["院内库存风险", "断货高危 / 库存预警 / 临期批次", f"{inv['high_risk_count']} 条 / {inv['medium_risk_count']} 条 / {inv['near_expiry_count']} 条", f"其中零库存 {inv['zero_stock_count']} 条，冷链风险 {inv['cold_chain_alert_count']} 条"],
        ["跨院撮合与需求", "可撮合调剂 / 门急诊处方消耗", f"可撮合 {ms.get('match_count', 0)} 组 / 处方 {demand.get('total_pres_count', 0)} 张", f"在途调拨 {ms.get('active_dispatch_count', 0)} 单，发药 {demand.get('total_disp_qty', 0)} 包装（脱敏）"],
    ]
    if not inv.get("snapshot_available", True):
        kpi_rows[3][2:] = ["缺少库存快照", "本期未计算库存风险和调剂建议"]
        kpi_rows[4][2] = f"缺少库存快照 / 处方 {demand.get('total_pres_count', 0)} 张"
    _add_data_table(doc, kpi_rows, [3.0, 4.2, 4.4, 4.0], center_from=2)

    with TemporaryDirectory(prefix="dsh-charts-") as tmp:
        tmp_dir = Path(tmp)
        c1 = render_monthly_trend_chart(facts, tmp_dir / "trend.png")
        c2 = render_category_population_chart(facts, tmp_dir / "category.png")
        c3 = render_risk_restock_chart(facts, tmp_dir / "restock.png")

        _add_figure(doc, c1, "图 1　近三月门急诊用药处方趋势与患者缺药登记联动图")

        # 二、治疗领域与重点人群供需分析
        _add_h1(doc, "二、按治疗领域与重点人群供需分析")
        _add_body(doc, draft.get("disease_population_analysis", ""))

        diag_rows = [["门急诊实际诊断（处方明细）", "ICD编码", "处方张数", "开具包装数"]]
        for d in facts.get("top_diagnoses", [])[:6]:
            diag_rows.append([d["diag_name"], d.get("diag_code") or "—", d["pres_count"], int(d["disp_qty"])])
        _add_data_table(doc, diag_rows, [6.2, 3.0, 3.2, 3.2], center_from=1)
        _add_figure(doc, c2, "图 2　按 14 西药/11 中成药治疗领域及去标识化人群分布图")

        _add_callout_box(
            doc,
            "统计口径声明",
            "上表与图示按真实门急诊诊断（diagName）反映相关处方需求变化，不等同于区域疾病发病率；药品按 AI 数智人药师单归属治疗大类汇总，不重复累加。",
        )

        # 三、未来14天断货预警、提前备药与跨院余缺撮合
        _add_h1(doc, "三、未来 14 天断货预警、提前备药与跨院余缺撮合")
        _add_body(doc, draft.get("forecast_and_matching", ""))

        fc_rows = [["医疗机构", "品规名称与规格", "现存", "可撑(天)", "14天预测", "建议备药", "储运/风险"]]
        for r in facts.get("high_risk_restock", [])[:7]:
            fc_rows.append(
                [
                    r["dept_name"].replace("中心卫生院", "卫生院").replace("社区卫生服务中心", "社卫"),
                    f"{r['common_name']}({r['spec']})",
                    f"{r['inventory_num']}{r['pkg_unit']}",
                    f"{r['estimated_cover_days']:.1f}",
                    f"{r['forecast_14d_qty']}{r['pkg_unit']}",
                    f"{r['recommended_restock_qty']}{r['pkg_unit']}",
                    f"{r['risk_label']}/{r['storage_label']}",
                ]
            )
        _add_data_table(doc, fc_rows, [2.6, 3.6, 1.5, 1.5, 1.8, 1.8, 2.8], center_from=2)
        _add_figure(doc, c3, "图 3　高危与预警品规预计可撑天数及未来 14 天建议备药测算图")

        matches = facts.get("matching_suggestions", [])
        if matches:
            _add_h2(doc, "（一）跨院余缺调剂撮合与说明书核查建议")
            m_rows = [["渠道", "需求医院", "调出医院（余量）", "品规", "建议调剂", "说明书核查要点"]]
            for m in matches[:5]:
                chk = "；".join(m["monograph_checks"][:2])
                m_rows.append(
                    [
                        "医共体内" if m["same_alliance"] else "跨医共体",
                        m["receiver_org"].replace("中心卫生院", "卫生院").replace("社区卫生服务中心", "社卫"),
                        f"{m['donor_org'][:6]}({m['donor_surplus']}{m['pkg_unit']})",
                        f"{m['common_name']}({m['spec']})",
                        f"{m['suggested_transfer_qty']}{m['pkg_unit']}",
                        chk[:58] + ("…" if len(chk) > 58 else ""),
                    ]
                )
            _add_data_table(doc, m_rows, [1.8, 2.3, 2.6, 2.7, 1.7, 4.5], center_from=4)

        spec_alerts = facts.get("spec_conversion_alerts", [])
        if spec_alerts:
            _add_callout_box(
                doc,
                "药学替代与规格换算红线",
                f"{spec_alerts[0]['donor_org']}存在近效期 {spec_alerts[0]['drug']}（{spec_alerts[0]['inventory_num']}盒）。{spec_alerts[0]['warning']} 缓控释制剂与普通片不可未经医师评估互换。",
            )

    # 四、临床备选核查要点与下阶段跟进清单
    _add_h1(doc, "四、临床备选核查要点与下阶段跟进清单")
    _add_body(doc, draft.get("followup_actions", ""))

    # 附表页
    doc.add_page_break()
    _add_h1(doc, "附表一　各接入医疗机构缺药登记与处置对照表")
    cov_rows = [["医疗机构", "所属医共体", "等级", "登记(笔)", "已满足", "未满足", "涉及品规", "满足率"]]
    for c in facts.get("coverage", []):
        cov_rows.append(
            [
                c["hospital"],
                c["ygt_name"].replace("人民医院医共体", "医共体"),
                c["hosp_level"],
                c["registered"],
                c["resolved"],
                c["pending"],
                c["varieties"],
                f"{c['resolve_rate']}%",
            ]
        )
    cov_rows.append(
        [
            "合计（跨院品规去重）",
            f"{facts.get('hospital_count', 0)}家机构",
            "—",
            kpi["registered"],
            kpi["resolved"],
            kpi["pending"],
            kpi["varieties"],
            f"{kpi['resolve_rate']}%",
        ]
    )
    _add_data_table(doc, cov_rows, [3.3, 2.5, 1.3, 1.6, 1.6, 1.6, 1.8, 1.9], center_from=2, bold_last=True)

    _add_h1(doc, "附表二　本期缺药品规明细（按标准品规去重合并）")
    item_rows = [["标准品规", "规格", "治疗领域", "储运", "登记", "已满足", "未满足", "涉及医院"]]
    for it in facts.get("shortage_items", []):
        item_rows.append(
            [
                it["common_name"],
                it["spec"],
                it["category_l1"],
                it["storage_label"],
                it["registered"],
                it["resolved"],
                it["pending"],
                "、".join(h[:4] for h in it["hospitals"]),
            ]
        )
    item_rows.append(["合计", f"{kpi['varieties']}种品规", "—", "—", kpi["registered"], kpi["resolved"], kpi["pending"], f"覆盖{facts.get('hospital_count', 0)}院"])
    _add_data_table(doc, item_rows, [2.7, 1.9, 2.2, 1.6, 1.2, 1.3, 1.3, 3.4], center_from=3, bold_last=True)

    _add_h2(doc, "数据来源、隐私脱敏与药学核验说明")
    _add_body(
        doc,
        f"1. 数据来源：{facts.get('source_note', '')}。\n"
        f"2. 隐私与本地合规：门急诊处方明细 idCardNo 已全部执行不可逆去标识化，仅保留年龄段与性别用于供需分析；表内指标由统计快照生成，分析正文须经药师复核。\n"
        f"3. 临床边界：预测备药量为近90日样本基线测算，临床备选与跨院调剂建议须经医疗机构医师及药师评估复核后执行。",
        indent=False,
        color=MUTED_RGB,
        size=9.8,
    )


def _clean_md_inline(text: str) -> str:
    import re

    s = re.sub(r"<br\s*/?>", "；", str(text or ""), flags=re.I)
    s = re.sub(r"\*\*(.*?)\*\*", r"\1", s)
    s = re.sub(r"`([^`]+)`", r"\1", s)
    return s.strip()


def _render_markdown_block(
    doc: Document,
    md_text: str,
    *,
    promote_h2: bool = False,
    skip_leading_h1: bool = False,
) -> None:
    """将单段 Markdown（含标题、表格、引用、列表）转为原生 Word 段落与表格。"""
    import re

    lines = str(md_text or "").splitlines()
    i = 0
    skipped_h1 = False
    while i < len(lines):
        raw = lines[i].strip()
        if not raw or re.fullmatch(r"[-*_]{3,}", raw):
            i += 1
            continue
        if "|" in raw and i + 1 < len(lines) and re.fullmatch(r"\|?[\s:-]+\|[\s|:-]*", lines[i + 1].strip()):
            headers = [_clean_md_inline(c) for c in raw.strip("|").split("|")]
            i += 2
            tbl_rows = [headers]
            while i < len(lines) and "|" in lines[i] and not re.fullmatch(r"\|?[\s:-]+\|[\s|:-]*", lines[i].strip()):
                cells = [_clean_md_inline(c) for c in lines[i].strip().strip("|").split("|")]
                cells = (cells + [""] * len(headers))[: len(headers)]
                tbl_rows.append(cells)
                i += 1
            w_each = round(15.6 / max(1, len(headers)), 2)
            _add_data_table(doc, tbl_rows, [w_each] * len(headers), center_from=len(headers))
            continue
        if raw.startswith("# ") and not raw.startswith("## "):
            if skip_leading_h1 and not skipped_h1:
                skipped_h1 = True
                i += 1
                continue
            _add_h1(doc, _clean_md_inline(raw[2:]))
        elif raw.startswith("## ") and not raw.startswith("### "):
            heading_txt = _clean_md_inline(raw[3:])
            if promote_h2:
                _add_h1(doc, heading_txt)
            else:
                _add_h2(doc, heading_txt)
        elif raw.startswith("### ") or raw.startswith("#### "):
            _add_h2(doc, _clean_md_inline(re.sub(r"^#+\s*", "", raw)))
        elif raw.startswith("> "):
            _add_body(doc, _clean_md_inline(raw[2:]), indent=False, color=MUTED_RGB, size=10.0)
        else:
            cleaned = _clean_md_inline(re.sub(r"^[-•*]\s+", "• ", raw))
            _add_body(doc, cleaned, indent=not cleaned.startswith(("• ", "1.", "2.", "3.", "4.", "5.")))
        i += 1


def _add_markdown_content(
    doc: Document,
    md_text: str,
    *,
    report_charts: list[dict[str, Any]] | None = None,
    tmp_dir: Path | None = None,
    promote_h2: bool = False,
) -> int:
    """将智能体输出的 Markdown 文本转为公文级原生 Word，并按章节将对应图表内联嵌入正文下方。"""
    if not report_charts or tmp_dir is None:
        _render_markdown_block(doc, md_text, promote_h2=promote_h2, skip_leading_h1=promote_h2)
        return 0

    plan = plan_chart_placements(md_text, report_charts)
    sections = plan["sections"]
    placements = plan["placements"]
    if not sections:
        _render_markdown_block(doc, md_text, promote_h2=promote_h2, skip_leading_h1=promote_h2)
        return 0

    embedded = 0
    for sec in sections:
        _render_markdown_block(
            doc,
            sec["raw"],
            promote_h2=promote_h2,
            skip_leading_h1=(promote_h2 and sec["index"] == 0 and sec["level"] == 1),
        )
        for spec in placements.get(sec["index"], []):
            fig_idx = int(spec.get("figure_index") or (embedded + 1))
            c_path = render_report_chart_spec(spec, tmp_dir / f"inline_chart_{fig_idx}.png")
            _add_figure(doc, c_path, f"图 {fig_idx}　{spec.get('title', '监测分析图')}")
            embedded += 1
    return embedded


def _render_topic_brief(
    doc: Document,
    masthead: str,
    doc_title: str,
    issue_text: str,
    badge_text: str,
    facts: dict[str, Any],
    draft: dict[str, Any],
) -> None:
    as_of = facts.get("as_of", "2026-11-28")
    _add_redhead_banner(doc, masthead, issue_text, f"成稿日期：{as_of}", badge_text)
    question = draft.get("question") or "药事供需与合理用药专题研判"
    _add_doc_title(doc, doc_title, f"专题议题：{question}　｜　范围：{facts.get('scope_name', '')}")

    report_charts = draft.get("report_charts") or []
    with TemporaryDirectory(prefix="dsh-topic-charts-") as tmp:
        tmp_dir = Path(tmp)
        _add_h1(doc, "一、专题研判结论")
        embedded = _add_markdown_content(
            doc,
            draft.get("answer", draft.get("overview", "")),
            report_charts=report_charts[:4] if report_charts else None,
            tmp_dir=tmp_dir,
        )

        key_metrics = draft.get("key_metrics", [])
        if key_metrics:
            _add_h1(doc, "二、核心核查数据")
            rows = [["指标项", "核查结果", "来源说明"]]
            for m in key_metrics:
                rows.append([m.get("label", ""), m.get("value", ""), m.get("source", "药事智能体实时工具计算")])
            _add_data_table(doc, rows, [4.6, 5.4, 5.6], center_from=1)

        is_gov_brief = draft.get("report_style") == "gov_brief"
        if not is_gov_brief and embedded == 0 and not report_charts:
            c1 = render_monthly_trend_chart(facts, tmp_dir / "trend.png")
            c3 = render_risk_restock_chart(facts, tmp_dir / "restock.png")
            _add_figure(doc, c1, "图 1　近三月门急诊用药与缺药登记趋势对照")
            _add_figure(doc, c3, "图 2　高危及预警品规可撑天数与未来 14 天建议备药量")

    citations = draft.get("monograph_citations", [])
    if citations:
        _add_h1(doc, "三、药品说明书依据")
        c_rows = [["涉及药品", "引用说明书栏目", "原文摘录与修订版本"]]
        for c in citations:
            c_rows.append([c.get("drug", ""), c.get("field", ""), c.get("excerpt", "")])
        _add_data_table(doc, c_rows, [3.2, 3.0, 9.4], center_from=1)

    _add_h1(doc, "四、跟进处置建议与合规说明")
    _add_body(
        doc,
        sanitize_public_text(
            draft.get("recommendations", "建议由责任医疗机构药剂科结合临床实际复核确认后，通过医共体余缺调度或采购流程落实。"),
            scope=str(facts.get("scope") or ""),
            scope_name=str(facts.get("scope_name") or ""),
        ),
    )

    source_labels = format_tools_as_sources(draft.get("tools_used", []))
    _add_callout_box(
        doc,
        "数据来源与合规留痕",
        f"本专报由「药事智能体」基于只读数据来源（{'、'.join(source_labels) if source_labels else '药事监测数据与药品说明书知识库'}）核查生成，处方身份证已去标识化；所有备选及调剂建议须由医师/药师复核确认。",
    )


def _render_plain_report(
    doc: Document,
    doc_title: str,
    facts: dict[str, Any],
    draft: dict[str, Any],
) -> None:
    """渲染无红头版式的普通专业 Word 分析报告（黑灰商务排版，图表按章节内联嵌入对应正文下方）。"""
    import re

    as_of = facts.get("as_of", "2026-11-28")
    scope_name = facts.get("scope_name", "")
    question = draft.get("question") or "药事供需与合理用药分析"
    is_gov_brief = draft.get("report_style") == "gov_brief"

    subtitle = f"统计范围：{scope_name}　｜　数据截止：{as_of}" + ("　｜　政务通报精简版" if is_gov_brief else "")
    _add_doc_title(doc, doc_title, subtitle)

    # 细灰分隔线（非红头双线）
    p_div = doc.add_paragraph()
    p_div.paragraph_format.space_before = Pt(0)
    p_div.paragraph_format.space_after = Pt(12)
    ppr = p_div._p.get_or_add_pPr()
    pbdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), "6")
    bottom.set(qn("w:space"), "2")
    bottom.set(qn("w:color"), "CBD5E1")
    pbdr.append(bottom)
    ppr.append(pbdr)

    _add_body(doc, f"分析问题：{question}", indent=False, color=MUTED_RGB, size=10.5)

    clean_md = sanitize_public_text(
        draft.get("answer", draft.get("overview", "")),
        scope=str(facts.get("scope") or ""),
        scope_name=str(facts.get("scope_name") or ""),
    )
    has_structured_sections = bool(re.search(r"(?m)^#{2,3}\s*[一二三四五六七八九十]+、", clean_md))
    report_charts = draft.get("report_charts") or []

    with TemporaryDirectory(prefix="dsh-plain-charts-") as tmp:
        tmp_dir = Path(tmp)
        if not has_structured_sections:
            _add_h1(doc, "一、分析结论")
        embedded = _add_markdown_content(
            doc,
            clean_md,
            report_charts=report_charts[:4] if report_charts else None,
            tmp_dir=tmp_dir,
            promote_h2=has_structured_sections,
        )
        if not is_gov_brief and embedded == 0 and not report_charts:
            c1 = render_monthly_trend_chart(facts, tmp_dir / "trend.png")
            c3 = render_risk_restock_chart(facts, tmp_dir / "restock.png")
            _add_figure(doc, c1, "图 1　近三月门急诊用药与缺药登记趋势对照")
            _add_figure(doc, c3, "图 2　高危及预警品规可撑天数与未来 14 天建议备药量")

    key_metrics = draft.get("key_metrics", [])
    if key_metrics:
        _add_h1(doc, "附表一　关联核查指标" if has_structured_sections else "二、关联核查指标")
        rows = [["指标项", "核查数值", "数据来源"]]
        for m in key_metrics:
            rows.append([m.get("label", ""), m.get("value", ""), m.get("source", "只读药学工具计算")])
        _add_data_table(doc, rows, [4.6, 5.4, 5.6], center_from=1)

    citations = draft.get("monograph_citations", [])
    if citations:
        heading = (
            ("附表二　药品说明书参考依据" if key_metrics else "附表一　药品说明书参考依据")
            if has_structured_sections
            else ("三、药品说明书参考依据" if key_metrics else "二、药品说明书参考依据")
        )
        _add_h1(doc, heading)
        c_rows = [["涉及药品", "说明书栏目", "摘录与修订日期"]]
        for c in citations:
            c_rows.append([c.get("drug", ""), c.get("field", ""), c.get("excerpt", "")])
        _add_data_table(doc, c_rows, [3.2, 3.0, 9.4], center_from=1)

    source_labels = format_tools_as_sources(draft.get("tools_used", []))
    _add_h2(doc, "附注：数据口径与安全说明")
    _add_body(
        doc,
        ("核查数据来源：" + "、".join(source_labels) + "。" if source_labels else "手工草稿，暂无核查数据来源回执。")
        + "表内指标取自统计快照，分析正文待人工复核。处方明细身份证号已脱敏；临床备选与跨院调剂建议须经医疗机构医师与药师评估确认。",
        indent=False,
        color=MUTED_RGB,
        size=10.0,
    )
