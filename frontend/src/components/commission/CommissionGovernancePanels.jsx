import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  Collapse,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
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
  DownloadOutlined,
  EditOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  FireOutlined,
  InfoCircleOutlined,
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
  UnorderedListOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { api } from "../../api";
import { SubPageHeader, useSubPageReset } from "../SubPageContext";
import { MultiLineTrendChart, SectionTitle, StackedCompositionBar, TargetBar, TargetLegend } from "./CommissionCharts";
import HubeiSyndromeMap from "./HubeiSyndromeMap";
import PrescriptionSheetPage from "./PrescriptionSheetPage";
import { SyndromeDrugDetailPage } from "./SyndromeDrugDetailPage";

const { Text } = Typography;

const SEVERITY_COLORS = {
  禁用: "error",
  重度: "volcano",
  警示: "warning",
  合理: "success",
};

const POPUP_TYPE_COLORS = {
  拦截: "error",
  "拦截/警示": "volcano",
  警示: "warning",
};

const OFFICIAL_RULE_TYPE_OPTIONS = [
  "适应症",
  "药品用量",
  "疗程",
  "禁忌证",
  "相互作用",
  "溶媒选择",
  "给药途径",
  "特殊人群",
  "皮试要求",
  "特殊药品处方量",
];

const EXTRA_RULE_TYPE_OPTIONS = [
  "重复用药",
  "剂型禁忌",
  "药物相互作用",
  "超适应症",
  "抗菌药监管",
  "特殊人群与冷链",
  "儿科安全",
  "自定义监管",
];

