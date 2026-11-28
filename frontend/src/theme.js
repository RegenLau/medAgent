import { theme } from "antd";

/**
 * Ant Design X 极简中性色设计系统配置（对齐 WorkBuddy 桌面客户端灰白克制质感）。
 * 原则：90% 纯白/中性灰与深炭黑文字，唯一品牌主色 #1677FF，高饱和语义色仅用于关键风险。
 */
export function buildAppTheme(isDark = false) {
  return {
    algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: isDark ? "#3B82F6" : "#1677FF",
      colorInfo: isDark ? "#3B82F6" : "#1677FF",
      colorSuccess: isDark ? "#22C55E" : "#16A34A",
      colorWarning: isDark ? "#F59E0B" : "#D97706",
      colorError: isDark ? "#EF4444" : "#DC2626",
      colorTextBase: isDark ? "#F4F4F5" : "#141414",
      colorBgLayout: isDark ? "#18181B" : "#FFFFFF",
      colorBgContainer: isDark ? "#1F1F23" : "#FFFFFF",
      colorBgElevated: isDark ? "#27272C" : "#FFFFFF",
      colorFillAlter: isDark ? "#242429" : "#F7F7F8",
      colorFillSecondary: isDark ? "#2C2C32" : "#F2F3F5",
      colorBorder: isDark ? "#323238" : "#E5E6EB",
      colorBorderSecondary: isDark ? "#2A2A30" : "#ECECEE",
      borderRadius: 10,
      borderRadiusLG: 14,
      borderRadiusSM: 8,
      fontSize: 14,
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif',
      boxShadowTertiary: isDark
        ? "0 1px 3px rgba(0, 0, 0, 0.36)"
        : "0 1px 2px rgba(0, 0, 0, 0.03)",
    },
    components: {
      Layout: {
        siderBg: isDark ? "#141417" : "#F7F7F8",
        headerBg: isDark ? "#18181B" : "#FFFFFF",
        bodyBg: isDark ? "#18181B" : "#FFFFFF",
      },
      Card: {
        headerFontSize: 14,
        headerHeight: 46,
        paddingLG: 18,
      },
      Table: {
        headerBg: isDark ? "#222227" : "#FAFAFB",
        headerColor: isDark ? "#A1A1AA" : "#52525B",
        rowHoverBg: isDark ? "#26262C" : "#F7F8FA",
        borderColor: isDark ? "#2A2A30" : "#F0F0F2",
        cellPaddingBlockSM: 10,
        cellPaddingInlineSM: 12,
      },
      Descriptions: {
        labelBg: isDark ? "#222227" : "#FAFAFB",
      },
      Segmented: {
        trackBg: isDark ? "#242429" : "#F2F3F5",
        itemSelectedBg: isDark ? "#323238" : "#FFFFFF",
      },
      Button: {
        defaultShadow: "none",
        primaryShadow: "none",
      },
    },
  };
}
