import React, { useMemo, useState } from "react";
import {
  Button,
  Card,
  Col,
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
export function CatalogGovernancePanel({ data, loading, onOpenMonograph, onAskReport }) {
  const { token } = theme.useToken();
  const [issueFilter, setIssueFilter] = useState("issues_only");
  const [query, setQuery] = useState("");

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

  if (!data && !loading) {
    return <Empty description="暂无药品目录数据治理记录" />;
  }

  const orgColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 200,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 13 }}>{r.hospital}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {r.hosp_level} · {r.ygt_name}
          </div>
        </div>
      ),
    },
    {
      title: "纳入目录",
      dataIndex: "total",
      key: "total",
      width: 86,
      align: "right",
      render: (v) => <span className="tabular-nums">{v} 条</span>,
    },
    {
      title: "检出异常",
      dataIndex: "issues",
      key: "issues",
      width: 86,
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
      width: 112,
      align: "right",
      render: (v) => <span className="tabular-nums">{v} 条</span>,
    },
    {
      title: "待人工复核",
      dataIndex: "pending_review",
      key: "pending_review",
      width: 96,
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
      width: 170,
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
  ];

  const recordColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 152,
      render: (_, r) => (
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 500 }}>{r.hospital}</div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.raw_his_code}</div>
        </div>
      ),
    },
    {
      title: "院内原始 HIS 目录（治理前）",
      key: "raw",
      width: 215,
      render: (_, r) => {
        const isFakeCode = String(r.raw_medicare_code || "").startsWith("111111");
        return (
          <div>
            <div style={{ fontSize: 12.5, color: r.issue_type === "商品名混填" ? token.colorError : token.colorText }}>
              {r.raw_drug_name}
            </div>
            <div style={{ fontSize: 11, color: r.issue_type === "规格书写不规范" ? token.colorWarning : token.colorTextTertiary }}>
              规格：{r.raw_spec}
            </div>
            <div
              className="tabular-nums"
              style={{ fontSize: 11, color: isFakeCode ? token.colorError : token.colorTextTertiary }}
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
      width: 215,
      render: (_, r) => (
        <div>
          <Button
            type="link"
            style={{ padding: 0, height: "auto", fontWeight: 600, fontSize: 13 }}
            onClick={() => onOpenMonograph?.(r.std_drug_id)}
          >
            {r.std_common_name} {r.std_spec}
          </Button>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.license_info}</div>
          <div className="tabular-nums" style={{ fontSize: 11, color: token.colorSuccess }}>
            标准码：{r.std_medicare_code}
          </div>
        </div>
      ),
    },
    {
      title: "异常类型",
      dataIndex: "issue_type",
      key: "issue_type",
      width: 102,
      render: (v) => (
        <Tag color={ISSUE_COLORS[v] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "自动标注标签",
      key: "tags",
      width: 190,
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
      width: 96,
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
      ellipsis: true,
    },
  ];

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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              基药标注 {sm.essential_annotated ?? 0} · 冷链 {sm.cold_chain_annotated ?? 0}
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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              覆盖假医保码、规格不规范、名称俗称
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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              已清洗 {sm.cleaned_records ?? 0} / {sm.total_records ?? 0} 条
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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              建议各院药剂科核对后落库
            </div>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title={`医疗机构目录数据治理进度（${data?.scope_name || ""}）`}
        extra={
          <Button type="primary" size="small" icon={<FileTextOutlined />} onClick={onAskReport}>
            让智能体生成目录治理报告
          </Button>
        }
      >
        <Table
          size="small"
          rowKey="std_org_id"
          columns={orgColumns}
          dataSource={byOrg}
          loading={loading}
          pagination={false}
          scroll={{ x: 760 }}
        />
      </Card>

      <Card
        size="small"
        title={`HIS 原始目录 vs AI 数字人知识库清洗标注对照（${filteredItems.length} 条）`}
        extra={
          <Flex gap={8} wrap="wrap" align="center">
            <Select
              size="small"
              style={{ width: 140 }}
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
              style={{ width: 200 }}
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
          scroll={{ x: 1080 }}
        />
      </Card>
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
  onAskReport,
}) {
  const { token } = theme.useToken();
  const [modalOpen, setModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [trackFilter, setTrackFilter] = useState("all");
  const [query, setQuery] = useState("");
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
      width: 122,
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
      width: 240,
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
      width: 175,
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
        <Switch
          size="small"
          checked={r.enabled}
          disabled={!canManageRules}
          loading={mutatingRuleId === r.id}
          aria-label={`启停规则 ${r.rule_code}`}
          onChange={(checked) => onToggleRule?.(r.id, checked)}
        />
      ),
    },
  ];

  const gapColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 175,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 12.5 }}>{r.hospital}</Text>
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
      width: 82,
      align: "right",
      render: (v) => <Text strong className="tabular-nums">{v} 例</Text>,
    },
    { title: "代表品规", dataIndex: "sample_drug", key: "sample_drug", width: 165 },
    { title: "探查根因与说明书依据", dataIndex: "detail", key: "detail", ellipsis: true },
  ];

  const flaggedColumns = [
    {
      title: "处方号 / 日期",
      key: "pres",
      width: 152,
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
      width: 195,
      render: (_, r) => (
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 500 }}>{r.hospital}</div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {r.age_group} · {r.diag_name}
          </div>
        </div>
      ),
    },
    {
      title: "涉及药品（查说明书）",
      key: "drug",
      width: 190,
      render: (_, r) => (
        <div>
          <Button
            type="link"
            style={{ padding: 0, height: "auto", fontWeight: 600, fontSize: 13 }}
            onClick={() => onOpenMonograph?.(r.std_drug_id)}
          >
            {r.common_name} {r.spec}
          </Button>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            发药 {r.disp_qty}{r.disp_unit} · 基层状态：{r.phar_status}
          </div>
        </div>
      ),
    },
    {
      title: "双轨命中来源",
      key: "tracks",
      width: 170,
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
      render: (_, r) => (
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 500 }}>{r.problem_summary}</div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.grassroots_gap}</div>
        </div>
      ),
    },
  ];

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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              脱敏去标识化 · 覆盖 {data?.scope_name || ""}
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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              另检出假医保码占位 {sm.fake_code_count ?? 0} 例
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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              涉及漏拦/软提示/码表缺失 {sm.grassroots_gap_cases ?? 0} 例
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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              已生效 {sm.enabled_rules_count ?? 0} / {sm.total_rules_count ?? 0} 条规则（现场改即生效）
            </div>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="湖北省自定义审核规则库（2.2 · 开关启停或新增规则即时重算抽查命中）"
        extra={
          <Space size={8}>
            {canManageRules && (
              <Button size="small" icon={<PlusOutlined />} onClick={handleOpenCreateModal}>
                新增省级规则
              </Button>
            )}
            <Button type="primary" size="small" icon={<FileTextOutlined />} onClick={onAskReport}>
              让智能体生成双轨抽查报告
            </Button>
          </Space>
        }
      >
        <Table
          size="small"
          rowKey="id"
          columns={ruleColumns}
          dataSource={rules}
          loading={loading}
          pagination={false}
          scroll={{ x: 840 }}
        />
      </Card>

      <Card size="small" title={`基层审方中心规则缺陷探查（2.1 · 共 ${gaps.length} 项）`}>
        <Table
          size="small"
          rowKey={(r) => `${r.std_org_id}-${r.gap_type}`}
          columns={gapColumns}
          dataSource={gaps}
          loading={loading}
          pagination={false}
          scroll={{ x: 840 }}
        />
      </Card>

      <Card
        size="small"
        title={`双轨抽查问题处方样本（${filteredFlagged.length} 例）`}
        extra={
          <Flex gap={8} wrap="wrap" align="center">
            <Segmented
              size="small"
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
          scroll={{ x: 960 }}
        />
      </Card>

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
  const syndromes = data?.syndromes || [];
  const drivers = data?.top_driver_drugs || [];
  const byRegion = data?.by_region || [];
  const trend = data?.monthly_trend || [];

  if (!data && !loading) {
    return <Empty description="暂无本期五大症候群预警数据" />;
  }

  const syndromeColumns = [
    {
      title: "法定五大症候群",
      dataIndex: "syndrome_name",
      key: "syndrome_name",
      width: 170,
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
  ];

  const driverColumns = [
    {
      title: "异动驱动品规（查说明书）",
      key: "drug",
      render: (_, r) => (
        <div>
          <Button
            type="link"
            style={{ padding: 0, height: "auto", fontWeight: 600, fontSize: 13 }}
            onClick={() => onOpenMonograph?.(r.std_drug_id)}
          >
            {r.common_name} {r.spec}
          </Button>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.category_l1}</div>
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
    { title: data?.region_level || "区域", dataIndex: "region_name", key: "region_name" },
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

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      <Row gutter={[12, 12]}>
        {syndromes.map((s) => (
          <Col key={s.syndrome_code} xs={24} sm={12} lg={8} xl={4} style={{ flex: "1 1 195px" }}>
            <Card
              className={`dsh-kpi-card ${s.alert_level === "red" ? "dsh-kpi-card--danger" : s.alert_level === "amber" ? "dsh-kpi-card--blue" : ""}`}
              size="small"
              loading={loading}
            >
              <Flex justify="space-between" align="center" gap={4} style={{ marginBottom: 6 }}>
                <Text strong style={{ fontSize: 12.5, whiteSpace: "nowrap" }}>
                  {s.syndrome_name.replace("症候群", "")}
                </Text>
                <Tag color={SYNDROME_COLORS[s.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11, flexShrink: 0 }}>
                  {s.alert_label}
                </Tag>
              </Flex>
              <div className="tabular-nums" style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.2 }}>
                {fmtSignedPct(s.yoy_pct)}
                <span style={{ fontSize: 11.5, fontWeight: 400, color: token.colorTextTertiary, marginLeft: 5 }}>同比</span>
              </div>
              <div className="tabular-nums" style={{ marginTop: 6, fontSize: 11.5, color: token.colorTextTertiary }}>
                当月 {s.current_qty} · 环比 {fmtSignedPct(s.mom_pct)}
              </div>
            </Card>
          </Col>
        ))}
      </Row>

      <Card
        size="small"
        title={`五大症候群药品异动预警总表（${data?.scope_name || ""} · ${data?.month || ""}）`}
        extra={
          <Button type="primary" size="small" icon={<RadarChartOutlined />} onClick={onAskReport}>
            让智能体生成五大症候群预警报告
          </Button>
        }
      >
        <Table
          size="small"
          rowKey="syndrome_code"
          columns={syndromeColumns}
          dataSource={syndromes}
          loading={loading}
          pagination={false}
          scroll={{ x: 900 }}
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
    </Space>
  );
}

