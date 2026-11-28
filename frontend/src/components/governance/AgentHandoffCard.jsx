import React, { useState } from "react";
import { Button, Card, Flex, Select, Space, Tag, Typography, theme } from "antd";
import { ArrowRightOutlined, CopyOutlined, FileTextOutlined } from "@ant-design/icons";

const { Text } = Typography;

const RECEIVER_OPTIONS = [
  { value: "hf_lead", label: "鹤峰中心医院 · 医共体总药师" },
  { value: "tc_lead", label: "通城县人民医院 · 医共体总药师" },
  { value: "commission_review", label: "湖北省卫健委药政处 · 人工复核岗" },
];

/**
 * AI 转人工复核交接卡（内联渲染在对话气泡流内部，不落到 Sender 输入框下方）。
 * 采用素雅双栏对照：左侧为只读工具链证据，右侧为人工终审责任边界，支持一键复制交接摘要并跳转对应医院。
 */
export default function AgentHandoffCard({
  chatResult,
  toolEvents = [],
  onOpenMonograph,
  onDrillHospital,
  onToast,
}) {
  const [targetRole, setTargetRole] = useState("hf_lead");
  const { token } = theme.useToken();

  if (!chatResult) return null;

  const answerText = chatResult.answer || "";
  const humanBoundaryItems = [
    "处方诊断分布仅反映门急诊开药结构，不等同于地区疾病发病率；对外通报口径须由药政处审核。",
  ];
  if (/替代|备选|布洛芬|对乙酰氨基酚|二甲双胍/.test(answerText)) {
    humanBoundaryItems.push("临床备选与同治疗领域替换仅供医师与药师评估参考，最终处方与调剂由执业药师签字生效。");
  }
  if (/冷链|胰岛素|2-8|2–8/.test(answerText)) {
    humanBoundaryItems.push("冷链品种跨院调剂前须人工核验 2–8℃ 全程温控运输条件与到院效期。");
  }
  if (/假医保|23个1|质量|偏差|率/.test(answerText)) {
    humanBoundaryItems.push("数据质量异常（假医保码与审方自报率偏差）须通知对应医院信息科核对整改。");
  }

  const receiverLabel = RECEIVER_OPTIONS.find((x) => x.value === targetRole)?.label || targetRole;

  const handleCopySummary = async () => {
    const text = [
      `【药事智能体 人工复核交接摘要】`,
      `交接对象：${receiverLabel}`,
      `统计范围：${chatResult.scope_name}（${chatResult.month}）`,
      `原始问题：${chatResult.question}`,
      `已调用只读工具（${toolEvents.length} 次）：${(chatResult.tools_used || []).join("、") || "无"}`,
      `引用 37 字段说明书：${(chatResult.monograph_citations || []).map((c) => `${c.common_name}(修订${c.amend_date})`).join("、") || "无"}`,
      `需人工终审边界：${humanBoundaryItems.join("；")}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      onToast?.("结构化交接摘要已复制到剪贴板。", "success");
    } catch {
      onToast?.("当前浏览器未授予剪贴板权限，请手动复制。", "info");
    }
  };

  return (
    <Card
      size="small"
      title={<span style={{ fontSize: 13 }}>人工复核交接摘要（AI 辅助 · 人工终审）</span>}
      extra={
        <Button size="small" icon={<CopyOutlined />} onClick={handleCopySummary}>
          复制摘要
        </Button>
      }
    >
      <Flex vertical gap={10}>
        <Flex gap={10} wrap="wrap">
          <div
            style={{
              flex: "1 1 260px",
              padding: 10,
              borderRadius: 8,
              background: token.colorFillAlter,
              fontSize: 12,
            }}
          >
            <Text strong style={{ display: "block", marginBottom: 6 }}>
              随单核验证据（只读工具链）
            </Text>
            <Space orientation="vertical" size={5} style={{ width: "100%" }}>
              <div>
                <Text type="secondary">统计范围：</Text>
                <span>
                  {chatResult.scope_name} · {chatResult.month}
                </span>
              </div>
              <div>
                <Text type="secondary">工具调用：</Text>
                <Space size={[4, 4]} wrap style={{ marginTop: 3 }}>
                  {Object.entries(
                    (chatResult.tools_used || []).reduce((acc, name) => {
                      acc[name] = (acc[name] || 0) + 1;
                      return acc;
                    }, {})
                  ).map(([t, count]) => (
                    <Tag key={t} variant="filled" style={{ marginInlineEnd: 0, fontFamily: "monospace", fontSize: 11 }}>
                      {t}
                      {count > 1 ? ` ×${count}` : ""}
                    </Tag>
                  ))}
                </Space>
              </div>
              {chatResult.monograph_citations?.length > 0 && (
                <Space size={[4, 4]} wrap>
                  {chatResult.monograph_citations.map((c) => (
                    <Button
                      key={c.std_drug_id}
                      size="small"
                      icon={<FileTextOutlined />}
                      onClick={() => onOpenMonograph?.(c.std_drug_id)}
                    >
                      {c.common_name}
                    </Button>
                  ))}
                </Space>
              )}
            </Space>
          </div>

          <div
            style={{
              flex: "1 1 260px",
              padding: 10,
              borderRadius: 8,
              background: token.colorFillAlter,
              fontSize: 12,
            }}
          >
            <Text strong style={{ display: "block", marginBottom: 6 }}>
              需人工终审确认边界
            </Text>
            <Space orientation="vertical" size={4} style={{ width: "100%", color: token.colorTextSecondary }}>
              {humanBoundaryItems.map((item, idx) => (
                <div key={idx}>
                  {idx + 1}. {item}
                </div>
              ))}
            </Space>
          </div>
        </Flex>

        <Flex align="center" justify="space-between" wrap="wrap" gap={8}>
          <Space size={8} wrap>
            <Text type="secondary" style={{ fontSize: 12 }}>
              流转目标岗位：
            </Text>
            <Select
              size="small"
              style={{ width: 236 }}
              value={targetRole}
              onChange={setTargetRole}
              options={RECEIVER_OPTIONS}
            />
          </Space>

          {targetRole !== "commission_review" && onDrillHospital && (
            <Button
              type="primary"
              size="small"
              icon={<ArrowRightOutlined />}
              iconPlacement="end"
              onClick={async () => {
                await handleCopySummary();
                onDrillHospital(targetRole);
              }}
            >
              复制摘要并进入该院处置
            </Button>
          )}
        </Flex>
      </Flex>
    </Card>
  );
}