const POPUP_TO_SEVERITY = {
  拦截: "禁用",
  "拦截/警示": "重度",
  警示: "警示",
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
 * 卫健委数据台账 · 1.1 目录治理（标准 Ant Design Pro 查询列表页：指标带 + 查询表单卡 + 全宽表格卡）
 */
export function CatalogGovernancePanel({ data, loading, onOpenMonograph, onJumpToSyndrome }) {
  const { token } = theme.useToken();
  const [viewScope, setViewScope] = useState("records");
  const [statusFilter, setStatusFilter] = useState("issues_only");
  const [orgFilter, setOrgFilter] = useState("");
  const [issueTypeFilter, setIssueTypeFilter] = useState("");
  const [syndromeTagFilter, setSyndromeTagFilter] = useState("");
  const [query, setQuery] = useState("");
  const [selectedOrg, setSelectedOrg] = useState(null);
  const [orgDrawerFilter, setOrgDrawerFilter] = useState("all");
  const [orgDrawerQuery, setOrgDrawerQuery] = useState("");
  const [selectedRecord, setSelectedRecord] = useState(null);

  useSubPageReset(() => {
    setSelectedOrg(null);
    setSelectedRecord(null);
  });

  const sm = data?.summary || {};
  const byOrg = data?.by_org || [];
  const items = data?.items || [];
  const syndromeBreakdown = data?.syndrome_tag_breakdown || [];

  const issueBreakdown = useMemo(() => {
    const counts = new Map();
    for (const r of items) {
      if (!r.issue_type || r.issue_type === "正常映射") continue;
      counts.set(r.issue_type, (counts.get(r.issue_type) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count);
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
      if (statusFilter === "issues_only" && r.issue_type === "正常映射") return false;
      if (statusFilter === "pending" && r.governance_status !== "待人工复核") return false;
      if (orgFilter && r.std_org_id !== orgFilter && r.hospital !== orgFilter) return false;
      if (issueTypeFilter && r.issue_type !== issueTypeFilter) return false;
      if (syndromeTagFilter && r.syndrome_code !== syndromeTagFilter) return false;
      if (q) {
        const hay = `${r.hospital} ${r.raw_drug_name} ${r.std_common_name} ${r.raw_medicare_code} ${r.std_medicare_code} ${r.issue_type} ${r.cleaned_summary} ${(r.annotated_tags || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, statusFilter, orgFilter, issueTypeFilter, syndromeTagFilter, query]);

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
      width: 176,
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
      width: 168,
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
      width: 168,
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
      width: 102,
      render: (_, r) => (
        <Flex vertical gap={4} align="flex-start">
          <Tag color={ISSUE_COLORS[r.issue_type] || "default"} style={{ marginInlineEnd: 0 }}>
            {r.issue_type}
          </Tag>
          <Tag color={r.governance_status === "已清洗标注" ? "success" : "warning"} style={{ marginInlineEnd: 0 }}>
            {r.governance_status}
          </Tag>
        </Flex>
      ),
    },
    {
      title: "AI 知识库自动标注标签",
      key: "tags",
      width: 156,
      render: (_, r) => (
        <Flex gap={4} wrap="wrap">
          {(r.annotated_tags || []).map((t) => {
            const isSyn = t.includes("症候群");
            const isDisease = ["解热镇痛", "抗病毒", "止泻", "补液", "呼吸系统用药", "抗感染"].some((k) => t.includes(k));
            const color = isSyn
              ? "purple"
              : isDisease
                ? "volcano"
                : t.includes("冷链")
                  ? "error"
                  : t.includes("基药")
                    ? "success"
                    : t.includes("儿童")
                      ? "blue"
                      : "default";
            if (isSyn && r.syndrome_code && onJumpToSyndrome) {
              return (
                <Tooltip key={t} title="点击跳转到五大症候群预警对应监测视图">
                  <Tag
                    color={color}
                    style={{ marginInlineEnd: 0, cursor: "pointer" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onJumpToSyndrome(r.syndrome_code);
                    }}
                  >
                    {t} ↗
                  </Tag>
                </Tooltip>
              );
            }
            return (
              <Tag key={t} color={color} style={{ marginInlineEnd: 0 }}>
                {t}
              </Tag>
            );
          })}
        </Flex>
      ),
    },
    {
      title: "清洗标注说明",
      dataIndex: "cleaned_summary",
      key: "cleaned_summary",
      render: (v) => <div className="wb-cell-full-note">{v || "—"}</div>,
    },
  ];

  const orgSummaryColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 240,
      render: (_, org) => (
        <div>
          <span className="wb-hosp-name" title={org.hospital}>{org.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{org.hosp_level} · {org.ygt_name}</div>
        </div>
      ),
    },
    {
      title: "纳入目录",
      dataIndex: "total",
      key: "total",
      width: 96,
      align: "right",
      render: (v) => <span className="tabular-nums">{v} 条</span>,
    },
    {
      title: "检出异常",
      dataIndex: "issues",
      key: "issues",
      width: 96,
      align: "right",
      render: (v) => (
        <Text strong={v > 0} className="tabular-nums" style={{ color: v > 0 ? token.colorWarning : token.colorTextSecondary }}>
          {v} 条
        </Text>
      ),
    },
    {
      title: "已清洗落库",
      key: "cleaned",
      width: 110,
      align: "right",
      render: (_, org) => <span className="tabular-nums">{org.cleaned} / {org.total}</span>,
    },
    {
      title: "清洗标注率",
      dataIndex: "clean_rate_pct",
      key: "rate",
      width: 172,
      render: (v, org) => {
        const isDone = v >= 100 && org.pending_review === 0;
        return (
          <Flex align="center" gap={8} wrap="nowrap">
            <div style={{ flex: 1, minWidth: 72 }}>
              <TargetBar value={v} max={100} tone={isDone ? "green" : "blue"} />
            </div>
            <Text
              strong
              className="tabular-nums"
              style={{ minWidth: 48, textAlign: "right", whiteSpace: "nowrap", flexShrink: 0, color: isDone ? token.colorSuccess : token.colorPrimary }}
            >
              {v}%
            </Text>
          </Flex>
        );
      },
    },
    {
      title: "待人工复核",
      dataIndex: "pending_review",
      key: "pending",
      width: 108,
      align: "center",
      render: (v) =>
        v > 0 ? (
          <Tag color="error" style={{ marginInlineEnd: 0 }}>待复核 {v}</Tag>
        ) : (
          <Tag color="success" style={{ marginInlineEnd: 0 }}>全部落库</Tag>
        ),
    },
    {
      title: "",
      key: "detail",
      width: 64,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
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
    <>
      <div style={{ display: selectedOrg ? "none" : undefined }}>
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <div className="wb-kpi-strip">
        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${viewScope === "records" && statusFilter === "all" ? "is-selected" : ""}`}
          onClick={() => {
            setViewScope("records");
            setStatusFilter("all");
          }}
        >
          <div className="wb-kpi-cell-head"><span>纳入治理药品目录</span><span className="wb-kpi-cell-action">全部 ›</span></div>
          <div className="wb-kpi-cell-val is-blue">
            <span>{sm.total_records ?? 0}</span>
            <span className="wb-kpi-cell-unit">条</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>基药 {sm.essential_annotated ?? 0} · 冷链 {sm.cold_chain_annotated ?? 0} · 症候群打标 {sm.syndrome_tagged_count ?? 0}</span>
          </div>
        </button>

        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${viewScope === "records" && statusFilter === "issues_only" ? "is-selected" : ""}`}
          onClick={() => {
            setViewScope("records");
            setStatusFilter("issues_only");
          }}
        >
          <div className="wb-kpi-cell-head"><span>检出异常脏数据</span><span className="wb-kpi-cell-action">筛选 ›</span></div>
          <div className="wb-kpi-cell-val is-warning">
            <span>{sm.issue_records ?? 0}</span>
            <span className="wb-kpi-cell-unit">条</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>覆盖假医保码、规格不规范、俗称</span>
          </div>
        </button>

        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${viewScope === "by_org" ? "is-selected" : ""}`}
          onClick={() => setViewScope("by_org")}
        >
          <div className="wb-kpi-cell-head"><span>已完成清洗标注</span><span className="wb-kpi-cell-action">分院 ›</span></div>
          <div className="wb-kpi-cell-val">
            <span>{sm.clean_rate_pct ?? 0}</span>
            <span className="wb-kpi-cell-unit">%</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>已清洗 {sm.cleaned_records ?? 0} / {sm.total_records ?? 0} 条 · {byOrg.length} 家医院</span>
          </div>
        </button>

        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${viewScope === "records" && statusFilter === "pending" ? "is-selected" : ""}`}
          onClick={() => {
            setViewScope("records");
            setStatusFilter("pending");
          }}
        >
          <div className="wb-kpi-cell-head"><span>待人工复核</span><span className="wb-kpi-cell-action">复核 ›</span></div>
          <div className="wb-kpi-cell-val is-danger">
            <span>{sm.pending_review ?? 0}</span>
            <span className="wb-kpi-cell-unit">条</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>建议各院药剂科核对后落库</span>
          </div>
        </button>
      </div>

      {syndromeBreakdown.length > 0 && (
        <Card size="small">
          <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
            <Flex align="center" gap={8} wrap="wrap">
              <Text strong style={{ fontSize: 13 }}>AI 说明书知识库 · 疾病/症候群打标联动</Text>
              {syndromeBreakdown.map((sb) => (
                <Tag
                  key={sb.syndrome_code}
                  color={syndromeTagFilter === sb.syndrome_code ? "purple" : "default"}
                  style={{ marginInlineEnd: 0, cursor: "pointer" }}
                  onClick={() => {
                    setViewScope("records");
                    setStatusFilter("all");
                    setSyndromeTagFilter((prev) => (prev === sb.syndrome_code ? "" : sb.syndrome_code));
                  }}
                >
                  {sb.label}（{sb.drug_count} 品规 · {sb.record_count} 条）
                </Tag>
              ))}
            </Flex>
            {onJumpToSyndrome && (
              <Button
                type="link"
                size="small"
                style={{ paddingInline: 2 }}
                onClick={() => onJumpToSyndrome(syndromeTagFilter || "respiratory_fever")}
              >
                用打标目录查看五大症候群预警 ›
              </Button>
            )}
          </Flex>
        </Card>
      )}

      {viewScope === "records" && (
        <Card className="wb-query-card">
          <div className="wb-query-grid">
            <div className="wb-query-fields">
              <div className="wb-query-item">
                <span className="wb-query-label">数据范围</span>
                <Select
                  style={{ width: 160 }}
                  value={statusFilter}
                  onChange={(v) => {
                    setStatusFilter(v);
                    if (v !== "issues_only") setIssueTypeFilter("");
                  }}
                  options={[
                    { value: "issues_only", label: `异常脏数据 (${tabCounts.issues})` },
                    { value: "pending", label: `待人工复核 (${tabCounts.pending})` },
                    { value: "all", label: `全部目录 (${tabCounts.all})` },
                  ]}
                />
              </div>
              <div className="wb-query-item">
                <span className="wb-query-label">医疗机构</span>
                <Select
                  style={{ width: 196 }}
                  value={orgFilter}
                  onChange={setOrgFilter}
                  options={[
                    { value: "", label: "全部医疗机构" },
                    ...byOrg.map((o) => ({ value: o.std_org_id, label: o.hospital })),
                  ]}
                />
              </div>
              <div className="wb-query-item">
                <span className="wb-query-label">异常类型</span>
                <Select
                  style={{ width: 168 }}
                  value={issueTypeFilter}
                  onChange={(v) => {
                    setIssueTypeFilter(v);
                    if (v && statusFilter === "pending") setStatusFilter("issues_only");
                  }}
                  options={[
                    { value: "", label: "全部异常类型" },
                    ...issueBreakdown.map((x) => ({ value: x.type, label: `${x.type} (${x.count})` })),
                  ]}
                />
              </div>
              <div className="wb-query-item">
                <span className="wb-query-label">症候群标签</span>
                <Select
                  style={{ width: 176 }}
                  value={syndromeTagFilter}
                  onChange={(v) => {
                    setSyndromeTagFilter(v);
                    if (v) setStatusFilter("all");
                  }}
                  options={[
                    { value: "", label: "全部监测标签" },
                    ...syndromeBreakdown.map((x) => ({ value: x.syndrome_code, label: `${x.label} (${x.record_count})` })),
                  ]}
                />
              </div>
              <div className="wb-query-item">
                <span className="wb-query-label">关键词</span>
                <Input
                  allowClear
                  prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                  placeholder="药名 / 医保码 / 说明"
                  style={{ width: 220 }}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </div>
            <Button
              onClick={() => {
                setStatusFilter("issues_only");
                setOrgFilter("");
                setIssueTypeFilter("");
                setSyndromeTagFilter("");
                setQuery("");
              }}
            >
              重置
            </Button>
          </div>
        </Card>
      )}

      <Card loading={loading}>
        <div className="wb-table-toolbar">
          <Radio.Group
            optionType="button"
            buttonStyle="outline"
            value={viewScope}
            onChange={(e) => setViewScope(e.target.value)}
            options={[
              { value: "records", label: "清洗标注对照表" },
              { value: "by_org", label: `各院治理进度 (${byOrg.length})` },
            ]}
          />
          <Text type="secondary" className="tabular-nums" style={{ fontSize: 13 }}>
            {viewScope === "by_org"
              ? `共 ${byOrg.length} 家医疗机构 · 依据：AI 数智人药师说明书库与国家医保/基药标准码表 · 点击行进入该院明细页`
              : `当前筛出 ${filteredItems.length} 条 · 依据：AI 数智人药师说明书库与国家医保/基药标准码表`}
          </Text>
        </div>

        {viewScope === "by_org" ? (
          <Table
            size="middle"
            rowKey="std_org_id"
            columns={orgSummaryColumns}
            dataSource={byOrg}
            pagination={false}
            scroll={{ x: 860 }}
            rowClassName={() => "ds-table-row-clickable"}
            onRow={(org) => ({
              onClick: () => {
                setSelectedOrg(org);
                setOrgDrawerFilter("all");
                setOrgDrawerQuery("");
              },
            })}
          />
        ) : (
          <Table
            size="middle"
            rowKey="id"
            columns={recordColumns}
            dataSource={filteredItems}
            loading={loading}
            pagination={{
              pageSize: 10,
              showSizeChanger: true,
              showTotal: (t) => `共 ${t} 条目录`,
            }}
            scroll={{ x: 880 }}
            rowClassName={() => "ds-table-row-clickable"}
            onRow={(record) => ({
              onClick: () => setSelectedRecord(record),
            })}
          />
        )}
      </Card>
        </Space>
      </div>

      {selectedOrg && (
        <>
          <SubPageHeader
            breadcrumbs={[
              { label: "目录与处方抽查", onClick: () => setSelectedOrg(null) },
              { label: "目录治理", onClick: () => setSelectedOrg(null) },
              { label: `${selectedOrg.hospital} 目录治理明细` },
            ]}
            title={`医院目录治理明细 · ${selectedOrg.hospital}`}
            tags={
              <Space size={6}>
                <Tag style={{ margin: 0 }}>{selectedOrg.hosp_level}</Tag>
                <Tag color={selectedOrg.pending_review > 0 ? "warning" : "success"} style={{ margin: 0 }}>
                  清洗标注率 {selectedOrg.clean_rate_pct}%
                </Tag>
              </Space>
            }
            onBack={() => setSelectedOrg(null)}
          />

          <Space orientation="vertical" size={16} style={{ width: "100%" }}>
            <div className="wb-kpi-strip">
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>纳入治理目录</span></div>
                <div className="wb-kpi-cell-val is-blue">
                  <span>{selectedOrg.total}</span>
                  <span className="wb-kpi-cell-unit">条</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>{selectedOrg.hosp_level} · {selectedOrg.ygt_name}</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>检出异常脏数据</span></div>
                <div className="wb-kpi-cell-val is-warning">
                  <span>{selectedOrg.issues}</span>
                  <span className="wb-kpi-cell-unit">条</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>假医保码 / 商品名 / 规格 / 重复建档</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>待人工复核</span></div>
                <div className={`wb-kpi-cell-val ${selectedOrg.pending_review > 0 ? "is-danger" : "is-success"}`}>
                  <span>{selectedOrg.pending_review}</span>
                  <span className="wb-kpi-cell-unit">条</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>需院方药剂科核销旧码或确认货位</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>目录清洗标注率</span></div>
                <div className="wb-kpi-cell-val">
                  <span>{selectedOrg.clean_rate_pct}</span>
                  <span className="wb-kpi-cell-unit">%</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>已对齐 AI 数智人药师标准说明书库</span></div>
              </div>
            </div>

            <Card>
              <div className="wb-table-toolbar">
                <Radio.Group
                  optionType="button"
                  buttonStyle="outline"
                  value={orgDrawerFilter}
                  onChange={(e) => setOrgDrawerFilter(e.target.value)}
                  options={[
                    { value: "all", label: `全部目录 (${selectedOrg.total})` },
                    { value: "issues_only", label: `异常脏数据 (${selectedOrg.issues})` },
                    { value: "待人工复核", label: `待人工复核 (${selectedOrg.pending_review})` },
                  ]}
                />
                <Space size={8}>
                  <Input
                    allowClear
                    prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                    placeholder="搜本院药名 / 规格 / 医保码"
                    style={{ width: 240 }}
                    value={orgDrawerQuery}
                    onChange={(e) => setOrgDrawerQuery(e.target.value)}
                  />
                  <Button
                    onClick={() => {
                      setOrgDrawerFilter("all");
                      setOrgDrawerQuery("");
                    }}
                  >
                    重置
                  </Button>
                </Space>
              </div>

              <Table
                size="middle"
                rowKey="id"
                columns={drawerRecordColumns}
                dataSource={orgDrawerItems}
                pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (t) => `共 ${t} 条目录` }}
                scroll={{ x: 860 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => setSelectedRecord(record),
                })}
              />
            </Card>
          </Space>
        </>
      )}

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
              <Tag color={ISSUE_COLORS[selectedRecord.issue_type] || "default"}>{selectedRecord.issue_type}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="治理状态">
              <Tag color={selectedRecord.governance_status === "已清洗标注" ? "success" : "warning"}>{selectedRecord.governance_status}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="自动标注标签" span={2}>
              <Flex gap={6} wrap="wrap">
                {(selectedRecord.annotated_tags || []).map((t) => (
                  <Tag key={t} color={t.includes("冷链") ? "error" : t.includes("基药") ? "success" : t.includes("儿童") ? "blue" : "default"}>
                    {t}
                  </Tag>
                ))}
              </Flex>
            </Descriptions.Item>
            <Descriptions.Item label="完整清洗标注说明" span={2}>{selectedRecord.cleaned_summary}</Descriptions.Item>
          </Descriptions>
        )}
      </Drawer>
    </>
  );
}

/**
 * 卫健委数据台账 · 2.1 处方抽查（标准 Ant Design Pro 查询列表页：指标带 + 查询表单卡 + 全宽表格卡）
 */
export function PrescriptionAuditPanel({
  data,
  scope = "hubei",
  month = "",
  loading,
  onOpenMonograph,
  onToast,
  onAskReport,
}) {
  const { token } = theme.useToken();
  const [auditViewTab, setAuditViewTab] = useState("overview");
  const [trackFilter, setTrackFilter] = useState("all");
  const [hospFilter, setHospFilter] = useState("");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [selectedPres, setSelectedPres] = useState(null);

  const [allPresPage, setAllPresPage] = useState(1);
  const [allPresData, setAllPresData] = useState({ items: [], total: 0 });
  const [allPresLoading, setAllPresLoading] = useState(false);

  useSubPageReset(() => {
    setSelectedPres(null);
  });

  const sm = data?.summary || {};
  const flagged = data?.flagged_prescriptions || [];
  const hospitals = data?.hospitals || [];
  const byCity = data?.by_city || [];
  const byIssueCategory = data?.by_issue_category || [];
  const ruleDiscrepancies = data?.rule_discrepancies || [];

  const interceptStats = useMemo(() => {
    const sysIntercepted = flagged.filter((r) => String(r.phar_status || "").includes("系统拦截")).length;
    const pharmacistFixed = flagged.filter((r) => String(r.phar_status || "").includes("药师干预")).length;
    const discrepancies = flagged.filter((r) => r.is_rule_discrepancy).length;
    return { sysIntercepted, pharmacistFixed, discrepancies };
  }, [flagged]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 180);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setAllPresPage(1);
  }, [scope, month, hospFilter, debouncedQuery, trackFilter]);

  useEffect(() => {
    if (auditViewTab !== "detail" || trackFilter !== "all_pres") return;
    let active = true;
    setAllPresLoading(true);
    api
      .prescriptionAuditList(scope, month, {
        hospital: hospFilter,
        track: "all",
        query: debouncedQuery,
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
    return () => {
      active = false;
    };
  }, [auditViewTab, trackFilter, scope, month, hospFilter, debouncedQuery, allPresPage, data, onToast]);

  const filteredFlagged = useMemo(() => {
    const q = query.trim().toLowerCase();
    return flagged.filter((r) => {
      if (hospFilter && r.std_org_id !== hospFilter && r.hospital !== hospFilter) return false;
      if (trackFilter === "discrepancy" && !r.is_rule_discrepancy) return false;
      if (trackFilter === "monograph" && !r.track_monograph) return false;
      if (trackFilter === "provincial" && !r.track_provincial) return false;
      if (trackFilter === "intercept" && !String(r.phar_status || "").includes("系统拦截")) return false;
      if (q) {
        const hay = `${r.pres_no} ${r.hospital} ${r.area_name || ""} ${r.dept_name || ""} ${r.common_name} ${r.diag_name} ${r.problem_summary} ${r.issue_category || ""} ${r.phar_status || ""} ${(r.matched_rule_codes || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [flagged, hospFilter, trackFilter, query]);

  const drillToDetail = ({ nextTrack = "all", nextHosp = "", nextQuery = "" } = {}) => {
    setTrackFilter(nextTrack);
    setHospFilter(nextHosp);
    setQuery(nextQuery);
    setAuditViewTab("detail");
  };

  if (!data && !loading) {
    return <Empty description="暂无本期处方抽查数据" />;
  }

  const cityColumns = [
    {
      title: "市州",
      dataIndex: "city_name",
      key: "city_name",
      width: 92,
      render: (v, r) => (
        <Flex align="center" gap={4} wrap="wrap">
          <Text strong style={{ fontSize: 13 }}>{v}</Text>
          {r.focus_monitor && (
            <Tag color="warning" style={{ marginInlineEnd: 0, fontSize: 10.5 }}>重点</Tag>
          )}
        </Flex>
      ),
    },
    {
      title: "抽查处方",
      dataIndex: "sampled_prescriptions",
      key: "sampled",
      width: 76,
      align: "right",
      render: (v) => <span className="tabular-nums">{v} 份</span>,
    },
    {
      title: "处方合格率",
      dataIndex: "qualified_rate_pct",
      key: "qualified_rate_pct",
      width: 128,
      render: (v) => (
        <Flex align="center" gap={6} wrap="nowrap">
          <div style={{ flex: 1, minWidth: 52 }}>
            <TargetBar value={v} max={100} target={95} tone={v < 95 ? "amber" : "green"} />
          </div>
          <Text strong className="tabular-nums" style={{ minWidth: 44, textAlign: "right", color: v < 95 ? token.colorWarning : token.colorSuccess }}>
            {v}%
          </Text>
        </Flex>
      ),
    },
    {
      title: "不合理数",
      dataIndex: "flagged_count",
      key: "flagged_count",
      width: 72,
      align: "right",
      render: (v) => <Text strong className="tabular-nums" style={{ color: v > 0 ? token.colorError : token.colorTextSecondary }}>{v}</Text>,
    },
    {
      title: "放行差异",
      dataIndex: "discrepancy_count",
      key: "discrepancy_count",
      width: 92,
      align: "right",
      render: (v) => (
        <Tag color={v > 0 ? "volcano" : "default"} className="tabular-nums" style={{ marginInlineEnd: 0 }}>
          {v} 例
        </Tag>
      ),
    },
    {
      title: "核心问题大类",
      dataIndex: "top_issues",
      key: "top_issues",
      render: (arr) => (
        <Flex gap={4} wrap="wrap">
          {(arr || []).length > 0
            ? arr.map((cat) => (
                <Tag key={cat} color="blue" style={{ marginInlineEnd: 0, fontSize: 11 }}>{cat}</Tag>
              ))
            : <Text type="secondary">—</Text>}
        </Flex>
      ),
    },
  ];

  const discrepancyColumns = [
    {
      title: "市州 / 医疗机构",
      key: "hosp",
      width: 210,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 12.5 }}>{r.hospital}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.city_name} · {r.ygt_name || r.hosp_level}</div>
        </div>
      ),
    },
    {
      title: "规则差异类型（区域初审放行 · 省标复核检出）",
      key: "discrepancy_type",
      width: 240,
      render: (_, r) => (
        <div>
          <Tag color="volcano" style={{ marginInlineEnd: 0, marginBottom: 3 }}>{r.issue_category}</Tag>
          <div style={{ fontSize: 12.5, fontWeight: 500 }}>{r.discrepancy_type}</div>
        </div>
      ),
    },
    {
      title: "涉及例数",
      dataIndex: "count",
      key: "count",
      width: 86,
      align: "right",
      render: (v) => <Text strong className="tabular-nums" style={{ color: token.colorError }}>{v} 例</Text>,
    },
    {
      title: "代表药品与督办口径",
      key: "detail",
      render: (_, r) => (
        <div>
          <div style={{ fontSize: 12.5 }}>{r.detail}</div>
          <div style={{ fontSize: 11.5, color: token.colorTextTertiary, marginTop: 2 }}>
            代表品规：{r.sample_drug}{r.monograph_basis ? ` · 依据：${r.monograph_basis}` : ""}
          </div>
        </div>
      ),
    },
  ];

  const presColumns = [
    {
      title: "处方号 / 日期",
      key: "pres",
      width: 160,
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
      width: 186,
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
      width: 174,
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
            {r.spec} · 发药 {r.disp_qty}{r.disp_unit}
          </div>
        </div>
      ),
    },
    {
      title: "区域初审 vs 省标复核",
      key: "compare",
      width: 184,
      render: (_, r) => {
        const flaggedRow = Boolean(r.is_flagged ?? (r.severity && r.severity !== "合理"));
        const regRes = r.regional_review?.system_result || (flaggedRow ? "系统自动放行（未拦截）" : "初审通过");
        return (
          <Flex vertical gap={4} align="flex-start">
            <Tag color={r.is_rule_discrepancy ? "volcano" : flaggedRow ? "blue" : "success"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
              区域：{regRes}
            </Tag>
            {flaggedRow ? (
              <Flex gap={4} wrap="wrap">
                <Tag color={SEVERITY_COLORS[r.severity] || "default"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                  省标：{r.severity}
                </Tag>
                {r.is_rule_discrepancy && (
                  <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 10.5 }}>规则差异</Tag>
                )}
              </Flex>
            ) : (
              <Tag color="success" style={{ marginInlineEnd: 0, fontSize: 11 }}>省标核查合理</Tag>
            )}
          </Flex>
        );
      },
    },
    {
      title: "问题分类与核查结论",
      key: "prob",
      render: (_, r) => (
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 500, lineHeight: 1.45 }}>
            {r.issue_category && r.issue_category !== "合理" ? `【${r.issue_category}】` : ""}
            {r.problem_summary}
          </div>
          {r.phar_status && (
            <div className="wb-cell-full-note" style={{ fontSize: 11.5, marginTop: 2 }}>
              院内处置：{r.phar_status}
            </div>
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
    <>
      <div style={{ display: selectedPres ? "none" : undefined }}>
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <div className="wb-kpi-strip">
            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${auditViewTab === "overview" ? "is-selected" : ""}`}
              onClick={() => setAuditViewTab("overview")}
            >
              <div className="wb-kpi-cell-head"><span>本期抽查处方总数</span><span className="wb-kpi-cell-action">汇总 ›</span></div>
              <div className="wb-kpi-cell-val is-blue">
                <span>{sm.sampled_prescriptions ?? 0}</span>
                <span className="wb-kpi-cell-unit">份</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>覆盖 {byCity.length} 个市州 · 脱敏抽查</span>
              </div>
            </button>

            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${auditViewTab === "detail" && trackFilter === "all" ? "is-selected" : ""}`}
              onClick={() => drillToDetail({ nextTrack: "all" })}
            >
              <div className="wb-kpi-cell-head"><span>全省处方合格率</span><span className="wb-kpi-cell-action">问题 ›</span></div>
              <div className="wb-kpi-cell-val">
                <span>{sm.qualified_rate_pct ?? 0}</span>
                <span className="wb-kpi-cell-unit">%</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>检出不合理 {sm.flagged_total ?? flagged.length} 份 · 合格 {sm.qualified_prescriptions ?? 0} 份</span>
              </div>
            </button>

            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${auditViewTab === "detail" && trackFilter === "discrepancy" ? "is-selected" : ""}`}
              onClick={() => drillToDetail({ nextTrack: "discrepancy" })}
            >
              <div className="wb-kpi-cell-head"><span>区域初审放行 · 省标检出</span><span className="wb-kpi-cell-action">督办 ›</span></div>
              <div className="wb-kpi-cell-val is-danger">
                <span>{sm.discrepancy_count ?? interceptStats.discrepancies}</span>
                <span className="wb-kpi-cell-unit">例差异</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>占问题处方 {sm.discrepancy_rate_pct ?? 0}% · 涉及 {ruleDiscrepancies.length} 类规则差异</span>
              </div>
            </button>

            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${auditViewTab === "detail" && trackFilter === "provincial" ? "is-selected" : ""}`}
              onClick={() => drillToDetail({ nextTrack: "provincial" })}
            >
              <div className="wb-kpi-cell-head"><span>省级规则命中</span><span className="wb-kpi-cell-action">命中 ›</span></div>
              <div className="wb-kpi-cell-val is-warning">
                <span>{sm.provincial_rule_hits ?? 0}</span>
                <span className="wb-kpi-cell-unit">例次</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>已生效 {sm.enabled_rules_count ?? 0} / {sm.total_rules_count ?? 0} 条 · 系统拦截 {interceptStats.sysIntercepted} 例</span>
              </div>
            </button>
          </div>

          <Flex justify="space-between" align="center" wrap="wrap" gap={10}>
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              value={auditViewTab}
              onChange={(e) => setAuditViewTab(e.target.value)}
              options={[
                { value: "overview", label: "省级汇总分析（管理视角）" },
                { value: "detail", label: `抽查明细下钻（${flagged.length} 问题 / ${sm.sampled_prescriptions ?? 0} 全部）` },
              ]}
            />
            {onAskReport && (
              <Button
                type="primary"
                ghost
                icon={<FileTextOutlined />}
                onClick={() =>
                  onAskReport(
                    `请站在省级管理部门视角，编制本期全省处方抽查汇总与规则趋同督办报告：先汇总全省抽查总数、整体合格率及各问题大类占比，再列出分市州合格率排名与重点监控市州核心问题，最后汇总“区域初审放行 · 省标复核检出”的规则差异督办清单与整改要求。`
                  )
                }
              >
                生成省级处方抽查督办报告
              </Button>
            )}
          </Flex>

          {auditViewTab === "overview" ? (
            <>
              <Row gutter={[16, 16]} align="stretch">
                <Col xs={24} lg={10}>
                  <Card
                    loading={loading}
                    style={{ height: "100%" }}
                    title={<SectionTitle icon={<PieChartOutlined />} tone="blue">不合理处方问题大类分布</SectionTitle>}
                    extra={<Text type="secondary" style={{ fontSize: 12 }}>点击大类下钻明细</Text>}
                  >
                    {byIssueCategory.length === 0 ? (
                      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="本期暂无不合理处方分布" />
                    ) : (
                      <Flex vertical gap={12}>
                        {byIssueCategory.map((item) => (
                          <button
                            key={item.category}
                            type="button"
                            onClick={() => drillToDetail({ nextTrack: "all", nextQuery: item.category })}
                            style={{
                              width: "100%",
                              border: 0,
                              background: "transparent",
                              padding: "4px 2px",
                              textAlign: "left",
                              cursor: "pointer",
                            }}
                          >
                            <Flex justify="space-between" align="center" style={{ marginBottom: 4 }}>
                              <Text strong style={{ fontSize: 13 }}>{item.category}</Text>
                              <Text className="tabular-nums" style={{ fontSize: 12.5 }}>
                                <strong>{item.count}</strong> 例（{item.share_pct}%）
                              </Text>
                            </Flex>
                            <TargetBar value={item.share_pct} max={100} tone={item.share_pct >= 25 ? "red" : "blue"} />
                          </button>
                        ))}
                      </Flex>
                    )}
                  </Card>
                </Col>

                <Col xs={24} lg={14}>
                  <Card
                    loading={loading}
                    style={{ height: "100%" }}
                    title={<SectionTitle icon={<BarChartOutlined />} tone="amber">分市州处方合格率与规则差异排名</SectionTitle>}
                    extra={<Text type="secondary" style={{ fontSize: 12 }}>点击市州查看下钻明细</Text>}
                  >
                    <Table
                      size="middle"
                      rowKey="city_id"
                      columns={cityColumns}
                      dataSource={byCity}
                      pagination={false}
                      scroll={{ x: 560 }}
                      rowClassName={() => "ds-table-row-clickable"}
                      onRow={(record) => ({
                        onClick: () => drillToDetail({ nextTrack: "all", nextQuery: record.city_name.replace("市", "").replace("州", "") }),
                      })}
                    />
                  </Card>
                </Col>
              </Row>

              <Card
                loading={loading}
                title={
                  <SectionTitle icon={<AuditOutlined />} tone="red">
                    区域初审放行 · 省标复核检出（规则差异督办汇总）
                  </SectionTitle>
                }
                extra={
                  <Button type="link" style={{ paddingInline: 2 }} onClick={() => drillToDetail({ nextTrack: "discrepancy" })}>
                    查看全部差异处方明细 ({sm.discrepancy_count ?? interceptStats.discrepancies}) ›
                  </Button>
                }
              >
                {ruleDiscrepancies.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="本期各区域审方中心与省标规则一致，未检出放行差异" />
                ) : (
                  <Table
                    size="middle"
                    rowKey={(r) => `${r.std_org_id}-${r.discrepancy_type}`}
                    columns={discrepancyColumns}
                    dataSource={ruleDiscrepancies}
                    pagination={{ pageSize: 8, hideOnSinglePage: true }}
                    scroll={{ x: 860 }}
                    rowClassName={() => "ds-table-row-clickable"}
                    onRow={(record) => ({
                      onClick: () => drillToDetail({ nextTrack: "discrepancy", nextHosp: record.std_org_id }),
                    })}
                  />
                )}
              </Card>
            </>
          ) : (
            <>
              <Card className="wb-query-card">
                <div className="wb-query-grid">
                  <div className="wb-query-fields">
                    <div className="wb-query-item">
                      <span className="wb-query-label">抽查范围</span>
                      <Select
                        style={{ width: 224 }}
                        value={trackFilter}
                        onChange={setTrackFilter}
                        options={[
                          { value: "all", label: `全部问题处方 (${flagged.length})` },
                          { value: "discrepancy", label: `区域放行·省标检出 (${interceptStats.discrepancies})` },
                          { value: "monograph", label: `说明书检出 (${flagged.filter((f) => f.track_monograph).length})` },
                          { value: "intercept", label: `区域系统拦截 (${interceptStats.sysIntercepted})` },
                          { value: "provincial", label: `省级规则命中 (${flagged.filter((f) => f.track_provincial).length})` },
                          { value: "all_pres", label: `全部抽查处方 (${sm.sampled_prescriptions ?? 0})` },
                        ]}
                      />
                    </div>
                    <div className="wb-query-item">
                      <span className="wb-query-label">医疗机构</span>
                      <Select
                        style={{ width: 196 }}
                        value={hospFilter}
                        onChange={setHospFilter}
                        options={[
                          { value: "", label: "全部医疗机构" },
                          ...hospitals.map((h) => ({ value: h.std_org_id, label: h.hospital })),
                        ]}
                      />
                    </div>
                    <div className="wb-query-item">
                      <span className="wb-query-label">关键词</span>
                      <Input
                        allowClear
                        prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                        placeholder="处方号 / 市州 / 药品 / 大类 / 规则"
                        style={{ width: 240 }}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </div>
                  </div>
                  <Button
                    onClick={() => {
                      setTrackFilter("all");
                      setHospFilter("");
                      setQuery("");
                    }}
                  >
                    重置
                  </Button>
                </div>
              </Card>

              <Card loading={loading}>
                <div className="wb-table-toolbar">
                  <Text strong style={{ fontSize: 15 }}>
                    {isAllPresTab
                      ? `全部抽查处方（${allPresData.total || sm.sampled_prescriptions || 0}）`
                      : trackFilter === "discrepancy"
                        ? `区域初审放行 · 省标复核检出明细（${filteredFlagged.length}）`
                        : trackFilter === "intercept"
                          ? `区域系统拦截处方明细（${filteredFlagged.length}）`
                          : trackFilter === "monograph"
                            ? `说明书与监控检出（${filteredFlagged.length}）`
                            : trackFilter === "provincial"
                              ? `省级规则命中明细（${filteredFlagged.length}）`
                              : `双轨问题处方明细（${filteredFlagged.length}）`}
                  </Text>
                  <Text type="secondary" style={{ fontSize: 13 }}>
                    核查依据：药品说明书 + 省自定义规则 · 点击任意处方行查看处方笺与区域审方对照
                  </Text>
                </div>

                {isAllPresTab ? (
                  <Table
                    size="middle"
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
                    scroll={{ x: 980 }}
                    rowClassName={() => "ds-table-row-clickable"}
                    onRow={(record) => ({
                      onClick: () => setSelectedPres(record),
                    })}
                  />
                ) : (
                  <Table
                    size="middle"
                    rowKey="id"
                    columns={presColumns}
                    dataSource={filteredFlagged}
                    loading={loading}
                    pagination={{
                      pageSize: 10,
                      showSizeChanger: true,
                      showTotal: (t) => `共 ${t} 条问题处方`,
                    }}
                    scroll={{ x: 980 }}
                    rowClassName={() => "ds-table-row-clickable"}
                    onRow={(record) => ({
                      onClick: () => setSelectedPres(record),
                    })}
                  />
                )}
              </Card>
            </>
          )}
        </Space>
      </div>

      {selectedPres ? (
        <PrescriptionSheetPage
          record={selectedPres}
          breadcrumbs={[
            { label: "处方抽查", onClick: () => setSelectedPres(null) },
            { label: "抽查明细", onClick: () => setSelectedPres(null) },
            { label: `处方 ${selectedPres.pres_no}` },
          ]}
          onBack={() => setSelectedPres(null)}
          onOpenMonograph={onOpenMonograph}
        />
      ) : null}
    </>
  );
}

