import React, { useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  Divider,
  Drawer,
  Empty,
  Flex,
  Image,
  Input,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  theme,
} from "antd";
import {
  ArrowRightOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  CopyOutlined,
  FileTextOutlined,
  MedicineBoxOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SendOutlined,
  SwapOutlined,
  UndoOutlined,
} from "@ant-design/icons";

const { Text } = Typography;

function DrugThumb({ src, alt, size = 42, token }) {
  if (src) {
    return (
      <Image
        src={src}
        alt={alt}
        width={size}
        height={size}
        style={{
          objectFit: "contain",
          borderRadius: 6,
          background: "#fff",
          border: `1px solid ${token.colorBorderSecondary}`,
          padding: 2,
          display: "block",
          flexShrink: 0,
        }}
        preview={{ zIndex: 1120 }}
      />
    );
  }
  return (
    <Flex
      align="center"
      justify="center"
      title="暂无药盒图片"
      style={{
        width: size,
        height: size,
        borderRadius: 6,
        background: token.colorFillAlter,
        border: `1px dashed ${token.colorBorderSecondary}`,
        color: token.colorTextQuaternary,
        fontSize: Math.round(size * 0.4),
        flexShrink: 0,
      }}
    >
      <MedicineBoxOutlined />
    </Flex>
  );
}

const LEVEL_TAG_COLOR = {
  danger: "error",
  warning: "warning",
  success: "success",
  info: "default",
};

