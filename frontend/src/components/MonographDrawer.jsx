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
  Tabs,
  Tag,
  Typography,
  theme,
} from "antd";
import { CloseOutlined, FileTextOutlined, MedicineBoxOutlined, WarningOutlined } from "@ant-design/icons";
import { api } from "../api";

const { Text, Paragraph } = Typography;

/**
 * 将后台 37 个结构化说明书字段按国家药监局标准药品说明书顺序拼装为连贯阅读栏目，
 * 不向业务用户暴露后台字段序号与英文键名。
 */
function buildInsertDocument(data) {
  if (!data?.fields_37) return { warnings: "", metaDates: "", presType: "", sections: [] };
  const fmap = Object.fromEntries(data.fields_37.map((f) => [f.key, (f.value || "").trim()]));

  // 1. 【药品名称】：按分号折行，避免重复显示通用名与英文名
  const nameLines = [];
  if (fmap.drugName) {
    for (const part of fmap.drugName.split(/[；;]+/).map((s) => s.trim()).filter(Boolean)) {
      nameLines.push(part);
    }
  } else if (fmap.commonName) {
    nameLines.push(`通用名称：${fmap.commonName}`);
  }
  if (fmap.en && !nameLines.some((line) => line.includes(fmap.en) || line.startsWith("英文"))) {
    nameLines.push(`英文名称：${fmap.en}`);
  }

  // 2. 【药品上市许可持有人】：合并持有人名称与境内联系机构并去重
  const mahLines = [];
  const mahTitle = fmap.mahFullName || fmap.mahName;
  if (mahTitle) mahLines.push(`名称：${mahTitle}`);
  if (fmap.domesticContact && fmap.domesticContact !== mahTitle) {
    mahLines.push(`境内联系机构：${fmap.domesticContact}`);
  }

  // 3. 【生产企业】：合并企业名称、电话与传真
  const entLines = [];
  if (fmap.enterpriseName) entLines.push(`企业名称：${fmap.enterpriseName}`);
  if (fmap.mahPhone) entLines.push(`电话号码：${fmap.mahPhone}`);
  if (fmap.mahFax) entLines.push(`传真号码：${fmap.mahFax}`);

  const rawSections = [
    { key: "drugName", title: "药品名称", body: nameLines.join("\n") },
    { key: "ingredients", title: "成份", body: fmap.ingredients },
    { key: "characters", title: "性状", body: fmap.characters },
    { key: "functionCategory", title: "作用类别", body: fmap.functionCategory },
    { key: "indication", title: data.display_indication_label || "适应症", body: fmap.indication },
    { key: "spec", title: "规格", body: fmap.spec },
    { key: "dosage", title: "用法用量", body: fmap.dosage },
    { key: "adverseReaction", title: "不良反应", body: fmap.adverseReaction },
    { key: "contraindication", title: "禁忌", body: fmap.contraindication, emphasizeDanger: true },
    { key: "precaution", title: "注意事项", body: fmap.precaution },
    { key: "warningsPregnancy", title: "孕妇及哺乳期妇女用药", body: fmap.warningsPregnancy },
    { key: "warningsChildren", title: "儿童用药", body: fmap.warningsChildren },
    { key: "warningsOlder", title: "老年用药", body: fmap.warningsOlder },
    { key: "warningsSpecial", title: "其他特殊人群用药", body: fmap.warningsSpecial },
    { key: "interaction", title: "药物相互作用", body: fmap.interaction },
    { key: "overUse", title: "药物过量", body: fmap.overUse },
    { key: "clinicalResearch", title: "临床试验", body: fmap.clinicalResearch },
    { key: "toxicology", title: "药理毒理", body: fmap.toxicology },
    { key: "dmpk", title: "药代动力学", body: fmap.dmpk },
    { key: "storage", title: "贮藏", body: fmap.storage },
    { key: "packageMethod", title: "包装", body: fmap.packageMethod },
    { key: "expireDate", title: "有效期", body: fmap.expireDate },
    { key: "executiveStandard", title: "执行标准", body: fmap.executiveStandard },
    { key: "licenseInfo", title: "批准文号", body: fmap.licenseInfo },
    { key: "mah", title: "药品上市许可持有人", body: mahLines.join("\n") },
    { key: "enterprise", title: "生产企业", body: entLines.join("\n") },
  ];

  const dates = [];
  if (fmap.approvalDate) dates.push(`核准日期：${fmap.approvalDate}`);
  if (fmap.amendDate) dates.push(`修改日期：${fmap.amendDate}`);

  return {
    warnings: fmap.warnings || "",
    metaDates: dates.join("　｜　"),
    presType: fmap.presType || fmap.isRx || "",
    sections: rawSections.filter((s) => Boolean(s.body)),
  };
}

