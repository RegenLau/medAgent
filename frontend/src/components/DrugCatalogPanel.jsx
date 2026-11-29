import React, { useEffect, useState } from "react";
import { Button, Card, Flex, Image, Input, Segmented, Space, Table, Tag, Typography, theme } from "antd";
import { FileTextOutlined, MedicineBoxOutlined, SearchOutlined } from "@ant-design/icons";
import { api } from "../api";

const { Text } = Typography;

function drugTypeLabel(drugType) {
  if (drugType === "2") return "中成药";
  if (drugType === "3") return "中草药";
  return "西药";
}

/**
 * 37 字段结构化说明书资料库。
 * - 省端（未传 orgId）：展示省平台标准品规与 37 字段说明书。
 * - 医院端（传入 orgId）：直接展示当前医院的院内目录、实时库存、采购与配送数据及 37 字段说明书。
 */
export default function DrugCatalogPanel({ onOpenMonograph, orgId = "", orgName = "", refreshKey = 0 }) {
  const [query, setQuery] = useState("");
  const [drugType, setDrugType] = useState("");
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const { token } = theme.useToken();
  const isHospitalMode = Boolean(orgId);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .drugs(query, "", orgId, drugType)
      .then((res) => {
        if (!active) return;
        setItems(res.items || []);
      })
      .catch(() => active && setItems([]))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [query, drugType, orgId, refreshKey]);

  const baseColumns = [
    {
      title: "药品信息",
      dataIndex: "common_name",
      key: "common_name",
      render: (_, row) => (
        <Flex align="center" gap={10}>
          {row.image_url ? (
            <Image
              src={row.image_url}
              alt={row.common_name}
              width={42}
              height={42}
              style={{
                objectFit: "contain",
                borderRadius: 6,
                background: "#fff",
                border: `1px solid ${token.colorBorderSecondary}`,
                padding: 2,
                display: "block",
                flexShrink: 0,
              }}
              preview={{ zIndex: 1090 }}
            />
          ) : (
            <Flex
              align="center"
              justify="center"
              title="暂无药盒图片"
              style={{
                width: 42,
                height: 42,
                borderRadius: 6,
                background: token.colorFillAlter,
                border: `1px dashed ${token.colorBorderSecondary}`,
                color: token.colorTextQuaternary,
                fontSize: 16,
                flexShrink: 0,
              }}
            >
              <MedicineBoxOutlined />
            </Flex>
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <Space size={6} wrap>
              <Text strong>{row.common_name}</Text>
              {row.trade_name && <Text type="secondary">（{row.trade_name}）</Text>}
              {row.storage_mode === "cold_chain" && (
                <Tag color="error" style={{ marginInlineEnd: 0 }}>
                  2-8℃冷链
                </Tag>
              )}
            </Space>
            <div style={{ fontSize: 12, color: token.colorTextTertiary, marginTop: 2 }}>
              {row.dose_form} · {row.pkg_spec} · {row.manufacturer}
            </div>
            {isHospitalMode && (
              <div className="tabular-nums" style={{ fontSize: 11, color: token.colorTextQuaternary, marginTop: 1 }}>
                <span style={{ fontFamily: "monospace" }}>{row.license_info}</span> · 修订 {row.amend_date}
              </div>
            )}
          </div>
        </Flex>
      ),
    },
    {
      title: "治疗分类",
      dataIndex: "category_l1",
      key: "category_l1",
      width: 132,
      render: (val, row) => (
        <div>
          <Text style={{ fontSize: 13 }}>{val}</Text>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{drugTypeLabel(row.drug_type)}</div>
        </div>
      ),
    },
  ];

  const hospitalColumns = [
    {
      title: "本院库存 / 效期",
      key: "hospital_stock",
      width: 168,
      render: (_, row) => {
        if (row.snapshot_rows > 1) {
          return (
            <div>
              <Tag color="warning" variant="filled" style={{ marginInlineEnd: 0 }}>
                多批口径待核
              </Tag>
              {row.expire_date && (
                <div style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 2 }}>
                  最早效期 {row.expire_date}
                </div>
              )}
            </div>
          );
        }
        if (row.inventory_num == null) {
          return <Text type="secondary" style={{ fontSize: 12 }}>暂无库存快照</Text>;
        }
        const qty = Number(row.inventory_num);
        const threshold = Number(row.threshold_num ?? 0);
        const isZero = qty <= 0;
        const isLow = !isZero && threshold > 0 && qty <= threshold;
        const nearExpiry = row.expiry_days_left != null && Number(row.expiry_days_left) < 90;
        return (
          <div className="tabular-nums">
            <Space size={6} wrap>
              <Text strong={isZero || isLow} type={isZero ? "danger" : isLow ? "warning" : undefined}>
                {qty} {row.pkg_unit}
              </Text>
              {isZero && (
                <Tag color="error" variant="filled" style={{ marginInlineEnd: 0 }}>
                  零库存
                </Tag>
              )}
              {isLow && (
                <Tag color="warning" variant="filled" style={{ marginInlineEnd: 0 }}>
                  低于预警线
                </Tag>
              )}
            </Space>
            <div style={{ fontSize: 11, color: nearExpiry ? token.colorWarningText : token.colorTextTertiary, marginTop: 2 }}>
              预警 {threshold} · 效期 {row.expire_date || "-"}
            </div>
          </div>
        );
      },
    },
    {
      title: "院内编码 / 配送",
      key: "hospital_dir",
      width: 170,
      render: (_, row) => (
        <div className="tabular-nums">
          <Space size={6} wrap>
            <Text style={{ fontSize: 12, fontFamily: "monospace" }}>{row.his_code || row.province_id || "-"}</Text>
            {row.purchase_price != null && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                ¥{Number(row.purchase_price).toFixed(2)}
              </Text>
            )}
          </Space>
          <div
            style={{
              fontSize: 11,
              color: token.colorTextTertiary,
              marginTop: 2,
              maxWidth: 156,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={row.company_name_ps || ""}
          >
            {row.company_name_ps || "-"}
          </div>
        </div>
      ),
    },
  ];

  const provinceColumns = [
    {
      title: "人群标签",
      key: "pop",
      width: 168,
      render: (_, row) => (
        <Space size={4} wrap>
          <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
            儿童：{row.pediatric_tag}
          </Tag>
          <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
            老年：{row.elderly_tag}
          </Tag>
        </Space>
      ),
    },
    {
      title: "批准文号 / 修订日",
      key: "license",
      width: 168,
      render: (_, row) => (
        <div className="tabular-nums">
          <div style={{ fontSize: 12, fontFamily: "monospace" }}>{row.license_info}</div>
          <div style={{ fontSize: 11, color: token.colorTextTertiary }}>修订 {row.amend_date}</div>
        </div>
      ),
    },
  ];

  const columns = [
    ...baseColumns,
    ...(isHospitalMode ? hospitalColumns : provinceColumns),
    {
      title: "操作",
      key: "op",
      align: "right",
      width: 108,
      render: (_, row) => (
        <Button size="small" icon={<FileTextOutlined />} onClick={() => onOpenMonograph?.(row.std_drug_id)}>
          说明书
        </Button>
      ),
    },
  ];

  const cardTitle = isHospitalMode ? `${orgName ? `${orgName}药品目录` : "本院药品目录"}` : "标准药品说明书资料库";

  return (
    <Card
      title={cardTitle}
      extra={
        <Flex align="center" gap={8} wrap="wrap">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder={isHospitalMode ? "搜药名、HIS 编码或文号" : "搜药名、批准文号或 69 码"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ width: 224 }}
          />
          <Segmented
            value={drugType}
            onChange={(v) => setDrugType(String(v))}
            options={[
              { label: "全部", value: "" },
              { label: "西药", value: "1" },
              { label: "中成药", value: "2" },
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
        pagination={{
          pageSize: 10,
          showTotal: (t) => (isHospitalMode ? `共 ${t} 个本院品规` : `共 ${t} 个标准品规`),
        }}
        scroll={{ x: 760 }}
      />
    </Card>
  );
}
