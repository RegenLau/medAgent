import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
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
  Radio,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  theme,
} from "antd";
import {
  AlertOutlined,
  ArrowRightOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  LineChartOutlined,
  MailOutlined,
  RightOutlined,
  RiseOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import { api } from "../../api";
import { SubPageHeader, useSubPageReset } from "../SubPageContext";
import { MultiLineTrendChart, SectionTitle } from "./CommissionCharts";

const { Text } = Typography;

const GRADE_COLORS = {
  优秀: "success",
  合格: "processing",
  重点关注: "warning",
  重点督办: "error",
};

const ORDER_STATUS_COLORS = {
  按期足量: "success",
  延迟送达: "warning",
  部分缺配: "error",
  超期未到: "error",
};

const ANOMALY_COLORS = {
  red: "error",
  amber: "warning",
  drop: "default",
  normal: "success",
};

function fmtSignedPct(val) {
  if (val == null || Number.isNaN(Number(val))) return "—";
  const num = Number(val);
  return `${num > 0 ? "+" : ""}${num.toFixed(1)}%`;
}

function fmtSignedDiff(val, unit = "") {
  if (val == null || Number.isNaN(Number(val))) return "";
  const num = Number(val);
  return `较上月 ${num > 0 ? "+" : ""}${num.toFixed(1)}${unit}`;
}

/**
 * 卫健委数据台账 · 配送企业监管（基于省招采子系统直连数据，支持月度/季度统计与医保/药监通报推送）
 */
export function DeliveryLedgerPanel({
  data,
  scope = "hubei",
  period = "month",
  onChangePeriod,
  loading,
  activeTab = "analysis",
  onSwitchTab,
  onToast,
}) {
  const { token } = theme.useToken();
  const [detailSubView, setDetailSubView] = useState("companies");
  const [companySortMode, setCompanySortMode] = useState("default");
  const [companyFilter, setCompanyFilter] = useState("");
  const [orderQuery, setOrderQuery] = useState("");
  const [selectedCompany, setSelectedCompany] = useState(null);
  const [selectedAlertOrder, setSelectedAlertOrder] = useState(null);
  const [dispatchModalOpen, setDispatchModalOpen] = useState(false);
  const [dispatchSubmitting, setDispatchSubmitting] = useState(false);
  const [dispatchData, setDispatchData] = useState({ default_recipients: [], items: [] });
  const [dispatchForm] = Form.useForm();

  useSubPageReset(() => {
    setSelectedCompany(null);
    setSelectedAlertOrder(null);
  });

  useEffect(() => {
    let active = true;
    api
      .deliveryDispatches(scope)
      .then((res) => {
        if (active && res) setDispatchData(res);
      })
      .catch(() => {
        // 忽略首次静默加载错误
      });
    return () => {
      active = false;
    };
  }, [scope]);

  const handleOpenDispatchModal = () => {
    const firstRec = dispatchData.default_recipients?.[0] || {
      dept: "湖北省医疗保障局（医药价格和招标采购处）",
      email: "jgzcc@ybj.hubei.gov.cn",
      default_format: "pdf",
    };
    const pLabel = period === "quarter" ? "2026-Q4" : data?.month || "2026-11";
    dispatchForm.setFieldsValue({
      period_label: pLabel,
      recipient_dept: firstRec.dept,
      recipient_email: firstRec.email,
      format_type: firstRec.default_format || "pdf",
      schedule_mode: period === "quarter" ? "quarterly_auto" : "manual",
      report_title: `${data?.scope_name || "湖北省"} ${pLabel} 配送企业履约监管通报`,
      note: "依据省医药招采子系统订单与入库验收数据核算，供医保、药监协同监管。",
    });
    setDispatchModalOpen(true);
  };

  const handleSubmitDispatch = async () => {
    try {
      const vals = await dispatchForm.validateFields();
      setDispatchSubmitting(true);
      await api.createDeliveryDispatch({ ...vals, scope });
      const refreshed = await api.deliveryDispatches(scope);
      if (refreshed) setDispatchData(refreshed);
      onToast?.(`已推送通报至 ${vals.recipient_dept}（${vals.recipient_email}）`, "success");
      setDispatchModalOpen(false);
    } catch (err) {
      if (err?.message) onToast?.(err.message, "error");
    } finally {
      setDispatchSubmitting(false);
    }
  };

  const kpi = data?.kpi || {};
  const byCompany = data?.by_company || [];
  const sortedByCompany = useMemo(() => {
    if (companySortMode === "hours_desc") {
      return [...byCompany].sort((a, b) => (b.avg_delivery_hours ?? 0) - (a.avg_delivery_hours ?? 0));
    }
    if (companySortMode === "ontime_asc") {
      return [...byCompany].sort((a, b) => (a.on_time_rate ?? 0) - (b.on_time_rate ?? 0));
    }
    return byCompany;
  }, [byCompany, companySortMode]);
  const byRegion = data?.by_region || [];
  const monthlyTrend = data?.monthly_trend || [];
  const alertOrders = data?.alert_orders || [];

  const filteredAlerts = useMemo(() => {
    const q = orderQuery.trim().toLowerCase();
    return alertOrders.filter((r) => {
      if (companyFilter && r.company_name !== companyFilter) return false;
      if (q) {
        const hay = `${r.order_no} ${r.hospital} ${r.common_name} ${r.company_name} ${r.delay_reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [alertOrders, companyFilter, orderQuery]);

  const companyAlertOrders = useMemo(() => {
    if (!selectedCompany) return [];
    return alertOrders.filter((r) => r.company_name === selectedCompany.company_name);
  }, [alertOrders, selectedCompany]);

  const trendChartData = useMemo(
    () =>
      monthlyTrend.map((row) => ({
        label: row.month,
        completion_rate: row.completion_rate,
        avg_delivery_hours: row.avg_delivery_hours,
      })),
    [monthlyTrend]
  );

  if (!data && !loading) {
    return <Empty description="暂无本期企业配送履约记录" />;
  }

  const companyColumns = [
    {
      title: "配送企业",
      key: "company",
      width: 210,
      render: (_, c) => (
        <div>
          <span className="wb-hosp-name" title={c.company_name}>{c.company_name}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {(c.cities || []).join("、") || "试点区域"} · {c.order_count} 单
          </div>
        </div>
      ),
    },
    {
      title: "配送完成率",
      key: "completion",
      width: 112,
      align: "right",
      render: (_, c) => (
        <div className="tabular-nums" style={{ whiteSpace: "nowrap" }}>
          <Text
            strong
            style={{
              color: c.completion_rate >= 95 ? token.colorSuccess : c.completion_rate >= 90 ? token.colorPrimary : c.completion_rate >= 83 ? token.colorWarning : token.colorError,
            }}
          >
            {c.completion_rate}%
          </Text>
          {c.mom_completion_diff != null && (
            <div style={{ fontSize: 11, color: c.mom_completion_diff < 0 ? token.colorError : token.colorSuccess }}>
              {c.mom_completion_diff > 0 ? "+" : ""}{c.mom_completion_diff}pp
            </div>
          )}
        </div>
      ),
    },
    {
      title: "按期及时率",
      dataIndex: "on_time_rate",
      key: "on_time_rate",
      width: 90,
      align: "right",
      render: (v) => <Text strong className="tabular-nums" style={{ whiteSpace: "nowrap" }}>{v}%</Text>,
    },
    {
      title: "平均时效",
      dataIndex: "avg_delivery_hours",
      key: "hours",
      width: 82,
      align: "right",
      render: (v) => (
        <Text
          strong={v >= 35}
          className="tabular-nums"
          style={{ whiteSpace: "nowrap", color: v >= 45 ? token.colorError : v >= 35 ? token.colorWarning : token.colorText }}
        >
          {v} h
        </Text>
      ),
    },
    {
      title: "缺配单",
      dataIndex: "shortfall_orders",
      key: "shortfall",
      width: 72,
      align: "right",
      render: (v) => (
        <Text strong={v > 0} className="tabular-nums" style={{ whiteSpace: "nowrap", color: v > 0 ? token.colorError : token.colorTextTertiary }}>
          {v} 单
        </Text>
      ),
    },
    {
      title: "考核评级",
      dataIndex: "grade",
      key: "grade",
      width: 86,
      align: "center",
      render: (v) => (
        <Tag color={GRADE_COLORS[v] || "default"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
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

  const regionColumns = [
    {
      title: data?.region_level || "区域",
      dataIndex: "region_name",
      key: "region_name",
      render: (v, r) => (
        <div>
          <Text strong style={{ fontSize: 12.5 }}>{v}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.order_count} 单</div>
        </div>
      ),
    },
    {
      title: "完成率",
      dataIndex: "completion_rate",
      key: "comp",
      align: "right",
      render: (v) => (
        <Text strong className="tabular-nums" style={{ color: v < 88 ? token.colorError : v >= 94 ? token.colorSuccess : token.colorText }}>
          {v}%
        </Text>
      ),
    },
    {
      title: "及时率",
      dataIndex: "on_time_rate",
      key: "ontime",
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "均时效",
      dataIndex: "avg_delivery_hours",
      key: "hours",
      align: "right",
      render: (v) => (
        <span className="tabular-nums" style={{ color: v >= 40 ? token.colorWarning : token.colorTextSecondary }}>
          {v}h
        </span>
      ),
    },
  ];

  const alertColumns = [
    {
      title: "采购单号 / 日期",
      key: "order",
      width: 134,
      render: (_, r) => (
        <div className="tabular-nums">
          <Text strong className="wb-code-nowrap" style={{ fontSize: 12 }}>{r.order_no}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>{r.order_date}</div>
        </div>
      ),
    },
    {
      title: "医疗机构",
      key: "hospital",
      width: 182,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.hospital}>{r.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {r.city_name} · {r.county_name}
          </div>
        </div>
      ),
    },
    {
      title: "药品及规格",
      key: "drug",
      width: 178,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 12.5 }}>{r.common_name}</Text>
          <Flex align="center" gap={5} wrap="wrap" style={{ marginTop: 2 }}>
            {r.storage_mode === "cold_chain" && (
              <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "16px", padding: "0 5px" }}>
                冷链
              </Tag>
            )}
            <span style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.spec}</span>
          </Flex>
        </div>
      ),
    },
    { title: "配送企业", dataIndex: "company_name", key: "company_name", width: 146 },
    {
      title: "实配 / 计划",
      key: "qty",
      width: 96,
      align: "right",
      render: (_, r) => (
        <div className="tabular-nums">
          <span style={{ color: r.delivered_qty < r.plan_qty ? token.colorError : token.colorText, fontWeight: 500 }}>
            {r.delivered_qty} / {r.plan_qty} {r.pkg_unit}
          </span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{r.completion_rate}%</div>
        </div>
      ),
    },
    {
      title: "时效 / 状态",
      key: "hours_status",
      width: 100,
      align: "center",
      render: (_, r) => (
        <Flex vertical gap={3} align="center">
          <Tag color={ORDER_STATUS_COLORS[r.status] || "default"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
            {r.status}
          </Tag>
          <span className="tabular-nums" style={{ fontSize: 11, color: r.delivery_hours > r.sla_hours ? token.colorError : token.colorTextTertiary }}>
            {r.delivery_hours}h / {r.sla_hours}h
          </span>
        </Flex>
      ),
    },
    {
      title: "延迟 / 缺配主因",
      dataIndex: "delay_reason",
      key: "delay_reason",
      render: (v) => <div className="wb-cell-full-note">{v || "—"}</div>,
    },
    {
      title: "",
      key: "detail",
      width: 52,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          明细 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  const drawerOrderColumns = alertColumns.filter((c) => c.key !== "company_name");
  const deliveryTabLabel = activeTab === "detail" ? "企业与督办明细" : "可视化分析";

  return (
    <>
      <div style={{ display: selectedCompany ? "none" : undefined }}>
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <Card size="small">
            <Flex justify="space-between" align="center" wrap="wrap" gap={10}>
              <Flex align="center" gap={8} wrap="wrap">
                <Tag color="blue" icon={<SafetyCertificateOutlined />} style={{ marginInlineEnd: 0 }}>
                  数据溯源：{data?.data_source_meta?.source_name || "湖北省医药招采子系统直连"}
                </Tag>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  按招采下单与入库验收时间自动核算，支持按单追溯核验
                </Text>
              </Flex>
              <Flex align="center" gap={8} wrap="wrap">
                <Radio.Group
                  size="small"
                  optionType="button"
                  buttonStyle="solid"
                  value={period}
                  onChange={(e) => onChangePeriod?.(e.target.value)}
                  options={[
                    { value: "month", label: `月度（${data?.month || "2026-11"}）` },
                    { value: "quarter", label: "季度汇总（近三月）" },
                  ]}
                />
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<MailOutlined />}
                  onClick={handleOpenDispatchModal}
                >
                  推送通报给医保 / 药监（{dispatchData.items?.length || 0}）
                </Button>
              </Flex>
            </Flex>
          </Card>

          {activeTab === "analysis" ? (
        <>
          <div className="wb-kpi-strip">
            <button
              type="button"
              className="wb-kpi-cell is-clickable"
              onClick={() => {
                setCompanySortMode("default");
                setDetailSubView("companies");
                onSwitchTab?.("detail");
              }}
            >
              <div className="wb-kpi-cell-head">
                <span>整体配送完成率</span>
                <span className="wb-kpi-cell-action">企业榜 ›</span>
              </div>
              <div className="wb-kpi-cell-val is-blue">
                <span>{kpi.completion_rate ?? 0}</span>
                <span className="wb-kpi-cell-unit">%</span>
              </div>
              <div className="wb-kpi-cell-sub tabular-nums">
                <span>实配 {(kpi.delivered_qty ?? 0).toLocaleString()} / {(kpi.plan_qty ?? 0).toLocaleString()}</span>
                <span style={{ color: (kpi.mom_completion_diff ?? 0) < 0 ? token.colorError : token.colorSuccess }}>
                  {fmtSignedDiff(kpi.mom_completion_diff, "pp")}
                </span>
              </div>
            </button>

            <button
              type="button"
              className="wb-kpi-cell is-clickable"
              onClick={() => {
                setCompanySortMode("hours_desc");
                setDetailSubView("companies");
                onSwitchTab?.("detail");
              }}
            >
              <div className="wb-kpi-cell-head">
                <span>平均配送时效</span>
                <span className="wb-kpi-cell-action">看最慢 ›</span>
              </div>
              <div className="wb-kpi-cell-val">
                <span>{kpi.avg_delivery_hours ?? 0}</span>
                <span className="wb-kpi-cell-unit">小时</span>
              </div>
              <div className="wb-kpi-cell-sub tabular-nums">
                <span>共 {kpi.company_count ?? 0} 家配送企业</span>
                <span style={{ color: (kpi.mom_hours_diff ?? 0) > 0 ? token.colorWarning : token.colorSuccess }}>
                  {fmtSignedDiff(kpi.mom_hours_diff, "h")}
                </span>
              </div>
            </button>

            <button
              type="button"
              className="wb-kpi-cell is-clickable"
              onClick={() => {
                setCompanySortMode("ontime_asc");
                setDetailSubView("companies");
                onSwitchTab?.("detail");
              }}
            >
              <div className="wb-kpi-cell-head">
                <span>按期及时率</span>
                <span className="wb-kpi-cell-action">查短板 ›</span>
              </div>
              <div className="wb-kpi-cell-val">
                <span>{kpi.on_time_rate ?? 0}</span>
                <span className="wb-kpi-cell-unit">%</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>计划 {kpi.order_count ?? 0} 笔 · 截至 {data?.as_of || "—"}</span>
              </div>
            </button>

            <button
              type="button"
              className="wb-kpi-cell is-clickable"
              onClick={() => {
                setDetailSubView("alerts");
                onSwitchTab?.("detail");
              }}
            >
              <div className="wb-kpi-cell-head">
                <span>超期 / 缺配告警</span>
                <span className="wb-kpi-cell-action">督办单 ›</span>
              </div>
              <div className="wb-kpi-cell-val is-danger">
                <span>{kpi.alert_orders_count ?? kpi.delayed_orders ?? 0}</span>
                <span className="wb-kpi-cell-unit">笔</span>
              </div>
              <div className="wb-kpi-cell-sub">
                <span>其中缺配或未到 <strong style={{ color: token.colorError }}>{kpi.shortfall_orders ?? 0}</strong> 笔</span>
              </div>
            </button>
          </div>

          <Row gutter={[16, 16]} align="stretch">
            <Col xs={24} lg={14}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                title={<SectionTitle icon={<LineChartOutlined />} tone="blue">近三月配送完成率走势</SectionTitle>}
              >
                <MultiLineTrendChart
                  data={trendChartData}
                  height={240}
                  yMinOverride={70}
                  yMaxOverride={100}
                  valueFormatter={(v, s) => (s.key === "completion_rate" ? `${v}%` : `${v}h`)}
                  series={[
                    { key: "completion_rate", label: "配送完成率", color: "#1677ff", area: true },
                  ]}
                />
              </Card>
            </Col>

            <Col xs={24} lg={10}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                title={<SectionTitle icon={<EnvironmentOutlined />} tone="amber">区域履约对比（按{data?.region_level || "区域"}）</SectionTitle>}
                extra={
                  <Button
                    type="link"
                    style={{ paddingInline: 2 }}
                    onClick={() => {
                      setDetailSubView("companies");
                      onSwitchTab?.("detail");
                    }}
                  >
                    进入企业明细 ›
                  </Button>
                }
              >
                <Table
                  size="middle"
                  rowKey="region_id"
                  columns={regionColumns}
                  dataSource={byRegion}
                  pagination={false}
                />
              </Card>
            </Col>
          </Row>

          <Card
            loading={loading}
            title="配送企业履约概览"
            extra={
              <Button
                type="link"
                style={{ paddingInline: 2 }}
                onClick={() => {
                  setDetailSubView("alerts");
                  onSwitchTab?.("detail");
                }}
              >
                查看超期督办单据 ({alertOrders.length}) ›
              </Button>
            }
          >
            <Table
              size="middle"
              rowKey="company_name"
              columns={companyColumns}
              dataSource={byCompany}
              pagination={false}
              scroll={{ x: 760 }}
              rowClassName={(r) =>
                `ds-table-row-clickable ${selectedCompany?.company_name === r.company_name ? "ds-table-row-selected" : ""}`
              }
              onRow={(record) => ({
                onClick: () => setSelectedCompany(record),
              })}
            />
          </Card>
        </>
      ) : (
        <>
          {detailSubView === "alerts" && (
            <Card className="wb-query-card">
              <div className="wb-query-grid">
                <div className="wb-query-fields">
                  <div className="wb-query-item">
                    <span className="wb-query-label">配送企业</span>
                    <Select
                      style={{ width: 220 }}
                      value={companyFilter}
                      onChange={setCompanyFilter}
                      options={[
                        { value: "", label: "全部配送企业" },
                        ...byCompany.map((c) => ({ value: c.company_name, label: c.company_name })),
                      ]}
                    />
                  </div>
                  <div className="wb-query-item">
                    <span className="wb-query-label">关键词</span>
                    <Input
                      allowClear
                      prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                      placeholder="单号 / 医院 / 药品 / 延迟原因"
                      style={{ width: 240 }}
                      value={orderQuery}
                      onChange={(e) => setOrderQuery(e.target.value)}
                    />
                  </div>
                </div>
                <Button
                  onClick={() => {
                    setCompanyFilter("");
                    setOrderQuery("");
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
                  { value: "companies", label: `配送企业履约考核 (${byCompany.length})` },
                  { value: "alerts", label: `超期缺配督办单据 (${alertOrders.length})` },
                ]}
              />
              <Text type="secondary" className="tabular-nums" style={{ fontSize: 13 }}>
                {detailSubView === "companies"
                  ? "点击配送企业行查看该企业履约明细与超期单据"
                  : `当前筛出 ${filteredAlerts.length} 笔 · 点击行查看单据详情`}
              </Text>
            </div>

            {detailSubView === "companies" ? (
              <Table
                size="middle"
                rowKey="company_name"
                columns={companyColumns}
                dataSource={sortedByCompany}
                pagination={false}
                scroll={{ x: 760 }}
                rowClassName={(r) =>
                  `ds-table-row-clickable ${selectedCompany?.company_name === r.company_name ? "ds-table-row-selected" : ""}`
                }
                onRow={(record) => ({
                  onClick: () => setSelectedCompany(record),
                })}
              />
            ) : (
              <Table
                size="middle"
                rowKey="id"
                columns={alertColumns}
                dataSource={filteredAlerts}
                loading={loading}
                pagination={{
                  pageSize: 10,
                  showSizeChanger: true,
                  showTotal: (t) => `共 ${t} 笔督办单据`,
                }}
                scroll={{ x: 1020 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => setSelectedAlertOrder(record),
                })}
              />
            )}
          </Card>
        </>
      )}
        </Space>
      </div>

      {selectedCompany && (
        <>
          <SubPageHeader
            breadcrumbs={[
              { label: "配送企业监管", onClick: () => setSelectedCompany(null) },
              { label: deliveryTabLabel, onClick: () => setSelectedCompany(null) },
              { label: `${selectedCompany.company_name} 履约明细` },
            ]}
            title={`配送企业履约明细 · ${selectedCompany.company_name}`}
            tags={
              <Space size={6}>
                <Tag color={GRADE_COLORS[selectedCompany.grade] || "default"} style={{ margin: 0 }}>
                  考核评级：{selectedCompany.grade}
                </Tag>
                <Tag style={{ margin: 0 }}>
                  覆盖：{(selectedCompany.cities || []).join("、") || "试点区域"}
                </Tag>
              </Space>
            }
            onBack={() => setSelectedCompany(null)}
            extra={
              <Button
                type="primary"
                onClick={() => {
                  setCompanyFilter(selectedCompany.company_name);
                  setSelectedCompany(null);
                  setDetailSubView("alerts");
                  onSwitchTab?.("detail");
                }}
              >
                前往督办明细筛选该企业
              </Button>
            }
          />

          <Space orientation="vertical" size={16} style={{ width: "100%" }}>
            <div className="wb-kpi-strip">
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>计划配送单数</span></div>
                <div className="wb-kpi-cell-val is-blue">
                  <span>{selectedCompany.order_count}</span>
                  <span className="wb-kpi-cell-unit">单</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>覆盖区域：{(selectedCompany.cities || []).join("、") || "试点区域"}</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>配送完成率</span></div>
                <div className={`wb-kpi-cell-val ${selectedCompany.completion_rate < 90 ? "is-danger" : "is-success"}`}>
                  <span>{selectedCompany.completion_rate}</span>
                  <span className="wb-kpi-cell-unit">%</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>缺配单 {selectedCompany.shortfall_orders ?? 0} 单</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>按期及时率</span></div>
                <div className="wb-kpi-cell-val">
                  <span>{selectedCompany.on_time_rate}</span>
                  <span className="wb-kpi-cell-unit">%</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>按医院承诺 SLA 时效考核</span></div>
              </div>
              <div className="wb-kpi-cell">
                <div className="wb-kpi-cell-head"><span>平均配送时效</span></div>
                <div className={`wb-kpi-cell-val ${selectedCompany.avg_delivery_hours >= 45 ? "is-danger" : selectedCompany.avg_delivery_hours >= 35 ? "is-warning" : ""}`}>
                  <span>{selectedCompany.avg_delivery_hours}</span>
                  <span className="wb-kpi-cell-unit">h</span>
                </div>
                <div className="wb-kpi-cell-sub"><span>考核评级：{selectedCompany.grade}</span></div>
              </div>
            </div>

            <Card
              title={`该企业超期与缺配督办单据（${companyAlertOrders.length} 笔）`}
              extra={<Text type="secondary" style={{ fontSize: 12.5 }}>点击单据行查看单笔详情</Text>}
            >
              <Table
                size="middle"
                rowKey="id"
                columns={drawerOrderColumns}
                dataSource={companyAlertOrders}
                pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (t) => `共 ${t} 笔督办单据` }}
                scroll={{ x: 900 }}
                rowClassName={() => "ds-table-row-clickable"}
                onRow={(record) => ({
                  onClick: () => setSelectedAlertOrder(record),
                })}
                locale={{ emptyText: "该企业本期履约正常，无超期或缺配督办单据" }}
              />
            </Card>
          </Space>
        </>
      )}

      <Drawer
        title={selectedAlertOrder ? `超期/缺配单据详情 · ${selectedAlertOrder.order_no}` : "单据详情"}
        open={Boolean(selectedAlertOrder)}
        onClose={() => setSelectedAlertOrder(null)}
        styles={{ wrapper: { width: 540 } }}
      >
        {selectedAlertOrder && (
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="招采订单号">{selectedAlertOrder.order_no}</Descriptions.Item>
            <Descriptions.Item label="招采下单日期">{selectedAlertOrder.order_date}</Descriptions.Item>
            <Descriptions.Item label="承诺送达日期">{selectedAlertOrder.expected_delivery_date || "—"}</Descriptions.Item>
            <Descriptions.Item label="实际入库验收">{selectedAlertOrder.actual_delivery_date || "尚未入库"}</Descriptions.Item>
            <Descriptions.Item label="医疗机构" span={2}>
              {selectedAlertOrder.hospital}（{selectedAlertOrder.city_name} · {selectedAlertOrder.county_name}）
            </Descriptions.Item>
            <Descriptions.Item label="配送企业" span={2}>{selectedAlertOrder.company_name}</Descriptions.Item>
            <Descriptions.Item label="药品规格" span={2}>
              {selectedAlertOrder.common_name} · {selectedAlertOrder.spec}
              {selectedAlertOrder.storage_mode === "cold_chain" && (
                <Tag color="error" style={{ marginLeft: 8 }}>冷链</Tag>
              )}
            </Descriptions.Item>
            <Descriptions.Item label="实配 / 计划">
              <Text strong style={{ color: selectedAlertOrder.delivered_qty < selectedAlertOrder.plan_qty ? token.colorError : token.colorText }}>
                {selectedAlertOrder.delivered_qty} / {selectedAlertOrder.plan_qty} {selectedAlertOrder.pkg_unit}
              </Text>
            </Descriptions.Item>
            <Descriptions.Item label="完成率"><Text strong>{selectedAlertOrder.completion_rate}%</Text></Descriptions.Item>
            <Descriptions.Item label="实际 / 承诺时效">
              <Text strong style={{ color: selectedAlertOrder.delivery_hours > selectedAlertOrder.sla_hours ? token.colorError : token.colorText }}>
                {selectedAlertOrder.delivery_hours}h / {selectedAlertOrder.sla_hours}h
              </Text>
            </Descriptions.Item>
            <Descriptions.Item label="履约状态">
              <Tag color={ORDER_STATUS_COLORS[selectedAlertOrder.status] || "default"}>
                {selectedAlertOrder.status}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="延迟/缺配主因" span={2}>
              {selectedAlertOrder.delay_reason || "—"}
            </Descriptions.Item>
          </Descriptions>
        )}
      </Drawer>

      <Modal
        open={dispatchModalOpen}
        width={680}
        title="推送配送企业监管通报（省医保局 / 省药监局）"
        okText="确认发送并留痕"
        confirmLoading={dispatchSubmitting}
        onOk={handleSubmitDispatch}
        onCancel={() => setDispatchModalOpen(false)}
      >
        <Space orientation="vertical" size={14} style={{ width: "100%" }}>
          <Alert
            type="info"
            showIcon
            title="支持按季度自动发送或即时邮件推送 Word / PDF 通报"
            description="数据依据湖北省医药招采子系统订单与入库记录核算；正式专网环境对接卫健委内网邮件服务直推指定协同部门邮箱。"
          />
          <Flex gap={6} wrap="wrap">
            {(dispatchData.default_recipients || []).map((rec) => (
              <Button
                key={rec.email}
                size="small"
                onClick={() =>
                  dispatchForm.setFieldsValue({
                    recipient_dept: rec.dept,
                    recipient_email: rec.email,
                    format_type: rec.default_format || "pdf",
                  })
                }
              >
                填入：{rec.dept.split("（")[0]}
              </Button>
            ))}
          </Flex>
          <Form form={dispatchForm} layout="vertical" size="small">
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="recipient_dept" label="接收协同部门" rules={[{ required: true, message: "请填写接收部门" }]}>
                  <Input placeholder="如：湖北省医疗保障局（医药价格和招标采购处）" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="recipient_email" label="接收政务邮箱" rules={[{ required: true, message: "请填写接收邮箱" }]}>
                  <Input placeholder="如：jgzcc@ybj.hubei.gov.cn" />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={8}>
                <Form.Item name="period_label" label="通报周期" rules={[{ required: true }]}>
                  <Input placeholder="2026-Q4" />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="format_type" label="附件格式">
                  <Select
                    options={[
                      { value: "pdf", label: "PDF 正式通报" },
                      { value: "docx", label: "Word 可编辑版" },
                    ]}
                  />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="schedule_mode" label="发送方式">
                  <Select
                    options={[
                      { value: "manual", label: "立即发送一次" },
                      { value: "quarterly_auto", label: "立即发送 + 每季自动推送" },
                    ]}
                  />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item name="report_title" label="通报标题">
              <Input />
            </Form.Item>
            <Form.Item name="note" label="附言说明">
              <Input.TextArea rows={2} />
            </Form.Item>
          </Form>

          {(dispatchData.items || []).length > 0 && (
            <div>
              <Text strong style={{ fontSize: 12.5, display: "block", marginBottom: 6 }}>
                最近推送记录（{dispatchData.items.length} 条）
              </Text>
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                scroll={{ y: 150 }}
                dataSource={dispatchData.items}
                columns={[
                  { title: "周期", dataIndex: "period_label", width: 78 },
                  { title: "接收部门", dataIndex: "recipient_dept", ellipsis: true },
                  { title: "邮箱", dataIndex: "recipient_email", width: 170, ellipsis: true },
                  {
                    title: "状态",
                    dataIndex: "status",
                    width: 146,
                    render: (v) => <Tag color="success" style={{ marginInlineEnd: 0, fontSize: 11 }}>{v}</Tag>,
                  },
                ]}
              />
            </div>
          )}
        </Space>
      </Modal>
    </>
  );
}

/**
 * 卫健委数据台账 · Tab 2：按药品说明书药理分类的用量同比/环比异动监测（与 MCP 工具 query_usage_anomaly 同源）。
 */
export function UsageAnomalyLedgerPanel({ data, loading, onOpenMonograph, onAskReport }) {
  const { token } = theme.useToken();
  const [catFilter, setCatFilter] = useState("");

  const sm = data?.summary || {};
  const categories = data?.categories || [];
  const topDrugs = data?.top_surge_drugs || [];
  const byRegion = data?.by_region || [];

  const filteredDrugs = useMemo(
    () => (catFilter ? topDrugs.filter((d) => d.category_l1 === catFilter) : topDrugs),
    [topDrugs, catFilter]
  );

  if (!data && !loading) {
    return <Empty description="暂无本期药品用量异动监测数据" />;
  }

  const catColumns = [
    {
      title: "说明书药理大类",
      dataIndex: "category_l1",
      key: "category_l1",
      width: 158,
      render: (v, r) => (
        <div>
          <Button
            type="link"
            style={{ padding: 0, height: "auto", fontWeight: 600, fontSize: 13 }}
            onClick={() => setCatFilter((prev) => (prev === v ? "" : v))}
          >
            {v}
          </Button>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {r.drug_type_label} · {r.drug_count} 品规
          </div>
        </div>
      ),
    },
    {
      title: "当月用量",
      dataIndex: "current_qty",
      key: "current_qty",
      width: 92,
      align: "right",
      render: (v) => <Text strong className="tabular-nums">{v}</Text>,
    },
    {
      title: "上月 / 环比",
      key: "mom",
      width: 122,
      align: "right",
      render: (_, r) => (
        <div className="tabular-nums">
          <div style={{ fontWeight: 600, color: (r.mom_pct ?? 0) >= 15 ? token.colorWarning : token.colorText }}>
            {fmtSignedPct(r.mom_pct)}
          </div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>上月 {r.prev_qty}</div>
        </div>
      ),
    },
    {
      title: `去年同期 / 同比`,
      key: "yoy",
      width: 128,
      align: "right",
      render: (_, r) => (
        <div className="tabular-nums">
          <div
            style={{
              fontWeight: 600,
              color: (r.yoy_pct ?? 0) >= 40 ? token.colorError : (r.yoy_pct ?? 0) >= 20 ? token.colorWarning : token.colorText,
            }}
          >
            {fmtSignedPct(r.yoy_pct)}
          </div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>基期 {r.yoy_qty}</div>
        </div>
      ),
    },
    {
      title: "异动等级",
      dataIndex: "alert_label",
      key: "alert_label",
      width: 92,
      align: "center",
      render: (v, r) => (
        <Tag color={ANOMALY_COLORS[r.alert_level] || "default"} style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
    {
      title: "儿童占比",
      dataIndex: "pediatric_share_pct",
      key: "pediatric_share_pct",
      width: 82,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "下月预测",
      dataIndex: "next_month_forecast_qty",
      key: "next_month_forecast_qty",
      width: 86,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}</span>,
    },
    {
      title: "说明书适应症",
      dataIndex: "monograph_basis",
      key: "monograph_basis",
      ellipsis: true,
    },
  ];

  const drugColumns = [
    {
      title: "飙升品规（点药名查说明书）",
      key: "drug",
      width: 210,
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
      width: 126,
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
      title: "库存 / 可撑",
      key: "inv",
      width: 112,
      align: "right",
      render: (_, r) => (
        <div className="tabular-nums">
          <div>{r.total_inventory}{r.pkg_unit}</div>
          <div style={{ fontSize: 11, color: r.estimated_cover_days <= 14 ? token.colorError : token.colorTextTertiary }}>
            {r.estimated_cover_days >= 999 ? "充裕" : `约 ${r.estimated_cover_days} 天`}
          </div>
        </div>
      ),
    },
    {
      title: "异动",
      dataIndex: "alert_label",
      key: "alert_label",
      width: 86,
      align: "center",
      render: (v, r) => (
        <Tag color={ANOMALY_COLORS[r.alert_level] || "default"} style={{ marginInlineEnd: 0 }}>
          {v}
        </Tag>
      ),
    },
  ];

  const regionColumns = [
    { title: data?.region_level || "区域", dataIndex: "region_name", key: "region_name" },
    {
      title: "当月用量",
      dataIndex: "current_qty",
      key: "current_qty",
      align: "right",
      width: 88,
      render: (v) => <span className="tabular-nums">{v}</span>,
    },
    {
      title: "环比",
      dataIndex: "mom_pct",
      key: "mom_pct",
      align: "right",
      width: 78,
      render: (v) => <span className="tabular-nums">{fmtSignedPct(v)}</span>,
    },
    {
      title: "同比",
      dataIndex: "yoy_pct",
      key: "yoy_pct",
      align: "right",
      width: 78,
      render: (v) => (
        <Text strong className="tabular-nums" style={{ color: (v ?? 0) >= 35 ? token.colorError : token.colorWarning }}>
          {fmtSignedPct(v)}
        </Text>
      ),
    },
  ];

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      <Row gutter={[14, 14]}>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card dsh-kpi-card--danger" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="红牌飙升药理大类" value={sm.red_alert_categories ?? 0} suffix="类" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <RiseOutlined />
              </span>
            </Flex>
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              橙牌关注 {sm.amber_alert_categories ?? 0} 类 · 共监测 {sm.total_categories ?? 0} 类
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card dsh-kpi-card--blue" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="当月整体同比" value={fmtSignedPct(sm.overall_yoy_pct)} />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <AlertOutlined />
              </span>
            </Flex>
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              基期 {data?.baseline_month || "去年同期"}（{(sm.yoy_disp_qty ?? 0).toLocaleString()}）
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title="当月整体环比" value={fmtSignedPct(sm.overall_mom_pct)} />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <ArrowRightOutlined />
              </span>
            </Flex>
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              当月 {(sm.total_disp_qty ?? 0).toLocaleString()} · 上月 {(sm.prev_disp_qty ?? 0).toLocaleString()}
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="dsh-kpi-card" size="small" loading={loading}>
            <Flex align="flex-start" justify="space-between" gap={8}>
              <Statistic title={`${sm.next_month_label || "下月"}预测消耗`} value={sm.next_month_forecast_qty ?? 0} />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <FileTextOutlined />
              </span>
            </Flex>
            <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
              基于说明书分类近 3 月动量推演
            </div>
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title={<SectionTitle icon={<RiseOutlined />} tone="blue">按说明书药理分类同环比异动监测</SectionTitle>}
        extra={
          <Space size={8}>
            {catFilter && (
              <Button size="small" onClick={() => setCatFilter("")}>
                清除大类筛选：{catFilter}
              </Button>
            )}
            <Button type="primary" size="small" icon={<FileTextOutlined />} onClick={onAskReport}>
              让智能体生成用量异动报告
            </Button>
          </Space>
        }
      >
        <Table
          size="small"
          rowKey="category_l1"
          columns={catColumns}
          dataSource={categories}
          loading={loading}
          pagination={false}
          scroll={{ x: 960 }}
        />
      </Card>

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={15}>
          <Card size="small" title={`单品规异动 Top ${filteredDrugs.length}${catFilter ? `（${catFilter}）` : ""}`}>
            <Table
              size="small"
              rowKey="std_drug_id"
              columns={drugColumns}
              dataSource={filteredDrugs}
              loading={loading}
              pagination={false}
              scroll={{ x: 640 }}
            />
          </Card>
        </Col>
        <Col xs={24} lg={9}>
          <Card size="small" title={`区域异动对比（按${data?.region_level || "区域"}）`}>
            <Table
              size="small"
              rowKey="region_id"
              columns={regionColumns}
              dataSource={byRegion}
              loading={loading}
              pagination={false}
            />
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
