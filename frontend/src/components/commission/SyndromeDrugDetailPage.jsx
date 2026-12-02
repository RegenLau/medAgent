import React, { useEffect, useMemo, useState } from "react";
import { Alert, Button, Card, Col, Empty, Flex, Row, Space, Table, Tag, Tooltip, Typography, theme } from "antd";
import { BookOutlined, EnvironmentOutlined, LineChartOutlined, MedicineBoxOutlined } from "@ant-design/icons";
import { api } from "../../api";
import { SubPageHeader } from "../SubPageContext";
import { MultiLineTrendChart } from "./CommissionCharts";

const { Text } = Typography;

const SYNDROME_COLORS = {
  red: "error",
  amber: "warning",
  normal: "success",
  paused: "default",
};

function fmtSignedPct(val) {
  if (val == null || Number.isNaN(Number(val))) return "—";
  const num = Number(val);
  return `${num > 0 ? "+" : ""}${num.toFixed(1)}%`;
}

/**
 * 卫健委五大症候群预警 · 二级下钻：单一重点适应症/哨点药品整体监测数据子页面
 * 展示当月用量同比/环比、近三月走势与下月预测、各院用量与库存分布、实际处方诊断分布；
 * 右上角及页面头部可进一步进入三级下钻“完整药品说明书”。
 */
