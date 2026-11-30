import React, { useEffect, useRef, useState } from "react";
import {
  CameraOutlined,
  CloseOutlined,
  EllipsisOutlined,
  FileTextOutlined,
  LeftOutlined,
} from "@ant-design/icons";

const RX_VIEWFINDER_SAMPLES = [
  {
    key: "tongji_peds",
    shortLabel: "儿科处方",
    hospital: "华中科技大学同济医学院附属同济医院",
    dept: "儿科呼吸门诊",
    date: "2026-11-28",
    diag: "急性上呼吸道感染；支原体肺炎复诊",
    lines: [
      "1. 布洛芬混悬液（美林）100mL:2g × 1瓶",
      "2. 阿奇霉素干混悬剂（希舒美）0.1g×6袋 × 1盒",
      "3. 孟鲁司特钠咀嚼片（顺尔宁）4mg×7片 × 1盒",
    ],
  },
  {
    key: "tongji_chronic",
    shortLabel: "慢病处方",
    hospital: "华中科技大学同济医学院附属同济医院",
    dept: "内分泌内科门诊",
    date: "2026-11-28",
    diag: "2型糖尿病；原发性高血压",
    lines: [
      "1. 精蛋白生物合成人胰岛素（诺和灵30R）× 2支",
      "2. 盐酸二甲双胍片（格华止）0.5g×30片 × 2盒",
      "3. 苯磺酸氨氯地平片（络活喜）5mg×28片 × 1盒",
    ],
  },
];

const BOX_VIEWFINDER_SAMPLES = [
  {
    key: "box_ocr",
    shortLabel: "美林布洛芬",
    name: "美林 · 布洛芬混悬液",
    spec: "100mL:2g · 上海强生",
    barcode: "6901294120015",
    image: "/drugs/YP-1001.jpg",
  },
  {
    key: "barcode",
    shortLabel: "诺和灵30R",
    name: "诺和灵30R · 预混胰岛素",
    spec: "3mL:300IU · 诺和诺德",
    barcode: "6901294120107",
    image: "/drugs/YP-1010.jpeg",
  },
];

/**
 * 全屏 AI 识别拍照页（严格对齐 Figma 5221:12061 拍照 / 5221:11988 扫码 / 5221:11901 识别中）：
 * 支持「拍处方」「拍药盒」「扫码识别」切换、本地相册选图、切换演示样例，点击快门后播放识别中动效并返回识别结果。
 */
