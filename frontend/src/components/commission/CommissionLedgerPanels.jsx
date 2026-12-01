import React, { useMemo, useState } from "react";
import {
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Input,
  Progress,
  Row,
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
  CheckCircleOutlined,
  ClockCircleOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  LineChartOutlined,
  RightOutlined,
  RiseOutlined,
  SearchOutlined,
  TableOutlined,
  TruckOutlined,
} from "@ant-design/icons";
import { MultiLineTrendChart, SectionTitle, TargetBar, TargetLegend } from "./CommissionCharts";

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
 * 卫健委数据台账 · Tab 1：医院采购计划与企业配送履约（只读核对表，与 MCP 工具 query_delivery_performance 同源）。
 */
export function DeliveryLedgerPanel({ data, loading, viewMode = "board", onSwitchViewMode }) {
  const { token } = theme.useToken();
  const [companyFilter, setCompanyFilter] = useState("");
  const [orderQuery, setOrderQuery] = useState("");
  const [selectedCompany, setSelectedCompany] = useState(null);
  const [selectedAlertOrder, setSelectedAlertOrder] = useState(null);

  const kpi = data?.kpi || {};
  const byCompany = data?.by_company || [];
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
      width: 186,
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
      width: 186,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 12.5 }}>{r.common_name}</Text>
          <Flex align="center" gap={5} wrap="wrap" style={{ marginTop: 3 }}>
            {r.storage_mode === "cold_chain" && (
              <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: "16px", padding: "0 5px" }}>
                冷链
              </Tag>
            )}
            <span style={{ fontSize: 11.5, color: token.colorTextTertiary }}>{r.spec}</span>
          </Flex>
        </div>
      ),
    },
    { title: "配送企业", dataIndex: "company_name", key: "company_name", width: 150 },
    {
      title: "实配 / 计划",
      key: "qty",
      width: 98,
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
      width: 104,
      align: "center",
      render: (_, r) => (
        <Flex vertical gap={3} align="center">
          <Tag color={ORDER_STATUS_COLORS[r.status] || "default"} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11 }}>
            {r.status}
          </Tag>
          <span className="tabular-nums" style={{ fontSize: 11, color: r.delivery_hours > r.sla_hours ? token.colorError : token.colorTextTertiary }}>
            {r.delivery_hours}h / {r.sla_hours}h
          </span>
        </Flex>
      ),
    },
    {
      title: "延迟 / 缺配主因（完整展示）",
      dataIndex: "delay_reason",
      key: "delay_reason",
      render: (v) => <div className="wb-cell-full-note">{v || "—"}</div>,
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

  const drawerOrderColumns = alertColumns.filter((c) => !["company_name", "detail"].includes(c.key));

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      {viewMode === "board" ? (
        <>
          <Row gutter={[14, 14]}>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card dsh-kpi-card--blue" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="整体配送完成率" value={kpi.completion_rate ?? 0} suffix="%" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <TruckOutlined />
                  </span>
                </Flex>
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span className="tabular-nums">
                    实配 {(kpi.delivered_qty ?? 0).toLocaleString()} / {(kpi.plan_qty ?? 0).toLocaleString()}
                  </span>
                  <span
                    className="tabular-nums"
                    style={{ color: (kpi.mom_completion_diff ?? 0) < 0 ? token.colorError : token.colorSuccess }}
                  >
                    {fmtSignedDiff(kpi.mom_completion_diff, "pp")}
                  </span>
                </Flex>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="平均配送时效" value={kpi.avg_delivery_hours ?? 0} suffix="小时" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <ClockCircleOutlined />
                  </span>
                </Flex>
                <Flex justify="space-between" style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  <span>共 {kpi.company_count ?? 0} 家配送企业</span>
                  <span
                    className="tabular-nums"
                    style={{ color: (kpi.mom_hours_diff ?? 0) > 0 ? token.colorWarning : token.colorSuccess }}
                  >
                    {fmtSignedDiff(kpi.mom_hours_diff, "h")}
                  </span>
                </Flex>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="按期及时率" value={kpi.on_time_rate ?? 0} suffix="%" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <CheckCircleOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>
                  计划 {kpi.order_count ?? 0} 笔 · 截至 {data?.as_of || "—"}
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card className="dsh-kpi-card dsh-kpi-card--danger" size="small" loading={loading}>
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Statistic title="超期 / 缺配告警" value={kpi.alert_orders_count ?? kpi.delayed_orders ?? 0} suffix="笔" />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <AlertOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary, whiteSpace: "nowrap" }}>
                  其中缺配或未到 <strong style={{ color: token.colorError }}>{kpi.shortfall_orders ?? 0}</strong> 笔
                </div>
              </Card>
            </Col>
          </Row>

          <Card
            size="small"
            loading={loading}
            title={<SectionTitle icon={<TruckOutlined />} tone="blue">配送企业履约综合考核排行</SectionTitle>}
            extra={
              <Flex align="center" gap={12}>
                <TargetLegend text="95% 优秀线 / 90% 及时线" />
                <Text type="secondary" style={{ fontSize: 12 }}>点击企业查超期明细</Text>
              </Flex>
            }
          >
            <div className="wb-viz-list">
              {byCompany.map((c) => {
                const compTone = c.completion_rate >= 95 ? "green" : c.completion_rate >= 90 ? "blue" : c.completion_rate >= 83 ? "amber" : "red";
                const timeTone = c.avg_delivery_hours >= 45 ? "red" : c.avg_delivery_hours >= 35 ? "amber" : "green";
                const isSelected = selectedCompany?.company_name === c.company_name;
                return (
                  <button
                    key={c.company_name}
                    type="button"
                    className={`wb-bench-row ${isSelected ? "is-selected" : ""}`}
                    onClick={() => setSelectedCompany(c)}
                  >
                    <div>
                      <span className="wb-hosp-name" title={c.company_name}>{c.company_name}</span>
                      <div style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 2 }}>
                        覆盖：{(c.cities || []).join("、") || "试点区域"} · {c.order_count} 单
                      </div>
                    </div>

                    <div>
                      <Flex justify="space-between" className="tabular-nums" style={{ fontSize: 12, marginBottom: 5 }}>
                        <span style={{ color: token.colorTextSecondary }}>配送完成率</span>
                        <span>
                          <Text strong>{c.completion_rate}%</Text>
                          {c.mom_completion_diff != null && (
                            <span style={{ fontSize: 11, marginLeft: 5, color: c.mom_completion_diff < 0 ? token.colorError : token.colorSuccess }}>
                              {c.mom_completion_diff > 0 ? "+" : ""}{c.mom_completion_diff}pp
                            </span>
                          )}
                        </span>
                      </Flex>
                      <TargetBar value={c.completion_rate} max={100} target={95} tone={compTone} />
                    </div>

                    <div>
                      <Flex justify="space-between" className="tabular-nums" style={{ fontSize: 12, marginBottom: 5 }}>
                        <span style={{ color: token.colorTextSecondary }}>按期及时率 / 时效</span>
                        <span>
                          <Text strong>{c.on_time_rate}%</Text>
                          <span style={{ fontSize: 11, marginLeft: 6, color: c.avg_delivery_hours >= 45 ? token.colorError : c.avg_delivery_hours >= 35 ? token.colorWarning : token.colorTextTertiary }}>
                            均值 {c.avg_delivery_hours}h
                          </span>
                        </span>
                      </Flex>
                      <TargetBar value={c.on_time_rate} max={100} target={90} tone={timeTone} />
                    </div>

                    <Flex vertical align="flex-end" gap={4} className="tabular-nums">
                      <Tag color={GRADE_COLORS[c.grade] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
                        {c.grade}
                      </Tag>
                      <span style={{ fontSize: 11, color: c.shortfall_orders > 0 ? token.colorError : token.colorTextTertiary }}>
                        缺配 {c.shortfall_orders} 单 · 实配 {c.delivered_qty.toLocaleString()}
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
                title={<SectionTitle icon={<EnvironmentOutlined />} tone="amber">区域横向履约对比（按{data?.region_level || "区域"}）</SectionTitle>}
              >
                <div className="wb-compare-grid wb-compare-grid--stretch">
                  {byRegion.map((r) => {
                    const tone = r.completion_rate >= 94 ? "green" : r.completion_rate >= 88 ? "blue" : "red";
                    return (
                      <div key={r.region_id} className="wb-compare-tile">
                        <div>
                          <Flex justify="space-between" align="center">
                            <span className="wb-hosp-name">{r.region_name}</span>
                            <Text type="secondary" className="tabular-nums" style={{ fontSize: 11.5 }}>{r.order_count} 单</Text>
                          </Flex>
                          <div
                            className="wb-compare-val tabular-nums"
                            style={{ color: r.completion_rate < 88 ? token.colorError : token.colorText }}
                          >
                            {r.completion_rate}%
                            <span style={{ fontSize: 11.5, fontWeight: 500, color: token.colorTextTertiary, marginLeft: 5 }}>完成率</span>
                          </div>
                        </div>
                        <div>
                          <div style={{ marginTop: 8 }}>
                            <TargetBar value={r.completion_rate} max={100} target={95} tone={tone} />
                          </div>
                          <Flex justify="space-between" className="tabular-nums" style={{ marginTop: 8, fontSize: 11.5, color: token.colorTextTertiary }}>
                            <span>及时率 <strong style={{ color: token.colorText }}>{r.on_time_rate}%</strong></span>
                            <span>平均时效 <strong style={{ color: r.avg_delivery_hours >= 40 ? token.colorWarning : token.colorText }}>{r.avg_delivery_hours} h</strong></span>
                          </Flex>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            </Col>
            <Col xs={24} lg={12}>
              <Card
                size="small"
                loading={loading}
                className="wb-stretch-card wb-stretch-card-center"
                title={<SectionTitle icon={<LineChartOutlined />} tone="blue">近三月配送完成率走势</SectionTitle>}
              >
                <MultiLineTrendChart
                  data={trendChartData}
                  height={180}
                  yMinOverride={70}
                  yMaxOverride={100}
                  valueFormatter={(v, s) => (s.key === "completion_rate" ? `${v}%` : `${v}h`)}
                  series={[
                    { key: "completion_rate", label: "配送完成率", color: "#0071e3", area: true },
                  ]}
                />
              </Card>
            </Col>
          </Row>
        </>
      ) : (
        <Card
          size="small"
          title={<SectionTitle icon={<TableOutlined />} tone="red">重点超期与缺配督办单据（{filteredAlerts.length} 笔）</SectionTitle>}
          extra={
            <Flex align="center" gap={8} wrap="wrap">
              {companyFilter && (
                <Tag color="blue" closable onClose={() => setCompanyFilter("")} style={{ marginInlineEnd: 0 }}>
                  企业：{companyFilter}
                </Tag>
              )}
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                placeholder="搜单号 / 医院 / 药品 / 配送企业"
                style={{ width: 240 }}
                value={orderQuery}
                onChange={(e) => setOrderQuery(e.target.value)}
              />
            </Flex>
          }
        >
          <Table
            size="small"
            rowKey="id"
            columns={alertColumns}
            dataSource={filteredAlerts}
            loading={loading}
            pagination={{ pageSize: 12, hideOnSinglePage: true }}
            scroll={{ x: 1100 }}
            rowClassName={() => "ds-table-row-clickable"}
            onRow={(record) => ({
              onClick: () => setSelectedAlertOrder(record),
            })}
          />
        </Card>
      )}

      <Drawer
        title={selectedCompany ? `配送企业履约明细 · ${selectedCompany.company_name}` : "配送企业履约明细"}
        open={Boolean(selectedCompany)}
        onClose={() => setSelectedCompany(null)}
        styles={{ wrapper: { width: 820 } }}
        extra={
          selectedCompany && (
            <Button
              size="small"
              onClick={() => {
                setCompanyFilter(selectedCompany.company_name);
                setSelectedCompany(null);
                onSwitchViewMode?.("table");
              }}
            >
              前往督办明细筛选该企业
            </Button>
          )
        }
      >
        {selectedCompany && (
          <Space orientation="vertical" size={14} style={{ width: "100%" }}>
            <Flex align="center" gap={8} wrap="wrap">
              <Tag color={GRADE_COLORS[selectedCompany.grade] || "default"} variant="filled">
                考核评级：{selectedCompany.grade}
              </Tag>
              <Text type="secondary" style={{ fontSize: 12.5 }}>
                覆盖区域：{(selectedCompany.cities || []).join("、") || "试点区域"}
              </Text>
            </Flex>
            <div className="wb-drawer-kpis">
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">计划单数</div>
                <div className="wb-drawer-kpi-val">{selectedCompany.order_count} 单</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">配送完成率</div>
                <div className="wb-drawer-kpi-val">{selectedCompany.completion_rate}%</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">按期及时率</div>
                <div className="wb-drawer-kpi-val">{selectedCompany.on_time_rate}%</div>
              </div>
              <div className="wb-drawer-kpi">
                <div className="wb-drawer-kpi-label">平均时效</div>
                <div className="wb-drawer-kpi-val">{selectedCompany.avg_delivery_hours} h</div>
              </div>
            </div>

            <Card size="small" title={`该企业超期与缺配督办单据（${companyAlertOrders.length} 笔）`}>
              <Table
                size="small"
                rowKey="id"
                columns={drawerOrderColumns}
                dataSource={companyAlertOrders}
                pagination={{ pageSize: 6, hideOnSinglePage: true }}
                scroll={{ x: 960 }}
                locale={{ emptyText: "该企业本期履约正常，无超期或缺配督办单据" }}
              />
            </Card>
          </Space>
        )}
      </Drawer>

      <Drawer
        title={selectedAlertOrder ? `超期/缺配单据详情 · ${selectedAlertOrder.order_no}` : "单据详情"}
        open={Boolean(selectedAlertOrder)}
        onClose={() => setSelectedAlertOrder(null)}
        styles={{ wrapper: { width: 540 } }}
      >
        {selectedAlertOrder && (
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="采购单号">{selectedAlertOrder.order_no}</Descriptions.Item>
            <Descriptions.Item label="下单日期">{selectedAlertOrder.order_date}</Descriptions.Item>
            <Descriptions.Item label="医疗机构" span={2}>
              {selectedAlertOrder.hospital}（{selectedAlertOrder.city_name} · {selectedAlertOrder.county_name}）
            </Descriptions.Item>
            <Descriptions.Item label="配送企业" span={2}>{selectedAlertOrder.company_name}</Descriptions.Item>
            <Descriptions.Item label="药品规格" span={2}>
              {selectedAlertOrder.common_name} · {selectedAlertOrder.spec}
              {selectedAlertOrder.storage_mode === "cold_chain" && (
                <Tag color="error" variant="filled" style={{ marginLeft: 8 }}>冷链</Tag>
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
              <Tag color={ORDER_STATUS_COLORS[selectedAlertOrder.status] || "default"} variant="filled">
                {selectedAlertOrder.status}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="延迟/缺配主因" span={2}>
              {selectedAlertOrder.delay_reason || "—"}
            </Descriptions.Item>
          </Descriptions>
        )}
      </Drawer>
    </Space>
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
        <Tag color={ANOMALY_COLORS[r.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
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
        <Tag color={ANOMALY_COLORS[r.alert_level] || "default"} variant="filled" style={{ marginInlineEnd: 0 }}>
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
