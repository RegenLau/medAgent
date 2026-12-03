import React from "react";
import {
  CloseOutlined,
  EllipsisOutlined,
  LeftOutlined,
  PhoneFilled,
  RightOutlined,
  SendOutlined,
  StarFilled,
} from "@ant-design/icons";

const ORG_PORTAL_PROFILES = {
  tc_lead: {
    tags: "综合医院 | 三级 | 未评 | 非营利性（政府办） | 全民",
    licFull: "42131077-942122211A1001",
    legalRep: "黎贵焊",
    outpatientPhone: "0715-4322221",
    address: "通城县隽水镇民主路170号",
    scope: "预防保健科 / 内科；呼吸内科专业；消化内科专业；神经内科专业；心血管内科...",
    authority: "通城县卫生健康局",
  },
  tc_js: {
    tags: "社区卫生服务中心 | 基层 | 非营利性（政府办） | 全民",
    licFull: "42131077-942122211B2002",
    legalRep: "陈志强",
    outpatientPhone: "0715-4323108",
    address: "通城县隽水镇湘汉路88号",
    scope: "全科医疗科 / 预防保健科 / 内科 / 儿科 / 中医科 / 医学检验科...",
    authority: "通城县卫生健康局",
  },
  tc_ms: {
    tags: "乡镇卫生院 | 基层 | 非营利性（政府办） | 全民",
    licFull: "42131077-942122211B2003",
    legalRep: "黎主任",
    outpatientPhone: "0715-4361120",
    address: "通城县麦市镇振兴路46号",
    scope: "全科医疗科 / 预防保健科 / 内科 / 外科 / 妇产科 / 药剂科...",
    authority: "通城县卫生健康局",
  },
  hf_lead: {
    tags: "综合医院 | 二级甲等 | 非营利性（政府办） | 全民",
    licFull: "42282800-942282811A1001",
    legalRep: "向主任",
    outpatientPhone: "0718-5282120",
    address: "恩施州鹤峰县容美镇满山红大道12号",
    scope: "预防保健科 / 内科；呼吸内科专业；儿科；急诊医学科；药剂科...",
    authority: "鹤峰县卫生健康局",
  },
  hf_rm: {
    tags: "中心卫生院 | 基层 | 非营利性（政府办） | 全民",
    licFull: "42282800-942282811B2002",
    legalRep: "田药师",
    outpatientPhone: "0718-5283102",
    address: "恩施州鹤峰县容美镇后坝路36号",
    scope: "全科医疗科 / 预防保健科 / 内科 / 儿科 / 慢病门诊 / 中医科...",
    authority: "鹤峰县卫生健康局",
  },
  hf_zm: {
    tags: "中心卫生院 | 基层 | 非营利性（政府办） | 全民",
    licFull: "42282800-942282811B2003",
    legalRep: "覃药师",
    outpatientPhone: "0718-5291120",
    address: "恩施州鹤峰县走马镇白果大道25号",
    scope: "全科医疗科 / 预防保健科 / 内科 / 儿科 / 急诊观察室...",
    authority: "鹤峰县卫生健康局",
  },
};

function HospitalBadgeSvg() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <circle cx="14" cy="14" r="14" fill="#EAF3FF" />
      <rect x="7" y="10" width="14" height="10.5" rx="2" fill="#2A7BFF" />
      <path d="M10.5 7.5H17.5V10.5H10.5V7.5Z" fill="#63A4FF" />
      <rect x="13.1" y="12.2" width="1.8" height="5.2" rx="0.6" fill="#FFFFFF" />
      <rect x="11.4" y="13.9" width="5.2" height="1.8" rx="0.6" fill="#FFFFFF" />
      <rect x="12.2" y="18.2" width="3.6" height="2.3" rx="0.5" fill="#DCEBFF" />
    </svg>
  );
}

