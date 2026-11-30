import React, { useEffect, useMemo, useRef, useState } from "react";
import { App as AntdApp, ConfigProvider } from "antd";
import antdZhCN from "antd/locale/zh_CN";
import { api, setDemoTicket } from "./api";
import { buildAppTheme } from "./theme";
import MiniappView from "./components/MiniappView";
import MonographDrawer from "./components/MonographDrawer";

const HospitalView = React.lazy(() => import("./components/HospitalView"));

function routeFromPath() {
  const p = window.location.pathname;
  if (p.startsWith("/miniapp")) return "miniapp";
  return "hospital";
}

/**
 * 独立服务 1 前端入口：缺药登记与医院药学服务（患者小程序 /miniapp + 医院缺药审核与智能库管后台 /hospital）。
 * 不包含卫健委数字药政智能体与运营后台代码，可独立构建与部署。
 */
function ShortageShell({ isDark, onToggleTheme }) {
  const { message } = AntdApp.useApp();
  const [route, setRoute] = useState(routeFromPath);
  const [boot, setBoot] = useState(null);
  const [bootError, setBootError] = useState("");
  const [hospitalId, setHospitalId] = useState("tc_lead");
  const [month, setMonth] = useState("2026-11");
  const [refreshKey, setRefreshKey] = useState(0);
  const [drawerDrugId, setDrawerDrugId] = useState(null);
  const updates = useRef(null);

  useEffect(() => {
    const refresh = () => setRefreshKey((k) => k + 1);
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("dsh-data") : null;
    if (channel) channel.onmessage = refresh;
    updates.current = channel;
    window.addEventListener("focus", refresh);
    return () => {
      channel?.close();
      window.removeEventListener("focus", refresh);
    };
  }, []);

  const refreshData = (event = "updated") => {
    setRefreshKey((k) => k + 1);
    updates.current?.postMessage(event);
  };

  const showToast = (content, kind = "info") => {
    if (kind === "error") message.error(content);
    else if (kind === "success") message.success(content);
    else if (kind === "warning") message.warning(content);
    else message.info(content);
  };

  useEffect(() => {
    const onPop = () => setRoute(routeFromPath());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    let active = true;
    setBootError("");
    setBoot(null);
    const setup =
      route === "miniapp"
        ? Promise.resolve({ ticket: "" })
        : api.setSession({ scope: hospitalId });
    setup
      .then((session) => {
        if (!active) return;
        setDemoTicket(session.ticket);
        return api.bootstrap();
      })
      .then((res) => active && setBoot(res))
      .catch((e) => {
        if (active) {
          setBootError(e.message);
          showToast(e.message, "error");
        }
      });
    return () => {
      active = false;
    };
  }, [route, hospitalId]);

  useEffect(() => {
    if (refreshKey === 0 || route === "miniapp") return;
    let active = true;
    api
      .bootstrap()
      .then((res) => active && setBoot(res))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [refreshKey, route]);

  const navigate = (nextRoute, nextHospitalId) => {
    if (nextHospitalId) setHospitalId(nextHospitalId);
    const target = nextRoute === "miniapp" ? "miniapp" : "hospital";
    setRoute(target);
    const path = target === "miniapp" ? "/miniapp" : "/hospital";
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
  };

  const handleSwitchOrganization = (nextPortal, nextTarget) => {
    if (nextPortal === "hospital") {
      navigate("hospital", nextTarget || hospitalId);
    } else if (nextPortal === "miniapp") {
      navigate("miniapp");
    }
  };

  const orgs = boot?.orgs || [];
  const months = boot?.months || ["2026-11", "2026-10", "2026-09"];
  const peerUrls = boot?.peer_urls || null;

  useEffect(() => {
    document.title = route === "miniapp" ? "一码管医疗 · 缺药登记" : "一码管药事台 · 缺药与智能库管";
  }, [route]);

  const waiting = <p role="status">正在打开一码管药事台…</p>;
  if (route === "hospital" && boot?.current_scope !== hospitalId) {
    return bootError ? (
      <p role="alert">
        工作台打开失败：{bootError}。
        <button onClick={() => window.location.reload()}>刷新重试</button>
      </p>
    ) : (
      waiting
    );
  }

  return (
    <React.Suspense fallback={waiting}>
      {route === "miniapp" && (
        <MiniappView
          orgs={orgs}
          refreshKey={refreshKey}
          isDark={isDark}
          onToggleTheme={onToggleTheme}
          onOpenMonograph={setDrawerDrugId}
          onGoHospital={(org) => navigate("hospital", org)}
          onDataChanged={refreshData}
          onToast={showToast}
          serviceMode="shortage"
          peerUrls={peerUrls}
        />
      )}

      {route === "hospital" && (
        <HospitalView
          orgs={orgs}
          orgId={hospitalId}
          onChangeHospital={setHospitalId}
          month={month}
          months={months}
          onChangeMonth={setMonth}
          onSwitchPortal={(p) => navigate(p)}
          onSwitchOrganization={handleSwitchOrganization}
          boot={boot}
          refreshKey={refreshKey}
          isDark={isDark}
          onToggleTheme={onToggleTheme}
          onOpenMonograph={setDrawerDrugId}
          onDataChanged={refreshData}
          onToast={showToast}
          serviceMode="shortage"
          peerUrls={peerUrls}
        />
      )}

      <MonographDrawer drugId={drawerDrugId} onClose={() => setDrawerDrugId(null)} />
    </React.Suspense>
  );
}

export default function ShortageApp() {
  const [isDark, setIsDark] = useState(() => {
    try {
      return window.localStorage.getItem("dsh-theme") === "dark";
    } catch {
      return false;
    }
  });

  const themeConfig = useMemo(() => buildAppTheme(isDark), [isDark]);

  useEffect(() => {
    document.documentElement.style.colorScheme = isDark ? "dark" : "light";
    document.body.style.backgroundColor = isDark ? "#131418" : "#FFFFFF";
  }, [isDark]);

  const toggleTheme = () => {
    setIsDark((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("dsh-theme", next ? "dark" : "light");
      } catch {
        // 忽略存储限制
      }
      return next;
    });
  };

  return (
    <ConfigProvider locale={antdZhCN} theme={themeConfig}>
      <AntdApp>
        <ShortageShell isDark={isDark} onToggleTheme={toggleTheme} />
      </AntdApp>
    </ConfigProvider>
  );
}
