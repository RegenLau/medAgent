import React, { useEffect, useState } from "react";
import { api } from "./api";
import MiniappView from "./components/MiniappView";
import HospitalView from "./components/HospitalView";
import CommissionView from "./components/CommissionView";
import MonographDrawer from "./components/MonographDrawer";

function routeFromPath() {
  const p = window.location.pathname;
  if (p.startsWith("/miniapp")) return "miniapp";
  if (p.startsWith("/hospital")) return "hospital";
  return "commission";
}

export default function App() {
  const [route, setRoute] = useState(routeFromPath);
  const [boot, setBoot] = useState(null);
  const [hospitalId, setHospitalId] = useState("hf_lead");
  const [month, setMonth] = useState("2026-11");
  const [refreshKey, setRefreshKey] = useState(0);
  const [drawerDrugId, setDrawerDrugId] = useState(null);
  const [resetting, setResetting] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = (message, kind = "info") => {
    setToast({ message, kind, id: Date.now() });
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4600);
    return () => clearTimeout(t);
  }, [toast?.id]);

  useEffect(() => {
    const onPop = () => setRoute(routeFromPath());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    const targetScope = route === "hospital" ? hospitalId : "hubei";
    api
      .setSession(targetScope)
      .then(() => api.bootstrap(targetScope))
      .then((res) => setBoot(res))
      .catch((e) => showToast(e.message, "error"));
  }, [route, hospitalId]);

  const navigate = (nextRoute, nextHospitalId) => {
    if (nextHospitalId) setHospitalId(nextHospitalId);
    setRoute(nextRoute);
    const path = nextRoute === "miniapp" ? "/miniapp" : nextRoute === "hospital" ? "/hospital" : "/commission";
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await api.resetDemo();
      setRefreshKey((k) => k + 1);
      showToast("演示数据已一键恢复至初始剧情状态（含 3 份预置红头样稿）。", "success");
    } catch (e) {
      showToast(e.message, "error");
    } finally {
      setResetting(false);
    }
  };

  const orgs = boot?.orgs || [];
  const months = boot?.months || ["2026-11", "2026-10", "2026-09"];
  const keyConfigured = Boolean(boot?.llm?.key_configured);

  return (
    <>
      {route === "miniapp" && (
        <MiniappView
          orgs={orgs}
          refreshKey={refreshKey}
          resetting={resetting}
          onResetDemo={handleResetDemo}
          onOpenMonograph={setDrawerDrugId}
          onGoHospital={(org) => navigate("hospital", org)}
          onGoCommission={() => navigate("commission")}
          onDataChanged={() => setRefreshKey((k) => k + 1)}
          onToast={showToast}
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
          onResetDemo={handleResetDemo}
          resetting={resetting}
          boot={boot}
          keyConfigured={keyConfigured}
          refreshKey={refreshKey}
          onOpenMonograph={setDrawerDrugId}
          onDataChanged={() => setRefreshKey((k) => k + 1)}
          onToast={showToast}
        />
      )}

      {route === "commission" && (
        <CommissionView
          orgs={orgs}
          month={month}
          months={months}
          onChangeMonth={setMonth}
          onSwitchPortal={(p) => navigate(p)}
          onResetDemo={handleResetDemo}
          resetting={resetting}
          boot={boot}
          skills={boot?.dsh_skills || []}
          keyConfigured={keyConfigured}
          refreshKey={refreshKey}
          onOpenMonograph={setDrawerDrugId}
          onDrillHospital={(org) => navigate("hospital", org)}
          onToast={showToast}
        />
      )}

      {/* 全局非打断 BoardUI 语义 Toast */}
      {toast && (
        <div className="fixed right-5 bottom-5 z-50 max-w-md">
          <div
            className={`rounded-2xl border px-4 py-3 text-body-2-medium shadow-lg ${
              toast.kind === "error"
                ? "border-status-rose-text/20 bg-status-rose-background text-status-rose-text"
                : toast.kind === "success"
                ? "border-status-lime-text/20 bg-status-lime-background text-status-lime-text"
                : "border-separator-border bg-background-primary-default text-text-primary"
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}

      {/* 全局 BoardUI Drawer 37 字段完整说明书抽屉 */}
      <MonographDrawer drugId={drawerDrugId} onClose={() => setDrawerDrugId(null)} />
    </>
  );
}