/**
 * 卫健委数据台账 · 2.3.3 国家基本药物配备使用情况分析
 */
export function EssentialDrugPanel({ data, loading, onOpenMonograph, onAskReport }) {
  const { token } = theme.useToken();
  const sm = data?.summary || {};
  const byHospital = data?.by_hospital || [];
  const byCategory = data?.by_category || [];
  const nonEssTop = data?.non_essential_top_drugs || [];
  const trend = data?.monthly_trend || [];

  if (!data && !loading) {
    return <Empty description="暂无本期基本药物配备使用数据" />;
  }

  const hospColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 190,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 13 }}>{r.hospital}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {r.hosp_level} · {r.ygt_name}
          </div>
        </div>
      ),
    },
    {
      title: "目录配备率（目标线）",
      key: "eq",
      width: 175,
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
      width: 108,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "基药数量占比（目标线）",
      key: "qty",
      width: 160,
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
      width: 108,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "考核结论",
      dataIndex: "compliance_status",
      key: "compliance_status",
      width: 90,
      align: "center",
      render: (v) => (
        <Tag color={v === "达标" ? "success" : "warning"} variant="filled" style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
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
  ];

  const nonEssColumns = [
    {
      title: "非基药品规（点药名查说明书）",
      key: "drug",
      render: (_, r) => (
        <div>
          <Button
            type="link"
            style={{ padding: 0, height: "auto", fontWeight: 600, fontSize: 13 }}
            onClick={() => onOpenMonograph?.(r.std_drug_id)}
          >
            {r.common_name} {r.spec}
          </Button>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.category_l1}</div>
        </div>
      ),
    },
    { title: "处方", dataIndex: "pres_cnt", key: "pres_cnt", align: "right", width: 72, render: (v) => <span className="tabular-nums">{v} 张</span> },
    { title: "发药量", key: "qty", align: "right", width: 88, render: (_, r) => <span className="tabular-nums">{r.qty}{r.pkg_unit}</span> },
    { title: "金额(元)", dataIndex: "amt", key: "amt", align: "right", width: 96, render: (v) => <Text strong className="tabular-nums">{Number(v).toLocaleString()}</Text> },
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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              基药 {sm.essential_catalog_count ?? 0} / {sm.total_catalog_count ?? 0} 品规（2018版）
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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              门急诊含基药处方比例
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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              达标医疗机构 {sm.compliant_hospitals ?? 0} / {sm.total_hospitals ?? 0} 家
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
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              基药金额 ¥{Number(sm.essential_amount ?? 0).toLocaleString()}
            </div>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title={`各医疗机构基本药物配备使用达标考核（${data?.scope_name || ""} · ${data?.month || ""}）`}
        extra={
          <Button type="primary" size="small" icon={<FileTextOutlined />} onClick={onAskReport}>
            让智能体生成基本药物分析报告
          </Button>
        }
      >
        <Table
          size="small"
          rowKey="std_org_id"
          columns={hospColumns}
          dataSource={byHospital}
          loading={loading}
          pagination={false}
          scroll={{ x: 840 }}
        />
      </Card>

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={12}>
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <Card size="small" title="按药理大类基药使用占比">
              <Table
                size="small"
                rowKey="category_l1"
                columns={catColumns}
                dataSource={byCategory}
                loading={loading}
                pagination={false}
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
              scroll={{ x: 460 }}
            />
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
