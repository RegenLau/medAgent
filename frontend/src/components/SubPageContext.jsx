import React, { createContext, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Breadcrumb, Button } from "antd";
import { ArrowLeftOutlined } from "@ant-design/icons";

export const SubPageContext = createContext({
  headerSlotEl: null,
  registerSubPage: () => () => {},
  navResetSeq: 0,
  scrollStageTop: () => {},
});

export function useSubPageContext() {
  return useContext(SubPageContext);
}

/**
 * 监听左侧导航点击或范围切换信号，自动退出当前下级详情页回到模块主视图。
 */
export function useSubPageReset(onReset) {
  const { navResetSeq } = useSubPageContext();
  const prevSeqRef = useRef(navResetSeq);
  const resetFnRef = useRef(onReset);
  resetFnRef.current = onReset;

  useEffect(() => {
    if (prevSeqRef.current !== navResetSeq) {
      prevSeqRef.current = navResetSeq;
      resetFnRef.current?.();
    }
  }, [navResetSeq]);
}

/**
 * 标准 Ant Design Pro 下级完整详情页页头：
 * 挂载时通过 Portal 替换 AdminLayout 顶栏，呈现「面包屑 + 返回按钮 + 标题 + 操作区」；
 * 卸载时立即恢复上级页面的标题栏与一级 Tabs，不丢失上级列表筛选和分页状态。
 */
export function SubPageHeader({
  breadcrumbs = [],
  title,
  tags = null,
  extra = null,
  onBack,
}) {
  const { headerSlotEl, registerSubPage, scrollStageTop } = useSubPageContext();

  useLayoutEffect(() => registerSubPage(), [registerSubPage]);

  useEffect(() => {
    scrollStageTop();
  }, [title, scrollStageTop]);

  const content = (
    <header className="wb-page-header wb-page-header--sub">
      {breadcrumbs.length > 0 && (
        <div className="wb-subpage-breadcrumb">
          <Breadcrumb
            items={breadcrumbs.map((item, idx) => ({
              key: `${item.label}-${idx}`,
              title: item.onClick ? (
                <button type="button" className="wb-crumb-link" onClick={item.onClick}>
                  {item.label}
                </button>
              ) : (
                <span className="wb-crumb-current">{item.label}</span>
              ),
            }))}
          />
        </div>
      )}
      <div className="wb-page-header-main wb-subpage-header-main">
        <div className="wb-title-group wb-subpage-title-group">
          {onBack && (
            <>
              <Button
                type="text"
                icon={<ArrowLeftOutlined />}
                onClick={onBack}
                className="wb-subpage-back-btn"
              >
                返回
              </Button>
              <span className="wb-subpage-divider" aria-hidden="true" />
            </>
          )}
          <h1 className="wb-page-title">{title}</h1>
          {tags}
        </div>
        {extra && <div className="wb-topbar-actions">{extra}</div>}
      </div>
    </header>
  );

  if (headerSlotEl) {
    return createPortal(content, headerSlotEl);
  }
  return content;
}
