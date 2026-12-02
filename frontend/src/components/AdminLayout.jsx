import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Dropdown,
  Flex,
  Popconfirm,
  Select,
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
  MessageOutlined,
  MobileOutlined,
  PlusCircleOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import { Conversations } from "@ant-design/x";
import { SubPageContext } from "./SubPageContext";

function BrandMark() {
  return (
    <img
      src="/icons/yimaguan-pharmacy.svg"
      alt=""
      width={22}
      height={22}
      className="wb-brand-logo"
      draggable={false}
    />
  );
}

function SidebarToggleIcon({ collapsed }) {
  if (collapsed) {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M4.5 4.25L8.25 8L4.5 11.75M8.75 4.25L12.5 8L8.75 11.75"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <rect x="2.25" y="3" width="13.5" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.4" />
      <line x1="6.75" y1="3.2" x2="6.75" y2="14.8" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function MiniappIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="4" y="1.75" width="8" height="12.5" rx="1.8" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="8" cy="11.6" r="0.75" fill="currentColor" />
    </svg>
  );
}

function ThemeIcon({ isDark }) {
  if (isDark) {
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.35" />
        <path
          d="M8 1.8V3.1M8 12.9V14.2M1.8 8H3.1M12.9 8H14.2M3.6 3.6L4.5 4.5M11.5 11.5L12.4 12.4M12.4 3.6L11.5 4.5M4.5 11.5L3.6 12.4"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M13.2 9.9A5.4 5.4 0 0 1 6.1 2.8A5.5 5.5 0 1 0 13.2 9.9Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * 双栏工作台外壳（对齐缺药登记后台的冷灰外层画布 + 无界侧栏 + 纯白圆角浮卡布局）：
 * - 左侧融入冷灰画布（#f5f6f8），顶部品牌与折叠按钮、中部模块导航与最近会话、底部组织切换与主题/小程序入口；
 * - 右侧业务模块为悬浮大标题 + 纯白圆角浮卡，对话工作台则以整张纯白浮卡承载。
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
  titleExtra = null,
  pageTabs = null,
  scrollResetKey = "",
  navResetSeq = 0,
  headerExtra = null,
  headerViewSwitch = null,
  headerPrimaryAction = null,
  isChatView = false,
  hideChatSidebar = false,
  isDark = false,
  onToggleTheme,
  children,
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [headerSlotEl, setHeaderSlotEl] = useState(null);
  const [subPageCount, setSubPageCount] = useState(0);
  const stageRef = useRef(null);
  const { token } = theme.useToken();

  const registerSubPage = useCallback(() => {
    setSubPageCount((c) => c + 1);
    return () => setSubPageCount((c) => Math.max(0, c - 1));
  }, []);

  const scrollStageTop = useCallback(() => {
    if (stageRef.current) {
      stageRef.current.scrollTop = 0;
    }
    window.scrollTo(0, 0);
  }, []);

  const subPageCtxValue = useMemo(
    () => ({
      headerSlotEl,
      registerSubPage,
      navResetSeq,
      scrollStageTop,
    }),
    [headerSlotEl, registerSubPage, navResetSeq, scrollStageTop]
  );

  const hasSubPage = subPageCount > 0;

  useEffect(() => {
    scrollStageTop();
  }, [activeNav, activeScopeKey, portal, activeThreadId, scrollResetKey, scrollStageTop]);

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

  const showMiniappAction = serviceMode !== "agent" || Boolean(peerUrls?.shortage);
  const showResetAction =
    ((portal === "commission" && activeScopeKey === "hubei") || portal === "admin") &&
    (boot?.actor?.permissions || []).includes("manage_accounts");
  const orgDisplayName = boot?.actor?.is_simulated_account ? boot.actor.display_name : actorLabel;
  const orgAvatarChar = portal === "admin" ? "运" : portal === "commission" ? "省" : "院";

  const openMiniapp = () => {
    if (serviceMode === "agent" && peerUrls?.shortage) {
      window.open(`${peerUrls.shortage}/miniapp`, "_blank", "noopener,noreferrer");
    } else {
      onSwitchPortal?.("miniapp");
    }
  };

  return (
    <div className={`wb-shell ${isDark ? "wb-dark" : ""}`} data-portal={portal}>
      {/* 左侧导航栏（融入外层冷灰画布，对齐缺药登记后台样式） */}
      <aside className={`wb-sidebar ${collapsed ? "is-collapsed" : ""}`} aria-label={`${brandTitle}主导航`}>
        <div className="wb-sidebar-top">
          {collapsed ? (
            <>
              <Tooltip title={brandTitle} placement="right">
                <button
                  type="button"
                  className="wb-icon-btn"
                  onClick={() => (onGoHome || onNewChatTask)?.()}
                  aria-label="返回默认首页"
                >
                  <BrandMark />
                </button>
              </Tooltip>
              <Tooltip title="展开侧边栏" placement="right">
                <button
                  type="button"
                  className="wb-icon-btn"
                  onClick={() => setCollapsed(false)}
                  aria-label="展开侧边栏"
                >
                  <SidebarToggleIcon collapsed />
                </button>
              </Tooltip>
            </>
          ) : (
            <>
              <button
                type="button"
                className="wb-brand-btn"
                onClick={() => (onGoHome || onNewChatTask)?.()}
                aria-label="返回默认首页"
              >
                <BrandMark />
                <span>{brandTitle}</span>
              </button>

              <div className="wb-sidebar-top-actions">
                {onQuickSearchDrugs && (
                  <Tooltip title="说明书资料库" placement="bottom">
                    <button
                      type="button"
                      className="wb-icon-btn wb-icon-btn--sm"
                      onClick={onQuickSearchDrugs}
                      aria-label="检索说明书资料库"
                    >
                      <SearchOutlined style={{ fontSize: 14 }} />
                    </button>
                  </Tooltip>
                )}
                <Tooltip title="收起侧边栏" placement="bottom">
                  <button
                    type="button"
                    className="wb-icon-btn wb-icon-btn--sm"
                    onClick={() => setCollapsed(true)}
                    aria-label="收起侧边栏"
                  >
                    <SidebarToggleIcon collapsed={false} />
                  </button>
                </Tooltip>
              </div>
            </>
          )}
        </div>

        {/* 中部可滚动操作区：新建任务 + 业务模块入口 + 最近会话 */}
        <div className="wb-sidebar-scroll">
          {!hideChatSidebar &&
            (collapsed ? (
              <Tooltip title="新建对话任务" placement="right">
                <button
                  type="button"
                  className={`wb-new-task-btn ${isNewChatActive ? "is-active" : ""}`}
                  onClick={onNewChatTask}
                  aria-label="新建对话任务"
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

          <nav className="wb-nav-list">
            {navItems.map((item) => {
              const selected = !isChatView && activeNav === item.key;
              const hasBadge = typeof item.badge === "number" && item.badge > 0;

              const btn = (
                <button
                  key={item.key}
                  type="button"
                  className={`wb-nav-item ${selected ? "is-active" : ""}`}
                  aria-current={selected ? "page" : undefined}
                  onClick={() => onSelectNav?.(item.key)}
                >
                  <span className="wb-nav-item-left">
                    <span className="wb-nav-icon">{item.icon}</span>
                    {!collapsed && <span className="wb-nav-label">{item.label}</span>}
                  </span>

                  {!collapsed && hasBadge && (
                    <span className={`wb-nav-count tabular-nums ${item.urgent ? "is-urgent" : ""}`}>
                      {item.badge}
                    </span>
                  )}
                  {collapsed && hasBadge && <span className="wb-nav-dot" aria-hidden="true" />}
                </button>
              );

              return collapsed ? (
                <Tooltip
                  key={item.key}
                  title={hasBadge ? `${item.label}（${item.badge}）` : item.label}
                  placement="right"
                >
                  {btn}
                </Tooltip>
              ) : (
                btn
              );
            })}
          </nav>

          {!collapsed && !hideChatSidebar && (
            <>
              <div className="wb-nav-section-label">最近</div>
              {threads.length === 0 ? (
                <div className="wb-recent-empty">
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

        {/* 底部组织切换与深浅色/小程序入口 */}
        <div className="wb-sidebar-footer">
          {collapsed ? (
            <>
              {showMiniappAction && (
                <Tooltip
                  title={
                    serviceMode === "agent"
                      ? "打开患者小程序（独立缺药服务）"
                      : "打开患者小程序"
                  }
                  placement="right"
                >
                  <button type="button" className="wb-util-item" onClick={openMiniapp} aria-label="打开患者小程序">
                    <MiniappIcon />
                  </button>
                </Tooltip>
              )}
              <Tooltip title={isDark ? "切换浅色模式" : "切换深色模式"} placement="right">
                <button
                  type="button"
                  className="wb-util-item"
                  onClick={() => onToggleTheme?.()}
                  aria-label={isDark ? "切换浅色模式" : "切换深色模式"}
                >
                  <ThemeIcon isDark={isDark} />
                </button>
              </Tooltip>
              <Dropdown menu={orgSwitchMenu} placement="topLeft" trigger={["click"]}>
                <Tooltip title={`切换组织（当前：${orgDisplayName}）`} placement="right">
                  <button type="button" className="wb-org-trigger" aria-label="切换组织与工作台">
                    <span className="wb-role-avatar">{orgAvatarChar}</span>
                  </button>
                </Tooltip>
              </Dropdown>
            </>
          ) : (
            <div className="wb-org-row">
              <Dropdown menu={orgSwitchMenu} placement="topLeft" trigger={["click"]}>
                <button type="button" className="wb-org-trigger" aria-label="切换组织与工作台">
                  <span className="wb-role-avatar">{orgAvatarChar}</span>
                  <span className="wb-org-meta">
                    <div className="wb-org-name">{orgDisplayName}</div>
                    <div className="wb-org-role">{roleSubLabel}</div>
                  </span>
                </button>
              </Dropdown>

              <div className="wb-org-actions">
                {showMiniappAction && (
                  <Tooltip
                    title={
                      serviceMode === "agent"
                        ? "在新标签打开患者小程序（独立缺药服务）"
                        : "打开患者小程序 H5 演示"
                    }
                    placement="top"
                  >
                    <button
                      type="button"
                      className="wb-icon-btn wb-icon-btn--xs"
                      onClick={openMiniapp}
                      aria-label="患者小程序"
                    >
                      <MiniappIcon />
                    </button>
                  </Tooltip>
                )}
                <Tooltip title={isDark ? "切换浅色模式" : "切换深色模式"} placement="top">
                  <button
                    type="button"
                    className="wb-icon-btn wb-icon-btn--xs"
                    onClick={() => onToggleTheme?.()}
                    aria-label={isDark ? "切换浅色模式" : "切换深色模式"}
                  >
                    <ThemeIcon isDark={isDark} />
                  </button>
                </Tooltip>
                {showResetAction && (
                  <Popconfirm
                    title="恢复初始演示数据？"
                    description="将清空本轮登记、审批、会话、报告及运营自定义配置。已导出的 Word 保留在本机报告目录。"
                    okText="确认复位"
                    cancelText="取消"
                    onConfirm={onResetDemo}
                  >
                    <Tooltip title="复位演示数据" placement="top">
                      <button
                        type="button"
                        className="wb-icon-btn wb-icon-btn--xs"
                        disabled={resetting}
                        aria-label="复位演示"
                      >
                        <ReloadOutlined spin={resetting} style={{ fontSize: 13 }} />
                      </button>
                    </Tooltip>
                  </Popconfirm>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* 右侧主区：对话态以纯白浮卡承载，业务台账态为悬浮页头 + 纯白卡片 */}
      <main className={`wb-main ${isChatView ? "is-chat" : ""}`}>
        {isChatView ? (
          <div className="wb-chat-surface">
            {!isNewChatActive && (
              <header className="wb-chat-topbar">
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
                {headerExtra && <div className="wb-topbar-actions">{headerExtra}</div>}
              </header>
            )}
            {children}
          </div>
        ) : (
          <SubPageContext.Provider value={subPageCtxValue}>
            <div ref={setHeaderSlotEl} className="wb-subpage-header-slot" />
            {!hasSubPage && (
              <header className={`wb-page-header ${pageTabs ? "has-tabs" : ""}`}>
                <div className="wb-page-header-main">
                  <div className="wb-title-group">
                    {typeof pageTitle === "string" ? (
                      <h1 className="wb-page-title">{pageTitle}</h1>
                    ) : (
                      pageTitle
                    )}
                    {titleExtra}
                  </div>

                  <div className="wb-topbar-actions">
                    {headerExtra}

                    {showMonthFilter && months.length > 0 ? (
                      <Select
                        style={{ width: 124 }}
                        value={month}
                        onChange={onChangeMonth}
                        prefix={<CalendarOutlined />}
                        options={months.map((m) => ({ value: m, label: m }))}
                      />
                    ) : (
                      <span className="wb-metric-chip tabular-nums">
                        <span className="wb-metric-dot" />
                        <span>实时快照 · {boot?.snapshot_date || "2026-11-28"}</span>
                      </span>
                    )}

                    {headerViewSwitch}
                    {headerPrimaryAction}
                  </div>
                </div>

                {pageTabs && <div className="wb-page-header-tabs">{pageTabs}</div>}
              </header>
            )}

            <div ref={stageRef} className="wb-scroll-stage">
              <div className="wb-stage-inner">{children}</div>
            </div>
          </SubPageContext.Provider>
        )}
      </main>
    </div>
  );
}