/**
 * 药品详情与电子说明书抽屉：
 * - 显式指定 zIndex={1060}，确保始终高于工作台顶栏；
 * - 顶栏精简为单标题与单个关闭图标，主体卡片聚合药盒图、药名、规格、人群标签与全宽编码表；
 * - 说明书正文按国家药监局标准栏目连贯排版，保留底层 37 字段用于智能分析。
 */
export default function MonographDrawer({ drugId, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState("insert");
  const { token } = theme.useToken();

  useEffect(() => {
    if (!drugId) return;
    let active = true;
    setLoading(true);
    setError("");
    setActiveTab("insert");
    api
      .monograph(drugId)
      .then((res) => active && setData(res))
      .catch((e) => active && setError(e.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [drugId]);

  const insertDoc = useMemo(() => buildInsertDocument(data), [data]);

  return (
    <Drawer
      open={Boolean(drugId)}
      onClose={onClose}
      closable={false}
      size="large"
      zIndex={1060}
      destroyOnHidden={false}
      styles={{ header: { padding: "12px 24px" } }}
      title={<span style={{ fontSize: 15, fontWeight: 600 }}>药品详情</span>}
      extra={
        <Button
          type="text"
          size="small"
          icon={<CloseOutlined />}
          onClick={onClose}
          aria-label="关闭药品详情"
        />
      }
    >
      {loading && (
        <Flex align="center" justify="center" gap={10} style={{ padding: "56px 0" }}>
          <Spin />
          <Text type="secondary">正在加载药品说明书...</Text>
        </Flex>
      )}

      {error && <Alert type="error" showIcon title="加载失败" description={error} />}

      {data && !loading && (
        <Space orientation="vertical" size={16} style={{ width: "100%" }}>
          <Card size="small" style={{ background: token.colorFillAlter }}>
            <Flex gap={16} align="center" wrap="wrap">
              <div style={{ flexShrink: 0 }}>
                {data.master.image_url ? (
                  <Image
                    src={data.master.image_url}
                    alt={`${data.master.common_name} 药盒图片`}
                    width={96}
                    height={96}
                    style={{
                      objectFit: "contain",
                      borderRadius: 10,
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
                    gap={4}
                    style={{
                      width: 96,
                      height: 96,
                      borderRadius: 10,
                      background: token.colorBgContainer,
                      border: `1px dashed ${token.colorBorderSecondary}`,
                      color: token.colorTextTertiary,
                      fontSize: 12,
                    }}
                  >
                    <MedicineBoxOutlined style={{ fontSize: 22, color: token.colorTextQuaternary }} />
                    <span>暂无药盒图</span>
                  </Flex>
                )}
              </div>

              <Flex vertical gap={6} style={{ flex: 1, minWidth: 260 }}>
                <Flex align="center" gap={8} wrap="wrap">
                  <span style={{ fontSize: 17, fontWeight: 600, lineHeight: 1.35, color: token.colorText }}>
                    {data.master.common_name}
                    {data.master.trade_name ? `（${data.master.trade_name}）` : ""}
                  </span>
                  <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
                    {data.master.audit_status}
                  </Tag>
                  <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
                    {data.master.drug_type === "2" ? "中成药" : data.master.drug_type === "3" ? "院内制剂（禁跨院调剂）" : "西药"}
                  </Tag>
                  {data.master.storage_mode === "cold_chain" && (
                    <Tag color="error" style={{ marginInlineEnd: 0 }}>
                      2-8℃ 冷链储运
                    </Tag>
                  )}
                </Flex>

                <Text type="secondary" style={{ fontSize: 12.5 }}>
                  {data.master.dose_form} · {data.master.pkg_spec} · {data.master.manufacturer} · 修订 {data.master.amend_date}
                </Text>

                <Space wrap size={[6, 6]} style={{ marginTop: 2 }}>
                  <Tag color={data.master.pediatric_tag === "禁用" ? "error" : undefined} variant="filled" style={{ marginInlineEnd: 0 }}>
                    儿童：{data.master.pediatric_tag}
                  </Tag>
                  <Tag color={data.master.pregnancy_tag === "禁用" ? "error" : undefined} variant="filled" style={{ marginInlineEnd: 0 }}>
                    孕哺：{data.master.pregnancy_tag}
                  </Tag>
                  <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
                    老年：{data.master.elderly_tag}
                  </Tag>
                </Space>
              </Flex>
            </Flex>

            <Descriptions
              size="small"
              column={2}
              bordered
              style={{ marginTop: 14 }}
              styles={{ label: { whiteSpace: "nowrap", width: 88, padding: "7px 12px" }, content: { padding: "7px 12px" } }}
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
            items={[
              {
                key: "insert",
                label: (
                  <Space size={4}>
                    <FileTextOutlined />
                    <span>药品说明书</span>
                  </Space>
                ),
                children: (
                  <Card
                    size="small"
                    styles={{ body: { padding: "20px 24px" } }}
                  >
                    <Flex
                      align="flex-start"
                      justify="space-between"
                      gap={12}
                      wrap="wrap"
                      style={{
                        paddingBottom: 14,
                        marginBottom: 16,
                        borderBottom: `1px solid ${token.colorBorderSecondary}`,
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 16, fontWeight: 600, color: token.colorText }}>
                          {data.master.common_name}说明书
                        </div>
                        {insertDoc.metaDates && (
                          <Text type="secondary" className="tabular-nums" style={{ display: "block", marginTop: 4, fontSize: 12 }}>
                            {insertDoc.metaDates}
                          </Text>
                        )}
                      </div>
                      {insertDoc.presType && (
                        <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
                          {insertDoc.presType}
                        </Tag>
                      )}
                    </Flex>

                    {insertDoc.warnings && (
                      <Alert
                        type="warning"
                        showIcon
                        style={{ marginBottom: 18 }}
                        title="警示语"
                        description={insertDoc.warnings}
                      />
                    )}

                    <Space orientation="vertical" size={16} style={{ width: "100%" }}>
                      {insertDoc.sections.map((sec, idx) => (
                        <div
                          key={sec.key}
                          style={{
                            paddingTop: idx === 0 ? 0 : 14,
                            borderTop: idx === 0 ? "none" : `1px solid ${token.colorSplit}`,
                          }}
                        >
                          <div
                            style={{
                              fontSize: 13.5,
                              fontWeight: 600,
                              marginBottom: 6,
                              color: sec.emphasizeDanger ? token.colorError : token.colorText,
                            }}
                          >
                            【{sec.title}】
                          </div>
                          <Paragraph
                            style={{
                              margin: 0,
                              fontSize: 13.5,
                              lineHeight: 1.85,
                              whiteSpace: "pre-line",
                              color: sec.emphasizeDanger ? token.colorError : token.colorTextSecondary,
                            }}
                          >
                            {sec.body}
                          </Paragraph>
                        </div>
                      ))}
                    </Space>
                  </Card>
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