export function SyndromeDrugDetailPage({
  drugId,
  scope = "hubei",
  month = "",
  parentTabLabel = "可视化分析",
  parentSyndrome = null,
  onBack,
  onBackRoot,
  onOpenMonograph,
}) {
  const { token } = theme.useToken();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!drugId) return undefined;
    let active = true;
    setLoading(true);
    setError("");
    api
      .syndromeDrugDetail(drugId, scope, month)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err?.message || "加载单品监测数据失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [drugId, scope, month]);

  const drug = data?.drug || {};
  const sm = data?.summary || {};
  const byHospital = data?.by_hospital || [];
  const topDiagnoses = data?.top_diagnoses || [];
  const monthlySeries = data?.monthly_series || [];

  const trendData = useMemo(() => {
    const base = monthlySeries.map((pt) => ({ label: pt.month, qty: pt.qty }));
    if (base.length > 0 && data?.next_month && sm.next_month_forecast_qty != null) {
      base.push({
        label: data.next_month,
        qty: sm.next_month_forecast_qty,
        _forecast: true,
      });
    }
    return base;
  }, [monthlySeries, data?.next_month, sm.next_month_forecast_qty]);

  const hospitalColumns = [
    {
      title: "医疗机构",
      key: "hospital",
      width: 220,
      render: (_, r) => (
        <div>
          <span className="wb-hosp-name" title={r.hospital}>{r.hospital}</span>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {r.hosp_level} · {r.area_name || r.ygt_name}
          </div>
        </div>
      ),
    },
    {
      title: `当月用量 (${drug.pkg_unit || "盒"})`,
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
      width: 86,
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
      title: "处方张数",
      dataIndex: "pres_count",
      key: "pres_count",
      width: 86,
      align: "right",
      render: (v) => <span className="tabular-nums">{v} 张</span>,
    },
    {
      title: `当前库存 (${drug.pkg_unit || "盒"})`,
      dataIndex: "inventory_num",
      key: "inventory_num",
      width: 104,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}</span>,
    },
    {
      title: "预计可撑",
      dataIndex: "estimated_cover_days",
      key: "cover",
      width: 88,
      align: "right",
      render: (v) => (
        <Text
          strong={v <= 14}
          className="tabular-nums"
          style={{ color: v <= 14 ? token.colorError : v <= 30 ? token.colorWarning : token.colorTextSecondary }}
        >
          {v >= 999 ? "充裕" : `${v} 天`}
        </Text>
      ),
    },
    {
      title: "异动等级",
      dataIndex: "alert_label",
      key: "alert_label",
      width: 96,
      align: "center",
      render: (v, r) => (
        <Tag color={SYNDROME_COLORS[r.alert_level] || "default"} style={{ marginInlineEnd: 0, fontSize: 11 }}>
          {v}
        </Tag>
      ),
    },
  ];

  const diagColumns = [
    {
      title: "临床诊断",
      dataIndex: "diag_name",
      key: "diag_name",
      render: (v, r) => (
        <Flex align="center" gap={6} wrap="wrap">
          <Text strong style={{ fontSize: 12.5 }}>{v}</Text>
          {r.is_vague && (
            <Tag color="warning" style={{ marginInlineEnd: 0, fontSize: 11 }}>
              泛化/偏离诊断
            </Tag>
          )}
        </Flex>
      ),
    },
    {
      title: "处方数",
      dataIndex: "pres_count",
      key: "pres_count",
      width: 80,
      align: "right",
      render: (v) => <Text strong className="tabular-nums">{v} 张</Text>,
    },
    {
      title: "占比",
      dataIndex: "share_pct",
      key: "share_pct",
      width: 72,
      align: "right",
      render: (v) => <span className="tabular-nums">{v}%</span>,
    },
    {
      title: "基层 / 牵头院",
      key: "split",
      width: 112,
      align: "right",
      render: (_, r) => (
        <span className="tabular-nums" style={{ fontSize: 12, color: token.colorTextSecondary }}>
          {r.grassroots_count} / {r.lead_count}
        </span>
      ),
    },
  ];

  const breadcrumbs = [
    { label: "五大症候群预警", onClick: onBackRoot || onBack },
    { label: parentTabLabel, onClick: onBackRoot || onBack },
    ...(parentSyndrome ? [{ label: parentSyndrome.syndrome_name, onClick: onBack }] : []),
    { label: `${drug.common_name || drugId} 用药监测详情` },
  ];

  const accentColor =
    sm.alert_level === "red"
      ? "#dc2626"
      : sm.alert_level === "amber"
        ? "#fa8c16"
        : "#1677ff";

  return (
    <>
      <SubPageHeader
        breadcrumbs={breadcrumbs}
        title={drug.common_name ? `${drug.common_name} · 单品整体监测数据` : `药品监测详情 · ${drugId}`}
        tags={
          <Space size={6} wrap>
            {drug.spec && <Tag style={{ margin: 0 }}>{drug.spec}</Tag>}
            {drug.indication_group_label && (
              <Tag color="blue" style={{ margin: 0 }}>{drug.indication_group_label}</Tag>
            )}
            {drug.is_essential_drug && (
              <Tag color="success" style={{ margin: 0 }}>2018基药</Tag>
            )}
            {sm.alert_label && (
              <Tag color={SYNDROME_COLORS[sm.alert_level] || "default"} style={{ margin: 0 }}>
                {sm.alert_label}
              </Tag>
            )}
          </Space>
        }
        onBack={onBack}
        extra={
          <Button
            type="primary"
            icon={<BookOutlined />}
            onClick={() => onOpenMonograph?.(drugId)}
          >
            查看完整药品说明书
          </Button>
        }
      />

      {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}

      {!loading && !data && !error ? (
        <Empty description="暂无该药品监测数据" />
      ) : (
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <div className="wb-kpi-strip">
            <div className="wb-kpi-cell">
              <div className="wb-kpi-cell-head"><span>当月监测用量</span></div>
              <div className="wb-kpi-cell-val is-blue">
                <span>{sm.current_qty ?? 0}</span>
                <span className="wb-kpi-cell-unit">{drug.pkg_unit || "盒"}</span>
              </div>
              <div className="wb-kpi-cell-sub tabular-nums">
                <span>上月 {sm.prev_qty ?? 0} · 环比 {fmtSignedPct(sm.mom_pct)}</span>
              </div>
            </div>

            <div className="wb-kpi-cell">
              <div className="wb-kpi-cell-head"><span>同比增速</span></div>
              <div
                className={`wb-kpi-cell-val ${
                  sm.alert_level === "red"
                    ? "is-danger"
                    : sm.alert_level === "amber"
                      ? "is-warning"
                      : ""
                }`}
              >
                <span>{fmtSignedPct(sm.yoy_pct)}</span>
              </div>
              <div className="wb-kpi-cell-sub tabular-nums">
                <span>去年同期 {sm.yoy_qty ?? 0} {drug.pkg_unit || "盒"}</span>
              </div>
            </div>

            <div className="wb-kpi-cell">
              <div className="wb-kpi-cell-head"><span>当月门急诊处方</span></div>
              <div className="wb-kpi-cell-val">
                <span>{sm.pres_count ?? 0}</span>
                <span className="wb-kpi-cell-unit">张</span>
              </div>
              <div className="wb-kpi-cell-sub tabular-nums">
                <span>儿童占比 {sm.pediatric_share_pct ?? 0}% · 老年占比 {sm.elderly_share_pct ?? 0}%</span>
              </div>
            </div>

            <div className="wb-kpi-cell">
              <div className="wb-kpi-cell-head"><span>辖区当前总库存</span></div>
              <div className="wb-kpi-cell-val">
                <span>{sm.total_inventory ?? 0}</span>
                <span className="wb-kpi-cell-unit">{drug.pkg_unit || "盒"}</span>
              </div>
              <div className="wb-kpi-cell-sub tabular-nums">
                <span>
                  预计可撑 {sm.estimated_cover_days >= 999 ? "充裕" : `${sm.estimated_cover_days ?? 0} 天`} · {sm.hospital_count ?? 0} 家有数据医院
                </span>
              </div>
            </div>
          </div>

          <Row gutter={[16, 16]} align="stretch">
            <Col xs={24} lg={11}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                title={
                  <Flex align="center" gap={6}>
                    <LineChartOutlined style={{ color: token.colorPrimary }} />
                    <span>近三月单品用量走势与下月预测</span>
                  </Flex>
                }
                extra={
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    虚线为 {data?.next_month || "下月"} 需求预测（{sm.next_month_forecast_qty ?? 0} {drug.pkg_unit || "盒"}）
                  </Text>
                }
              >
                <MultiLineTrendChart
                  height={230}
                  data={trendData}
                  series={[
                    {
                      key: "qty",
                      label: drug.common_name || "当月用量",
                      color: accentColor,
                      unit: ` ${drug.pkg_unit || "盒"}`,
                      area: true,
                    },
                  ]}
                />
                {drug.indication_summary && (
                  <div style={{ marginTop: 12, paddingTop: 10, borderTop: `1px solid ${token.colorBorderSecondary}`, fontSize: 12, color: token.colorTextSecondary }}>
                    <Flex justify="space-between" align="center" gap={8}>
                      <span>
                        <MedicineBoxOutlined style={{ marginRight: 6, color: token.colorPrimary }} />
                        说明书适应症摘要：{drug.indication_summary}
                      </span>
                      <Button type="link" size="small" style={{ paddingInline: 0, flexShrink: 0 }} onClick={() => onOpenMonograph?.(drugId)}>
                        完整说明书 ›
                      </Button>
                    </Flex>
                  </div>
                )}
              </Card>
            </Col>

            <Col xs={24} lg={13}>
              <Card
                loading={loading}
                style={{ height: "100%" }}
                title="处方实际临床诊断分布（辅助核验）"
                extra={
                  <Tooltip title="对比基层机构与牵头医院开具该药时的诊断规范性，印证对症用药主信号">
                    <Tag color="warning" style={{ marginInlineEnd: 0, cursor: "help" }}>
                      基层泛化诊断 {sm.grassroots_vague_pct ?? 0}% vs 牵头院 {sm.lead_vague_pct ?? 0}%
                    </Tag>
                  </Tooltip>
                }
              >
                <Table
                  size="small"
                  rowKey="diag_name"
                  columns={diagColumns}
                  dataSource={topDiagnoses}
                  pagination={false}
                  locale={{ emptyText: "本期暂无处方诊断明细" }}
                />
              </Card>
            </Col>
          </Row>

          <Card
            loading={loading}
            title={
              <Flex align="center" gap={6}>
                <EnvironmentOutlined style={{ color: token.colorPrimary }} />
                <span>辖区各医疗机构分院用量与库存明细（{byHospital.length} 家）</span>
              </Flex>
            }
            extra={<Text type="secondary" style={{ fontSize: 12.5 }}>按同比增速由高到低排序 · 右上角可查看完整说明书</Text>}
          >
            <Table
              size="middle"
              rowKey="std_org_id"
              columns={hospitalColumns}
              dataSource={byHospital}
              pagination={false}
              scroll={{ x: 780 }}
              locale={{ emptyText: "辖区内暂无该药品分院上报数据" }}
            />
          </Card>
        </Space>
      )}
    </>
  );
}
