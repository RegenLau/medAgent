import React, { useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Input,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  theme,
} from "antd";
import {
  AlertOutlined,
  BankOutlined,
  CheckCircleOutlined,
  FileTextOutlined,
  RightOutlined,
  SearchOutlined,
} from "@ant-design/icons";

const { Text } = Typography;

const LEVEL_META = {
  red: { color: "error", label: "短缺高危（<7天）" },
  amber: { color: "warning", label: "储备偏紧（7–14天）" },
  intra_adjustable: { color: "cyan", label: "县内可调剂（无需省级告警）" },
  normal: { color: "success", label: "宏观储备平稳" },
};

const WATCH_CAT_COLORS = {
  易短缺药品目录: "volcano",
  急抢救关键药品: "error",
  季节性重点药品: "blue",
};

/**
 * 卫健委省级短缺药储备预警：
 * 聚焦易短缺药品目录、急抢救关键药品与季节性重点药品，按省—市州—区县宏观大盘监测，
 * 过滤县域内部可调剂的个别医院零散缺货，仅在县/市/省大盘低于警戒线时触发省级预警。
 */
export default function ShortageReservePanel({
  data,
  loading,
  level = "county",
  onChangeLevel,
  watchCategory = "",
  onChangeWatchCategory,
  onOpenMonograph,
  onAskReport,
}) {
  const { token } = theme.useToken();
  const [riskFilter, setRiskFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedRow, setSelectedRow] = useState(null);

  const sm = data?.summary || {};
  const byCategory = data?.by_category || [];
  const items = data?.items || [];

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((r) => {
      if (riskFilter === "provincial_alert" && !r.provincial_alert) return false;
      if (riskFilter === "red" && r.alert_level !== "red") return false;
      if (riskFilter === "intra_adjustable" && r.alert_level !== "intra_adjustable") return false;
      if (q) {
        const hay = `${r.region_name} ${r.city_name} ${r.county_name} ${r.common_name} ${r.trade_name || ""} ${r.watch_category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, riskFilter, query]);

  if (!data && !loading) {
    return <Empty description="暂无本期短缺药宏观储备预警数据" />;
  }

  const columns = [
    {
      title: level === "province" ? "汇总范围" : level === "city" ? "市州大盘" : "市州 · 区县大盘",
      key: "region",
      width: 176,
      render: (_, r) => (
        <div>
          <Text strong style={{ fontSize: 13 }}>{r.region_name}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            覆盖 {r.org_total} 家机构 · {r.source_tag}
          </div>
        </div>
      ),
    },
    {
      title: "重点药品（查说明书）",
      key: "drug",
      width: 210,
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
          <Flex gap={4} wrap="wrap" style={{ marginTop: 3 }}>
            <Tag color={WATCH_CAT_COLORS[r.watch_category] || "default"} style={{ marginInlineEnd: 0, fontSize: 10.5 }}>
              {r.watch_category}
            </Tag>
            {r.storage_mode === "cold_chain" && (
              <Tag color="error" style={{ marginInlineEnd: 0, fontSize: 10.5 }}>冷链</Tag>
            )}
          </Flex>
        </div>
      ),
    },
    {
      title: "区域总库存",
      dataIndex: "total_stock",
      key: "total_stock",
      width: 108,
      align: "right",
      render: (v, r) => (
        <Text strong className="tabular-nums">
          {v} {r.pkg_unit}
        </Text>
      ),
    },
    {
      title: "区域日均消耗",
      dataIndex: "daily_consumption",
      key: "daily_consumption",
      width: 110,
      align: "right",
      render: (v, r) => <span className="tabular-nums">{v} {r.pkg_unit}/日</span>,
    },
    {
      title: "区域可保障",
      dataIndex: "cover_days",
      key: "cover_days",
      width: 102,
      align: "right",
      render: (v, r) => (
        <Text
          strong
          className="tabular-nums"
          style={{
            color:
              r.alert_level === "red"
                ? token.colorError
                : r.alert_level === "amber"
                  ? token.colorWarning
                  : token.colorSuccess,
          }}
        >
          {v >= 999 ? "充裕" : `${v} 天`}
        </Text>
      ),
    },
    {
      title: "宏观预警判定",
      key: "alert_label",
      width: 184,
      render: (_, r) => (
        <Tag color={LEVEL_META[r.alert_level]?.color || "default"} style={{ marginInlineEnd: 0 }}>
          {r.alert_label}
        </Tag>
      ),
    },
    {
      title: "分级处置建议",
      dataIndex: "advice",
      key: "advice",
      render: (v) => <div className="wb-cell-full-note">{v}</div>,
    },
    {
      title: "",
      key: "detail",
      width: 52,
      align: "right",
      render: () => (
        <span className="wb-row-hint">
          详情 <RightOutlined style={{ fontSize: 10 }} />
        </span>
      ),
    },
  ];

  return (
    <Space orientation="vertical" size={16} style={{ width: "100%" }}>
      <Alert
        type="info"
        showIcon
        icon={<BankOutlined />}
        title="省级宏观保供定位：看全省、市州、区县大盘库存，不铺陈单家基层卫生院细碎库存"
        description={data?.methodology_note}
      />

      <div className="wb-kpi-strip">
        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${riskFilter === "red" ? "is-selected" : ""}`}
          onClick={() => setRiskFilter((v) => (v === "red" ? "all" : "red"))}
        >
          <div className="wb-kpi-cell-head"><span>区域短缺高危（&lt;7天）</span><span className="wb-kpi-cell-action">筛选 ›</span></div>
          <div className="wb-kpi-cell-val is-danger">
            <span>{sm.red_count ?? 0}</span>
            <span className="wb-kpi-cell-unit">项</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>需跨县/跨市应急调剂或省招采保供</span>
          </div>
        </button>

        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${riskFilter === "provincial_alert" ? "is-selected" : ""}`}
          onClick={() => setRiskFilter((v) => (v === "provincial_alert" ? "all" : "provincial_alert"))}
        >
          <div className="wb-kpi-cell-head"><span>省级重点关注（高危+偏紧）</span><span className="wb-kpi-cell-action">关注 ›</span></div>
          <div className="wb-kpi-cell-val is-warning">
            <span>{(sm.red_count ?? 0) + (sm.amber_count ?? 0)}</span>
            <span className="wb-kpi-cell-unit">项</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>其中储备偏紧（7–14天）{sm.amber_count ?? 0} 项</span>
          </div>
        </button>

        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${riskFilter === "intra_adjustable" ? "is-selected" : ""}`}
          onClick={() => setRiskFilter((v) => (v === "intra_adjustable" ? "all" : "intra_adjustable"))}
        >
          <div className="wb-kpi-cell-head"><span>县内可调剂（已过滤）</span><span className="wb-kpi-cell-action">查看 ›</span></div>
          <div className="wb-kpi-cell-val is-blue">
            <span>{sm.intra_adjustable_count ?? 0}</span>
            <span className="wb-kpi-cell-unit">项</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>县内中心药房可自行调剂，不向省级告警</span>
          </div>
        </button>

        <button
          type="button"
          className={`wb-kpi-cell is-clickable ${riskFilter === "all" && !watchCategory ? "is-selected" : ""}`}
          onClick={() => {
            setRiskFilter("all");
            onChangeWatchCategory?.("");
          }}
        >
          <div className="wb-kpi-cell-head"><span>重点监测目录品种</span><span className="wb-kpi-cell-action">全部 ›</span></div>
          <div className="wb-kpi-cell-val">
            <span>{sm.watched_drug_count ?? 0}</span>
            <span className="wb-kpi-cell-unit">种</span>
          </div>
          <div className="wb-kpi-cell-sub">
            <span>覆盖易短缺 / 急抢救 / 季节性三类目录</span>
          </div>
        </button>
      </div>

      {byCategory.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
          {byCategory.map((c) => {
            const active = watchCategory === c.watch_category;
            return (
              <Card
                key={c.watch_category}
                size="small"
                hoverable
                onClick={() => onChangeWatchCategory?.(active ? "" : c.watch_category)}
                style={{
                  borderColor: active ? token.colorPrimary : undefined,
                  background: active ? token.colorPrimaryBg : undefined,
                }}
              >
                <Flex justify="space-between" align="center" style={{ marginBottom: 6 }}>
                  <Tag color={WATCH_CAT_COLORS[c.watch_category] || "default"} style={{ marginInlineEnd: 0 }}>
                    {c.watch_category}
                  </Tag>
                  <Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>
                    共 {c.total_count} 项
                  </Text>
                </Flex>
                <Flex gap={12} className="tabular-nums" style={{ fontSize: 12.5 }}>
                  <span>高危 <strong style={{ color: token.colorError }}>{c.red_count}</strong></span>
                  <span>偏紧 <strong style={{ color: token.colorWarning }}>{c.amber_count}</strong></span>
                  <span>县内可调 <strong style={{ color: token.colorPrimary }}>{c.intra_adjustable_count}</strong></span>
                </Flex>
              </Card>
            );
          })}
        </div>
      )}

      <Card className="wb-query-card">
        <div className="wb-query-grid">
          <div className="wb-query-fields">
            <div className="wb-query-item">
              <span className="wb-query-label">宏观层级</span>
              <Radio.Group
                optionType="button"
                buttonStyle="solid"
                value={level}
                onChange={(e) => onChangeLevel?.(e.target.value)}
                options={[
                  { value: "province", label: "全省大盘" },
                  { value: "city", label: "市州大盘" },
                  { value: "county", label: "区县大盘" },
                ]}
              />
            </div>
            <div className="wb-query-item">
              <span className="wb-query-label">重点目录</span>
              <Select
                style={{ width: 170 }}
                value={watchCategory}
                onChange={(v) => onChangeWatchCategory?.(v)}
                options={[
                  { value: "", label: "全部三类重点目录" },
                  { value: "易短缺药品目录", label: "易短缺药品目录" },
                  { value: "急抢救关键药品", label: "急抢救关键药品" },
                  { value: "季节性重点药品", label: "季节性重点药品" },
                ]}
              />
            </div>
            <div className="wb-query-item">
              <span className="wb-query-label">预警级别</span>
              <Select
                style={{ width: 186 }}
                value={riskFilter}
                onChange={setRiskFilter}
                options={[
                  { value: "all", label: "全部宏观储备状态" },
                  { value: "provincial_alert", label: "仅看省级预警（高危+偏紧）" },
                  { value: "red", label: "仅看短缺高危（<7天）" },
                  { value: "intra_adjustable", label: "仅看县内可调剂项" },
                ]}
              />
            </div>
            <div className="wb-query-item">
              <span className="wb-query-label">关键词</span>
              <Input
                allowClear
                prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
                placeholder="市州 / 区县 / 药品名"
                style={{ width: 200 }}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          <Button
            onClick={() => {
              onChangeWatchCategory?.("");
              setRiskFilter("all");
              setQuery("");
            }}
          >
            重置
          </Button>
        </div>
      </Card>

      <Card loading={loading}>
        <div className="wb-table-toolbar">
          <Flex align="center" gap={8}>
            <AlertOutlined style={{ color: token.colorError }} />
            <Text strong style={{ fontSize: 15 }}>
              短缺药宏观储备预警大盘（{filteredItems.length} 项）
            </Text>
          </Flex>
          {onAskReport && (
            <Button
              type="primary"
              ghost
              size="small"
              icon={<FileTextOutlined />}
              onClick={() =>
                onAskReport(
                  "请聚焦易短缺药品目录、急抢救关键药品及季节性重点药品，从省—市州—区县宏观大盘视角生成短缺药储备预警与跨市县保供建议单（区分县内可自行调剂与需省级干预的短缺高危县域）。"
                )
              }
            >
              生成短缺药宏观预警专报
            </Button>
          )}
        </div>
        <Table
          size="middle"
          rowKey="id"
          columns={columns}
          dataSource={filteredItems}
          pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (t) => `共 ${t} 项区域大盘记录` }}
          scroll={{ x: 960 }}
          rowClassName={() => "ds-table-row-clickable"}
          onRow={(record) => ({
            onClick: () => setSelectedRow(record),
          })}
        />
      </Card>

      <Drawer
        open={Boolean(selectedRow)}
        onClose={() => setSelectedRow(null)}
        width={560}
        title={selectedRow ? `${selectedRow.region_name} · ${selectedRow.common_name}` : "宏观储备预警详情"}
      >
        {selectedRow && (
          <Space orientation="vertical" size={16} style={{ width: "100%" }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="区域层级">{selectedRow.region_name}</Descriptions.Item>
              <Descriptions.Item label="重点目录">
                <Tag color={WATCH_CAT_COLORS[selectedRow.watch_category] || "default"} style={{ marginInlineEnd: 0 }}>
                  {selectedRow.watch_category}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="药品规格">{selectedRow.spec}</Descriptions.Item>
              <Descriptions.Item label="区域总库存">
                <strong>{selectedRow.total_stock} {selectedRow.pkg_unit}</strong>
              </Descriptions.Item>
              <Descriptions.Item label="日均消耗">{selectedRow.daily_consumption} {selectedRow.pkg_unit}/日</Descriptions.Item>
              <Descriptions.Item label="可保障天数">
                <Tag color={LEVEL_META[selectedRow.alert_level]?.color || "default"} style={{ marginInlineEnd: 0 }}>
                  {selectedRow.cover_days >= 999 ? "充裕" : `${selectedRow.cover_days} 天`} · {selectedRow.alert_label}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="牵头院可调余量" span={2}>
                {selectedRow.lead_surplus_qty} {selectedRow.pkg_unit}（辖区共 {selectedRow.org_total} 家机构，其中 {selectedRow.low_org_count} 家库存偏低）
              </Descriptions.Item>
              <Descriptions.Item label="省级处置建议" span={2}>
                {selectedRow.advice}
              </Descriptions.Item>
            </Descriptions>

            {selectedRow.alert_level === "intra_adjustable" && (
              <Alert
                type="success"
                showIcon
                icon={<CheckCircleOutlined />}
                title="县内余缺可自行平衡"
                description="该区域内虽有个别医疗机构库存偏低，但县域汇总库存及牵头医院余量充足，由当地中心药房内部调剂即可，无需省级重复预警。"
              />
            )}

            {Array.isArray(selectedRow.org_breakdown) && selectedRow.org_breakdown.length > 0 && (
              <Card size="small" title="县内储备分布参考（核对内部余缺用）">
                <Table
                  size="small"
                  pagination={false}
                  rowKey="std_org_id"
                  dataSource={selectedRow.org_breakdown}
                  columns={[
                    { title: "机构", dataIndex: "hospital", key: "hospital" },
                    { title: "级别", dataIndex: "hosp_level", key: "hosp_level", width: 64 },
                    { title: "现存", dataIndex: "stock", key: "stock", align: "right", width: 72 },
                    { title: "30日消耗", dataIndex: "expend_30d", key: "expend_30d", align: "right", width: 84 },
                  ]}
                />
              </Card>
            )}
          </Space>
        )}
      </Drawer>
    </Space>
  );
}
