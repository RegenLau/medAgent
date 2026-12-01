import { theme } from "antd";

/**
 * 湖北省药学工作台统一设计系统（对齐一码管药事台 Apple / macOS 极简双栏浮卡风格）：
 * - 外层画布与侧栏统一冷灰（#F5F6F8 / 深色 #141518），纯白浮卡（#FFFFFF / 深色 #1C1E23）；
 * - 主强调色统一为 Apple Blue（#0071E3 / 深色 #2997FF），卡片大圆角（16px）配细边框与轻投影。
 */
export function buildAppTheme(isDark = false) {
  return {
    algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: isDark ? "#2997FF" : "#0071E3",
      colorInfo: isDark ? "#2997FF" : "#0071E3",
      colorSuccess: isDark ? "#34D399" : "#059669",
      colorWarning: isDark ? "#F59E0B" : "#D97706",
      colorError: isDark ? "#F87171" : "#DC2626",
      colorTextBase: isDark ? "#F3F4F6" : "#111827",
      colorBgLayout: isDark ? "#141518" : "#F5F6F8",
      colorBgContainer: isDark ? "#1C1E23" : "#FFFFFF",
      colorBgElevated: isDark ? "#23262D" : "#FFFFFF",
      colorFillAlter: isDark ? "#23262D" : "#F6F7F9",
      colorFillSecondary: isDark ? "#252830" : "#EFF0F3",
      colorBorder: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.11)",
      colorBorderSecondary: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.065)",
      borderRadius: 10,
      borderRadiusLG: 16,
      borderRadiusSM: 8,
      fontSize: 14,
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
      boxShadowTertiary: isDark
        ? "0 1px 2px rgba(0, 0, 0, 0.25), 0 6px 20px rgba(0, 0, 0, 0.18)"
        : "0 1px 2px rgba(15, 23, 42, 0.03), 0 4px 16px rgba(15, 23, 42, 0.02)",
    },
    components: {
      Layout: {
        siderBg: isDark ? "#141518" : "#F5F6F8",
        headerBg: isDark ? "#141518" : "#F5F6F8",
        bodyBg: isDark ? "#141518" : "#F5F6F8",
      },
      Card: {
        headerFontSize: 14,
        headerHeight: 48,
        paddingLG: 18,
      },
      Table: {
        headerBg: isDark ? "#1C1E23" : "#FFFFFF",
        headerColor: isDark ? "#6E7585" : "#8B92A2",
        rowHoverBg: isDark ? "#22252C" : "#F8F9FB",
        borderColor: isDark ? "rgba(255, 255, 255, 0.07)" : "#F0F1F5",
        cellPaddingBlockSM: 11,
        cellPaddingInlineSM: 12,
      },
      Descriptions: {
        labelBg: isDark ? "#23262D" : "#F6F7F9",
      },
      Segmented: {
        trackBg: isDark ? "#252830" : "#EFF0F3",
        itemSelectedBg: isDark ? "#1C1E23" : "#FFFFFF",
      },
      Button: {
        defaultShadow: "none",
        primaryShadow: "none",
      },
    },
  };
}