export default function AiCameraScreen({
  clock,
  statusBarIcons,
  wxTargetIcon,
  initialMode = "rx", // "rx" | "box" | "barcode"
  initialRxSample = "tongji_peds",
  onClose,
  onRecognized,
}) {
  const normalizeMode = (m) => (m === "rx" ? "rx" : "box");
  const [camMode, setCamMode] = useState(() => normalizeMode(initialMode));
  const [rxIdx, setRxIdx] = useState(initialRxSample === "tongji_chronic" ? 1 : 0);
  const [boxIdx, setBoxIdx] = useState(initialMode === "barcode" ? 1 : 0);
  const [albumImage, setAlbumImage] = useState(null);
  const [scanning, setScanning] = useState(false);
  const timerRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    setCamMode(normalizeMode(initialMode));
    if (initialMode === "barcode") setBoxIdx(1);
    if (initialMode === "box") setBoxIdx(0);
    setRxIdx(initialRxSample === "tongji_chronic" ? 1 : 0);
    setAlbumImage(null);
    setScanning(false);
  }, [initialMode, initialRxSample]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const currentRx = RX_VIEWFINDER_SAMPLES[rxIdx] || RX_VIEWFINDER_SAMPLES[0];
  const currentBox = BOX_VIEWFINDER_SAMPLES[boxIdx] || BOX_VIEWFINDER_SAMPLES[0];

  const triggerCapture = (uploadedFileName = "") => {
    if (scanning) return;
    setScanning(true);
    timerRef.current = setTimeout(() => {
      setScanning(false);
      if (camMode === "rx") {
        const guessSample =
          uploadedFileName && /慢病|糖尿|胰岛素|血压/i.test(uploadedFileName)
            ? "tongji_chronic"
            : currentRx.key;
        onRecognized?.({
          kind: "rx",
          sample: guessSample,
          filename: uploadedFileName,
        });
      } else {
        onRecognized?.({
          kind: "drug",
          recognizeMode: currentBox.key,
        });
      }
    }, 780);
  };

  const handlePickAlbum = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setAlbumImage({ name: file.name, url: String(reader.result || "") });
      triggerCapture(file.name);
    };
    reader.readAsDataURL(file);
  };

  const handleSwitchSample = () => {
    if (scanning) return;
    setAlbumImage(null);
    if (camMode === "rx") {
      setRxIdx((i) => (i + 1) % RX_VIEWFINDER_SAMPLES.length);
    } else {
      setBoxIdx((i) => (i + 1) % BOX_VIEWFINDER_SAMPLES.length);
    }
  };

  return (
    <div className="ma-cam-root">
      {/* 顶部浅紫灰导航栏（对齐 Figma 5221:12061 顶栏） */}
      <div className="ma-topbar ma-cam-topbar">
        <div className="ma-statusbar tabular-nums">
          <span>{clock}</span>
          {statusBarIcons}
        </div>
        <div className="ma-navbar">
          <button
            type="button"
            className="ma-nav-back"
            aria-label="返回上一页"
            onClick={onClose}
          >
            <LeftOutlined style={{ fontSize: 17 }} />
          </button>
          <span className="ma-nav-title">AI识别</span>
          <div className="ma-wx-capsule" aria-label="小程序操作胶囊">
            <button
              type="button"
              className="ma-wx-capsule-btn"
              aria-label="切换演示样例"
              title="切换演示样例"
              onClick={handleSwitchSample}
            >
              <EllipsisOutlined style={{ fontSize: 17 }} />
            </button>
            <span className="ma-wx-capsule-divider" />
            <button
              type="button"
              className="ma-wx-capsule-btn"
              aria-label="关闭拍照识别"
              title="关闭拍照识别"
              onClick={onClose}
            >
              {wxTargetIcon}
            </button>
          </div>
        </div>
      </div>

      {/* 中间相机取景视窗 */}
      <div className="ma-cam-viewport">
        <div className="ma-cam-stage">
          {albumImage?.url ? (
            <img src={albumImage.url} alt={albumImage.name} className="ma-cam-uploaded-img" />
          ) : camMode === "rx" ? (
            <div className="ma-cam-rx-sheet">
              <div className="ma-cam-rx-head">
                <div className="ma-cam-rx-hosp">{currentRx.hospital}</div>
                <div className="ma-cam-rx-sub">门 诊 处 方 笺</div>
              </div>
              <div className="ma-cam-rx-meta">
                <span>科别：{currentRx.dept}</span>
                <span>日期：{currentRx.date}</span>
              </div>
              <div className="ma-cam-rx-diag">临床诊断：{currentRx.diag}</div>
              <div className="ma-cam-rx-rp">Rp</div>
              <div className="ma-cam-rx-lines">
                {currentRx.lines.map((line) => (
                  <div key={line} className="ma-cam-rx-line">
                    {line}
                  </div>
                ))}
              </div>
              <div className="ma-cam-rx-foot">
                <span>医师签名：张**</span>
                <span>药师核对：李**</span>
              </div>
            </div>
          ) : (
            <div className="ma-cam-box-card">
              <img
                src={currentBox.image}
                alt={currentBox.name}
                className="ma-cam-box-img"
              />
              <div className="ma-cam-box-caption">
                <strong>{currentBox.name}</strong>
                <span>{currentBox.spec}</span>
              </div>
            </div>
          )}

          {/* 四角取景框线 */}
          <div className="ma-cam-reticle" aria-hidden="true">
            <span className="ma-cam-corner tl" />
            <span className="ma-cam-corner tr" />
            <span className="ma-cam-corner bl" />
            <span className="ma-cam-corner br" />
          </div>
        </div>

        {/* 底部悬浮拍摄提示文案（对齐 Figma 原文） */}
        <div className="ma-cam-tip">
          <div>可识别 药盒、处方单</div>
          <div>保证药品名称、品牌、规格完整，拍摄清晰</div>
        </div>
      </div>

      {/* 底部白色圆角控制区（还原 Figma 5221:12061 标志性白底 + 紫色大快门） */}
      <div className="ma-cam-deck">
        <div className="ma-cam-deck-top">
          <div className="ma-cam-mode-tabs" role="tablist" aria-label="拍照方式切换">
            <button
              type="button"
              role="tab"
              aria-selected={camMode === "rx"}
              className={`ma-cam-mode-tab ${camMode === "rx" ? "is-active" : ""}`}
              onClick={() => {
                setAlbumImage(null);
                setCamMode("rx");
              }}
            >
              <FileTextOutlined style={{ fontSize: 15 }} />
              <span>拍处方</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={camMode === "box"}
              className={`ma-cam-mode-tab ${camMode === "box" ? "is-active" : ""}`}
              onClick={() => {
                setAlbumImage(null);
                setCamMode("box");
              }}
            >
              <CameraOutlined style={{ fontSize: 15 }} />
              <span>拍药盒</span>
            </button>
          </div>

          <button
            type="button"
            className="ma-cam-close-btn"
            aria-label="关闭拍照识别"
            onClick={onClose}
          >
            <CloseOutlined style={{ fontSize: 15 }} />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => {
            handlePickAlbum(e.target.files?.[0]);
            e.target.value = "";
          }}
        />

        <div className="ma-cam-controls">
          <button
            type="button"
            className="ma-cam-side-btn"
            disabled={scanning}
            onClick={() => fileInputRef.current?.click()}
          >
            <img src="/icons/figma/cam-album.svg" alt="" width={24} height={24} />
            <span>相册</span>
          </button>

          <button
            type="button"
            className="ma-cam-shutter"
            aria-label={camMode === "rx" ? "拍摄处方识别" : "拍摄药盒识别"}
            disabled={scanning}
            onClick={() => triggerCapture("")}
          >
            <img src="/icons/figma/cam-shutter-outer.svg" alt="" className="ma-cam-shutter-outer" />
            <img src="/icons/figma/cam-shutter-inner.svg" alt="" className="ma-cam-shutter-inner" />
          </button>

          <span className="ma-cam-side-spacer" aria-hidden="true" />
        </div>

        <div className="ma-home-indicator" />
      </div>

      {/* 识别中居中白卡遮罩（严格还原 Figma 5221:11901） */}
      {scanning && (
        <div className="ma-cam-loading-mask" role="status" aria-live="polite">
          <div className="ma-cam-loading-box">
            <div className="ma-cam-loading-spinner">
              <span className="ma-cam-loading-ring" aria-hidden="true" />
              <img
                src="/icons/figma/cam-loading-pill.svg"
                alt=""
                className="ma-cam-loading-pill"
              />
            </div>
            <div className="ma-cam-loading-text">
              {camMode === "rx" ? "处方识别中…" : "药品识别中…"}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
