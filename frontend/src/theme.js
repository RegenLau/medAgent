import { theme } from "antd";

/**
 * 湖北省药政智能体与运营后台 · 标准 Ant Design 6 B 端设计系统 Token：
 * - 采用 Ant Design 官方默认主色 #1677ff、标准 6/4/8px 圆角、#f5f5f5 中性画布与 #fafafa 表头；
 * - 让 Select / Input / Button / Radio / Tabs / Table / Card 完全由原生 Token 驱动，消除手写覆写割裂感。
 */
export function buildEnterpriseTheme(isDark = false) {
  return {
    algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: "#1677ff",
      colorBgLayout: isDark ? "#141414" : "#f5f5f5",
      borderRadius: 6,
      borderRadiusSM: 4,
      borderRadiusLG: 8,
      fontSize: 14,
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
    },
    components: {
      Layout: {
        siderBg: isDark ? "#141414" : "#ffffff",
        headerBg: isDark ? "#1f1f1f" : "#ffffff",
        bodyBg: isDark ? "#141414" : "#f5f5f5",
      },
      Card: {
        headerFontSize: 15,
        headerHeight: 48,
        paddingLG: 20,
      },
      Table: {
        headerBg: isDark ? "#262626" : "#fafafa",
        headerColor: isDark ? "rgba(255, 255, 255, 0.88)" : "rgba(0, 0, 0, 0.88)",
        rowHoverBg: isDark ? "#262626" : "#fafafa",
        borderColor: isDark ? "#303030" : "#f0f0f0",
      },
      Descriptions: {
        labelBg: isDark ? "#262626" : "#fafafa",
      },
      Button: {
        defaultShadow: "none",
        primaryShadow: "none",
      },
    },
  };
}

/**
 * 缺药登记与医院库管工作台主题（保持原有独立视觉体系，与药政智能体后台互不影响）。
 */
export function buildAppTheme(isDark = false) {
  return {
    algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: isDark ? "#2997FF" : "#0071E3",
      colorInfo: isDark ? "#2997FF" : "#0071E3",
      colorSuccess: isDark ? "#34D399" : "#059669",
      colorSuccessBg: isDark ? "rgba(52, 211, 153, 0.16)" : "#ECFDF5",
      colorSuccessBgHover: isDark ? "rgba(52, 211, 153, 0.22)" : "#D1FAE5",
      colorSuccessBorder: isDark ? "rgba(52, 211, 153, 0.30)" : "#A7F3D0",
      colorSuccessText: isDark ? "#34D399" : "#047857",
      colorWarning: isDark ? "#F59E0B" : "#D97706",
      colorWarningBg: isDark ? "rgba(245, 158, 11, 0.16)" : "#FFFBEB",
      colorWarningBorder: isDark ? "rgba(245, 158, 11, 0.30)" : "#FDE68A",
      colorWarningText: isDark ? "#FBBF24" : "#B45309",
      colorError: isDark ? "#F87171" : "#DC2626",
      colorErrorBg: isDark ? "rgba(248, 113, 113, 0.16)" : "#FEF2F2",
      colorErrorBorder: isDark ? "rgba(248, 113, 113, 0.30)" : "#FECACA",
      colorErrorText: isDark ? "#FCA5A5" : "#B91C1C",
      colorInfoBg: isDark ? "rgba(41, 151, 255, 0.16)" : "#EFF6FF",
      colorInfoBorder: isDark ? "rgba(41, 151, 255, 0.30)" : "#BFDBFE",
      colorInfoText: isDark ? "#60A5FA" : "#005BB5",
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
