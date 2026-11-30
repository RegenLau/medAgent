import React, { useEffect, useMemo, useState } from "react";
import { Alert, Button, Card, Col, Flex, Image, Modal, Row, Space, Spin, Tag, Typography, theme } from "antd";
import { DownloadOutlined, EyeOutlined, FilePdfOutlined, FileTextOutlined } from "@ant-design/icons";
import { FileCard } from "@ant-design/x";
import { api, downloadReport } from "../api";
import ApprovalCard from "./governance/ApprovalCard";

const { Text } = Typography;

/**
 * 红头公文 Word 编制与签发工作区：
 * - 采用 @ant-design/x 原生 FileCard 展示已生成公文与预置样稿；
 * - 收口清稿下载门禁：未勾选右侧人工清稿确认前，不暴露旁路直接下载按钮；
 * - 按当前统计范围过滤预置样稿（医院端优先展示院级样稿）。
 */
export default function RedheadReportPanel({ scope, month, templateType, overview, keyConfigured, onToast }) {
  const [reports, setReports] = useState([]);
  const [samples, setSamples] = useState([]);
  const [activeJob, setActiveJob] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [signoffStamps, setSignoffStamps] = useState({});
  const [previewModal, setPreviewModal] = useState({ open: false, loading: false, title: "", pages: [], pageCount: 0, error: "" });
  const { token } = theme.useToken();

  const loadList = async () => {
    try {
      const [rRes, sRes] = await Promise.all([api.reports(scope), api.samples()]);
      setReports(rRes.items || []);
      setSamples(sRes.items || []);
      const ready = (rRes.items || []).find((x) => x.status === "ready" && x.month === month);
      if (ready && (!activeJob || activeJob.scope !== scope || activeJob.month !== month)) {
        const det = await api.reportDetail(ready.id, scope);
        setActiveJob(det);
      }
    } catch {
      // 忽略瞬态错误
    }
  };

  useEffect(() => {
    setActiveJob(null);
    loadList();
  }, [scope, month]);

  useEffect(() => {
    if (!activeJob || !["queued", "running"].includes(activeJob.status)) return;
    const timer = setInterval(async () => {
      try {
        const det = await api.reportDetail(activeJob.id, scope);
        setActiveJob(det);
        if (det.status === "ready" || det.status === "failed") {
          loadList();
          if (det.status === "ready") {
            onToast?.("红头公文初稿已生成，请在右侧勾选清稿确认后下载。", "success");
          }
        }
      } catch {
        clearInterval(timer);
      }
    }, 1800);
    return () => clearInterval(timer);
  }, [activeJob?.id, activeJob?.status, scope]);

  const handleGenerate = async () => {
    setSubmitting(true);
    try {
      const { id } = await api.createMonthlyReport({
        scope,
        month,
        template_type: templateType,
      });
      const det = await api.reportDetail(id, scope);
      setActiveJob(det);
      loadList();
      onToast?.("已启动定期红头月报技能，正在核对统计快照并套版...", "info");
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const isProv = templateType === "provincial_monthly";
  const [yr, mo] = (month || "2026-11").split("-");
  const masthead = isProv ? "湖北省药品供需监测与智能分析简报" : `${overview?.scope_name || ""}药品供需监测简报`;
  const kpi = overview?.shortage_kpi;
  const demand = overview?.prescription_demand;
  const ms = overview?.matching_summary;
  const inv = overview?.inventory_summary;
  const draft = activeJob?.status === "ready" ? activeJob.draft : null;
  const isBusy = submitting || ["queued", "running"].includes(activeJob?.status);

  const currentStamp = activeJob ? signoffStamps[activeJob.id] || null : null;
  const downloadUrl =
    activeJob?.status === "ready"
      ? `/api/reports/${activeJob.id}/word?scope=${encodeURIComponent(scope)}`
      : null;

  const filteredSamples = useMemo(() => {
    if (isProv) return samples;
    const hospSamples = samples.filter((s) => s.filename.includes("医院") || s.filename.includes("02_"));
    return hospSamples.length > 0 ? hospSamples : samples;
  }, [samples, isProv]);

  const download = (url, title, ext = ".docx") => downloadReport(url, title, ext).catch((e) => onToast?.(e.message, "error"));

  const openRealPreview = async (title, fetcher) => {
    setPreviewModal({ open: true, loading: true, title, pages: [], pageCount: 0, error: "" });
    try {
      const data = await fetcher();
      setPreviewModal({
        open: true,
        loading: false,
        title: data.title || title,
        pages: data.pages || [],
        pageCount: data.page_count || (data.pages || []).length,
        error: "",
      });
    } catch (err) {
      setPreviewModal({ open: true, loading: false, title, pages: [], pageCount: 0, error: err.message || "页面渲染失败" });
    }
  };

  const handleApproveSignoff = () => {
    if (!activeJob) return;
    const nowStr = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    setSignoffStamps((prev) => ({
      ...prev,
      [activeJob.id]: {
        action: "已人工清稿核发",
        timestamp: nowStr,
        note: `${activeJob.title}（本页已人工确认）`,
      },
    }));
    onToast?.("清稿核发已留痕，正在下载红头 Word...", "success");
    if (downloadUrl) {
      download(downloadUrl, activeJob.title);
    }
  };

  return (
    <Row gutter={[18, 18]}>
      {/* 左：仿真 A4 红头公文实时预览 */}
      <Col xs={24} xl={15}>
        <Card
          title="红头公文 Word 在线预览（GB/T 9704 规范排版）"
          extra={
            activeJob?.status === "ready" ? (
              currentStamp ? (
                <Space size={6}>
                  <Button
                    size="small"
                    icon={<EyeOutlined />}
                    onClick={() => openRealPreview(activeJob.title, () => api.reportPreview(activeJob.id, scope))}
                  >
                    真实排版预览
                  </Button>
                  <Button
                    size="small"
                    icon={<FilePdfOutlined />}
                    onClick={() =>
                      download(`/api/reports/${activeJob.id}/pdf?scope=${encodeURIComponent(scope)}`, activeJob.title, ".pdf")
                    }
                  >
                    下载 PDF
                  </Button>
                  <Button size="small" type="primary" icon={<DownloadOutlined />} onClick={() => download(downloadUrl, activeJob.title, ".docx")}>
                    下载 .docx 清稿
                  </Button>
                </Space>
              ) : (
                <Space size={6}>
                  <Button
                    size="small"
                    icon={<EyeOutlined />}
                    onClick={() => openRealPreview(activeJob.title, () => api.reportPreview(activeJob.id, scope))}
                  >
                    真实排版预览
                  </Button>
                  <Tag variant="filled">待右侧人工清稿确认</Tag>
                </Space>
              )
            ) : null
          }
          styles={{ body: { padding: 16 } }}
        >
          <div className="redhead-paper-stage">
            <div className="redhead-paper">
              <div style={{ textAlign: "right", fontSize: 12, color: "#C00000" }}>试点模拟数据 · 药师复核清稿版</div>
              <div
                className="redhead-title"
                style={{
                  marginTop: 8,
                  textAlign: "center",
                  fontSize: 27,
                  fontWeight: 700,
                  letterSpacing: 2,
                  color: "#C00000",
                }}
              >
                {masthead}
              </div>
              <Flex justify="space-between" style={{ marginTop: 16, fontSize: 12, color: "#334155" }}>
                <span>{isProv ? `期号：鄂药监〔${yr}〕第 ${Number(mo)} 期` : `院内简报：${yr}年第 ${Number(mo)} 期`}</span>
                <span>统计截止：{overview?.as_of || "2026-11-28"}</span>
              </Flex>
              <div className="redhead-double-rule" style={{ marginTop: 8, marginBottom: 24 }} />

              <h2
                className="redhead-title"
                style={{ textAlign: "center", fontSize: 20, fontWeight: 700, color: "#0f172a", margin: 0 }}
              >
                {isProv
                  ? `${yr}年${Number(mo)}月湖北省试点医共体药品供需监测与智能分析月报`
                  : `${overview?.scope_name || ""}${yr}年${Number(mo)}月缺药监测与智能备药月报`}
              </h2>
              <p style={{ marginTop: 8, textAlign: "center", fontSize: 12, color: "#64748b" }}>
                统计期间：{overview?.period_start} 至 {overview?.as_of} ｜ 监测机构：{overview?.hospital_count || 1} 家
              </p>

              <div style={{ marginTop: 22, fontSize: 14, lineHeight: 1.9, color: "#1e293b" }}>
                <h3 className="redhead-h1" style={{ fontSize: 16, fontWeight: 700, color: "#0f172a", marginBottom: 8 }}>
                  一、本期药品供需监测总体情况
                </h3>
                <p style={{ textIndent: "2em", marginBottom: 14 }}>
                  {draft?.overview ||
                    (kpi
                      ? `${overview.period_start} 至 ${overview.as_of}，纳入监测的 ${overview.hospital_count} 家机构共新增患者缺药登记 ${kpi.registered} 笔（涉 ${kpi.varieties} 个品规），已满足 ${kpi.resolved} 笔（满足率 ${kpi.resolve_rate}%），待处理 ${kpi.pending} 笔；其中儿童用药 ${kpi.pediatric_requests} 笔、老年用药 ${kpi.elderly_requests} 笔。点击右侧按钮可调用定期月报技能起草完整四段正文并内嵌 300 DPI 图表。`
                      : "正在读取快照数据...")}
                </p>

                {kpi && inv && (
                  <div style={{ overflowX: "auto", marginBottom: 16 }}>
                    <table className="redhead-table tabular-nums">
                      <thead>
                        <tr>
                          <th>监测维度</th>
                          <th>核心指标</th>
                          <th style={{ textAlign: "right" }}>本期数值</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td style={{ fontWeight: 600 }}>患者缺药闭环</td>
                          <td>新增登记 / 已满足 / 待处理</td>
                          <td style={{ textAlign: "right", fontWeight: 600 }}>
                            {kpi.registered} / {kpi.resolved} / {kpi.pending} 笔（{kpi.resolve_rate}%）
                          </td>
                        </tr>
                        <tr>
                          <td style={{ fontWeight: 600 }}>库存与效期风险</td>
                          <td>断货高危 / 预警 / 临期批次</td>
                          <td style={{ textAlign: "right", fontWeight: 600 }}>
                            {inv.snapshot_available
                              ? `${inv.high_risk_count} / ${inv.medium_risk_count} / ${inv.near_expiry_count} 条`
                              : "本期缺少库存快照"}
                          </td>
                        </tr>
                        <tr>
                          <td style={{ fontWeight: 600 }}>门急诊需求与撮合</td>
                          <td>脱敏处方 / 发药包装 / 可撮合调剂</td>
                          <td style={{ textAlign: "right", fontWeight: 600 }}>
                            {demand?.total_pres_count ?? 0} 张 / {demand?.total_disp_qty ?? 0} / {ms?.match_count ?? 0} 组
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}

                {draft && (
                  <>
                    <h3 className="redhead-h1" style={{ fontSize: 16, fontWeight: 700, color: "#0f172a", marginBottom: 6 }}>
                      二、按治疗领域与重点人群供需分析
                    </h3>
                    <p style={{ textIndent: "2em", marginBottom: 14 }}>{draft.disease_population_analysis}</p>
                    <h3 className="redhead-h1" style={{ fontSize: 16, fontWeight: 700, color: "#0f172a", marginBottom: 6 }}>
                      三、未来 14 天断货预警与跨院余缺撮合
                    </h3>
                    <p style={{ textIndent: "2em", marginBottom: 14 }}>{draft.forecast_and_matching}</p>
                    <h3 className="redhead-h1" style={{ fontSize: 16, fontWeight: 700, color: "#0f172a", marginBottom: 6 }}>
                      四、临床备选核查要点与下阶段跟进清单
                    </h3>
                    <p style={{ textIndent: "2em", marginBottom: 14 }}>{draft.followup_actions}</p>
                  </>
                )}

                <div
                  style={{
                    marginTop: 18,
                    borderLeft: "3px solid #18181b",
                    background: "#f8fafc",
                    padding: "10px 14px",
                    fontSize: 12,
                    lineHeight: 1.7,
                    color: "#475569",
                  }}
                >
                  <strong style={{ color: "#0f172a" }}>统计口径声明：</strong>
                  导出 Word 内嵌 3 张 300 DPI 图表及 2 张跨页附表；诊断处方变化不等同于地区发病率；临床备选与调剂建议须经医师及药师确认。
                </div>
              </div>
            </div>
          </div>
        </Card>
      </Col>

      {/* 右：出稿控制 + 人工清稿核发确认卡 + Ant Design X FileCard 列表 */}
      <Col xs={24} xl={9}>
        <Space orientation="vertical" size={14} style={{ width: "100%" }}>
          <Card title="定期红头月报编制" size="small">
            <Space orientation="vertical" size={12} style={{ width: "100%" }}>
              <Text type="secondary" style={{ fontSize: 12.5 }}>
                调用 <Text code>/monthly-redhead-report</Text>：锁定快照 → 四段公文起草 → 数字白名单核验 → 套版生成带图表{" "}
                <Text code>.docx</Text>。
              </Text>

              <Button
                type="primary"
                block
                icon={<FileTextOutlined />}
                loading={isBusy}
                disabled={!keyConfigured}
                onClick={handleGenerate}
              >
                {isBusy ? "正在核对快照并排版 Word..." : `生成 ${yr}年${Number(mo)}月 红头 Word`}
              </Button>

              {isBusy && (
                <Alert
                  type="info"
                  showIcon
                  icon={<Spin size="small" />}
                  title="正在执行数字白名单核对与 Word 套版渲染"
                />
              )}

              {!keyConfigured && (
                <Alert
                  type="warning"
                  showIcon
                  title="未配置模型 API Key"
                  description="在运营后台「模型与密钥配置」或项目 .env 填写后可现场生成动态月报；下方预置红头样稿可直接下载查看。"
                />
              )}

              {activeJob?.status === "failed" && (
                <Alert type="error" showIcon title="生成失败" description={activeJob.error} />
              )}
            </Space>
          </Card>

          {activeJob?.status === "ready" && (
            <ApprovalCard
              title="红头公文清稿核发确认"
              riskLevel="medium"
              riskLabel="出稿人工把关"
              summary={`待核发：${activeJob.title}.docx（覆盖 ${overview?.hospital_count || 1} 家机构，截至 ${overview?.as_of || "2026-11-28"}）`}
              checks={[
                { label: "请逐项核对正文指标、机构、月份与对应事实快照", status: "warn" },
                { label: "处方明细身份证号已脱敏，正文仅呈现群体汇总指标", status: "ok" },
                { label: "已附试点样本范围及「处方诊断不等同发病率」口径提示", status: "warn" },
              ]}
              confirmCheckboxText="我已核对公文数据口径与页眉期号，批准下载正式清稿"
              approveText="确认核发并下载 .docx"
              resolvedStamp={currentStamp}
              onApprove={handleApproveSignoff}
              onReopen={() =>
                setSignoffStamps((prev) => {
                  const copy = { ...prev };
                  delete copy[activeJob.id];
                  return copy;
                })
              }
            />
          )}

          <Card title={`本会话生成记录（${reports.length}）`} size="small">
            {reports.length === 0 ? (
              <Text type="secondary" style={{ fontSize: 12 }}>
                尚未新生成报告，可点击上方按钮现场起草，或直接查看下方预置样稿。
              </Text>
            ) : (
              <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                {reports.slice(0, 6).map((r) => {
                  const approved = Boolean(signoffStamps[r.id]);
                  return (
                    <FileCard
                      key={r.id}
                      size="small"
                      icon="word"
                      loading={r.status === "running" || r.status === "queued"}
                      name={`${r.title}.docx`}
                      description={`${r.created_at.slice(5, 16).replace("T", " ")} · ${
                        r.status === "ready" ? (approved ? "已核发可下载" : "点击预览并完成清稿确认") : "排版中"
                      }`}
                      style={{
                        cursor: "pointer",
                        border:
                          activeJob?.id === r.id
                            ? `1.5px solid ${token.colorPrimary}`
                            : `1px solid ${token.colorBorderSecondary}`,
                      }}
                      onClick={async () => {
                        const det = await api.reportDetail(r.id, scope);
                        setActiveJob(det);
                        if (r.status === "ready" && approved) {
                          download(`/api/reports/${r.id}/word?scope=${encodeURIComponent(scope)}`, r.title);
                        }
                      }}
                    />
                  );
                })}
              </Space>
            )}
          </Card>

          <Card title={`预置红头 Word 样稿（${filteredSamples.length}）`} size="small">
            <Space orientation="vertical" size={8} style={{ width: "100%" }}>
              {filteredSamples.map((s) => (
                <FileCard
                  key={s.filename}
                  size="small"
                  icon="word"
                  name={s.filename}
                  description={s.snapshot_id && `数据快照 ${s.snapshot_id}`}
                  byte={Math.round((s.size_kb || 0) * 1024)}
                  style={{ cursor: "pointer" }}
                  onClick={() => {
                    window.location.href = s.download_url;
                  }}
                />
              ))}
            </Space>
          </Card>
        </Space>
      </Col>

      <Modal
        open={previewModal.open}
        title={`${previewModal.title}（本地 Office 引擎渲染${previewModal.pageCount ? ` · 共 ${previewModal.pageCount} 页` : ""}）`}
        width={860}
        footer={<Button onClick={() => setPreviewModal((prev) => ({ ...prev, open: false }))}>关闭</Button>}
        onCancel={() => setPreviewModal((prev) => ({ ...prev, open: false }))}
        destroyOnHidden
      >
        {previewModal.loading ? (
          <Flex vertical align="center" justify="center" gap={12} style={{ padding: "56px 0" }}>
            <Spin size="large" />
            <Text type="secondary">正在调用本地 Office 引擎渲染公文页面...</Text>
          </Flex>
        ) : previewModal.error ? (
          <Alert type="warning" showIcon title="无法预览文档页面" description={previewModal.error} />
        ) : (
          <div className="wb-office-preview-pages">
            <Image.PreviewGroup>
              {previewModal.pages.map((p) => (
                <div key={p.index} className="wb-office-page-card">
                  <Image src={p.url} alt={`第 ${p.page} 页`} width="100%" style={{ display: "block" }} />
                  <div className="wb-office-page-label">
                    第 {p.page} / {previewModal.pageCount} 页
                  </div>
                </div>
              ))}
            </Image.PreviewGroup>
          </div>
        )}
      </Modal>
    </Row>
  );
}
