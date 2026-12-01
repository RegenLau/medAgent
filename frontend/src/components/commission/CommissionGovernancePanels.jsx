import React, { useEffect, useMemo, useState } from "react";
import {
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import {
  AlertOutlined,
  AppstoreOutlined,
  AuditOutlined,
  BankOutlined,
  BarChartOutlined,
  CheckCircleOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  EditOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  FireOutlined,
  LineChartOutlined,
  MedicineBoxOutlined,
  PauseCircleOutlined,
  PieChartOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RadarChartOutlined,
  ReloadOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SettingOutlined,
  TableOutlined,
} from "@ant-design/icons";
import { api } from "../../api";
import { MultiLineTrendChart, SectionTitle, StackedCompositionBar, TargetBar, TargetLegend } from "./CommissionCharts";

const { Text } = Typography;

const SEVERITY_COLORS = {
  禁用: "error",
  重度: "volcano",
  警示: "warning",
  合理: "success",
};

const ISSUE_COLORS = {
  假医保码占位: "error",
  规格书写不规范: "warning",
  商品名混填: "processing",
  缺失警示标注: "purple",
  重复建档: "volcano",
  正常映射: "success",
};

const ISSUE_BAR_TONE = {
  假医保码占位: "red",
  规格书写不规范: "amber",
  商品名混填: "blue",
  缺失警示标注: "purple",
  重复建档: "amber",
};

const SYNDROME_COLORS = {
  red: "error",
  amber: "warning",
  normal: "success",
  paused: "default",
  drop: "default",
};

const SYNDROME_TONE = {
  red: "red",
  amber: "amber",
  normal: "green",
  paused: "muted",
  drop: "muted",
};

function fmtSignedPct(val) {
  if (val == null || Number.isNaN(Number(val))) return "—";
  const num = Number(val);
  return `${num > 0 ? "+" : ""}${num.toFixed(1)}%`;
}

function previewSyndromeAlert(yoyPct, momPct, ruleVals) {
  if (!ruleVals?.enabled) {
    return { level: "paused", label: "已暂停监测" };
  }
  const yoy = yoyPct != null ? Number(yoyPct) : 0;
  const mom = momPct != null ? Number(momPct) : 0;
  const redYoy = Number(ruleVals?.red_yoy_pct ?? 35);
  const redMom = Number(ruleVals?.red_mom_pct ?? 30);
  const amberYoy = Number(ruleVals?.amber_yoy_pct ?? 18);
  const amberMom = Number(ruleVals?.amber_mom_pct ?? 15);
  if (yoy >= redYoy || mom >= redMom) {
    return { level: "red", label: "红色高预警" };
  }
  if (yoy >= amberYoy || mom >= amberMom) {
    return { level: "amber", label: "橙色关注" };
  }
  return { level: "normal", label: "绿色平稳" };
}

/**
 * 全链路共用的完整处方详情抽屉（支持问题处方与合理处方，展示就诊、药品编码、双轨审方与说明书核心条款）
 */
function PrescriptionDetailDrawer({ record, onClose, onOpenMonograph }) {
  const { token } = theme.useToken();
  const isFlagged = Boolean(record?.is_flagged ?? (record?.severity && record.severity !== "合理"));
  const matchedRules = record?.matched_rules || [];

  return (
    <Drawer
      title={record ? `处方详情 · ${record.pres_no}` : "处方详情"}
      open={Boolean(record)}
      onClose={onClose}
      styles={{ wrapper: { width: 680 } }}
      extra={
        record?.std_drug_id && (
          <Button size="small" type="primary" onClick={() => onOpenMonograph?.(record.std_drug_id)}>
            查看完整药品说明书
          </Button>
        )
      }
    >
      {record && (
        <Space orientation="vertical" size={14} style={{ width: "100%" }}>
          <Flex align="center" justify="space-between" wrap="wrap" gap={8}>
            <Flex gap={6} wrap="wrap" align="center">
              <Tag color={SEVERITY_COLORS[record.severity] || (isFlagged ? "warning" : "success")} variant="filled" style={{ marginInlineEnd: 0 }}>
                {isFlagged ? `风险等级：${record.severity}` : "双轨核查通过 · 合理"}
              </Tag>
              {record.track_monograph && (
                <Tag color="blue" variant="filled" style={{ marginInlineEnd: 0 }}>
                  说明书核查命中
                </Tag>
              )}
              {(record.matched_rule_codes || []).map((c) => (
                <Tag key={c} color="purple" variant="filled" style={{ marginInlineEnd: 0 }}>
                  省规 {c}
                </Tag>
              ))}
              {record.is_fake_code && (
                <Tag color="error" variant="filled" style={{ marginInlineEnd: 0 }}>
                  假医保码占位
                </Tag>
              )}
            </Flex>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {[record.visit_type, record.dept_name].filter(Boolean).join(" · ") || "门急诊处方"}
            </Text>
          </Flex>

          <Descriptions size="small" column={2} bordered title="一、就诊与处方基本信息">
            <Descriptions.Item label="处方号">
              <Text strong className="wb-code-nowrap">{record.pres_no}</Text>
            </Descriptions.Item>
            <Descriptions.Item label="开方日期">{record.pres_date}</Descriptions.Item>
            <Descriptions.Item label="医疗机构" span={2}>
              <Flex align="center" gap={6} wrap="wrap">
                <Text strong>{record.hospital}</Text>
                {record.hosp_level && <Tag variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>{record.hosp_level}</Tag>}
              </Flex>
            </Descriptions.Item>
            <Descriptions.Item label="就诊类型与科室">
              {[record.visit_type, record.dept_name].filter(Boolean).join(" · ") || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="脱敏患者信息">
              {[record.gender, record.age_group, record.patient_hash ? `#${String(record.patient_hash).slice(0, 8)}` : ""].filter(Boolean).join(" · ")}
            </Descriptions.Item>
            <Descriptions.Item label="临床诊断" span={2}>
              {record.diag_name}
              {record.diag_code ? <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>ICD: {record.diag_code}</Text> : null}
            </Descriptions.Item>
            <Descriptions.Item label="发药数量">
              <Text strong className="tabular-nums">{record.disp_qty}{record.disp_unit}</Text>
            </Descriptions.Item>
            <Descriptions.Item label="基层审方处置">{record.phar_status || "—"}</Descriptions.Item>
          </Descriptions>

          <Descriptions size="small" column={2} bordered title="二、药品与国家标准码核对">
            <Descriptions.Item label="标准通用名" span={2}>
              <Flex align="center" gap={8} wrap="wrap">
                <button
                  type="button"
                  className="wb-drug-link"
                  style={{ fontSize: 13.5 }}
                  onClick={() => onOpenMonograph?.(record.std_drug_id)}
                >
                  {record.common_name}
                </button>
                {record.trade_name && <Text type="secondary" style={{ fontSize: 12 }}>（{record.trade_name}）</Text>}
                {record.storage_mode === "cold_chain" && (
                  <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11 }}>2-8℃冷链</Tag>
                )}
              </Flex>
            </Descriptions.Item>
            <Descriptions.Item label="规格与剂型">
              {[record.spec, record.dose_form, record.release_type].filter(Boolean).join(" · ")}
            </Descriptions.Item>
            <Descriptions.Item label="药理分类">{record.category_l1 || "—"}</Descriptions.Item>
            <Descriptions.Item label="批准文号">{record.license_info || "—"}</Descriptions.Item>
            <Descriptions.Item label="储运条件">{record.storage_note || "常温密封"}</Descriptions.Item>
            <Descriptions.Item label="原始上报医保码" span={2}>
              <Text
                className="tabular-nums"
                style={{ color: record.is_fake_code ? token.colorError : token.colorText, wordBreak: "break-all" }}
              >
                {record.raw_drug_code || "—"}
              </Text>
              {record.is_fake_code && (
                <Tag color="error" variant="filled" style={{ marginLeft: 8 }}>23位全1异常占位码</Tag>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="国家标准医保码" span={2}>
              <Text className="tabular-nums" style={{ color: token.colorSuccess, wordBreak: "break-all" }}>
                {record.std_medicare_code || "—"}
              </Text>
            </Descriptions.Item>
          </Descriptions>

          <Descriptions size="small" column={1} bordered title="三、双轨审方核查结论">
            {isFlagged ? (
              <>
                <Descriptions.Item label="检出问题描述">
                  <Text strong style={{ color: token.colorError }}>{record.problem_summary}</Text>
                </Descriptions.Item>
                <Descriptions.Item label="基层审方缺陷">
                  <div>{record.grassroots_gap || "—"}</div>
                  {record.gap_reason && (
                    <div style={{ fontSize: 12, color: token.colorTextSecondary, marginTop: 4 }}>{record.gap_reason}</div>
                  )}
                </Descriptions.Item>
                <Descriptions.Item label="说明书核查依据">{record.monograph_basis || "—"}</Descriptions.Item>
              </>
            ) : (
              <Descriptions.Item label="核查结果">
                <Text style={{ color: token.colorSuccess }}>
                  药品说明书与当前生效的省级自定义审核规则双轨核查均通过，未发现配伍禁忌、超适应症、重复用药或假医保码占位。
                </Text>
              </Descriptions.Item>
            )}
          </Descriptions>

          {matchedRules.length > 0 && (
            <Card size="small" title={`命中的省级自定义审核规则（${matchedRules.length} 条）`}>
              <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                {matchedRules.map((rule) => (
                  <div key={rule.rule_code} className="wb-compare-tile">
                    <Flex justify="space-between" align="center" gap={8} wrap="wrap">
                      <Space size={6}>
                        <Text strong className="wb-code-nowrap">{rule.rule_code}</Text>
                        <Text strong>{rule.rule_name}</Text>
                      </Space>
                      <Tag color={SEVERITY_COLORS[rule.severity] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
                        {rule.severity}
                      </Tag>
                    </Flex>
                    <div style={{ fontSize: 12, color: token.colorTextSecondary, marginTop: 4 }}>
                      触发口径：{rule.condition_desc}
                    </div>
                    {rule.action_advice && (
                      <div style={{ fontSize: 12, color: token.colorPrimary, marginTop: 2 }}>
                        处置建议：{rule.action_advice}
                      </div>
                    )}
                  </div>
                ))}
              </Space>
            </Card>
          )}

          {(record.indication || record.dosage || record.contraindication || record.interaction) && (
            <Descriptions size="small" column={1} bordered title="四、关联药品说明书核心条款节选">
              {record.indication && <Descriptions.Item label="适应症">{record.indication}</Descriptions.Item>}
              {record.dosage && <Descriptions.Item label="用法用量">{record.dosage}</Descriptions.Item>}
              {record.contraindication && <Descriptions.Item label="禁忌">{record.contraindication}</Descriptions.Item>}
              {record.interaction && <Descriptions.Item label="药物相互作用">{record.interaction}</Descriptions.Item>}
            </Descriptions>
          )}
        </Space>
      )}
    </Drawer>
  );
}

/**
 * 卫健委数据台账 · 1.1 目录治理（可视化进度 + 异常分布 + 完整标注对照表）
 */
export function CatalogGovernancePanel({ data, loading, onOpenMonograph }) {
  const { token } = theme.useToken();
  const [viewMode, setViewMode] = useState("board");
  const [tableTab, setTableTab] = useState("issues_only");
  const [issueTypeFilter, setIssueTypeFilter] = useState("");
  const [query, setQuery] = useState("");
  const [selectedOrg, setSelectedOrg] = useState(null);
  const [orgDrawerFilter, setOrgDrawerFilter] = useState("all");
  const [orgDrawerQuery, setOrgDrawerQuery] = useState("");
  const [selectedRecord, setSelectedRecord] = useState(null);

  const sm = data?.summary || {};
  const byOrg = data?.by_org || [];
  const items = data?.items || [];

  const issueBreakdown = useMemo(() => {
    const counts = new Map();
    for (const r of items) {
      if (!r.issue_type || r.issue_type === "正常映射") continue;
      counts.set(r.issue_type, (counts.get(r.issue_type) || 0) + 1);
    }
    const list = Array.from(counts.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count);
    const total = list.reduce((s, x) => s + x.count, 0) || 1;
    const maxCount = Math.max(1, ...list.map((x) => x.count));
    return list.map((x) => ({
      ...x,
      pct: Math.round((x.count / total) * 100),
      barPct: Math.round((x.count / maxCount) * 100),
    }));
  }, [items]);

  const tabCounts = useMemo(() => {
    let issues = 0;
    let pending = 0;
    for (const r of items) {
      if (r.issue_type !== "正常映射") issues += 1;
      if (r.governance_status === "待人工复核") pending += 1;
    }
    return { all: items.length, issues, pending };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((r) => {
      if (tableTab === "issues_only" && r.issue_type === "正常映射") return false;
      if (tableTab === "pending" && r.governance_status !== "待人工复核") return false;
      if (issueTypeFilter && r.issue_type !== issueTypeFilter) return false;
      if (q) {
        const hay = `${r.hospital} ${r.raw_drug_name} ${r.std_common_name} ${r.raw_medicare_code} ${r.std_medicare_code} ${r.issue_type} ${r.cleaned_summary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, tableTab, issueTypeFilter, query]);

  const orgDrawerItems = useMemo(() => {
    if (!selectedOrg) return [];
    const q = orgDrawerQuery.trim().toLowerCase();
    return items.filter((r) => {
      if (r.std_org_id !== selectedOrg.std_org_id && r.hospital !== selectedOrg.hospital) return false;
      if (orgDrawerFilter === "issues_only" && r.issue_type === "正常映射") return false;
      if (orgDrawerFilter === "待人工复核" && r.governance_status !== "待人工复核") return false;
      if (q) {
        const hay = `${r.raw_drug_name} ${r.std_common_name} ${r.raw_spec} ${r.std_spec} ${r.raw_medicare_code} ${r.std_medicare_code} ${r.issue_type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, selectedOrg, orgDrawerFilter, orgDrawerQuery]);

  if (!data && !loading) {
    return <Empty description="暂无药品目录数据治理记录" />;
  }

  const recordColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 208,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.hospital}>{r.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.raw_his_code}</div>
        </div>
      ),
    },
    {
      title: "院内原始 HIS 目录（治理前）",
      key: "raw",
      width: 186,
      render: (_, r) => {
        const isFakeCode = String(r.raw_medicare_code || "").startsWith("111111");
        return (
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12.5, fontWeight: 500, color: r.issue_type === "商品名混填" ? token.colorError : token.colorText, wordBreak: "break-word" }}>
              {r.raw_drug_name}
            </div>
            <div style={{ fontSize: 11, color: r.issue_type === "规格书写不规范" ? token.colorWarning : token.colorTextTertiary }}>
              规格：{r.raw_spec}
            </div>
            <div
              className="tabular-nums"
              style={{ fontSize: 11, color: isFakeCode ? token.colorError : token.colorTextTertiary, wordBreak: "break-all" }}
            >
              医保码：{r.raw_medicare_code || "空"}{isFakeCode ? "（异常占位）" : ""}
            </div>
          </div>
        );
      },
    },
    {
      title: "AI 知识库标准目录（治理后）",
      key: "std",
      width: 202,
      render: (_, r) => (
        <div style={{ minWidth: 0 }}>
          <button
            type="button"
            className="wb-drug-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMonograph?.(r.std_drug_id);
            }}
          >
            {r.std_common_name}
          </button>
          <div style={{ fontSize: 11.5, color: token.colorTextSecondary, wordBreak: "break-word" }}>
            {r.std_spec} · {r.license_info}
          </div>
          <div className="tabular-nums" style={{ fontSize: 11, color: token.colorSuccessText || token.colorSuccess, wordBreak: "break-all" }}>
            标准码：{r.std_medicare_code}
          </div>
        </div>
      ),
    },
    {
      title: "异常与状态",
      key: "issue_status",
      width: 110,
      render: (_, r) => (
        <Flex vertical gap={4} align="flex-start">
          <Tag color={ISSUE_COLORS[r.issue_type] || "default"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
            {r.issue_type}
          </Tag>
          <Tag color={r.governance_status === "已清洗标注" ? "success" : "warning"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
            {r.governance_status}
          </Tag>
        </Flex>
      ),
    },
    {
      title: "自动标注标签",
      key: "tags",
      width: 144,
      render: (_, r) => (
        <Flex gap={4} wrap="wrap">
          {(r.annotated_tags || []).map((t) => (
            <Tag
              key={t}
              color={t.includes("冷链") ? "error" : t.includes("基药") ? "success" : t.includes("儿童") ? "blue" : "default"}
              variant="filled"
              style={{ marginInlineEnd: 0, fontSize: 11 }}
            >
              {t}
            </Tag>
          ))}
        </Flex>
      ),
    },
    {
      title: "清洗标注说明（完整展示）",
      dataIndex: "cleaned_summary",
      key: "cleaned_summary",
      render: (v) => <div className="wb-cell-full-note">{v || "—"}</div>,
    },
  ];

  const drawerRecordColumns = recordColumns
    .filter((c) => c.key !== "hospital")
    .map((c) => {
      if (c.key === "raw") return { ...c, title: "原始 HIS 目录", width: 174 };
      if (c.key === "std") return { ...c, title: "标准目录", width: 186 };
      if (c.key === "issue_status") return { ...c, width: 102 };
      if (c.key === "tags") return { ...c, width: 126 };
      if (c.key === "cleaned_summary") return { ...c, title: "清洗标注说明" };
      return c;
    });

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      <Row gutter={[14, 14]}>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card dsh-kpi-card--blue" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="纳入治理药品目录" value={sm.total_records ?? 0} suffix="条" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <DatabaseOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>基药标注 {sm.essential_annotated ?? 0} · 冷链 {sm.cold_chain_annotated ?? 0}</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="检出异常脏数据" value={sm.issue_records ?? 0} suffix="条" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AlertOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>覆盖假医保码、规格不规范、俗称</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="已完成清洗标注" value={sm.clean_rate_pct ?? 0} suffix="%" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <CheckCircleOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>已清洗 {sm.cleaned_records ?? 0} / {sm.total_records ?? 0} 条</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card dsh-kpi-card--danger" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="待人工复核" value={sm.pending_review ?? 0} suffix="条" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AuditOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>建议各院药剂科核对后落库</span>
            </div>
          </Card>
        </Col>
      </Row>

      <div className="wb-subview-bar">
        <div className="wb-filter-pills" role="tablist" aria-label="目录治理视图切换">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "board"}
            className={`wb-filter-pill ${viewMode === "board" ? "is-active" : ""}`}
            onClick={() => setViewMode("board")}
          >
            <BarChartOutlined style={{ marginRight: 5 }} />
            图表看板
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "table"}
            className={`wb-filter-pill ${viewMode === "table" ? "is-active" : ""}`}
            onClick={() => setViewMode("table")}
          >
            <TableOutlined style={{ marginRight: 5 }} />
            清洗标注对照
            <span className="wb-subview-count tabular-nums">{tabCounts.issues}</span>
          </button>
        </div>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {viewMode === "board"
            ? "点击医疗机构查单院明细，点击异常类型直接筛对照表"
            : "点击任意行查看完整清洗标注与国家标准码详情"}
        </Text>
      </div>

      {viewMode === "board" ? (
        <Row gutter={[14, 14]}>
          <Col xs={24} lg={14}>
            <Card
              size="small"
              loading={loading}
              title={<SectionTitle icon={<BankOutlined />} tone="blue">各医疗机构目录清洗进度</SectionTitle>}
              extra={<Text type="secondary" style={{ fontSize: 12 }}>点击医院查看目录明细</Text>}
              style={{ height: "100%" }}
            >
              <div className="wb-viz-list">
                {byOrg.map((org) => {
                  const isDone = org.clean_rate_pct >= 100 && org.pending_review === 0;
                  return (
                    <button
                      key={org.std_org_id}
                      type="button"
                      className="wb-viz-row is-clickable"
                      onClick={() => {
                        setSelectedOrg(org);
                        setOrgDrawerFilter("all");
                        setOrgDrawerQuery("");
                      }}
                    >
                      <div className="wb-viz-row-head">
                        <span className="wb-viz-row-title">
                          <span className="wb-hosp-name">{org.hospital}</span>
                          <Tag variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>{org.hosp_level}</Tag>
                          {org.pending_review > 0 ? (
                            <Tag color="error" variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                              待复核 {org.pending_review}
                            </Tag>
                          ) : (
                            <Tag color="success" variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                              全部落库
                            </Tag>
                          )}
                        </span>
                        <span className="wb-viz-row-meta tabular-nums">
                          <span>异常 {org.issues} · 已清 {org.cleaned}/{org.total}</span>
                          <Text strong style={{ fontSize: 14, color: isDone ? token.colorSuccess : token.colorPrimary, minWidth: 46, textAlign: "right" }}>
                            {org.clean_rate_pct}%
                          </Text>
                          <span className="wb-row-hint">
                            <RightOutlined style={{ fontSize: 10 }} />
                          </span>
                        </span>
                      </div>
                      <TargetBar value={org.clean_rate_pct} max={100} tone={isDone ? "green" : "blue"} />
                    </button>
                  );
                })}
              </div>
            </Card>
          </Col>

          <Col xs={24} lg={10}>
            <Card
              size="small"
              loading={loading}
              title={<SectionTitle icon={<PieChartOutlined />} tone="amber">异常脏数据类型分布（共 {sm.issue_records ?? 0} 条）</SectionTitle>}
              extra={<Text type="secondary" style={{ fontSize: 12 }}>点击类型查看对应明细</Text>}
              style={{ height: "100%" }}
            >
              <div className="wb-viz-list">
                {issueBreakdown.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    className="wb-viz-row is-clickable"
                    onClick={() => {
                      setTableTab("issues_only");
                      setIssueTypeFilter(item.type);
                      setViewMode("table");
                    }}
                  >
                    <div className="wb-viz-row-head">
                      <span className="wb-viz-row-title">
                        <Tag color={ISSUE_COLORS[item.type] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
                          {item.type}
                        </Tag>
                      </span>
                      <span className="wb-viz-row-meta tabular-nums">
                        <Text strong>{item.count} 条</Text>
                        <Text type="secondary" style={{ width: 34, textAlign: "right" }}>{item.pct}%</Text>
                        <span className="wb-row-hint">
                          <RightOutlined style={{ fontSize: 10 }} />
                        </span>
                      </span>
                    </div>
                    <TargetBar value={item.barPct} max={100} tone={ISSUE_BAR_TONE[item.type] || "blue"} />
                  </button>
                ))}
              </div>
            </Card>
          </Col>
        </Row>
      ) : (
        <Card
          size="small"
          title={<SectionTitle icon={<TableOutlined />} tone="blue">HIS 原始目录 vs AI 知识库清洗标注对照</SectionTitle>}
        >
          <Flex justify="space-between" align="center" wrap="wrap" gap={12} style={{ marginBottom: 4 }}>
            <Tabs
              className="wb-card-tabs"
              activeKey={tableTab}
              onChange={(k) => {
                setTableTab(k);
                if (k !== "issues_only") setIssueTypeFilter("");
              }}
              style={{ flex: 1, minWidth: 280 }}
              items={[
                {
                  key: "issues_only",
                  label: (
                    <span>
                      异常脏数据对照
                      <span className="wb-tab-count">{tabCounts.issues}</span>
                    </span>
                  ),
                },
                {
                  key: "pending",
                  label: (
                    <span>
                      待人工复核
                      <span className="wb-tab-count">{tabCounts.pending}</span>
                    </span>
                  ),
                },
                {
                  key: "all",
                  label: (
                    <span>
                      全部治理目录
                      <span className="wb-tab-count">{tabCounts.all}</span>
                    </span>
                  ),
                },
              ]}
            />
            <Flex gap={8} wrap="wrap" align="center" style={{ marginBottom: 12 }}>
              {issueTypeFilter && (
                <Tag
                  color={ISSUE_COLORS[issueTypeFilter] || "blue"}
                  closable
                  onClose={() => setIssueTypeFilter("")}
                  style={{ marginInlineEnd: 0 }}
                >
                  类型：{issueTypeFilter}
                </Tag>
              )}
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                placeholder="搜医院 / 原名 / 医保码 / 说明"
                style={{ width: 225 }}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </Flex>
          </Flex>

          <Table
            size="small"
            rowKey="id"
            columns={recordColumns}
            dataSource={filteredItems}
            loading={loading}
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            scroll={{ x: 1050 }}
            rowClassName={() => "ds-table-row-clickable"}
            onRow={(record) => ({
              onClick: () => setSelectedRecord(record),
            })}
          />
        </Card>
      )}

      <Drawer
        title={selectedOrg ? `医院目录治理明细 · ${selectedOrg.hospital}` : "医院目录治理明细"}
        open={Boolean(selectedOrg)}
        onClose={() => setSelectedOrg(null)}
        styles={{ wrapper: { width: 920 } }}
      >
        {selectedOrg && (
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <div className="wb-drawer-kpis">
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">纳入目录</div>
                <div className="wb-drawer-kpi-val">{selectedOrg.total} 条</div>
                <div className="wb-drawer-kpi-sub">{selectedOrg.hosp_level} · {selectedOrg.ygt_name}</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">检出异常</div>
                <div className="wb-drawer-kpi-val" style={{ color: token.colorWarning }}>{selectedOrg.issues} 条</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">待人工复核</div>
                <div className="wb-drawer-kpi-val" style={{ color: selectedOrg.pending_review > 0 ? token.colorError : token.colorSuccess }}>
                  {selectedOrg.pending_review} 条
                </div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">清洗标注率</div>
                <div className="wb-drawer-kpi-val">{selectedOrg.clean_rate_pct}%</div>
              </div>
            </div>

            <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
              <Segmented
                value={orgDrawerFilter}
                onChange={setOrgDrawerFilter}
                options={[
                  { value: "all", label: `全部目录 (${selectedOrg.total})` },
                  { value: "issues_only", label: `异常脏数据 (${selectedOrg.issues})` },
                  { value: "待人工复核", label: `待人工复核 (${selectedOrg.pending_review})` },
                ]}
              />
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                placeholder="搜本院药名 / 规格 / 医保码"
                style={{ width: 220 }}
                value={orgDrawerQuery}
                onChange={(e) => setOrgDrawerQuery(e.target.value)}
              />
            </Flex>

            <Table
              size="small"
              rowKey="id"
              columns={drawerRecordColumns}
              dataSource={orgDrawerItems}
              pagination={{ pageSize: 10, hideOnSinglePage: true, showTotal: (t) => `共 ${t} 条目录` }}
              scroll={{ x: 780 }}
              rowClassName={() => "ds-table-row-clickable"}
              onRow={(record) => ({
                onClick: () => setSelectedRecord(record),
              })}
            />
          </Space>
        )}
      </Drawer>

      <Drawer
        title={selectedRecord ? `清洗标注对照详情 · ${selectedRecord.std_common_name}` : "清洗标注详情"}
        open={Boolean(selectedRecord)}
        onClose={() => setSelectedRecord(null)}
        styles={{ wrapper: { width: 580 } }}
        extra={
          selectedRecord?.std_drug_id && (
            <Button size="small" type="primary" onClick={() => onOpenMonograph?.(selectedRecord.std_drug_id)}>
              查看药品说明书
            </Button>
          )
        }
      >
        {selectedRecord && (
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="医疗机构" span={2}>{selectedRecord.hospital}（{selectedRecord.raw_his_code}）</Descriptions.Item>
            <Descriptions.Item label="治理前名称">{selectedRecord.raw_drug_name}</Descriptions.Item>
            <Descriptions.Item label="治理前规格">{selectedRecord.raw_spec}</Descriptions.Item>
            <Descriptions.Item label="治理前医保码" span={2}>{selectedRecord.raw_medicare_code || "空"}</Descriptions.Item>
            <Descriptions.Item label="标准通用名"><Text strong>{selectedRecord.std_common_name}</Text></Descriptions.Item>
            <Descriptions.Item label="标准规格">{selectedRecord.std_spec}</Descriptions.Item>
            <Descriptions.Item label="批准文号">{selectedRecord.license_info}</Descriptions.Item>
            <Descriptions.Item label="标准医保码">{selectedRecord.std_medicare_code}</Descriptions.Item>
            <Descriptions.Item label="异常类型">
              <Tag color={ISSUE_COLORS[selectedRecord.issue_type] || "default"} variant="filled">{selectedRecord.issue_type}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="治理状态">
              <Tag color={selectedRecord.governance_status === "已清洗标注" ? "success" : "warning"} variant="filled">{selectedRecord.governance_status}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="自动标注标签" span={2}>
              <Flex gap={6} wrap="wrap">
                {(selectedRecord.annotated_tags || []).map((t) => (
                  <Tag key={t} color={t.includes("冷链") ? "error" : t.includes("基药") ? "success" : t.includes("儿童") ? "blue" : "default"} variant="filled">
                    {t}
                  </Tag>
                ))}
              </Flex>
            </Descriptions.Item>
            <Descriptions.Item label="完整清洗标注说明" span={2}>{selectedRecord.cleaned_summary}</Descriptions.Item>
          </Descriptions>
        )}
      </Drawer>
    </Space>
  );
}