function ServiceIconReg() {
  return (
    <span className="ma-oc-svc-circle is-blue" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
        <rect x="3" y="5" width="18" height="14" rx="3" fill="#2574F8" />
        <rect x="11" y="8.5" width="2" height="7" rx="1" fill="#FFFFFF" />
        <rect x="8.5" y="11" width="7" height="2" rx="1" fill="#FFFFFF" />
      </svg>
    </span>
  );
}

function ServiceIconPay() {
  return (
    <span className="ma-oc-svc-circle is-green" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
        <rect x="3" y="5" width="18" height="14" rx="3" fill="#18C778" />
        <path
          d="M9 8.5L12 12L15 8.5M12 12V16M9.2 12.6H14.8M9.2 14.4H14.8"
          stroke="#FFFFFF"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

function ServiceIconReport() {
  return (
    <span className="ma-oc-svc-circle is-purple" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
        <rect x="5" y="4.5" width="14" height="15.5" rx="2.6" fill="#B154E5" />
        <rect x="9" y="3" width="6" height="3" rx="1.2" fill="#D59AF5" />
        <circle cx="11.5" cy="12" r="2.7" stroke="#FFFFFF" strokeWidth="1.7" />
        <path d="M13.6 14.1L15.8 16.3" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function ServiceIconMore() {
  return (
    <span className="ma-oc-svc-circle is-gray" aria-hidden="true">
      <EllipsisOutlined style={{ fontSize: 22, color: "#8C93A5" }} />
    </span>
  );
}

/**
 * 第三方「一码管医疗」原生界面还原（对齐附图 1、附图 2）：
 * 保持原页面结构不变，仅在「健康湖北公众服务平台」宫格中嵌入「缺药登记」与「AI药师」两个入口。
 */
export default function OneCodePortalScreen({
  clock,
  statusBarIcons,
  currentOrg,
  onOpenOrgPicker,
  onEnterShortage,
  onNotify,
  onExitToHospital,
}) {
  const orgId = currentOrg?.std_org_id || "tc_lead";
  const profile = ORG_PORTAL_PROFILES[orgId] || {
    tags: `医疗机构 | ${currentOrg?.hosp_level || "二级"} | 非营利性（政府办）`,
    licFull: currentOrg?.lic_no || "42131077-942122211A1001",
    legalRep: currentOrg?.leader || "院负责人",
    outpatientPhone: currentOrg?.phone || "0715-4322221",
    address: currentOrg?.address || "湖北省试点医疗机构",
    scope: "预防保健科 / 内科 / 儿科 / 急诊医学科 / 药剂科...",
    authority: `${(currentOrg?.area_name || "当地").replace(/^.*?(?=[^省市州]+$)/, "")}卫生健康局`,
  };
  const hospitalName = currentOrg?.dept_name || "通城县人民医院";

  return (
    <div className="ma-oc-root">
      {/* 微信内置浏览器黑色顶栏（还原附图 1 顶部） */}
      <div className="ma-oc-wx-top">
        <div className="ma-statusbar ma-oc-statusbar tabular-nums">
          <span>{clock}</span>
          {statusBarIcons}
        </div>
        <div className="ma-oc-wx-bar">
          <button
            type="button"
            className="ma-oc-wx-icon-btn"
            aria-label="退出一码管医疗"
            onClick={() => {
              if (onExitToHospital) {
                onExitToHospital();
              } else {
                onNotify?.("当前已在一码管医疗首页");
              }
            }}
          >
            <CloseOutlined style={{ fontSize: 16 }} />
          </button>
          <div className="ma-oc-wx-title-wrap">
            <div className="ma-oc-wx-title">一码管医疗</div>
            <div className="ma-oc-wx-host">ymgyl.hubeihmdc.cn</div>
          </div>
          <button
            type="button"
            className="ma-oc-wx-icon-btn"
            aria-label="切换试点医院"
            title="切换扫码医院"
            onClick={onOpenOrgPicker}
          >
            <EllipsisOutlined style={{ fontSize: 19 }} />
          </button>
        </div>
      </div>

      {/* 可滚动主内容区 */}
      <div className="ma-oc-scroll">
        <div className="ma-oc-blue-hero">
          <div className="ma-oc-hero-title">一码管医疗</div>
        </div>

        <div className="ma-oc-content">
          {/* 卡片 1：医院执业信息卡 */}
          <div className="ma-oc-card ma-oc-hosp-card">
            <div className="ma-oc-hosp-head">
              <button
                type="button"
                className="ma-oc-hosp-name-btn"
                onClick={onOpenOrgPicker}
                title="点击可切换扫码医院"
              >
                <HospitalBadgeSvg />
                <span className="ma-oc-hosp-name">{hospitalName}</span>
              </button>
              <button type="button" className="ma-oc-switch-org-btn" onClick={onOpenOrgPicker}>
                切院
              </button>
            </div>

            <div className="ma-oc-hosp-tags">{profile.tags}</div>

            <div className="ma-oc-info-list">
              <div className="ma-oc-info-row">
                <span className="ma-oc-info-label">执业许可登记号：</span>
                <span className="ma-oc-info-val tabular-nums">{profile.licFull}</span>
              </div>
              <div className="ma-oc-info-row">
                <span className="ma-oc-info-label">法人（负责人）：</span>
                <span className="ma-oc-info-val">{profile.legalRep}</span>
              </div>
              <div className="ma-oc-info-row is-with-action">
                <div className="ma-oc-info-main">
                  <span className="ma-oc-info-label">门诊联系电话：</span>
                  <span className="ma-oc-info-val tabular-nums">{profile.outpatientPhone}</span>
                </div>
                <button
                  type="button"
                  className="ma-oc-inline-link"
                  onClick={() => onNotify(`门诊联系电话：${profile.outpatientPhone}`)}
                >
                  <PhoneFilled style={{ fontSize: 11 }} />
                  <span>拨打</span>
                </button>
              </div>
              <div className="ma-oc-info-row is-with-action">
                <div className="ma-oc-info-main">
                  <span className="ma-oc-info-label">医院地址：</span>
                  <span className="ma-oc-info-val">{profile.address}</span>
                </div>
                <button
                  type="button"
                  className="ma-oc-inline-link"
                  onClick={() => onNotify(`已定位至 ${profile.address}`)}
                >
                  <SendOutlined style={{ fontSize: 11, transform: "rotate(-30deg)" }} />
                  <span>导航</span>
                </button>
              </div>
              <div className="ma-oc-info-row is-with-action is-top">
                <div className="ma-oc-info-main">
                  <span className="ma-oc-info-label">执业范围：</span>
                  <span className="ma-oc-info-val">{profile.scope}</span>
                </div>
                <button
                  type="button"
                  className="ma-oc-inline-link"
                  onClick={() => onNotify("已展示医院核准执业诊疗科目")}
                >
                  全部
                </button>
              </div>
            </div>

            <div className="ma-oc-hosp-foot">审批机关：{profile.authority}</div>
          </div>

          {/* 卡片 2：健康湖北公众服务平台（原 4 项基础上无缝嵌入「缺药登记」「AI药师」） */}
          <div className="ma-oc-card ma-oc-section-card">
            <div className="ma-oc-section-head">
              <span className="ma-oc-section-title">健康湖北公众服务平台</span>
            </div>

            <div className="ma-oc-service-grid">
              <button
                type="button"
                className="ma-oc-service-item"
                onClick={() => onNotify("「预约挂号」为健康湖北公众服务平台既有功能")}
              >
                <ServiceIconReg />
                <span className="ma-oc-service-label">预约挂号</span>
              </button>

              <button
                type="button"
                className="ma-oc-service-item"
                onClick={() => onNotify("「门诊缴费」为健康湖北公众服务平台既有功能")}
              >
                <ServiceIconPay />
                <span className="ma-oc-service-label">门诊缴费</span>
              </button>

              <button
                type="button"
                className="ma-oc-service-item"
                onClick={() => onNotify("「检查报告」为健康湖北公众服务平台既有功能")}
              >
                <ServiceIconReport />
                <span className="ma-oc-service-label">检查报告</span>
              </button>

              <button
                type="button"
                className="ma-oc-service-item is-featured"
                onClick={onEnterShortage}
              >
                <span className="ma-oc-svc-circle is-rose">
                  <img
                    src="/icons/figma/shortage-register.png"
                    alt="缺药登记"
                    className="ma-oc-svc-img"
                  />
                  <span className="ma-oc-entry-badge" aria-hidden="true">新</span>
                </span>
                <span className="ma-oc-service-label">缺药登记</span>
              </button>

              <button
                type="button"
                className="ma-oc-service-item"
                onClick={() => onNotify("更多便民服务按地市逐步接入")}
              >
                <ServiceIconMore />
                <span className="ma-oc-service-label">更多服务</span>
              </button>
            </div>
          </div>

          {/* 卡片 3：满意度评价（还原附图 1 & 附图 2） */}
          <div className="ma-oc-card ma-oc-section-card">
            <div className="ma-oc-section-head">
              <span className="ma-oc-section-title">满意度评价</span>
              <button
                type="button"
                className="ma-oc-head-link"
                onClick={() => onNotify("满意度评价由省「一码管医疗」统一承载")}
              >
                我要评价
              </button>
            </div>
            <div className="ma-oc-rating-body">
              <div className="ma-oc-rating-left">
                <div className="ma-oc-rating-score tabular-nums">0.0</div>
                <div className="ma-oc-stars" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <StarFilled key={i} style={{ fontSize: 12, color: "#D6DBE4" }} />
                  ))}
                </div>
                <div className="ma-oc-rating-sub">综合评分（5分制）</div>
                <div className="ma-oc-rating-sub">共 0 人评价</div>
              </div>
              <div className="ma-oc-rating-bars">
                {["4-5分", "3-4分", "2-3分", "1-2分"].map((label) => (
                  <div key={label} className="ma-oc-rating-row">
                    <span className="ma-oc-rating-band">{label}</span>
                    <span className="ma-oc-rating-track" />
                    <span className="ma-oc-rating-cnt tabular-nums">0 人</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 卡片 4：机构填报入口（还原附图 2） */}
          <div className="ma-oc-card ma-oc-section-card">
            <div className="ma-oc-section-head">
              <span className="ma-oc-section-title">机构填报入口</span>
            </div>
            <button
              type="button"
              className="ma-oc-org-maint-btn"
              onClick={() => onNotify("机构信息维护由医院管理员在省平台操作")}
            >
              <span className="ma-oc-maint-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M3 12.5H13M4.2 9.4L10.3 3.3L12.7 5.7L6.6 11.8H4.2V9.4Z"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <span>机构信息维护</span>
            </button>
          </div>
        </div>
      </div>

      {/* 右下悬浮「楚大夫」原平台浮标（还原附图 1 & 附图 2） */}
      <button
        type="button"
        className="ma-oc-chudafu"
        title="健康湖北 · 楚大夫（省平台既有浮标）"
        onClick={() => onNotify("「楚大夫」为省平台既有智能导诊浮标")}
      >
        <img src="/icons/chu-dafu.png" alt="楚大夫" />
      </button>

      {/* 微信网页底部黑底前进后退栏（还原附图 1 & 附图 2） */}
      <div className="ma-oc-wx-bottom" aria-hidden="true">
        <LeftOutlined style={{ fontSize: 15, opacity: 0.45 }} />
        <RightOutlined style={{ fontSize: 15, opacity: 0.45 }} />
      </div>
    </div>
  );
}