/**
 * 卫健委数据台账 · 2.2 省审方规则库（表格优先单页：4 格紧凑 KPI 带 + 43 种药品分组浏览 / 规则明细表 / 命中排行）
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
  onImportCompleted,
  onOpenMonograph,
  onToast,
}) {
  const { token } = theme.useToken();
  const [batchFilter, setBatchFilter] = useState("batch1_monitored");
  const [libDisplayMode, setLibDisplayMode] = useState("grouped");
  const [ruleQuery, setRuleQuery] = useState("");
  const [ruleCatFilter, setRuleCatFilter] = useState("");
  const [rulePopupFilter, setRulePopupFilter] = useState("");
  const [showDocNotice, setShowDocNotice] = useState(false);
  const [openDrugKeys, setOpenDrugKeys] = useState(["b1-1", "b1-2"]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [saving, setSaving] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importLoading, setImportLoading] = useState(false);
  const [importCommitting, setImportCommitting] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const importFileInputRef = useRef(null);
  const [selectedRuleId, setSelectedRuleId] = useState("");
  const [selectedPres, setSelectedPres] = useState(null);
  const [form] = Form.useForm();

  useSubPageReset(() => {
    setSelectedPres(null);
    setSelectedRuleId("");
  });

  const sm = data?.summary || {};
  const docMeta = data?.rule_doc_meta || null;
  const rules = data?.provincial_rules || [];
  const flagged = data?.flagged_prescriptions || [];

  const selectedRule = useMemo(
    () => rules.find((r) => r.id === selectedRuleId) || null,
    [rules, selectedRuleId]
  );

  const batchCounts = useMemo(() => {
    let batch1 = 0;
    let grassroots = 0;
    let custom = 0;
    const batch1Drugs = new Set();
    for (const r of rules) {
      if (!r.is_builtin || r.rule_batch === "custom") custom += 1;
      else if (r.rule_batch === "batch1_monitored") {
        batch1 += 1;
        if (r.drug_generic_name) batch1Drugs.add(r.drug_generic_name);
      } else {
        grassroots += 1;
      }
    }
    return {
      all: rules.length,
      batch1,
      batch1Drugs: batch1Drugs.size,
      grassroots,
      custom,
    };
  }, [rules]);

  const rankedAll = useMemo(
    () => [...rules].sort((a, b) => (b.enabled ? b.hit_count : -1) - (a.enabled ? a.hit_count : -1) || a.rule_code.localeCompare(b.rule_code)),
    [rules]
  );

  const rankCounts = useMemo(() => {
    const allHits = rules.filter((r) => (r.hit_count || 0) > 0 || !r.enabled || !r.is_builtin).length;
    const batch1Hits = rules.filter((r) => r.rule_batch === "batch1_monitored" && ((r.hit_count || 0) > 0 || !r.enabled)).length;
    return { allHits, batch1Hits };
  }, [rules]);

  const topRule = rankedAll[0];

  const categoryFilterOptions = useMemo(() => {
    const seen = new Set(OFFICIAL_RULE_TYPE_OPTIONS);
    const extras = [];
    for (const r of rules) {
      if (r.category && !seen.has(r.category)) {
        seen.add(r.category);
        extras.push(r.category);
      }
    }
    return [
      { value: "", label: "全部规则类型" },
      ...OFFICIAL_RULE_TYPE_OPTIONS.map((v) => ({ value: v, label: v })),
      ...extras.map((v) => ({ value: v, label: v })),
    ];
  }, [rules]);

  const filteredLibraryRules = useMemo(() => {
    const q = ruleQuery.trim().toLowerCase();
    const source = batchFilter === "hits_only" ? rankedAll : rules;
    return source.filter((r) => {
      if (batchFilter === "hits_only" && !((r.hit_count || 0) > 0 || !r.enabled || !r.is_builtin)) return false;
      if (batchFilter === "enabled_only" && !r.enabled) return false;
      if (batchFilter === "batch1_monitored" && r.rule_batch !== "batch1_monitored") return false;
      if (batchFilter === "custom" && r.is_builtin) return false;
      if (ruleCatFilter && r.category !== ruleCatFilter) return false;
      if (rulePopupFilter && (r.popup_type || "警示") !== rulePopupFilter) return false;
      if (q) {
        const hay = `${r.rule_code} ${r.drug_generic_name || ""} ${r.rule_name} ${r.category} ${r.popup_type || ""} ${r.target_drug_keyword || ""} ${r.condition_desc || ""} ${r.reference_basis || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rules, rankedAll, batchFilter, ruleCatFilter, rulePopupFilter, ruleQuery]);

  const groupedDrugList = useMemo(() => {
    const groups = new Map();
    for (const r of filteredLibraryRules) {
      const isBatch1 = r.rule_batch === "batch1_monitored" && Number(r.drug_seq) > 0;
      const gKey = isBatch1
        ? `b1-${r.drug_seq}`
        : r.is_builtin
          ? `gr-${r.drug_generic_name || r.rule_code}`
          : `cu-${r.drug_generic_name || r.target_drug_keyword || r.rule_code}`;
      if (!groups.has(gKey)) {
        groups.set(gKey, {
          key: gKey,
          seq: isBatch1 ? Number(r.drug_seq) : 0,
          batch: r.rule_batch,
          isBuiltin: r.is_builtin,
          drugName: r.drug_generic_name || r.target_drug_keyword || r.rule_name,
          rules: [],
          interceptCount: 0,
          mixedCount: 0,
          pausedCount: 0,
          hitTotal: 0,
        });
      }
      const g = groups.get(gKey);
      g.rules.push(r);
      if (r.popup_type === "拦截") g.interceptCount += 1;
      else if (r.popup_type === "拦截/警示") g.mixedCount += 1;
      if (!r.enabled) g.pausedCount += 1;
      if (r.enabled) g.hitTotal += Number(r.hit_count) || 0;
    }
    return [...groups.values()].sort((a, b) => {
      if (a.seq > 0 && b.seq > 0) return a.seq - b.seq;
      if (a.seq > 0) return -1;
      if (b.seq > 0) return 1;
      return a.drugName.localeCompare(b.drugName, "zh-CN");
    });
  }, [filteredLibraryRules]);

  const hasActiveSearch = Boolean(ruleQuery.trim() || ruleCatFilter || rulePopupFilter);

  useEffect(() => {
    if (hasActiveSearch) {
      setOpenDrugKeys(groupedDrugList.slice(0, 10).map((g) => g.key));
    } else if (groupedDrugList.length > 0) {
      setOpenDrugKeys((prev) => {
        const valid = prev.filter((k) => groupedDrugList.some((g) => g.key === k));
        return valid.length > 0 ? valid : groupedDrugList.slice(0, 2).map((g) => g.key);
      });
    }
  }, [hasActiveSearch, batchFilter, groupedDrugList.length]);

  const ruleMatchedPres = useMemo(() => {
    if (!selectedRule) return [];
    return flagged.filter((p) => (p.matched_rule_codes || []).includes(selectedRule.rule_code));
  }, [flagged, selectedRule]);

  const handleOpenCreateModal = () => {
    setEditingRule(null);
    form.resetFields();
    form.setFieldsValue({
      category: "适应症",
      popup_type: "警示",
      severity: "警示",
      target_age_group: "",
      reference_basis: "说明书",
    });
    setModalOpen(true);
  };

  const handleOpenEditModal = (rule) => {
    setEditingRule(rule);
    form.setFieldsValue({
      rule_name: rule.rule_name,
      category: rule.category,
      popup_type: rule.popup_type || (rule.severity === "禁用" ? "拦截" : "警示"),
      severity: rule.severity,
      drug_generic_name: rule.drug_generic_name || rule.target_drug_keyword || "",
      target_drug_keyword: rule.target_drug_keyword || "",
      target_diag_keyword: rule.target_diag_keyword || "",
      target_age_group: rule.target_age_group || "",
      condition_desc: rule.condition_desc || "",
      action_advice: rule.action_advice || "",
      reference_basis: rule.reference_basis || "说明书",
    });
    setModalOpen(true);
  };

  const handleFillDemoRule = () => {
    form.setFieldsValue({
      rule_name: "儿童退热药布洛芬处方重点抽查",
      category: "特殊人群",
      popup_type: "拦截/警示",
      severity: "重度",
      drug_generic_name: "布洛芬",
      target_drug_keyword: "布洛芬",
      target_diag_keyword: "",
      target_age_group: "儿童",
      condition_desc: "湖北省冬季呼吸道高发期，对基层儿童布洛芬混悬液处方核查体重换算与退热联用风险。",
      action_advice: "纳入省级重点抽查并提示基层药师核对患儿体重及4–6小时间隔。",
      reference_basis: "说明书；湖北省基层儿科合理用药核查要点",
    });
  };

  const handleSubmitModal = async () => {
    try {
      const vals = await form.validateFields();
      const payload = {
        ...vals,
        severity: POPUP_TO_SEVERITY[vals.popup_type] || vals.severity || "警示",
      };
      setSaving(true);
      if (editingRule) {
        await onUpdateRule?.(editingRule.id, payload);
      } else {
        await onCreateRule?.(payload);
        setBatchFilter("all");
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

  const handlePreviewImportFile = async ({ file = null, useDemoSample = false } = {}) => {
    setImportLoading(true);
    try {
      const res = await api.previewAuditRulesImport({ file, useDemoSample });
      setImportPreview(res);
    } catch (err) {
      onToast?.(err.message || "规则文件解析失败", "error");
    } finally {
      setImportLoading(false);
    }
  };

  const handleCommitImport = async () => {
    if (!importPreview?.items?.length) return;
    const validRows = importPreview.items
      .filter((it) => it.action === "new" || it.action === "update")
      .map((it) => it.rule);
    if (!validRows.length) {
      onToast?.("当前文件没有需要新增或更新的规则条目。", "info");
      return;
    }
    setImportCommitting(true);
    try {
      const res = await api.commitAuditRulesImport({
        source_name: importPreview.source_name || "审方规则文件导入",
        rows: validRows,
      });
      onToast?.(
        `规则文件导入完成：新增 ${res.inserted_count} 条，更新 ${res.updated_count} 条，处方抽查已即时重算。`,
        "success"
      );
      setImportModalOpen(false);
      setImportPreview(null);
      setBatchFilter("all");
      await onImportCompleted?.();
    } catch (err) {
      onToast?.(err.message || "规则批量写入失败", "error");
    } finally {
      setImportCommitting(false);
    }
  };

  if (!data && !loading) {
    return <Empty description="暂无省级自定义审核规则数据" />;
  }

  const renderRuleActions = (r) => {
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
  };

  const drugSubColumns = [
    {
      title: "弹框类型",
      dataIndex: "popup_type",
      key: "popup_type",
      width: 82,
      align: "center",
      className: "wb-th-nowrap",
      render: (v) => (
        <Tag color={POPUP_TYPE_COLORS[v] || "warning"} style={{ marginInlineEnd: 0, fontWeight: 500 }}>
          {v || "警示"}
        </Tag>
      ),
    },
    {
      title: "规则类型",
      dataIndex: "category",
      key: "category",
      width: 102,
      className: "wb-th-nowrap",
      render: (v, r) => (
        <div>
          <Text strong style={{ fontSize: 12.5 }}>{v}</Text>
          <div className="tabular-nums" style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.rule_code}</div>
        </div>
      ),
    },
    {
      title: "提示内容",
      dataIndex: "condition_desc",
      key: "condition_desc",
      render: (v) => <div className="wb-rule-prompt-cell">{v}</div>,
    },
    {
      title: "本期命中",
      dataIndex: "hit_count",
      key: "hit_count",
      width: 88,
      align: "right",
      className: "wb-th-nowrap",
      render: (_, r) => (
        <Text
          strong={r.enabled && r.hit_count > 0}
          className="tabular-nums"
          style={{
            fontSize: 13,
            color: !r.enabled ? token.colorTextQuaternary : r.hit_count > 0 ? token.colorError : token.colorTextTertiary,
          }}
        >
          {r.enabled ? `${r.hit_count} 例` : "—"}
        </Text>
      ),
    },
    {
      title: "状态",
      dataIndex: "enabled",
      key: "enabled",
      width: 84,
      align: "center",
      className: "wb-th-nowrap",
      render: (_, r) => (
        <Tag color={r.enabled ? "success" : "default"} style={{ marginInlineEnd: 0 }}>
          {r.enabled ? "运行中" : "已暂停"}
        </Tag>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 158,
      align: "right",
      className: "wb-th-nowrap",
      render: (_, r) => renderRuleActions(r),
    },
  ];

  const flatRuleColumns = [
    {
      title: "药品通用名称",
      key: "drug",
      width: 138,
      className: "wb-th-nowrap",
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 12.5 }}>{r.drug_generic_name || r.target_drug_keyword || "—"}</Text>
          <Flex gap={4} wrap="wrap" style={{ marginTop: 3 }}>
            <Tag
              color={!r.is_builtin ? "purple" : r.rule_batch === "batch1_monitored" ? "blue" : "default"}
             
              style={{ marginInlineEnd: 0, fontSize: 10.5 }}
            >
              {!r.is_builtin ? "自定义" : r.rule_batch === "batch1_monitored" ? `#${String(r.drug_seq).padStart(2, "0")}` : "基层"}
            </Tag>
            {r.target_age_group && (
              <Tag color="orange" style={{ marginInlineEnd: 0, fontSize: 10.5 }}>{r.target_age_group}</Tag>
            )}
          </Flex>
        </div>
      ),
    },
    ...drugSubColumns,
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

  const useGroupedView = libDisplayMode === "grouped" && batchFilter !== "hits_only";
  const hasRulesSubPage = Boolean(selectedPres || selectedRule);

  return (
    <>
      <div style={{ display: hasRulesSubPage ? "none" : undefined }}>
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <div className="wb-kpi-strip">
        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${batchFilter === "all" ? "is-selected" : ""}`}
          onClick={() => setBatchFilter("all")}
        >
          <div className="wb-kpi-cell-head"><span>省级审核规则</span><span className="wb-kpi-cell-action">全部 ›</span></div>
          <div className="wb-kpi-cell-val is-blue">
            <span>{sm.total_rules_count ?? rules.length}</span>
            <span className="wb-kpi-cell-unit">条</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>第一批 {sm.batch1_drug_count ?? batchCounts.batch1Drugs} 种（{sm.batch1_rule_count ?? batchCounts.batch1} 条）· 自定义 {sm.custom_rule_count ?? batchCounts.custom} 条</span>
          </div>
        </button>

        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${batchFilter === "enabled_only" ? "is-selected" : ""}`}
          onClick={() => setBatchFilter("enabled_only")}
        >
          <div className="wb-kpi-cell-head"><span>当前运行中</span><span className="wb-kpi-cell-action">运行 ›</span></div>
          <div className="wb-kpi-cell-val">
            <span>{sm.enabled_rules_count ?? 0}</span>
            <span className="wb-kpi-cell-unit">条</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>含拦截类 {sm.intercept_rule_count ?? 0} 条 · 启停即时同步</span>
          </div>
        </button>

        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${batchFilter === "hits_only" ? "is-selected" : ""}`}
          onClick={() => setBatchFilter("hits_only")}
        >
          <div className="wb-kpi-cell-head"><span>本期实时命中</span><span className="wb-kpi-cell-action">命中 ›</span></div>
          <div className="wb-kpi-cell-val is-danger">
            <span>{sm.provincial_rule_hits ?? 0}</span>
            <span className="wb-kpi-cell-unit">例次</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>触发 {rankCounts.allHits} 条规则（含第一批 {rankCounts.batch1Hits} 条）</span>
          </div>
        </button>

        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${topRule && selectedRuleId === topRule.id ? "is-selected" : ""}`}
          onClick={() => topRule && setSelectedRuleId(topRule.id)}
        >
          <div className="wb-kpi-cell-head"><span>最高命中规则</span><span className="wb-kpi-cell-action">详情 ›</span></div>
          <div className="wb-kpi-cell-val">
            <span>{topRule?.enabled ? topRule.hit_count : 0}</span>
            <span className="wb-kpi-cell-unit">例</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>{topRule ? `${topRule.rule_code} ${topRule.rule_name}` : "—"}</span>
          </div>
        </button>
      </div>

      <Card className="wb-query-card">
        <div className="wb-query-grid">
          <div className="wb-query-fields">
            <div className="wb-query-item">
              <span className="wb-query-label">规则批次</span>
              <Select
                style={{ width: 204 }}
                value={batchFilter}
                onChange={setBatchFilter}
                options={[
                  { value: "batch1_monitored", label: `第一批重点监控 (${batchCounts.batch1Drugs}种·${batchCounts.batch1})` },
                  { value: "enabled_only", label: `当前运行中 (${sm.enabled_rules_count ?? 0})` },
                  { value: "hits_only", label: `本期命中排行 (${rankCounts.allHits})` },
                  { value: "custom", label: `自定义新增 (${batchCounts.custom})` },
                  { value: "all", label: `全部规则 (${batchCounts.all})` },
                ]}
              />
            </div>
            <div className="wb-query-item">
              <span className="wb-query-label">规则类型</span>
              <Select
                style={{ width: 148 }}
                value={ruleCatFilter}
                onChange={setRuleCatFilter}
                options={categoryFilterOptions}
              />
            </div>
            <div className="wb-query-item">
              <span className="wb-query-label">弹框类型</span>
              <Select
                style={{ width: 128 }}
                value={rulePopupFilter}
                onChange={setRulePopupFilter}
                options={[
                  { value: "", label: "全部弹框" },
                  { value: "拦截", label: "拦截" },
                  { value: "拦截/警示", label: "拦截/警示" },
                  { value: "警示", label: "警示" },
                ]}
              />
            </div>
            <div className="wb-query-item">
              <span className="wb-query-label">关键词</span>
              <Input
                allowClear
                prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                placeholder="药品名 / 编号 / 提示内容"
                style={{ width: 220 }}
                value={ruleQuery}
                onChange={(e) => setRuleQuery(e.target.value)}
              />
            </div>
          </div>
          <Button
            onClick={() => {
              setBatchFilter("batch1_monitored");
              setRuleCatFilter("");
              setRulePopupFilter("");
              setRuleQuery("");
            }}
          >
            重置
          </Button>
        </div>
      </Card>

      <Card loading={loading}>
        {docMeta && (
          <div className="wb-rule-doc-banner" style={{ marginBottom: 14 }}>
            <Flex justify="space-between" align="center" gap={8} wrap="wrap">
              <Flex align="center" gap={8} wrap="wrap" style={{ minWidth: 0 }}>
                <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                  {docMeta.issuer} · {docMeta.issued_date}
                </Tag>
                <Text strong style={{ fontSize: 13 }}>{docMeta.title}</Text>
                <Text type="secondary" style={{ fontSize: 12.5 }}>
                  共 {docMeta.drug_count} 种重点监控药品
                </Text>
              </Flex>
              <Button
                type="link"
                size="small"
                icon={<InfoCircleOutlined />}
                style={{ paddingInline: 4, flexShrink: 0 }}
                onClick={() => setShowDocNotice((v) => !v)}
              >
                {showDocNotice ? "收起设置说明" : "弹框设置说明与合规声明"}
              </Button>
            </Flex>
            {showDocNotice && (
              <div className="wb-rule-doc-detail">
                <div>
                  <Text strong style={{ fontSize: 12 }}>弹框设置说明：</Text>
                  <span>{docMeta.popup_setting_note}</span>
                </div>
                <div style={{ marginTop: 4 }}>
                  <Text strong style={{ fontSize: 12 }}>合规声明：</Text>
                  <span>{docMeta.disclaimer}</span>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="wb-table-toolbar">
          <Flex align="center" gap={12} wrap="wrap">
            {batchFilter !== "hits_only" ? (
              <Radio.Group
                optionType="button"
                buttonStyle="outline"
                value={libDisplayMode}
                onChange={(e) => setLibDisplayMode(e.target.value)}
                options={[
                  { value: "grouped", label: "按药品浏览" },
                  { value: "flat", label: "规则明细表" },
                ]}
              />
            ) : (
              <Text strong style={{ fontSize: 15 }}>本期实时命中规则排行</Text>
            )}
            {useGroupedView && groupedDrugList.length > 0 && (
              <Button
                type="link"
                size="small"
                style={{ paddingInline: 4 }}
                onClick={() => {
                  if (openDrugKeys.length >= groupedDrugList.length) {
                    setOpenDrugKeys([]);
                  } else {
                    setOpenDrugKeys(groupedDrugList.map((g) => g.key));
                  }
                }}
              >
                {openDrugKeys.length >= groupedDrugList.length ? "全部收起" : "全部展开"}
              </Button>
            )}
          </Flex>
          <Flex align="center" gap={12} wrap="wrap">
            <Text type="secondary" className="tabular-nums" style={{ fontSize: 13 }}>
              已筛出 {filteredLibraryRules.length} 条 · {groupedDrugList.length} 种药品
            </Text>
            {canManageRules && (
              <Space size={8}>
                <Button
                  icon={<UploadOutlined />}
                  onClick={() => {
                    setImportModalOpen(true);
                    setImportPreview(null);
                  }}
                >
                  导入规则文件（Excel/Word）
                </Button>
                <Button type="primary" icon={<PlusOutlined />} onClick={handleOpenCreateModal}>
                  新增省级规则
                </Button>
              </Space>
            )}
          </Flex>
        </div>

        {filteredLibraryRules.length === 0 ? (
          <Empty description="当前筛选条件下未找到匹配规则" />
        ) : useGroupedView ? (
          <Collapse
            className="wb-rule-drug-collapse"
            activeKey={openDrugKeys}
            onChange={(keys) => setOpenDrugKeys(Array.isArray(keys) ? keys : [keys])}
            items={groupedDrugList.map((g) => ({
              key: g.key,
              label: (
                <Flex justify="space-between" align="center" wrap="wrap" gap={8} style={{ width: "100%" }}>
                  <Flex align="center" gap={8} wrap="wrap">
                    <span className={`wb-rule-seq-badge ${g.seq > 0 ? "is-batch1" : "is-extra"} tabular-nums`}>
                      {g.seq > 0 ? String(g.seq).padStart(2, "0") : g.isBuiltin ? "基层" : "自建"}
                    </span>
                    <Text strong style={{ fontSize: 13.5 }}>{g.drugName}</Text>
                    <Text type="secondary" style={{ fontSize: 12 }} className="tabular-nums">
                      {g.rules.length} 条细则
                    </Text>
                  </Flex>
                  <Flex align="center" gap={6} wrap="wrap">
                    {g.interceptCount > 0 && (
                      <Tag color="error" style={{ marginInlineEnd: 0 }}>
                        拦截 {g.interceptCount}
                      </Tag>
                    )}
                    {g.mixedCount > 0 && (
                      <Tag color="volcano" style={{ marginInlineEnd: 0 }}>
                        拦截/警示 {g.mixedCount}
                      </Tag>
                    )}
                    {g.hitTotal > 0 && (
                      <Tag color="processing" style={{ marginInlineEnd: 0 }}>
                        本期命中 {g.hitTotal} 例
                      </Tag>
                    )}
                    {g.pausedCount > 0 && (
                      <Tag style={{ marginInlineEnd: 0 }}>
                        暂停 {g.pausedCount}
                      </Tag>
                    )}
                  </Flex>
                </Flex>
              ),
              children: (
                <Table
                  size="small"
                  rowKey="id"
                  columns={drugSubColumns}
                  dataSource={g.rules}
                  pagination={false}
                  scroll={{ x: 820 }}
                  rowClassName={() => "ds-table-row-clickable"}
                  onRow={(record) => ({
                    onClick: () => setSelectedRuleId(record.id),
                  })}
                />
              ),
            }))}
          />
        ) : (
          <Table
            size="middle"
            rowKey="id"
            columns={flatRuleColumns}
            dataSource={filteredLibraryRules}
            loading={loading}
            pagination={{
              pageSize: 15,
              showSizeChanger: true,
              showTotal: (t) => `共 ${t} 条审方规则`,
            }}
            scroll={{ x: 860 }}
            rowClassName={() => "ds-table-row-clickable"}
            onRow={(record) => ({
              onClick: () => setSelectedRuleId(record.id),
            })}
          />
        )}
      </Card>
        </Space>
      </div>

      {selectedPres ? (
        <PrescriptionSheetPage
          record={selectedPres}
          breadcrumbs={[
            {
              label: "目录与处方抽查",
              onClick: () => {
                setSelectedPres(null);
                setSelectedRuleId("");
              },
            },
            {
              label: "省审方规则库",
              onClick: () => {
                setSelectedPres(null);
                setSelectedRuleId("");
              },
            },
            ...(selectedRule
              ? [{ label: `规则 ${selectedRule.rule_code}`, onClick: () => setSelectedPres(null) }]
              : []),
            { label: `处方 ${selectedPres.pres_no}` },
          ]}
          onBack={() => setSelectedPres(null)}
          onOpenMonograph={onOpenMonograph}
        />
      ) : selectedRule ? (
        <>
          <SubPageHeader
            breadcrumbs={[
              { label: "目录与处方抽查", onClick: () => setSelectedRuleId("") },
              { label: "省审方规则库", onClick: () => setSelectedRuleId("") },
              { label: `规则 ${selectedRule.rule_code}` },
            ]}
            title={`省级审方规则详情 · ${selectedRule.rule_code}`}
            tags={
              <Space size={6} wrap>
                <Tag color={POPUP_TYPE_COLORS[selectedRule.popup_type] || "warning"} style={{ margin: 0 }}>
                  {selectedRule.popup_type || "警示"}
                </Tag>
                <Tag color={selectedRule.enabled ? "success" : "default"} style={{ margin: 0 }}>
                  {selectedRule.enabled ? "运行中" : "已暂停"}
                </Tag>
                <Tag
                  color={!selectedRule.is_builtin ? "purple" : selectedRule.rule_batch === "batch1_monitored" ? "blue" : "default"}
                  style={{ margin: 0 }}
                >
                  {!selectedRule.is_builtin ? "自定义" : selectedRule.rule_batch === "batch1_monitored" ? `第一批·#${String(selectedRule.drug_seq).padStart(2, "0")}` : "省预置·基层"}
                </Tag>
              </Space>
            }
            onBack={() => setSelectedRuleId("")}
            extra={
              canManageRules && (
                <Space size={8}>
                  <Button
                    icon={<EditOutlined />}
                    onClick={() => handleOpenEditModal(selectedRule)}
                  >
                    编辑规则
                  </Button>
                  <Button
                    loading={mutatingRuleId === selectedRule.id}
                    icon={selectedRule.enabled ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
                    onClick={() => onToggleRule?.(selectedRule.id, !selectedRule.enabled)}
                  >
                    {selectedRule.enabled ? "暂停规则" : "启动规则"}
                  </Button>
                  {selectedRule.is_builtin ? (
                    <Tooltip title="省预置规则不可删除，支持编辑或暂停">
                      <Button disabled icon={<DeleteOutlined />}>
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
                      <Button danger icon={<DeleteOutlined />}>
                        删除
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              )
            }
          />

          <Space orientation="vertical" size={16} style={{ width: "100%" }}>
            <Card size="small" title="规则条款与参考依据">
              <Descriptions size="small" column={2} bordered>
                <Descriptions.Item label="规则名称" span={2}>
                  <Text strong>{selectedRule.rule_name}</Text>
                </Descriptions.Item>
                <Descriptions.Item label="药品通用名称">
                  {selectedRule.drug_generic_name || selectedRule.target_drug_keyword || "—"}
                </Descriptions.Item>
                <Descriptions.Item label="弹框类型">
                  <Tag color={POPUP_TYPE_COLORS[selectedRule.popup_type] || "warning"}>
                    {selectedRule.popup_type || "警示"}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="规则类型">{selectedRule.category}</Descriptions.Item>
                <Descriptions.Item label="本期实时命中">
                  <Text strong style={{ color: selectedRule.enabled && selectedRule.hit_count > 0 ? token.colorError : token.colorTextTertiary }}>
                    {selectedRule.enabled ? `${selectedRule.hit_count} 例` : "已暂停"}
                  </Text>
                </Descriptions.Item>
                <Descriptions.Item label="提示内容" span={2}>
                  <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.65 }}>{selectedRule.condition_desc}</div>
                </Descriptions.Item>
                <Descriptions.Item label="参考依据" span={2}>
                  <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{selectedRule.reference_basis || "说明书"}</div>
                </Descriptions.Item>
                <Descriptions.Item label="处置要求" span={2}>
                  {selectedRule.action_advice || "设为警示：须由医师与药师沟通达成一致后方可通过。"}
                </Descriptions.Item>
                <Descriptions.Item label="匹配关键词">
                  <Flex gap={4} wrap="wrap">
                    {selectedRule.target_drug_keyword && <Tag color="blue">药:{selectedRule.target_drug_keyword}</Tag>}
                    {selectedRule.target_diag_keyword && <Tag color="cyan">诊:{selectedRule.target_diag_keyword}</Tag>}
                    {selectedRule.target_age_group && <Tag color="orange">{selectedRule.target_age_group}</Tag>}
                  </Flex>
                </Descriptions.Item>
                <Descriptions.Item label="规则来源">{selectedRule.rule_source || "湖北省卫健委自定义规则库"}</Descriptions.Item>
              </Descriptions>
            </Card>

            <Card
              title={`该规则命中的处方样本（${ruleMatchedPres.length} 例）`}
              extra={<Text type="secondary" style={{ fontSize: 12.5 }}>点击处方行查看处方单与核查意见</Text>}
            >
              <Table
                size="middle"
                rowKey="id"
                columns={miniPresColumns}
                dataSource={ruleMatchedPres}
                pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (t) => `共 ${t} 条命中处方` }}
                scroll={{ x: 800 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => setSelectedPres(record),
                })}
                locale={{ emptyText: selectedRule.enabled ? "当前抽查样本中暂无命中处方" : "规则已暂停，启动后即时重算命中样本" }}
              />
            </Card>
          </Space>
        </>
      ) : null}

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
        width={640}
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
                <Input placeholder="如：奥美拉唑 · 相互作用 / 儿童布洛芬处方重点抽查" />
              </Form.Item>
            </Col>
            <Col span={10}>
              <Form.Item name="category" label="规则类型" rules={[{ required: true }]}>
                <Select
                  options={[
                    ...OFFICIAL_RULE_TYPE_OPTIONS.map((v) => ({ value: v, label: v })),
                    ...EXTRA_RULE_TYPE_OPTIONS.map((v) => ({ value: v, label: v })),
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="popup_type" label="弹框类型" rules={[{ required: true }]}>
                <Select
                  onChange={(v) => {
                    form.setFieldValue("severity", POPUP_TO_SEVERITY[v] || "警示");
                  }}
                  options={[
                    { value: "拦截", label: "拦截（须医师修改）" },
                    { value: "拦截/警示", label: "拦截/警示（分级）" },
                    { value: "警示", label: "警示（医/药师沟通）" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="target_drug_keyword" label="药品通用名 / 匹配词">
                <Input placeholder="如：依达拉奉 / 奥美拉唑 / 布洛芬" />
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
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="target_diag_keyword" label="目标诊断关键词（选填）">
                <Input placeholder="如：支原体 / 急性脑梗死 / 妊娠" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="reference_basis" label="参考依据">
                <Input placeholder="如：说明书 / 临床诊疗指南 / 专家共识" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="condition_desc" label="提示内容（审方触发口径）" rules={[{ required: true, message: "请填写规则提示内容" }]}>
            <Input.TextArea rows={4} placeholder="填写该规则的适应症、用量、疗程、禁忌证、溶媒或相互作用完整提示内容" />
          </Form.Item>
          <Form.Item name="action_advice" label="处置要求">
            <Input placeholder="设为拦截须医师修改处方后通过；设为警示须医师与药师沟通一致后通过" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={importModalOpen}
        width={820}
        title="审方规则文件批量导入（AI 智能解析与差异比对）"
        okText={
          importPreview
            ? `确认导入（新增 ${importPreview.new_count} · 更新 ${importPreview.update_count}）`
            : "请先选择或载入规则文件"
        }
        okButtonProps={{
          disabled: !importPreview || (importPreview.new_count + importPreview.update_count === 0),
          loading: importCommitting,
        }}
        cancelText="关闭"
        onOk={handleCommitImport}
        onCancel={() => {
          setImportModalOpen(false);
          setImportPreview(null);
        }}
      >
        <Space orientation="vertical" size={14} style={{ width: "100%" }}>
          <Alert
            type="info"
            showIcon
            title="支持直接上传省卫健委下发的 Excel（.xlsx）、Word 表格（.docx）或 CSV 规则文件"
            description="系统自动识别药品通用名、规则类型、弹框级别与提示内容，并与现有规则库逐条比对标出新增、修订更新及无变化项，确认后一键入库即时生效。"
          />
          <input
            ref={importFileInputRef}
            type="file"
            accept=".xlsx,.docx,.csv"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) handlePreviewImportFile({ file: f });
            }}
          />
          <Flex gap={8} wrap="wrap" align="center">
            <Button
              type="primary"
              icon={<UploadOutlined />}
              loading={importLoading}
              onClick={() => importFileInputRef.current?.click()}
            >
              选择本地规则文件（.xlsx / .docx / .csv）
            </Button>
            <Button
              loading={importLoading}
              onClick={() => handlePreviewImportFile({ useDemoSample: true })}
            >
              载入第二批规则演示样例（一键比对）
            </Button>
            <Button
              type="link"
              icon={<DownloadOutlined />}
              href="/api/audit-rules/import/sample"
              target="_blank"
            >
              下载导入模板 CSV
            </Button>
          </Flex>

          {importPreview && (
            <>
              <Flex gap={10} wrap="wrap" align="center">
                <Text strong>解析文件：{importPreview.source_name}</Text>
                <Tag color="success">新增 {importPreview.new_count} 条</Tag>
                <Tag color="warning">更新修订 {importPreview.update_count} 条</Tag>
                <Tag color="default">无变化 {importPreview.unchanged_count} 条</Tag>
                {importPreview.error_count > 0 && <Tag color="error">格式异常 {importPreview.error_count} 条</Tag>}
              </Flex>
              <Table
                size="small"
                rowKey="row_no"
                pagination={false}
                scroll={{ y: 300, x: 700 }}
                dataSource={importPreview.items || []}
                columns={[
                  {
                    title: "比对结果",
                    dataIndex: "action",
                    width: 96,
                    render: (v) =>
                      v === "new" ? (
                        <Tag color="success" style={{ marginInlineEnd: 0 }}>新增规则</Tag>
                      ) : v === "update" ? (
                        <Tag color="warning" style={{ marginInlineEnd: 0 }}>变更更新</Tag>
                      ) : v === "error" ? (
                        <Tag color="error" style={{ marginInlineEnd: 0 }}>异常跳过</Tag>
                      ) : (
                        <Tag color="default" style={{ marginInlineEnd: 0 }}>无变化</Tag>
                      ),
                  },
                  {
                    title: "药品 / 规则编号",
                    key: "drug",
                    width: 150,
                    render: (_, r) => (
                      <div>
                        <Text strong style={{ fontSize: 12 }}>{r.rule?.drug_generic_name || "—"}</Text>
                        <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.rule?.rule_code || "自动编号"}</div>
                      </div>
                    ),
                  },
                  {
                    title: "规则类型 / 弹框",
                    key: "cat",
                    width: 120,
                    render: (_, r) => (
                      <Flex gap={4} wrap="wrap">
                        <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{r.rule?.category || "—"}</Tag>
                        <Tag color={r.rule?.popup_type === "拦截" ? "error" : "warning"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                          {r.rule?.popup_type || "警示"}
                        </Tag>
                      </Flex>
                    ),
                  },
                  {
                    title: "变更字段与提示内容",
                    key: "desc",
                    render: (_, r) => (
                      <div>
                        {r.error ? (
                          <Text type="danger">{r.error}</Text>
                        ) : (
                          <>
                            <div style={{ fontSize: 12, fontWeight: 500 }}>{r.rule?.rule_name}</div>
                            {r.diff_fields?.length > 0 && (
                              <div style={{ fontSize: 11, color: token.colorWarning }}>
                                差异项：{r.diff_fields.join("、")}
                              </div>
                            )}
                            <div style={{ fontSize: 11.5, color: token.colorTextSecondary }}>
                              {r.rule?.condition_desc}
                            </div>
                          </>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            </>
          )}
        </Space>
      </Modal>
    </>
  );
}

/**
 * 卫健委数据台账 · 2.3.1 公卫五大症候群预警（单页表图并排：5 列监测条 + 3 类重点适应症 + 左侧四页签业务表 / 右侧趋势图与区域对比）
 */