/**
 * 卫健委数据台账 · 2.1 处方抽查（基层审方缺陷可视化 + 双轨构成 + 全量处方分页检索与完整处方详情）
 */
export function PrescriptionAuditPanel({ data, scope = "hubei", month = "", loading, onOpenMonograph, onToast }) {
  const { token } = theme.useToken();
  const [viewMode, setViewMode] = useState("board");
  const [trackFilter, setTrackFilter] = useState("all");
  const [hospFilter, setHospFilter] = useState("");
  const [query, setQuery] = useState("");
  const [selectedGap, setSelectedGap] = useState(null);
  const [selectedPres, setSelectedPres] = useState(null);

  const [allPresPage, setAllPresPage] = useState(1);
  const [allPresData, setAllPresData] = useState({ items: [], total: 0 });
  const [allPresLoading, setAllPresLoading] = useState(false);

  const sm = data?.summary || {};
  const gaps = data?.grassroots_rule_gaps || [];
  const flagged = data?.flagged_prescriptions || [];
  const hospitals = data?.hospitals || [];

  useEffect(() => {
    setAllPresPage(1);
  }, [scope, month, hospFilter, query, trackFilter]);

  useEffect(() => {
    if (viewMode !== "table" || trackFilter !== "all_pres") return;
    let active = true;
    const timer = setTimeout(() => {
      setAllPresLoading(true);
      api
        .prescriptionAuditList(scope, month, {
          hospital: hospFilter,
          track: "all",
          query,
          page: allPresPage,
          pageSize: 15,
        })
        .then((res) => {
          if (active) setAllPresData({ items: res?.items || [], total: res?.total || 0 });
        })
        .catch((err) => {
          if (active) onToast?.(err.message, "error");
        })
        .finally(() => {
          if (active) setAllPresLoading(false);
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [viewMode, trackFilter, scope, month, hospFilter, query, allPresPage, data, onToast]);

  const filteredFlagged = useMemo(() => {
    const q = query.trim().toLowerCase();
    return flagged.filter((r) => {
      if (hospFilter && r.std_org_id !== hospFilter && r.hospital !== hospFilter) return false;
      if (trackFilter === "monograph" && !r.track_monograph) return false;
      if (trackFilter === "provincial" && !r.track_provincial) return false;
      if (q) {
        const hay = `${r.pres_no} ${r.hospital} ${r.dept_name || ""} ${r.common_name} ${r.diag_name} ${r.problem_summary} ${r.grassroots_gap} ${(r.matched_rule_codes || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [flagged, hospFilter, trackFilter, query]);

  const gapMatchedPres = useMemo(() => {
    if (!selectedGap) return [];
    const matched = flagged.filter(
      (p) => p.hospital === selectedGap.hospital || p.std_org_id === selectedGap.std_org_id
    );
    return [...matched].sort((a, b) => {
      const aExact = a.grassroots_gap === selectedGap.gap_type ? 0 : 1;
      const bExact = b.grassroots_gap === selectedGap.gap_type ? 0 : 1;
      return aExact - bExact;
    });
  }, [flagged, selectedGap]);

  const riskSegments = useMemo(() => {
    const c = { 禁用: 0, 重度: 0, 警示: 0 };
    for (const r of flagged) {
      if (c[r.severity] != null) c[r.severity] += 1;
    }
    return [
      { key: "禁用", label: "禁用红线", value: c.禁用, unit: "例", color: "#dc2626" },
      { key: "重度", label: "重度风险", value: c.重度, unit: "例", color: "#ea580c" },
      { key: "警示", label: "警示关注", value: c.警示, unit: "例", color: "#d97706" },
    ];
  }, [flagged]);

  const trackSegments = useMemo(() => {
    let monoOnly = 0;
    let provOnly = 0;
    let both = 0;
    for (const r of flagged) {
      if (r.track_monograph && r.track_provincial) both += 1;
      else if (r.track_monograph) monoOnly += 1;
      else if (r.track_provincial) provOnly += 1;
    }
    return [
      { key: "both", label: "双轨共同命中", value: both, unit: "例", color: "#0071e3" },
      { key: "mono", label: "说明书独立检出", value: monoOnly, unit: "例", color: "#059669" },
      { key: "prov", label: "省级规则独立检出", value: provOnly, unit: "例", color: "#7c3aed" },
    ];
  }, [flagged]);

  const maxGapCount = useMemo(() => Math.max(1, ...gaps.map((g) => Number(g.count) || 0)), [gaps]);

  if (!data && !loading) {
    return <Empty description="暂无本期处方双轨抽查数据" />;
  }

  const presColumns = [
    {
      title: "处方号 / 日期",
      key: "pres",
      width: 164,
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong className="wb-code-nowrap" style={{ fontSize: 12 }}>{r.pres_no}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>
            {r.pres_date}{r.dept_name ? ` · ${r.dept_name}` : ""}
          </div>
        </div>
      ),
    },
    {
      title: "医疗机构 / 人群 / 诊断",
      key: "hosp",
      width: 196,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.hospital}>{r.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {[r.gender, r.age_group, r.diag_name].filter(Boolean).join(" · ")}
          </div>
        </div>
      ),
    },
    {
      title: "涉及药品（查说明书）",
      key: "drug",
      width: 184,
      render: (_, r) => (
        <div>
          <button
            type="button"
            className="wb-drug-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMonograph?.(r.std_drug_id);
            }}
          >
            {r.common_name}
          </button>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {r.spec} · 发药 {r.disp_qty}{r.disp_unit} · {r.phar_status}
          </div>
        </div>
      ),
    },
    {
      title: "双轨核查结果",
      key: "tracks",
      width: 150,
      render: (_, r) => {
        const flaggedRow = Boolean(r.is_flagged ?? (r.severity && r.severity !== "合理"));
        if (!flaggedRow) {
          return (
            <Tag color="success" variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
              双轨合理
            </Tag>
          );
        }
        return (
          <Flex gap={4} wrap="wrap">
            <Tag color={SEVERITY_COLORS[r.severity] || "default"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
              {r.severity}
            </Tag>
            {r.track_monograph && (
              <Tag color="blue" variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                说明书
              </Tag>
            )}
            {(r.matched_rule_codes || []).map((code) => (
              <Tag key={code} color="purple" variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                {code}
              </Tag>
            ))}
          </Flex>
        );
      },
    },
    {
      title: "核查结论与基层审方情况",
      key: "prob",
      render: (_, r) => (
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 500, lineHeight: 1.45 }}>{r.problem_summary}</div>
          {r.grassroots_gap && (
            <div className="wb-cell-full-note" style={{ fontSize: 11.5, marginTop: 2 }}>{r.grassroots_gap}</div>
          )}
        </div>
      ),
    },
    {
      title: "",
      key: "detail",
      width: 54,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          详情 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const isAllPresTab = trackFilter === "all_pres";

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      <Row gutter={[14, 14]}>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card dsh-kpi-card--blue" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="本期抽查处方" value={sm.sampled_prescriptions ?? 0} suffix="条" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AuditOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>脱敏去标识化 · 全部处方可查详情</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card dsh-kpi-card--danger" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="说明书检出问题" value={sm.monograph_issue_count ?? 0} suffix="例" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AlertOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>另检出假医保码占位 {sm.fake_code_count ?? 0} 例</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="基层审方缺陷" value={sm.grassroots_gap_types ?? 0} suffix="项" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <SafetyCertificateOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>涉及漏拦/软提示/码表缺失 {sm.grassroots_gap_cases ?? 0} 例</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="省级规则命中" value={sm.provincial_rule_hits ?? 0} suffix="例次" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <CheckCircleOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>已生效 {sm.enabled_rules_count ?? 0} / {sm.total_rules_count ?? 0} 条省级规则</span>
            </div>
          </Card>
        </Col>
      </Row>

      <div className="wb-subview-bar">
        <div className="wb-filter-pills" role="tablist" aria-label="处方抽查视图切换">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "board"}
            className={`wb-filter-pill ${viewMode === "board" ? "is-active" : ""}`}
            onClick={() => setViewMode("board")}
          >
            <BarChartOutlined style={{ marginRight: 5 }} />
            图表看板
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "table"}
            className={`wb-filter-pill ${viewMode === "table" ? "is-active" : ""}`}
            onClick={() => setViewMode("table")}
          >
            <TableOutlined style={{ marginRight: 5 }} />
            处方抽查明细
            <span className="wb-subview-count tabular-nums">{flagged.length}</span>
          </button>
        </div>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {viewMode === "board"
            ? "点击基层审方缺陷条查看医院涉事处方及完整处方详情"
            : "点击任意处方行打开完整处方详情与双轨核查依据"}
        </Text>
      </div>

      {viewMode === "board" ? (
        <Row gutter={[14, 14]}>
          <Col xs={24} lg={14}>
            <Card
              size="small"
              loading={loading}
              title={<SectionTitle icon={<AlertOutlined />} tone="red">基层审方中心规则缺陷探查（共 {gaps.length} 项）</SectionTitle>}
              extra={<Text type="secondary" style={{ fontSize: 12 }}>点击查看医院涉事处方</Text>}
              style={{ height: "100%" }}
            >
              <div className="wb-viz-list">
                {gaps.slice(0, 6).map((g) => {
                  const tone = g.gap_type?.includes("已生效") ? "green" : g.gap_type?.includes("漏拦") || g.gap_type?.includes("缺失") ? "red" : "amber";
                  const tagColor = tone === "green" ? "success" : tone === "red" ? "error" : "warning";
                  return (
                    <button
                      key={`${g.std_org_id}-${g.gap_type}`}
                      type="button"
                      className="wb-viz-row is-clickable"
                      onClick={() => setSelectedGap(g)}
                    >
                      <div className="wb-viz-row-head">
                        <span className="wb-viz-row-title">
                          <span className="wb-hosp-name">{g.hospital}</span>
                          <Tag color={tagColor} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                            {g.gap_type}
                          </Tag>
                        </span>
                        <span className="wb-viz-row-meta tabular-nums">
                          <Text strong>{g.count} 例</Text>
                          <span className="wb-row-hint">
                            <RightOutlined style={{ fontSize: 10 }} />
                          </span>
                        </span>
                      </div>
                      <TargetBar value={g.count} max={maxGapCount} tone={tone} />
                      <div className="wb-cell-full-note" style={{ fontSize: 11.5, marginTop: 6 }}>
                        代表品规：{g.sample_drug} · {g.detail}
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>
          </Col>

          <Col xs={24} lg={10}>
            <Card
              size="small"
              loading={loading}
              title={<SectionTitle icon={<PieChartOutlined />} tone="purple">双轨抽查问题构成分析</SectionTitle>}
              style={{ height: "100%" }}
            >
              <Space orientation="vertical" size={18} style={{ width: "100%" }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>按风险拦截级别分布（问题样本 {flagged.length} 例）</div>
                  <StackedCompositionBar segments={riskSegments} totalLabel="按风险级别分布" />
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>按双轨核查来源贡献</div>
                  <StackedCompositionBar segments={trackSegments} totalLabel="按双轨来源分布" />
                </div>
                <div className="wb-compare-tile">
                  <Text strong style={{ fontSize: 13 }}>抽查研判要点</Text>
                  <div className="wb-cell-full-note" style={{ marginTop: 6 }}>
                    基层卫生院审方系统普遍对「缓控释剂型掰开」「儿科复方解热镇痛药重复联用」仅做软提示或未拦截；叠加省级自定义规则库后，可实时补齐基层审方盲区。
                  </div>
                </div>
              </Space>
            </Card>
          </Col>
        </Row>
      ) : (
        <Card
          size="small"
          title={<SectionTitle icon={<TableOutlined />} tone="blue">医共体处方双轨抽查明细</SectionTitle>}
        >
          <Flex justify="space-between" align="center" wrap="wrap" gap={12} style={{ marginBottom: 4 }}>
            <Tabs
              className="wb-card-tabs"
              activeKey={trackFilter}
              onChange={setTrackFilter}
              style={{ flex: 1, minWidth: 360 }}
              items={[
                {
                  key: "all",
                  label: (
                    <span>
                      问题处方
                      <span className="wb-tab-count">{flagged.length}</span>
                    </span>
                  ),
                },
                {
                  key: "monograph",
                  label: (
                    <span>
                      说明书检出
                      <span className="wb-tab-count">{flagged.filter((f) => f.track_monograph).length}</span>
                    </span>
                  ),
                },
                {
                  key: "provincial",
                  label: (
                    <span>
                      省级规则命中
                      <span className="wb-tab-count">{flagged.filter((f) => f.track_provincial).length}</span>
                    </span>
                  ),
                },
                {
                  key: "all_pres",
                  label: (
                    <span>
                      全部抽查处方
                      <span className="wb-tab-count">{sm.sampled_prescriptions ?? 0}</span>
                    </span>
                  ),
                },
              ]}
            />
            <Flex gap={8} wrap="wrap" align="center" style={{ marginBottom: 12 }}>
              <Select
                size="small"
                style={{ width: 175 }}
                value={hospFilter}
                onChange={setHospFilter}
                options={[
                  { value: "", label: "全部医疗机构" },
                  ...hospitals.map((h) => ({ value: h.std_org_id, label: h.hospital })),
                ]}
              />
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                placeholder="搜处方号 / 科室 / 药品 / 规则"
                style={{ width: 215 }}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </Flex>
          </Flex>

          {isAllPresTab ? (
            <Table
              size="small"
              rowKey="id"
              columns={presColumns}
              dataSource={allPresData.items}
              loading={allPresLoading}
              pagination={{
                current: allPresPage,
                pageSize: 15,
                total: allPresData.total,
                showSizeChanger: false,
                showTotal: (t) => `共 ${t} 条抽查处方`,
                onChange: (p) => setAllPresPage(p),
              }}
              scroll={{ x: 960 }}
              rowClassName={() => "ds-table-row-clickable"}
              onRow={(record) => ({
                onClick: () => setSelectedPres(record),
              })}
            />
          ) : (
            <Table
              size="small"
              rowKey="id"
              columns={presColumns}
              dataSource={filteredFlagged}
              loading={loading}
              pagination={{
                pageSize: 10,
                hideOnSinglePage: true,
                showSizeChanger: false,
                showTotal: (t) => `共 ${t} 条问题处方`,
              }}
              scroll={{ x: 960 }}
              rowClassName={() => "ds-table-row-clickable"}
              onRow={(record) => ({
                onClick: () => setSelectedPres(record),
              })}
            />
          )}
        </Card>
      )}

      <Drawer
        title={selectedGap ? `医院审方缺陷明细 · ${selectedGap.hospital}` : "医院审方缺陷明细"}
        open={Boolean(selectedGap)}
        onClose={() => setSelectedGap(null)}
        styles={{ wrapper: { width: 840 } }}
      >
        {selectedGap && (
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="医疗机构">{selectedGap.hospital}</Descriptions.Item>
              <Descriptions.Item label="医院级别">{selectedGap.hosp_level}</Descriptions.Item>
              <Descriptions.Item label="审方规则问题">
                <Tag color={selectedGap.gap_type?.includes("已生效") ? "success" : "error"} variant="filled">
                  {selectedGap.gap_type}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="检出例次"><Text strong>{selectedGap.count} 例</Text></Descriptions.Item>
              <Descriptions.Item label="代表品规" span={2}>{selectedGap.sample_drug}</Descriptions.Item>
              <Descriptions.Item label="根因与说明书依据" span={2}>{selectedGap.detail}</Descriptions.Item>
            </Descriptions>

            <Card
              size="small"
              title={`该院抽查检出的问题处方（${gapMatchedPres.length} 例）`}
              extra={<Text type="secondary" style={{ fontSize: 12 }}>点击任意处方查看完整详情</Text>}
            >
              <Table
                size="small"
                rowKey="id"
                columns={presColumns}
                dataSource={gapMatchedPres}
                pagination={{ pageSize: 8, hideOnSinglePage: true }}
                scroll={{ x: 960 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => setSelectedPres(record),
                })}
              />
            </Card>
          </Space>
        )}
      </Drawer>

      <PrescriptionDetailDrawer
        record={selectedPres}
        onClose={() => setSelectedPres(null)}
        onOpenMonograph={onOpenMonograph}
      />
    </Space>
  );
}

/**
 * 卫健委数据台账 · 2.2 抽查规则（实时命中排行 + 审核规则库完整增删改启停管理）
 */
export function AuditRulesPanel({
  data,
  loading,
  mutatingRuleId = "",
  canManageRules = true,
  onToggleRule,
  onCreateRule,
  onUpdateRule,
  onDeleteRule,
  onOpenMonograph,
}) {
  const { token } = theme.useToken();
  const [ruleView, setRuleView] = useState("ranking");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [saving, setSaving] = useState(false);
  const [selectedRuleId, setSelectedRuleId] = useState("");
  const [selectedPres, setSelectedPres] = useState(null);
  const [form] = Form.useForm();

  const sm = data?.summary || {};
  const rules = data?.provincial_rules || [];
  const flagged = data?.flagged_prescriptions || [];

  const selectedRule = useMemo(
    () => rules.find((r) => r.id === selectedRuleId) || null,
    [rules, selectedRuleId]
  );

  const rankedRules = useMemo(
    () => [...rules].sort((a, b) => (b.enabled ? b.hit_count : -1) - (a.enabled ? a.hit_count : -1)),
    [rules]
  );
  const maxHit = useMemo(() => Math.max(1, ...rules.map((r) => (r.enabled ? Number(r.hit_count) || 0 : 0))), [rules]);
  const topRule = rankedRules[0];

  const ruleMatchedPres = useMemo(() => {
    if (!selectedRule) return [];
    return flagged.filter((p) => (p.matched_rule_codes || []).includes(selectedRule.rule_code));
  }, [flagged, selectedRule]);

  const handleOpenCreateModal = () => {
    setEditingRule(null);
    form.resetFields();
    form.setFieldsValue({
      category: "儿科安全",
      severity: "重度",
      target_age_group: "",
    });
    setModalOpen(true);
  };

  const handleOpenEditModal = (rule) => {
    setEditingRule(rule);
    form.setFieldsValue({
      rule_name: rule.rule_name,
      category: rule.category,
      severity: rule.severity,
      target_drug_keyword: rule.target_drug_keyword || "",
      target_diag_keyword: rule.target_diag_keyword || "",
      target_age_group: rule.target_age_group || "",
      condition_desc: rule.condition_desc || "",
      action_advice: rule.action_advice || "",
    });
    setModalOpen(true);
  };

  const handleFillDemoRule = () => {
    form.setFieldsValue({
      rule_name: "儿童退热药布洛芬处方重点抽查",
      category: "儿科安全",
      severity: "重度",
      target_drug_keyword: "布洛芬",
      target_diag_keyword: "",
      target_age_group: "儿童",
      condition_desc: "湖北省冬季呼吸道高发期，对基层儿童布洛芬混悬液处方核查体重换算与退热联用风险。",
      action_advice: "纳入省级重点抽查并提示基层药师核对患儿体重及4–6小时间隔。",
    });
  };

  const handleSubmitModal = async () => {
    try {
      const vals = await form.validateFields();
      setSaving(true);
      if (editingRule) {
        await onUpdateRule?.(editingRule.id, vals);
      } else {
        await onCreateRule?.(vals);
      }
      setModalOpen(false);
      setEditingRule(null);
      form.resetFields();
    } catch {
      // 表单校验或接口报错已由 Form / Toast 提示
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async (rule) => {
    await onDeleteRule?.(rule.id);
    if (selectedRuleId === rule.id) {
      setSelectedRuleId("");
    }
  };

  if (!data && !loading) {
    return <Empty description="暂无省级自定义审核规则数据" />;
  }

  const ruleColumns = [
    {
      title: "规则编号",
      key: "code",
      width: 148,
      render: (_, r) => (
        <Space size={4}>
          <Text strong className="wb-code-nowrap">{r.rule_code}</Text>
          <Tag color={r.is_builtin ? "default" : "purple"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
            {r.is_builtin ? "省预置" : "自定义"}
          </Tag>
        </Space>
      ),
    },
    {
      title: "规则名称与触发口径",
      key: "name",
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 13 }}>{r.rule_name}</Text>
          <div className="wb-cell-full-note" style={{ fontSize: 11.5, marginTop: 2 }}>
            {r.category} · {r.condition_desc}
          </div>
        </div>
      ),
    },
    {
      title: "匹配条件",
      key: "cond",
      width: 158,
      render: (_, r) => (
        <Flex gap={4} wrap="wrap">
          {r.target_drug_keyword && <Tag color="blue" variant="filled" style={{ marginInlineEnd: 0 }}>药:{r.target_drug_keyword}</Tag>}
          {r.target_diag_keyword && <Tag color="cyan" variant="filled" style={{ marginInlineEnd: 0 }}>诊:{r.target_diag_keyword}</Tag>}
          {r.target_age_group && <Tag color="orange" variant="filled" style={{ marginInlineEnd: 0 }}>{r.target_age_group}</Tag>}
        </Flex>
      ),
    },
    {
      title: "级别",
      dataIndex: "severity",
      key: "severity",
      width: 68,
      align: "center",
      render: (v) => (
        <Tag color={SEVERITY_COLORS[v] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "状态",
      key: "status",
      width: 78,
      align: "center",
      render: (_, r) => (
        <Tag color={r.enabled ? "success" : "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {r.enabled ? "运行中" : "已暂停"}
        </Tag>
      ),
    },
    {
      title: "本期命中",
      dataIndex: "hit_count",
      key: "hit_count",
      width: 86,
      align: "right",
      render: (v, r) => (
        <Text
          strong
          className="tabular-nums"
          style={{
            color: !r.enabled ? token.colorTextQuaternary : v > 0 ? token.colorError : token.colorTextSecondary,
          }}
        >
          {r.enabled ? `${v} 例` : "已暂停"}
        </Text>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 184,
      align: "right",
      render: (_, r) => {
        const busy = mutatingRuleId === r.id;
        return (
          <Space size={2} onClick={(e) => e.stopPropagation()}>
            <Button
              type="link"
              size="small"
              disabled={!canManageRules || busy}
              icon={<EditOutlined />}
              style={{ paddingInline: 4 }}
              onClick={() => handleOpenEditModal(r)}
            >
              编辑
            </Button>
            <Button
              type="link"
              size="small"
              disabled={!canManageRules}
              loading={busy}
              icon={r.enabled ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
              style={{
                paddingInline: 4,
                color: !canManageRules ? undefined : r.enabled ? token.colorWarning : token.colorSuccess,
              }}
              onClick={() => onToggleRule?.(r.id, !r.enabled)}
            >
              {r.enabled ? "暂停" : "启动"}
            </Button>
            {r.is_builtin ? (
              <Tooltip title="省预置规则不可删除，支持编辑或暂停">
                <Button
                  type="link"
                  size="small"
                  disabled
                  icon={<DeleteOutlined />}
                  style={{ paddingInline: 4 }}
                >
                  删除
                </Button>
              </Tooltip>
            ) : (
              <Popconfirm
                title={`删除自定义规则「${r.rule_code}」？`}
                description="删除后将立即从本期处方抽查与智能体工具中移除。"
                okText="确认删除"
                okButtonProps={{ danger: true }}
                cancelText="取消"
                disabled={!canManageRules || busy}
                onConfirm={() => handleConfirmDelete(r)}
              >
                <Button
                  type="link"
                  size="small"
                  danger
                  disabled={!canManageRules || busy}
                  icon={<DeleteOutlined />}
                  style={{ paddingInline: 4 }}
                >
                  删除
                </Button>
              </Popconfirm>
            )}
          </Space>
        );
      },
    },
  ];

  const miniPresColumns = [
    {
      title: "处方号 / 日期",
      key: "pres",
      width: 168,
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong className="wb-code-nowrap" style={{ fontSize: 12 }}>{r.pres_no}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>{r.pres_date}</div>
        </div>
      ),
    },
    {
      title: "医疗机构",
      key: "hosp",
      width: 204,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name">{r.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.age_group} · {r.diag_name}</div>
        </div>
      ),
    },
    {
      title: "涉及药品",
      key: "drug",
      width: 160,
      render: (_, r) => (
        <button
          type="button"
          className="wb-drug-link"
          onClick={(e) => {
            e.stopPropagation();
            onOpenMonograph?.(r.std_drug_id);
          }}
        >
          {r.common_name}
        </button>
      ),
    },
    {
      title: "问题描述",
      dataIndex: "problem_summary",
      key: "prob",
      render: (v) => <div className="wb-cell-full-note">{v}</div>,
    },
    {
      title: "",
      key: "detail",
      width: 58,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          详情 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      <Row gutter={[14, 14]}>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card dsh-kpi-card--blue" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="省级审核规则" value={sm.total_rules_count ?? rules.length} suffix="条" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <SafetyCertificateOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>省预置 + 现场自定义规则库</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="当前运行中" value={sm.enabled_rules_count ?? 0} suffix="条" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <CheckCircleOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>编辑、启停或删除即时同步智能体</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card dsh-kpi-card--danger" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="本期实时命中" value={sm.provincial_rule_hits ?? 0} suffix="例次" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AlertOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>按当前监测范围实时重算</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="最高命中规则" value={topRule?.enabled ? topRule.hit_count : 0} suffix="例" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AuditOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {topRule ? `${topRule.rule_code} ${topRule.rule_name}` : "—"}
              </span>
            </div>
          </Card>
        </Col>
      </Row>

      <div className="wb-subview-bar">
        <div className="wb-filter-pills" role="tablist" aria-label="抽查规则视图切换">
          <button
            type="button"
            role="tab"
            aria-selected={ruleView === "ranking"}
            className={`wb-filter-pill ${ruleView === "ranking" ? "is-active" : ""}`}
            onClick={() => setRuleView("ranking")}
          >
            <BarChartOutlined style={{ marginRight: 5 }} />
            实时命中排行
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={ruleView === "library"}
            className={`wb-filter-pill ${ruleView === "library" ? "is-active" : ""}`}
            onClick={() => setRuleView("library")}
          >
            <SafetyCertificateOutlined style={{ marginRight: 5 }} />
            审核规则库
            <span className="wb-subview-count tabular-nums">{rules.length}</span>
          </button>
        </div>
        <Flex align="center" gap={10}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {ruleView === "ranking"
              ? "点击规则条查看命中处方详情，或直接编辑/启停"
              : "省预置规则支持编辑与暂停/启动，自定义规则支持删除"}
          </Text>
          {canManageRules && (
            <Button type="primary" size="small" icon={<PlusOutlined />} onClick={handleOpenCreateModal}>
              新增省级规则
            </Button>
          )}
        </Flex>
      </div>

      {ruleView === "ranking" ? (
        <Card
          size="small"
          loading={loading}
          title={<SectionTitle icon={<BarChartOutlined />} tone="red">省级审核规则本期实时命中排行</SectionTitle>}
          extra={<Text type="secondary" style={{ fontSize: 12 }}>支持直接编辑与暂停/启动，保存即时重算</Text>}
        >
          <div className="wb-viz-list">
            {rankedRules.map((r) => {
              const tone = !r.enabled ? "muted" : r.severity === "禁用" ? "red" : r.severity === "重度" ? "amber" : "blue";
              const busy = mutatingRuleId === r.id;
              return (
                <div
                  key={r.id}
                  role="button"
                  tabIndex={0}
                  className="wb-viz-row is-clickable"
                  style={{ opacity: r.enabled ? 1 : 0.65 }}
                  onClick={() => setSelectedRuleId(r.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedRuleId(r.id);
                    }
                  }}
                >
                  <div className="wb-viz-row-head">
                    <span className="wb-viz-row-title">
                      <Text strong className="wb-code-nowrap">{r.rule_code}</Text>
                      <Text strong style={{ fontSize: 13 }}>{r.rule_name}</Text>
                      <Tag color={SEVERITY_COLORS[r.severity] || "default"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                        {r.severity}
                      </Tag>
                      {!r.enabled && <Tag variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>已暂停</Tag>}
                    </span>
                    <span className="wb-viz-row-meta tabular-nums" onClick={(e) => e.stopPropagation()}>
                      <Text strong style={{ color: !r.enabled ? token.colorTextTertiary : r.hit_count > 0 ? token.colorError : token.colorText }}>
                        {r.enabled ? `${r.hit_count} 例` : "0 例"}
                      </Text>
                      {canManageRules && (
                        <Space size={2}>
                          <Button
                            type="link"
                            size="small"
                            disabled={busy}
                            icon={<EditOutlined />}
                            style={{ paddingInline: 4 }}
                            onClick={() => handleOpenEditModal(r)}
                          >
                            编辑
                          </Button>
                          <Button
                            type="link"
                            size="small"
                            loading={busy}
                            icon={r.enabled ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
                            style={{
                              paddingInline: 4,
                              color: r.enabled ? token.colorWarning : token.colorSuccess,
                            }}
                            onClick={() => onToggleRule?.(r.id, !r.enabled)}
                          >
                            {r.enabled ? "暂停" : "启动"}
                          </Button>
                        </Space>
                      )}
                      <span
                        className="wb-row-hint"
                        onClick={() => setSelectedRuleId(r.id)}
                      >
                        <RightOutlined style={{ fontSize: 10 }} />
                      </span>
                    </span>
                  </div>
                  <TargetBar value={r.enabled ? r.hit_count : 0} max={maxHit} tone={tone} />
                </div>
              );
            })}
          </div>
        </Card>
      ) : (
        <Card
          size="small"
          title={<SectionTitle icon={<SafetyCertificateOutlined />} tone="blue">湖北省自定义审核规则库（{rules.length} 条）</SectionTitle>}
          extra={<Text type="secondary" style={{ fontSize: 12 }}>点击任意行查命中处方明细</Text>}
        >
          <Table
            size="small"
            rowKey="id"
            columns={ruleColumns}
            dataSource={rules}
            loading={loading}
            pagination={false}
            scroll={{ x: 1040 }}
            rowClassName={() => "ds-table-row-clickable"}
            onRow={(record) => ({
              onClick: () => setSelectedRuleId(record.id),
            })}
          />
        </Card>
      )}

      <Drawer
        title={selectedRule ? `省级规则命中明细 · ${selectedRule.rule_code}` : "省级规则命中明细"}
        open={Boolean(selectedRule)}
        onClose={() => setSelectedRuleId("")}
        styles={{ wrapper: { width: 820 } }}
        extra={
          selectedRule && canManageRules && (
            <Space size={6}>
              <Button
                size="small"
                icon={<EditOutlined />}
                onClick={() => handleOpenEditModal(selectedRule)}
              >
                编辑规则
              </Button>
              <Button
                size="small"
                loading={mutatingRuleId === selectedRule.id}
                icon={selectedRule.enabled ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
                onClick={() => onToggleRule?.(selectedRule.id, !selectedRule.enabled)}
              >
                {selectedRule.enabled ? "暂停规则" : "启动规则"}
              </Button>
              {selectedRule.is_builtin ? (
                <Tooltip title="省预置规则不可删除，支持编辑或暂停">
                  <Button size="small" disabled icon={<DeleteOutlined />}>
                    删除
                  </Button>
                </Tooltip>
              ) : (
                <Popconfirm
                  title={`删除自定义规则「${selectedRule.rule_code}」？`}
                  description="删除后不可恢复，并将立即重算处方抽查。"
                  okText="确认删除"
                  okButtonProps={{ danger: true }}
                  cancelText="取消"
                  onConfirm={() => handleConfirmDelete(selectedRule)}
                >
                  <Button size="small" danger icon={<DeleteOutlined />}>
                    删除
                  </Button>
                </Popconfirm>
              )}
            </Space>
          )
        }
      >
        {selectedRule && (
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="规则名称" span={2}>
                <Space size={6}>
                  <Text strong>{selectedRule.rule_name}</Text>
                  <Tag color={selectedRule.is_builtin ? "default" : "purple"} variant="filled" style={{ marginInlineEnd: 0 }}>
                    {selectedRule.is_builtin ? "省预置" : "自定义"}
                  </Tag>
                  <Tag color={selectedRule.enabled ? "success" : "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
                    {selectedRule.enabled ? "运行中" : "已暂停"}
                  </Tag>
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="规则分类">{selectedRule.category}</Descriptions.Item>
              <Descriptions.Item label="拦截级别">
                <Tag color={SEVERITY_COLORS[selectedRule.severity] || "default"} variant="filled">{selectedRule.severity}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="本期实时命中">
                <Text strong style={{ color: selectedRule.enabled ? token.colorError : token.colorTextTertiary }}>
                  {selectedRule.enabled ? `${selectedRule.hit_count} 例` : "已暂停"}
                </Text>
              </Descriptions.Item>
              <Descriptions.Item label="匹配条件">
                <Flex gap={4} wrap="wrap">
                  {selectedRule.target_drug_keyword && <Tag color="blue" variant="filled">药:{selectedRule.target_drug_keyword}</Tag>}
                  {selectedRule.target_diag_keyword && <Tag color="cyan" variant="filled">诊:{selectedRule.target_diag_keyword}</Tag>}
                  {selectedRule.target_age_group && <Tag color="orange" variant="filled">{selectedRule.target_age_group}</Tag>}
                </Flex>
              </Descriptions.Item>
              <Descriptions.Item label="触发口径" span={2}>{selectedRule.condition_desc}</Descriptions.Item>
              <Descriptions.Item label="处置建议" span={2}>{selectedRule.action_advice || "纳入省级重点抽查并推送医共体复核"}</Descriptions.Item>
            </Descriptions>

            <Card
              size="small"
              title={`该规则命中的处方样本（${ruleMatchedPres.length} 例）`}
              extra={<Text type="secondary" style={{ fontSize: 12 }}>点击处方行查看完整处方详情</Text>}
            >
              <Table
                size="small"
                rowKey="id"
                columns={miniPresColumns}
                dataSource={ruleMatchedPres}
                pagination={{ pageSize: 8, hideOnSinglePage: true }}
                scroll={{ x: 720 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => setSelectedPres(record),
                })}
                locale={{ emptyText: selectedRule.enabled ? "当前抽查样本中暂无命中处方" : "规则已暂停，启动后即时重算命中样本" }}
              />
            </Card>
          </Space>
        )}
      </Drawer>

      <PrescriptionDetailDrawer
        record={selectedPres}
        onClose={() => setSelectedPres(null)}
        onOpenMonograph={onOpenMonograph}
      />

      <Modal
        title={editingRule ? `编辑省级审核规则 · ${editingRule.rule_code}` : "新增湖北省自定义审核规则"}
        open={modalOpen}
        onCancel={() => {
          setModalOpen(false);
          setEditingRule(null);
        }}
        onOk={handleSubmitModal}
        confirmLoading={saving}
        okText={editingRule ? "保存修改并重算" : "保存并立即重算抽查"}
        cancelText="取消"
        width={580}
      >
        <Flex justify="space-between" align="center" style={{ marginBottom: 12 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {editingRule
              ? "修改后将即时生效并重算当前处方抽查命中结果。"
              : "新增规则后将立即纳入当前处方抽查与智能体审方工具。"}
          </Text>
          {!editingRule && (
            <Button size="small" type="link" onClick={handleFillDemoRule}>
              一键填入演示规则
            </Button>
          )}
        </Flex>
        <Form form={form} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={14}>
              <Form.Item name="rule_name" label="规则名称" rules={[{ required: true, message: "请填写规则名称" }]}>
                <Input placeholder="如：儿童布洛芬处方重点抽查" />
              </Form.Item>
            </Col>
            <Col span={10}>
              <Form.Item name="category" label="规则分类" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: "儿科安全", label: "儿科安全" },
                    { value: "抗菌药管控", label: "抗菌药管控" },
                    { value: "抗菌药监管", label: "抗菌药监管" },
                    { value: "剂型红线", label: "剂型红线" },
                    { value: "剂型禁忌", label: "剂型禁忌" },
                    { value: "重复用药", label: "重复用药" },
                    { value: "药物相互作用", label: "药物相互作用" },
                    { value: "超适应症", label: "超适应症" },
                    { value: "特殊人群与冷链", label: "特殊人群与冷链" },
                    { value: "自定义监管", label: "自定义监管" },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="severity" label="拦截等级" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: "禁用", label: "禁用" },
                    { value: "重度", label: "重度" },
                    { value: "警示", label: "警示" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="target_drug_keyword" label="目标药品关键词">
                <Input placeholder="如：布洛芬 / 阿莫西林" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="target_age_group" label="人群限定">
                <Select
                  options={[
                    { value: "", label: "不限人群" },
                    { value: "儿童", label: "儿童" },
                    { value: "成人", label: "成人" },
                    { value: "老年", label: "老年" },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="target_diag_keyword" label="目标诊断关键词（选填）">
            <Input placeholder="如：支原体 / 发热 / 上呼吸道" />
          </Form.Item>
          <Form.Item name="condition_desc" label="规则口径与触发条件" rules={[{ required: true, message: "请填写规则触发条件说明" }]}>
            <Input.TextArea rows={2} placeholder="说明该规则的监管依据与触发判定条件" />
          </Form.Item>
          <Form.Item name="action_advice" label="处置建议">
            <Input placeholder="纳入省级抽查清单并推送医共体中心药房复核" />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}

/**
 * 卫健委数据台账 · 2.3.1 公卫五大症候群预警（监测看板 + 明细数据 + 可配置监测规则与实时重算）
 */
export function SyndromeWarningPanel({
  data,
  loading,
  viewMode = "board",
  onSwitchViewMode,
  mutatingRuleCode = "",
  canManageRules = true,
  onUpdateRule,
  onResetRules,
  onOpenMonograph,
  onAskReport,
}) {
  const { token } = theme.useToken();
  const [selectedSyndromeCode, setSelectedSyndromeCode] = useState("");
  const [detailTab, setDetailTab] = useState("syndromes");
  const [driverQuery, setDriverQuery] = useState("");
  const [editingRuleCode, setEditingRuleCode] = useState("");
  const [savingRule, setSavingRule] = useState(false);
  const [ruleForm] = Form.useForm();

  const sm = data?.summary || {};
  const syndromes = data?.syndromes || [];
  const monitoringRules = data?.monitoring_rules || [];
  const availableDrugs = data?.available_drugs || [];
  const drivers = data?.top_driver_drugs || [];
  const byRegion = data?.by_region || [];
  const trend = data?.monthly_trend || [];

  const syndromeByCode = useMemo(
    () => Object.fromEntries(syndromes.map((s) => [s.syndrome_code, s])),
    [syndromes]
  );
  const selectedSyndrome = selectedSyndromeCode ? syndromeByCode[selectedSyndromeCode] || null : null;
  const editingRule = useMemo(
    () => monitoringRules.find((r) => r.syndrome_code === editingRuleCode) || null,
    [monitoringRules, editingRuleCode]
  );
  const editingSyndrome = editingRuleCode ? syndromeByCode[editingRuleCode] || null : null;

  const watchedEnabled = Form.useWatch("enabled", ruleForm);
  const watchedRedYoy = Form.useWatch("red_yoy_pct", ruleForm);
  const watchedRedMom = Form.useWatch("red_mom_pct", ruleForm);
  const watchedAmberYoy = Form.useWatch("amber_yoy_pct", ruleForm);
  const watchedAmberMom = Form.useWatch("amber_mom_pct", ruleForm);

  const livePreviewAlert = useMemo(() => {
    if (!editingSyndrome) return null;
    return previewSyndromeAlert(editingSyndrome.yoy_pct, editingSyndrome.mom_pct, {
      enabled: watchedEnabled ?? editingRule?.enabled ?? true,
      red_yoy_pct: watchedRedYoy ?? editingRule?.red_yoy_pct ?? 35,
      red_mom_pct: watchedRedMom ?? editingRule?.red_mom_pct ?? 30,
      amber_yoy_pct: watchedAmberYoy ?? editingRule?.amber_yoy_pct ?? 18,
      amber_mom_pct: watchedAmberMom ?? editingRule?.amber_mom_pct ?? 15,
    });
  }, [editingSyndrome, editingRule, watchedEnabled, watchedRedYoy, watchedRedMom, watchedAmberYoy, watchedAmberMom]);

  const drugOptions = useMemo(() => {
    const merged = new Set(availableDrugs);
    for (const r of monitoringRules) {
      for (const d of r.sentinel_drugs || []) merged.add(d);
    }
    return Array.from(merged).map((name) => ({ value: name, label: name }));
  }, [availableDrugs, monitoringRules]);

  const handleOpenRuleModal = (rule) => {
    setEditingRuleCode(rule.syndrome_code);
    ruleForm.setFieldsValue({
      enabled: rule.enabled,
      red_yoy_pct: rule.red_yoy_pct,
      red_mom_pct: rule.red_mom_pct,
      amber_yoy_pct: rule.amber_yoy_pct,
      amber_mom_pct: rule.amber_mom_pct,
      sentinel_drugs: rule.sentinel_drugs || [],
      clinical_signal_note: rule.clinical_signal_note || "",
      response_advice: rule.response_advice || "",
    });
  };

  const handleSubmitRule = async () => {
    if (!editingRule) return;
    try {
      const vals = await ruleForm.validateFields();
      setSavingRule(true);
      await onUpdateRule?.(editingRule.syndrome_code, vals);
      setEditingRuleCode("");
    } catch {
      // 校验或接口异常由 Form / Toast 展示
    } finally {
      setSavingRule(false);
    }
  };

  const filteredDrivers = useMemo(() => {
    const q = driverQuery.trim().toLowerCase();
    if (!q) return drivers;
    return drivers.filter((d) =>
      `${d.common_name || ""} ${d.spec || ""} ${d.category_l1 || ""}`.toLowerCase().includes(q)
    );
  }, [drivers, driverQuery]);

  const maxYoy = useMemo(
    () => Math.max(40, ...syndromes.map((s) => Math.abs(Number(s.yoy_pct) || 0))),
    [syndromes]
  );

  const maxDriverYoy = useMemo(
    () => Math.max(40, ...drivers.map((d) => Math.abs(Number(d.yoy_pct) || 0))),
    [drivers]
  );

  const maxRegionQty = useMemo(
    () => Math.max(1, ...byRegion.map((r) => Number(r.respiratory_qty) || 0)),
    [byRegion]
  );

  const trendChartData = useMemo(() => {
    const base = trend.map((row) => ({
      label: row.month,
      respiratory_fever: row.respiratory_fever,
      diarrhea: row.diarrhea,
      fever_rash: row.fever_rash,
      encephalitis_meningitis: row.encephalitis_meningitis,
    }));
    if (syndromes.length > 0 && data?.next_month) {
      const forecastMap = Object.fromEntries(syndromes.map((s) => [s.syndrome_code, s.next_month_forecast_qty]));
      base.push({
        label: data.next_month,
        _forecast: true,
        respiratory_fever: forecastMap.respiratory_fever ?? 0,
        diarrhea: forecastMap.diarrhea ?? 0,
        fever_rash: forecastMap.fever_rash ?? 0,
        encephalitis_meningitis: forecastMap.encephalitis_meningitis ?? 0,
      });
    }
    return base;
  }, [trend, syndromes, data?.next_month]);

  const matchedDrivers = useMemo(() => {
    if (!selectedSyndrome) return [];
    const sentinels = selectedSyndrome.sentinel_drugs || [];
    if (!sentinels.length) return [];
    return drivers.filter((d) =>
      sentinels.some((kw) => {
        const cleanKw = String(kw || "").replace(/（.*?）|\(.*?\)/g, "").slice(0, 4);
        return cleanKw && String(d.common_name || "").includes(cleanKw);
      })
    );
  }, [selectedSyndrome, drivers]);

  if (!data && !loading) {
    return <Empty description="暂无本期五大症候群预警数据" />;
  }

  const synHospitalColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 220,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.hospital}>{r.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.hosp_level} · {r.area_name || r.ygt_name}</div>
        </div>
      ),
    },
    {
      title: "当月哨点量",
      dataIndex: "current_qty",
      key: "current_qty",
      width: 96,
      align: "right",
      render: (v) => <Text strong className="tabular-nums">{v}</Text>,
    },
    {
      title: "同比",
      dataIndex: "yoy_pct",
      key: "yoy_pct",
      width: 84,
      align: "right",
      render: (v, r) => (
        <Text
          strong
          className="tabular-nums"
          style={{
            color: r.alert_level === "red" ? token.colorError : r.alert_level === "amber" ? token.colorWarning : token.colorText,
          }}
        >
          {fmtSignedPct(v)}
        </Text>
      ),
    },
    {
      title: "环比",
      dataIndex: "mom_pct",
      key: "mom_pct",
      width: 82,
      align: "right",
      render: (v) => <span className="tabular-nums">{fmtSignedPct(v)}</span>,
    },
    {
      title: "预警",
      dataIndex: "alert_label",
      key: "alert_label",
      width: 100,
      align: "center",
      render: (v, r) => (
        <Tag color={SYNDROME_COLORS[r.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
  ];

  const syndromeTableColumns = [
    {
      title: "法定五大症候群",
      key: "name",
      width: 220,
      render: (_, s) => (
        <div>
          <Text strong style={{ fontSize: 13 }}>{s.syndrome_name}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            哨点药：{(s.sentinel_drugs || []).join("、")}
          </div>
        </div>
      ),
    },
    {
      title: "预警等级",
      dataIndex: "alert_label",
      key: "alert_label",
      width: 110,
      align: "center",
      render: (v, s) => (
        <Tag color={SYNDROME_COLORS[s.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "当月哨点量",
      dataIndex: "current_qty",
      key: "current_qty",
      width: 110,
      align: "right",
      render: (v) => <Text strong className="tabular-nums">{v}</Text>,
    },
    {
      title: "同比",
      dataIndex: "yoy_pct",
      key: "yoy_pct",
      width: 88,
      align: "right",
      render: (v, s) => (
        <Text
          strong
          className="tabular-nums"
          style={{
            color:
              s.alert_level === "red"
                ? token.colorError
                : s.alert_level === "amber"
                  ? token.colorWarning
                  : s.alert_level === "paused"
                    ? token.colorTextTertiary
                    : token.colorSuccess,
          }}
        >
          {fmtSignedPct(v)}
        </Text>
      ),
    },
    {
      title: "环比",
      dataIndex: "mom_pct",
      key: "mom_pct",
      width: 86,
      align: "right",
      render: (v) => <span className="tabular-nums">{fmtSignedPct(v)}</span>,
    },
    {
      title: `${data?.next_month || "下月"}预测`,
      dataIndex: "next_month_forecast_qty",
      key: "forecast",
      width: 114,
      align: "right",
      render: (v, s) => (
        <Text strong className="tabular-nums" style={{ color: s.alert_level === "red" ? token.colorError : token.colorPrimary }}>
          {v}
        </Text>
      ),
    },
    {
      title: "疾病流行信号研判",
      dataIndex: "clinical_signal",
      key: "clinical_signal",
      render: (v) => <div className="wb-cell-full-note">{v || "—"}</div>,
    },
    {
      title: "",
      key: "detail",
      width: 60,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const driverTableColumns = [
    {
      title: "异动品规（点药名查说明书）",
      key: "drug",
      width: 240,
      render: (_, d) => (
        <div>
          <button type="button" className="wb-drug-link" onClick={() => onOpenMonograph?.(d.std_drug_id)}>
            {d.common_name}
          </button>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{d.spec}</div>
        </div>
      ),
    },
    {
      title: "药理分类",
      dataIndex: "category_l1",
      key: "category_l1",
      width: 140,
      render: (v) => <Tag variant="filled" style={{ marginInlineEnd: 0 }}>{v}</Tag>,
    },
    {
      title: "当月用量",
      key: "qty",
      width: 110,
      align: "right",
      render: (_, d) => <Text strong className="tabular-nums">{d.current_qty}{d.pkg_unit}</Text>,
    },
    {
      title: "同比增速",
      dataIndex: "yoy_pct",
      key: "yoy_pct",
      width: 96,
      align: "right",
      render: (v) => (
        <Text strong className="tabular-nums" style={{ color: (v ?? 0) >= 40 ? token.colorError : token.colorWarning }}>
          {fmtSignedPct(v)}
        </Text>
      ),
    },
    {
      title: "环比",
      dataIndex: "mom_pct",
      key: "mom_pct",
      width: 86,
      align: "right",
      render: (v) => <span className="tabular-nums">{fmtSignedPct(v)}</span>,
    },
    {
      title: "预计可撑",
      dataIndex: "estimated_cover_days",
      key: "cover",
      width: 110,
      align: "right",
      render: (v) => (
        <Text strong={v <= 14} className="tabular-nums" style={{ color: v <= 14 ? token.colorError : token.colorTextSecondary }}>
          {v >= 999 ? "库存充裕" : `${v} 天`}
        </Text>
      ),
    },
  ];

  const ruleColumns = [
    {
      title: "法定症候群",
      key: "name",
      width: 184,
      render: (_, r) => {
        const syn = syndromeByCode[r.syndrome_code];
        return (
          <div>
            <Text strong style={{ fontSize: 13 }}>{r.syndrome_name}</Text>
            {syn && (
              <div className="tabular-nums" style={{ fontSize: 11.5, color: token.colorTextTertiary, marginTop: 2 }}>
                实测 同比 {fmtSignedPct(syn.yoy_pct)} · 环比 {fmtSignedPct(syn.mom_pct)}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "当前判定",
      key: "alert",
      width: 108,
      align: "center",
      render: (_, r) => {
        const syn = syndromeByCode[r.syndrome_code];
        const lvl = syn?.alert_level || (r.enabled ? "normal" : "paused");
        const lbl = syn?.alert_label || (r.enabled ? "绿色平稳" : "已暂停监测");
        return (
          <Tag color={SYNDROME_COLORS[lvl] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
            {lbl}
          </Tag>
        );
      },
    },
    {
      title: "红色高预警阈值",
      key: "red",
      width: 158,
      render: (_, r) => (
        <div className="tabular-nums" style={{ fontSize: 12 }}>
          <Text strong style={{ color: token.colorError }}>同比 ≥ {r.red_yoy_pct}%</Text>
          <div style={{ fontSize: 11.5, color: token.colorTextSecondary }}>或 环比 ≥ {r.red_mom_pct}%</div>
        </div>
      ),
    },
    {
      title: "橙色关注阈值",
      key: "amber",
      width: 158,
      render: (_, r) => (
        <div className="tabular-nums" style={{ fontSize: 12 }}>
          <Text strong style={{ color: token.colorWarning }}>同比 ≥ {r.amber_yoy_pct}%</Text>
          <div style={{ fontSize: 11.5, color: token.colorTextSecondary }}>或 环比 ≥ {r.amber_mom_pct}%</div>
        </div>
      ),
    },
    {
      title: "监测哨点药品",
      key: "drugs",
      render: (_, r) => (
        <Flex gap={4} wrap="wrap">
          {(r.sentinel_drugs || []).map((d) => (
            <Tag key={d} color="blue" variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
              {d}
            </Tag>
          ))}
        </Flex>
      ),
    },
    {
      title: "监测状态",
      key: "status",
      width: 84,
      align: "center",
      render: (_, r) => (
        <Tag color={r.enabled ? "success" : "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {r.enabled ? "监测中" : "已暂停"}
        </Tag>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 146,
      align: "right",
      render: (_, r) => {
        const busy = mutatingRuleCode === r.syndrome_code || mutatingRuleCode === "__reset__";
        return (
          <Space size={2}>
            <Button
              type="link"
              size="small"
              disabled={!canManageRules || busy}
              icon={<EditOutlined />}
              style={{ paddingInline: 4 }}
              onClick={() => handleOpenRuleModal(r)}
            >
              调整规则
            </Button>
            <Button
              type="link"
              size="small"
              disabled={!canManageRules}
              loading={mutatingRuleCode === r.syndrome_code}
              icon={r.enabled ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
              style={{
                paddingInline: 4,
                color: !canManageRules ? undefined : r.enabled ? token.colorWarning : token.colorSuccess,
              }}
              onClick={() => onUpdateRule?.(r.syndrome_code, { enabled: !r.enabled })}
            >
              {r.enabled ? "暂停" : "启动"}
            </Button>
          </Space>
        );
      },
    },
  ];

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      {viewMode === "board" ? (
        <>
          <div className="wb-syndrome-grid">
            {syndromes.map((s) => {
              const isSelected = selectedSyndromeCode === s.syndrome_code;
              const isPaused = s.alert_level === "paused";
              return (
                <Card
                  key={s.syndrome_code}
                  className={`dsh-kpi-card is-clickable ${isSelected ? "is-selected" : ""} ${s.alert_level === "red" ? "dsh-kpi-card--danger" : s.alert_level === "amber" ? "dsh-kpi-card--blue" : ""}`}
                  style={isPaused ? { opacity: 0.72 } : undefined}
                  size="small"
                  loading={loading}
                  onClick={() => setSelectedSyndromeCode(s.syndrome_code)}
                >
                  <Flex justify="space-between" align="center" gap={4} style={{ marginBottom: 6 }}>
                    <Text strong style={{ fontSize: 13, whiteSpace: "nowrap" }}>
                      {s.syndrome_name.replace("症候群", "")}
                    </Text>
                    <Tag color={SYNDROME_COLORS[s.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11, flexShrink: 0 }}>
                      {s.alert_label}
                    </Tag>
                  </Flex>
                  <div
                    className="tabular-nums"
                    style={{
                      fontSize: 24,
                      fontWeight: 700,
                      lineHeight: 1.18,
                      letterSpacing: "-0.025em",
                      color:
                        s.alert_level === "red"
                          ? token.colorError
                          : s.alert_level === "amber"
                            ? token.colorWarning
                            : isPaused
                              ? token.colorTextTertiary
                              : token.colorText,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {fmtSignedPct(s.yoy_pct)}
                    <span style={{ fontSize: 11.5, fontWeight: 500, color: token.colorTextTertiary, marginLeft: 4 }}>同比</span>
                  </div>
                  <div className="dsh-kpi-footer tabular-nums">
                    <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      当月 {s.current_qty} · 环比 {fmtSignedPct(s.mom_pct)}
                    </span>
                    <span className="dsh-kpi-drill-hint">明细 ›</span>
                  </div>
                </Card>
              );
            })}
          </div>

          <Row gutter={[14, 14]} align="stretch">
            <Col xs={24} lg={14}>
              <Card
                size="small"
                loading={loading}
                className="wb-stretch-card"
                title={<SectionTitle icon={<RadarChartOutlined />} tone="red">五大症候群异动与研判看板</SectionTitle>}
                extra={
                  <Space size={8}>
                    <Text type="secondary" style={{ fontSize: 12 }}>点击症候群查分院明细</Text>
                    {onSwitchViewMode && (
                      <Button size="small" type="link" icon={<SettingOutlined />} style={{ paddingInline: 2 }} onClick={() => onSwitchViewMode("rules")}>
                        调整监测规则
                      </Button>
                    )}
                  </Space>
                }
              >
                <div className="wb-viz-list wb-viz-list--spread">
                  {syndromes.map((s) => {
                    const isSelected = selectedSyndromeCode === s.syndrome_code;
                    const tone = SYNDROME_TONE[s.alert_level] || "green";
                    const rule = s.rule;
                    return (
                      <button
                        key={s.syndrome_code}
                        type="button"
                        className={`wb-viz-row is-clickable ${isSelected ? "is-selected" : ""}`}
                        style={s.alert_level === "paused" ? { opacity: 0.68 } : undefined}
                        onClick={() => setSelectedSyndromeCode(s.syndrome_code)}
                      >
                        <div className="wb-viz-row-head">
                          <span className="wb-viz-row-title">
                            <Text strong style={{ fontSize: 13.5 }}>{s.syndrome_name}</Text>
                            <Tag color={SYNDROME_COLORS[s.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                              {s.alert_label}
                            </Tag>
                          </span>
                          <span className="wb-viz-row-meta tabular-nums">
                            <Text
                              strong
                              style={{
                                color:
                                  s.alert_level === "red"
                                    ? token.colorError
                                    : s.alert_level === "amber"
                                      ? token.colorWarning
                                      : s.alert_level === "paused"
                                        ? token.colorTextTertiary
                                        : token.colorSuccess,
                              }}
                            >
                              同比 {fmtSignedPct(s.yoy_pct)}
                            </Text>
                            <span style={{ fontSize: 12, color: token.colorTextTertiary }}>环比 {fmtSignedPct(s.mom_pct)}</span>
                            <span style={{ fontSize: 12 }}>
                              <strong style={{ color: token.colorText }}>{s.current_qty}</strong>
                              <span style={{ color: token.colorTextTertiary, margin: "0 3px" }}>→</span>
                              <strong style={{ color: s.alert_level === "red" ? token.colorError : token.colorPrimary }}>
                                {s.next_month_forecast_qty}
                              </strong>
                            </span>
                            <span className="wb-row-hint">
                              明细 <RightOutlined style={{ fontSize: 10 }} />
                            </span>
                          </span>
                        </div>
                        <TargetBar value={Math.max(0, Number(s.yoy_pct) || 0)} max={maxYoy} tone={tone} />
                        <div className="wb-cell-full-note" style={{ fontSize: 12, marginTop: 6 }}>
                          {s.clinical_signal}
                        </div>
                        <Flex justify="space-between" wrap="wrap" gap={6} style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 3 }}>
                          <span>哨点药：{(s.sentinel_drugs || []).join("、")}</span>
                          {rule && (
                            <span className="tabular-nums">
                              规则：红 ≥{rule.red_yoy_pct}%/{rule.red_mom_pct}% · 橙 ≥{rule.amber_yoy_pct}%/{rule.amber_mom_pct}%
                            </span>
                          )}
                        </Flex>
                      </button>
                    );
                  })}
                </div>
              </Card>
            </Col>

            <Col xs={24} lg={10}>
              <div className="wb-col-stack">
                <Card
                  size="small"
                  loading={loading}
                  className="wb-stretch-card wb-stretch-card-center"
                  style={{ flex: "1.18 1 auto", height: "auto" }}
                  title={<SectionTitle icon={<LineChartOutlined />} tone="blue">近三月哨点用药走势与下月预测</SectionTitle>}
                  extra={<Text type="secondary" style={{ fontSize: 11.5 }}>虚线为 {data?.next_month} 推演</Text>}
                >
                  <MultiLineTrendChart
                    data={trendChartData}
                    height={250}
                    series={[
                      { key: "respiratory_fever", label: "发热呼吸道", color: "#dc2626", area: true },
                      { key: "diarrhea", label: "腹泻", color: "#d97706" },
                      { key: "fever_rash", label: "发热出疹", color: "#0071e3" },
                      { key: "encephalitis_meningitis", label: "脑炎脑膜炎", color: "#059669" },
                    ]}
                  />
                </Card>

                <Card
                  size="small"
                  loading={loading}
                  className="wb-stretch-card"
                  style={{ flex: "0.82 1 auto", height: "auto" }}
                  title={<SectionTitle icon={<EnvironmentOutlined />} tone="amber">发热呼吸道症候群区域分化（按{data?.region_level || "区域"}）</SectionTitle>}
                >
                  <div className="wb-compare-grid wb-compare-grid--stretch">
                    {byRegion.map((r) => (
                      <div key={r.region_id} className="wb-compare-tile">
                        <div>
                          <Flex justify="space-between" align="center" gap={6}>
                            <span className="wb-hosp-name">{r.region_name}</span>
                            <Tag color={SYNDROME_COLORS[r.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                              {r.alert_label}
                            </Tag>
                          </Flex>
                          <div
                            className="wb-compare-val tabular-nums"
                            style={{
                              color:
                                r.alert_level === "red"
                                  ? token.colorError
                                  : r.alert_level === "amber"
                                    ? token.colorWarning
                                    : token.colorText,
                            }}
                          >
                            {fmtSignedPct(r.yoy_pct)}
                            <span style={{ fontSize: 12, fontWeight: 500, color: token.colorTextTertiary, marginLeft: 5 }}>同比</span>
                          </div>
                        </div>
                        <div>
                          <div style={{ marginTop: 8 }}>
                            <TargetBar value={r.respiratory_qty} max={maxRegionQty} tone={SYNDROME_TONE[r.alert_level] || "red"} />
                          </div>
                          <div className="tabular-nums" style={{ marginTop: 6, fontSize: 11.5, color: token.colorTextTertiary }}>
                            呼吸道哨点量 <strong style={{ color: token.colorText }}>{r.respiratory_qty}</strong> · 环比 {fmtSignedPct(r.mom_pct)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            </Col>
          </Row>

          <Card
            size="small"
            loading={loading}
            title={<SectionTitle icon={<FireOutlined />} tone="red">驱动预警的核心异动单品排行（Top 8）</SectionTitle>}
            extra={<Text type="secondary" style={{ fontSize: 12 }}>按同比增速排序 · 点击蓝色药名查说明书</Text>}
          >
            <Row gutter={[12, 10]}>
              {drivers.map((d) => {
                const isRed = (d.yoy_pct ?? 0) >= 40;
                const lowCover = d.estimated_cover_days <= 14;
                return (
                  <Col key={d.std_drug_id} xs={24} md={12}>
                    <div className="wb-viz-row">
                      <div className="wb-viz-row-head">
                        <span className="wb-viz-row-title">
                          <button type="button" className="wb-drug-link" onClick={() => onOpenMonograph?.(d.std_drug_id)}>
                            {d.common_name}
                          </button>
                          <Text type="secondary" style={{ fontSize: 11.5 }}>{d.spec}</Text>
                          <Tag variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>{d.category_l1}</Tag>
                        </span>
                        <span className="wb-viz-row-meta tabular-nums">
                          <Text strong style={{ color: isRed ? token.colorError : token.colorWarning }}>
                            同比 {fmtSignedPct(d.yoy_pct)}
                          </Text>
                        </span>
                      </div>
                      <TargetBar value={Math.max(0, Number(d.yoy_pct) || 0)} max={maxDriverYoy} tone={isRed ? "red" : "amber"} />
                      <Flex justify="space-between" className="tabular-nums" style={{ marginTop: 6, fontSize: 11.5, color: token.colorTextTertiary }}>
                        <span>当月用量 <strong style={{ color: token.colorText }}>{d.current_qty}{d.pkg_unit}</strong> · 环比 {fmtSignedPct(d.mom_pct)}</span>
                        <span style={{ color: lowCover ? token.colorError : token.colorTextSecondary, fontWeight: lowCover ? 600 : 400 }}>
                          {d.estimated_cover_days >= 999 ? "库存充裕" : `预计可撑 ${d.estimated_cover_days} 天`}
                        </span>
                      </Flex>
                    </div>
                  </Col>
                );
              })}
            </Row>
          </Card>
        </>
      ) : viewMode === "table" ? (
        <>
          <div className="wb-subview-bar">
            <div className="wb-filter-pills" role="tablist" aria-label="症候群明细表切换">
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "syndromes"}
                className={`wb-filter-pill ${detailTab === "syndromes" ? "is-active" : ""}`}
                onClick={() => setDetailTab("syndromes")}
              >
                <TableOutlined style={{ marginRight: 5 }} />
                症候群预警总表
                <span className="wb-subview-count tabular-nums">{syndromes.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "drivers"}
                className={`wb-filter-pill ${detailTab === "drivers" ? "is-active" : ""}`}
                onClick={() => setDetailTab("drivers")}
              >
                <MedicineBoxOutlined style={{ marginRight: 5 }} />
                异动品规明细
                <span className="wb-subview-count tabular-nums">{drivers.length}</span>
              </button>
            </div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {detailTab === "syndromes" ? "点击任意症候群行查分院明细" : "点击蓝色药名查看药品说明书"}
            </Text>
          </div>

          {detailTab === "syndromes" ? (
            <Card
              size="small"
              loading={loading}
              title={<SectionTitle icon={<TableOutlined />} tone="blue">五大症候群药品异动预警总表</SectionTitle>}
              extra={<Text type="secondary" style={{ fontSize: 12 }}>点击任意行查分院明细</Text>}
            >
              <Table
                size="small"
                rowKey="syndrome_code"
                columns={syndromeTableColumns}
                dataSource={syndromes}
                pagination={false}
                scroll={{ x: 1080 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => setSelectedSyndromeCode(record.syndrome_code),
                })}
              />
            </Card>
          ) : (
            <Card
              size="small"
              loading={loading}
              title={<SectionTitle icon={<MedicineBoxOutlined />} tone="amber">驱动预警异动品规明细（{filteredDrivers.length} 项）</SectionTitle>}
              extra={
                <Input
                  size="small"
                  allowClear
                  prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                  placeholder="搜药名 / 规格 / 药理分类"
                  style={{ width: 220 }}
                  value={driverQuery}
                  onChange={(e) => setDriverQuery(e.target.value)}
                />
              }
            >
              <Table
                size="small"
                rowKey="std_drug_id"
                columns={driverTableColumns}
                dataSource={filteredDrivers}
                pagination={{ pageSize: 10, hideOnSinglePage: true }}
                scroll={{ x: 880 }}
              />
            </Card>
          )}
        </>
      ) : (
        <>
          <Row gutter={[14, 14]}>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card dsh-kpi-card--blue" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="法定监测症候群" value={monitoringRules.length || 5} suffix="类" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <RadarChartOutlined />
                  </span>
                </Flex>
                <div className="dsh-kpi-footer">
                  <span>覆盖呼吸道、腹泻、出疹、出血、脑膜炎</span>
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="当前监测运行中" value={sm.enabled_count ?? monitoringRules.filter((r) => r.enabled).length} suffix="类" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <CheckCircleOutlined />
                  </span>
                </Flex>
                <div className="dsh-kpi-footer">
                  <span>已暂停 {sm.paused_count ?? monitoringRules.filter((r) => !r.enabled).length} 类 · 调整即刻生效</span>
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card dsh-kpi-card--danger" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="当前触发预警" value={(sm.red_count ?? 0) + (sm.amber_count ?? 0)} suffix="类" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <AlertOutlined />
                  </span>
                </Flex>
                <div className="dsh-kpi-footer">
                  <span>红牌高预警 {sm.red_count ?? 0} · 橙牌关注 {sm.amber_count ?? 0}</span>
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="纳入哨点药品" value={sm.sentinel_drug_count ?? 0} suffix="种" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <MedicineBoxOutlined />
                  </span>
                </Flex>
                <div className="dsh-kpi-footer">
                  <span>修改阈值与哨点药同步联动智能体研判</span>
                </div>
              </Card>
            </Col>
          </Row>

          <Card
            size="small"
            loading={loading}
            title={<SectionTitle icon={<SettingOutlined />} tone="blue">湖北省五大症候群预警监测规则配置</SectionTitle>}
            extra={
              <Space size={10}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  调整阈值或启停监测后，看板、分院与区域分化即时重算
                </Text>
                {canManageRules && (
                  <Popconfirm
                    title="恢复省级默认监测规则？"
                    description="将把 5 类症候群的红/橙阈值、哨点药品与启用状态恢复为省级默认基线（红 ≥35%/30%、橙 ≥18%/15%）。"
                    okText="确认恢复"
                    cancelText="取消"
                    onConfirm={() => onResetRules?.()}
                  >
                    <Button
                      size="small"
                      icon={<ReloadOutlined />}
                      loading={mutatingRuleCode === "__reset__"}
                    >
                      恢复默认规则
                    </Button>
                  </Popconfirm>
                )}
              </Space>
            }
          >
            <Table
              size="small"
              rowKey="syndrome_code"
              columns={ruleColumns}
              dataSource={monitoringRules}
              pagination={false}
              scroll={{ x: 1020 }}
            />
          </Card>
        </>
      )}

      <Drawer
        title={selectedSyndrome ? `${selectedSyndrome.syndrome_name} · 监测预警明细` : "症候群监测明细"}
        open={Boolean(selectedSyndrome)}
        onClose={() => setSelectedSyndromeCode("")}
        styles={{ wrapper: { width: 760 } }}
        extra={
          selectedSyndrome && (
            <Space size={8}>
              {canManageRules && selectedSyndrome.rule && (
                <Button
                  size="small"
                  icon={<SettingOutlined />}
                  onClick={() => handleOpenRuleModal(selectedSyndrome.rule)}
                >
                  调整预警阈值
                </Button>
              )}
              {onAskReport && (
                <Button
                  size="small"
                  type="primary"
                  icon={<RadarChartOutlined />}
                  onClick={() => {
                    const target = selectedSyndrome;
                    setSelectedSyndromeCode("");
                    onAskReport(target);
                  }}
                >
                  智能体专项研判
                </Button>
              )}
            </Space>
          )
        }
      >
        {selectedSyndrome && (
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <Flex align="center" gap={8} wrap="wrap">
              <Tag color={SYNDROME_COLORS[selectedSyndrome.alert_level] || "default"} variant="filled">
                {selectedSyndrome.alert_label}
              </Tag>
              <Text type="secondary" style={{ fontSize: 12.5 }}>
                监测范围：{data?.scope_name} · 统计月份：{data?.month}
              </Text>
              {selectedSyndrome.rule && (
                <Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>
                  · 当前阈值：红 ≥{selectedSyndrome.rule.red_yoy_pct}%/{selectedSyndrome.rule.red_mom_pct}%，橙 ≥{selectedSyndrome.rule.amber_yoy_pct}%/{selectedSyndrome.rule.amber_mom_pct}%
                </Text>
              )}
            </Flex>

            <div className="wb-drawer-kpis">
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">当月哨点量</div>
                <div className="wb-drawer-kpi-val">{selectedSyndrome.current_qty}</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">同比增速</div>
                <div
                  className="wb-drawer-kpi-val"
                  style={{
                    color:
                      selectedSyndrome.alert_level === "red"
                        ? token.colorError
                        : selectedSyndrome.alert_level === "amber"
                          ? token.colorWarning
                          : token.colorText,
                  }}
                >
                  {fmtSignedPct(selectedSyndrome.yoy_pct)}
                </div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">环比增速</div>
                <div className="wb-drawer-kpi-val">{fmtSignedPct(selectedSyndrome.mom_pct)}</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">{data?.next_month || "下月"}预测</div>
                <div className="wb-drawer-kpi-val">{selectedSyndrome.next_month_forecast_qty}</div>
              </div>
            </div>

            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="监测哨点药品">
                <Flex gap={6} wrap="wrap">
                  {(selectedSyndrome.sentinel_drugs || []).map((drugName) => (
                    <Tag key={drugName} color="blue" variant="filled" style={{ marginInlineEnd: 0 }}>
                      {drugName}
                    </Tag>
                  ))}
                </Flex>
              </Descriptions.Item>
              <Descriptions.Item label="流行信号研判">{selectedSyndrome.clinical_signal}</Descriptions.Item>
              {selectedSyndrome.response_advice && (
                <Descriptions.Item label="预警处置建议">{selectedSyndrome.response_advice}</Descriptions.Item>
              )}
            </Descriptions>

            {(selectedSyndrome.monthly_series || []).length > 0 && (
              <Card size="small" title="近三月该症候群哨点用药趋势">
                <MultiLineTrendChart
                  height={165}
                  data={[
                    ...(selectedSyndrome.monthly_series || []).map((pt) => ({ label: pt.month, qty: pt.qty })),
                    ...(data?.next_month ? [{ label: data.next_month, qty: selectedSyndrome.next_month_forecast_qty, _forecast: true }] : []),
                  ]}
                  series={[
                    {
                      key: "qty",
                      label: selectedSyndrome.syndrome_name,
                      color: selectedSyndrome.alert_level === "red" ? "#dc2626" : selectedSyndrome.alert_level === "amber" ? "#d97706" : "#0071e3",
                      area: true,
                    },
                  ]}
                />
              </Card>
            )}

            <Card size="small" title={`辖区各医疗机构分院哨点用药明细（${(selectedSyndrome.by_hospital || []).length} 家）`}>
              <Table
                size="small"
                rowKey="std_org_id"
                columns={synHospitalColumns}
                dataSource={selectedSyndrome.by_hospital || []}
                pagination={false}
                scroll={{ x: 580 }}
              />
            </Card>

            {matchedDrivers.length > 0 && (
              <Card size="small" title="关联异动驱动品规（点药名查说明书）">
                <div className="wb-viz-list">
                  {matchedDrivers.map((d) => (
                    <div key={d.std_drug_id} className="wb-viz-row">
                      <div className="wb-viz-row-head" style={{ marginBottom: 4 }}>
                        <span className="wb-viz-row-title">
                          <button type="button" className="wb-drug-link" onClick={() => onOpenMonograph?.(d.std_drug_id)}>
                            {d.common_name}
                          </button>
                          <Text type="secondary" style={{ fontSize: 11.5 }}>{d.spec}</Text>
                        </span>
                        <span className="wb-viz-row-meta tabular-nums">
                          <span>当月 {d.current_qty}{d.pkg_unit}</span>
                          <Text strong style={{ color: token.colorError }}>同比 {fmtSignedPct(d.yoy_pct)}</Text>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </Space>
        )}
      </Drawer>

      <Modal
        title={editingRule ? `调整监测规则 · ${editingRule.syndrome_name}` : "调整症候群监测规则"}
        open={Boolean(editingRule)}
        onCancel={() => setEditingRuleCode("")}
        onOk={handleSubmitRule}
        confirmLoading={savingRule}
        okText="保存并即时重算预警"
        cancelText="取消"
        width={620}
      >
        {editingRule && (
          <>
            {editingSyndrome && livePreviewAlert && (
              <div className="wb-rule-preview-box">
                <div className="tabular-nums" style={{ fontSize: 12.5 }}>
                  <Text strong>{data?.month} 实测数据：</Text>
                  <span>同比 {fmtSignedPct(editingSyndrome.yoy_pct)} · 环比 {fmtSignedPct(editingSyndrome.mom_pct)}</span>
                </div>
                <Space size={6}>
                  <Text type="secondary" style={{ fontSize: 12 }}>当前</Text>
                  <Tag color={SYNDROME_COLORS[editingSyndrome.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
                    {editingSyndrome.alert_label}
                  </Tag>
                  <Text type="secondary" style={{ fontSize: 12 }}>→ 调整后</Text>
                  <Tag color={SYNDROME_COLORS[livePreviewAlert.level] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
                    {livePreviewAlert.label}
                  </Tag>
                </Space>
              </div>
            )}

            <Form form={ruleForm} layout="vertical" size="small">
              <Form.Item name="enabled" label="监测状态" valuePropName="checked">
                <Switch checkedChildren="监测中" unCheckedChildren="已暂停" />
              </Form.Item>

              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item
                    name="red_yoy_pct"
                    label="红色高预警 · 同比增速阈值（≥ %）"
                    rules={[
                      { required: true, message: "请填写红色同比阈值" },
                      ({ getFieldValue }) => ({
                        validator(_, val) {
                          const amber = Number(getFieldValue("amber_yoy_pct") ?? 0);
                          if (val != null && Number(val) <= amber) {
                            return Promise.reject(new Error("须大于橙色关注同比阈值"));
                          }
                          return Promise.resolve();
                        },
                      }),
                    ]}
                  >
                    <InputNumber min={1} max={500} step={1} suffix="%" style={{ width: "100%" }} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name="red_mom_pct"
                    label="红色高预警 · 环比增速阈值（≥ %）"
                    rules={[
                      { required: true, message: "请填写红色环比阈值" },
                      ({ getFieldValue }) => ({
                        validator(_, val) {
                          const amber = Number(getFieldValue("amber_mom_pct") ?? 0);
                          if (val != null && Number(val) <= amber) {
                            return Promise.reject(new Error("须大于橙色关注环比阈值"));
                          }
                          return Promise.resolve();
                        },
                      }),
                    ]}
                  >
                    <InputNumber min={1} max={500} step={1} suffix="%" style={{ width: "100%" }} />
                  </Form.Item>
                </Col>
              </Row>

              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item
                    name="amber_yoy_pct"
                    label="橙色关注 · 同比增速阈值（≥ %）"
                    dependencies={["red_yoy_pct"]}
                    rules={[{ required: true, message: "请填写橙色同比阈值" }]}
                  >
                    <InputNumber min={0} max={499} step={1} suffix="%" style={{ width: "100%" }} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name="amber_mom_pct"
                    label="橙色关注 · 环比增速阈值（≥ %）"
                    dependencies={["red_mom_pct"]}
                    rules={[{ required: true, message: "请填写橙色环比阈值" }]}
                  >
                    <InputNumber min={0} max={499} step={1} suffix="%" style={{ width: "100%" }} />
                  </Form.Item>
                </Col>
              </Row>

              <Form.Item
                name="sentinel_drugs"
                label="监测哨点药品（可多选或输入新药名后回车）"
                rules={[
                  ({ getFieldValue }) => ({
                    validator(_, val) {
                      if (getFieldValue("enabled") && (!val || val.length === 0)) {
                        return Promise.reject(new Error("启用监测时至少保留 1 种哨点药品"));
                      }
                      return Promise.resolve();
                    },
                  }),
                ]}
              >
                <Select mode="tags" tokenSeparators={[",", "、", "，"]} options={drugOptions} placeholder="选择或输入哨点监测药品" />
              </Form.Item>

              <Form.Item name="clinical_signal_note" label="疾病流行信号研判口径">
                <Input.TextArea rows={2} placeholder="说明该症候群哨点用药波动对应的流行研判口径" />
              </Form.Item>

              <Form.Item name="response_advice" label="预警处置建议">
                <Input.TextArea rows={2} placeholder="触发预警后的备药调度与临床/疾控联动建议" />
              </Form.Item>
            </Form>
          </>
        )}
      </Modal>
    </Space>
  );
}

/**
 * 卫健委数据台账 · 2.3.3 国家基本药物配备使用情况分析（双目标基准线对标图 + 大类短板条 + 趋势图 + 非基药金额排行）
 */
export function EssentialDrugPanel({ data, loading, viewMode = "board", onOpenMonograph }) {
  const { token } = theme.useToken();
  const [selectedHospital, setSelectedHospital] = useState(null);
  const [hospDrugFilter, setHospDrugFilter] = useState("all");
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [detailTab, setDetailTab] = useState("hospitals");
  const [nonEssQuery, setNonEssQuery] = useState("");
  const sm = data?.summary || {};
  const byHospital = data?.by_hospital || [];
  const byCategory = data?.by_category || [];
  const nonEssTop = data?.non_essential_top_drugs || [];
  const trend = data?.monthly_trend || [];

  const top5NonEss = useMemo(() => nonEssTop.slice(0, 5), [nonEssTop]);

  const nonEssCategoryBreakdown = useMemo(() => {
    const map = new Map();
    for (const d of nonEssTop) {
      const cat = d.category_l1 || "其他";
      const prev = map.get(cat) || { category_l1: cat, amt: 0, count: 0 };
      prev.amt += Number(d.amt) || 0;
      prev.count += 1;
      map.set(cat, prev);
    }
    const list = Array.from(map.values()).sort((a, b) => b.amt - a.amt);
    const total = list.reduce((s, x) => s + x.amt, 0) || 1;
    const maxAmt = Math.max(1, ...list.map((x) => x.amt));
    return list.map((x) => ({
      ...x,
      amt: Math.round(x.amt * 10) / 10,
      sharePct: Math.round((x.amt / total) * 100),
      barPct: Math.round((x.amt / maxAmt) * 100),
    }));
  }, [nonEssTop]);

  const amountSegments = useMemo(() => {
    const essAmt = Math.round(Number(sm.essential_amount || 0));
    const totalAmt = Math.round(Number(sm.total_amount || 0));
    const nonEssAmt = Math.max(0, totalAmt - essAmt);
    return [
      { key: "ess_amt", label: "国家基药", value: essAmt, unit: "元", color: "#059669" },
      { key: "non_amt", label: "非基本药物", value: nonEssAmt, unit: "元", color: "#d97706" },
    ];
  }, [sm.essential_amount, sm.total_amount]);

  const qtySegments = useMemo(() => {
    const qtyShare = Number(sm.qty_share_pct ?? 0);
    const nonQtyShare = Math.max(0, Math.round((100 - qtyShare) * 10) / 10);
    return [
      { key: "ess_qty", label: "基药数量", value: qtyShare, unit: "%", color: "#0071e3" },
      { key: "non_qty", label: "非基药数量", value: nonQtyShare, unit: "%", color: "#94a3b8" },
    ];
  }, [sm.qty_share_pct]);

  const filteredNonEss = useMemo(() => {
    const q = nonEssQuery.trim().toLowerCase();
    if (!q) return nonEssTop;
    return nonEssTop.filter((d) =>
      `${d.common_name || ""} ${d.spec || ""} ${d.category_l1 || ""}`.toLowerCase().includes(q)
    );
  }, [nonEssTop, nonEssQuery]);

  const maxNonEssAmt = useMemo(
    () => Math.max(1, ...top5NonEss.map((d) => Number(d.amt) || 0)),
    [top5NonEss]
  );

  const trendChartData = useMemo(
    () =>
      trend.map((t) => ({
        label: t.month,
        qty_share_pct: t.qty_share_pct,
        amount_share_pct: t.amount_share_pct,
        total_amount: t.total_amount,
      })),
    [trend]
  );

  const hospDrawerDrugs = useMemo(() => {
    const list = selectedHospital?.drugs || [];
    if (hospDrugFilter === "essential") return list.filter((d) => d.is_essential_drug);
    if (hospDrugFilter === "non_essential") return list.filter((d) => !d.is_essential_drug);
    return list;
  }, [selectedHospital, hospDrugFilter]);

  const catNonEssDrugs = useMemo(() => {
    if (!selectedCategory) return [];
    return nonEssTop.filter((d) => d.category_l1 === selectedCategory.category_l1);
  }, [selectedCategory, nonEssTop]);

  if (!data && !loading) {
    return <Empty description="暂无本期基本药物配备使用数据" />;
  }

  const nonEssColumns = [
    {
      title: "非基药品规（点药名查说明书）",
      key: "drug",
      render: (_, r) => (
        <div>
          <button
            type="button"
            className="wb-drug-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMonograph?.(r.std_drug_id);
            }}
          >
            {r.common_name}
          </button>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.spec} · {r.category_l1}</div>
        </div>
      ),
    },
    { title: "处方", dataIndex: "pres_cnt", key: "pres_cnt", align: "right", width: 72, render: (v) => <span className="tabular-nums">{v} 张</span> },
    { title: "发药量", key: "qty", align: "right", width: 88, render: (_, r) => <span className="tabular-nums">{r.qty}{r.pkg_unit}</span> },
    { title: "金额(元)", dataIndex: "amt", key: "amt", align: "right", width: 96, render: (v) => <Text strong className="tabular-nums">¥{Number(v).toLocaleString()}</Text> },
  ];

  const hospDrugColumns = [
    {
      title: "药品品规（查说明书）",
      key: "drug",
      render: (_, r) => (
        <div>
          <button type="button" className="wb-drug-link" onClick={() => onOpenMonograph?.(r.std_drug_id)}>
            {r.common_name}
          </button>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.spec} · {r.category_l1}</div>
        </div>
      ),
    },
    {
      title: "基药属性",
      dataIndex: "is_essential_drug",
      key: "ess",
      width: 96,
      align: "center",
      render: (v) => (
        <Tag color={v ? "success" : "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v ? "国家基药" : "非基药"}
        </Tag>
      ),
    },
    { title: "处方数", dataIndex: "pres_cnt", key: "pres_cnt", width: 76, align: "right", render: (v) => <span className="tabular-nums">{v} 张</span> },
    { title: "发药量", key: "qty", width: 92, align: "right", render: (_, r) => <span className="tabular-nums">{r.qty}{r.pkg_unit}</span> },
    { title: "金额(元)", dataIndex: "amt", key: "amt", width: 98, align: "right", render: (v) => <Text strong className="tabular-nums">¥{Number(v).toLocaleString()}</Text> },
  ];

  const hospEssTableColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 220,
      render: (_, h) => (
        <div>
          <span className="wb-hosp-name" title={h.hospital}>{h.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{h.hosp_level} · {h.ygt_name}</div>
        </div>
      ),
    },
    {
      title: "目录配备率 / 目标",
      key: "eq",
      width: 150,
      align: "right",
      render: (_, h) => {
        const ok = h.equipping_rate_pct >= h.target_equipping_pct;
        return (
          <span className="tabular-nums">
            <Text strong style={{ color: ok ? token.colorSuccess : token.colorWarning }}>{h.equipping_rate_pct}%</Text>
            <Text type="secondary" style={{ fontSize: 11.5 }}> / ≥{h.target_equipping_pct}%</Text>
          </span>
        );
      },
    },
    {
      title: "数量占比 / 目标",
      key: "qty",
      width: 150,
      align: "right",
      render: (_, h) => {
        const ok = h.qty_share_pct >= h.target_usage_pct;
        return (
          <span className="tabular-nums">
            <Text strong style={{ color: ok ? token.colorSuccess : token.colorError }}>{h.qty_share_pct}%</Text>
            <Text type="secondary" style={{ fontSize: 11.5 }}> / ≥{h.target_usage_pct}%</Text>
          </span>
        );
      },
    },
    {
      title: "处方占比",
      dataIndex: "pres_share_pct",
      key: "pres",
      width: 90,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "金额占比",
      dataIndex: "amount_share_pct",
      key: "amt",
      width: 90,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "达标状态",
      dataIndex: "compliance_status",
      key: "status",
      width: 96,
      align: "center",
      render: (v) => (
        <Tag color={v === "达标" ? "success" : "warning"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "",
      key: "detail",
      width: 60,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const catEssTableColumns = [
    { title: "药理大类", dataIndex: "category_l1", key: "cat", render: (v) => <Text strong>{v}</Text> },
    {
      title: "基药 / 总量",
      key: "vol",
      align: "right",
      render: (_, c) => <span className="tabular-nums">{c.essential_qty} / {c.total_qty}</span>,
    },
    {
      title: "数量占比",
      dataIndex: "qty_share_pct",
      key: "qty",
      align: "right",
      render: (v) => (
        <Text strong className="tabular-nums" style={{ color: v < 30 ? token.colorError : v < 60 ? token.colorWarning : token.colorSuccess }}>
          {v}%
        </Text>
      ),
    },
    {
      title: "金额占比",
      dataIndex: "amount_share_pct",
      key: "amt",
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "",
      key: "detail",
      width: 56,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      {viewMode === "board" ? (
        <>
          <Row gutter={[14, 14]}>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card dsh-kpi-card--blue" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="基药目录配备率" value={sm.equipping_rate_pct ?? 0} suffix="%" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <MedicineBoxOutlined />
                  </span>
                </Flex>
                <div className="dsh-kpi-footer">
                  <span>基药 {sm.essential_catalog_count ?? 0} / {sm.total_catalog_count ?? 0} 品规（2018版）</span>
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="基药处方量占比" value={sm.pres_share_pct ?? 0} suffix="%" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <FileTextOutlined />
                  </span>
                </Flex>
                <div className="dsh-kpi-footer">
                  <span>门急诊含基药处方比例</span>
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="基药数量占比" value={sm.qty_share_pct ?? 0} suffix="%" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <CheckCircleOutlined />
                  </span>
                </Flex>
                <div className="dsh-kpi-footer">
                  <span>达标医疗机构 {sm.compliant_hospitals ?? 0} / {sm.total_hospitals ?? 0} 家</span>
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="基药金额占比" value={sm.amount_share_pct ?? 0} suffix="%" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <SafetyCertificateOutlined />
                  </span>
                </Flex>
                <div className="dsh-kpi-footer">
                  <span>基药金额 ¥{Number(sm.essential_amount ?? 0).toLocaleString()}</span>
                </div>
              </Card>
            </Col>
          </Row>

          <Card
            size="small"
            loading={loading}
            title={<SectionTitle icon={<BankOutlined />} tone="blue">各医疗机构基药配备与使用达标对标</SectionTitle>}
            extra={
              <Flex align="center" gap={12}>
                <TargetLegend text="国家分级目标线" />
                <Text type="secondary" style={{ fontSize: 12 }}>点击医院查明细</Text>
              </Flex>
            }
          >
            <div className="wb-viz-list">
              {byHospital.map((h) => {
                const eqOk = h.equipping_rate_pct >= h.target_equipping_pct;
                const qtyOk = h.qty_share_pct >= h.target_usage_pct;
                return (
                  <button
                    key={h.std_org_id}
                    type="button"
                    className="wb-bench-row"
                    onClick={() => {
                      setSelectedHospital(h);
                      setHospDrugFilter("all");
                    }}
                  >
                    <div>
                      <span className="wb-hosp-name" title={h.hospital}>{h.hospital}</span>
                      <div style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 2 }}>
                        {h.hosp_level} · {h.ygt_name}
                      </div>
                    </div>

                    <div>
                      <Flex justify="space-between" className="tabular-nums" style={{ fontSize: 12, marginBottom: 5 }}>
                        <span style={{ color: token.colorTextSecondary }}>目录配备率</span>
                        <span>
                          <Text strong style={{ color: eqOk ? token.colorSuccess : token.colorWarning }}>{h.equipping_rate_pct}%</Text>
                          <Text type="secondary" style={{ fontSize: 11, marginLeft: 5 }}>目标≥{h.target_equipping_pct}%</Text>
                        </span>
                      </Flex>
                      <TargetBar value={h.equipping_rate_pct} max={100} target={h.target_equipping_pct} tone={eqOk ? "green" : "amber"} />
                    </div>

                    <div>
                      <Flex justify="space-between" className="tabular-nums" style={{ fontSize: 12, marginBottom: 5 }}>
                        <span style={{ color: token.colorTextSecondary }}>基药数量占比</span>
                        <span>
                          <Text strong style={{ color: qtyOk ? token.colorSuccess : token.colorError }}>{h.qty_share_pct}%</Text>
                          <Text type="secondary" style={{ fontSize: 11, marginLeft: 5 }}>目标≥{h.target_usage_pct}%</Text>
                        </span>
                      </Flex>
                      <TargetBar value={h.qty_share_pct} max={100} target={h.target_usage_pct} tone={qtyOk ? "blue" : "red"} />
                    </div>

                    <Flex vertical align="flex-end" gap={4} className="tabular-nums">
                      <Tag color={h.compliance_status === "达标" ? "success" : "warning"} variant="filled" style={{ marginInlineEnd: 0 }}>
                        {h.compliance_status}
                      </Tag>
                      <span style={{ fontSize: 11, color: token.colorTextTertiary }}>
                        处方 {h.pres_share_pct}% · 金额 {h.amount_share_pct}%
                      </span>
                    </Flex>

                    <span className="wb-row-hint" style={{ justifySelf: "end" }}>
                      明细 <RightOutlined style={{ fontSize: 10 }} />
                    </span>
                  </button>
                );
              })}
            </div>
          </Card>

          <Row gutter={[14, 14]} align="stretch">
            <Col xs={24} lg={12}>
              <Card
                size="small"
                loading={loading}
                className="wb-stretch-card"
                title={<SectionTitle icon={<AppstoreOutlined />} tone="amber">按药理大类基药使用占比</SectionTitle>}
                extra={
                  <Flex align="center" gap={10}>
                    <TargetLegend text="50% 参考线" />
                    <Text type="secondary" style={{ fontSize: 12 }}>点击看替代重点</Text>
                  </Flex>
                }
              >
                <div className="wb-viz-list wb-viz-list--spread">
                  {byCategory.map((c) => {
                    const tone = c.qty_share_pct < 30 ? "red" : c.qty_share_pct < 60 ? "amber" : "green";
                    return (
                      <button
                        key={c.category_l1}
                        type="button"
                        className="wb-viz-row is-clickable"
                        onClick={() => setSelectedCategory(c)}
                      >
                        <div className="wb-viz-row-head">
                          <span className="wb-viz-row-title">
                            <Text strong style={{ fontSize: 13 }}>{c.category_l1}</Text>
                            <Text type="secondary" className="tabular-nums" style={{ fontSize: 11.5 }}>
                              基药 {c.essential_qty} / 总量 {c.total_qty}
                            </Text>
                          </span>
                          <span className="wb-viz-row-meta tabular-nums">
                            <Text strong style={{ color: tone === "red" ? token.colorError : tone === "amber" ? token.colorWarning : token.colorSuccess }}>
                              {c.qty_share_pct}%
                            </Text>
                            <Text type="secondary" style={{ fontSize: 11.5 }}>金额 {c.amount_share_pct}%</Text>
                            <span className="wb-row-hint"><RightOutlined style={{ fontSize: 10 }} /></span>
                          </span>
                        </div>
                        <TargetBar value={c.qty_share_pct} max={100} target={50} tone={tone} />
                      </button>
                    );
                  })}
                </div>
              </Card>
            </Col>

            <Col xs={24} lg={12}>
              <Card
                size="small"
                loading={loading}
                className="wb-stretch-card"
                title={<SectionTitle icon={<FireOutlined />} tone="amber">高金额非基本药物使用 Top 5</SectionTitle>}
                extra={<Text type="secondary" style={{ fontSize: 12 }}>优先评估基药替代 · 点击蓝色药名查说明书</Text>}
              >
                <div className="wb-viz-list wb-viz-list--spread">
                  {top5NonEss.map((d, idx) => (
                    <div key={d.std_drug_id} className="wb-viz-row">
                      <div className="wb-viz-row-head">
                        <span className="wb-viz-row-title">
                          <Tag color={idx < 2 ? "warning" : "default"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
                            #{idx + 1}
                          </Tag>
                          <button type="button" className="wb-drug-link" onClick={() => onOpenMonograph?.(d.std_drug_id)}>
                            {d.common_name}
                          </button>
                          <Text type="secondary" style={{ fontSize: 11.5 }}>{d.spec}</Text>
                        </span>
                        <span className="wb-viz-row-meta tabular-nums">
                          <Text strong style={{ fontSize: 14 }}>¥{Number(d.amt).toLocaleString()}</Text>
                        </span>
                      </div>
                      <TargetBar value={Number(d.amt) || 0} max={maxNonEssAmt} tone={idx < 2 ? "amber" : "blue"} />
                      <Flex justify="space-between" className="tabular-nums" style={{ marginTop: 6, fontSize: 11.5, color: token.colorTextTertiary }}>
                        <span>{d.category_l1}</span>
                        <span>处方 {d.pres_cnt} 张 · 发药 {d.qty}{d.pkg_unit}</span>
                      </Flex>
                    </div>
                  ))}
                </div>
              </Card>
            </Col>
          </Row>

          <Row gutter={[14, 14]} align="stretch">
            <Col xs={24} lg={12}>
              <Card
                size="small"
                loading={loading}
                className="wb-stretch-card wb-stretch-card-center"
                title={<SectionTitle icon={<LineChartOutlined />} tone="green">近三月基药使用占比走势</SectionTitle>}
              >
                <MultiLineTrendChart
                  data={trendChartData}
                  height={250}
                  yMaxOverride={100}
                  valueFormatter={(v) => `${v}%`}
                  series={[
                    { key: "qty_share_pct", label: "数量占比", color: "#0071e3", area: true },
                    { key: "amount_share_pct", label: "金额占比", color: "#059669" },
                  ]}
                />
              </Card>
            </Col>

            <Col xs={24} lg={12}>
              <Card
                size="small"
                loading={loading}
                className="wb-stretch-card"
                title={<SectionTitle icon={<PieChartOutlined />} tone="purple">基药与非基药结构及替代重点</SectionTitle>}
                extra={<Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>总金额 ¥{Number(sm.total_amount ?? 0).toLocaleString()}</Text>}
              >
                <Space orientation="vertical" size={16} style={{ width: "100%" }}>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 7 }}>采购使用金额结构</div>
                    <StackedCompositionBar segments={amountSegments} totalLabel="基药与非基药金额结构" />
                  </div>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 7 }}>发药数量占比结构</div>
                    <StackedCompositionBar segments={qtySegments} totalLabel="基药与非基药发药量结构" />
                  </div>
                  {nonEssCategoryBreakdown.length > 0 && (
                    <div>
                      <Flex justify="space-between" align="center" style={{ marginBottom: 8 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 600 }}>非基药花费集中大类（按金额排序）</span>
                        <Text type="secondary" style={{ fontSize: 11.5 }}>点击大类查替代清单</Text>
                      </Flex>
                      <div className="wb-viz-list">
                        {nonEssCategoryBreakdown.map((item, idx) => {
                          const matchedCat = byCategory.find((c) => c.category_l1 === item.category_l1);
                          return (
                            <button
                              key={item.category_l1}
                              type="button"
                              className="wb-viz-row is-clickable"
                              onClick={() => matchedCat && setSelectedCategory(matchedCat)}
                            >
                              <div className="wb-viz-row-head">
                                <span className="wb-viz-row-title">
                                  <Text strong style={{ fontSize: 12.5 }}>{item.category_l1}</Text>
                                  <Text type="secondary" style={{ fontSize: 11.5 }}>{item.count} 个品规</Text>
                                </span>
                                <span className="wb-viz-row-meta tabular-nums">
                                  <Text strong style={{ fontSize: 13 }}>¥{item.amt.toLocaleString()}</Text>
                                  <Text type="secondary" style={{ width: 34, textAlign: "right" }}>{item.sharePct}%</Text>
                                  <span className="wb-row-hint"><RightOutlined style={{ fontSize: 10 }} /></span>
                                </span>
                              </div>
                              <TargetBar value={item.barPct} max={100} tone={idx === 0 ? "red" : idx === 1 ? "amber" : "blue"} />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </Space>
              </Card>
            </Col>
          </Row>
        </>
      ) : (
        <>
          <div className="wb-subview-bar">
            <div className="wb-filter-pills" role="tablist" aria-label="基本药物明细表切换">
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "hospitals"}
                className={`wb-filter-pill ${detailTab === "hospitals" ? "is-active" : ""}`}
                onClick={() => setDetailTab("hospitals")}
              >
                <BankOutlined style={{ marginRight: 5 }} />
                医院考核明细
                <span className="wb-subview-count tabular-nums">{byHospital.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "categories"}
                className={`wb-filter-pill ${detailTab === "categories" ? "is-active" : ""}`}
                onClick={() => setDetailTab("categories")}
              >
                <AppstoreOutlined style={{ marginRight: 5 }} />
                药理大类明细
                <span className="wb-subview-count tabular-nums">{byCategory.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={detailTab === "non_essential"}
                className={`wb-filter-pill ${detailTab === "non_essential" ? "is-active" : ""}`}
                onClick={() => setDetailTab("non_essential")}
              >
                <TableOutlined style={{ marginRight: 5 }} />
                非基药清单
                <span className="wb-subview-count tabular-nums">{nonEssTop.length}</span>
              </button>
            </div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {detailTab === "hospitals"
                ? "点击任意医院行查看基药 / 非基药目录明细"
                : detailTab === "categories"
                  ? "点击任意药理大类查看可替代非基药明细"
                  : "点击蓝色药名查看药品说明书"}
            </Text>
          </div>

          {detailTab === "hospitals" ? (
            <Card
              size="small"
              loading={loading}
              title={<SectionTitle icon={<BankOutlined />} tone="blue">各医疗机构基本药物考核明细表</SectionTitle>}
              extra={<Text type="secondary" style={{ fontSize: 12 }}>点击医院查看基药 / 非基药明细</Text>}
            >
              <Table
                size="small"
                rowKey="std_org_id"
                columns={hospEssTableColumns}
                dataSource={byHospital}
                pagination={false}
                scroll={{ x: 920 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => {
                    setSelectedHospital(record);
                    setHospDrugFilter("all");
                  },
                })}
              />
            </Card>
          ) : detailTab === "categories" ? (
            <Card
              size="small"
              loading={loading}
              title={<SectionTitle icon={<AppstoreOutlined />} tone="amber">按药理大类基药占比明细（{byCategory.length} 类）</SectionTitle>}
              extra={<Text type="secondary" style={{ fontSize: 12 }}>点击大类查看重点非基药</Text>}
            >
              <Table
                size="small"
                rowKey="category_l1"
                columns={catEssTableColumns}
                dataSource={byCategory}
                pagination={false}
                scroll={{ x: 640 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => setSelectedCategory(record),
                })}
              />
            </Card>
          ) : (
            <Card
              size="small"
              loading={loading}
              title={<SectionTitle icon={<TableOutlined />} tone="purple">高金额非基本药物完整清单（{filteredNonEss.length} 项）</SectionTitle>}
              extra={
                <Input
                  size="small"
                  allowClear
                  prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                  placeholder="搜药名 / 规格 / 大类"
                  style={{ width: 220 }}
                  value={nonEssQuery}
                  onChange={(e) => setNonEssQuery(e.target.value)}
                />
              }
            >
              <Table
                size="small"
                rowKey="std_drug_id"
                columns={nonEssColumns}
                dataSource={filteredNonEss}
                pagination={{ pageSize: 10, hideOnSinglePage: true }}
                scroll={{ x: 680 }}
              />
            </Card>
          )}
        </>
      )}

      <Drawer
        title={selectedHospital ? `医院基药配备与使用明细 · ${selectedHospital.hospital}` : "医院基药明细"}
        open={Boolean(selectedHospital)}
        onClose={() => setSelectedHospital(null)}
        styles={{ wrapper: { width: 780 } }}
      >
        {selectedHospital && (
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <Flex align="center" gap={8} wrap="wrap">
              <Tag color={selectedHospital.compliance_status === "达标" ? "success" : "warning"} variant="filled">
                考核{selectedHospital.compliance_status}
              </Tag>
              <Text type="secondary" style={{ fontSize: 12.5 }}>
                {selectedHospital.hosp_level} · {selectedHospital.ygt_name}
              </Text>
            </Flex>
            <div className="wb-drawer-kpis">
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">目录配备率</div>
                <div className="wb-drawer-kpi-val">{selectedHospital.equipping_rate_pct}%</div>
                <div className="wb-drawer-kpi-sub">目标 ≥{selectedHospital.target_equipping_pct}%</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">基药数量占比</div>
                <div className="wb-drawer-kpi-val" style={{ color: selectedHospital.qty_share_pct >= selectedHospital.target_usage_pct ? token.colorSuccess : token.colorError }}>
                  {selectedHospital.qty_share_pct}%
                </div>
                <div className="wb-drawer-kpi-sub">目标 ≥{selectedHospital.target_usage_pct}%</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">基药处方占比</div>
                <div className="wb-drawer-kpi-val">{selectedHospital.pres_share_pct}%</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">基药金额占比</div>
                <div className="wb-drawer-kpi-val">{selectedHospital.amount_share_pct}%</div>
              </div>
            </div>

            <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
              <Segmented
                value={hospDrugFilter}
                onChange={setHospDrugFilter}
                options={[
                  { value: "all", label: `全部品规 (${(selectedHospital.drugs || []).length})` },
                  { value: "essential", label: `国家基药 (${(selectedHospital.drugs || []).filter((d) => d.is_essential_drug).length})` },
                  { value: "non_essential", label: `非基药 (${(selectedHospital.drugs || []).filter((d) => !d.is_essential_drug).length})` },
                ]}
              />
              <Text type="secondary" style={{ fontSize: 12 }}>点击蓝色药名可查看完整药品说明书</Text>
            </Flex>

            <Table
              size="small"
              rowKey="std_drug_id"
              columns={hospDrugColumns}
              dataSource={hospDrawerDrugs}
              pagination={{ pageSize: 8, hideOnSinglePage: true }}
              scroll={{ x: 640 }}
            />
          </Space>
        )}
      </Drawer>

      <Drawer
        title={selectedCategory ? `药理大类基药分析 · ${selectedCategory.category_l1}` : "药理大类基药分析"}
        open={Boolean(selectedCategory)}
        onClose={() => setSelectedCategory(null)}
        styles={{ wrapper: { width: 640 } }}
      >
        {selectedCategory && (
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="药理大类">{selectedCategory.category_l1}</Descriptions.Item>
              <Descriptions.Item label="基药 / 总量">{selectedCategory.essential_qty} / {selectedCategory.total_qty}</Descriptions.Item>
              <Descriptions.Item label="基药数量占比"><Text strong>{selectedCategory.qty_share_pct}%</Text></Descriptions.Item>
              <Descriptions.Item label="基药金额占比"><Text strong>{selectedCategory.amount_share_pct}%</Text></Descriptions.Item>
            </Descriptions>
            <Card size="small" title="该大类高金额非基本药物（建议重点评估基药替代）">
              <Table
                size="small"
                rowKey="std_drug_id"
                columns={nonEssColumns}
                dataSource={catNonEssDrugs}
                pagination={false}
                locale={{ emptyText: "该大类本期未进入高金额非基药前列" }}
              />
            </Card>
          </Space>
        )}
      </Drawer>
    </Space>
  );
}
