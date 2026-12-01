import React, { useMemo } from "react";
import { Dropdown, Tooltip } from "antd";

function BrandMark() {
  return (
    <img
      src="/icons/yimaguan-pharmacy.svg"
      alt=""
      width={22}
      height={22}
      className="ha-brand-logo"
      draggable={false}
    />
  );
}

function SidebarToggleIcon({ collapsed }) {
  if (collapsed) {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M4.5 4.25L8.25 8L4.5 11.75M8.75 4.25L12.5 8L8.75 11.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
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

function SearchIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="7.25" cy="7.25" r="4.75" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10.8 10.8L13.75 13.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function HomeNavIcon({ active }) {
  if (active) {
    return (
      <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <path
          d="M2.6 8.3L8.25 3.25C8.68 2.86 9.32 2.86 9.75 3.25L15.4 8.3C15.72 8.59 15.52 9.12 15.09 9.12H14.2V14.2C14.2 14.92 13.62 15.5 12.9 15.5H10.5V11.8C10.5 11.41 10.19 11.1 9.8 11.1H8.2C7.81 11.1 7.5 11.41 7.5 11.8V15.5H5.1C4.38 15.5 3.8 14.92 3.8 14.2V9.12H2.91C2.48 9.12 2.28 8.59 2.6 8.3Z"
          fill="currentColor"
        />
      </svg>
    );
  }
  return (
    <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M3 8.15L9 2.9L15 8.15M4.5 7.4V14C4.5 14.55 4.95 15 5.5 15H12.5C13.05 15 13.5 14.55 13.5 14V7.4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M7.5 15V11.3C7.5 10.86 7.86 10.5 8.3 10.5H9.7C10.14 10.5 10.5 10.86 10.5 11.3V15" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function ApprovalNavIcon({ active }) {
  if (active) {
    return (
      <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <rect x="3" y="2.5" width="12" height="13" rx="2.6" fill="currentColor" />
        <path d="M6.2 9.2L8.1 11.1L12 7" stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <rect x="3.25" y="2.75" width="11.5" height="12.5" rx="2.4" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6.4 9.1L8.1 10.8L11.7 7.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function InventoryNavIcon({ active }) {
  if (active) {
    return (
      <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <rect x="2.2" y="2.8" width="13.6" height="3.2" rx="1.2" fill="currentColor" />
        <path d="M3.4 7.2H14.6V13.2C14.6 14.3 13.7 15.2 12.6 15.2H5.4C4.3 15.2 3.4 14.3 3.4 13.2V7.2Z" fill="currentColor" />
        <rect x="7.2" y="9.4" width="3.6" height="1.4" rx="0.7" fill="#ffffff" />
      </svg>
    );
  }
  return (
    <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <rect x="2.5" y="3" width="13" height="3.1" rx="1.1" stroke="currentColor" strokeWidth="1.4" />
      <path d="M3.75 6.1V13C3.75 14 4.55 14.75 5.55 14.75H12.45C13.45 14.75 14.25 14 14.25 13V6.1" stroke="currentColor" strokeWidth="1.4" />
      <line x1="7.25" y1="9.6" x2="10.75" y2="9.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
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
        <path d="M8 1.8V3.1M8 12.9V14.2M1.8 8H3.1M12.9 8H14.2M3.6 3.6L4.5 4.5M11.5 11.5L12.4 12.4M12.4 3.6L11.5 4.5M4.5 11.5L3.6 12.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M13.2 9.9A5.4 5.4 0 0 1 6.1 2.8A5.5 5.5 0 1 0 13.2 9.9Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  );
}

export default function HospitalSidebar({
  collapsed,
  onToggleCollapsed,
  activeNav,
  onSelectNav,
  shortageCount = 0,
  inventoryAlertCount = 0,
  onOpenQuickSearch,
  orgs = [],
  currentOrg,
  orgId,
  onSwitchOrganization,
  onSwitchPortal,
  onResetDemo,
  resetting,
  serviceMode = "all",
  peerUrls = null,
  isDark = false,
  onToggleTheme,
}) {
  const navItems = [
    {
      key: "home",
      label: "工作台",
      count: 0,
      renderIcon: (active) => <HomeNavIcon active={active} />,
    },
    {
      key: "shortages",
      label: "缺药审批",
      count: shortageCount,
      renderIcon: (active) => <ApprovalNavIcon active={active} />,
    },
    {
      key: "inventory",
      label: "智能库管",
      count: inventoryAlertCount,
      renderIcon: (active) => <InventoryNavIcon active={active} />,
    },
  ];

  const orgMenuItems = useMemo(() => {
    const byAlliance = new Map();
    for (const o of orgs) {
      const key = o.ygt_name || "试点医疗机构";
      if (!byAlliance.has(key)) byAlliance.set(key, []);
      byAlliance.get(key).push(o);
    }
    const items = Array.from(byAlliance.entries()).map(([ygtName, list]) => ({
      type: "group",
      label: ygtName,
      children: list.map((o) => {
        const isLead = o.is_ld_org === "1";
        return {
          key: `org:${o.std_org_id}`,
          label: (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, minWidth: 210 }}>
              <span style={{ fontWeight: o.std_org_id === orgId ? 600 : 400 }}>{o.dept_name}</span>
              <span
                style={{
                  fontSize: 11,
                  padding: "1px 6px",
                  borderRadius: 999,
                  background: isLead ? "rgba(0, 113, 227, 0.1)" : "rgba(100, 116, 139, 0.1)",
                  color: isLead ? "#0071e3" : "#6b7280",
                  flexShrink: 0,
                }}
              >
                {isLead ? "中心药房" : "成员院"}
              </span>
            </div>
          ),
        };
      }),
    }));
    if (serviceMode !== "shortage") {
      items.push({ type: "divider" });
      items.push({ key: "portal:commission", label: "卫健委数智药政智能体" });
      items.push({ key: "portal:admin", label: "平台运营后台" });
      if (onResetDemo) {
        items.push({ type: "divider" });
        items.push({ key: "action:reset", label: resetting ? "正在重置演示数据…" : "恢复初始演示数据", disabled: resetting });
      }
    }
    return items;
  }, [orgs, orgId, serviceMode, onResetDemo, resetting]);

  const handleOrgMenuClick = ({ key }) => {
    if (key.startsWith("org:")) {
      const nextOrg = key.slice(4);
      if (nextOrg !== orgId) onSwitchOrganization?.("hospital", nextOrg);
    } else if (key === "portal:commission") {
      onSwitchOrganization?.("commission", "hubei");
    } else if (key === "portal:admin") {
      onSwitchOrganization?.("admin", "hubei");
    } else if (key === "action:reset") {
      onResetDemo?.();
    }
  };

  const orgInitial = (currentOrg?.dept_name || "医").slice(0, 1);
  const openMiniapp = () => (onSwitchPortal ? onSwitchPortal("miniapp") : onSwitchOrganization?.("miniapp"));

  return (
    <aside className={`ha-sidebar ${collapsed ? "is-collapsed" : ""}`} aria-label="一码管药事台主导航">
      <div className="ha-sidebar-top">
        {collapsed ? (
          <>
            <Tooltip title="一码管药事台" placement="right">
              <button type="button" className="ha-icon-btn" onClick={() => onSelectNav("home")} aria-label="返回工作台">
                <BrandMark />
              </button>
            </Tooltip>
            <Tooltip title="展开侧边栏" placement="right">
              <button type="button" className="ha-icon-btn" onClick={onToggleCollapsed} aria-label="展开侧边栏">
                <SidebarToggleIcon collapsed />
              </button>
            </Tooltip>
          </>
        ) : (
          <>
            <button type="button" className="ha-brand" onClick={() => onSelectNav("home")}>
              <BrandMark />
              <span>一码管药事台</span>
            </button>
            <Tooltip title="收起侧边栏" placement="bottom">
              <button type="button" className="ha-icon-btn ha-icon-btn--sm" onClick={onToggleCollapsed} aria-label="收起侧边栏">
                <SidebarToggleIcon collapsed={false} />
              </button>
            </Tooltip>
          </>
        )}
      </div>

      {!collapsed && (
        <button type="button" className="ha-search-trigger" onClick={onOpenQuickSearch} aria-label="全局快速搜索">
          <span className="ha-search-trigger-left">
            <SearchIcon size={14} />
            <span>搜索</span>
          </span>
          <span className="ha-kbd">⌘K</span>
        </button>
      )}

      <nav className="ha-nav-list">
        {navItems.map((item) => {
          const isActive = activeNav === item.key;
          const btn = (
            <button
              key={item.key}
              type="button"
              className={`ha-nav-item ${isActive ? "is-active" : ""}`}
              aria-current={isActive ? "page" : undefined}
              onClick={() => onSelectNav(item.key)}
            >
              <span className="ha-nav-item-left">
                <span className="ha-nav-icon">{item.renderIcon(isActive)}</span>
                {!collapsed && <span>{item.label}</span>}
              </span>
              {!collapsed && item.count > 0 && <span className="ha-nav-count">{item.count}</span>}
              {collapsed && item.count > 0 && <span className="ha-nav-dot" aria-hidden="true" />}
            </button>
          );
          return collapsed ? (
            <Tooltip key={item.key} title={`${item.label}${item.count > 0 ? ` (${item.count})` : ""}`} placement="right">
              {btn}
            </Tooltip>
          ) : (
            btn
          );
        })}
      </nav>

      <div className="ha-sidebar-spacer" />

      <div className="ha-sidebar-footer">
        {collapsed ? (
          <>
            <Tooltip title="搜索 (⌘K)" placement="right">
              <button type="button" className="ha-util-item" onClick={onOpenQuickSearch} aria-label="搜索">
                <SearchIcon size={15} />
              </button>
            </Tooltip>
            <Tooltip title="打开患者小程序" placement="right">
              <button type="button" className="ha-util-item" onClick={openMiniapp} aria-label="打开患者小程序">
                <MiniappIcon />
              </button>
            </Tooltip>
            <Tooltip title={isDark ? "切换浅色模式" : "切换深色模式"} placement="right">
              <button type="button" className="ha-util-item" onClick={onToggleTheme} aria-label={isDark ? "切换浅色模式" : "切换深色模式"}>
                <ThemeIcon isDark={isDark} />
              </button>
            </Tooltip>
            <Dropdown menu={{ items: orgMenuItems, onClick: handleOrgMenuClick }} trigger={["click"]} placement="topLeft">
              <button type="button" className="ha-org-btn" aria-label="切换医院机构">
                <span className="ha-org-avatar">{orgInitial}</span>
              </button>
            </Dropdown>
          </>
        ) : (
          <div className="ha-org-row">
            <Dropdown menu={{ items: orgMenuItems, onClick: handleOrgMenuClick }} trigger={["click"]} placement="topLeft">
              <button type="button" className="ha-org-btn" aria-label="切换医院机构">
                <span className="ha-org-avatar">{orgInitial}</span>
                <span className="ha-org-meta">
                  <div className="ha-org-name">{currentOrg?.dept_name || "通城县人民医院"}</div>
                  <div className="ha-org-role">
                    {currentOrg?.is_ld_org === "0" ? "成员院 · 发药确认" : "中心药房 · 医共体"}
                  </div>
                </span>
              </button>
            </Dropdown>
            <div className="ha-org-actions">
              <Tooltip title="打开患者小程序" placement="top">
                <button type="button" className="ha-icon-btn ha-icon-btn--xs" onClick={openMiniapp} aria-label="打开患者小程序">
                  <MiniappIcon />
                </button>
              </Tooltip>
              <Tooltip title={isDark ? "切换浅色模式" : "切换深色模式"} placement="top">
                <button
                  type="button"
                  className="ha-icon-btn ha-icon-btn--xs"
                  onClick={onToggleTheme}
                  aria-label={isDark ? "切换浅色模式" : "切换深色模式"}
                >
                  <ThemeIcon isDark={isDark} />
                </button>
              </Tooltip>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
