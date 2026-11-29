import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Image,
  Space,
  Spin,
  Switch,
  Tabs,
  Tag,
  Typography,
  theme,
} from "antd";
import { FileTextOutlined, MedicineBoxOutlined, WarningOutlined } from "@ant-design/icons";
import { api } from "../api";

const { Text, Paragraph } = Typography;

/**
 * AI 数智人药师 37 字段完整结构化说明书抽屉：
 * - 显式指定 zIndex={1060}，确保始终高于工作台顶栏；
 * - 收敛多彩标签，仅对冷链储运与禁用级风险保留红色警示；
 * - 仅在存在空置字段（如中成药）时展示空置项开关，无空置项时直接标注「37 项完备」。
 */
export default function MonographDrawer({ drugId, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState("fields");
  const [showEmpty, setShowEmpty] = useState(false);
  const { token } = theme.useToken();

  useEffect(() => {
    if (!drugId) return;
    let active = true;
    setLoading(true);
    setError("");
    setActiveTab("fields");
    setShowEmpty(false);
    api
      .monograph(drugId)
      .then((res) => active && setData(res))
      .catch((e) => active && setError(e.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [drugId]);

  const emptyCount = useMemo(() => {
    if (!data?.fields_37) return 0;
    return data.fields_37.filter((f) => !f.value).length;
  }, [data]);

  const grouped = useMemo(() => {
    const out = {};
    if (!data?.fields_37) return out;
    for (const f of data.fields_37) {
      if (emptyCount > 0 && !showEmpty && !f.value) continue;
      if (!out[f.group]) out[f.group] = [];
      out[f.group].push(f);
    }
    return out;
  }, [data, emptyCount, showEmpty]);

  return (
    <Drawer
      open={Boolean(drugId)}
      onClose={onClose}
      size="large"
      zIndex={1060}
      destroyOnHidden={false}
      title={
        <Space orientation="vertical" size={2}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>
            {data
              ? `${data.master.common_name}${data.master.trade_name ? `（${data.master.trade_name}）` : ""}`
              : "AI 数智人药师 · 37 字段说明书"}
          </span>
          {data && (
            <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
              {data.master.dose_form} · {data.master.pkg_spec} · {data.master.manufacturer} · 修订 {data.master.amend_date}
            </Text>
          )}
        </Space>
      }
      extra={
        <Button size="small" onClick={onClose}>
          关闭
        </Button>
      }
    >
      {loading && (
        <Flex align="center" justify="center" gap={10} style={{ padding: "56px 0" }}>
          <Spin />
          <Text type="secondary">正在加载 37 字段结构化说明书...</Text>
        </Flex>
      )}

      {error && <Alert type="error" showIcon title="加载失败" description={error} />}

      {data && !loading && (
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <Card size="small" style={{ background: token.colorFillAlter }}>
            <Flex gap={16} align="flex-start" wrap="wrap">
              <div style={{ flexShrink: 0 }}>
                {data.master.image_url ? (
                  <Image
                    src={data.master.image_url}
                    alt={`${data.master.common_name} 药盒图片`}
                    width={120}
                    height={120}
                    style={{
                      objectFit: "contain",
                      borderRadius: 8,
                      background: "#fff",
                      border: `1px solid ${token.colorBorderSecondary}`,
                      padding: 6,
                      display: "block",
                    }}
                    preview={{ zIndex: 1090 }}
                  />
                ) : (
                  <Flex
                    vertical
                    align="center"
                    justify="center"
                    gap={6}
                    style={{
                      width: 120,
                      height: 120,
                      borderRadius: 8,
                      background: token.colorBgContainer,
                      border: `1px dashed ${token.colorBorderSecondary}`,
                      color: token.colorTextTertiary,
                      fontSize: 12,
                    }}
                  >
                    <MedicineBoxOutlined style={{ fontSize: 24, color: token.colorTextQuaternary }} />
                    <span>暂无药盒图</span>
                  </Flex>
                )}
              </div>

              <div style={{ flex: 1, minWidth: 280 }}>
                <Space wrap size={[6, 6]} style={{ marginBottom: 10 }}>
                  <Tag variant="filled">{data.master.audit_status}</Tag>
                  <Tag variant="filled">
                    {data.master.drug_type === "2" ? "中成药" : data.master.drug_type === "3" ? "院内制剂（禁跨院调剂）" : "西药"}
                  </Tag>
                  {data.master.storage_mode === "cold_chain" && <Tag color="error">2-8℃ 冷链储运</Tag>}
                  <Tag color={data.master.pediatric_tag === "禁用" ? "error" : undefined} variant="filled">
                    儿童：{data.master.pediatric_tag}
                  </Tag>
                  <Tag color={data.master.pregnancy_tag === "禁用" ? "error" : undefined} variant="filled">
                    孕哺：{data.master.pregnancy_tag}
                  </Tag>
                  <Tag variant="filled">老年：{data.master.elderly_tag}</Tag>
                </Space>

                <Descriptions
                  size="small"
                  column={2}
                  bordered
                  styles={{ label: { whiteSpace: "nowrap", padding: "6px 10px" }, content: { padding: "6px 10px" } }}
                >
                  <Descriptions.Item label="批准文号">
                    <Text code style={{ whiteSpace: "nowrap" }}>{data.master.license_info}</Text>
                  </Descriptions.Item>
                  <Descriptions.Item label="69 条码">
                    <Text code style={{ whiteSpace: "nowrap" }}>{data.master.barcode_69}</Text>
                  </Descriptions.Item>
                  <Descriptions.Item label="医保编码" span={2}>
                    <Text code>{data.master.medicare_code}</Text>
                  </Descriptions.Item>
                  <Descriptions.Item label="治疗大类">{data.master.category_l1}</Descriptions.Item>
                  <Descriptions.Item label="储运要求">{data.master.storage_note}</Descriptions.Item>
                </Descriptions>
              </div>
            </Flex>

            {data.population_fallback_note && (
              <Alert
                type="info"
                showIcon
                style={{ marginTop: 10 }}
                title={data.population_fallback_note}
              />
            )}
          </Card>

          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            tabBarExtraContent={
              activeTab === "fields" ? (
                emptyCount > 0 ? (
                  <Space size={6}>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      显示空置项（{emptyCount}）
                    </Text>
                    <Switch size="small" checked={showEmpty} onChange={setShowEmpty} />
                  </Space>
                ) : (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    37 项全量完备
                  </Text>
                )
              ) : null
            }
            items={[
              {
                key: "fields",
                label: (
                  <Space size={4}>
                    <FileTextOutlined />
                    <span>结构化字段（{data.fields_count}）</span>
                  </Space>
                ),
                children: (
                  <Space orientation="vertical" size={14} style={{ width: "100%" }}>
                    {Object.entries(grouped).map(([groupName, fields]) => (
                      <Card
                        key={groupName}
                        size="small"
                        title={<span style={{ fontSize: 13 }}>{groupName}</span>}
                        styles={{ body: { padding: 0 } }}
                      >
                        <Descriptions column={1} size="small" bordered styles={{ label: { width: 170 } }}>
                          {fields.map((f) => {
                            const isWarn = (f.key === "warnings" || f.key === "contraindication") && f.value;
                            return (
                              <Descriptions.Item
                                key={f.key}
                                label={
                                  <Space orientation="vertical" size={2}>
                                    <Text strong={Boolean(isWarn)} type={isWarn ? "danger" : undefined}>
                                      #{f.order} {f.label}
                                    </Text>
                                    <Text type="secondary" style={{ fontSize: 11, fontFamily: "monospace" }}>
                                      {f.key}
                                    </Text>
                                  </Space>
                                }
                              >
                                <Paragraph
                                  style={{
                                    margin: 0,
                                    fontSize: 13,
                                    color: isWarn
                                      ? token.colorError
                                      : f.value
                                      ? token.colorText
                                      : token.colorTextTertiary,
                                  }}
                                >
                                  {f.value || "（该剂型/中成药说明书未单列此项）"}
                                </Paragraph>
                              </Descriptions.Item>
                            );
                          })}
                        </Descriptions>
                      </Card>
                    ))}
                  </Space>
                ),
              },
              {
                key: "ddi",
                label: (
                  <Space size={5}>
                    <WarningOutlined />
                    <span>相互作用</span>
                    {data.ddi_rules.length > 0 && (
                      <Badge count={data.ddi_rules.length} size="small" color={token.colorError} />
                    )}
                  </Space>
                ),
                children:
                  data.ddi_rules.length === 0 ? (
                    <Empty description="当前规则库无高危联用记录，临床请以完整说明书为准" />
                  ) : (
                    <Space orientation="vertical" size={10} style={{ width: "100%" }}>
                      {data.ddi_rules.map((r) => (
                        <Card key={r.id} size="small">
                          <Flex align="center" justify="space-between" gap={8}>
                            <Text strong>
                              {r.drug_a_common} ＋ {r.drug_b_common}
                            </Text>
                            <Tag color={r.risk_level === "禁用" || r.risk_level === "重度" ? "error" : "default"}>
                              {r.risk_level}
                            </Tag>
                          </Flex>
                          <Paragraph style={{ marginTop: 8, marginBottom: 4, fontSize: 13 }}>{r.detail}</Paragraph>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            依据：{r.monograph_basis} · 来源：{r.source_hospital}
                          </Text>
                        </Card>
                      ))}
                    </Space>
                  ),
              },
              {
                key: "stock",
                label: `各院实时库存（${data.hospital_stocks.length}）`,
                children: (
                  <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                    {data.hospital_stocks.map((s) => (
                      <Card key={s.std_org_id} size="small">
                        <Flex align="center" justify="space-between" gap={12}>
                          <div>
                            <Space size={6}>
                              <Text strong>{s.dept_name}</Text>
                              <Tag variant="filled">{s.hosp_level}</Tag>
                            </Space>
                            <div style={{ marginTop: 4, fontSize: 12, color: token.colorTextTertiary }}>
                              {s.ygt_name} · 批号 {s.batch_no} · 效期至 {s.expire_date}（剩{" "}
                              {s.remaining_days_left ?? s.remaining_days_raw} 天）
                            </div>
                          </div>
                          <div style={{ textAlign: "right" }} className="tabular-nums">
                            <div
                              style={{
                                fontSize: 17,
                                fontWeight: 600,
                                color: s.inventory_num === 0 ? token.colorError : token.colorText,
                              }}
                            >
                              {s.inventory_num} {data.master.pkg_unit}
                            </div>
                            <Text type="secondary" style={{ fontSize: 11 }}>
                              预警线 {s.threshold_num}
                            </Text>
                          </div>
                        </Flex>
                      </Card>
                    ))}
                  </Space>
                ),
              },
            ]}
          />

          <Text type="secondary" style={{ fontSize: 12 }}>
            数据底座：{data.source_system}
          </Text>
        </Space>
      )}
    </Drawer>
  );
}
