import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  Flex,
  Input,
  InputNumber,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import {
  ArrowRightOutlined,
  BankOutlined,
  BarcodeOutlined,
  CameraOutlined,
  FileTextOutlined,
  MedicineBoxOutlined,
  MoonOutlined,
  QrcodeOutlined,
  SearchOutlined,
  SunOutlined,
} from "@ant-design/icons";
import { api } from "../api";

const { Text, Title, Paragraph } = Typography;

export default function MiniappView({
  orgs,
  onOpenMonograph,
  onGoHospital,
  onGoCommission,
  isDark,
  onToggleTheme,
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
  const [ageGroup, setAgeGroup] = useState(null);
  const selectionVersion = useRef(0);
  const [qty, setQty] = useState(1);
  const [expectedDate, setExpectedDate] = useState("2026-11-30");
  const [submitting, setSubmitting] = useState(false);

  const [progress, setProgress] = useState(null);
  const receiptReady = progress?.org === selectedOrg;
  const myRequests = receiptReady ? progress.items : [];
  const { token } = theme.useToken();

  useEffect(() => {
    let active = true;
    api.drugs(query).then((res) => active && setDrugResults(res.items || [])).catch(() => active && setDrugResults([]));
    return () => { active = false; };
  }, [query]);

  useEffect(() => {
    let active = true;
    api.patientProgress(selectedOrg).then((res) => active && setProgress({ org: selectedOrg, items: res.items })).catch((e) => active && onToast?.(e.message, "error"));
    return () => { active = false; };
  }, [selectedOrg, refreshKey]);

  useEffect(() => {
    handleRecognize("box_ocr");
  }, []);

  const handleRecognize = async (mode) => {
    const version = ++selectionVersion.current;
    setSelectedDrug(null);
    setBriefCard(null);
    try {
      const res = await api.miniappRecognize(mode);
      if (version !== selectionVersion.current) return;
      setSelectedDrug(res.drug);
      setBriefCard(res.brief_card);
      setRecNote(res.recognition_note);
      setSourceChannel(res.source_channel);
    } catch (e) {
      onToast?.(e.message, "error");
    }
  };

  const handlePickDrug = async (drug) => {
    const version = ++selectionVersion.current;
    setBriefCard(null);
    setSelectedDrug(drug);
    setSourceChannel("搜索选药");
    setRecNote(`已选中试点目录品规（批准文号：${drug.license_info}）`);
    try {
      const det = await api.monograph(drug.std_drug_id);
      if (version !== selectionVersion.current) return;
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
    } catch (e) {
      if (version === selectionVersion.current) onToast?.(e.message, "error");
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedDrug || !briefCard || !ageGroup || !receiptReady) return;
    setSubmitting(true);
    try {
      const { item } = await api.submitShortage({
        std_org_id: selectedOrg,
        std_drug_id: selectedDrug.std_drug_id,
        patient_alias: patientAlias,
        age_group: ageGroup,
        source_channel: sourceChannel,
        requested_qty: Number(qty || 1),
        expected_date: expectedDate,
      });
      onDataChanged?.();
      setPhoneTab("progress");
      onToast?.(`患者缺药单 ${item.request_no} 已提交至${item.dept_name}，药师可在收件箱查看。`, "success");
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const pendingCount = myRequests.filter((r) => ["待核实", "处理中"].includes(r.status)).length;

  return (
    <div style={{ minHeight: "100vh", background: token.colorBgLayout, color: token.colorText }}>
      <header
        style={{
          minHeight: 54,
          flexWrap: "wrap",
          padding: "8px 16px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
          background: token.colorBgContainer,
        }}
      >
        <Flex align="center" gap={8}>
          <img
            src="/icons/agent-icon.png"
            alt="药事智能体"
            width={24}
            height={24}
            style={{ display: "block", borderRadius: 6 }}
          />
          <Text strong style={{ fontSize: 14 }}>
            患者小程序 H5 演示入口
          </Text>
        </Flex>

        <Space size={8} wrap>
          <Button size="small" icon={<MedicineBoxOutlined />} onClick={() => onGoHospital(selectedOrg)}>
            返回医院药师端
          </Button>
          <Button size="small" type="primary" icon={<BankOutlined />} onClick={onGoCommission}>
            返回省卫健委端
          </Button>
          <Tooltip title={isDark ? "切换浅色模式" : "切换深色模式"}>
            <Button size="small" icon={isDark ? <SunOutlined /> : <MoonOutlined />} onClick={onToggleTheme} />
          </Tooltip>
        </Space>
      </header>

      <div style={{ maxWidth: 1160, width: "100%", margin: "0 auto", padding: "28px 20px" }}>
        <Row gutter={[28, 24]} align="top">
          <Col xs={24} lg={10} style={{ display: "flex", justifyContent: "center" }}>
            <div className="miniapp-phone" style={{ background: token.colorBgContainer }}>
              <div
                style={{
                  background: isDark ? "#1F1F23" : "#18181B",
                  padding: "12px 18px 16px",
                  color: "#fff",
                }}
              >
                <Flex justify="space-between" style={{ fontSize: 11, opacity: 0.75 }}>
                  <span>21:30</span>
                  <span style={{ background: "rgba(255,255,255,0.14)", padding: "1px 8px", borderRadius: 99 }}>
                    ••• ｜ ◉
                  </span>
                </Flex>
                <Flex align="center" justify="space-between" gap={8} style={{ marginTop: 10 }}>
                  <div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>湖北省医院小程序 · AI 数智人药师</div>
                    <div style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>患者带药缺药登记</div>
                  </div>
                  <Select
                    size="small"
                    value={selectedOrg}
                    onChange={setSelectedOrg}
                    style={{ width: 142 }}
                    options={orgs.map((o) => ({ value: o.std_org_id, label: o.dept_name }))}
                  />
                </Flex>
                <div style={{ marginTop: 12 }}>
                  <Segmented
                    block
                    size="small"
                    value={phoneTab}
                    onChange={(v) => setPhoneTab(String(v))}
                    options={[
                      { label: "带药缺药登记", value: "register" },
                      { label: `办理进度（${myRequests.length}）`, value: "progress" },
                    ]}
                  />
                </div>
              </div>

              <div style={{ maxHeight: 610, overflowY: "auto", padding: 14, background: token.colorFillAlter }}>
                {phoneTab === "register" ? (
                  <Space orientation="vertical" size={10} style={{ width: "100%" }}>
                    <Row gutter={8}>
                      {[
                        { mode: "box_ocr", icon: <CameraOutlined />, label: "拍药盒 OCR" },
                        { mode: "barcode", icon: <BarcodeOutlined />, label: "扫 69 条码" },
                        { mode: "rx_code", icon: <QrcodeOutlined />, label: "处方码识别" },
                      ].map((item) => (
                        <Col span={8} key={item.mode}>
                          <Button
                            block
                            size="small"
                            icon={item.icon}
                            onClick={() => handleRecognize(item.mode)}
                            style={{ height: 38, fontSize: 12 }}
                          >
                            {item.label}
                          </Button>
                        </Col>
                      ))}
                    </Row>

                    <div>
                      <Input
                        allowClear
                        prefix={<SearchOutlined />}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="或搜药名 / 商品名 / 69码（如：二甲双胍）"
                      />
                      {query.trim() && drugResults.length > 0 && (
                        <Card size="small" style={{ marginTop: 6 }} styles={{ body: { padding: 4 } }}>
                          {drugResults.slice(0, 6).map((d) => (
                            <Flex
                              key={d.std_drug_id}
                              justify="space-between"
                              style={{ padding: "6px 8px", cursor: "pointer", borderRadius: 6, fontSize: 12 }}
                              onClick={() => {
                                handlePickDrug(d);
                                setQuery("");
                              }}
                            >
                              <Text strong>{d.common_name}</Text>
                              <Text type="secondary">{d.spec}</Text>
                            </Flex>
                          ))}
                        </Card>
                      )}
                    </div>

                    {selectedDrug && (
                      <Card size="small">
                        {recNote && (
                          <div style={{ marginBottom: 6, fontSize: 11, color: token.colorTextSecondary }}>{recNote}</div>
                        )}
                        <Flex justify="space-between" align="flex-start" gap={6}>
                          <div>
                            <Text strong>
                              {selectedDrug.common_name}
                              {selectedDrug.trade_name ? `（${selectedDrug.trade_name}）` : ""}
                            </Text>
                            <div style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 2 }}>
                              {selectedDrug.dose_form} · {selectedDrug.pkg_spec} · {selectedDrug.manufacturer}
                            </div>
                          </div>
                          {selectedDrug.storage_mode === "cold_chain" && (
                            <Tag color="error" style={{ marginInlineEnd: 0 }}>
                              冷链
                            </Tag>
                          )}
                        </Flex>

                        {briefCard && (
                          <div
                            style={{
                              marginTop: 8,
                              padding: 8,
                              borderRadius: 8,
                              background: token.colorFillAlter,
                              fontSize: 11,
                              lineHeight: 1.6,
                            }}
                          >
                            <div>
                              <strong>{briefCard.indication_label}：</strong>
                              {briefCard.indication.slice(0, 60)}...
                            </div>
                            {briefCard.warnings && (
                              <div style={{ color: token.colorError, marginTop: 4 }}>
                                <strong>警示语：</strong>
                                {briefCard.warnings.slice(0, 52)}...
                              </div>
                            )}
                            <Flex justify="space-between" align="center" style={{ marginTop: 6 }}>
                              <Text type="secondary" style={{ fontSize: 11 }}>
                                修订：{briefCard.amend_date}
                              </Text>
                              <Button
                                type="link"
                                size="small"
                                icon={<FileTextOutlined />}
                                style={{ padding: 0, height: "auto", fontSize: 11 }}
                                onClick={() => onOpenMonograph(selectedDrug.std_drug_id)}
                              >
                                37 字段说明书
                              </Button>
                            </Flex>
                          </div>
                        )}
                      </Card>
                    )}

                    <Card size="small">
                      <form onSubmit={handleSubmit}>
                        <Row gutter={[8, 8]}>
                          <Col span={12}>
                            <Text type="secondary" style={{ fontSize: 11 }}>
                              患者称呼（脱敏）
                            </Text>
                            <Input
                              size="small"
                              value={patientAlias}
                              onChange={(e) => setPatientAlias(e.target.value)}
                              required
                              style={{ marginTop: 4 }}
                            />
                          </Col>
                          <Col span={12}>
                            <Text type="secondary" style={{ fontSize: 11 }}>
                              用药人群
                            </Text>
                            <Select
                              size="small"
                              placeholder="请选择用药人群"
                              value={ageGroup}
                              onChange={setAgeGroup}
                              style={{ width: "100%", marginTop: 4 }}
                              options={[
                                { value: "儿童", label: "儿童" },
                                { value: "成人", label: "成人" },
                                { value: "老年", label: "老年" },
                              ]}
                            />
                          </Col>
                          <Col span={12}>
                            <Text type="secondary" style={{ fontSize: 11 }}>
                              需求数量（{selectedDrug?.pkg_unit || "盒"}）
                            </Text>
                            <InputNumber
                              size="small"
                              min={1}
                              max={20}
                              value={qty}
                              onChange={(v) => setQty(v || 1)}
                              style={{ width: "100%", marginTop: 4 }}
                            />
                          </Col>
                          <Col span={12}>
                            <Text type="secondary" style={{ fontSize: 11 }}>
                              期望领药日期
                            </Text>
                            <Input
                              size="small"
                              type="date"
                              value={expectedDate}
                              onChange={(e) => setExpectedDate(e.target.value)}
                              style={{ marginTop: 4 }}
                            />
                          </Col>
                        </Row>
                        <Button
                          type="primary"
                          htmlType="submit"
                          block
                          loading={submitting}
                          disabled={!selectedDrug || !briefCard || !ageGroup || !receiptReady}
                          style={{ marginTop: 12 }}
                        >
                          {submitting ? "正在提交..." : "一键带药提交缺药登记"}
                        </Button>
                      </form>
                    </Card>
                  </Space>
                ) : (
                  <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                    {!receiptReady && <Text type="secondary">等待读取登记回执</Text>}
                    {receiptReady && !myRequests.length && <Text type="secondary">本浏览器在该院暂无登记。</Text>}
                    {myRequests.map((r) => (
                      <Card key={r.id} size="small">
                        <Flex justify="space-between" align="center" gap={8}>
                          <Text strong style={{ fontSize: 13 }}>
                            {r.common_name}
                          </Text>
                          <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
                            {r.status}
                          </Tag>
                        </Flex>
                        <div style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 4 }}>
                          {r.request_no} · {r.requested_qty}
                          {r.requested_unit} · {r.source_channel} · {r.created_at.slice(5, 16)}
                        </div>
                        {r.resolution_note && (
                          <div
                            style={{
                              marginTop: 6,
                              padding: "6px 8px",
                              borderRadius: 6,
                              background: token.colorFillAlter,
                              fontSize: 11,
                              color: token.colorTextSecondary,
                            }}
                          >
                            药师回复：{r.resolution_note}
                          </div>
                        )}
                      </Card>
                    ))}
                  </Space>
                )}
              </div>
            </div>
          </Col>

          <Col xs={24} lg={14}>
            <Space orientation="vertical" size={16} style={{ width: "100%" }}>
              <Card>
                <Title level={4} style={{ marginTop: 0, marginBottom: 8 }}>
                  患者 H5 独立业务入口（与医院端、省卫健委端实时联动）
                </Title>
                <Paragraph type="secondary" style={{ marginBottom: 16 }}>
                  患者在医院小程序内通过拍药盒 OCR、扫 69 条码或处方码锁定标准品规，核对已审核说明书要点后提交缺药需求，医院药师端收件箱实时更新。
                </Paragraph>

                <Row gutter={12} style={{ marginBottom: 16 }}>
                  <Col xs={24} sm={12}>
                    <Card size="small" style={{ background: token.colorFillAlter }}>
                      <Statistic title="本浏览器在该院的登记" value={myRequests.length} suffix="笔" />
                    </Card>
                  </Col>
                  <Col xs={24} sm={12}>
                    <Card size="small" style={{ background: token.colorFillAlter }}>
                      <Statistic title="当前待处理需求" value={pendingCount} suffix="笔" />
                    </Card>
                  </Col>
                </Row>

                <Space wrap size={10}>
                  <Button
                    type="primary"
                    icon={<ArrowRightOutlined />}
                    iconPlacement="end"
                    onClick={() => onGoHospital(selectedOrg)}
                  >
                    进入医院药师工作台处置
                  </Button>
                  <Button icon={<BankOutlined />} onClick={onGoCommission}>
                    进入省卫健委监管端
                  </Button>
                </Space>
              </Card>

              <Card title="3 条标准演示路径" size="small">
                <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                  <Alert
                    type="info"
                    title="1. 点「拍药盒 OCR」（美林布洛芬混悬液）→ 提交至鹤峰中心医院"
                    description="切回医院端可见待办 +1、临床备选泰诺林防重复用药提示及通城临期余量调剂。"
                  />
                  <Alert
                    type="info"
                    title="2. 点「扫 69 条码」（预混胰岛素 30R）→ 切换容美镇中心卫生院提交"
                    description="医院端自动标出 2–8℃ 冷链储运双项复核与牵头院余量调剂。"
                  />
                  <Alert
                    type="info"
                    title="3. 搜「二甲双胍」→ 提交至隽水镇社区卫生服务中心"
                    description="展示普通片与缓释片不可直接 1:1 互换、0.25g 规格片数翻倍换算两条红线。"
                  />
                </Space>
              </Card>
            </Space>
          </Col>
        </Row>
      </div>
    </div>
  );
}
