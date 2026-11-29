import { theme } from "antd";

/**
 * 医疗蓝青色系设计系统配置（政务医疗蓝 #1677FF + 临床药学青 #0D9488）：
 * - 画布采用清透冷灰蓝（#F2F6FA），与纯白业务卡片拉开清晰层次；
 * - 正常/达标语义统一使用临床青绿，高危/红线使用克制珊瑚红，支持深浅色无缝切换。
 */
export function buildAppTheme(isDark = false) {
  return {
    algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: isDark ? "#38BDF8" : "#1677FF",
      colorInfo: isDark ? "#38BDF8" : "#0284C7",
      colorSuccess: isDark ? "#2DD4BF" : "#0D9488",
      colorWarning: isDark ? "#FBBF24" : "#D97706",
      colorError: isDark ? "#FB7185" : "#E11D48",
      colorTextBase: isDark ? "#F1F5F9" : "#0F172A",
      colorBgLayout: isDark ? "#0F1623" : "#F2F6FA",
      colorBgContainer: isDark ? "#172132" : "#FFFFFF",
      colorBgElevated: isDark ? "#1E2B40" : "#FFFFFF",
      colorFillAlter: isDark ? "#1B273B" : "#F6F9FC",
      colorFillSecondary: isDark ? "#24334B" : "#EAF0F6",
      colorBorder: isDark ? "#2E405B" : "#D5E0EC",
      colorBorderSecondary: isDark ? "#233248" : "#E3EBF3",
      borderRadius: 10,
      borderRadiusLG: 13,
      borderRadiusSM: 8,
      fontSize: 14,
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif',
      boxShadowTertiary: isDark
        ? "0 2px 10px rgba(2, 8, 23, 0.42)"
        : "0 2px 10px rgba(15, 38, 72, 0.04)",
    },
    components: {
      Layout: {
        siderBg: isDark ? "#111927" : "#F6F9FD",
        headerBg: isDark ? "#141D2D" : "#FFFFFF",
        bodyBg: isDark ? "#0F1623" : "#F2F6FA",
      },
      Card: {
        headerFontSize: 14,
        headerHeight: 46,
        paddingLG: 18,
      },
      Table: {
        headerBg: isDark ? "#1B273B" : "#F4F8FC",
        headerColor: isDark ? "#94A3B8" : "#475569",
        rowHoverBg: isDark ? "#1F2E46" : "#F0F7FF",
        borderColor: isDark ? "#223148" : "#E8EFF6",
        cellPaddingBlockSM: 10,
        cellPaddingInlineSM: 12,
      },
      Descriptions: {
        labelBg: isDark ? "#1B273B" : "#F5F8FC",
      },
      Segmented: {
        trackBg: isDark ? "#1B273B" : "#E7EEF6",
        itemSelectedBg: isDark ? "#293B56" : "#FFFFFF",
      },
      Button: {
        defaultShadow: "none",
        primaryShadow: "none",
      },
    },
  };
}
