import React from "react";
import { Alert, Button, Card, Descriptions, Flex, Space, Tag, Typography, theme } from "antd";
import { BookOutlined, CheckCircleOutlined, ExclamationCircleOutlined } from "@ant-design/icons";
import { SubPageHeader } from "../SubPageContext";

const { Text } = Typography;

const SEVERITY_COLORS = {
  禁用: "error",
  重度: "error",
  警示: "warning",
  合理: "success",
};

const POPUP_TYPE_COLORS = {
  拦截: "error",
  警示: "warning",
};

function extractMonographDosageExcerpt(dosage) {
  if (!dosage) return "详见药品说明书用法用量条款";
  const cleaned = String(dosage)
    .replace(/^【?用法用量】?[:：]?\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "详见药品说明书用法用量条款";
  if (cleaned.length <= 96) return cleaned;
  const firstBreak = cleaned.search(/[。；;]/);
  if (firstBreak >= 18 && firstBreak <= 96) {
    return cleaned.slice(0, firstBreak + 1);
  }
  return `${cleaned.slice(0, 92)}…`;
}

function resolvePrescriptionBadge(record) {
  if (record?.is_narcotic) {
    return { label: "麻·精一", tone: "narcotic", docTitle: "麻醉/第一类精神药品处方笺" };
  }
  if (record?.is_psychotropic) {
    return { label: "精二", tone: "psychotropic", docTitle: "第二类精神药品处方笺" };
  }
  if (record?.visit_type === "急诊") {
    return { label: "急诊", tone: "emergency", docTitle: "急诊处方笺" };
  }
  return { label: "普通", tone: "regular", docTitle: "门诊处方笺" };
}

/**
 * 处方详情下级完整页：左侧仿医疗机构标准处方笺（含说明书参考用法简摘与医保码核对），
 * 右侧呈现省卫健委处方核查意见（依据：药品说明书 + 省级自定义审方规则）。
 */
export default function PrescriptionSheetPage({
  record,
  breadcrumbs = [],
  onBack,
  onOpenMonograph,
}) {
  const { token } = theme.useToken();
  if (!record) return null;

  const isFlagged = Boolean(record.is_flagged ?? (record.severity && record.severity !== "合理"));
  const matchedRules = record.matched_rules || [];
  const rxMeta = resolvePrescriptionBadge(record);
  const dosageExcerpt = extractMonographDosageExcerpt(record.dosage);
  const pharStatus = String(record.phar_status || "").trim() || "系统自动通过";
  const regionalReview = record.regional_review || {
    center_name: record.ygt_name ? `${record.ygt_name}区域审方中心` : "县域医共体区域审方中心",
    system_result: !isFlagged
      ? "初审通过"
      : pharStatus.includes("系统拦截")
        ? "系统黑灯拦截"
        : pharStatus.includes("药师干预")
          ? "弹窗警示 · 药师干预通过"
          : "系统自动放行（未拦截）",
    result_tone: !isFlagged ? "success" : pharStatus.includes("药师干预") ? "warning" : "error",
    system_warn_level: !isFlagged
      ? "合理"
      : (record.drug_warn_level && record.drug_warn_level !== "合理"
          ? record.drug_warn_level
          : record.severity || "警示"),
    phar_status: pharStatus,
    detail: !isFlagged
      ? "区域审方中心系统前置规则校验通过，自动放行发药。"
      : pharStatus.includes("系统拦截")
        ? "开方提交时触发区域审方中心强拦截规则，系统已阻断发药并退回临床医师作废重开。"
        : pharStatus.includes("药师干预")
          ? "开方时触发区域审方中心警示并转药师复核，经修改处方后放行。"
          : "开方时区域系统自动通过，经省级双轨抽查复核检出。",
    audit_date: record.pres_date || "",
  };
  const patientSummary = [
    record.gender,
    record.age_group,
    record.patient_hash ? `脱敏 #${String(record.patient_hash).slice(0, 8)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <SubPageHeader
        breadcrumbs={breadcrumbs}
        title={`处方详情 · ${record.pres_no}`}
        tags={
          <Space size={6} wrap>
            <Tag color={SEVERITY_COLORS[record.severity] || (isFlagged ? "warning" : "success")} style={{ margin: 0 }}>
              {isFlagged ? `风险等级：${record.severity}` : "核查通过 · 合理"}
            </Tag>
            {record.track_monograph && (
              <Tag color="blue" style={{ margin: 0 }}>说明书命中</Tag>
            )}
            {(record.matched_rule_codes || []).map((code) => (
              <Tag key={code} color="purple" style={{ margin: 0 }}>省规 {code}</Tag>
            ))}
            {record.is_fake_code && (
              <Tag color="error" style={{ margin: 0 }}>假医保码占位</Tag>
            )}
          </Space>
        }
        onBack={onBack}
        extra={
          record.std_drug_id && (
            <Button
              type="primary"
              icon={<BookOutlined />}
              onClick={() => onOpenMonograph?.(record.std_drug_id)}
            >
              查看完整药品说明书
            </Button>
          )
        }
      />

      <div className="wb-rx-workspace">
        {/* 左侧：标准医疗机构处方笺（固定可视，不随右侧长核查内容滚动） */}
        <div className="wb-rx-pane-left">
          <article className={`wb-rx-paper is-${rxMeta.tone}`}>
            <div className="wb-rx-top-stripe" />

            <div className="wb-rx-header">
              <div className="wb-rx-stamp-wrap">
                <span className={`wb-rx-stamp is-${rxMeta.tone}`}>{rxMeta.label}</span>
              </div>
              <div className="wb-rx-hosp-row">
                <span className="wb-rx-hosp-name">{record.hospital}</span>
                {record.hosp_level && (
                  <Tag style={{ margin: 0, fontSize: 11 }}>{record.hosp_level}</Tag>
                )}
              </div>
              <div className="wb-rx-doc-title">{rxMeta.docTitle}</div>
              <div className="wb-rx-serial-row tabular-nums">
                <span>处方号：<strong>{record.pres_no}</strong></span>
                <span>开具日期：<strong>{record.pres_date || "—"}</strong></span>
              </div>
            </div>

            {/* 处方前记 */}
            <div className="wb-rx-meta-grid">
              <div className="wb-rx-field">
                <span className="wb-rx-field-label">患者</span>
                <span className="wb-rx-field-val">{patientSummary || "已脱敏"}</span>
              </div>
              <div className="wb-rx-field">
                <span className="wb-rx-field-label">科别</span>
                <span className="wb-rx-field-val">{record.dept_name || "全科门诊"}</span>
              </div>
              <div className="wb-rx-field">
                <span className="wb-rx-field-label">费别 / 就诊</span>
                <span className="wb-rx-field-val">{record.visit_type || "门诊"} · 医保脱敏抽查样本</span>
              </div>
              <div className="wb-rx-field is-full">
                <span className="wb-rx-field-label">临床诊断</span>
                <span className="wb-rx-field-val">
                  <strong>{record.diag_name || "—"}</strong>
                  {record.diag_code ? (
                    <span className="wb-rx-icd tabular-nums">ICD-10: {record.diag_code}</span>
                  ) : null}
                </span>
              </div>
            </div>

            {/* 处方正文 Rp */}
            <div className="wb-rx-body">
              <div className="wb-rx-rp-symbol" aria-label="处方正文 Rp">Rp</div>

              <div className="wb-rx-item">
                <div className="wb-rx-item-head">
                  <div className="wb-rx-item-title">
                    <span className="wb-rx-item-idx">1.</span>
                    <button
                      type="button"
                      className="wb-drug-link wb-rx-drug-name"
                      onClick={() => onOpenMonograph?.(record.std_drug_id)}
                    >
                      {record.common_name}
                    </button>
                    {record.trade_name && (
                      <span className="wb-rx-trade-name">（{record.trade_name}）</span>
                    )}
                    <span className="wb-rx-spec">
                      {[record.spec, record.dose_form, record.release_type].filter(Boolean).join(" · ")}
                    </span>
                    {record.storage_mode === "cold_chain" && (
                      <Tag color="error" style={{ margin: 0, fontSize: 11 }}>2-8℃冷链</Tag>
                    )}
                  </div>
                  <div className="wb-rx-qty tabular-nums">
                    × {record.disp_qty}{record.disp_unit}
                  </div>
                </div>

                <div className="wb-rx-sig">
                  <span className="wb-rx-sig-label">Sig.（说明书参考用法）：</span>
                  <span className="wb-rx-sig-text">{dosageExcerpt}</span>
                </div>

                <div className="wb-rx-item-meta">
                  <span>批准文号：{record.license_info || "—"}</span>
                  <span>药理分类：{record.category_l1 || "—"}</span>
                  <span>储运条件：{record.storage_note || "常温密封"}</span>
                </div>

                <div className={`wb-rx-code-box ${record.is_fake_code ? "is-error" : ""}`}>
                  <div className="wb-rx-code-row">
                    <span className="wb-rx-code-label">原始上报医保码</span>
                    <span className="wb-rx-code-val tabular-nums">
                      <Text
                        style={{
                          color: record.is_fake_code ? token.colorError : token.colorText,
                          wordBreak: "break-all",
                          fontSize: 12.5,
                        }}
                      >
                        {record.raw_drug_code || "—"}
                      </Text>
                      {record.is_fake_code && (
                        <Tag color="error" style={{ marginLeft: 8, marginInlineEnd: 0 }}>
                          23位全1异常占位码
                        </Tag>
                      )}
                    </span>
                  </div>
                  <div className="wb-rx-code-row">
                    <span className="wb-rx-code-label">国家标准医保码</span>
                    <span className="wb-rx-code-val tabular-nums">
                      <Text style={{ color: token.colorSuccess, wordBreak: "break-all", fontSize: 12.5 }}>
                        {record.std_medicare_code || "—"}
                      </Text>
                    </span>
                  </div>
                </div>
              </div>

              <div className="wb-rx-blank-line">
                <span>（以下空白）</span>
              </div>
            </div>

            {/* 处方后记 */}
            <div className="wb-rx-footer">
              <div>
                <span className="wb-rx-footer-label">开方医师：</span>
                <span>已脱敏</span>
              </div>
              <div>
                <span className="wb-rx-footer-label">审核/调配药师：</span>
                <span>已脱敏</span>
              </div>
              <div>
                <span className="wb-rx-footer-label">院内审方处置：</span>
                <strong>{record.phar_status || "—"}</strong>
              </div>
            </div>
          </article>
        </div>

        {/* 右侧：省卫健委处方核查意见（独立纵向滚动） */}
        <div className="wb-rx-pane-right">
          <Space orientation="vertical" size={16} style={{ width: "100%" }}>
            <Alert
              type={isFlagged ? (record.severity === "警示" ? "warning" : "error") : "success"}
              showIcon
              icon={isFlagged ? <ExclamationCircleOutlined /> : <CheckCircleOutlined />}
              title={
                <Flex justify="space-between" align="center" gap={8} wrap="wrap">
                  <span>{isFlagged ? `检出问题：${record.problem_summary}` : "处方核查通过 · 合理"}</span>
                  <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                    核查依据：药品说明书 + 省自定义规则
                  </Text>
                </Flex>
              }
              description={
                isFlagged
                  ? (record.gap_reason || record.monograph_basis || "该处方命中药品说明书或省级自定义审方红线，请结合区域审方中心审核结果复核。")
                  : "药品说明书与当前生效的省级自定义审方规则核查均通过，未发现配伍禁忌、超适应症、重复用药或假医保码占位。"
              }
            />

            <Card
              size="small"
              title="区域审方中心系统审核结果"
              extra={
                <Tag color={regionalReview.result_tone || "default"} style={{ marginInlineEnd: 0 }}>
                  {regionalReview.system_result}
                </Tag>
              }
            >
              <Descriptions size="small" column={1} bordered>
                <Descriptions.Item label="审方中心">{regionalReview.center_name}</Descriptions.Item>
                <Descriptions.Item label="系统初审结论">
                  <Space size={6} wrap>
                    <Tag color={regionalReview.result_tone || "default"} style={{ marginInlineEnd: 0 }}>
                      {regionalReview.system_result}
                    </Tag>
                    {regionalReview.system_warn_level && regionalReview.system_warn_level !== "合理" && (
                      <Tag
                        color={SEVERITY_COLORS[regionalReview.system_warn_level] || "warning"}
                        style={{ marginInlineEnd: 0 }}
                      >
                        警示级别：{regionalReview.system_warn_level}
                      </Tag>
                    )}
                    {regionalReview.audit_date && (
                      <Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>
                        审方日期 {regionalReview.audit_date}
                      </Text>
                    )}
                  </Space>
                </Descriptions.Item>
                <Descriptions.Item label="审方处置结果">
                  <Text strong>{regionalReview.phar_status}</Text>
                  {regionalReview.detail && (
                    <div style={{ fontSize: 12.5, color: token.colorTextSecondary, marginTop: 4 }}>
                      {regionalReview.detail}
                    </div>
                  )}
                </Descriptions.Item>
              </Descriptions>
            </Card>

            {isFlagged && (
              <Card size="small" title="省级双轨复核与说明书依据">
                <Descriptions size="small" column={1} bordered>
                  <Descriptions.Item label="检出问题描述">
                    <Text strong style={{ color: token.colorError }}>{record.problem_summary}</Text>
                  </Descriptions.Item>
                  {record.gap_reason && (
                    <Descriptions.Item label="规则触发说明">
                      {record.gap_reason}
                    </Descriptions.Item>
                  )}
                  <Descriptions.Item label="说明书核查依据">
                    {record.monograph_basis || "—"}
                  </Descriptions.Item>
                </Descriptions>
              </Card>
            )}

            {matchedRules.length > 0 && (
              <Card size="small" title={`命中的省级自定义审核规则（${matchedRules.length} 条）`}>
                <Space orientation="vertical" size={10} style={{ width: "100%" }}>
                  {matchedRules.map((rule) => (
                    <div key={rule.rule_code} className="wb-compare-tile">
                      <Flex justify="space-between" align="center" gap={8} wrap="wrap">
                        <Space size={6}>
                          <Text strong className="wb-code-nowrap">{rule.rule_code}</Text>
                          <Text strong>{rule.rule_name}</Text>
                        </Space>
                        <Space size={4}>
                          {rule.popup_type && (
                            <Tag color={POPUP_TYPE_COLORS[rule.popup_type] || "default"} style={{ marginInlineEnd: 0 }}>
                              {rule.popup_type}
                            </Tag>
                          )}
                          <Tag color={SEVERITY_COLORS[rule.severity] || "default"} style={{ marginInlineEnd: 0 }}>
                            {rule.category || rule.severity}
                          </Tag>
                        </Space>
                      </Flex>
                      <div style={{ fontSize: 12.5, color: token.colorTextSecondary, marginTop: 6, lineHeight: 1.55 }}>
                        提示内容：{rule.condition_desc}
                      </div>
                      {rule.reference_basis && (
                        <div style={{ fontSize: 12, color: token.colorTextTertiary, marginTop: 4 }}>
                          参考依据：{rule.reference_basis}
                        </div>
                      )}
                      {rule.action_advice && (
                        <div style={{ fontSize: 12.5, color: token.colorPrimary, marginTop: 4 }}>
                          处置要求：{rule.action_advice}
                        </div>
                      )}
                    </div>
                  ))}
                </Space>
              </Card>
            )}

            {(record.indication || record.dosage || record.contraindication || record.interaction) && (
              <Card
                size="small"
                title="关联药品说明书核心条款节选"
                extra={
                  record.std_drug_id && (
                    <Button type="link" size="small" style={{ padding: 0 }} onClick={() => onOpenMonograph?.(record.std_drug_id)}>
                      查看完整说明书
                    </Button>
                  )
                }
              >
                <Descriptions size="small" column={1} bordered>
                  {record.indication && <Descriptions.Item label="适应症">{record.indication}</Descriptions.Item>}
                  {record.dosage && <Descriptions.Item label="用法用量">{record.dosage}</Descriptions.Item>}
                  {record.contraindication && <Descriptions.Item label="禁忌">{record.contraindication}</Descriptions.Item>}
                  {record.interaction && <Descriptions.Item label="药物相互作用">{record.interaction}</Descriptions.Item>}
                </Descriptions>
              </Card>
            )}
          </Space>
        </div>
      </div>
    </>
  );
}
