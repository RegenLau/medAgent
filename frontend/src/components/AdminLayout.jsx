import React, { useState } from "react";
import {
  RiCloseLine,
  RiCpuLine,
  RiGovernmentLine,
  RiHospitalLine,
  RiMenuLine,
  RiRefreshLine,
  RiSearchLine,
  RiShieldCheckLine,
  RiSideBarFill,
  RiSmartphoneLine,
} from "@remixicon/react";
import { ThemeToggle } from "@/components/application/theme/theme-toggle";
import { Counter } from "@/components/base/badges/counter";
import { Chip } from "@/components/base/badges/chip";
import { Breadcrumb, BreadcrumbItem } from "@/components/base/breadcrumb/breadcrumb";
import { Button } from "@/components/base/buttons/button";
import { IconButton } from "@/components/base/buttons/icon-button";
import { Divider } from "@/components/base/divider/divider";
import { Select, SelectItem } from "@/components/base/select/select";
import { cx } from "@/utils/cx";

/**
 * 基于 BoardUI 0.5.9 浮动侧边栏与语义 Token 打造的 B 端企业级后台外壳。
 * 严格遵循 BoardUI 设计规范：floating sidebar（260px/60px 可折叠）、语义表面色与复合字号、明暗主题无缝切换。
 */
export default function AdminLayout({
  portal, // "commission" | "hospital"
  portalTitle,
  portalSubtitle,
  navGroups,
  activeNav,
  onSelectNav,
  orgs,
  hospitalId,
  onChangeHospital,
  month,
  months,
  onChangeMonth,
  onSwitchPortal,
  onResetDemo,
  resetting,
  boot,
  pageTitle,
  breadcrumbTrail,
  headerActions,
  children,
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [navQuery, setNavQuery] = useState("");

  const q = navQuery.trim().toLowerCase();

  const renderSidebarBody = (isMobile = false) => {
    const isCol = isMobile ? false : collapsed;
    return (
      <aside
        className={cx(
          "flex h-full shrink-0 flex-col justify-between overflow-hidden rounded-3xl border border-border-button-white bg-background-secondary-default shadow-sidebar transition-[width] duration-300 ease-in-out",
          isCol ? "w-[64px] px-2.5 py-3" : "w-[264px] p-3"
        )}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto [scrollbar-width:none]">
          {/* 顶部品牌与折叠按钮 */}
          <div className={cx("flex items-center", isCol ? "flex-col gap-2.5" : "justify-between px-1")}>
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-linear-to-b from-accent-500 to-accent-600 text-body-semibold text-white shadow-xs">
                药
              </div>
              {!isCol && (
                <div className="min-w-0">
                  <div className="truncate text-body-semibold text-text-primary">{portalTitle}</div>
                  <div className="truncate text-caption-1-regular text-text-tertiary">{portalSubtitle}</div>
                </div>
              )}
            </div>
            {isMobile ? (
              <IconButton
                icon={RiCloseLine}
                variant="ghost"
                size="small"
                aria-label="关闭侧边栏"
                onClick={() => setMobileOpen(false)}
              />
            ) : (
              <button
                type="button"
                aria-label={isCol ? "展开侧边栏" : "折叠侧边栏"}
                onClick={() => setCollapsed((v) => !v)}
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-foreground-icon-secondary transition-colors hover:bg-background-secondary-hover hover:text-foreground-icon-primary"
              >
                <RiSideBarFill className={cx("size-5 transition-transform duration-300", !isCol && "-scale-x-100")} />
              </button>
            )}
          </div>

          {/* 医院端院区切换器直接嵌入侧边栏顶部 */}
          {!isCol && portal === "hospital" && orgs.length > 0 && (
            <div className="px-0.5">
              <Select
                aria-label="当前工作医院"
                size="sm"
                selectedKey={hospitalId}
                onSelectionChange={(k) => k && onChangeHospital(String(k))}
                className="w-full"
              >
                {orgs.map((o) => (
                  <SelectItem key={o.std_org_id} id={o.std_org_id} textValue={o.dept_name}>
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="truncate">{o.dept_name}</span>
                      <span className="text-caption-1-regular text-text-tertiary">{o.hosp_level}</span>
                    </div>
                  </SelectItem>
                ))}
              </Select>
            </div>
          )}

          {/* 侧边栏快捷过滤 */}
          {!isCol && (
            <div className="flex items-center gap-2 rounded-full bg-background-tertiary-default px-3 py-1.5">
              <RiSearchLine className="size-4 shrink-0 text-foreground-icon-secondary" />
              <input
                value={navQuery}
                onChange={(e) => setNavQuery(e.target.value)}
                placeholder="筛选功能菜单..."
                className="w-full bg-transparent text-body-2-regular text-text-primary outline-none placeholder:text-text-tertiary"
              />
            </div>
          )}

          {/* 分组导航 */}
          <nav className="flex flex-col gap-3.5 px-0.5">
            {navGroups.map((grp) => {
              const items = grp.items.filter((it) => !q || it.label.toLowerCase().includes(q));
              if (items.length === 0) return null;
              return (
                <div key={grp.title} className="flex flex-col gap-1">
                  {!isCol && (
                    <div className="px-2 pb-0.5 text-caption-1-medium tracking-wide text-text-tertiary">
                      {grp.title}
                    </div>
                  )}
                  {items.map((item) => {
                    const Icon = item.icon;
                    const selected = activeNav === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        title={isCol ? item.label : undefined}
                        aria-current={selected ? "page" : undefined}
                        onClick={() => {
                          onSelectNav(item.key);
                          if (isMobile) setMobileOpen(false);
                        }}
                        className={cx(
                          "flex cursor-pointer items-center justify-between overflow-hidden rounded-2lg p-2 text-start transition-colors duration-200",
                          isCol ? "w-10 justify-center" : "w-full",
                          selected
                            ? "bg-linear-to-b from-accent-500 to-accent-600 text-white shadow-nav-selected"
                            : "text-text-secondary hover:bg-background-secondary-hover hover:text-text-primary"
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <Icon
                            className={cx("size-5 shrink-0", selected ? "text-white" : "text-foreground-icon-secondary")}
                            aria-hidden
                          />
                          {!isCol && <span className="truncate text-body-medium">{item.label}</span>}
                        </span>
                        {!isCol && item.badge !== undefined && item.badge !== null && (
                          <Counter color={selected ? "primary" : "neutral"}>{item.badge}</Counter>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          {/* 跨端入口切换 */}
          <Divider />
          <div className="flex flex-col gap-1 px-0.5">
            {!isCol && (
              <div className="px-2 pb-0.5 text-caption-1-medium tracking-wide text-text-tertiary">
                工作台入口切换
              </div>
            )}
            <button
              type="button"
              title={portal === "commission" ? "医院药师工作台" : "省卫健委监管后台"}
              onClick={() => {
                onSwitchPortal(portal === "commission" ? "hospital" : "commission");
                if (isMobile) setMobileOpen(false);
              }}
              className={cx(
                "flex cursor-pointer items-center gap-2.5 rounded-2lg p-2 text-text-secondary transition-colors hover:bg-background-secondary-hover hover:text-text-primary",
                isCol ? "w-10 justify-center" : "w-full"
              )}
            >
              {portal === "commission" ? (
                <RiHospitalLine className="size-5 shrink-0 text-foreground-icon-secondary" />
              ) : (
                <RiGovernmentLine className="size-5 shrink-0 text-foreground-icon-secondary" />
              )}
              {!isCol && (
                <span className="truncate text-body-medium">
                  {portal === "commission" ? "切换至医院药师后台" : "进入省卫健委监管后台"}
                </span>
              )}
            </button>
            <button
              type="button"
              title="患者小程序 H5"
              onClick={() => {
                onSwitchPortal("miniapp");
                if (isMobile) setMobileOpen(false);
              }}
              className={cx(
                "flex cursor-pointer items-center gap-2.5 rounded-2lg p-2 text-text-secondary transition-colors hover:bg-background-secondary-hover hover:text-text-primary",
                isCol ? "w-10 justify-center" : "w-full"
              )}
            >
              <RiSmartphoneLine className="size-5 shrink-0 text-foreground-icon-secondary" />
              {!isCol && <span className="truncate text-body-medium">患者小程序 H5 演示</span>}
            </button>
          </div>
        </div>

        {/* 侧边栏底部：BoardUI 明暗主题切换 + 合规算力卡 */}
        <div className="mt-3 flex shrink-0 flex-col gap-2.5 pt-2">
          {isCol ? <ThemeToggle collapsed /> : <ThemeToggle appearance="sidebar-segmented" />}

          {!isCol && (
            <div className="rounded-2xl border border-separator-border bg-background-primary-default p-3 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-status-lime-text">
                  <RiShieldCheckLine className="size-4 shrink-0" /> 脱敏合规就绪
                </span>
                <Chip variant="caption" color="blue">
                  DSH
                </Chip>
              </div>
              <p className="mt-1.5 text-caption-1-regular leading-relaxed text-text-tertiary">
                身份证已哈希脱敏 · 37 字段说明书已挂接
              </p>
              <div className="mt-1.5 flex items-center gap-1 text-caption-1-regular text-text-secondary">
                <RiCpuLine className="size-3.5 shrink-0 text-foreground-icon-secondary" />
                <span className="truncate">{boot?.llm?.model || "deepseek-flash"} · 可切本地算力</span>
              </div>
            </div>
          )}
        </div>
      </aside>
    );
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background-full">
      {/* 桌面端固定左侧浮动侧边栏 */}
      <div className="hidden h-full shrink-0 p-3 lg:block">{renderSidebarBody(false)}</div>

      {/* 移动端侧栏抽屉 */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-black/40 p-2 lg:hidden"
          onClick={() => setMobileOpen(false)}
        >
          <div className="h-full" onClick={(e) => e.stopPropagation()}>
            {renderSidebarBody(true)}
          </div>
        </div>
      )}

      {/* 右侧主业务区 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* B 端标准顶栏：面包屑 + 全局月份筛选 + 快捷操作 */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-separator-border bg-background-full px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <IconButton
              icon={RiMenuLine}
              variant="secondary"
              size="small"
              aria-label="打开菜单"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden"
            />
            <div className="min-w-0">
              <Breadcrumb>
                {breadcrumbTrail.map((b, idx) => (
                  <BreadcrumbItem
                    key={b.label}
                    icon={b.icon}
                    current={idx === breadcrumbTrail.length - 1}
                    onClick={b.onClick}
                  >
                    {b.label}
                  </BreadcrumbItem>
                ))}
              </Breadcrumb>
              <h1 className="mt-0.5 truncate text-title-2-semibold text-text-primary">{pageTitle}</h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {headerActions}
            <Select
              aria-label="统计月份"
              size="sm"
              selectedKey={month}
              onSelectionChange={(k) => k && onChangeMonth(String(k))}
              className="w-[126px]"
            >
              {(months || ["2026-11", "2026-10", "2026-09"]).map((m) => (
                <SelectItem key={m} id={m} textValue={`${m.replace("-", "年")}月`}>
                  <span className="tabular-nums">{m.replace("-", "年")}月</span>
                </SelectItem>
              ))}
            </Select>
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiSmartphoneLine}
              onClick={() => onSwitchPortal("miniapp")}
            >
              患者小程序
            </Button>
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiRefreshLine}
              disabled={resetting}
              onClick={onResetDemo}
            >
              {resetting ? "复位中" : "复位演示"}
            </Button>
          </div>
        </header>

        {/* 主内容滚动区 */}
        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5">{children}</div>
        </main>
      </div>
    </div>
  );
}
