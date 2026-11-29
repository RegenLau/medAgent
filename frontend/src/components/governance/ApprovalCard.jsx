import React, { useEffect, useState } from "react";
import { Alert, Button, Card, Checkbox, Flex, Space, Typography, theme } from "antd";
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  ExclamationCircleOutlined,
  WarningOutlined,
} from "@ant-design/icons";

const { Text } = Typography;

/**
 * 医疗人工确认卡（Ant Design X 极简克制样式）：
 * - 去除刺眼彩色粗外框，用清晰圆点与结构留白表达风险等级；
 * - 移除自动超时放行，必须显式勾选确认；
 * - 确认后原地收拢为简洁留痕条，支持重新打开修改。
 */
export default function ApprovalCard({
  title,
  riskLevel = "medium", // "high" | "medium" | "low"
  riskLabel = "药师人工复核",
  summary,
  checks = [],
  confirmCheckboxText = "我已核对上述药学校验与说明书红线条款，确认人工批准执行",
  approveText = "批准并同步执行",
  rejectText = "重置",
  loading = false,
  blocked = false,
  blockedReason = "",
  resolvedStamp = null,
  onApprove,
  onReject,
  onReopen,
}) {
  const [checked, setChecked] = useState(false);
  const { token } = theme.useToken();

  useEffect(() => {
    setChecked(false);
  }, [title, summary]);

  if (resolvedStamp) {
    return (
      <Card size="small" style={{ background: token.colorFillAlter }}>
        <Flex align="center" justify="space-between" wrap="wrap" gap={8}>
          <Space size={8}>
            <CheckCircleOutlined style={{ color: token.colorSuccess, fontSize: 15 }} />
            <div>
              <Text strong style={{ fontSize: 13 }}>
                {resolvedStamp.action} · <span className="tabular-nums">{resolvedStamp.timestamp}</span>
              </Text>
              {resolvedStamp.note && (
                <div style={{ fontSize: 12, color: token.colorTextSecondary }}>{resolvedStamp.note}</div>
              )}
            </div>
          </Space>
          {onReopen && (
            <Button size="small" onClick={onReopen}>
              修改审批结论
            </Button>
          )}
        </Flex>
      </Card>
    );
  }

  const isHigh = riskLevel === "high";
  const accentColor = blocked || isHigh ? token.colorError : token.colorSuccess;

  return (
    <Card
      size="small"
      className="dsh-approval-card"
      style={{ "--approval-accent": accentColor }}
      title={
        <Flex align="center" justify="space-between" wrap="wrap" gap={8}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>{title}</span>
          <span
            style={{
              fontSize: 11.5,
              fontWeight: 600,
              padding: "1px 9px",
              borderRadius: 999,
              background: isHigh ? token.colorErrorBg : token.colorSuccessBg,
              color: isHigh ? token.colorError : token.colorSuccess,
            }}
          >
            {riskLabel}
          </span>
        </Flex>
      }
    >
      <Space orientation="vertical" size={10} style={{ width: "100%" }}>
        {summary && (
          <div
            style={{
              padding: "7px 10px",
              borderRadius: 8,
              background: token.colorFillAlter,
              fontSize: 12.5,
              color: token.colorTextSecondary,
            }}
          >
            {summary}
          </div>
        )}

        {checks.length > 0 && (
          <Space orientation="vertical" size={5} style={{ width: "100%" }}>
            {checks.map((chk, idx) => (
              <Flex
                key={idx}
                align="flex-start"
                gap={7}
                style={{
                  fontSize: 12,
                  color: chk.status === "block" ? token.colorError : token.colorTextSecondary,
                }}
              >
                {chk.status === "block" ? (
                  <CloseCircleOutlined style={{ marginTop: 3, color: token.colorError, flexShrink: 0 }} />
                ) : chk.status === "warn" ? (
                  <WarningOutlined style={{ marginTop: 3, color: token.colorWarning, flexShrink: 0 }} />
                ) : (
                  <CheckCircleOutlined style={{ marginTop: 3, color: token.colorSuccess, flexShrink: 0 }} />
                )}
                <span>{chk.label}</span>
              </Flex>
            ))}
          </Space>
        )}

        {blocked ? (
          <Alert
            type="error"
            showIcon
            icon={<ExclamationCircleOutlined />}
            title="触发合规红线，不可直接放行"
            description={blockedReason}
          />
        ) : (
          <>
            <Checkbox checked={checked} onChange={(e) => setChecked(e.target.checked)}>
              <Text style={{ fontSize: 12.5 }}>{confirmCheckboxText}</Text>
            </Checkbox>

            <Flex align="center" justify="space-between" wrap="wrap" gap={8}>
              <Space size={8}>
                <Button
                  type="primary"
                  disabled={!checked}
                  loading={loading}
                  onClick={() => onApprove?.()}
                >
                  {approveText}
                </Button>
                {onReject && (
                  <Button disabled={loading} onClick={() => onReject?.()}>
                    {rejectText}
                  </Button>
                )}
              </Space>
              <Text type="secondary" style={{ fontSize: 11.5 }}>
                人工终审 · 无自动放行
              </Text>
            </Flex>
          </>
        )}
      </Space>
    </Card>
  );
}
