import React, { useEffect, useState } from "react";
import { Button, Card, Flex, Image, Input, Segmented, Space, Table, Tag, Typography, theme } from "antd";
import { FileTextOutlined, MedicineBoxOutlined, SearchOutlined } from "@ant-design/icons";
import { api } from "../api";

const { Text } = Typography;

/**
 * 37 字段结构化说明书资料库（对应 WorkBuddy 左侧栏「资料库」入口）。
 * 支持按西药/中成药/院内制剂与关键词检索，点击任意行滑出完整 37 字段说明书抽屉。
 */
export default function DrugCatalogPanel({ onOpenMonograph }) {
  const [query, setQuery] = useState("");
  const [drugType, setDrugType] = useState("");
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const { token } = theme.useToken();

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .drugs(query)
      .then((res) => {
        if (!active) return;
        const all = res.items || [];
        setItems(drugType ? all.filter((d) => String(d.drug_type) === drugType) : all);
      })
      .catch(() => active && setItems([]))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [query, drugType]);

  const columns = [
    {
      title: "药品图片",
      dataIndex: "image_url",
      key: "image_url",
      width: 78,
      align: "center",
      render: (url, row) =>
        url ? (
          <Image
            src={url}
            alt={row.common_name}
            width={44}
            height={44}
            style={{
              objectFit: "contain",
              borderRadius: 6,
              background: "#fff",
              border: `1px solid ${token.colorBorderSecondary}`,
              padding: 2,
              display: "block",
            }}
            preview={{ zIndex: 1090 }}
          />
        ) : (
          <Flex
            align="center"
            justify="center"
            title="暂无药盒图片"
            style={{
              width: 44,
              height: 44,
              margin: "0 auto",
              borderRadius: 6,
              background: token.colorFillAlter,
              border: `1px dashed ${token.colorBorderSecondary}`,
              color: token.colorTextQuaternary,
              fontSize: 16,
            }}
          >
            <MedicineBoxOutlined />
          </Flex>
        ),
    },
    {
      title: "通用名 / 商品名",
      dataIndex: "common_name",
      key: "common_name",
      render: (_, row) => (
        <div>
          <Space size={6} wrap>
            <Text strong>{row.common_name}</Text>
            {row.trade_name && <Text type="secondary">（{row.trade_name}）</Text>}
            {row.storage_mode === "cold_chain" && <Tag color="error">2-8℃冷链</Tag>}
          </Space>
          <div style={{ fontSize: 12, color: token.colorTextTertiary, marginTop: 2 }}>
            {row.dose_form} · {row.pkg_spec} · {row.manufacturer}
          </div>
        </div>
      ),
    },
    {
      title: "治疗分类（单归属）",
      dataIndex: "category_l1",
      key: "category_l1",
      width: 170,
      render: (val, row) => (
        <div>
          <Text style={{ fontSize: 13 }}>{val}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
            {row.drug_type === "2" ? "中成药" : row.drug_type === "3" ? "院内制剂" : "西药"}
          </div>
        </div>
      ),
    },
    {
      title: "人群标签",
      key: "pop",
      width: 210,
      render: (_, row) => (
        <Space size={4} wrap>
          <Tag variant="filled">儿童：{row.pediatric_tag}</Tag>
          <Tag variant="filled">老年：{row.elderly_tag}</Tag>
        </Space>
      ),
    },
    {
      title: "批准文号 / 修订日",
      key: "license",
      width: 190,
      render: (_, row) => (
        <div className="tabular-nums">
          <div style={{ fontSize: 12, fontFamily: "monospace" }}>{row.license_info}</div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>修订 {row.amend_date}</div>
        </div>
      ),
    },
    {
      title: "操作",
      key: "op",
      align: "right",
      width: 130,
      render: (_, row) => (
        <Button size="small" icon={<FileTextOutlined />} onClick={() => onOpenMonograph?.(row.std_drug_id)}>
          37字段说明书
        </Button>
      ),
    },
  ];

  return (
    <Card
      title="AI 数智人药师 · 37 字段结构化说明书资料库"
      extra={
        <Flex align="center" gap={10} wrap="wrap">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="搜药名、商品名、批准文号或 69 码"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: 256 }}
          />
          <Segmented
            value={drugType}
            onChange={(v) => setDrugType(String(v))}
            options={[
              { label: "全部", value: "" },
              { label: "西药", value: "1" },
              { label: "中成药", value: "2" },
              { label: "院内制剂", value: "3" },
            ]}
          />
        </Flex>
      }
      styles={{ body: { padding: 0 } }}
    >
      <Table
        rowKey="std_drug_id"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={items}
        pagination={{ pageSize: 10, showTotal: (t) => `共 ${t} 个标准品规` }}
        scroll={{ x: 860 }}
      />
    </Card>
  );
}
