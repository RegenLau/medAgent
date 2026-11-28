import React, { useEffect, useState } from "react";
import {
  RiBuilding2Line,
  RiCheckboxCircleLine,
  RiFileList3Line,
  RiMedicineBottleLine,
  RiShieldFlashLine,
  RiSnowflakeLine,
} from "@remixicon/react";
import { Chip } from "@/components/base/badges/chip";
import { Drawer, DrawerBody, DrawerHeader } from "@/components/base/drawer/drawer";
import { Spinner } from "@/components/base/spinner/spinner";
import { api } from "../api";

const RISK_CHIP = {
  禁用: "rose",
  重度: "orange",
  监测治疗: "yellow",
  关注: "blue",
};

const POP_CHIP = {
  适用: "lime",
  慎用: "yellow",
  禁用: "rose",
  未明确: "neutral",
};

export default function MonographDrawer({ drugId, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("fields");
  const [showEmpty, setShowEmpty] = useState(true);

  useEffect(() => {
    if (!drugId) return;
    let active = true;
    setLoading(true);
    setError("");
    setTab("fields");
    api
      .monograph(drugId)
      .then((res) => active && setData(res))
      .catch((e) => active && setError(e.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [drugId]);

  const grouped = {};
  if (data?.fields_37) {
    for (const f of data.fields_37) {
      if (!showEmpty && !f.value) continue;
      if (!grouped[f.group]) grouped[f.group] = [];
      grouped[f.group].push(f);
    }
  }

  return (
    <Drawer
      isOpen={Boolean(drugId)}
      onOpenChange={(open) => {
        if (!open) onClose?.();
      }}
      placement="end"
      size="lg"
      aria-label="AI 数智人药师 37 字段完整说明书"
    >
      <DrawerHeader
        title={
          data
            ? `${data.master.common_name}${data.master.trade_name ? `（${data.master.trade_name}）` : ""}`
            : "AI 数智人药师 · 37 字段说明书"
        }
        description={
          data
            ? `${data.master.dose_form} · ${data.master.pkg_spec} · ${data.master.manufacturer} · 修订 ${data.master.amend_date}`
            : "正在加载结构化说明书..."
        }
      />

      <DrawerBody className="flex flex-col gap-4">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-12 text-body-regular text-text-secondary">
            <Spinner size="sm" /> 正在加载完整 37 字段说明书...
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-status-rose-text/20 bg-status-rose-background p-4 text-body-2-medium text-status-rose-text">
            {error}
          </div>
        )}

        {data && !loading && (
          <>
            {/* 主数据编码与标签条 */}
            <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-4">
              <div className="flex flex-wrap items-center gap-1.5">
                <Chip variant="caption" color="blue">
                  全量 {data.fields_count} 字段配置
                </Chip>
                {data.master.drug_type === "2" && (
                  <Chip variant="caption" color="orange">中成药</Chip>
                )}
                {data.master.drug_type === "3" && (
                  <Chip variant="caption" color="purple">院内制剂</Chip>
                )}
                {data.master.storage_mode === "cold_chain" && (
                  <Chip variant="caption" color="rose" className="gap-1">
                    <RiSnowflakeLine className="size-3.5" /> 2-8℃ 冷链
                  </Chip>
                )}
                <Chip variant="caption" color="lime" className="gap-1">
                  <RiCheckboxCircleLine className="size-3.5" /> {data.master.audit_status}
                </Chip>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-caption-1-regular text-text-secondary">
                <div>
                  <span className="text-text-tertiary">批准文号：</span>
                  <span className="font-mono text-text-primary">{data.master.license_info}</span>
                </div>
                <div>
                  <span className="text-text-tertiary">69 条码：</span>
                  <span className="font-mono text-text-primary">{data.master.barcode_69}</span>
                </div>
                <div className="col-span-2 truncate">
                  <span className="text-text-tertiary">医保编码：</span>
                  <span className="font-mono text-text-primary">{data.master.medicare_code}</span>
                </div>
                <div>
                  <span className="text-text-tertiary">治疗大类：</span>
                  <span className="text-text-primary">{data.master.category_l1}</span>
                </div>
                <div>
                  <span className="text-text-tertiary">储运要求：</span>
                  <span className="text-text-primary">{data.master.storage_note}</span>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
                <Chip variant="caption" color={POP_CHIP[data.master.pediatric_tag] || "neutral"}>
                  儿童：{data.master.pediatric_tag}
                </Chip>
                <Chip variant="caption" color={POP_CHIP[data.master.pregnancy_tag] || "neutral"}>
                  孕哺：{data.master.pregnancy_tag}
                </Chip>
                <Chip variant="caption" color={POP_CHIP[data.master.elderly_tag] || "neutral"}>
                  老年：{data.master.elderly_tag}
                </Chip>
              </div>

              {data.population_fallback_note && (
                <div className="mt-3 rounded-xl bg-status-yellow-background px-3 py-2 text-caption-1-regular text-status-yellow-text">
                  {data.population_fallback_note}
                </div>
              )}
            </div>

            {/* 抽屉内分组切换 */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator-border pb-2">
              <div className="flex gap-1.5">
                {[
                  { id: "fields", label: `全部 37 字段（${data.fields_count}）` },
                  { id: "ddi", label: `DDI 相互作用（${data.ddi_rules.length}）` },
                  { id: "stock", label: `四院实时库存（${data.hospital_stocks.length}）` },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`cursor-pointer rounded-lg px-3 py-1.5 text-caption-1-medium transition-colors ${
                      tab === t.id
                        ? "bg-background-tertiary-default text-text-primary"
                        : "text-text-tertiary hover:bg-background-secondary-hover hover:text-text-secondary"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              {tab === "fields" && (
                <label className="flex cursor-pointer items-center gap-1.5 text-caption-1-regular text-text-tertiary">
                  <input
                    type="checkbox"
                    checked={showEmpty}
                    onChange={(e) => setShowEmpty(e.target.checked)}
                    className="rounded"
                  />
                  显示空置配置项
                </label>
              )}
            </div>

            {/* 37 字段完整分组 */}
            {tab === "fields" && (
              <div className="space-y-4">
                {Object.entries(grouped).map(([groupName, fields]) => (
                  <section key={groupName}>
                    <h4 className="mb-2 flex items-center gap-1.5 text-caption-1-semibold text-text-secondary">
                      <RiMedicineBottleLine className="size-4 text-foreground-icon-secondary" />
                      {groupName}
                    </h4>
                    <div className="divide-y divide-separator-border overflow-hidden rounded-2xl border border-separator-border bg-background-primary-default">
                      {fields.map((f) => {
                        const isWarn = (f.key === "warnings" || f.key === "contraindication") && f.value;
                        return (
                          <div
                            key={f.key}
                            className={`px-3.5 py-2.5 ${isWarn ? "bg-status-rose-background/40" : ""}`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-body-2-medium ${
                                  isWarn ? "text-status-rose-text" : "text-text-primary"
                                }`}
                              >
                                #{f.order} {f.label}
                              </span>
                              <code className="rounded bg-background-secondary-default px-1.5 py-0.5 font-mono text-[11px] text-text-tertiary">
                                {f.key}
                              </code>
                            </div>
                            <p
                              className={`mt-1 text-caption-1-regular leading-relaxed ${
                                f.value ? "text-text-secondary" : "italic text-text-tertiary"
                              }`}
                            >
                              {f.value || "（该剂型/中成药说明书未单列此项）"}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}

            {/* DDI 用药相互作用 */}
            {tab === "ddi" && (
              <div className="space-y-2.5">
                {data.ddi_rules.length === 0 ? (
                  <div className="rounded-2xl bg-background-secondary-default p-6 text-center text-body-2-regular text-text-tertiary">
                    本品在当前演示 DDI 规则库中暂无高危联用记录，临床联用请以完整说明书为准。
                  </div>
                ) : (
                  data.ddi_rules.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-2xl border border-separator-border bg-background-primary-default p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-body-medium text-text-primary">
                          <RiShieldFlashLine className="size-4 text-status-rose-text" />
                          {r.drug_a_common} ＋ {r.drug_b_common}
                        </div>
                        <Chip variant="caption" color={RISK_CHIP[r.risk_level] || "blue"}>
                          {r.risk_level}
                        </Chip>
                      </div>
                      <p className="mt-2 text-caption-1-regular leading-relaxed text-text-secondary">{r.detail}</p>
                      <p className="mt-2 text-caption-2-regular text-text-tertiary">
                        依据：{r.monograph_basis} · 来源：{r.source_hospital}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* 四院实时库存 */}
            {tab === "stock" && (
              <div className="space-y-2">
                {data.hospital_stocks.map((s) => (
                  <div
                    key={s.std_org_id}
                    className="flex items-center justify-between rounded-2xl border border-separator-border bg-background-primary-default px-4 py-3"
                  >
                    <div>
                      <div className="flex items-center gap-2 text-body-2-medium text-text-primary">
                        <RiBuilding2Line className="size-4 text-foreground-icon-secondary" />
                        {s.dept_name}
                        <Chip variant="caption" color="soft">{s.hosp_level}</Chip>
                      </div>
                      <div className="mt-1 text-caption-1-regular text-text-tertiary">
                        {s.ygt_name} · 批号 {s.batch_no} · 效期至 {s.expire_date}（剩 {s.remaining_days_raw} 天）
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div
                        className={`text-headline-semibold ${
                          s.inventory_num === 0
                            ? "text-status-rose-text"
                            : s.inventory_num < s.threshold_num
                            ? "text-status-orange-text"
                            : "text-status-lime-text"
                        }`}
                      >
                        {s.inventory_num} {data.master.pkg_unit}
                      </div>
                      <div className="text-caption-2-regular text-text-tertiary">预警线 {s.threshold_num}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1.5 pt-2 text-caption-2-regular text-text-tertiary">
              <RiFileList3Line className="size-3.5" /> 数据底座：{data.source_system}
            </div>
          </>
        )}
      </DrawerBody>
    </Drawer>
  );
}
