import React, { useMemo, useState } from "react";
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
  Modal,
  Progress,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Typography,
  theme,
} from "antd";
import {
  AlertOutlined,
  AuditOutlined,
  CheckCircleOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  MedicineBoxOutlined,
  PlusOutlined,
  RadarChartOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
} from "@ant-design/icons";

const { Text } = Typography;

const SEVERITY_COLORS = {
  禁用: "error",
  重度: "volcano",
  警示: "warning",
};

const ISSUE_COLORS = {
  假医保码占位: "error",
  规格书写不规范: "warning",
  商品名混填: "processing",
  缺失警示标注: "purple",
  重复建档: "volcano",
  正常映射: "success",
};

const SYNDROME_COLORS = {
  red: "error",
  amber: "warning",
  normal: "success",
  drop: "default",
};

function fmtSignedPct(val) {
  if (val == null || Number.isNaN(Number(val))) return "—";
  const num = Number(val);
  return `${num > 0 ? "+" : ""}${num.toFixed(1)}%`;
}

/**
 * 卫健委数据台账 · 1.1 数据治理（AI 数智人知识库清洗标注医疗机构药品目录）
 */
export function CatalogGovernancePanel({ data, loading, onOpenMonograph }) {
  const { token } = theme.useToken();
  const [issueFilter, setIssueFilter] = useState("issues_only");
  const [query, setQuery] = useState("");
  const [selectedOrg, setSelectedOrg] = useState(null);
  const [orgDrawerFilter, setOrgDrawerFilter] = useState("all");

  const sm = data?.summary || {};
  const byOrg = data?.by_org || [];
  const items = data?.items || [];

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((r) => {
      if (issueFilter === "issues_only" && r.issue_type === "正常映射") return false;
      if (issueFilter === "待人工复核" && r.governance_status !== "待人工复核") return false;
      if (!["all", "issues_only", "待人工复核"].includes(issueFilter) && r.issue_type !== issueFilter) return false;
      if (q) {
        const hay = `${r.hospital} ${r.raw_drug_name} ${r.std_common_name} ${r.raw_medicare_code} ${r.std_medicare_code} ${r.issue_type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, issueFilter, query]);

  const orgDrawerItems = useMemo(() => {
    if (!selectedOrg) return [];
    return items.filter((r) => {
      if (r.std_org_id !== selectedOrg.std_org_id && r.hospital !== selectedOrg.hospital) return false;
      if (orgDrawerFilter === "issues_only" && r.issue_type === "正常映射") return false;
      if (orgDrawerFilter === "待人工复核" && r.governance_status !== "待人工复核") return false;
      return true;
    });
  }, [items, selectedOrg, orgDrawerFilter]);

  if (!data && !loading) {
    return <Empty description="暂无药品目录数据治理记录" />;
  }

  const orgColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 230,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.hospital}>{r.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>
            {r.hosp_level} · {r.ygt_name}
          </div>
        </div>
      ),
    },
    {
      title: "纳入目录",
      dataIndex: "total",
      key: "total",
      width: 88,
      align: "right",
      render: (v) => <span className="tabular-nums">{v} 条</span>,
    },
    {
      title: "检出异常",
      dataIndex: "issues",
      key: "issues",
      width: 88,
      align: "right",
      render: (v) => (
        <span className="tabular-nums" style={{ color: v > 0 ? token.colorWarning : token.colorTextTertiary, fontWeight: 600 }}>
          {v} 条
        </span>
      ),
    },
    {
      title: "已完成清洗标注",
      dataIndex: "cleaned",
      key: "cleaned",
      width: 116,
      align: "right",
      render: (v) => <span className="tabular-nums">{v} 条</span>,
    },
    {
      title: "待人工复核",
      dataIndex: "pending_review",
      key: "pending_review",
      width: 98,
      align: "right",
      render: (v) => (
        <span className="tabular-nums" style={{ color: v > 0 ? token.colorError : token.colorSuccess, fontWeight: v > 0 ? 600 : 400 }}>
          {v} 条
        </span>
      ),
    },
    {
      title: "清洗标注率",
      dataIndex: "clean_rate_pct",
      key: "clean_rate_pct",
      width: 175,
      render: (v) => (
        <Flex align="center" gap={8}>
          <Progress
            percent={Math.min(100, v)}
            showInfo={false}
            size="small"
            style={{ flex: 1, marginBottom: 0 }}
            strokeColor={v >= 95 ? token.colorSuccess : v >= 85 ? token.colorPrimary : token.colorWarning}
          />
          <Text strong className="tabular-nums" style={{ width: 46, textAlign: "right", fontSize: 12 }}>
            {v}%
          </Text>
        </Flex>
      ),
    },
    {
      title: "",
      key: "detail",
      width: 72,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const recordColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 224,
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
      width: 220,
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
      width: 245,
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
      title: "异常类型",
      dataIndex: "issue_type",
      key: "issue_type",
      width: 116,
      render: (v) => (
        <Tag color={ISSUE_COLORS[v] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "自动标注标签",
      key: "tags",
      width: 192,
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
      title: "治理状态",
      dataIndex: "governance_status",
      key: "governance_status",
      width: 98,
      render: (v) => (
        <Tag color={v === "已清洗标注" ? "success" : "warning"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "清洗标注说明",
      dataIndex: "cleaned_summary",
      key: "cleaned_summary",
      width: 240,
      ellipsis: true,
    },
  ];

  const drawerRecordColumns = recordColumns.filter((c) => c.key !== "hospital");

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      <Row gutter={[14, 14]}>
        <Col xs={24} sm={12} lg={6}>
          <Card
            className={`dsh-kpi-card dsh-kpi-card--blue is-clickable ${issueFilter === "all" ? "is-selected" : ""}`}
            size="small"
            loading={loading}
            onClick={() => setIssueFilter("all")}
          >
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="纳入治理药品目录" value={sm.total_records ?? 0} suffix="条" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <DatabaseOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>基药标注 {sm.essential_annotated ?? 0} · 冷链 {sm.cold_chain_annotated ?? 0}</span>
              <span className="dsh-kpi-drill-hint">查看全部</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card
            className={`dsh-kpi-card is-clickable ${issueFilter === "issues_only" ? "is-selected" : ""}`}
            size="small"
            loading={loading}
            onClick={() => setIssueFilter("issues_only")}
          >
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="检出异常脏数据" value={sm.issue_records ?? 0} suffix="条" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AlertOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>覆盖假医保码、规格不规范、俗称</span>
              <span className="dsh-kpi-drill-hint">筛选异常</span>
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
          <Card
            className={`dsh-kpi-card dsh-kpi-card--danger is-clickable ${issueFilter === "待人工复核" ? "is-selected" : ""}`}
            size="small"
            loading={loading}
            onClick={() => setIssueFilter("待人工复核")}
          >
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="待人工复核" value={sm.pending_review ?? 0} suffix="条" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AuditOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>建议各院药剂科核对后落库</span>
              <span className="dsh-kpi-drill-hint">筛选复核</span>
            </div>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title={`医疗机构目录数据治理进度（${data?.scope_name || ""} · 点击医院查看目录明细）`}
      >
        <Table
          size="small"
          rowKey="std_org_id"
          columns={orgColumns}
          dataSource={byOrg}
          loading={loading}
          pagination={false}
          scroll={{ x: 860 }}
          rowClassName={() => "ds-table-row-clickable"}
          onRow={(record) => ({
            onClick: () => {
              setSelectedOrg(record);
              setOrgDrawerFilter("all");
            },
          })}
        />
      </Card>

      <Card
        size="small"
        title={`HIS 原始目录 vs AI 数字人知识库清洗标注对照（${filteredItems.length} 条）`}
        extra={
          <Flex gap={8} wrap="wrap" align="center">
            <Select
              size="small"
              style={{ width: 145 }}
              value={issueFilter}
              onChange={setIssueFilter}
              options={[
                { value: "issues_only", label: "仅看异常项" },
                { value: "all", label: "全部目录" },
                { value: "待人工复核", label: "待人工复核" },
                { value: "假医保码占位", label: "假医保码占位" },
                { value: "规格书写不规范", label: "规格书写不规范" },
                { value: "商品名混填", label: "商品名混填" },
                { value: "缺失警示标注", label: "缺失警示标注" },
                { value: "重复建档", label: "重复建档" },
              ]}
            />
            <Input
              size="small"
              allowClear
              prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
              placeholder="搜医院 / 原名 / 医保码"
              style={{ width: 205 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </Flex>
        }
      >
        <Table
          size="small"
          rowKey="id"
          columns={recordColumns}
          dataSource={filteredItems}
          loading={loading}
          pagination={{ pageSize: 8, hideOnSinglePage: true }}
          scroll={{ x: 1335 }}
        />
      </Card>

      <Drawer
        title={selectedOrg ? `医院目录治理明细 · ${selectedOrg.hospital}` : "医院目录治理明细"}
        open={Boolean(selectedOrg)}
        onClose={() => setSelectedOrg(null)}
        styles={{ wrapper: { width: 860 } }}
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
              <Text type="secondary" style={{ fontSize: 12 }}>点击蓝色标准药名可查看完整药品说明书</Text>
            </Flex>

            <Table
              size="small"
              rowKey="id"
              columns={drawerRecordColumns}
              dataSource={orgDrawerItems}
              pagination={{ pageSize: 8, hideOnSinglePage: true }}
              scroll={{ x: 1020 }}
            />
          </Space>
        )}
      </Drawer>
    </Space>
  );
}

/**
 * 卫健委数据台账 · 2.1 + 2.2 处方双轨抽查与省级自定义审核规则库（方案 A：支持现场启停与新增规则实时生效）
 */
export function PrescriptionAuditRulesPanel({
  data,
  loading,
  mutatingRuleId = "",
  canManageRules = true,
  onToggleRule,
  onCreateRule,
  onOpenMonograph,
}) {
  const { token } = theme.useToken();
  const [modalOpen, setModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [trackFilter, setTrackFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedRule, setSelectedRule] = useState(null);
  const [selectedGap, setSelectedGap] = useState(null);
  const [selectedFlagged, setSelectedFlagged] = useState(null);
  const [form] = Form.useForm();

  const sm = data?.summary || {};
  const rules = data?.provincial_rules || [];
  const gaps = data?.grassroots_rule_gaps || [];
  const flagged = data?.flagged_prescriptions || [];

  const filteredFlagged = useMemo(() => {
    const q = query.trim().toLowerCase();
    return flagged.filter((r) => {
      if (trackFilter === "monograph" && !r.track_monograph) return false;
      if (trackFilter === "provincial" && !r.track_provincial) return false;
      if (q) {
        const hay = `${r.pres_no} ${r.hospital} ${r.common_name} ${r.diag_name} ${r.problem_summary} ${(r.matched_rule_codes || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [flagged, trackFilter, query]);

  const ruleMatchedPres = useMemo(() => {
    if (!selectedRule) return [];
    return flagged.filter((p) => (p.matched_rule_codes || []).includes(selectedRule.rule_code));
  }, [flagged, selectedRule]);

  const gapMatchedPres = useMemo(() => {
    if (!selectedGap) return [];
    return flagged.filter((p) => p.hospital === selectedGap.hospital || p.std_org_id === selectedGap.std_org_id);
  }, [flagged, selectedGap]);

  const handleOpenCreateModal = () => {
    form.resetFields();
    form.setFieldsValue({
      category: "儿科安全",
      severity: "重度",
      target_age_group: "",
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

  const handleSubmitCreate = async () => {
    try {
      const vals = await form.validateFields();
      setCreating(true);
      await onCreateRule?.(vals);
      setModalOpen(false);
      form.resetFields();
    } catch (err) {
      // 表单校验错误由 Form 内联提示，接口错误由父级 toast 提示
    } finally {
      setCreating(false);
    }
  };

  if (!data && !loading) {
    return <Empty description="暂无本期处方双轨抽查数据" />;
  }

  const ruleColumns = [
    {
      title: "规则编号",
      key: "code",
      width: 126,
      render: (_, r) => (
        <Space size={4}>
          <Text strong className="tabular-nums">{r.rule_code}</Text>
          <Tag color={r.is_builtin ? "default" : "purple"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
            {r.is_builtin ? "省预置" : "自定义"}
          </Tag>
        </Space>
      ),
    },
    {
      title: "规则名称与分类",
      key: "name",
      width: 260,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 13 }}>{r.rule_name}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {r.category} · {r.condition_desc}
          </div>
        </div>
      ),
    },
    {
      title: "匹配条件",
      key: "cond",
      width: 180,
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
      width: 74,
      align: "center",
      render: (v) => (
        <Tag color={SEVERITY_COLORS[v] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "本期实时命中",
      dataIndex: "hit_count",
      key: "hit_count",
      width: 108,
      align: "right",
      render: (v, r) => (
        <Text
          strong
          className="tabular-nums"
          style={{
            color: !r.enabled ? token.colorTextQuaternary : v > 0 ? token.colorError : token.colorTextSecondary,
          }}
        >
          {r.enabled ? `${v} 例` : "已停用"}
        </Text>
      ),
    },
    {
      title: "现场启停",
      key: "enabled",
      width: 88,
      align: "center",
      render: (_, r) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Switch
            size="small"
            checked={r.enabled}
            disabled={!canManageRules}
            loading={mutatingRuleId === r.id}
            aria-label={`启停规则 ${r.rule_code}`}
            onChange={(checked) => onToggleRule?.(r.id, checked)}
          />
        </span>
      ),
    },
    {
      title: "",
      key: "detail",
      width: 68,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const gapColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 226,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.hospital}>{r.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.hosp_level}</div>
        </div>
      ),
    },
    {
      title: "基层审方中心规则问题",
      dataIndex: "gap_type",
      key: "gap_type",
      width: 215,
      render: (v) => (
        <Tag color={v.includes("已生效") ? "success" : v.includes("漏拦") || v.includes("缺失") ? "error" : "warning"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "检出例次",
      dataIndex: "count",
      key: "count",
      width: 86,
      align: "right",
      render: (v) => <Text strong className="tabular-nums">{v} 例</Text>,
    },
    { title: "代表品规", dataIndex: "sample_drug", key: "sample_drug", width: 175 },
    { title: "探查根因与说明书依据", dataIndex: "detail", key: "detail", ellipsis: true },
    {
      title: "",
      key: "detail_link",
      width: 68,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const flaggedColumns = [
    {
      title: "处方号 / 日期",
      key: "pres",
      width: 156,
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong style={{ fontSize: 12 }}>{r.pres_no}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.pres_date}</div>
        </div>
      ),
    },
    {
      title: "医院 / 人群 / 诊断",
      key: "hosp",
      width: 226,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.hospital}>{r.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {r.age_group} · {r.diag_name}
          </div>
        </div>
      ),
    },
    {
      title: "涉及药品（查说明书）",
      key: "drug",
      width: 215,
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
      title: "双轨命中来源",
      key: "tracks",
      width: 175,
      render: (_, r) => (
        <Flex gap={4} wrap="wrap">
          {r.track_monograph && (
            <Tag color="blue" variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
              说明书核查
            </Tag>
          )}
          {(r.matched_rule_codes || []).map((code) => (
            <Tag key={code} color="purple" variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
              省规 {code}
            </Tag>
          ))}
        </Flex>
      ),
    },
    {
      title: "级别",
      dataIndex: "severity",
      key: "severity",
      width: 72,
      render: (v) => (
        <Tag color={SEVERITY_COLORS[v] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "检出问题与审方缺陷",
      key: "prob",
      width: 240,
      render: (_, r) => (
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 500 }}>{r.problem_summary}</div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.grassroots_gap}</div>
        </div>
      ),
    },
    {
      title: "",
      key: "detail",
      width: 68,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const miniPresColumns = flaggedColumns.filter((c) => !["detail", "tracks"].includes(c.key));

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      <Row gutter={[14, 14]}>
        <Col xs={24} sm={12} lg={6}>
          <Card
            className={`dsh-kpi-card dsh-kpi-card--blue is-clickable ${trackFilter === "all" ? "is-selected" : ""}`}
            size="small"
            loading={loading}
            onClick={() => setTrackFilter("all")}
          >
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="本期抽查处方" value={sm.sampled_prescriptions ?? 0} suffix="条" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AuditOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>脱敏去标识化 · 覆盖 {data?.scope_name || ""}</span>
              <span className="dsh-kpi-drill-hint">查看全部</span>
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card
            className={`dsh-kpi-card dsh-kpi-card--danger is-clickable ${trackFilter === "monograph" ? "is-selected" : ""}`}
            size="small"
            loading={loading}
            onClick={() => setTrackFilter("monograph")}
          >
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="说明书检出问题" value={sm.monograph_issue_count ?? 0} suffix="例" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AlertOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>另检出假医保码占位 {sm.fake_code_count ?? 0} 例</span>
              <span className="dsh-kpi-drill-hint">筛选核查</span>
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
          <Card
            className={`dsh-kpi-card is-clickable ${trackFilter === "provincial" ? "is-selected" : ""}`}
            size="small"
            loading={loading}
            onClick={() => setTrackFilter("provincial")}
          >
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="省级规则命中" value={sm.provincial_rule_hits ?? 0} suffix="例次" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <CheckCircleOutlined />
              </span>
            </Flex>
            <div className="dsh-kpi-footer">
              <span>已生效 {sm.enabled_rules_count ?? 0} / {sm.total_rules_count ?? 0} 条规则</span>
              <span className="dsh-kpi-drill-hint">筛选命中</span>
            </div>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="湖北省自定义审核规则库（2.2 · 点击规则查看命中处方，开关启停即时重算）"
        extra={
          canManageRules && (
            <Button size="small" icon={<PlusOutlined />} onClick={handleOpenCreateModal}>
              新增省级规则
            </Button>
          )
        }
      >
        <Table
          size="small"
          rowKey="id"
          columns={ruleColumns}
          dataSource={rules}
          loading={loading}
          pagination={false}
          scroll={{ x: 930 }}
          rowClassName={() => "ds-table-row-clickable"}
          onRow={(record) => ({
            onClick: () => setSelectedRule(record),
          })}
        />
      </Card>

      <Card size="small" title={`基层审方中心规则缺陷探查（2.1 · 共 ${gaps.length} 项 · 点击医院查看涉事处方）`}>
        <Table
          size="small"
          rowKey={(r) => `${r.std_org_id}-${r.gap_type}`}
          columns={gapColumns}
          dataSource={gaps}
          loading={loading}
          pagination={false}
          scroll={{ x: 960 }}
          rowClassName={() => "ds-table-row-clickable"}
          onRow={(record) => ({
            onClick: () => setSelectedGap(record),
          })}
        />
      </Card>

      <Card
        size="small"
        title={`双轨抽查问题处方样本（${filteredFlagged.length} 例）`}
        extra={
          <Flex gap={8} wrap="wrap" align="center">
            <Segmented
              value={trackFilter}
              onChange={setTrackFilter}
              options={[
                { value: "all", label: "全部" },
                { value: "monograph", label: "说明书核查" },
                { value: "provincial", label: "省级规则命中" },
              ]}
            />
            <Input
              size="small"
              allowClear
              prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
              placeholder="搜处方 / 药品 / 规则号"
              style={{ width: 195 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </Flex>
        }
      >
        <Table
          size="small"
          rowKey="id"
          columns={flaggedColumns}
          dataSource={filteredFlagged}
          loading={loading}
          pagination={{ pageSize: 8, hideOnSinglePage: true }}
          scroll={{ x: 1160 }}
          rowClassName={() => "ds-table-row-clickable"}
          onRow={(record) => ({
            onClick: () => setSelectedFlagged(record),
          })}
        />
      </Card>

      <Drawer
        title={selectedRule ? `省级规则命中明细 · ${selectedRule.rule_code}` : "省级规则命中明细"}
        open={Boolean(selectedRule)}
        onClose={() => setSelectedRule(null)}
        styles={{ wrapper: { width: 780 } }}
      >
        {selectedRule && (
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="规则名称" span={2}><Text strong>{selectedRule.rule_name}</Text></Descriptions.Item>
              <Descriptions.Item label="规则分类">{selectedRule.category}</Descriptions.Item>
              <Descriptions.Item label="拦截级别">
                <Tag color={SEVERITY_COLORS[selectedRule.severity] || "default"} variant="filled">{selectedRule.severity}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="本期实时命中">
                <Text strong style={{ color: selectedRule.enabled ? token.colorError : token.colorTextTertiary }}>
                  {selectedRule.enabled ? `${selectedRule.hit_count} 例` : "已停用"}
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

            <Card size="small" title={`该规则命中的代表处方样本（${ruleMatchedPres.length} 例）`}>
              <Table
                size="small"
                rowKey="id"
                columns={miniPresColumns}
                dataSource={ruleMatchedPres}
                pagination={{ pageSize: 6, hideOnSinglePage: true }}
                scroll={{ x: 860 }}
                locale={{ emptyText: selectedRule.enabled ? "当前抽查样本中暂无对应代表处方明细" : "规则已停用，启用后即时重算命中样本" }}
              />
            </Card>
          </Space>
        )}
      </Drawer>

      <Drawer
        title={selectedGap ? `医院审方缺陷明细 · ${selectedGap.hospital}` : "医院审方缺陷明细"}
        open={Boolean(selectedGap)}
        onClose={() => setSelectedGap(null)}
        styles={{ wrapper: { width: 780 } }}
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

            <Card size="small" title={`该院抽查检出的问题处方（${gapMatchedPres.length} 例）`}>
              <Table
                size="small"
                rowKey="id"
                columns={miniPresColumns}
                dataSource={gapMatchedPres}
                pagination={{ pageSize: 6, hideOnSinglePage: true }}
                scroll={{ x: 860 }}
              />
            </Card>
          </Space>
        )}
      </Drawer>

      <Drawer
        title={selectedFlagged ? `问题处方核查详情 · ${selectedFlagged.pres_no}` : "问题处方核查详情"}
        open={Boolean(selectedFlagged)}
        onClose={() => setSelectedFlagged(null)}
        styles={{ wrapper: { width: 560 } }}
        extra={
          selectedFlagged?.std_drug_id && (
            <Button size="small" type="primary" onClick={() => onOpenMonograph?.(selectedFlagged.std_drug_id)}>
              查看药品说明书
            </Button>
          )
        }
      >
        {selectedFlagged && (
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="处方号">{selectedFlagged.pres_no}</Descriptions.Item>
            <Descriptions.Item label="开方日期">{selectedFlagged.pres_date}</Descriptions.Item>
            <Descriptions.Item label="医疗机构" span={2}>{selectedFlagged.hospital}</Descriptions.Item>
            <Descriptions.Item label="患者人群">{selectedFlagged.age_group}</Descriptions.Item>
            <Descriptions.Item label="临床诊断">{selectedFlagged.diag_name}</Descriptions.Item>
            <Descriptions.Item label="涉及药品" span={2}>{selectedFlagged.common_name} · {selectedFlagged.spec}</Descriptions.Item>
            <Descriptions.Item label="发药数量">{selectedFlagged.disp_qty}{selectedFlagged.disp_unit}</Descriptions.Item>
            <Descriptions.Item label="基层审方状态">{selectedFlagged.phar_status}</Descriptions.Item>
            <Descriptions.Item label="风险级别">
              <Tag color={SEVERITY_COLORS[selectedFlagged.severity] || "default"} variant="filled">{selectedFlagged.severity}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="双轨命中来源">
              <Flex gap={4} wrap="wrap">
                {selectedFlagged.track_monograph && <Tag color="blue" variant="filled">说明书核查</Tag>}
                {(selectedFlagged.matched_rule_codes || []).map((c) => (
                  <Tag key={c} color="purple" variant="filled">省规 {c}</Tag>
                ))}
              </Flex>
            </Descriptions.Item>
            <Descriptions.Item label="检出问题描述" span={2}>{selectedFlagged.problem_summary}</Descriptions.Item>
            <Descriptions.Item label="基层审方缺陷" span={2}>{selectedFlagged.grassroots_gap}</Descriptions.Item>
          </Descriptions>
        )}
      </Drawer>

      <Modal
        title="新增湖北省自定义审核规则"
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={handleSubmitCreate}
        confirmLoading={creating}
        okText="保存并立即重算抽查"
        cancelText="取消"
        width={560}
      >
        <Flex justify="space-between" align="center" style={{ marginBottom: 12 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            新增规则后将立即纳入当前处方抽查与智能体审方工具。
          </Text>
          <Button size="small" type="link" onClick={handleFillDemoRule}>
            一键填入演示规则
          </Button>
        </Flex>
        <Form form={form} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={14}>
              <Form.Item
                name="rule_name"
                label="规则名称"
                rules={[{ required: true, message: "请填写规则名称" }]}
              >
                <Input placeholder="如：儿童布洛芬处方重点抽查" />
              </Form.Item>
            </Col>
            <Col span={10}>
              <Form.Item name="category" label="规则分类" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: "儿科安全", label: "儿科安全" },
                    { value: "抗菌药管控", label: "抗菌药管控" },
                    { value: "剂型红线", label: "剂型红线" },
                    { value: "重复用药", label: "重复用药" },
                    { value: "相互作用", label: "相互作用" },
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
          <Form.Item
            name="condition_desc"
            label="规则口径与触发条件"
            rules={[{ required: true, message: "请填写规则触发条件说明" }]}
          >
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
 * 卫健委数据台账 · 2.3.1 公卫五大症候群预警（按药品异动预测疾病流行走势）
 */
export function SyndromeWarningPanel({ data, loading, onOpenMonograph, onAskReport }) {
  const { token } = theme.useToken();
  const [selectedSyndrome, setSelectedSyndrome] = useState(null);
  const syndromes = data?.syndromes || [];
  const drivers = data?.top_driver_drugs || [];
  const byRegion = data?.by_region || [];
  const trend = data?.monthly_trend || [];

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

  const syndromeColumns = [
    {
      title: "法定五大症候群",
      dataIndex: "syndrome_name",
      key: "syndrome_name",
      width: 210,
      render: (v, r) => (
        <div>
          <Text strong style={{ fontSize: 13 }}>{v}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            哨点药：{(r.sentinel_drugs || []).slice(0, 3).join("、")}
          </div>
        </div>
      ),
    },
    {
      title: "预警等级",
      dataIndex: "alert_label",
      key: "alert_label",
      width: 102,
      align: "center",
      render: (v, r) => (
        <Tag color={SYNDROME_COLORS[r.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "当月哨点用药量",
      dataIndex: "current_qty",
      key: "current_qty",
      width: 118,
      align: "right",
      render: (v) => <Text strong className="tabular-nums">{v}</Text>,
    },
    {
      title: "同比",
      dataIndex: "yoy_pct",
      key: "yoy_pct",
      width: 90,
      align: "right",
      render: (v) => (
        <Text
          strong
          className="tabular-nums"
          style={{ color: (v ?? 0) >= 40 ? token.colorError : (v ?? 0) >= 18 ? token.colorWarning : token.colorText }}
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
      key: "next_month_forecast_qty",
      width: 102,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}</span>,
    },
    { title: "疾病流行信号研判", dataIndex: "clinical_signal", key: "clinical_signal", ellipsis: true },
    {
      title: "",
      key: "detail",
      width: 68,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const driverColumns = [
    {
      title: "异动驱动品规（查说明书）",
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
    {
      title: "当月量",
      dataIndex: "current_qty",
      key: "current_qty",
      width: 84,
      align: "right",
      render: (v, r) => <span className="tabular-nums">{v}{r.pkg_unit}</span>,
    },
    {
      title: "同比 / 环比",
      key: "growth",
      width: 120,
      align: "right",
      render: (_, r) => (
        <div className="tabular-nums">
          <div style={{ fontWeight: 600, color: (r.yoy_pct ?? 0) >= 40 ? token.colorError : token.colorWarning }}>
            同比 {fmtSignedPct(r.yoy_pct)}
          </div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>环比 {fmtSignedPct(r.mom_pct)}</div>
        </div>
      ),
    },
    {
      title: "可撑",
      dataIndex: "estimated_cover_days",
      key: "estimated_cover_days",
      width: 78,
      align: "right",
      render: (v) => (
        <span className="tabular-nums" style={{ color: v <= 14 ? token.colorError : token.colorTextSecondary }}>
          {v >= 999 ? "充裕" : `${v}天`}
        </span>
      ),
    },
  ];

  const regionColumns = [
    {
      title: data?.region_level || "区域",
      dataIndex: "region_name",
      key: "region_name",
      render: (v) => <span className="wb-hosp-name">{v}</span>,
    },
    {
      title: "呼吸道哨点量",
      dataIndex: "respiratory_qty",
      key: "respiratory_qty",
      align: "right",
      width: 108,
      render: (v) => <span className="tabular-nums">{v}</span>,
    },
    {
      title: "同比",
      dataIndex: "yoy_pct",
      key: "yoy_pct",
      align: "right",
      width: 84,
      render: (v) => (
        <Text strong className="tabular-nums" style={{ color: (v ?? 0) >= 40 ? token.colorError : token.colorWarning }}>
          {fmtSignedPct(v)}
        </Text>
      ),
    },
    {
      title: "预警",
      dataIndex: "alert_label",
      key: "alert_label",
      width: 94,
      align: "center",
      render: (v, r) => (
        <Tag color={SYNDROME_COLORS[r.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
  ];

  const trendColumns = [
    { title: "月份", dataIndex: "month", key: "month", width: 82, render: (v) => <span className="tabular-nums">{v}</span> },
    { title: "发热呼吸道", dataIndex: "respiratory_fever", key: "rf", align: "right", render: (v) => <Text strong className="tabular-nums">{v}</Text> },
    { title: "腹泻", dataIndex: "diarrhea", key: "di", align: "right", render: (v) => <span className="tabular-nums">{v}</span> },
    { title: "发热出疹", dataIndex: "fever_rash", key: "fr", align: "right", render: (v) => <span className="tabular-nums">{v}</span> },
    { title: "脑炎脑膜炎", dataIndex: "encephalitis_meningitis", key: "em", align: "right", render: (v) => <span className="tabular-nums">{v}</span> },
  ];

  const synHospitalColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 226,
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
      render: (v) => (
        <Text strong className="tabular-nums" style={{ color: (v ?? 0) >= 35 ? token.colorError : (v ?? 0) >= 18 ? token.colorWarning : token.colorText }}>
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
      width: 94,
      align: "center",
      render: (v, r) => (
        <Tag color={SYNDROME_COLORS[r.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
  ];

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      <div className="wb-syndrome-grid">
        {syndromes.map((s) => {
          const isSelected = selectedSyndrome?.syndrome_code === s.syndrome_code;
          return (
            <Card
              key={s.syndrome_code}
              className={`dsh-kpi-card is-clickable ${isSelected ? "is-selected" : ""} ${s.alert_level === "red" ? "dsh-kpi-card--danger" : s.alert_level === "amber" ? "dsh-kpi-card--blue" : ""}`}
              size="small"
              loading={loading}
              onClick={() => setSelectedSyndrome(s)}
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
                  color: s.alert_level === "red" ? token.colorError : s.alert_level === "amber" ? token.colorWarning : token.colorText,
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

      <Card
        size="small"
        title={`五大症候群药品异动预警总表（${data?.scope_name || ""} · ${data?.month || ""} · 点击任意症候群查看分院明细）`}
      >
        <Table
          size="small"
          rowKey="syndrome_code"
          columns={syndromeColumns}
          dataSource={syndromes}
          loading={loading}
          pagination={false}
          scroll={{ x: 960 }}
          rowClassName={(r) =>
            `ds-table-row-clickable ${selectedSyndrome?.syndrome_code === r.syndrome_code ? "ds-table-row-selected" : ""}`
          }
          onRow={(record) => ({
            onClick: () => setSelectedSyndrome(record),
          })}
        />
      </Card>

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={13}>
          <Card size="small" title="驱动预警的核心异动单品（Top 8）">
            <Table
              size="small"
              rowKey="std_drug_id"
              columns={driverColumns}
              dataSource={drivers}
              loading={loading}
              pagination={false}
              scroll={{ x: 520 }}
            />
          </Card>
        </Col>
        <Col xs={24} lg={11}>
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <Card size="small" title={`发热呼吸道症候群区域分化（按${data?.region_level || "区域"}）`}>
              <Table
                size="small"
                rowKey="region_id"
                columns={regionColumns}
                dataSource={byRegion}
                loading={loading}
                pagination={false}
              />
            </Card>
            <Card size="small" title="近三月五大症候群哨点用药走势">
              <Table
                size="small"
                rowKey="month"
                columns={trendColumns}
                dataSource={trend}
                loading={loading}
                pagination={false}
              />
            </Card>
          </Space>
        </Col>
      </Row>

      <Drawer
        title={selectedSyndrome ? `${selectedSyndrome.syndrome_name} · 监测预警明细` : "症候群监测明细"}
        open={Boolean(selectedSyndrome)}
        onClose={() => setSelectedSyndrome(null)}
        styles={{ wrapper: { width: 760 } }}
        extra={
          selectedSyndrome && onAskReport && (
            <Button
              size="small"
              type="primary"
              icon={<RadarChartOutlined />}
              onClick={() => {
                const target = selectedSyndrome;
                setSelectedSyndrome(null);
                onAskReport(target);
              }}
            >
              智能体专项研判
            </Button>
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
            </Flex>

            <div className="wb-drawer-kpis">
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">当月哨点量</div>
                <div className="wb-drawer-kpi-val">{selectedSyndrome.current_qty}</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">同比增速</div>
                <div className="wb-drawer-kpi-val" style={{ color: (selectedSyndrome.yoy_pct ?? 0) >= 35 ? token.colorError : (selectedSyndrome.yoy_pct ?? 0) >= 18 ? token.colorWarning : token.colorText }}>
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
            </Descriptions>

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

            {(selectedSyndrome.monthly_series || []).length > 0 && (
              <Card size="small" title="近三月该症候群哨点用药走势">
                <Table
                  size="small"
                  rowKey="month"
                  pagination={false}
                  dataSource={selectedSyndrome.monthly_series}
                  columns={[
                    { title: "统计月份", dataIndex: "month", key: "month", render: (v) => <span className="tabular-nums">{v}</span> },
                    { title: "哨点用药量", dataIndex: "qty", key: "qty", align: "right", render: (v) => <Text strong className="tabular-nums">{v}</Text> },
                  ]}
                />
              </Card>
            )}

            {matchedDrivers.length > 0 && (
              <Card size="small" title="关联异动驱动品规（点药名查说明书）">
                <Table
                  size="small"
                  rowKey="std_drug_id"
                  columns={driverColumns}
                  dataSource={matchedDrivers}
                  pagination={false}
                  scroll={{ x: 500 }}
                />
              </Card>
            )}
          </Space>
        )}
      </Drawer>
    </Space>
  );
}

/**
 * 卫健委数据台账 · 2.3.3 国家基本药物配备使用情况分析
 */
export function EssentialDrugPanel({ data, loading, onOpenMonograph }) {
  const { token } = theme.useToken();
  const [selectedHospital, setSelectedHospital] = useState(null);
  const [hospDrugFilter, setHospDrugFilter] = useState("all");
  const [selectedCategory, setSelectedCategory] = useState(null);
  const sm = data?.summary || {};
  const byHospital = data?.by_hospital || [];
  const byCategory = data?.by_category || [];
  const nonEssTop = data?.non_essential_top_drugs || [];
  const trend = data?.monthly_trend || [];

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

  const hospColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 218,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.hospital}>{r.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>
            {r.hosp_level} · {r.ygt_name}
          </div>
        </div>
      ),
    },
    {
      title: "目录配备率（目标线）",
      key: "eq",
      width: 154,
      render: (_, r) => (
        <div>
          <Flex justify="space-between" className="tabular-nums" style={{ fontSize: 12 }}>
            <Text strong>{r.equipping_rate_pct}%</Text>
            <Text type="secondary">目标 ≥{r.target_equipping_pct}%</Text>
          </Flex>
          <Progress
            percent={Math.min(100, r.equipping_rate_pct)}
            showInfo={false}
            size="small"
            strokeColor={r.equipping_rate_pct >= r.target_equipping_pct ? token.colorSuccess : token.colorWarning}
          />
        </div>
      ),
    },
    {
      title: "基药处方占比",
      dataIndex: "pres_share_pct",
      key: "pres_share_pct",
      width: 96,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "基药数量占比",
      key: "qty",
      width: 118,
      align: "right",
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong style={{ color: r.qty_share_pct >= r.target_usage_pct ? token.colorSuccess : token.colorError }}>
            {r.qty_share_pct}%
          </Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>目标 ≥{r.target_usage_pct}%</div>
        </div>
      ),
    },
    {
      title: "基药金额占比",
      dataIndex: "amount_share_pct",
      key: "amount_share_pct",
      width: 96,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "考核结论",
      dataIndex: "compliance_status",
      key: "compliance_status",
      width: 78,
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
      width: 58,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const catColumns = [
    { title: "药理大类", dataIndex: "category_l1", key: "category_l1" },
    { title: "基药 / 总量", key: "qty", align: "right", render: (_, r) => <span className="tabular-nums">{r.essential_qty} / {r.total_qty}</span> },
    {
      title: "基药数量占比",
      dataIndex: "qty_share_pct",
      key: "qty_share_pct",
      align: "right",
      width: 108,
      render: (v) => (
        <Text strong className="tabular-nums" style={{ color: v < 50 ? token.colorWarning : token.colorSuccess }}>
          {v}%
        </Text>
      ),
    },
    { title: "金额占比", dataIndex: "amount_share_pct", key: "amount_share_pct", align: "right", width: 88, render: (v) => <span className="tabular-nums">{v}%</span> },
    {
      title: "",
      key: "detail",
      width: 56,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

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
    { title: "金额(元)", dataIndex: "amt", key: "amt", align: "right", width: 96, render: (v) => <Text strong className="tabular-nums">{Number(v).toLocaleString()}</Text> },
  ];

  const hospDrugColumns = [
    {
      title: "药品品规（查说明书）",
      key: "drug",
      render: (_, r) => (
        <div>
          <button
            type="button"
            className="wb-drug-link"
            onClick={() => onOpenMonograph?.(r.std_drug_id)}
          >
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
    { title: "金额(元)", dataIndex: "amt", key: "amt", width: 98, align: "right", render: (v) => <Text strong className="tabular-nums">{Number(v).toLocaleString()}</Text> },
  ];

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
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
        title={`各医疗机构基本药物配备使用达标考核（${data?.scope_name || ""} · ${data?.month || ""} · 点击医院查看在用明细）`}
      >
        <Table
          size="small"
          rowKey="std_org_id"
          columns={hospColumns}
          dataSource={byHospital}
          loading={loading}
          pagination={false}
          scroll={{ x: 820 }}
          rowClassName={() => "ds-table-row-clickable"}
          onRow={(record) => ({
            onClick: () => {
              setSelectedHospital(record);
              setHospDrugFilter("all");
            },
          })}
        />
      </Card>

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={12}>
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <Card size="small" title="按药理大类基药使用占比（点击查看替代重点）">
              <Table
                size="small"
                rowKey="category_l1"
                columns={catColumns}
                dataSource={byCategory}
                loading={loading}
                pagination={false}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => setSelectedCategory(record),
                })}
              />
            </Card>
            <Card size="small" title="近三月基药使用占比走势">
              <Table
                size="small"
                rowKey="month"
                dataSource={trend}
                loading={loading}
                pagination={false}
                columns={[
                  { title: "月份", dataIndex: "month", key: "month", width: 88, render: (v) => <span className="tabular-nums">{v}</span> },
                  { title: "数量占比", dataIndex: "qty_share_pct", key: "q", align: "right", render: (v) => <Text strong className="tabular-nums">{v}%</Text> },
                  { title: "金额占比", dataIndex: "amount_share_pct", key: "a", align: "right", render: (v) => <span className="tabular-nums">{v}%</span> },
                  { title: "发药总金额(元)", dataIndex: "total_amount", key: "t", align: "right", render: (v) => <span className="tabular-nums">{Number(v).toLocaleString()}</span> },
                ]}
              />
            </Card>
          </Space>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title="高金额非基本药物使用 Top（优先评估基药替代）">
            <Table
              size="small"
              rowKey="std_drug_id"
              columns={nonEssColumns}
              dataSource={nonEssTop}
              loading={loading}
              pagination={false}
              scroll={{ x: 480 }}
            />
          </Card>
        </Col>
      </Row>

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
