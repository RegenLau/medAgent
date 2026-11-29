import { theme } from "antd";

/**
 * DeepSeek HARNESS 桌面客户端设计系统配置：
 * - 侧栏采用原生冷中性雾灰（#E8EAED），右侧主工作区采用纯白/极浅白画布（#FFFFFF / #FAFAFB）；
 * - 品牌主色采用克制的 DeepSeek 钴紫蓝（#4D6BFE），卡片使用细描边与大圆角，去除装饰性色条与渐变。
 */
export function buildAppTheme(isDark = false) {
  return {
    algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: isDark ? "#6B85FF" : "#4D6BFE",
      colorInfo: isDark ? "#6B85FF" : "#4D6BFE",
      colorSuccess: isDark ? "#34D399" : "#10B981",
      colorWarning: isDark ? "#FBBF24" : "#D97706",
      colorError: isDark ? "#F87171" : "#DC2626",
      colorTextBase: isDark ? "#F3F4F6" : "#14161A",
      colorBgLayout: isDark ? "#131418" : "#FAFAFB",
      colorBgContainer: isDark ? "#1B1D23" : "#FFFFFF",
      colorBgElevated: isDark ? "#22252D" : "#FFFFFF",
      colorFillAlter: isDark ? "#20232B" : "#F6F7F9",
      colorFillSecondary: isDark ? "#282C36" : "#F0F2F5",
      colorBorder: isDark ? "#303440" : "#E2E5EA",
      colorBorderSecondary: isDark ? "#262933" : "#ECEEF2",
      borderRadius: 10,
      borderRadiusLG: 14,
      borderRadiusSM: 8,
      fontSize: 14,
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif',
      boxShadowTertiary: isDark
        ? "0 1px 3px rgba(0, 0, 0, 0.35)"
        : "0 1px 2px rgba(15, 23, 42, 0.025)",
    },
    components: {
      Layout: {
        siderBg: isDark ? "#181A1F" : "#E8EAED",
        headerBg: isDark ? "#131418" : "#FFFFFF",
        bodyBg: isDark ? "#131418" : "#FAFAFB",
      },
      Card: {
        headerFontSize: 14,
        headerHeight: 46,
        paddingLG: 18,
      },
      Table: {
        headerBg: isDark ? "#20232B" : "#F8F9FB",
        headerColor: isDark ? "#9CA3AF" : "#6B7280",
        rowHoverBg: isDark ? "#232731" : "#F5F7FA",
        borderColor: isDark ? "#262933" : "#F0F1F4",
        cellPaddingBlockSM: 10,
        cellPaddingInlineSM: 12,
      },
      Descriptions: {
        labelBg: isDark ? "#20232B" : "#F8F9FB",
      },
      Segmented: {
        trackBg: isDark ? "#22252E" : "#EFF1F4",
        itemSelectedBg: isDark ? "#303441" : "#FFFFFF",
      },
      Button: {
        defaultShadow: "none",
        primaryShadow: "none",
      },
    },
  };
}
