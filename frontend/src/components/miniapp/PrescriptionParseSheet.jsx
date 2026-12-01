import React, { useEffect, useState } from "react";
import {
  CameraOutlined,
  CheckOutlined,
  CloseOutlined,
  MedicineBoxOutlined,
  ZoomInOutlined,
} from "@ant-design/icons";
import { api } from "../../api";

function formatDrugTitle(drug) {
  if (!drug) return "";
  return drug.trade_name ? `${drug.trade_name} · ${drug.common_name}` : drug.common_name;
}

/**
 * 外院纸质处方拍照解析弹窗：
 * - mode="shortage"：患者勾选处方上本院缺货的 1–3 个品规，一键带入缺药登记单；
 * - mode="consult"：展示本次处方药品清单（对齐 Figma 扫处方页 5221:14043），可进入 AI 药师用药咨询或一键转缺药登记。
 */
export default function PrescriptionParseSheet({
  open,
  mode = "shortage",
  initialSample = "tongji_peds",
  initialFilename = "",
  maxSelect = 3,
  existingDrugIds = new Set(),
  onClose,
  onRetake,
  onConfirmShortage,
  onConsultDrug,
  onRegisterSingleDrug,
  onPreviewDrug,
  onToast,
}) {
  const [loading, setLoading] = useState(false);
  const [parsed, setParsed] = useState(null);
  const [checkedIds, setCheckedIds] = useState([]);

  const loadSample = async (nextSample, filename = "") => {
    setLoading(true);
    try {
      const res = await api.miniappParsePrescription(nextSample, filename);
      setParsed(res);
      // 处方解析后不默认勾选药品，交由患者自主核对勾选缺货项
      setCheckedIds([]);
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    loadSample(initialSample, initialFilename);
  }, [open, initialSample, initialFilename]);

  if (!open) return null;

  const handleToggleCheck = (drugId) => {
    if (existingDrugIds.has(drugId)) return;
    setCheckedIds((prev) => {
      if (prev.includes(drugId)) return prev.filter((id) => id !== drugId);
      if (prev.length >= maxSelect) {
        onToast?.(`本次最多还可勾选 ${maxSelect} 个药品`, "warning");
        return prev;
      }
      return [...prev, drugId];
    });
  };

  const handleConfirm = () => {
    if (!parsed) return;
    const chosen = (parsed.items || []).filter((it) => checkedIds.includes(it.drug.std_drug_id));
    if (chosen.length === 0) {
      onToast?.("请先勾选至少 1 个缺药品规", "warning");
      return;
    }
    onConfirmShortage?.({
      items: chosen,
      ageGroup: parsed.age_group,
      hospitalName: parsed.hospital_name,
      rxNo: parsed.rx_no,
      sourceChannel: parsed.source_channel || "拍处方解析",
    });
  };

  return (
    <div
      className="ma-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={mode === "shortage" ? "拍外院处方解析缺药" : "处方识别用药清单"}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="ma-sheet is-tall">
        <div className="ma-sheet-header">
          <span className="ma-sheet-title">
            {mode === "shortage" ? "拍外院处方解析（选填）" : "处方识别 · 本次处方药品"}
          </span>
          <button
            type="button"
            className="ma-sheet-close"
            aria-label="关闭处方解析"
            onClick={onClose}
          >
            <CloseOutlined />
          </button>
        </div>

        <div className="ma-sheet-list">
          {loading ? (
            <div className="ma-rx-loading">
              <CameraOutlined style={{ fontSize: 24, color: "#554cf5" }} />
              <div>正在识别处方抬头与药品条目...</div>
            </div>
          ) : parsed ? (
            <>
              <div className="ma-rx-paper">
                <div className="ma-rx-paper-top">
                  <div>
                    <div className="ma-rx-paper-hosp">{parsed.hospital_name}</div>
                    <div className="ma-rx-paper-meta">
                      {parsed.department} · {parsed.rx_date} · {parsed.rx_no}
                    </div>
                  </div>
                  <span className="ma-rx-ocr-tag">OCR 已解析</span>
                </div>
                <div className="ma-rx-paper-diag">临床诊断：{parsed.diagnosis}</div>
              </div>

              <div className="ma-rx-list-tip">
                {mode === "shortage"
                  ? "勾选本院缺货药品（选填，无处方也可直接搜索）："
                  : "已列出处方标准品规，点击可咨询或登记缺药："}
              </div>

              <div className="ma-rx-items">
                {(parsed.items || []).map((entry) => {
                  const { drug, qty, sig } = entry;
                  const alreadyAdded = existingDrugIds.has(drug.std_drug_id);
                  const checked = checkedIds.includes(drug.std_drug_id);
                  return (
                    <div
                      key={drug.std_drug_id}
                      className={`ma-rx-item ${mode === "shortage" && checked ? "is-checked" : ""}`}
                    >
                      {mode === "shortage" && (
                        <button
                          type="button"
                          className={`ma-rx-checkbox ${checked ? "is-checked" : ""} ${alreadyAdded ? "is-disabled" : ""}`}
                          disabled={alreadyAdded}
                          aria-label={`选择${drug.common_name}`}
                          onClick={() => handleToggleCheck(drug.std_drug_id)}
                        >
                          {checked && <CheckOutlined style={{ fontSize: 11 }} />}
                        </button>
                      )}

                      <button
                        type="button"
                        className="ma-thumb-zoom-btn is-rx"
                        aria-label={`放大查看${drug.common_name}药盒大图`}
                        title="点图放大核对药盒"
                        onClick={() => onPreviewDrug?.(drug)}
                      >
                        {drug.image_url ? (
                          <img src={drug.image_url} alt={drug.common_name} className="ma-rx-thumb" />
                        ) : (
                          <div className="ma-drug-thumb-fallback">
                            <MedicineBoxOutlined />
                          </div>
                        )}
                        <span className="ma-thumb-zoom-badge" aria-hidden="true">
                          <ZoomInOutlined />
                        </span>
                      </button>

                      <div className="ma-rx-item-body">
                        <div className="ma-rx-item-title">
                          <span>{formatDrugTitle(drug)}</span>
                        </div>
                        <div className="ma-rx-item-spec">
                          {drug.spec} · {drug.pkg_spec} · 处方量 {qty}
                          {drug.pkg_unit}
                        </div>
                        {drug.manufacturer && (
                          <div className="ma-rx-item-mfr">{drug.manufacturer}</div>
                        )}
                        <div className="ma-rx-item-sig">{sig}</div>

                        {mode === "consult" ? (
                          <div className="ma-rx-consult-actions">
                            <button
                              type="button"
                              className="ma-rx-btn-outline"
                              onClick={() => onRegisterSingleDrug?.(entry, parsed)}
                            >
                              登记缺药
                            </button>
                            <button
                              type="button"
                              className="ma-rx-btn-primary"
                              onClick={() => onConsultDrug?.(drug)}
                            >
                              进入用药咨询
                            </button>
                          </div>
                        ) : (
                          alreadyAdded && (
                            <div className="ma-rx-shortage-meta">
                              <span className="ma-rx-added-hint">已在缺药清单中</span>
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>

        <div className="ma-rx-sheet-foot">
          {mode === "shortage" ? (
            <div className="ma-rx-foot-actions">
              <button
                type="button"
                className="ma-rx-retake-btn"
                onClick={() => onRetake?.()}
              >
                <CameraOutlined style={{ fontSize: 14 }} />
                <span>重新识别</span>
              </button>
              <button
                type="button"
                className={`ma-submit-btn ${checkedIds.length === 0 ? "is-incomplete" : ""}`}
                disabled={loading || checkedIds.length === 0}
                onClick={handleConfirm}
              >
                带入缺药清单（已选 {checkedIds.length} 项）
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="ma-rx-retake-btn is-full"
              onClick={() => onRetake?.()}
            >
              <CameraOutlined style={{ fontSize: 14 }} />
              <span>重新识别</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
