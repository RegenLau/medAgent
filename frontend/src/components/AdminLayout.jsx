import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  Dropdown,
  Flex,
  Popconfirm,
  Select,
  Space,
  Tooltip,
  Typography,
  theme,
} from "antd";
import {
  BankOutlined,
  CalendarOutlined,
  ControlOutlined,
  DeleteOutlined,
  MedicineBoxOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MessageOutlined,
  MobileOutlined,
  MoonOutlined,
  PlusCircleOutlined,
  ReloadOutlined,
  SearchOutlined,
  SunOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import { Conversations } from "@ant-design/x";

/**
 * 双栏工作台外壳（保留原有布局结构，配合极简中性配色）：
 * - 左侧顶部单行（52px，与右侧顶栏齐平）：工作台标题 + 搜索/深浅色/收起图标；
 * - 左侧中部：「新建任务」对话入口 + 业务模块入口 + 「最近」会话列表（Conversations）；
 * - 左侧底部：组织/岗位切换卡 + 患者小程序与演示复位快捷按钮。
 */
export default function AdminLayout({
  portal,
  serviceMode = "all",
  peerUrls = null,
  brandTitle = "湖北省药事工作台",
  actorLabel,
  orgs = [],
  activeScopeKey,
  navItems = [],
  activeNav,
  onSelectNav,
  onGoHome,
  onNewChatTask,
  isNewChatActive = false,
  threads = [],
  activeThreadId,
  onSelectThread,
  onDeleteThread,
  month,
  months = [],
  onChangeMonth,
  showMonthFilter = false,
  onSwitchPortal,
  onSwitchOrganization,
  onQuickSearchDrugs,
  onResetDemo,
  resetting = false,
  boot,
  pageTitle,
  scrollResetKey = "",
  headerExtra = null,
  isChatView = false,
  hideChatSidebar = false,
  isDark = false,
  onToggleTheme,
  children,
}) {
  const [collapsed, setCollapsed] = useState(false);
  const stageRef = useRef(null);
  const { token } = theme.useToken();

  useEffect(() => {
    if (stageRef.current) {
      stageRef.current.scrollTop = 0;
    }
    window.scrollTo(0, 0);
  }, [activeNav, activeScopeKey, portal, activeThreadId, scrollResetKey]);

  const orgSwitchMenu = useMemo(() => {
    const adminScopes =
      boot?.commission_scopes?.length > 0
        ? boot.commission_scopes
        : [
            { id: "hubei", label: "湖北省卫健委药政处（全省试点）", tier: "province" },
            { id: "CITY_4212", label: "咸宁市卫健委", tier: "city" },
            { id: "CITY_4228", label: "恩施州卫健委", tier: "city" },
            { id: "COUNTY_421222", label: "通城县卫健局", tier: "county" },
            { id: "COUNTY_422828", label: "鹤峰县卫健局", tier: "county" },
          ];
    const provScopes = adminScopes.filter((s) => s.tier === "province");
    const cityScopes = adminScopes.filter((s) => s.tier === "city");
    const countyScopes = adminScopes.filter((s) => s.tier === "county");

    const currentKey =
      portal === "admin"
        ? "admin:ops"
        : portal === "commission"
          ? `commission:${activeScopeKey || "hubei"}`
          : `hospital:${activeScopeKey || "hf_lead"}`;

    const openExternal = (url) => {
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    };

    const items = [];
    if (serviceMode !== "shortage") {
      items.push(
        {
          key: "grp-prov",
          type: "group",
          label: "省级卫健委",
          children: provScopes.map((s) => ({
            key: `commission:${s.id}`,
            icon: <BankOutlined />,
            label: s.label,
            onClick: () => onSwitchOrganization?.("commission", s.id),
          })),
        },
        {
          key: "grp-city",
          type: "group",
          label: "市州卫健委",
          children: cityScopes.map((s) => ({
            key: `commission:${s.id}`,
            icon: <BankOutlined />,
            label: s.label,
            onClick: () => onSwitchOrganization?.("commission", s.id),
          })),
        },
        {
          key: "grp-county",
          type: "group",
          label: "区县卫健局",
          children: countyScopes.map((s) => ({
            key: `commission:${s.id}`,
            icon: <BankOutlined />,
            label: s.label,
            onClick: () => onSwitchOrganization?.("commission", s.id),
          })),
        }
      );
    }
    if (serviceMode !== "agent") {
      items.push({
        key: "grp-hospital",
        type: "group",
        label: "医院药师工作台",
        children: orgs.map((o) => ({
          key: `hospital:${o.std_org_id}`,
          icon: <MedicineBoxOutlined />,
          label: `${o.dept_name}（${o.hosp_level}）`,
          onClick: () => onSwitchOrganization?.("hospital", o.std_org_id),
        })),
      });
    }
    if (serviceMode !== "shortage") {
      items.push(
        { type: "divider" },
        {
          key: "grp-ops",
          type: "group",
          label: "平台运营与治理",
          children: [
            {
              key: "admin:ops",
              icon: <ControlOutlined />,
              label: "运营后台（账号 · 技能 · 审计）",
              onClick: () => onSwitchOrganization?.("admin", "hubei"),
            },
          ],
        }
      );
    }

    items.push({ type: "divider" });
    if (serviceMode === "shortage") {
      items.push({
        key: "miniapp",
        icon: <MobileOutlined />,
        label: "患者小程序 H5 演示",
        onClick: () => onSwitchPortal?.("miniapp"),
      });
      if (peerUrls?.agent) {
        items.push({
          key: "peer-agent",
          icon: <BankOutlined />,
          label: "数智药政智能体（独立服务） ↗",
          onClick: () => openExternal(`${peerUrls.agent}/commission`),
        });
      }
    } else if (serviceMode === "agent") {
      if (peerUrls?.shortage) {
        items.push(
          {
            key: "peer-hospital",
            icon: <MedicineBoxOutlined />,
            label: "缺药登记与医院后台（独立服务） ↗",
            onClick: () => openExternal(`${peerUrls.shortage}/hospital`),
          },
          {
            key: "peer-miniapp",
            icon: <MobileOutlined />,
            label: "患者小程序 H5 演示（独立服务） ↗",
            onClick: () => openExternal(`${peerUrls.shortage}/miniapp`),
          }
        );
      }
    } else {
      items.push({
        key: "miniapp",
        icon: <MobileOutlined />,
        label: "患者小程序 H5 演示 ↗",
        onClick: () => onSwitchPortal?.("miniapp"),
      });
    }

    return {
      selectedKeys: [currentKey],
      items,
    };
  }, [orgs, boot?.commission_scopes, portal, serviceMode, peerUrls, activeScopeKey, onSwitchOrganization, onSwitchPortal]);

  const roleSubLabel =
    portal === "admin"
      ? "平台安全与治理"
      : portal === "hospital"
        ? "临床药学工作站"
        : activeScopeKey === "hubei"
          ? "省级卫健委监管"
          : String(activeScopeKey || "").startsWith("CITY_")
            ? "市州级卫健委监管"
            : String(activeScopeKey || "").startsWith("COUNTY_")
              ? "区县级卫健局监管"
              : "医共体药事统筹";

  return (
    <div className={`wb-shell ${isDark ? "wb-dark" : ""}`} data-portal={portal}>
      {/* 左侧操作与对话一体侧栏 */}
      <aside className="wb-sidebar" style={{ width: collapsed ? 64 : 264 }}>
        {/* 1. 顶部单行栏（高 52px，工作台标题与右侧搜索/主题/收起图标水平对齐） */}
        <Flex
          align="center"
          justify={collapsed ? "center" : "space-between"}
          gap={6}
          style={{
            height: 52,
            padding: collapsed ? "0 8px" : "0 10px 0 16px",
            flexShrink: 0,
          }}
        >
          {!collapsed && (
            <button
              type="button"
              className="wb-brand-btn"
              onClick={() => (onGoHome || onNewChatTask)?.()}
              aria-label="返回默认首页"
            >
              {brandTitle}
            </button>
          )}

          <Space size={2} style={{ flexShrink: 0 }}>
            {!collapsed && onQuickSearchDrugs && (
              <Tooltip title="说明书资料库" mouseEnterDelay={0.4}>
                <Button
                  type="text"
                  size="small"
                  icon={<SearchOutlined />}
                  onClick={onQuickSearchDrugs}
                  aria-label="检索说明书资料库"
                />
              </Tooltip>
            )}
            {!collapsed && (
              <Tooltip title={isDark ? "切换浅色模式" : "切换深色模式"} mouseEnterDelay={0.4}>
                <Button
                  type="text"
                  size="small"
                  icon={isDark ? <SunOutlined /> : <MoonOutlined />}
                  onClick={() => onToggleTheme?.()}
                  aria-label="切换明暗主题"
                />
              </Tooltip>
            )}
            <Tooltip title={collapsed ? "展开操作栏" : "收起操作栏"} placement="right">
              <Button
                type="text"
                size="small"
                icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                onClick={() => setCollapsed((c) => !c)}
                aria-label={collapsed ? "展开操作栏" : "收起操作栏"}
              />
            </Tooltip>
          </Space>
        </Flex>

        {/* 2. 中部可滚动操作区：新建任务 + 业务模块入口 + 最近对话（Conversations） */}
        <div className="wb-sidebar-scroll">
          {!hideChatSidebar &&
            (collapsed ? (
              <Tooltip title="新建对话任务" placement="right">
                <button
                  type="button"
                  className={`wb-new-task-btn ${isNewChatActive ? "is-active" : ""}`}
                  style={{ justifyContent: "center", padding: 0 }}
                  onClick={onNewChatTask}
                >
                  <PlusCircleOutlined style={{ fontSize: 16 }} />
                </button>
              </Tooltip>
            ) : (
              <button
                type="button"
                className={`wb-new-task-btn ${isNewChatActive ? "is-active" : ""}`}
                onClick={onNewChatTask}
              >
                <PlusCircleOutlined style={{ fontSize: 15 }} />
                <span>新建任务</span>
              </button>
            ))}

          <Flex vertical gap={2}>
            {navItems.map((item) => {
              const selected = !isChatView && activeNav === item.key;
              const hasBadge = typeof item.badge === "number" && item.badge > 0;

              if (collapsed) {
                return (
                  <Tooltip
                    key={item.key}
                    title={hasBadge ? `${item.label}（${item.badge}）` : item.label}
                    placement="right"
                  >
                    <button
                      type="button"
                      className={`wb-nav-item ${selected ? "is-active" : ""}`}
                      style={{ justifyContent: "center" }}
                      onClick={() => onSelectNav?.(item.key)}
                    >
                      <Badge dot={Boolean(hasBadge && item.urgent)} offset={[2, -2]}>
                        <span className="wb-nav-icon" style={{ fontSize: 16 }}>
                          {item.icon}
                        </span>
                      </Badge>
                    </button>
                  </Tooltip>
                );
              }

              return (
                <button
                  key={item.key}
                  type="button"
                  className={`wb-nav-item ${selected ? "is-active" : ""}`}
                  onClick={() => onSelectNav?.(item.key)}
                >
                  <Flex align="center" gap={9} style={{ minWidth: 0 }}>
                    <span className="wb-nav-icon">{item.icon}</span>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {item.label}
                    </span>
                  </Flex>

                  {hasBadge && (
                    <span
                      className="tabular-nums"
                      style={{
                        fontSize: 11.5,
                        lineHeight: "18px",
                        padding: "0 6px",
                        borderRadius: 999,
                        fontWeight: item.urgent ? 600 : 500,
                        color: item.urgent ? token.colorError : token.colorTextSecondary,
                        background: item.urgent
                          ? token.colorErrorBg
                          : isDark
                            ? "rgba(255, 255, 255, 0.09)"
                            : "rgba(15, 23, 42, 0.065)",
                        flexShrink: 0,
                      }}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </Flex>

          {!collapsed && !hideChatSidebar && (
            <>
              <div className="wb-nav-section-label">最近</div>
              {threads.length === 0 ? (
                <div
                  style={{
                    padding: "4px 10px 6px",
                    fontSize: 12,
                    color: token.colorTextQuaternary,
                  }}
                >
                  点击「新建任务」或在右侧提问后自动留存会话记录
                </div>
              ) : (
                <Conversations
                  className="wb-conversations"
                  activeKey={isChatView ? activeThreadId : ""}
                  items={threads.map((t) => ({
                    key: t.id,
                    icon: <MessageOutlined style={{ fontSize: 13, color: token.colorTextTertiary }} />,
                    label: (
                      <Flex align="center" justify="space-between" gap={6} style={{ width: "100%", minWidth: 0 }}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {t.title}
                        </span>
                        <span style={{ fontSize: 11, color: token.colorTextQuaternary, flexShrink: 0 }}>
                          {t.updatedAt}
                        </span>
                      </Flex>
                    ),
                  }))}
                  onActiveChange={(key) => onSelectThread?.(String(key))}
                  menu={
                    onDeleteThread
                      ? (conv) => ({
                          items: [
                            {
                              key: "delete",
                              label: "移除该会话",
                              icon: <DeleteOutlined />,
                              danger: true,
                              onClick: () => onDeleteThread(conv.key),
                            },
                          ],
                        })
                      : undefined
                  }
                />
              )}
            </>
          )}
        </div>

        {/* 3. 底部组织切换入口（点击名称直接切换省卫健委 / 医共体 / 4 家医院 / 小程序） */}
        <div
          style={{
            flexShrink: 0,
            padding: collapsed ? "10px 8px" : "9px 10px 11px",
            borderTop: isDark
              ? "1px solid rgba(255, 255, 255, 0.065)"
              : "1px solid rgba(15, 23, 42, 0.065)",
          }}
        >
          {collapsed ? (
            <Flex vertical align="center" gap={8}>
              <Dropdown menu={orgSwitchMenu} placement="topRight" trigger={["click"]}>
                <Tooltip title={`切换组织（当前：${actorLabel}）`} placement="right">
                  <Button
                    type="text"
                    size="small"
                    icon={<SwapOutlined />}
                    aria-label="切换组织"
                  />
                </Tooltip>
              </Dropdown>
              <Tooltip title={isDark ? "切换浅色模式" : "切换深色模式"} placement="right">
                <Button
                  type="text"
                  size="small"
                  icon={isDark ? <SunOutlined /> : <MoonOutlined />}
                  onClick={() => onToggleTheme?.()}
                />
              </Tooltip>
            </Flex>
          ) : (
            <Flex align="center" justify="space-between" gap={6}>
              <Dropdown menu={orgSwitchMenu} placement="topLeft" trigger={["click"]}>
                <button
                  type="button"
                  className="wb-org-trigger"
                  aria-label="切换组织与工作台"
                >
                  <span className="wb-role-avatar">
                    {portal === "admin" ? "运" : portal === "commission" ? "省" : "院"}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 12.5,
                        fontWeight: 600,
                        lineHeight: 1.3,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {boot?.actor?.is_simulated_account ? boot.actor.display_name : actorLabel}
                    </div>
                    <div
                      style={{
                        fontSize: 11,
                        lineHeight: 1.25,
                        marginTop: 1,
                        color: token.colorTextTertiary,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {roleSubLabel}
                    </div>
                  </div>
                  <SwapOutlined style={{ fontSize: 11, color: token.colorTextTertiary, flexShrink: 0 }} />
                </button>
              </Dropdown>

              <Space size={2} style={{ flexShrink: 0 }}>
                {(serviceMode !== "agent" || peerUrls?.shortage) && (
                  <Tooltip
                    title={
                      serviceMode === "agent"
                        ? "在新标签打开患者小程序（独立缺药服务）"
                        : "打开患者小程序 H5 演示"
                    }
                  >
                    <Button
                      type="text"
                      size="small"
                      icon={<MobileOutlined />}
                      onClick={() => {
                        if (serviceMode === "agent" && peerUrls?.shortage) {
                          window.open(`${peerUrls.shortage}/miniapp`, "_blank", "noopener,noreferrer");
                        } else {
                          onSwitchPortal?.("miniapp");
                        }
                      }}
                      aria-label="患者小程序"
                    />
                  </Tooltip>
                )}
                {((portal === "commission" && activeScopeKey === "hubei") || portal === "admin") &&
                  (boot?.actor?.permissions || []).includes("manage_accounts") && (
                    <Popconfirm
                      title="恢复初始演示数据？"
                      description="将清空本轮登记、审批、会话、报告及运营自定义配置。已导出的 Word 保留在本机报告目录。"
                      okText="确认复位"
                      cancelText="取消"
                      onConfirm={onResetDemo}
                    >
                      <Tooltip title="复位演示数据">
                        <Button
                          type="text"
                          size="small"
                          loading={resetting}
                          icon={<ReloadOutlined />}
                          aria-label="复位演示"
                        />
                      </Tooltip>
                    </Popconfirm>
                  )}
              </Space>
            </Flex>
          )}
        </div>
      </aside>

      {/* 右侧主内容与对话画布 */}
      <main className={`wb-main ${isChatView ? "is-chat" : ""}`}>
        {!isNewChatActive && (
          <header className="wb-topbar">
            <Flex align="center" gap={10} style={{ minWidth: 0, flex: 1 }}>
              {typeof pageTitle === "string" ? (
                <Typography.Text
                  strong
                  style={{ fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                >
                  {pageTitle}
                </Typography.Text>
              ) : (
                pageTitle
              )}
            </Flex>

            <Flex align="center" gap={10} style={{ flexShrink: 0 }}>
              {headerExtra}

              {showMonthFilter && months.length > 0 ? (
                <Select
                  size="small"
                  style={{ width: 112 }}
                  value={month}
                  onChange={onChangeMonth}
                  prefix={<CalendarOutlined />}
                  options={months.map((m) => ({ value: m, label: m }))}
                />
              ) : !isChatView ? (
                <span className="wb-metric-chip tabular-nums">
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: "50%",
                      background: "var(--wb-accent)",
                    }}
                  />
                  <span>实时快照 · {boot?.snapshot_date || "2026-11-28"}</span>
                </span>
              ) : null}
            </Flex>
          </header>
        )}

        {isChatView ? (
          children
        ) : (
          <div ref={stageRef} className="wb-scroll-stage">
            <div style={{ maxWidth: 1360, width: "100%", margin: "0 auto", padding: "20px 24px 28px" }}>
              {children}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
