import React, { useMemo, useState } from "react";
import { Button, Card, Empty, Flex, Segmented, Space, Typography, theme } from "antd";
import {
  CheckOutlined,
  ClockCircleOutlined,
  DownOutlined,
  FileTextOutlined,
  RightOutlined,
} from "@ant-design/icons";

const { Text } = Typography;

/**
 * 医院药师缺药待办收件箱（Ant Design X 极简灰白主从列表）：
 * - 整卡点击选中（黑灰清晰描边，不染脏卡片底色，去掉重复的蓝色主按钮）；
 * - 状态采用极简圆点指示，仅零库存与待核实保留克制警示；
 * - 已留痕单据默认折叠为单行，选中时右侧展示只读留痕详情。
 */
export default function DecisionInbox({
  items = [],
  selectedId,
  onSelect,
  onQuickResolve,
  onOpenMonograph,
  busyId = null,
  isDark = false,
}) {
  const [filterMode, setFilterMode] = useState("all");
  const [expandedDoneIds, setExpandedDoneIds] = useState({});
  const { token } = theme.useToken();

  const pendingCount = useMemo(
    () => items.filter((x) => x.status === "待核实" || x.status === "处理中").length,
    [items]
  );

  const visibleItems = useMemo(() => {
    if (filterMode === "pending") {
      return items.filter((x) => x.status === "待核实" || x.status === "处理中");
    }
    if (filterMode === "done") {
      return items.filter((x) => x.status === "已满足" || x.status === "未解决");
    }
    return items;
  }, [items, filterMode]);

  const statusDotColor = (status) => {
    if (status === "待核实") return token.colorError;
    if (status === "处理中") return token.colorPrimary;
    if (status === "已满足") return token.colorSuccess;
    return token.colorTextQuaternary;
  };

  return (
    <Card
      title={
        <Flex align="center" gap={8}>
          <span>缺药待办收件箱</span>
          {pendingCount > 0 && (
            <span
              className="tabular-nums"
              style={{
                fontSize: 12,
                fontWeight: 600,
                padding: "1px 7px",
                borderRadius: 999,
                background: token.colorErrorBg,
                color: token.colorError,
              }}
            >
              {pendingCount} 待办
            </span>
          )}
        </Flex>
      }
      extra={
        <Segmented
          size="small"
          value={filterMode}
          onChange={setFilterMode}
          options={[
            { label: `全部 ${items.length}`, value: "all" },
            { label: `待办 ${pendingCount}`, value: "pending" },
            { label: "已留痕", value: "done" },
          ]}
        />
      }
      styles={{ body: { padding: 12, maxHeight: "calc(100vh - 148px)", overflowY: "auto" } }}
    >
      {visibleItems.length === 0 ? (
        <Empty description="当前筛选下暂无缺药登记记录" style={{ padding: "32px 0" }} />
      ) : (
        <Space orientation="vertical" size={8} style={{ width: "100%" }}>
          {visibleItems.map((item) => {
            const isSelected = selectedId === item.id;
            const isResolved = item.status === "已满足" || item.status === "未解决";
            const isDoneOpen = Boolean(expandedDoneIds[item.id]);
            const isLive = item.id.startsWith("PR-LIVE-");
            const isBusy = busyId === item.id;

            const activeBorder = isSelected
              ? `1.5px solid var(--wb-accent)`
              : `1px solid ${token.colorBorderSecondary}`;
            const selectedTint = isDark ? "rgba(45, 212, 191, 0.08)" : "rgba(13, 148, 136, 0.045)";

            if (isResolved && !isDoneOpen) {
              return (
                <div
                  key={item.id}
                  onClick={() => onSelect?.(item)}
                  className="gov-decision-row"
                  style={{
                    cursor: "pointer",
                    borderRadius: 10,
                    padding: "9px 12px",
                    background: isSelected ? selectedTint : token.colorFillAlter,
                    border: activeBorder,
                  }}
                >
                  <Flex align="center" justify="space-between" gap={8}>
                    <Flex align="center" gap={8} style={{ minWidth: 0 }}>
                      <Button
                        type="text"
                        size="small"
                        icon={<RightOutlined style={{ fontSize: 10 }} />}
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedDoneIds((prev) => ({ ...prev, [item.id]: true }));
                        }}
                      />
                      <Text strong ellipsis style={{ maxWidth: 168, fontSize: 13 }}>
                        {item.common_name}
                      </Text>
                      <Text type="secondary" style={{ fontSize: 12 }} ellipsis>
                        {item.spec} · {item.patient_alias}
                      </Text>
                    </Flex>
                    <Flex align="center" gap={6} style={{ flexShrink: 0, fontSize: 12, color: token.colorTextSecondary }}>
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: statusDotColor(item.status),
                        }}
                      />
                      <span>{item.status}</span>
                    </Flex>
                  </Flex>
                </div>
              );
            }

            return (
              <div
                key={item.id}
                onClick={() => onSelect?.(item)}
                className="gov-decision-row"
                style={{
                  cursor: "pointer",
                  borderRadius: 11,
                  padding: "11px 13px",
                  background: isSelected ? selectedTint : token.colorBgContainer,
                  border: activeBorder,
                  boxShadow: isSelected ? "0 3px 10px rgba(13, 148, 136, 0.08)" : "none",
                }}
              >
                <Flex align="flex-start" justify="space-between" gap={8}>
                  <Space size={6} wrap>
                    {isResolved && (
                      <Button
                        type="text"
                        size="small"
                        icon={<DownOutlined style={{ fontSize: 10 }} />}
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedDoneIds((prev) => ({ ...prev, [item.id]: false }));
                        }}
                      />
                    )}
                    <Text strong style={{ fontSize: 14 }}>
                      {item.common_name}
                    </Text>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {item.spec}
                    </Text>
                    {isLive && (
                      <span
                        style={{
                          fontSize: 11,
                          padding: "0 6px",
                          borderRadius: 4,
                          background: token.colorErrorBg,
                          color: token.colorError,
                          fontWeight: 500,
                        }}
                      >
                        新提交
                      </span>
                    )}
                  </Space>

                  <Flex
                    align="center"
                    gap={6}
                    style={{
                      flexShrink: 0,
                      fontSize: 12,
                      padding: "1px 8px",
                      borderRadius: 999,
                      background: token.colorFillAlter,
                      color: item.status === "待核实" ? token.colorError : token.colorTextSecondary,
                      fontWeight: item.status === "待核实" ? 500 : 400,
                    }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: statusDotColor(item.status),
                      }}
                    />
                    <span>{item.status}</span>
                  </Flex>
                </Flex>

                <Flex
                  wrap="wrap"
                  gap="4px 12px"
                  className="tabular-nums"
                  style={{ marginTop: 6, fontSize: 12, color: token.colorTextSecondary }}
                >
                  <span style={{ fontFamily: "monospace", color: token.colorTextTertiary }}>{item.request_no}</span>
                  <span>
                    {item.patient_alias}（{item.age_group}）
                  </span>
                  <span>
                    需求 {item.requested_qty}
                    {item.requested_unit}
                  </span>
                  <span
                    style={{
                      color: item.current_stock === 0 ? token.colorError : token.colorTextSecondary,
                      fontWeight: item.current_stock === 0 ? 600 : 400,
                    }}
                  >
                    本院现存 {item.current_stock}
                    {item.pkg_unit}
                  </span>
                </Flex>

                {item.resolution_note && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: "5px 9px",
                      borderRadius: 7,
                      background: token.colorFillAlter,
                      fontSize: 12,
                      color: token.colorTextSecondary,
                    }}
                  >
                    <ClockCircleOutlined style={{ marginRight: 6, color: token.colorTextTertiary }} />
                    {item.resolution_note}
                  </div>
                )}

                {!isResolved && (
                  <Flex align="center" justify="space-between" gap={8} style={{ marginTop: 8 }}>
                    <Button
                      type="text"
                      size="small"
                      icon={<FileTextOutlined />}
                      style={{ paddingInline: 6, color: token.colorTextSecondary, fontSize: 12 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenMonograph?.(item.std_drug_id);
                      }}
                    >
                      查看完整说明书
                    </Button>

                    {item.status === "处理中" && Boolean(item.pharmacist_reviewed) && onQuickResolve && (
                      <Button
                        size="small"
                        icon={<CheckOutlined />}
                        loading={isBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          onQuickResolve(item);
                        }}
                      >
                        确认发药办结
                      </Button>
                    )}
                  </Flex>
                )}
              </div>
            );
          })}
        </Space>
      )}
    </Card>
  );
}