export default function TransferDispatchPanel({
  matching,
  scopeLabel,
  month,
  focus, onClearFocus,
  initialView = "priority",
  initialSubFilter = "all",
  initialQuery = "",
  viewSyncKey = 0,
  onOpenMonograph,
  onOpenShortages,
  onAskAgent,
  onToast,
}) {
  const { token } = theme.useToken();
  const [view, setView] = useState(initialView);
  const [subFilter, setSubFilter] = useState(initialSubFilter);
  const [query, setQuery] = useState(initialQuery || "");
  const [drawerItem, setDrawerItem] = useState(null);
  const [prevSyncKey, setPrevSyncKey] = useState(viewSyncKey);

  if (viewSyncKey !== prevSyncKey) {
    setPrevSyncKey(viewSyncKey);
    setView(initialView);
    setSubFilter(initialSubFilter);
    setQuery(initialQuery || "");
  }

  const matches = matching?.matches || [];
  const specAlts = matching?.spec_alternatives || [];
  const therapeuticBackups = matching?.therapeutic_backups || [];
  const activeDispatches = matching?.active_dispatches || [];
  const [showAllDispatches, setShowAllDispatches] = useState(false);
  const dispatchRows = showAllDispatches ? matching?.dispatch_ledger || [] : activeDispatches;
  const summary = matching?.summary || {
    total_matches: matches.length,
    priority_count: matches.filter((m) => m.is_priority).length,
    cross_alliance_count: matches.filter((m) => !m.same_alliance).length,
    same_alliance_count: matches.filter((m) => m.same_alliance).length,
    cold_chain_count: matches.filter((m) => m.storage_mode === "cold_chain").length,
    near_expiry_count: matches.filter((m) => m.donor_near_expiry).length,
    spec_alt_count: specAlts.length,
    therapeutic_backup_count: therapeuticBackups.length,
    active_dispatch_count: activeDispatches.length,
    snapshot_available: true,
  };

  const coldOrNearCount = useMemo(
    () => matches.filter((m) => m.storage_mode === "cold_chain" || m.donor_near_expiry).length,
    [matches]
  );

  const altTotalCount = specAlts.length + therapeuticBackups.length;
  const blockedRedlineCount = useMemo(
    () =>
      specAlts.filter((a) => a.action_level === "blocked").length +
      therapeuticBackups.filter((b) => b.action_level === "redline_caution").length,
    [specAlts, therapeuticBackups]
  );

  const qLower = query.trim().toLowerCase();

  const filteredL1 = useMemo(() => {
    const base = view === "priority" ? matches.filter((m) => m.is_priority) : matches;
    return base.filter((m) => {
      if (subFilter === "cross_alliance" && m.same_alliance) return false;
      if (subFilter === "same_alliance" && !m.same_alliance) return false;
      if (subFilter === "cold_near" && m.storage_mode !== "cold_chain" && !m.donor_near_expiry) return false;
      if (subFilter === "cold_chain" && m.storage_mode !== "cold_chain") return false;
      if (subFilter === "near_expiry" && !m.donor_near_expiry) return false;
      if (subFilter === "ddi" && !(m.ddi_alerts?.length > 0)) return false;
      if (qLower) {
        const hay = `${m.common_name} ${m.trade_name || ""} ${m.spec} ${m.donor_org} ${m.receiver_org} ${m.donor_batch_no || ""}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [matches, view, subFilter, qLower]);

  const filteredL2 = useMemo(() => {
    if (!qLower) return specAlts;
    return specAlts.filter((a) => {
      const hay = `${a.target_common_name} ${a.candidate_common_name} ${a.target_spec} ${a.candidate_spec} ${a.donor_org} ${a.receiver_org}`.toLowerCase();
      return hay.includes(qLower);
    });
  }, [specAlts, qLower]);

  const filteredL3 = useMemo(() => {
    if (!qLower) return therapeuticBackups;
    return therapeuticBackups.filter((b) => {
      const hosps = (b.affected_hospitals || []).map((h) => h.dept_name).join(" ");
      const hay = `${b.target_common_name} ${b.candidate_common_name} ${b.target_spec} ${b.candidate_spec} ${b.best_donor_org || ""} ${hosps}`.toLowerCase();
      return hay.includes(qLower);
    });
  }, [therapeuticBackups, qLower]);

  const filteredDispatches = useMemo(() => {
    if (!qLower) return dispatchRows;
    return dispatchRows.filter((d) => {
      const hay = `${d.common_name} ${d.spec} ${d.donor_name} ${d.receiver_name}`.toLowerCase();
      return hay.includes(qLower);
    });
  }, [dispatchRows, qLower]);

  const copyText = async (text, successMsg) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast?.(successMsg, "success");
    } catch {
      onToast?.("当前浏览器未授予剪贴板权限，请手动复制。", "info");
    }
  };

  const handlePlanWithAgent = () => {
    const prompt = `请针对 ${scopeLabel}（${month}，截至 ${matching?.as_of || month}）编制跨院调剂与临床备选安全预案：1）优先列明跨医共体协调、2-8℃冷链与临期优先周转品规及效期消化核查；2）明确同通用名异规格换算与不可互换剂型红线；3）针对全网同品规告急品种给出带 DDI 红线的临床备选建议与患者用药交代要点。`;
    onAskAgent?.(prompt, ["restock-dispatch", "shortage-substitution"]);
  };

  const handleAskAgentForItem = (entry) => {
    if (!entry) return;
    let prompt = "";
    if (entry.kind === "L1") {
      const m = entry.data;
      prompt = `请结合药品说明书与 DDI 库，评估「${m.donor_org} → ${m.receiver_org}」跨院调剂 ${m.common_name}（${m.spec}，建议 ${m.suggested_transfer_qty}${m.pkg_unit}，批号 ${m.donor_batch_no}，剩 ${m.donor_expiry_days} 天）：核对冷链/储运条件、效期消化安全性、联用风险，并生成一份给医护的把关要点与给患者的通俗用药交代。`;
    } else if (entry.kind === "L2") {
      const a = entry.data;
      prompt = `针对 ${a.receiver_org} 紧缺「${a.target_common_name}（${a.target_spec}，${a.target_release_type}）」而 ${a.donor_org} 有余量「${a.candidate_common_name}（${a.candidate_spec}，${a.candidate_release_type}）」，请依据药品说明书与 DDI 库给出是否可改方调剂的药学评估、剂量换算规则、红线警示及患者用药交代。`;
    } else {
      const b = entry.data;
      const hosps = (b.affected_hospitals || []).map((h) => h.dept_name).join("、");
      prompt = `当前 ${hosps} 紧缺「${b.target_common_name}（${b.target_spec}）」，请结合药品说明书与 DDI 库，评估以「${b.candidate_common_name}（${b.candidate_spec}）」作为临床备选的适用边界、禁忌与联用红线，并输出医师评估要点与患者用药交代。`;
    }
    setDrawerItem(null);
    onAskAgent?.(prompt, ["shortage-substitution", "restock-dispatch"]);
  };

  const dispatchColumns = [
    {
      title: "调剂品规",
      key: "drug",
      width: 260,
      render: (_, r) => (
        <Space size={6} wrap>
          <Text strong>{r.common_name}</Text>
          <Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
            {r.spec}
          </Text>
        </Space>
      ),
    },
    { title: "调出机构", dataIndex: "donor_name", key: "donor_name", width: 168 },
    { title: "接收机构", dataIndex: "receiver_name", key: "receiver_name", width: 210 },
    {
      title: "调拨数量",
      key: "qty",
      width: 96,
      align: "right",
      render: (_, r) => (
        <span className="tabular-nums" style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
          {r.transfer_quantity} {r.pkg_unit}
        </span>
      ),
    },
    {
      title: "当前进度",
      key: "st",
      width: 118,
      render: (_, r) => {
        const inTransit = r.in_transit_quantity > 0;
        return (
          <Tag variant="filled" color={inTransit ? "processing" : r.response_state === "2" ? "success" : "default"} style={{ marginInlineEnd: 0 }}>
            {inTransit ? `在途 ${r.in_transit_quantity} ${r.pkg_unit}` : r.response_state === "2" ? "已入库办结" : r.state === "1" ? "待核准" : "待调出院响应"}
          </Tag>
        );
      },
    },
    {
      title: "提交时间",
      dataIndex: "submit_time",
      key: "submit_time",
      width: 124,
      render: (t) => (
        <Text type="secondary" className="tabular-nums" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
          {String(t || "").slice(5, 16)}
        </Text>
      ),
    },
  ];

  const tabPills = [
    { value: "priority", label: `重点把关 (${summary.priority_count})` },
    { value: "alternatives", label: `异规格与备选 (${altTotalCount})` },
    { value: "all", label: `全部同品规 (${summary.total_matches})` },
    { value: "dispatches", label: `在途台账 (${summary.active_dispatch_count})` },
  ];

  const l1SubFilterOptions = useMemo(() => {
    const base = view === "priority" ? matches.filter((m) => m.is_priority) : matches;
    const opts = [
      { value: "all", label: `全部 (${base.length})` },
      { value: "cross_alliance", label: `跨医共体 (${base.filter((m) => !m.same_alliance).length})` },
      { value: "cold_chain", label: `2-8℃冷链 (${base.filter((m) => m.storage_mode === "cold_chain").length})` },
      { value: "near_expiry", label: `临期周转 (${base.filter((m) => m.donor_near_expiry).length})` },
      { value: "ddi", label: `含DDI提醒 (${base.filter((m) => m.ddi_alerts?.length > 0).length})` },
    ];
    return opts.filter((o) => o.value === "all" || !o.label.endsWith("(0)"));
  }, [matches, view]);

  if (!matching) return null;

  if (!summary.snapshot_available && matches.length === 0 && altTotalCount === 0 && !matching.dispatch_ledger?.length) {
    return (
      <Card>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={`${month} 暂无对应机构库存快照，无法生成跨院调剂与药学把关建议`}
          style={{ padding: "36px 0" }}
        />
      </Card>
    );
  }

  const toggleStatFilter = (targetView, targetSub) => {
    if (view === targetView && subFilter === targetSub) {
      setSubFilter("all");
      return;
    }
    setView(targetView);
    setSubFilter(targetSub);
  };

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      {/* 顶部 4 项紧凑状态卡（点击直达对应把关视图） */}
      <Row gutter={[12, 12]}>
        <Col xs={12} lg={6}>
          <Card
            size="small"
            className={`dsh-kpi-card dsh-kpi-card--blue is-clickable ${(view === "priority" || view === "all") && subFilter === "cross_alliance" ? "is-selected" : ""}`}
            onClick={() => toggleStatFilter("priority", "cross_alliance")}
          >
            <Flex align="flex-start" justify="space-between" gap={10}>
              <Statistic title="跨医共体协调" value={summary.cross_alliance_count} suffix="组" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <SwapOutlined />
              </span>
            </Flex>
            <div style={{ marginTop: 6, fontSize: 12, color: token.colorTextTertiary }}>
              医共体内常规 {summary.same_alliance_count} 组
            </div>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card
            size="small"
            className={`dsh-kpi-card dsh-kpi-card--amber is-clickable ${(view === "priority" || view === "all") && (subFilter === "cold_near" || subFilter === "cold_chain" || subFilter === "near_expiry") ? "is-selected" : ""}`}
            onClick={() => toggleStatFilter("priority", "cold_near")}
          >
            <Flex align="flex-start" justify="space-between" gap={10}>
              <Statistic title="冷链与临期把关" value={coldOrNearCount} suffix="组" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <ClockCircleOutlined />
              </span>
            </Flex>
            <div style={{ marginTop: 6, fontSize: 12, color: token.colorTextTertiary }}>
              2-8℃冷链 {summary.cold_chain_count} · 临期 {summary.near_expiry_count}
            </div>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card
            size="small"
            className={`dsh-kpi-card ${blockedRedlineCount > 0 ? "dsh-kpi-card--danger" : "dsh-kpi-card--cyan"} is-clickable ${view === "alternatives" ? "is-selected" : ""}`}
            onClick={() => {
              if (view === "alternatives") {
                setView("priority");
              } else {
                setView("alternatives");
              }
              setSubFilter("all");
            }}
          >
            <Flex align="flex-start" justify="space-between" gap={10}>
              <Statistic title="异规格与临床备选" value={altTotalCount} suffix="项" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <SafetyCertificateOutlined />
              </span>
            </Flex>
            <div style={{ marginTop: 6, fontSize: 12, fontWeight: blockedRedlineCount > 0 ? 500 : 400, color: blockedRedlineCount > 0 ? token.colorError : token.colorTextTertiary }}>
              含红线拦截/警示 {blockedRedlineCount} 项
            </div>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card
            size="small"
            className={`dsh-kpi-card dsh-kpi-card--teal is-clickable ${view === "dispatches" ? "is-selected" : ""}`}
            onClick={() => {
              if (view === "dispatches") {
                setView("priority");
              } else {
                setView("dispatches");
              }
              setSubFilter("all");
            }}
          >
            <Flex align="flex-start" justify="space-between" gap={10}>
              <Statistic title="云药房在途台账" value={summary.active_dispatch_count} suffix="单" />
              <span className="dsh-kpi-icon" aria-hidden="true">
                <SendOutlined />
              </span>
            </Flex>
            <div style={{ marginTop: 6, fontSize: 12, color: token.colorTextTertiary }}>
              截至 {matching.as_of}
            </div>
          </Card>
        </Col>
      </Row>

      {focus && (
        <Flex align="center" gap={8} wrap="wrap">
          <Text strong>{focus.orgName} · {focus.drugName}（{focus.drugId}）</Text>
          <Text>{matching.scenario.label}{focus.surgePct ? ` +${focus.surgePct}%` : ""}</Text>
          <Button size="small" onClick={onClearFocus}>返回全部基线建议</Button>
        </Flex>
      )}
      {/* 工具栏：视图切换 + 搜索 + 一键智能体编制预案 */}
      <Flex align="center" justify="space-between" wrap="wrap" gap={10}>
        <div className="wb-filter-pills" role="tablist" aria-label="跨院调剂视图切换">
          {tabPills.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={view === opt.value}
              className={`wb-filter-pill tabular-nums ${view === opt.value ? "is-active" : ""}`}
              onClick={() => {
                setView(opt.value);
                setSubFilter("all");
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <Space size={8} wrap>
          <Input
            size="small"
            allowClear
            prefix={<SearchOutlined style={{ color: token.colorTextQuaternary }} />}
            placeholder="搜药名、批号或机构"
            style={{ width: 184 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {(query.trim() || subFilter !== "all") && (
            <Button
              size="small"
              icon={<UndoOutlined />}
              onClick={() => {
                setQuery("");
                setSubFilter("all");
              }}
            >
              重置
            </Button>
          )}
          <Button
            size="small"
            type="primary"
            ghost
            icon={<RobotOutlined />}
            onClick={handlePlanWithAgent}
          >
            智能体编制调剂预案
          </Button>
        </Space>
      </Flex>

      {/* L1 细分风险筛选条 */}
      {(view === "priority" || view === "all") && l1SubFilterOptions.length > 1 && (
        <Space size={6} wrap>
          {l1SubFilterOptions.map((opt) => {
            const active = subFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                className={`ds-sub-pill tabular-nums ${active ? "is-active" : ""}`}
                onClick={() => setSubFilter(active && opt.value !== "all" ? "all" : opt.value)}
              >
                {opt.label}
              </button>
            );
          })}
          {subFilter === "cold_near" && (
            <button
              type="button"
              aria-pressed="true"
              className="ds-sub-pill tabular-nums is-active"
              onClick={() => setSubFilter("all")}
            >
              <span>冷链或临期 ({coldOrNearCount})</span>
              <CloseOutlined style={{ fontSize: 10 }} />
            </button>
          )}
        </Space>
      )}

      {/* 视图 A / C：L1 同品规跨院调剂卡 */}
      {(view === "priority" || view === "all") && (
        filteredL1.length === 0 ? (
          <Card>
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选条件下暂无同品规调剂建议" style={{ padding: "32px 0" }} />
          </Card>
        ) : (
          <Row gutter={[14, 14]}>
            {filteredL1.map((m) => {
              const firstDdi = m.ddi_alerts?.[0];
              const ddiOther = firstDdi
                ? firstDdi.drug_b_common === m.common_name
                  ? firstDdi.drug_a_common
                  : firstDdi.drug_b_common
                : "";
              const isInspecting = drawerItem?.kind === "L1" && drawerItem?.data?.match_id === m.match_id;
              return (
                <Col xs={24} xl={12} key={m.match_id}>
                  <Card
                    size="small"
                    className={isInspecting ? "dsh-item-card-selected" : undefined}
                    style={{ height: "100%" }}
                    styles={{ body: { display: "flex", flexDirection: "column", height: "100%" } }}
                  >
                    <Flex align="flex-start" justify="space-between" gap={10}>
                      <Flex align="flex-start" gap={10} style={{ minWidth: 0 }}>
                        <DrugThumb src={m.image_url} alt={m.common_name} size={44} token={token} />
                        <div style={{ minWidth: 0 }}>
                          <Button
                            type="link"
                            style={{ padding: 0, height: "auto", fontSize: 14.5, fontWeight: 600, whiteSpace: "normal", textAlign: "left" }}
                            onClick={() => onOpenMonograph(m.std_drug_id)}
                          >
                            {m.common_name}（{m.spec}）
                          </Button>
                          <div style={{ marginTop: 4 }}>
                            <Space size={[5, 5]} wrap>
                              <Tag color={m.same_alliance ? "default" : "processing"} variant="filled" style={{ marginInlineEnd: 0 }}>
                                {m.channel_label}
                              </Tag>
                              {m.storage_mode === "cold_chain" && (
                                <Tag color="error" style={{ marginInlineEnd: 0 }}>
                                  2-8℃ 冷链
                                </Tag>
                              )}
                              {m.donor_near_expiry && (
                                <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                                  临期剩 {m.donor_expiry_days} 天
                                </Tag>
                              )}
                              {firstDdi && (
                                <Tag color={firstDdi.risk_level === "禁用" || firstDdi.risk_level === "重度" ? "error" : "warning"} variant="filled" style={{ marginInlineEnd: 0 }}>
                                  DDI · {firstDdi.risk_level}
                                </Tag>
                              )}
                            </Space>
                          </div>
                        </div>
                      </Flex>

                      <div style={{ textAlign: "right", flexShrink: 0 }} className="tabular-nums">
                        <Text type="secondary" style={{ fontSize: 11 }}>
                          建议调拨
                        </Text>
                        <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.2 }}>
                          {m.suggested_transfer_qty} {m.pkg_unit}
                        </div>
                        <Text type="secondary" style={{ fontSize: 11 }}>净采购 {m.net_procure_qty} {m.pkg_unit}</Text>
                        {m.expiry_digestion_capped && (
                          <Tag color="warning" style={{ marginTop: 3, marginInlineEnd: 0, fontSize: 11 }}>
                            已按效期限额
                          </Tag>
                        )}
                      </div>
                    </Flex>

                    {/* 调出 -> 接收链路条（双行左对齐，避免长院名换行导致箭头悬空） */}
                    <Flex
                      vertical
                      gap={4}
                      style={{
                        marginTop: 10,
                        padding: "8px 10px",
                        borderRadius: 8,
                        background: token.colorFillAlter,
                        fontSize: 12,
                      }}
                    >
                      <Flex align="center" justify="space-between" gap={8}>
                        <span>
                          <Text type="secondary">调出：</Text>
                          <Text strong>{m.donor_org}</Text>
                        </span>
                        <Text type="secondary" className="tabular-nums" style={{ flexShrink: 0 }}>
                          余 {m.donor_surplus} {m.pkg_unit}
                        </Text>
                      </Flex>
                      <Flex align="center" justify="space-between" gap={8}>
                        <span>
                          <Text type="secondary">接收：</Text>
                          <Text strong>{m.receiver_org}</Text>
                        </span>
                        <Text type="secondary" className="tabular-nums" style={{ flexShrink: 0 }}>
                          现 {m.receiver_stock} · 可撑 {m.receiver_cover_days} 天
                        </Text>
                      </Flex>
                    </Flex>

                    {/* AI 数智人药师把关摘要（只放关键干货） */}
                    <Space orientation="vertical" size={4} style={{ width: "100%", marginTop: 9, fontSize: 12, flex: 1 }}>
                      {m.donor_near_expiry ? (
                        <Text style={{ fontSize: 12, color: m.expiry_digestion_safe ? token.colorWarningText : token.colorError }}>
                          • 效期消化：批号 {m.donor_batch_no} 剩 {m.donor_expiry_days} 天，按接收院日均 {m.receiver_daily_demand} {m.pkg_unit} 约{" "}
                          {m.expiry_digestion_days ?? "—"} 天用完
                          {m.expiry_digestion_safe ? "（效期内可消化）" : "（须人工核实消化能力）"}
                        </Text>
                      ) : (
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          • 批号 {m.donor_batch_no}（剩 {m.donor_expiry_days} 天）· {m.storage_label}
                        </Text>
                      )}

                      {m.storage_mode === "cold_chain" && (
                        <Text type="danger" style={{ fontSize: 12 }}>
                          • 冷链红线：2-8℃ 冷链箱转运并留痕温控，严禁冷冻；到院核对冷库容量
                        </Text>
                      )}

                      {firstDdi && (
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          • DDI 提示：与「{ddiOther}」存在「{firstDdi.risk_level}」联用风险，发药窗口须同步交代
                        </Text>
                      )}

                      {m.receiver_shortage_count > 0 && (
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          • 等待患者：该院现有 {m.receiver_shortage_count} 笔待办缺药登记
                          {m.receiver_age_groups?.length > 0 ? `（含${m.receiver_age_groups.join("/")}人群）` : ""}
                        </Text>
                      )}
                    </Space>

                    <Flex align="center" justify="space-between" wrap="wrap" gap={8} style={{ marginTop: 10, paddingTop: 8, borderTop: `1px solid ${token.colorBorderSecondary}` }}>
                      <Text type="secondary" style={{ fontSize: 11.5 }} className="tabular-nums">
                        说明书修订 {m.amend_date}
                      </Text>
                      <Space size={6}>
                        <Button size="small" onClick={() => onOpenShortages?.(m.receiver_org_id)}>
                          该院缺药
                        </Button>
                        <Button
                          size="small"
                          type="primary"
                          ghost
                          icon={<SafetyCertificateOutlined />}
                          onClick={() => setDrawerItem({ kind: "L1", data: m })}
                        >
                          把关与交代
                        </Button>
                      </Space>
                    </Flex>
                  </Card>
                </Col>
              );
            })}
          </Row>
        )
      )}

      {/* 视图 B：L2 异规格/异剂型把关 + L3 全网短缺临床备选 */}
      {view === "alternatives" && (
        filteredL2.length === 0 && filteredL3.length === 0 ? (
          <Card>
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选条件下暂无异规格调剂或临床备选记录" style={{ padding: "32px 0" }} />
          </Card>
        ) : (
          <Space orientation="vertical" size={16} style={{ width: "100%" }}>
            {filteredL2.length > 0 && (
              <Card
                size="small"
                title="同通用名异规格 / 异剂型调剂把关"
                extra={<Tag variant="filled">需改方或红线拦截 {filteredL2.length} 项</Tag>}
              >
                <Row gutter={[14, 14]}>
                  {filteredL2.map((a) => {
                    const isBlocked = a.action_level === "blocked";
                    return (
                      <Col xs={24} xl={12} key={a.alt_id}>
                        <Card
                          size="small"
                          style={{
                            height: "100%",
                            borderColor: isBlocked ? token.colorErrorBorder : token.colorWarningBorder,
                          }}
                          styles={{ body: { display: "flex", flexDirection: "column", height: "100%" } }}
                        >
                          <Flex align="center" justify="space-between" wrap="wrap" gap={8} style={{ marginBottom: 10 }}>
                            <Space size={6} wrap>
                              <Tag color={isBlocked ? "error" : "warning"} style={{ marginInlineEnd: 0 }}>
                                {a.action_label}
                              </Tag>
                              <Tag variant="filled" style={{ marginInlineEnd: 0 }}>
                                {a.channel_label}
                              </Tag>
                              {a.donor_near_expiry && (
                                <Tag color="warning" variant="filled" style={{ marginInlineEnd: 0 }}>
                                  临期剩 {a.donor_expiry_days} 天
                                </Tag>
                              )}
                            </Space>
                            <Text type="secondary" style={{ fontSize: 12 }} className="tabular-nums">
                              余量 {a.donor_surplus} {a.candidate_pkg_unit}
                            </Text>
                          </Flex>

                          {/* 新旧药盒外观对比条 */}
                          <Flex
                            align="center"
                            justify="space-between"
                            gap={8}
                            style={{
                              padding: "8px 10px",
                              borderRadius: 8,
                              background: token.colorFillAlter,
                            }}
                          >
                            <Flex align="center" gap={8} style={{ minWidth: 0, flex: 1 }}>
                              <DrugThumb src={a.target_image_url} alt={a.target_common_name} size={40} token={token} />
                              <div style={{ minWidth: 0 }}>
                                <Text type="secondary" style={{ fontSize: 11, display: "block" }}>
                                  原紧缺 · {a.receiver_org}（现 {a.receiver_stock}）
                                </Text>
                                <Text strong style={{ fontSize: 13 }}>
                                  {a.target_common_name} {a.target_spec}
                                </Text>
                                <div style={{ fontSize: 11.5, color: token.colorTextTertiary }}>{a.target_release_type}</div>
                              </div>
                            </Flex>

                            <SwapOutlined style={{ color: isBlocked ? token.colorError : token.colorWarning, flexShrink: 0 }} />

                            <Flex align="center" gap={8} style={{ minWidth: 0, flex: 1 }}>
                              <DrugThumb src={a.candidate_image_url} alt={a.candidate_common_name} size={40} token={token} />
                              <div style={{ minWidth: 0 }}>
                                <Text type="secondary" style={{ fontSize: 11, display: "block" }}>
                                  余量院 · {a.donor_org}
                                </Text>
                                <Text strong style={{ fontSize: 13 }}>
                                  {a.candidate_common_name} {a.candidate_spec}
                                </Text>
                                <div style={{ fontSize: 11.5, color: token.colorTextTertiary }}>{a.candidate_release_type}</div>
                              </div>
                            </Flex>
                          </Flex>

                          <Space orientation="vertical" size={4} style={{ width: "100%", marginTop: 9, flex: 1 }}>
                            {a.cautions.map((c, idx) => (
                              <Text
                                key={idx}
                                style={{
                                  fontSize: 12,
                                  color: isBlocked && idx === 0 ? token.colorError : token.colorTextSecondary,
                                }}
                              >
                                • {c}
                              </Text>
                            ))}
                          </Space>

                          <Flex align="center" justify="space-between" wrap="wrap" gap={8} style={{ marginTop: 10, paddingTop: 8, borderTop: `1px solid ${token.colorBorderSecondary}` }}>
                            <Space size={6}>
                              <Button type="link" size="small" style={{ padding: 0 }} onClick={() => onOpenMonograph(a.target_drug_id)}>
                                原药说明书
                              </Button>
                              <Button type="link" size="small" style={{ padding: 0 }} onClick={() => onOpenMonograph(a.candidate_drug_id)}>
                                余量药说明书
                              </Button>
                            </Space>
                            <Button
                              size="small"
                              type="primary"
                              ghost
                              icon={<SafetyCertificateOutlined />}
                              onClick={() => setDrawerItem({ kind: "L2", data: a })}
                            >
                              把关与交代
                            </Button>
                          </Flex>
                        </Card>
                      </Col>
                    );
                  })}
                </Row>
              </Card>
            )}

            {filteredL3.length > 0 && (
              <Card
                size="small"
                title="同品规缺口未覆盖 · 同治疗领域临床备选把关"
                extra={<Tag variant="filled">仅作医师与药师评估参考 · {filteredL3.length} 组</Tag>}
              >
                <Row gutter={[14, 14]}>
                  {filteredL3.map((b) => {
                    const isRedline = b.action_level === "redline_caution";
                    return (
                      <Col xs={24} xl={12} key={b.backup_id}>
                        <Card
                          size="small"
                          style={{
                            height: "100%",
                            borderColor: isRedline ? token.colorErrorBorder : token.colorBorderSecondary,
                          }}
                          styles={{ body: { display: "flex", flexDirection: "column", height: "100%" } }}
                        >
                          <Flex align="center" justify="space-between" wrap="wrap" gap={8} style={{ marginBottom: 10 }}>
                            <Space size={6} wrap>
                              {b.no_same_spec_supply && (
                                <Tag color="error" style={{ marginInlineEnd: 0 }}>
                                  全网同品规告急
                                </Tag>
                              )}
                              <Tag color={isRedline ? "error" : "warning"} variant="filled" style={{ marginInlineEnd: 0 }}>
                                {b.action_label}
                              </Tag>
                            </Space>
                            <Text type="secondary" style={{ fontSize: 12 }} className="tabular-nums">
                              未覆盖缺口 {b.total_uncovered_gap} {b.target_pkg_unit}
                            </Text>
                          </Flex>

                          {/* 紧缺品规 -> 临床备选药盒对比 */}
                          <Flex
                            align="center"
                            justify="space-between"
                            gap={8}
                            style={{
                              padding: "8px 10px",
                              borderRadius: 8,
                              background: token.colorFillAlter,
                            }}
                          >
                            <Flex align="center" gap={8} style={{ minWidth: 0, flex: 1 }}>
                              <DrugThumb src={b.target_image_url} alt={b.target_common_name} size={40} token={token} />
                              <div style={{ minWidth: 0 }}>
                                <Text type="secondary" style={{ fontSize: 11, display: "block" }}>
                                  短缺品规（涉 {b.affected_hospitals.length} 院）
                                </Text>
                                <Text strong style={{ fontSize: 13 }}>
                                  {b.target_common_name}
                                </Text>
                                <div style={{ fontSize: 11.5, color: token.colorTextTertiary }}>{b.target_spec}</div>
                              </div>
                            </Flex>

                            <ArrowRightOutlined style={{ color: token.colorTextTertiary, flexShrink: 0 }} />

                            <Flex align="center" gap={8} style={{ minWidth: 0, flex: 1 }}>
                              <DrugThumb src={b.candidate_image_url} alt={b.candidate_common_name} size={40} token={token} />
                              <div style={{ minWidth: 0 }}>
                                <Text type="secondary" style={{ fontSize: 11, display: "block" }}>
                                  临床备选{b.best_donor_org ? ` · ${b.best_donor_org}余${b.best_donor_surplus}` : ""}
                                </Text>
                                <Text strong style={{ fontSize: 13 }}>
                                  {b.candidate_common_name}
                                </Text>
                                <div style={{ fontSize: 11.5, color: token.colorTextTertiary }}>{b.candidate_spec}</div>
                              </div>
                            </Flex>
                          </Flex>

                          <Flex wrap="wrap" gap={5} style={{ marginTop: 8 }}>
                            {b.affected_hospitals.map((h) => (
                              <Tag key={h.org_id} variant="filled" style={{ marginInlineEnd: 0, fontSize: 11.5 }}>
                                {h.dept_name}：缺 {h.uncovered_gap} / 本院备选存 {h.in_hospital_backup_stock}
                              </Tag>
                            ))}
                          </Flex>

                          <Space orientation="vertical" size={4} style={{ width: "100%", marginTop: 8, flex: 1 }}>
                            {b.cautions.map((c, idx) => (
                              <Text
                                key={idx}
                                style={{
                                  fontSize: 12,
                                  color: c.includes("禁用") || c.includes("红线") || c.includes("批件") ? token.colorError : token.colorTextSecondary,
                                }}
                              >
                                • {c}
                              </Text>
                            ))}
                          </Space>

                          <Flex align="center" justify="space-between" wrap="wrap" gap={8} style={{ marginTop: 10, paddingTop: 8, borderTop: `1px solid ${token.colorBorderSecondary}` }}>
                            <Space size={6}>
                              <Button type="link" size="small" style={{ padding: 0 }} onClick={() => onOpenMonograph(b.target_drug_id)}>
                                缺药说明书
                              </Button>
                              <Button type="link" size="small" style={{ padding: 0 }} onClick={() => onOpenMonograph(b.candidate_drug_id)}>
                                备选说明书
                              </Button>
                            </Space>
                            <Button
                              size="small"
                              type="primary"
                              ghost
                              icon={<SafetyCertificateOutlined />}
                              onClick={() => setDrawerItem({ kind: "L3", data: b })}
                            >
                              把关与交代
                            </Button>
                          </Flex>
                        </Card>
                      </Col>
                    );
                  })}
                </Row>
              </Card>
            )}
          </Space>
        )
      )}

      {/* 视图 D：云药房 2.5 在途调拨台账 */}
      {view === "dispatches" && (
        <Card
          title="医共体调拨单在途与履约跟踪（云药房 2.5 台账）"
          extra={<Button size="small" onClick={() => setShowAllDispatches(!showAllDispatches)}>
            {showAllDispatches ? "只看在途" : "查看全部履约"}
          </Button>}
          styles={{ body: { padding: 0 } }}
        >
          {filteredDispatches.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前条件下暂无在途或履约调拨单" style={{ padding: "32px 0" }} />
          ) : (
            <Table
              rowKey="id"
              size="small"
              columns={dispatchColumns}
              dataSource={filteredDispatches}
              pagination={false}
              scroll={{ x: 680 }}
            />
          )}
        </Card>
      )}

      {/* AI 数智人药师 · 调剂把关与用药交代抽屉 */}
      <Drawer
        open={Boolean(drawerItem)}
        onClose={() => setDrawerItem(null)}
        closable={false}
        size={600}
        zIndex={1050}
        destroyOnHidden
        styles={{ header: { padding: "12px 24px" } }}
        title={
          drawerItem ? (
            <Space size={8} wrap>
              <SafetyCertificateOutlined style={{ color: token.colorPrimary }} />
              <span>AI 数智人药师 · 调剂把关与用药交代</span>
            </Space>
          ) : (
            "调剂把关与用药交代"
          )
        }
        extra={
          <Button
            type="text"
            size="small"
            icon={<CloseOutlined />}
            onClick={() => setDrawerItem(null)}
            aria-label="关闭调剂把关抽屉"
          />
        }
        footer={
          drawerItem && (
            <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
              <Button
                icon={<FileTextOutlined />}
                onClick={() => {
                  const drugId =
                    drawerItem.kind === "L1"
                      ? drawerItem.data.std_drug_id
                      : drawerItem.data.candidate_drug_id;
                  onOpenMonograph?.(drugId);
                }}
              >
                查看完整说明书
              </Button>
              <Button
                type="primary"
                icon={<RobotOutlined />}
                onClick={() => handleAskAgentForItem(drawerItem)}
              >
                交由药事智能体深度研判
              </Button>
            </Flex>
          )
        }
      >
        {drawerItem && (() => {
          const { kind, data } = drawerItem;
          const pack = data.counseling_pack || {};
          return (
            <Space orientation="vertical" size={14} style={{ width: "100%" }}>
              {/* 顶部摘要与药盒外观对比 */}
              <Card size="small" styles={{ body: { background: token.colorFillAlter } }}>
                {kind === "L1" ? (
                  <Flex align="center" gap={12}>
                    <DrugThumb src={data.image_url} alt={data.common_name} size={56} token={token} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <Text strong style={{ fontSize: 15 }}>
                        {data.common_name}（{data.spec}）
                      </Text>
                      <div style={{ fontSize: 12.5, color: token.colorTextSecondary, marginTop: 4 }}>
                        {data.donor_org}（余 {data.donor_surplus}）→ {data.receiver_org}（现 {data.receiver_stock}）· 建议调拨{" "}
                        <Text strong>{data.suggested_transfer_qty} {data.pkg_unit}</Text>
                        {" · 净采购 "}{data.net_procure_qty} {data.pkg_unit}
                      </div>
                      <div style={{ fontSize: 12, color: token.colorTextTertiary, marginTop: 2 }}>
                        批号 {data.donor_batch_no} · 效期至 {data.donor_expire_date}（剩 {data.donor_expiry_days} 天）
                      </div>
                    </div>
                  </Flex>
                ) : (
                  <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                    <Flex align="center" justify="space-between" wrap="wrap" gap={6}>
                      <Tag color={data.action_level === "blocked" || data.action_level === "redline_caution" ? "error" : "warning"}>
                        {data.action_label}
                      </Tag>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        请核对新旧药盒外观，防止发药与服药差错
                      </Text>
                    </Flex>
                    <Flex align="center" justify="space-between" gap={10}>
                      <Flex align="center" gap={8} style={{ flex: 1, minWidth: 0 }}>
                        <DrugThumb src={data.target_image_url} alt={data.target_common_name} size={54} token={token} />
                        <div style={{ minWidth: 0 }}>
                          <Text type="secondary" style={{ fontSize: 11, display: "block" }}>原紧缺品规</Text>
                          <Text strong style={{ fontSize: 13 }}>{data.target_common_name}</Text>
                          <div style={{ fontSize: 12, color: token.colorTextSecondary }}>{data.target_spec}</div>
                        </div>
                      </Flex>
                      <SwapOutlined style={{ color: token.colorTextTertiary, flexShrink: 0 }} />
                      <Flex align="center" gap={8} style={{ flex: 1, minWidth: 0 }}>
                        <DrugThumb src={data.candidate_image_url} alt={data.candidate_common_name} size={54} token={token} />
                        <div style={{ minWidth: 0 }}>
                          <Text type="secondary" style={{ fontSize: 11, display: "block" }}>
                            {kind === "L2" ? "拟调异规格/剂型" : "同类临床备选"}
                          </Text>
                          <Text strong style={{ fontSize: 13 }}>{data.candidate_common_name}</Text>
                          <div style={{ fontSize: 12, color: token.colorTextSecondary }}>{data.candidate_spec}</div>
                        </div>
                      </Flex>
                    </Flex>
                  </Space>
                )}
              </Card>

              {/* 1. 调前药学把关（给医生 / 药师） */}
              <Card
                size="small"
                title="一、调前药学把关（医师 / 发药药师）"
                extra={
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => copyText(pack.clinician_copy_text || "", "医护调剂把关单已复制。")}
                  >
                    复制把关单
                  </Button>
                }
              >
                <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                  {(pack.clinician_checks || []).map((chk, idx) => (
                    <Flex key={idx} align="flex-start" gap={8}>
                      <Tag
                        color={LEVEL_TAG_COLOR[chk.level] || "default"}
                        variant="filled"
                        style={{ marginInlineEnd: 0, flexShrink: 0 }}
                      >
                        {chk.category}
                      </Tag>
                      <Text style={{ fontSize: 13, lineHeight: 1.55 }}>{chk.text}</Text>
                    </Flex>
                  ))}
                </Space>
              </Card>

              {/* 2. 调后用药交代（给患者 · AI 数智人药师） */}
              <Card
                size="small"
                title="二、调后用药交代（患者发药窗口 / 小程序推送稿）"
                extra={
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    onClick={() => copyText(pack.patient_copy_text || "", "患者用药交代已复制。")}
                  >
                    复制患者交代
                  </Button>
                }
              >
                <Space orientation="vertical" size={7} style={{ width: "100%" }}>
                  {(pack.patient_guidance || []).map((line, idx) => (
                    <Text key={idx} style={{ fontSize: 13, lineHeight: 1.6 }}>
                      {idx + 1}. {line}
                    </Text>
                  ))}
                </Space>
                <Divider style={{ margin: "10px 0" }} />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  依据：{pack.monograph_source || "AI 数智人药师说明书与 DDI 知识库"}。
                </Text>
              </Card>

              <Alert
                type="info"
                showIcon
                title="医疗合规边界"
                description="以上把关要点与用药交代基于药品说明书、DDI 库与库存数据自动生成，仅供医师与药师临床核定及发药交代参考，系统不自动替代处方决策。"
              />
            </Space>
          );
        })()}
      </Drawer>
    </Space>
  );
}