const INDICATION_TAG_COLORS = {
  antipyretic: "volcano",
  antiviral: "error",
  antidiarrheal: "warning",
  respiratory_support: "blue",
};

const DRIVER_GROUP_FILTERS = [
  { key: "all", label: "全部" },
  { key: "antipyretic", label: "退烧药" },
  { key: "antiviral", label: "抗病毒药" },
  { key: "antidiarrheal", label: "止泻药" },
  { key: "respiratory_support", label: "呼吸配套" },
];

export function SyndromeWarningPanel({
  data,
  scope = "hubei",
  month = "",
  initialFocusCode = "",
  loading,
  activeTab = "analysis",
  onSwitchTab,
  mutatingRuleCode = "",
  canManageRules = true,
  onUpdateRule,
  onResetRules,
  onOpenMonograph,
  onAskReport,
}) {
  const { token } = theme.useToken();
  const [selectedSyndromeCode, setSelectedSyndromeCode] = useState("");
  const [focusedSyndromeCode, setFocusedSyndromeCode] = useState(initialFocusCode || "respiratory_fever");
  const [selectedMapCity, setSelectedMapCity] = useState("");
  const [showAllTrends, setShowAllTrends] = useState(true);

  useEffect(() => {
    if (initialFocusCode) {
      setFocusedSyndromeCode(initialFocusCode);
      setSelectedMapCity("");
    }
  }, [initialFocusCode]);
  const [selectedDrugId, setSelectedDrugId] = useState("");
  const [ruleViewFilter, setRuleViewFilter] = useState("all");
  const [detailSubView, setDetailSubView] = useState("syndromes");
  const [driverQuery, setDriverQuery] = useState("");
  const [driverGroupFilter, setDriverGroupFilter] = useState("all");
  const [editingRuleCode, setEditingRuleCode] = useState("");
  const [savingRule, setSavingRule] = useState(false);
  const [ruleForm] = Form.useForm();

  useSubPageReset(() => {
    setSelectedDrugId("");
    setSelectedSyndromeCode("");
  });

  const sm = data?.summary || {};
  const syndromes = data?.syndromes || [];
  const indicationGroups = data?.indication_groups || [];
  const diagCrosscheck = data?.diagnosis_crosscheck || null;
  const monitoringRules = data?.monitoring_rules || [];
  const availableDrugs = data?.available_drugs || [];
  const drivers = data?.top_driver_drugs || [];
  const byRegionMap = data?.by_region_by_syndrome || null;
  const byRegion = data?.by_region || [];
  const provinceMapBySyndrome = data?.province_map_by_syndrome || {};
  const activeRegionAlertsBySyndrome = data?.active_region_alerts_by_syndrome || {};
  const diseaseClueMap = data?.disease_clue_map || {};
  const trend = data?.monthly_trend || [];

  const syndromeByCode = useMemo(
    () => Object.fromEntries(syndromes.map((s) => [s.syndrome_code, s])),
    [syndromes]
  );
  const effectiveFocusCode = syndromeByCode[focusedSyndromeCode]
    ? focusedSyndromeCode
    : syndromes[0]?.syndrome_code || "respiratory_fever";
  const focusedSyndrome = syndromeByCode[effectiveFocusCode] || null;
  const focusedRule = useMemo(
    () => monitoringRules.find((r) => r.syndrome_code === effectiveFocusCode) || null,
    [monitoringRules, effectiveFocusCode]
  );
  const focusedByRegion = useMemo(
    () => (byRegionMap && byRegionMap[effectiveFocusCode]) || byRegion,
    [byRegionMap, effectiveFocusCode, byRegion]
  );
  const focusedMapCities = useMemo(
    () => provinceMapBySyndrome[effectiveFocusCode] || [],
    [provinceMapBySyndrome, effectiveFocusCode]
  );
  const focusedActiveAlerts = useMemo(
    () => activeRegionAlertsBySyndrome[effectiveFocusCode] || [],
    [activeRegionAlertsBySyndrome, effectiveFocusCode]
  );
  const activeMapCityObj = useMemo(() => {
    if (!focusedMapCities.length) return null;
    if (selectedMapCity) {
      const hit = focusedMapCities.find((c) => c.name === selectedMapCity);
      if (hit) return hit;
    }
    return focusedMapCities.find((c) => c.alert_level === "red" || c.alert_level === "amber") || focusedMapCities[0];
  }, [focusedMapCities, selectedMapCity]);
  const focusedClueMeta = diseaseClueMap[effectiveFocusCode] || null;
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
    return drivers.filter((d) => {
      if (driverGroupFilter !== "all" && d.indication_group_code !== driverGroupFilter) {
        return false;
      }
      if (!q) return true;
      return `${d.common_name || ""} ${d.spec || ""} ${d.indication_group_label || ""} ${d.category_l1 || ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [drivers, driverQuery, driverGroupFilter]);

  const trendChartData = useMemo(() => {
    const base = trend.map((row) => ({
      label: row.month,
      respiratory_fever: row.respiratory_fever,
      diarrhea: row.diarrhea,
      fever_rash: row.fever_rash,
      fever_hemorrhage: row.fever_hemorrhage,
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
        fever_hemorrhage: forecastMap.fever_hemorrhage ?? 0,
        encephalitis_meningitis: forecastMap.encephalitis_meningitis ?? 0,
      });
    }
    return base;
  }, [trend, syndromes, data?.next_month]);

  const focusedTrendSeries = useMemo(() => {
    const allSeries = [
      { key: "respiratory_fever", label: "发热呼吸道", color: "#dc2626" },
      { key: "diarrhea", label: "腹泻", color: "#fa8c16" },
      { key: "fever_rash", label: "发热出疹", color: "#1677ff" },
      { key: "fever_hemorrhage", label: "发热伴出血", color: "#722ed1" },
      { key: "encephalitis_meningitis", label: "脑炎脑膜炎", color: "#52c41a" },
    ];
    if (!showAllTrends) {
      const target = allSeries.find((s) => s.key === effectiveFocusCode) || allSeries[0];
      return [{ ...target, area: true, strokeWidth: 2.6 }];
    }
    return allSeries.map((s) => ({
      ...s,
      area: s.key === effectiveFocusCode,
      dimmed: s.key !== effectiveFocusCode,
      strokeWidth: s.key === effectiveFocusCode ? 2.6 : 1.7,
    }));
  }, [effectiveFocusCode, showAllTrends]);

  const filteredMonitoringRules = useMemo(() => {
    if (ruleViewFilter === "enabled") {
      return monitoringRules.filter((r) => r.enabled);
    }
    if (ruleViewFilter === "alerting") {
      return monitoringRules.filter((r) => {
        const syn = syndromeByCode[r.syndrome_code];
        return syn && (syn.alert_level === "red" || syn.alert_level === "amber");
      });
    }
    return monitoringRules;
  }, [monitoringRules, ruleViewFilter, syndromeByCode]);

  const matchedDrivers = useMemo(() => {
    if (!selectedSyndrome) return [];
    const sentinels = selectedSyndrome.sentinel_drugs || [];
    return drivers.filter((d) => {
      if (d.syndrome_code && d.syndrome_code === selectedSyndrome.syndrome_code) {
        return true;
      }
      return sentinels.some((kw) => {
        const cleanKw = String(kw || "").replace(/（.*?）|\(.*?\)/g, "").slice(0, 4);
        return cleanKw && String(d.common_name || "").includes(cleanKw);
      });
    });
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
        <Tag color={SYNDROME_COLORS[r.alert_level] || "default"} style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
  ];

  const syndromeTableColumns = [
    {
      title: "法定症候群",
      key: "name",
      width: 152,
      render: (_, s) => (
        <div>
          <Text strong style={{ fontSize: 12.5 }}>{s.syndrome_name}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {(s.sentinel_drugs || []).slice(0, 3).join("、")}{(s.sentinel_drugs || []).length > 3 ? " 等" : ""}
          </div>
        </div>
      ),
    },
    {
      title: "预警等级",
      dataIndex: "alert_label",
      key: "alert_label",
      width: 86,
      align: "center",
      render: (v, s) => (
        <Tag color={SYNDROME_COLORS[s.alert_level] || "default"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "当月量",
      dataIndex: "current_qty",
      key: "current_qty",
      width: 66,
      align: "right",
      render: (v) => <Text strong className="tabular-nums" style={{ whiteSpace: "nowrap" }}>{v}</Text>,
    },
    {
      title: "同比",
      dataIndex: "yoy_pct",
      key: "yoy_pct",
      width: 80,
      align: "right",
      render: (v, s) => (
        <Text
          strong
          className="tabular-nums"
          style={{
            whiteSpace: "nowrap",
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
      width: 76,
      align: "right",
      render: (v) => <span className="tabular-nums" style={{ whiteSpace: "nowrap" }}>{fmtSignedPct(v)}</span>,
    },
    {
      title: `${data?.next_month || "下月"}预测`,
      dataIndex: "next_month_forecast_qty",
      key: "forecast",
      width: 82,
      align: "right",
      render: (v, s) => (
        <Text strong className="tabular-nums" style={{ whiteSpace: "nowrap", color: s.alert_level === "red" ? token.colorError : token.colorPrimary }}>
          {v}
        </Text>
      ),
    },
    {
      title: "流行信号研判",
      dataIndex: "clinical_signal",
      key: "clinical_signal",
      width: 210,
      render: (v) => <div className="wb-cell-full-note">{v || "—"}</div>,
    },
    {
      title: "",
      key: "detail",
      width: 48,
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
      title: "异动品规（点药名查数据）",
      key: "drug",
      width: 210,
      render: (_, d) => (
        <div>
          <button type="button" className="wb-drug-link" onClick={() => setSelectedDrugId(d.std_drug_id)}>
            {d.common_name}
          </button>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {d.spec} · {d.syndrome_name || d.category_l1}
          </div>
        </div>
      ),
    },
    {
      title: "适应症类",
      dataIndex: "indication_group_label",
      key: "indication_group_label",
      width: 102,
      render: (v, d) => (
        <Tag
          color={INDICATION_TAG_COLORS[d.indication_group_code] || "default"}
         
          style={{ marginInlineEnd: 0, fontSize: 11 }}
        >
          {v || d.category_l1}
        </Tag>
      ),
    },
    {
      title: "当月用量",
      key: "qty",
      width: 92,
      align: "right",
      render: (_, d) => <Text strong className="tabular-nums">{d.current_qty}{d.pkg_unit}</Text>,
    },
    {
      title: "同比增速",
      dataIndex: "yoy_pct",
      key: "yoy_pct",
      width: 82,
      align: "right",
      render: (v) => (
        <Text strong className="tabular-nums" style={{ color: (v ?? 0) >= 35 ? token.colorError : token.colorWarning }}>
          {fmtSignedPct(v)}
        </Text>
      ),
    },
    {
      title: "环比",
      dataIndex: "mom_pct",
      key: "mom_pct",
      width: 74,
      align: "right",
      render: (v) => <span className="tabular-nums">{fmtSignedPct(v)}</span>,
    },
    {
      title: "预计可撑",
      dataIndex: "estimated_cover_days",
      key: "cover",
      width: 88,
      align: "right",
      render: (v) => (
        <Text strong={v <= 14} className="tabular-nums" style={{ color: v <= 14 ? token.colorError : token.colorTextSecondary }}>
          {v >= 999 ? "充裕" : `${v} 天`}
        </Text>
      ),
    },
  ];

  const diagCrosscheckColumns = [
    {
      title: "重点适应症用药",
      key: "group",
      width: 154,
      render: (_, g) => (
        <div>
          <Flex align="center" gap={6}>
            <Text strong style={{ fontSize: 12.5 }}>{g.group_name}</Text>
            <Tag color={INDICATION_TAG_COLORS[g.group_code] || "blue"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
              {g.group_tag}
            </Tag>
          </Flex>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 2 }}>{g.syndrome_name}</div>
        </div>
      ),
    },
    {
      title: "用药异动（主信号）",
      key: "drug_signal",
      width: 174,
      render: (_, g) => (
        <div className="tabular-nums" style={{ whiteSpace: "nowrap" }}>
          <Flex align="center" gap={6} wrap="nowrap">
            <Text strong style={{ color: g.alert_level === "red" ? token.colorError : token.colorWarning, whiteSpace: "nowrap" }}>
              同比 {fmtSignedPct(g.yoy_pct)}
            </Text>
            <Tag color={SYNDROME_COLORS[g.alert_level] || "default"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
              {g.alert_label}
            </Tag>
          </Flex>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 2 }}>
            当月 {g.current_qty} · 环比 {fmtSignedPct(g.mom_pct)}
          </div>
        </div>
      ),
    },
    {
      title: "基层偏离诊断",
      key: "gr_vague",
      width: 148,
      render: (_, g) => (
        <div className="tabular-nums">
          <Text strong style={{ color: token.colorWarning, fontSize: 13.5 }}>{g.grassroots_vague_pct}%</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            牵头院 {g.lead_vague_pct}% · 基层 {g.grassroots_pres} 张
          </div>
        </div>
      ),
    },
    {
      title: "处方实际诊断分布（辅助核验）",
      key: "top_diags",
      render: (_, g) => (
        <Flex gap={5} wrap="wrap">
          {(g.top_diagnoses || []).map((td) => (
            <Tag
              key={td.diag_name}
              color={td.is_vague ? "warning" : "default"}
             
              style={{ marginInlineEnd: 0, fontSize: 11 }}
            >
              {td.diag_name} {td.share_pct}%{td.is_vague ? "·泛化" : ""}
            </Tag>
          ))}
        </Flex>
      ),
    },
  ];

  const ruleColumns = [
    {
      title: "法定症候群",
      key: "name",
      width: 160,
      render: (_, r) => {
        const syn = syndromeByCode[r.syndrome_code];
        return (
          <div>
            <Text strong style={{ fontSize: 12.5 }}>{r.syndrome_name}</Text>
            {syn && (
              <div className="tabular-nums" style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 2 }}>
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
      width: 92,
      align: "center",
      render: (_, r) => {
        const syn = syndromeByCode[r.syndrome_code];
        const lvl = syn?.alert_level || (r.enabled ? "normal" : "paused");
        const lbl = syn?.alert_label || (r.enabled ? "绿色平稳" : "已暂停监测");
        return (
          <Tag color={SYNDROME_COLORS[lvl] || "default"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
            {lbl}
          </Tag>
        );
      },
    },
    {
      title: "红 / 橙预警阈值",
      key: "thresholds",
      width: 156,
      render: (_, r) => (
        <div className="tabular-nums" style={{ fontSize: 11.5 }}>
          <div><Text strong style={{ color: token.colorError }}>红</Text> 同比≥{r.red_yoy_pct}% / 环比≥{r.red_mom_pct}%</div>
          <div><Text strong style={{ color: token.colorWarning }}>橙</Text> 同比≥{r.amber_yoy_pct}% / 环比≥{r.amber_mom_pct}%</div>
        </div>
      ),
    },
    {
      title: "监测哨点药品",
      key: "drugs",
      render: (_, r) => (
        <Flex gap={4} wrap="wrap">
          {(r.sentinel_drugs || []).map((d) => (
            <Tag key={d} color="blue" style={{ marginInlineEnd: 0, fontSize: 11 }}>
              {d}
            </Tag>
          ))}
        </Flex>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 132,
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
              调整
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

  const regionColumns = [
    {
      title: data?.region_level || "区域",
      dataIndex: "region_name",
      key: "region_name",
      render: (v) => <Text strong style={{ fontSize: 13 }}>{v}</Text>,
    },
    {
      title: "当月哨点量",
      key: "qty",
      align: "right",
      render: (_, r) => <span className="tabular-nums">{r.qty ?? r.respiratory_qty ?? 0}</span>,
    },
    {
      title: "同比",
      dataIndex: "yoy_pct",
      key: "yoy",
      align: "right",
      render: (v, r) => (
        <Text strong className="tabular-nums" style={{ whiteSpace: "nowrap", color: r.alert_level === "red" ? token.colorError : r.alert_level === "amber" ? token.colorWarning : token.colorText }}>
          {fmtSignedPct(v)}
        </Text>
      ),
    },
    {
      title: "环比",
      dataIndex: "mom_pct",
      key: "mom",
      align: "right",
      render: (v) => <span className="tabular-nums" style={{ whiteSpace: "nowrap" }}>{fmtSignedPct(v)}</span>,
    },
    {
      title: "预警",
      dataIndex: "alert_label",
      key: "alert",
      align: "center",
      render: (v, r) => (
        <Tag color={SYNDROME_COLORS[r.alert_level] || "default"} style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
  ];

  const syndromeTabLabel =
    activeTab === "detail" ? "预警与驱动明细" : activeTab === "rules" ? "监测规则配置" : "可视化分析";

  return (
    <>
      <div style={{ display: selectedSyndrome || selectedDrugId ? "none" : undefined }}>
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          {activeTab === "analysis" && (
        <>
          <div className="wb-syndrome-strip">
            {syndromes.map((s) => {
              const isSelected = effectiveFocusCode === s.syndrome_code;
              const isPaused = s.alert_level === "paused";
              const toneClass =
                s.alert_level === "red"
                  ? "wb-syndrome-cell--red"
                  : s.alert_level === "amber"
                    ? "wb-syndrome-cell--amber"
                    : isPaused
                      ? "wb-syndrome-cell--paused"
                      : "wb-syndrome-cell--green";
              return (
                <div
                  key={s.syndrome_code}
                  role="button"
                  tabIndex={0}
                  className={`wb-syndrome-cell ${toneClass} ${isSelected ? "is-selected" : ""}`}
                  onClick={() => {
                    setFocusedSyndromeCode(s.syndrome_code);
                    setSelectedMapCity("");
                    setShowAllTrends(s.syndrome_code === "respiratory_fever");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setFocusedSyndromeCode(s.syndrome_code);
                      setSelectedMapCity("");
                      setShowAllTrends(s.syndrome_code === "respiratory_fever");
                    }
                  }}
                >
                  <Flex justify="space-between" align="center" gap={6}>
                    <Text strong style={{ fontSize: 13, whiteSpace: "nowrap" }}>
                      {s.syndrome_name.replace("症候群", "")}
                    </Text>
                    <Tag color={SYNDROME_COLORS[s.alert_level] || "default"} style={{ marginInlineEnd: 0, flexShrink: 0 }}>
                      {s.alert_label}
                    </Tag>
                  </Flex>
                  <div
                    className="tabular-nums"
                    style={{
                      fontSize: 23,
                      fontWeight: 600,
                      lineHeight: 1.25,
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
                    <span style={{ fontSize: 12, fontWeight: 400, color: token.colorTextTertiary, marginLeft: 4 }}>同比</span>
                  </div>
                  <div className="wb-kpi-cell-sub tabular-nums">
                    <span>当月 {s.current_qty} · 环比 {fmtSignedPct(s.mom_pct)}</span>
                    <button
                      type="button"
                      className="wb-syndrome-detail-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedSyndromeCode(s.syndrome_code);
                      }}
                    >
                      详情 ›
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <Row gutter={[16, 16]} align="stretch">
            <Col xs={24} lg={14}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                className="wb-wrap-head-card"
                title={
                  <SectionTitle icon={<EnvironmentOutlined />} tone="red">
                    湖北省地区预警热力地图 · {focusedSyndrome?.syndrome_name || "发热呼吸道症候群"}
                  </SectionTitle>
                }
                extra={
                  <Flex align="center" gap={6} wrap="wrap">
                    {focusedRule && (
                      <Tag color="default" style={{ marginInlineEnd: 0 }}>
                        同比阈值：红 ≥{focusedRule.red_yoy_pct}% · 橙 ≥{focusedRule.amber_yoy_pct}%
                      </Tag>
                    )}
                    {canManageRules && focusedRule && (
                      <Button
                        size="small"
                        icon={<SettingOutlined />}
                        onClick={() => handleOpenRuleModal(focusedRule)}
                      >
                        调阈值
                      </Button>
                    )}
                    {onAskReport && (
                      <Button
                        size="small"
                        type="primary"
                        ghost
                        icon={<FileTextOutlined />}
                        onClick={() =>
                          onAskReport(
                            `请基于本期「${focusedSyndrome?.syndrome_name || "发热呼吸道症候群"}」湖北省地区预警热力图数据，分析红橙预警市州及重点县/乡镇异常上升情况、核心驱动药品和疾控协同核查建议，生成地区预警专报。`
                          )
                        }
                      >
                        预警专报
                      </Button>
                    )}
                  </Flex>
                }
              >
                {focusedClueMeta && (
                  <div
                    style={{
                      marginBottom: 10,
                      padding: "7px 10px",
                      borderRadius: 8,
                      background: token.colorFillAlter,
                      fontSize: 12,
                      color: token.colorTextSecondary,
                      display: "flex",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 6,
                    }}
                  >
                    <span>
                      关联传染病线索：<Text strong style={{ fontSize: 12 }}>{focusedClueMeta.disease_clue}</Text>
                    </span>
                    <span>以药测病 · 供疾控比对佐证</span>
                  </div>
                )}

                <HubeiSyndromeMap
                  cities={focusedMapCities}
                  syndromeName={focusedSyndrome?.syndrome_name || "发热呼吸道症候群"}
                  selectedCityName={activeMapCityObj?.name || ""}
                  onSelectCity={(name) => setSelectedMapCity(name)}
                  height={356}
                />

                {activeMapCityObj && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: "10px 12px",
                      borderRadius: 8,
                      border: `1px solid ${token.colorBorderSecondary}`,
                      background: token.colorFillAlter,
                    }}
                  >
                    <Flex justify="space-between" align="center" wrap="wrap" gap={8} style={{ marginBottom: activeMapCityObj.counties?.length ? 8 : 0 }}>
                      <Flex align="center" gap={8} wrap="wrap">
                        <Text strong style={{ fontSize: 13 }}>{activeMapCityObj.name} · 县/乡镇监测下钻</Text>
                        <Tag color={SYNDROME_COLORS[activeMapCityObj.alert_level] || "default"} style={{ marginInlineEnd: 0 }}>
                          {activeMapCityObj.alert_label}
                        </Tag>
                        <Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>
                          市级哨点量 {activeMapCityObj.qty} · 同比 {fmtSignedPct(activeMapCityObj.yoy_pct)} · 环比 {fmtSignedPct(activeMapCityObj.mom_pct)}
                        </Text>
                      </Flex>
                      <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{activeMapCityObj.source_tag}</Tag>
                    </Flex>
                    {activeMapCityObj.counties && activeMapCityObj.counties.length > 0 ? (
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8 }}>
                        {activeMapCityObj.counties.map((ct, idx) => (
                          <div
                            key={`${activeMapCityObj.adcode}-${ct.county}-${idx}`}
                            style={{
                              padding: "8px 10px",
                              borderRadius: 6,
                              background: token.colorBgContainer,
                              border: `1px solid ${token.colorBorderSecondary}`,
                            }}
                          >
                            <Flex justify="space-between" align="center" gap={6}>
                              <Text strong style={{ fontSize: 12.5 }}>{ct.county} · {ct.town}</Text>
                              <Tag color={SYNDROME_COLORS[ct.alert_level] || "default"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                                同比 {fmtSignedPct(ct.yoy_pct)}
                              </Tag>
                            </Flex>
                            <div style={{ fontSize: 11.5, color: token.colorTextSecondary, marginTop: 4 }}>
                              驱动药：{ct.driver}
                            </div>
                            <div style={{ fontSize: 11.5, color: token.colorTextTertiary, marginTop: 2 }}>
                              {ct.clue}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        该地市当前整体处于基线平稳区间，暂未触发县/乡镇级异常预警。
                      </Text>
                    )}
                  </div>
                )}
              </Card>
            </Col>

            <Col xs={24} lg={10}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                className="wb-wrap-head-card"
                title={
                  <SectionTitle icon={<AlertOutlined />} tone="amber">
                    地区主动预警清单（{focusedActiveAlerts.length} 处）
                  </SectionTitle>
                }
                extra={
                  <Button type="link" size="small" style={{ paddingInline: 2 }} onClick={() => onSwitchTab?.("rules")}>
                    配置阈值 ›
                  </Button>
                }
              >
                {focusedActiveAlerts.length === 0 ? (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={`本期「${focusedSyndrome?.syndrome_name || ""}」全省 17 市州均处于基线平稳区间，未触发红/橙主动预警`}
                  />
                ) : (
                  <Flex vertical gap={8} style={{ maxHeight: 498, overflowY: "auto", paddingRight: 2 }}>
                    {focusedActiveAlerts.map((al) => {
                      const isPicked = activeMapCityObj?.name === al.city_name;
                      return (
                        <button
                          key={al.id}
                          type="button"
                          onClick={() => setSelectedMapCity(al.city_name)}
                          style={{
                            width: "100%",
                            textAlign: "left",
                            padding: "10px 12px",
                            borderRadius: 8,
                            cursor: "pointer",
                            border: `1px solid ${
                              isPicked
                                ? token.colorPrimary
                                : al.alert_level === "red"
                                  ? token.colorErrorBorder
                                  : token.colorWarningBorder
                            }`,
                            background: isPicked ? token.colorPrimaryBg : token.colorBgContainer,
                          }}
                        >
                          <Flex justify="space-between" align="center" gap={8}>
                            <Flex align="center" gap={6} wrap="wrap">
                              <Tag color={SYNDROME_COLORS[al.alert_level] || "default"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                                {al.alert_label}
                              </Tag>
                              <Text strong style={{ fontSize: 13 }}>
                                {al.short_name} · {al.county_name}
                              </Text>
                            </Flex>
                            <Text
                              strong
                              className="tabular-nums"
                              style={{
                                fontSize: 14,
                                color: al.alert_level === "red" ? token.colorError : token.colorWarning,
                                flexShrink: 0,
                              }}
                            >
                              同比 {fmtSignedPct(al.yoy_pct)}
                            </Text>
                          </Flex>
                          <div style={{ fontSize: 12, color: token.colorTextSecondary, marginTop: 4 }}>
                            重点片区：{al.town_name} · 哨点量 <strong className="tabular-nums">{al.qty}</strong> · 环比 {fmtSignedPct(al.mom_pct)}
                          </div>
                          <div style={{ fontSize: 11.5, color: token.colorTextTertiary, marginTop: 3 }}>
                            异常药：{al.driver_drugs}
                          </div>
                          <div style={{ fontSize: 11.5, color: token.colorTextSecondary, marginTop: 2 }}>
                            {al.clue}
                          </div>
                        </button>
                      );
                    })}
                  </Flex>
                )}
              </Card>
            </Col>
          </Row>

          {indicationGroups.length > 0 && (
            <Card
              loading={loading}
              className="wb-wrap-head-card"
              title={<SectionTitle icon={<MedicineBoxOutlined />} tone="red">重点适应症用药异动（退烧药 · 抗病毒药 · 止泻药）</SectionTitle>}
              extra={
                <Flex align="center" gap={8} wrap="wrap">
                  {diagCrosscheck && (
                    <Tooltip title={diagCrosscheck.methodology_note}>
                      <Tag color="blue" style={{ marginInlineEnd: 0, cursor: "help" }}>
                        对症用药主预警 · 基层偏离诊断 {diagCrosscheck.grassroots_vague_pct}% vs 牵头院 {diagCrosscheck.lead_vague_pct}%
                      </Tag>
                    </Tooltip>
                  )}
                  <Button
                    type="link"
                    style={{ paddingInline: 2 }}
                    onClick={() => {
                      setDetailSubView("diagnosis");
                      onSwitchTab?.("detail");
                    }}
                  >
                    核验处方诊断 ›
                  </Button>
                </Flex>
              }
            >
              <div className="wb-indication-grid">
                {indicationGroups.map((g) => {
                  const dc = g.diagnosis_check || {};
                  const vagueTop = (dc.top_diagnoses || []).find((td) => td.is_vague);
                  return (
                    <div
                      key={g.group_code}
                      className={`wb-indication-tile ${g.alert_level === "red" ? "wb-indication-tile--red" : g.alert_level === "amber" ? "wb-indication-tile--amber" : ""}`}
                    >
                      <div>
                        <Flex justify="space-between" align="center" gap={6}>
                          <Flex align="center" gap={6}>
                            <Text strong style={{ fontSize: 14 }}>{g.group_name}</Text>
                            <Tag color={INDICATION_TAG_COLORS[g.group_code] || "default"} style={{ marginInlineEnd: 0 }}>
                              {g.group_tag}
                            </Tag>
                          </Flex>
                          <Tag color={SYNDROME_COLORS[g.alert_level] || "default"} style={{ marginInlineEnd: 0 }}>
                            {g.alert_label}
                          </Tag>
                        </Flex>

                        <Flex align="baseline" justify="space-between" gap={8} style={{ marginTop: 8 }}>
                          <div
                            className="tabular-nums"
                            style={{
                              fontSize: 22,
                              fontWeight: 600,
                              lineHeight: 1.2,
                              color:
                                g.alert_level === "red"
                                  ? token.colorError
                                  : g.alert_level === "amber"
                                    ? token.colorWarning
                                    : token.colorText,
                            }}
                          >
                            {fmtSignedPct(g.yoy_pct)}
                            <span style={{ fontSize: 12, fontWeight: 400, color: token.colorTextTertiary, marginLeft: 4 }}>同比</span>
                          </div>
                          <Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>
                            当月 <strong style={{ color: token.colorText }}>{g.current_qty}</strong> · 环比 {fmtSignedPct(g.mom_pct)}
                          </Text>
                        </Flex>

                        <div className="wb-indication-drugs" style={{ marginTop: 8 }}>
                          {(g.drugs || []).map((dr) => (
                            <button
                              key={dr.std_drug_id}
                              type="button"
                              className="wb-indication-drug-chip tabular-nums"
                              onClick={() => setSelectedDrugId(dr.std_drug_id)}
                            >
                              <span>{dr.common_name}</span>
                              <span style={{ color: (dr.yoy_pct ?? 0) >= 35 ? token.colorError : token.colorWarning, fontWeight: 600 }}>
                                {fmtSignedPct(dr.yoy_pct)}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="wb-indication-diag-bar tabular-nums">
                        <Tooltip title={vagueTop ? `基层常见泛化诊断：${vagueTop.diag_name}（占 ${vagueTop.share_pct}%）` : g.clinical_rationale}>
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                            基层偏离诊断 <strong style={{ color: token.colorWarning }}>{dc.grassroots_vague_pct ?? 0}%</strong>
                            <span style={{ color: token.colorTextTertiary }}> · 牵头院 {dc.lead_vague_pct ?? 0}%</span>
                          </span>
                        </Tooltip>
                        <button
                          type="button"
                          className="wb-drug-link"
                          style={{ fontSize: 12, flexShrink: 0 }}
                          onClick={() => setSelectedSyndromeCode(g.syndrome_code)}
                        >
                          {g.syndrome_name.replace("症候群", "")} ›
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          <Row gutter={[16, 16]} align="stretch">
            <Col xs={24} lg={14}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                title={
                  <SectionTitle icon={<LineChartOutlined />} tone="blue">
                    {showAllTrends
                      ? "近三月哨点用药走势与下月预测"
                      : `${focusedSyndrome?.syndrome_name || "哨点用药"}近三月走势与下月预测`}
                  </SectionTitle>
                }
                extra={
                  <Flex align="center" gap={8}>
                    <Button
                      type="link"
                      size="small"
                      style={{ paddingInline: 2 }}
                      onClick={() => setShowAllTrends((v) => !v)}
                    >
                      {showAllTrends ? "仅看当前选中" : "五类对比"}
                    </Button>
                    <Text type="secondary" style={{ fontSize: 12 }}>虚线为 {data?.next_month} 推演</Text>
                  </Flex>
                }
              >
                <MultiLineTrendChart
                  data={trendChartData}
                  height={250}
                  series={focusedTrendSeries}
                />
              </Card>
            </Col>

            <Col xs={24} lg={10}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                title={
                  <SectionTitle icon={<EnvironmentOutlined />} tone="amber">
                    {`${focusedSyndrome?.syndrome_name?.replace("症候群", "") || "发热呼吸道"}区域分化（按${data?.region_level || "区域"}）`}
                  </SectionTitle>
                }
                extra={
                  <Flex align="center" gap={6}>
                    <Button type="link" style={{ paddingInline: 2 }} onClick={() => setSelectedSyndromeCode(effectiveFocusCode)}>
                      下级明细 ›
                    </Button>
                    <Button type="link" style={{ paddingInline: 2 }} onClick={() => onSwitchTab?.("detail")}>
                      全部 ›
                    </Button>
                  </Flex>
                }
              >
                <Table
                  size="middle"
                  rowKey="region_id"
                  columns={regionColumns}
                  dataSource={focusedByRegion}
                  pagination={false}
                />
              </Card>
            </Col>
          </Row>
        </>
      )}

      {activeTab === "detail" && (
        <>
          {detailSubView === "drivers" && (
            <Card className="wb-query-card">
              <div className="wb-query-grid">
                <div className="wb-query-fields">
                  <div className="wb-query-item">
                    <span className="wb-query-label">适应症类别</span>
                    <Select
                      style={{ width: 164 }}
                      value={driverGroupFilter}
                      onChange={setDriverGroupFilter}
                      options={DRIVER_GROUP_FILTERS.map((opt) => ({ value: opt.key, label: opt.label }))}
                    />
                  </div>
                  <div className="wb-query-item">
                    <span className="wb-query-label">关键词</span>
                    <Input
                      allowClear
                      prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                      placeholder="药名 / 规格 / 适应症类别"
                      style={{ width: 230 }}
                      value={driverQuery}
                      onChange={(e) => setDriverQuery(e.target.value)}
                    />
                  </div>
                </div>
                <Button
                  onClick={() => {
                    setDriverGroupFilter("all");
                    setDriverQuery("");
                  }}
                >
                  重置
                </Button>
              </div>
            </Card>
          )}

          <Card loading={loading}>
            <div className="wb-table-toolbar">
              <Radio.Group
                optionType="button"
                buttonStyle="outline"
                value={detailSubView}
                onChange={(e) => setDetailSubView(e.target.value)}
                options={[
                  { value: "syndromes", label: `症候群预警总表 (${syndromes.length})` },
                  { value: "drivers", label: `适应症驱动品规 (${drivers.length})` },
                  { value: "diagnosis", label: `基层诊断核验 (${indicationGroups.length})` },
                ]}
              />
              <Text type="secondary" style={{ fontSize: 13 }}>
                {detailSubView === "syndromes"
                  ? "点击任意症候群行查看分院明细与处置建议"
                  : detailSubView === "drivers"
                    ? `共 ${filteredDrivers.length} 项 · 点击蓝色药名查看单品整体数据`
                    : "对症用药异动为主预警 · 处方诊断作辅助交叉核验"}
              </Text>
            </div>

            {detailSubView === "syndromes" && (
              <Table
                size="middle"
                rowKey="syndrome_code"
                columns={syndromeTableColumns}
                dataSource={syndromes}
                pagination={false}
                scroll={{ x: 960 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => setSelectedSyndromeCode(record.syndrome_code),
                })}
              />
            )}

            {detailSubView === "drivers" && (
              <Table
                size="middle"
                rowKey="std_drug_id"
                columns={driverTableColumns}
                dataSource={filteredDrivers}
                pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (t) => `共 ${t} 个品规` }}
                scroll={{ x: 820 }}
              />
            )}

            {detailSubView === "diagnosis" && (
              <Space orientation="vertical" size={14} style={{ width: "100%" }}>
                {diagCrosscheck && (
                  <div className="wb-method-strip">
                    <div>
                      <Text strong>{diagCrosscheck.methodology_title}</Text>
                      <div style={{ fontSize: 12.5, color: token.colorTextSecondary, marginTop: 2 }}>
                        {diagCrosscheck.methodology_note}
                      </div>
                    </div>
                    <Space size={16} className="tabular-nums">
                      <span>
                        基层偏离诊断 <strong style={{ color: token.colorWarning }}>{diagCrosscheck.grassroots_vague_pct}%</strong>
                      </span>
                      <span>
                        牵头院偏离诊断 <strong style={{ color: token.colorPrimary }}>{diagCrosscheck.lead_vague_pct}%</strong>
                      </span>
                    </Space>
                  </div>
                )}
                <Table
                  size="middle"
                  rowKey="group_code"
                  columns={diagCrosscheckColumns}
                  dataSource={diagCrosscheck?.by_group || []}
                  pagination={false}
                  scroll={{ x: 880 }}
                />
              </Space>
            )}
          </Card>
        </>
      )}

      {activeTab === "rules" && (
        <>
          <div className="wb-kpi-strip">
            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${ruleViewFilter === "all" ? "is-selected" : ""}`}
              onClick={() => setRuleViewFilter("all")}
            >
              <div className="wb-kpi-cell-head"><span>法定监测症候群</span><span className="wb-kpi-cell-action">全部 ›</span></div>
              <div className="wb-kpi-cell-val is-blue">
                <span>{monitoringRules.length || 5}</span>
                <span className="wb-kpi-cell-unit">类</span>
              </div>
              <div className="wb-kpi-cell-sub"><span>覆盖呼吸道、腹泻、出疹、出血、脑膜炎</span></div>
            </button>
            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${ruleViewFilter === "enabled" ? "is-selected" : ""}`}
              onClick={() => setRuleViewFilter("enabled")}
            >
              <div className="wb-kpi-cell-head"><span>当前监测运行中</span><span className="wb-kpi-cell-action">运行 ›</span></div>
              <div className="wb-kpi-cell-val">
                <span>{sm.enabled_count ?? monitoringRules.filter((r) => r.enabled).length}</span>
                <span className="wb-kpi-cell-unit">类</span>
              </div>
              <div className="wb-kpi-cell-sub"><span>已暂停 {sm.paused_count ?? monitoringRules.filter((r) => !r.enabled).length} 类 · 调整即刻生效</span></div>
            </button>
            <button
              type="button"
              className={`wb-kpi-cell is-clickable ${ruleViewFilter === "alerting" ? "is-selected" : ""}`}
              onClick={() => setRuleViewFilter("alerting")}
            >
              <div className="wb-kpi-cell-head"><span>当前触发预警</span><span className="wb-kpi-cell-action">预警 ›</span></div>
              <div className="wb-kpi-cell-val is-danger">
                <span>{(sm.red_count ?? 0) + (sm.amber_count ?? 0)}</span>
                <span className="wb-kpi-cell-unit">类</span>
              </div>
              <div className="wb-kpi-cell-sub"><span>红牌高预警 {sm.red_count ?? 0} · 橙牌关注 {sm.amber_count ?? 0}</span></div>
            </button>
            <button
              type="button"
              className="wb-kpi-cell is-clickable"
              onClick={() => {
                setDetailSubView("drivers");
                onSwitchTab?.("detail");
              }}
            >
              <div className="wb-kpi-cell-head"><span>纳入哨点药品</span><span className="wb-kpi-cell-action">品规 ›</span></div>
              <div className="wb-kpi-cell-val">
                <span>{sm.sentinel_drug_count ?? 0}</span>
                <span className="wb-kpi-cell-unit">种</span>
              </div>
              <div className="wb-kpi-cell-sub"><span>修改阈值与哨点药同步联动智能体研判</span></div>
            </button>
          </div>

          <Card loading={loading}>
            <div className="wb-table-toolbar">
              <div>
                <Text strong style={{ fontSize: 15 }}>湖北省五大症候群预警监测规则配置</Text>
                <Text type="secondary" style={{ fontSize: 12.5, marginLeft: 12 }}>
                  调整阈值或启停监测后，分析图与分院预警即时重算
                </Text>
              </div>
              {canManageRules && (
                <Popconfirm
                  title="恢复省级默认监测规则？"
                  description="将把 5 类症候群的红/橙阈值、哨点药品与启用状态恢复为省级默认基线（红 ≥35%/30%、橙 ≥18%/15%）。"
                  okText="确认恢复"
                  cancelText="取消"
                  onConfirm={() => onResetRules?.()}
                >
                  <Button
                    icon={<ReloadOutlined />}
                    loading={mutatingRuleCode === "__reset__"}
                  >
                    恢复默认规则
                  </Button>
                </Popconfirm>
              )}
            </div>
            <Table
              size="middle"
              rowKey="syndrome_code"
              columns={ruleColumns}
              dataSource={filteredMonitoringRules}
              pagination={false}
              scroll={{ x: 880 }}
            />
          </Card>
        </>
      )}
        </Space>
      </div>

      {selectedSyndrome && !selectedDrugId && (
        <>
          <SubPageHeader
            breadcrumbs={[
              { label: "五大症候群预警", onClick: () => setSelectedSyndromeCode("") },
              { label: syndromeTabLabel, onClick: () => setSelectedSyndromeCode("") },
              { label: `${selectedSyndrome.syndrome_name} 监测预警明细` },
            ]}
            title={`${selectedSyndrome.syndrome_name} · 监测预警明细`}
            tags={
              <Space size={6} wrap>
                <Tag color={SYNDROME_COLORS[selectedSyndrome.alert_level] || "default"} style={{ margin: 0 }}>
                  {selectedSyndrome.alert_label}
                </Tag>
                {selectedSyndrome.rule && (
                  <Tag style={{ margin: 0 }} className="tabular-nums">
                    阈值：红 ≥{selectedSyndrome.rule.red_yoy_pct}%/{selectedSyndrome.rule.red_mom_pct}% · 橙 ≥{selectedSyndrome.rule.amber_yoy_pct}%/{selectedSyndrome.rule.amber_mom_pct}%
                  </Tag>
                )}
              </Space>
            }
            onBack={() => setSelectedSyndromeCode("")}
            extra={
              <Space size={8}>
                {canManageRules && selectedSyndrome.rule && (
                  <Button
                    icon={<SettingOutlined />}
                    onClick={() => handleOpenRuleModal(selectedSyndrome.rule)}
                  >
                    调整预警阈值
                  </Button>
                )}
                {onAskReport && (
                  <Button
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
            }
          />

          <Space orientation="vertical" size={16} style={{ width: "100%" }}>
            {/* 顶部紧凑指标条 */}
            <div className="wb-kpi-strip">
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>当月哨点用药总量</span></div>
                <div className="wb-kpi-cell-val is-blue">
                  <span>{selectedSyndrome.current_qty}</span>
                  <span className="wb-kpi-cell-unit">盒/瓶</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>{data?.scope_name} · {data?.month}</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>同比增速</span></div>
                <div
                  className={`wb-kpi-cell-val ${
                    selectedSyndrome.alert_level === "red"
                      ? "is-danger"
                      : selectedSyndrome.alert_level === "amber"
                        ? "is-warning"
                        : ""
                  }`}
                >
                  <span>{fmtSignedPct(selectedSyndrome.yoy_pct)}</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>较去年同期哨点对症用药变化</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>环比增速</span></div>
                <div className="wb-kpi-cell-val">
                  <span>{fmtSignedPct(selectedSyndrome.mom_pct)}</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>较上月哨点用药变化</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>{data?.next_month || "下月"}需求预测</span></div>
                <div className="wb-kpi-cell-val">
                  <span>{selectedSyndrome.next_month_forecast_qty}</span>
                  <span className="wb-kpi-cell-unit">盒/瓶</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>供医共体提前备药参考</span></div>
              </div>
            </div>

            {/* 第一主体（核心置顶）：重点哨点与驱动药品异动明细 */}
            <Card
              title={`重点监测哨点与驱动药品用药明细（${matchedDrivers.length} 个异动品规）`}
              extra={<Text type="secondary" style={{ fontSize: 12.5 }}>对症用药为主 · 点击蓝色药名查看单品整体数据</Text>}
            >
              <Flex align="center" gap={6} wrap="wrap" style={{ marginBottom: 12 }}>
                <Text type="secondary" style={{ fontSize: 12.5 }}>监测哨点药品：</Text>
                {(selectedSyndrome.sentinel_drugs || []).map((drugName) => (
                  <Tag key={drugName} color="blue" style={{ marginInlineEnd: 0 }}>
                    {drugName}
                  </Tag>
                ))}
              </Flex>
              <Table
                size="middle"
                rowKey="std_drug_id"
                columns={driverTableColumns}
                dataSource={matchedDrivers}
                pagination={false}
                scroll={{ x: 760 }}
                locale={{ emptyText: "本期该症候群下暂无显著同比飙升品规，哨点用药整体平稳" }}
              />
            </Card>

            {/* 第二主体：趋势图 + 分院明细左右并排 */}
            <Row gutter={[16, 16]}>
              {(selectedSyndrome.monthly_series || []).length > 0 && (
                <Col xs={24} lg={10}>
                  <Card title="近三月该症候群哨点用药趋势" style={{ height: "100%" }}>
                    <MultiLineTrendChart
                      height={220}
                      data={[
                        ...(selectedSyndrome.monthly_series || []).map((pt) => ({ label: pt.month, qty: pt.qty })),
                        ...(data?.next_month ? [{ label: data.next_month, qty: selectedSyndrome.next_month_forecast_qty, _forecast: true }] : []),
                      ]}
                      series={[
                        {
                          key: "qty",
                          label: selectedSyndrome.syndrome_name,
                          color: selectedSyndrome.alert_level === "red" ? "#dc2626" : selectedSyndrome.alert_level === "amber" ? "#fa8c16" : "#1677ff",
                          area: true,
                        },
                      ]}
                    />
                  </Card>
                </Col>
              )}
              <Col xs={24} lg={(selectedSyndrome.monthly_series || []).length > 0 ? 14 : 24}>
                <Card title={`辖区各医疗机构分院哨点用药明细（${(selectedSyndrome.by_hospital || []).length} 家）`} style={{ height: "100%" }}>
                  <Table
                    size="middle"
                    rowKey="std_org_id"
                    columns={synHospitalColumns}
                    dataSource={selectedSyndrome.by_hospital || []}
                    pagination={false}
                    scroll={{ x: 560 }}
                  />
                </Card>
              </Col>
            </Row>

            {/* 第三主体（底部辅助）：流行信号研判、基层诊断核验与预警处置建议 */}
            <Card size="small" title="流行信号研判、基层诊断核验与处置建议">
              <Descriptions size="small" column={1} bordered>
                <Descriptions.Item label="流行信号研判">{selectedSyndrome.clinical_signal}</Descriptions.Item>
                {selectedSyndrome.diagnosis_insight?.note && (
                  <Descriptions.Item label="基层诊断交叉核验（辅助）">{selectedSyndrome.diagnosis_insight.note}</Descriptions.Item>
                )}
                {selectedSyndrome.response_advice && (
                  <Descriptions.Item label="预警处置建议">{selectedSyndrome.response_advice}</Descriptions.Item>
                )}
              </Descriptions>
            </Card>
          </Space>
        </>
      )}

      {selectedDrugId && (
        <SyndromeDrugDetailPage
          drugId={selectedDrugId}
          scope={scope || data?.scope || "hubei"}
          month={month || data?.month || ""}
          parentTabLabel={syndromeTabLabel}
          parentSyndrome={selectedSyndrome}
          onBack={() => setSelectedDrugId("")}
          onBackRoot={() => {
            setSelectedDrugId("");
            setSelectedSyndromeCode("");
          }}
          onOpenMonograph={onOpenMonograph}
        />
      )}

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
                  <Tag color={SYNDROME_COLORS[editingSyndrome.alert_level] || "default"} style={{ marginInlineEnd: 0 }}>
                    {editingSyndrome.alert_label}
                  </Tag>
                  <Text type="secondary" style={{ fontSize: 12 }}>→ 调整后</Text>
                  <Tag color={SYNDROME_COLORS[livePreviewAlert.level] || "default"} style={{ marginInlineEnd: 0 }}>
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
    </>
  );
}

/**
 * 卫健委数据台账 · 2.3.3 国家基本药物配备使用情况分析（页头双页签：可视化分析 / 达标考核明细）
 */
export function EssentialDrugPanel({ data, loading, activeTab = "analysis", onSwitchTab, onOpenMonograph }) {
  const { token } = theme.useToken();
  const [selectedHospital, setSelectedHospital] = useState(null);
  const [hospDrugFilter, setHospDrugFilter] = useState("all");
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [detailSubView, setDetailSubView] = useState("hospitals");
  const [hospSortMode, setHospSortMode] = useState("default");
  const [nonEssQuery, setNonEssQuery] = useState("");

  useSubPageReset(() => {
    setSelectedHospital(null);
    setSelectedCategory(null);
  });
  const sm = data?.summary || {};
  const byHospital = data?.by_hospital || [];
  const sortedByHospital = useMemo(() => {
    if (hospSortMode === "equip") {
      return [...byHospital].sort((a, b) => (a.equipping_rate_pct ?? 0) - (b.equipping_rate_pct ?? 0));
    }
    if (hospSortMode === "pres") {
      return [...byHospital].sort((a, b) => (b.pres_share_pct ?? 0) - (a.pres_share_pct ?? 0));
    }
    return byHospital;
  }, [byHospital, hospSortMode]);
  const byCategory = data?.by_category || [];
  const nonEssTop = data?.non_essential_top_drugs || [];
  const trend = data?.monthly_trend || [];

  const amountSegments = useMemo(() => {
    const essAmt = Math.round(Number(sm.essential_amount || 0));
    const totalAmt = Math.round(Number(sm.total_amount || 0));
    const nonEssAmt = Math.max(0, totalAmt - essAmt);
    return [
      { key: "ess_amt", label: "国家基药", value: essAmt, unit: "元", color: "#52c41a" },
      { key: "non_amt", label: "非基本药物", value: nonEssAmt, unit: "元", color: "#fa8c16" },
    ];
  }, [sm.essential_amount, sm.total_amount]);

  const qtySegments = useMemo(() => {
    const qtyShare = Number(sm.qty_share_pct ?? 0);
    const nonQtyShare = Math.max(0, Math.round((100 - qtyShare) * 10) / 10);
    return [
      { key: "ess_qty", label: "基药数量", value: qtyShare, unit: "%", color: "#1677ff" },
      { key: "non_qty", label: "非基药数量", value: nonQtyShare, unit: "%", color: "#bfbfbf" },
    ];
  }, [sm.qty_share_pct]);

  const filteredNonEss = useMemo(() => {
    const q = nonEssQuery.trim().toLowerCase();
    if (!q) return nonEssTop;
    return nonEssTop.filter((d) =>
      `${d.common_name || ""} ${d.spec || ""} ${d.category_l1 || ""}`.toLowerCase().includes(q)
    );
  }, [nonEssTop, nonEssQuery]);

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
        <Tag color={v ? "success" : "default"} style={{ marginInlineEnd: 0 }}>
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
      width: 204,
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
      width: 142,
      align: "right",
      render: (_, h) => {
        const ok = h.equipping_rate_pct >= h.target_equipping_pct;
        return (
          <span className="tabular-nums" style={{ whiteSpace: "nowrap" }}>
            <Text strong style={{ color: ok ? token.colorSuccess : token.colorWarning }}>{h.equipping_rate_pct}%</Text>
            <Text type="secondary" style={{ fontSize: 11 }}> / ≥{h.target_equipping_pct}%</Text>
          </span>
        );
      },
    },
    {
      title: "数量占比 / 目标",
      key: "qty",
      width: 142,
      align: "right",
      render: (_, h) => {
        const ok = h.qty_share_pct >= h.target_usage_pct;
        return (
          <span className="tabular-nums" style={{ whiteSpace: "nowrap" }}>
            <Text strong style={{ color: ok ? token.colorSuccess : token.colorError }}>{h.qty_share_pct}%</Text>
            <Text type="secondary" style={{ fontSize: 11 }}> / ≥{h.target_usage_pct}%</Text>
          </span>
        );
      },
    },
    {
      title: "处方占比",
      dataIndex: "pres_share_pct",
      key: "pres",
      width: 80,
      align: "right",
      render: (v) => <span className="tabular-nums" style={{ whiteSpace: "nowrap" }}>{v}%</span>,
    },
    {
      title: "金额占比",
      dataIndex: "amount_share_pct",
      key: "amt",
      width: 80,
      align: "right",
      render: (v) => <span className="tabular-nums" style={{ whiteSpace: "nowrap" }}>{v}%</span>,
    },
    {
      title: "达标状态",
      dataIndex: "compliance_status",
      key: "status",
      width: 82,
      align: "center",
      render: (v) => (
        <Tag color={v === "达标" ? "success" : "warning"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "",
      key: "detail",
      width: 54,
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

  const essentialTabLabel = activeTab === "detail" ? "达标考核明细" : "可视化分析";

  return (
    <>
      <div style={{ display: selectedHospital ? "none" : undefined }}>
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          {activeTab === "analysis" ? (
        <>
          <div className="wb-kpi-strip">
            <button
              type="button"
              className="wb-kpi-cell is-clickable"
              onClick={() => {
                setHospSortMode("equip");
                setDetailSubView("hospitals");
                onSwitchTab?.("detail");
              }}
            >
              <div className="wb-kpi-cell-head"><span>基药目录配备率</span><span className="wb-kpi-cell-action">分院 ›</span></div>
              <div className="wb-kpi-cell-val is-blue">
                <span>{sm.equipping_rate_pct ?? 0}</span>
                <span className="wb-kpi-cell-unit">%</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>基药 {sm.essential_catalog_count ?? 0} / {sm.total_catalog_count ?? 0} 品规（2018版）</span>
              </div>
            </button>

            <button
              type="button"
              className="wb-kpi-cell is-clickable"
              onClick={() => {
                setHospSortMode("pres");
                setDetailSubView("hospitals");
                onSwitchTab?.("detail");
              }}
            >
              <div className="wb-kpi-cell-head"><span>基药处方量占比</span><span className="wb-kpi-cell-action">处方 ›</span></div>
              <div className="wb-kpi-cell-val">
                <span>{sm.pres_share_pct ?? 0}</span>
                <span className="wb-kpi-cell-unit">%</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>门急诊含基药处方比例</span>
              </div>
            </button>

            <button
              type="button"
              className="wb-kpi-cell is-clickable"
              onClick={() => {
                setDetailSubView("categories");
                onSwitchTab?.("detail");
              }}
            >
              <div className="wb-kpi-cell-head"><span>基药数量占比</span><span className="wb-kpi-cell-action">大类 ›</span></div>
              <div className="wb-kpi-cell-val">
                <span>{sm.qty_share_pct ?? 0}</span>
                <span className="wb-kpi-cell-unit">%</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>达标医疗机构 {sm.compliant_hospitals ?? 0} / {sm.total_hospitals ?? 0} 家</span>
              </div>
            </button>

            <button
              type="button"
              className="wb-kpi-cell is-clickable"
              onClick={() => {
                setDetailSubView("non_essential");
                onSwitchTab?.("detail");
              }}
            >
              <div className="wb-kpi-cell-head"><span>基药金额占比</span><span className="wb-kpi-cell-action">非基药 ›</span></div>
              <div className="wb-kpi-cell-val">
                <span>{sm.amount_share_pct ?? 0}</span>
                <span className="wb-kpi-cell-unit">%</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>基药金额 ¥{Number(sm.essential_amount ?? 0).toLocaleString()}</span>
              </div>
            </button>
          </div>

          <Row gutter={[16, 16]} align="stretch">
            <Col xs={24} lg={14}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                title={<SectionTitle icon={<LineChartOutlined />} tone="green">近三月基药使用占比走势</SectionTitle>}
              >
                <MultiLineTrendChart
                  data={trendChartData}
                  height={245}
                  yMaxOverride={100}
                  valueFormatter={(v) => `${v}%`}
                  series={[
                    { key: "qty_share_pct", label: "数量占比", color: "#1677ff", area: true },
                    { key: "amount_share_pct", label: "金额占比", color: "#52c41a" },
                  ]}
                />
              </Card>
            </Col>

            <Col xs={24} lg={10}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                title={<SectionTitle icon={<PieChartOutlined />} tone="purple">基药与非基药结构</SectionTitle>}
                extra={<Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>总额 ¥{Number(sm.total_amount ?? 0).toLocaleString()}</Text>}
              >
                <Space orientation="vertical" size={18} style={{ width: "100%" }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8 }}>采购使用金额结构</div>
                    <StackedCompositionBar segments={amountSegments} totalLabel="基药与非基药金额结构" />
                  </div>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8 }}>发药数量占比结构</div>
                    <StackedCompositionBar segments={qtySegments} totalLabel="基药与非基药发药量结构" />
                  </div>
                </Space>
              </Card>
            </Col>
          </Row>

          <Row gutter={[16, 16]} align="stretch">
            <Col xs={24} lg={12}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                title={<SectionTitle icon={<AppstoreOutlined />} tone="amber">按药理大类基药使用占比</SectionTitle>}
                extra={
                  <Button
                    type="link"
                    style={{ paddingInline: 2 }}
                    onClick={() => {
                      setDetailSubView("categories");
                      onSwitchTab?.("detail");
                    }}
                  >
                    查看明细 ›
                  </Button>
                }
              >
                <Table
                  size="small"
                  rowKey="category_l1"
                  columns={catEssTableColumns}
                  dataSource={byCategory}
                  pagination={false}
                  rowClassName={() => "ds-table-row-clickable"}
                  onRow={(record) => ({
                    onClick: () => setSelectedCategory(record),
                  })}
                />
              </Card>
            </Col>

            <Col xs={24} lg={12}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                title={<SectionTitle icon={<MedicineBoxOutlined />} tone="blue">高金额非基药 Top 5</SectionTitle>}
                extra={
                  <Button
                    type="link"
                    style={{ paddingInline: 2 }}
                    onClick={() => {
                      setDetailSubView("non_essential");
                      onSwitchTab?.("detail");
                    }}
                  >
                    查看全部 ›
                  </Button>
                }
              >
                <Table
                  size="small"
                  rowKey="std_drug_id"
                  columns={nonEssColumns}
                  dataSource={nonEssTop.slice(0, 5)}
                  pagination={false}
                />
              </Card>
            </Col>
          </Row>
        </>
      ) : (
        <>
          {detailSubView === "non_essential" && (
            <Card className="wb-query-card">
              <div className="wb-query-grid">
                <div className="wb-query-fields">
                  <div className="wb-query-item">
                    <span className="wb-query-label">关键词</span>
                    <Input
                      allowClear
                      prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                      placeholder="药名 / 规格 / 药理大类"
                      style={{ width: 240 }}
                      value={nonEssQuery}
                      onChange={(e) => setNonEssQuery(e.target.value)}
                    />
                  </div>
                </div>
                <Button onClick={() => setNonEssQuery("")}>重置</Button>
              </div>
            </Card>
          )}

          <Card loading={loading}>
            <div className="wb-table-toolbar">
              <Radio.Group
                optionType="button"
                buttonStyle="outline"
                value={detailSubView}
                onChange={(e) => setDetailSubView(e.target.value)}
                options={[
                  { value: "hospitals", label: `各级机构达标考核 (${byHospital.length})` },
                  { value: "categories", label: `按药理大类统计 (${byCategory.length})` },
                  { value: "non_essential", label: `高金额非基药清单 (${nonEssTop.length})` },
                ]}
              />
              <Text type="secondary" style={{ fontSize: 13 }}>
                {detailSubView === "hospitals"
                  ? "点击任意医院行查看基药与非基药目录明细"
                  : detailSubView === "categories"
                    ? "点击任意药理大类查看可替代非基药明细"
                    : `共 ${filteredNonEss.length} 项 · 点击蓝色药名查看药品说明书`}
              </Text>
            </div>

            {detailSubView === "hospitals" && (
              <Table
                size="middle"
                rowKey="std_org_id"
                columns={hospEssTableColumns}
                dataSource={sortedByHospital}
                pagination={false}
                scroll={{ x: 880 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => {
                    setSelectedHospital(record);
                    setHospDrugFilter("all");
                  },
                })}
              />
            )}

            {detailSubView === "categories" && (
              <Table
                size="middle"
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
            )}

            {detailSubView === "non_essential" && (
              <Table
                size="middle"
                rowKey="std_drug_id"
                columns={nonEssColumns}
                dataSource={filteredNonEss}
                pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (t) => `共 ${t} 项非基药` }}
                scroll={{ x: 680 }}
              />
            )}
          </Card>
        </>
      )}
        </Space>
      </div>

      {selectedHospital && (
        <>
          <SubPageHeader
            breadcrumbs={[
              { label: "基本药物分析", onClick: () => setSelectedHospital(null) },
              { label: essentialTabLabel, onClick: () => setSelectedHospital(null) },
              { label: `${selectedHospital.hospital} 基药明细` },
            ]}
            title={`医院基药配备与使用明细 · ${selectedHospital.hospital}`}
            tags={
              <Space size={6}>
                <Tag style={{ margin: 0 }}>{selectedHospital.hosp_level}</Tag>
                <Tag color={selectedHospital.compliance_status === "达标" ? "success" : "warning"} style={{ margin: 0 }}>
                  考核{selectedHospital.compliance_status}
                </Tag>
              </Space>
            }
            onBack={() => setSelectedHospital(null)}
          />

          <Space orientation="vertical" size={16} style={{ width: "100%" }}>
            <div className="wb-kpi-strip">
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>基药目录配备率</span></div>
                <div className="wb-kpi-cell-val is-blue">
                  <span>{selectedHospital.equipping_rate_pct}</span>
                  <span className="wb-kpi-cell-unit">%</span>
                </div>
                <div className="wb-kpi-cell-sub">
                  <span>考核目标 ≥{selectedHospital.target_equipping_pct}% · {selectedHospital.ygt_name}</span>
                </div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>基药数量占比</span></div>
                <div className={`wb-kpi-cell-val ${selectedHospital.qty_share_pct >= selectedHospital.target_usage_pct ? "is-success" : "is-danger"}`}>
                  <span>{selectedHospital.qty_share_pct}</span>
                  <span className="wb-kpi-cell-unit">%</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>考核目标 ≥{selectedHospital.target_usage_pct}%</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>基药处方占比</span></div>
                <div className="wb-kpi-cell-val">
                  <span>{selectedHospital.pres_share_pct}</span>
                  <span className="wb-kpi-cell-unit">%</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>当月含基药门急诊处方占比</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>基药金额占比</span></div>
                <div className="wb-kpi-cell-val">
                  <span>{selectedHospital.amount_share_pct}</span>
                  <span className="wb-kpi-cell-unit">%</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>按《国家基本药物目录（2018年版）》口径</span></div>
              </div>
            </div>

            <Card>
              <div className="wb-table-toolbar">
                <Radio.Group
                  optionType="button"
                  buttonStyle="outline"
                  value={hospDrugFilter}
                  onChange={(e) => setHospDrugFilter(e.target.value)}
                  options={[
                    { value: "all", label: `全部品规 (${(selectedHospital.drugs || []).length})` },
                    { value: "essential", label: `国家基药 (${(selectedHospital.drugs || []).filter((d) => d.is_essential_drug).length})` },
                    { value: "non_essential", label: `非基药 (${(selectedHospital.drugs || []).filter((d) => !d.is_essential_drug).length})` },
                  ]}
                />
                <Text type="secondary" style={{ fontSize: 13 }}>
                  点击蓝色药名可查看完整药品说明书
                </Text>
              </div>

              <Table
                size="middle"
                rowKey="std_drug_id"
                columns={hospDrugColumns}
                dataSource={hospDrawerDrugs}
                pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (t) => `共 ${t} 个品规` }}
                scroll={{ x: 760 }}
              />
            </Card>
          </Space>
        </>
      )}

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
    </>
  );
}
