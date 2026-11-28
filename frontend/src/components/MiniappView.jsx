import React, { useEffect, useState } from "react";
import {
  RiArrowRightLine,
  RiBarcodeLine,
  RiCameraLine,
  RiCheckboxCircleLine,
  RiFileTextLine,
  RiGovernmentLine,
  RiHospitalLine,
  RiQrCodeLine,
  RiRefreshLine,
  RiSearchLine,
  RiSnowflakeLine,
  RiTimeLine,
} from "@remixicon/react";
import { ThemeToggle } from "@/components/application/theme/theme-toggle";
import { Chip } from "@/components/base/badges/chip";
import { Button } from "@/components/base/buttons/button";
import { api } from "../api";

export default function MiniappView({
  orgs,
  onOpenMonograph,
  onGoHospital,
  onGoCommission,
  onResetDemo,
  resetting,
  onToast,
  refreshKey,
  onDataChanged,
}) {
  const [selectedOrg, setSelectedOrg] = useState("hf_lead");
  const [phoneTab, setPhoneTab] = useState("register");
  const [query, setQuery] = useState("");
  const [drugResults, setDrugResults] = useState([]);
  const [selectedDrug, setSelectedDrug] = useState(null);
  const [briefCard, setBriefCard] = useState(null);
  const [recNote, setRecNote] = useState("");
  const [sourceChannel, setSourceChannel] = useState("拍药盒OCR");

  const [patientAlias, setPatientAlias] = useState("陈**");
  const [ageGroup, setAgeGroup] = useState("儿童");
  const [qty, setQty] = useState(1);
  const [expectedDate, setExpectedDate] = useState("2026-11-30");
  const [submitting, setSubmitting] = useState(false);

  const [myRequests, setMyRequests] = useState([]);

  useEffect(() => {
    api.drugs(query).then((res) => setDrugResults(res.items || [])).catch(() => {});
  }, [query]);

  useEffect(() => {
    api.shortages(selectedOrg, "2026-11").then((res) => setMyRequests(res.items || [])).catch(() => {});
  }, [selectedOrg, refreshKey]);

  useEffect(() => {
    handleRecognize("box_ocr");
  }, []);

  const handleRecognize = async (mode) => {
    try {
      const res = await api.miniappRecognize(mode);
      setSelectedDrug(res.drug);
      setBriefCard(res.brief_card);
      setRecNote(res.recognition_note);
      setSourceChannel(res.source_channel);
      setAgeGroup(res.drug.pediatric_tag === "适用" && res.drug.std_drug_id !== "YP-1010" ? "儿童" : "老年");
    } catch (e) {
      onToast?.(e.message, "error");
    }
  };

  const handlePickDrug = async (drug) => {
    setSelectedDrug(drug);
    setSourceChannel("搜索选药");
    setRecNote(`已从 AI 数智人药师 28.5 万药品库精准匹配标准品规（批准文号：${drug.license_info}）`);
    try {
      const det = await api.monograph(drug.std_drug_id);
      const fmap = Object.fromEntries(det.fields_37.map((f) => [f.key, f.value]));
      setBriefCard({
        indication_label: det.display_indication_label,
        indication: fmap.indication || "",
        dosage: fmap.dosage || "",
        warnings: fmap.warnings || "",
        children: fmap.warningsChildren || det.population_fallback_note || "",
        storage: fmap.storage || "",
        amend_date: det.master.amend_date,
      });
    } catch {
      setBriefCard(null);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedDrug) return;
    setSubmitting(true);
    try {
      const { item } = await api.submitShortage({
        std_org_id: selectedOrg,
        std_drug_id: selectedDrug.std_drug_id,
        patient_alias: patientAlias,
        age_group: ageGroup,
        source_channel: sourceChannel,
        requested_qty: Number(qty),
        expected_date: expectedDate,
      });
      onDataChanged?.();
      setPhoneTab("progress");
      onToast?.(
        `患者缺药单 ${item.request_no} 已提交至${item.dept_name}，医院端与卫健委端待处理实时 +1！`,
        "success"
      );
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const pendingCount = myRequests.filter((r) => r.status !== "已满足").length;

  return (
    <div className="flex min-h-screen flex-col bg-background-full">
      {/* 顶部清爽 BoardUI 导航条，方便随时切回 B 端后台 */}
      <header className="border-b border-separator-border bg-background-primary-default px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-linear-to-b from-accent-500 to-accent-600 text-body-2-semibold text-white">
              药
            </div>
            <div>
              <div className="text-body-semibold text-text-primary">患者小程序 H5 演示入口</div>
              <div className="text-caption-1-regular text-text-tertiary">挂接湖北省医院小程序 · AI 数智人药师带药缺药登记</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="small" leadingIcon={RiHospitalLine} onClick={() => onGoHospital(selectedOrg)}>
              医院药师后台
            </Button>
            <Button variant="primary" size="small" leadingIcon={RiGovernmentLine} onClick={onGoCommission}>
              省卫健委后台
            </Button>
            <Button variant="secondary" size="small" leadingIcon={RiRefreshLine} disabled={resetting} onClick={onResetDemo}>
              复位演示
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-start gap-8 px-4 py-7 sm:px-6 lg:grid-cols-12">
        {/* 左：手机端仿真小程序外壳 */}
        <div className="flex justify-center lg:col-span-5">
          <div className="w-full max-w-[392px] overflow-hidden rounded-[38px] border-[8px] border-neutral-900 bg-background-primary-default shadow-xl">
            <div className="bg-linear-to-b from-accent-500 to-accent-600 px-5 pt-3 pb-4 text-white">
              <div className="flex items-center justify-between text-[11px] opacity-85">
                <span>21:30</span>
                <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[10px]">••• ｜ ◉</span>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-white/80">湖北省医院小程序 · AI数智人药师</div>
                  <h2 className="text-headline-semibold text-white">患者带药缺药登记</h2>
                </div>
                <select
                  value={selectedOrg}
                  onChange={(e) => setSelectedOrg(e.target.value)}
                  className="max-w-[140px] rounded-lg border border-white/25 bg-white/15 px-2 py-1 text-xs text-white outline-none"
                >
                  {orgs.map((o) => (
                    <option key={o.std_org_id} value={o.std_org_id} className="text-slate-900">
                      {o.dept_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="mt-3 grid grid-cols-2 rounded-lg bg-black/20 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPhoneTab("register")}
                  className={`cursor-pointer rounded-md py-1.5 font-medium transition ${
                    phoneTab === "register" ? "bg-white text-accent-600" : "text-white/85"
                  }`}
                >
                  带药缺药登记
                </button>
                <button
                  type="button"
                  onClick={() => setPhoneTab("progress")}
                  className={`cursor-pointer rounded-md py-1.5 font-medium transition ${
                    phoneTab === "progress" ? "bg-white text-accent-600" : "text-white/85"
                  }`}
                >
                  办理进度（{myRequests.length}）
                </button>
              </div>
            </div>

            <div className="max-h-[640px] overflow-y-auto bg-background-secondary-default p-4">
              {phoneTab === "register" ? (
                <div className="space-y-3.5">
                  <div>
                    <div className="mb-1.5 text-caption-1-medium text-text-secondary">
                      方式一：AI 数智人药师一键识药（演示模拟）
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { mode: "box_ocr", icon: RiCameraLine, label: "拍药盒 OCR" },
                        { mode: "barcode", icon: RiBarcodeLine, label: "扫 69 条码" },
                        { mode: "rx_code", icon: RiQrCodeLine, label: "处方码识别" },
                      ].map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.mode}
                            type="button"
                            onClick={() => handleRecognize(item.mode)}
                            className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-separator-border bg-background-primary-default py-2.5 text-caption-2-medium text-text-primary transition hover:border-accent-500 hover:text-accent-500"
                          >
                            <Icon className="size-4 text-accent-500" />
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="relative">
                    <RiSearchLine className="pointer-events-none absolute top-2.5 left-3 size-4 text-foreground-icon-secondary" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="或搜药名 / 商品名 / 69码（如：二甲双胍）"
                      className="w-full rounded-xl border border-separator-border bg-background-primary-default py-2 pr-3 pl-9 text-caption-1-regular text-text-primary outline-none focus:border-accent-500"
                    />
                    {query.trim() && drugResults.length > 0 && (
                      <div className="mt-1 max-h-36 overflow-y-auto rounded-xl border border-separator-border bg-background-primary-default shadow-md">
                        {drugResults.slice(0, 6).map((d) => (
                          <button
                            key={d.std_drug_id}
                            type="button"
                            onClick={() => {
                              handlePickDrug(d);
                              setQuery("");
                            }}
                            className="flex w-full cursor-pointer items-center justify-between border-b border-separator-border px-3 py-2 text-start text-caption-1-medium text-text-primary last:border-0 hover:bg-background-primary-hover"
                          >
                            <span>{d.common_name}</span>
                            <span className="text-caption-2-regular text-text-tertiary">{d.spec}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {selectedDrug && (
                    <div className="rounded-xl border border-accent-500/30 bg-background-primary-default p-3.5 shadow-2xs">
                      {recNote && (
                        <div className="mb-2 rounded-lg bg-status-blue-background px-2.5 py-1.5 text-caption-2-regular text-status-blue-text">
                          {recNote}
                        </div>
                      )}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-body-2-semibold text-text-primary">
                            {selectedDrug.common_name}
                            {selectedDrug.trade_name && (
                              <span className="ms-1 text-caption-1-regular text-text-tertiary">({selectedDrug.trade_name})</span>
                            )}
                          </div>
                          <div className="mt-0.5 text-caption-2-regular text-text-tertiary">
                            {selectedDrug.dose_form} · {selectedDrug.pkg_spec} · {selectedDrug.manufacturer}
                          </div>
                        </div>
                        {selectedDrug.storage_mode === "cold_chain" && (
                          <Chip variant="caption" color="rose" className="gap-0.5">
                            <RiSnowflakeLine className="size-3" /> 冷链
                          </Chip>
                        )}
                      </div>

                      {briefCard && (
                        <div className="mt-2.5 space-y-1.5 rounded-lg bg-background-secondary-default p-2.5 text-caption-2-regular leading-relaxed text-text-secondary">
                          <div>
                            <strong className="text-text-primary">{briefCard.indication_label}：</strong>
                            {briefCard.indication.slice(0, 62)}...
                          </div>
                          {briefCard.warnings && (
                            <div className="text-status-rose-text">
                              <strong>警示语：</strong>
                              {briefCard.warnings.slice(0, 56)}...
                            </div>
                          )}
                          <div className="flex items-center justify-between pt-1">
                            <span className="text-text-tertiary">修订：{briefCard.amend_date}</span>
                            <button
                              type="button"
                              onClick={() => onOpenMonograph(selectedDrug.std_drug_id)}
                              className="inline-flex cursor-pointer items-center gap-1 font-medium text-accent-500 hover:underline"
                            >
                              <RiFileTextLine className="size-3.5" /> 完整 37 字段说明书
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <form
                    onSubmit={handleSubmit}
                    className="space-y-3 rounded-xl border border-separator-border bg-background-primary-default p-3.5"
                  >
                    <div className="grid grid-cols-2 gap-2.5 text-caption-1-regular">
                      <label className="block">
                        <span className="text-text-tertiary">患者称呼（脱敏）</span>
                        <input
                          value={patientAlias}
                          onChange={(e) => setPatientAlias(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-border-button-default bg-background-primary-default px-2.5 py-1.5 text-text-primary"
                          required
                        />
                      </label>
                      <label className="block">
                        <span className="text-text-tertiary">用药人群</span>
                        <select
                          value={ageGroup}
                          onChange={(e) => setAgeGroup(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-border-button-default bg-background-primary-default px-2.5 py-1.5 text-text-primary"
                        >
                          <option value="儿童">儿童</option>
                          <option value="成人">成人</option>
                          <option value="老年">老年</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="text-text-tertiary">需求数量（{selectedDrug?.pkg_unit || "盒"}）</span>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={qty}
                          onChange={(e) => setQty(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-border-button-default bg-background-primary-default px-2.5 py-1.5 text-text-primary tabular-nums"
                        />
                      </label>
                      <label className="block">
                        <span className="text-text-tertiary">期望领药日期</span>
                        <input
                          type="date"
                          value={expectedDate}
                          onChange={(e) => setExpectedDate(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-border-button-default bg-background-primary-default px-2.5 py-1.5 text-text-primary"
                        />
                      </label>
                    </div>
                    <Button type="submit" variant="primary" size="medium" disabled={submitting || !selectedDrug} className="w-full">
                      {submitting ? "正在提交至医院药剂科..." : "一键带药提交缺药登记"}
                    </Button>
                  </form>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {myRequests.slice(0, 8).map((r) => (
                    <div
                      key={r.id}
                      className="rounded-xl border border-separator-border bg-background-primary-default p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-body-2-semibold text-text-primary">{r.common_name}</span>
                        <Chip
                          variant="caption"
                          color={r.status === "已满足" ? "lime" : r.status === "处理中" ? "blue" : "rose"}
                        >
                          {r.status}
                        </Chip>
                      </div>
                      <div className="mt-1 text-caption-2-regular text-text-tertiary">
                        {r.request_no} · {r.requested_qty}{r.requested_unit} · {r.source_channel} · {r.created_at.slice(5, 16)}
                      </div>
                      {r.resolution_note && (
                        <div className="mt-2 rounded-lg bg-background-secondary-default px-2.5 py-1.5 text-caption-2-regular text-text-secondary">
                          药师回复：{r.resolution_note}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 右：闭环演示导览卡 */}
        <div className="flex flex-col gap-5 lg:col-span-7">
          <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
            <Chip variant="caption" color="blue" className="gap-1">
              <RiCheckboxCircleLine className="size-3.5" /> 演示第 1 步 · 承接鹤峰中心医院小程序起点
            </Chip>
            <h3 className="mt-3 text-title-2-semibold text-text-primary">
              患者 H5 独立业务入口，无缝复用 AI 数智人药师识药与 37 字段说明书
            </h3>
            <p className="mt-2 text-body-regular leading-relaxed text-text-secondary">
              患者在医院小程序内通过拍药盒 OCR、扫 69 条码或处方码精准锁定标准品规，先查看已审核说明书要点，再一键带药提交缺药登记。登记服务与大模型推理队列隔离，高并发出报时仍稳定可用。
            </p>

            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl bg-background-secondary-default p-4">
                <div className="text-caption-1-regular text-text-tertiary">当前医院本月登记</div>
                <div className="mt-1 text-title-1-semibold tabular-nums text-text-primary">{myRequests.length} 笔</div>
              </div>
              <div className="rounded-2xl bg-status-rose-background/60 p-4">
                <div className="text-caption-1-regular text-status-rose-text">当前待处理需求</div>
                <div className="mt-1 text-title-1-semibold tabular-nums text-status-rose-text">{pendingCount} 笔</div>
              </div>
              <div className="rounded-2xl bg-background-secondary-default p-4">
                <div className="text-caption-1-regular text-text-tertiary">患者与机构口径</div>
                <div className="mt-1.5 text-body-2-semibold text-status-lime-text">独立建账 · 关联不重算</div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <Button variant="primary" size="medium" trailingIcon={RiArrowRightLine} onClick={() => onGoHospital(selectedOrg)}>
                进入医院药师后台核实缺药单
              </Button>
              <Button variant="secondary" size="medium" leadingIcon={RiGovernmentLine} onClick={onGoCommission}>
                进入省卫健委监管后台
              </Button>
            </div>
          </section>

          <section className="rounded-2xl border border-separator-border bg-background-primary-default p-6 shadow-card">
            <h4 className="flex items-center gap-2 text-body-semibold text-text-primary">
              <RiTimeLine className="size-4 text-accent-500" /> 推荐的 3 条现场演示剧本
            </h4>
            <div className="mt-3 space-y-2.5 text-caption-1-regular leading-relaxed text-text-secondary">
              <div className="rounded-xl bg-background-secondary-default p-3.5">
                <strong className="text-text-primary">1. 点「拍药盒 OCR」（美林布洛芬混悬液）：</strong>
                提交至鹤峰中心医院，切医院后台可见待处理实时 +1、泰诺林同治疗领域备选参考（附防重复用药警示）以及通城临期余量跨院撮合。
              </div>
              <div className="rounded-xl bg-background-secondary-default p-3.5">
                <strong className="text-text-primary">2. 点「扫 69 条码」（诺和灵 30R 预混胰岛素）：</strong>
                切换容美镇中心卫生院提交，系统自动标出 <strong className="text-status-rose-text">2-8℃ 冷链储运核查</strong> 与牵头院临期余量调剂。
              </div>
              <div className="rounded-xl bg-background-secondary-default p-3.5">
                <strong className="text-text-primary">3. 搜「二甲双胍」提交至隽水镇社区卫生服务中心：</strong>
                切医院后台展示「0.5g 普通片 vs 缓释片不可直接 1:1 互换」与「0.25g 规格片数翻倍换算」两条临床红线。
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
