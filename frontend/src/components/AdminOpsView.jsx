import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from "antd";
import {
  ApiOutlined,
  AppstoreOutlined,
  ArrowLeftOutlined,
  AuditOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  DashboardOutlined,
  DeleteOutlined,
  EditOutlined,
  KeyOutlined,
  LockOutlined,
  LoginOutlined,
  LogoutOutlined,
  MoonOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SunOutlined,
  TeamOutlined,
  UndoOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { api, setAdminTicket, setDemoTicket } from "../api";
import AdminLayout from "./AdminLayout";

const { Text, Paragraph, Title } = Typography;

const PORTAL_LABELS = {
  commission: "省级 / 医共体端",
  hospital: "医院药师端",
  admin: "平台运营后台",
};

const AUDIT_CATEGORIES = [
  { value: "", label: "全部分类" },
  { value: "account", label: "账号管理" },
  { value: "role", label: "角色权限" },
  { value: "skill", label: "技能配置" },
  { value: "runtime", label: "模型算力" },
  { value: "org", label: "机构映射" },
  { value: "shortage", label: "缺药审批" },
  { value: "agent", label: "智能体问数" },
  { value: "report", label: "报告导出" },
  { value: "system", label: "系统操作" },
];

const AUDIT_CATEGORY_MAP = Object.fromEntries(AUDIT_CATEGORIES.map((c) => [c.value, c.label]));

const RESULT_TAG = {
  success: { color: "success", text: "成功" },
  blocked: { color: "warning", text: "已拦截" },
  failed: { color: "error", text: "失败" },
};

function formatTime(ts) {
  if (!ts) return "—";
  return String(ts).replace("T", " ").slice(0, 19);
}

export default function AdminOpsView({
  orgs = [],
  boot,
  refreshKey = 0,
  isDark = false,
  onToggleTheme,
  onSwitchPortal,
  onSwitchOrganization,
  onSimulateAccount,
  onResetDemo,
  resetting = false,
  onDataChanged,
  onToast,
  serviceMode = "all",
  peerUrls = null,
}) {
  const { token } = theme.useToken();
  const [adminAuthed, setAdminAuthed] = useState(Boolean(boot?.admin_authenticated));
  const [adminUsername, setAdminUsername] = useState(boot?.admin_username || "");
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const [loginForm] = Form.useForm();
  const [activeNav, setActiveNav] = useState("overview");
  const [accessTab, setAccessTab] = useState("accounts");
  const [skillsTab, setSkillsTab] = useState("catalog");

  const [overview, setOverview] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [roles, setRoles] = useState([]);
  const [permissionCatalog, setPermissionCatalog] = useState([]);
  const [orgRows, setOrgRows] = useState([]);
  const [skills, setSkills] = useState([]);
  const [mcpTools, setMcpTools] = useState([]);
  const [runtime, setRuntime] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(false);

  // 账号筛选与弹窗
  const [accQuery, setAccQuery] = useState("");
  const [accRoleFilter, setAccRoleFilter] = useState("");
  const [accStatusFilter, setAccStatusFilter] = useState("");
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [editingAcc, setEditingAcc] = useState(null);
  const [accSaving, setAccSaving] = useState(false);
  const [accForm] = Form.useForm();

  // 角色权限本地编辑态
  const [roleDrafts, setRoleDrafts] = useState({});
  const [savingRoleId, setSavingRoleId] = useState("");

  // 机构映射编辑弹窗
  const [orgModalOpen, setOrgModalOpen] = useState(false);
  const [editingOrg, setEditingOrg] = useState(null);
  const [orgSaving, setOrgSaving] = useState(false);
  const [orgForm] = Form.useForm();

  // 技能抽屉
  const [skillDrawerOpen, setSkillDrawerOpen] = useState(false);
  const [editingSkill, setEditingSkill] = useState(null);
  const [skillSaving, setSkillSaving] = useState(false);
  const [skillForm] = Form.useForm();

  // 模型与沙箱配置
  const [runtimeForm] = Form.useForm();
  const [runtimeSaving, setRuntimeSaving] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [officeInstalling, setOfficeInstalling] = useState(false);
  const [connReport, setConnReport] = useState(null);
  const [secretInput, setSecretInput] = useState("");
  const [secretSaving, setSecretSaving] = useState(false);
  const [secretClearing, setSecretClearing] = useState(false);
  const secretInputRef = useRef(null);

  // 审计日志筛选
  const [auditCategory, setAuditCategory] = useState("");
  const [auditResult, setAuditResult] = useState("");
  const [auditQuery, setAuditQuery] = useState("");

  const perms = useMemo(() => new Set(boot?.actor?.permissions || []), [boot]);
  const canManageAccounts = perms.has("manage_accounts");
  const canManageSkills = perms.has("manage_skills");
  const canViewAudit = perms.has("view_audit_log");

  const scopeOptions = useMemo(() => {
    const adminScopes =
      boot?.commission_scopes?.length > 0
        ? boot.commission_scopes
        : [
            { id: "hubei", label: "湖北省卫健委药政处（全省试点）", tier_label: "省级" },
            { id: "CITY_4212", label: "咸宁市卫健委", tier_label: "市州级" },
            { id: "CITY_4228", label: "恩施州卫健委", tier_label: "市州级" },
            { id: "COUNTY_421222", label: "通城县卫健局", tier_label: "区县级" },
            { id: "COUNTY_422828", label: "鹤峰县卫健局", tier_label: "区县级" },
          ];
    const ygts = [];
    const seen = new Set();
    for (const o of orgs) {
      if (o.ygt_id && !seen.has(o.ygt_id)) {
        seen.add(o.ygt_id);
        ygts.push({ value: o.ygt_id, label: `${o.ygt_name}（医共体）` });
      }
    }
    return [
      {
        label: "省 / 市州 / 区县卫健委",
        options: adminScopes.map((s) => ({
          value: s.id,
          label: `${s.label}（${s.tier_label || "监管"}）`,
        })),
      },
      {
        label: "医共体统筹",
        options: ygts,
      },
      {
        label: "试点医疗机构",
        options: orgs.map((o) => ({ value: o.std_org_id, label: `${o.dept_name}（${o.hosp_level}）` })),
      },
    ];
  }, [orgs, boot?.commission_scopes]);

  useEffect(() => {
    if (typeof boot?.admin_authenticated === "boolean") {
      setAdminAuthed(boot.admin_authenticated);
      setAdminUsername(boot.admin_username || "");
    }
  }, [boot?.admin_authenticated, boot?.admin_username]);

  const handleAdminLogin = async (values) => {
    const username = String(values?.username || "").trim();
    const password = String(values?.password || "");
    if (!username || !password) return;
    setLoginSubmitting(true);
    setLoginError("");
    try {
      const res = await api.adminLogin(username, password);
      setAdminTicket(res.admin_ticket || "");
      if (res.session_ticket) setDemoTicket(res.session_ticket);
      setAdminUsername(res.username || username);
      setAdminAuthed(true);
      loginForm.resetFields(["password"]);
      onToast?.("已登录运营后台。", "success");
      onDataChanged?.();
    } catch (e) {
      setLoginError(e.message || "账号或密码错误，请重新输入。");
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handleAdminLogout = async () => {
    setLoggingOut(true);
    try {
      await api.adminLogout();
    } catch {
      // 忽略网络异常，确保本地登出态生效
    } finally {
      setAdminTicket("");
      setAdminAuthed(false);
      setAdminUsername("");
      setLoginError("");
      setOverview(null);
      setLoggingOut(false);
      onToast?.("已退出运营后台登录。", "info");
      onDataChanged?.();
    }
  };

  const loadAll = useCallback(async () => {
    if (!adminAuthed) return;
    setLoading(true);
    try {
      const tasks = [api.adminOverview()];
      if (canManageAccounts) {
        tasks.push(api.adminAccounts(), api.adminRoles(), api.adminOrgs());
      } else {
        tasks.push(Promise.resolve(null), Promise.resolve(null), Promise.resolve(null));
      }
      if (canManageSkills) {
        tasks.push(api.adminSkills(), api.adminRuntime());
      } else {
        tasks.push(Promise.resolve(null), Promise.resolve(null));
      }
      if (canViewAudit) {
        tasks.push(
          api.adminAuditLogs({
            category: auditCategory,
            result: auditResult,
            query: auditQuery,
          })
        );
      } else {
        tasks.push(Promise.resolve(null));
      }

      const [ov, accRes, roleRes, orgRes, skillRes, rtRes, audRes] = await Promise.all(tasks);
      if (ov) {
        setOverview(ov);
        if (ov.permission_catalog) setPermissionCatalog(ov.permission_catalog);
        if (ov.mcp_tools) setMcpTools(ov.mcp_tools);
      }
      if (accRes) setAccounts(accRes.items || []);
      if (roleRes) {
        const list = roleRes.items || [];
        setRoles(list);
        setPermissionCatalog(roleRes.permission_catalog || []);
        setRoleDrafts(Object.fromEntries(list.map((r) => [r.role_id, [...r.permissions]])));
      }
      if (orgRes) setOrgRows(orgRes.items || []);
      if (skillRes) {
        setSkills(skillRes.items || []);
        setMcpTools(skillRes.mcp_tools || []);
      }
      if (rtRes) {
        setRuntime(rtRes);
        runtimeForm.setFieldsValue({
          base_url: rtRes.base_url,
          model: rtRes.model,
          reasoning_effort: rtRes.reasoning_effort || "",
          request_timeout_seconds: rtRes.request_timeout_seconds,
          number_whitelist_enabled: rtRes.number_whitelist_enabled,
        });
      }
      if (audRes) setAuditLogs(audRes.items || []);
    } catch (e) {
      if (e?.status === 401) {
        setAdminTicket("");
        setAdminAuthed(false);
        setLoginError("登录状态已失效，请重新登录。");
      } else {
        onToast?.(e.message, "error");
      }
    } finally {
      setLoading(false);
    }
  }, [adminAuthed, canManageAccounts, canManageSkills, canViewAudit, auditCategory, auditResult, auditQuery, runtimeForm, onToast]);

  useEffect(() => {
    if (adminAuthed) {
      loadAll();
    }
  }, [adminAuthed, loadAll, refreshKey]);

  const filteredAccounts = useMemo(() => {
    const q = accQuery.trim().toLowerCase();
    return accounts.filter((a) => {
      if (accRoleFilter && a.role_id !== accRoleFilter) return false;
      if (accStatusFilter && a.status !== accStatusFilter) return false;
      if (q) {
        const hay = `${a.username} ${a.display_name} ${a.org_label} ${a.role_name} ${a.phone}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [accounts, accQuery, accRoleFilter, accStatusFilter]);

  const openCreateAccount = () => {
    setEditingAcc(null);
    accForm.resetFields();
    accForm.setFieldsValue({ role_id: "hospital_pharmacist", scope_id: "hf_lead" });
    setAccModalOpen(true);
  };

  const openEditAccount = (acc) => {
    setEditingAcc(acc);
    accForm.setFieldsValue({
      username: acc.username,
      display_name: acc.display_name,
      role_id: acc.role_id,
      scope_id: acc.scope_id,
      phone: acc.phone,
    });
    setAccModalOpen(true);
  };

  const handleSaveAccount = async () => {
    try {
      const vals = await accForm.validateFields();
      setAccSaving(true);
      if (editingAcc) {
        await api.adminUpdateAccount(editingAcc.account_id, {
          display_name: vals.display_name,
          role_id: vals.role_id,
          scope_id: vals.scope_id,
          phone: vals.phone || "",
        });
        onToast?.("账号配置已更新。", "success");
      } else {
        await api.adminCreateAccount({
          username: vals.username,
          display_name: vals.display_name,
          role_id: vals.role_id,
          scope_id: vals.scope_id,
          phone: vals.phone || "",
        });
        onToast?.("新账号已创建并启用。", "success");
      }
      setAccModalOpen(false);
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      if (e?.errorFields) return;
      onToast?.(e.message, "error");
    } finally {
      setAccSaving(false);
    }
  };

  const handleToggleAccountStatus = async (acc, checked) => {
    try {
      await api.adminUpdateAccount(acc.account_id, { status: checked ? "active" : "disabled" });
      onToast?.(checked ? `已启用「${acc.display_name}」` : `已停用「${acc.display_name}」，登录与操作将立即拦截`, "success");
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      onToast?.(e.message, "error");
    }
  };

  const handleDeleteAccount = async (acc) => {
    try {
      await api.adminDeleteAccount(acc.account_id);
      onToast?.(`已删除账号「${acc.display_name}」`, "success");
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      onToast?.(e.message, "error");
    }
  };

  const handleSaveRole = async (role) => {
    setSavingRoleId(role.role_id);
    try {
      await api.adminUpdateRole(role.role_id, {
        permissions: roleDrafts[role.role_id] || [],
      });
      onToast?.(`角色「${role.role_name}」权限已实时生效。`, "success");
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      setSavingRoleId("");
    }
  };

  const openEditOrg = (org) => {
    setEditingOrg(org);
    orgForm.setFieldsValue({
      leader: org.leader,
      phone: org.phone,
      status: org.status || "0",
    });
    setOrgModalOpen(true);
  };

  const handleSaveOrg = async () => {
    if (!editingOrg) return;
    try {
      const vals = await orgForm.validateFields();
      setOrgSaving(true);
      await api.adminUpdateOrg(editingOrg.std_org_id, vals);
      onToast?.(`已更新「${editingOrg.dept_name}」对接信息。`, "success");
      setOrgModalOpen(false);
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      if (e?.errorFields) return;
      onToast?.(e.message, "error");
    } finally {
      setOrgSaving(false);
    }
  };

  const openCreateSkill = () => {
    setEditingSkill(null);
    skillForm.resetFields();
    skillForm.setFieldsValue({
      category: "chat",
      allowed_portals: ["commission", "hospital"],
      allowed_tools: ["query_supply_shortage", "lookup_drug_monograph"],
      required_tool: "",
      enabled: true,
      instruction_md:
        "---\nname: custom-skill\ndescription: 自定义药学专题分析技能\n---\n\n# 自定义药学专题分析\n\n1. 先调用已授权的只读药学 MCP 工具获取真实数据。\n2. 严守合规红线：处方诊断不等同于发病率，临床替代仅供参考。\n",
    });
    setSkillDrawerOpen(true);
  };

  const openEditSkill = (sk) => {
    setEditingSkill(sk);
    skillForm.setFieldsValue({
      skill_id: sk.skill_id,
      name: sk.name,
      category: sk.category,
      description: sk.description,
      prompt_template: sk.prompt_template,
      allowed_portals: sk.allowed_portals,
      allowed_tools: sk.allowed_tools,
      required_tool: sk.required_tool || "",
      enabled: sk.enabled,
      instruction_md: sk.instruction_md,
    });
    setSkillDrawerOpen(true);
  };

  const handleSaveSkill = async () => {
    try {
      const vals = await skillForm.validateFields();
      setSkillSaving(true);
      if (editingSkill) {
        await api.adminUpdateSkill(editingSkill.skill_id, {
          name: vals.name,
          description: vals.description || "",
          prompt_template: vals.prompt_template || "",
          allowed_portals: vals.allowed_portals,
          allowed_tools: vals.allowed_tools,
          required_tool: vals.required_tool || "",
          enabled: vals.enabled,
          instruction_md: vals.instruction_md,
        });
        onToast?.(`技能「${vals.name}」已发布，智能体菜单已同步更新。`, "success");
      } else {
        await api.adminCreateSkill({
          skill_id: vals.skill_id,
          name: vals.name,
          category: vals.category,
          description: vals.description || "",
          prompt_template: vals.prompt_template || "",
          allowed_portals: vals.allowed_portals,
          allowed_tools: vals.allowed_tools,
          required_tool: vals.required_tool || "",
          enabled: vals.enabled,
          instruction_md: vals.instruction_md,
        });
        onToast?.(`自定义技能「${vals.name}」已上线，可在对话栏直接调用。`, "success");
      }
      setSkillDrawerOpen(false);
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      if (e?.errorFields) return;
      onToast?.(e.message, "error");
    } finally {
      setSkillSaving(false);
    }
  };

  const handleToggleSkill = async (sk, checked) => {
    try {
      await api.adminUpdateSkill(sk.skill_id, { enabled: checked });
      onToast?.(
        checked ? `已启用技能「${sk.name}」` : `已停用技能「${sk.name}」，业务端已同步下线`,
        "success"
      );
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      onToast?.(e.message, "error");
    }
  };

  const handleResetSkill = async (sk) => {
    try {
      await api.adminResetSkill(sk.skill_id);
      onToast?.(`技能「${sk.name}」已恢复预置默认配置。`, "success");
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      onToast?.(e.message, "error");
    }
  };

  const handleDeleteSkill = async (sk) => {
    try {
      await api.adminDeleteSkill(sk.skill_id);
      onToast?.(`已删除自定义技能「${sk.name}」。`, "success");
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      onToast?.(e.message, "error");
    }
  };

  const handleSaveRuntime = async () => {
    try {
      const vals = await runtimeForm.validateFields();
      setRuntimeSaving(true);
      const updated = await api.adminUpdateRuntime(vals);
      setRuntime(updated);
      onToast?.("模型与沙箱配置已保存并生效。", "success");
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      if (e?.errorFields) return;
      onToast?.(e.message, "error");
    } finally {
      setRuntimeSaving(false);
    }
  };

  const openSecretConfig = () => {
    setActiveNav("skills");
    setSkillsTab("runtime");
    setTimeout(() => {
      secretInputRef.current?.focus?.();
    }, 60);
  };

  const handleSaveSecret = async () => {
    const clean = secretInput.trim();
    if (!clean) {
      onToast?.("请输入要保存的模型 API Key。", "warning");
      return;
    }
    setSecretSaving(true);
    try {
      const updated = await api.adminUpdateRuntimeSecret(clean);
      setRuntime(updated);
      setSecretInput("");
      onToast?.("模型密钥已保存至本机隔离文件并立即生效（不入库、不会随 Git 提交）。", "success");
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      setSecretSaving(false);
    }
  };

  const handleClearSecret = async () => {
    setSecretClearing(true);
    try {
      const updated = await api.adminClearRuntimeSecret();
      setRuntime(updated);
      setSecretInput("");
      onToast?.(
        updated.key_configured
          ? `已清除运营后台密钥，当前回退使用${updated.api_key_source_label}。`
          : "已清除运营后台模型密钥。",
        "success"
      );
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      setSecretClearing(false);
    }
  };

  const handleTestConnectivity = async () => {
    setTestingConn(true);
    try {
      const res = await api.adminTestRuntime();
      setConnReport(res);
      onToast?.(res.ok ? "全部运行项连通自检通过。" : "自检完成，存在未通过项，请查看明细。", res.ok ? "success" : "warning");
      await loadAll();
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      setTestingConn(false);
    }
  };

  const handleInstallOffice = async () => {
    setOfficeInstalling(true);
    try {
      const res = await api.adminInstallOffice();
      onToast?.(res?.ready ? "本地 Office 离线引擎已就绪。" : res?.message || "本地 Office 引擎初始化完成。", res?.ready ? "success" : "warning");
      onDataChanged?.();
      await loadAll();
    } catch (e) {
      onToast?.(e.message, "error");
    } finally {
      setOfficeInstalling(false);
    }
  };

  const viewerDemoAccount = useMemo(
    () => accounts.find((a) => a.account_id === "acc_hf_lead_viewer") || accounts.find((a) => a.role_id === "hospital_viewer"),
    [accounts]
  );

  const navItems = useMemo(
    () => [
      { key: "overview", label: "运营概览", icon: <DashboardOutlined /> },
      ...(canManageAccounts ? [{ key: "access", label: "账号与权限", icon: <TeamOutlined /> }] : []),
      ...(canManageSkills ? [{ key: "skills", label: "技能与模型", icon: <AppstoreOutlined /> }] : []),
      ...(canViewAudit
        ? [
            {
              key: "audit",
              label: "审计留痕",
              icon: <AuditOutlined />,
              badge: overview?.kpi?.audit_blocked || 0,
              urgent: (overview?.kpi?.audit_blocked || 0) > 0,
            },
          ]
        : []),
    ],
    [canManageAccounts, canManageSkills, canViewAudit, overview]
  );

  const pageTitleText = useMemo(() => {
    if (activeNav === "access") return "账号与权限";
    if (activeNav === "skills") return "技能与模型";
    if (activeNav === "audit") return "安全审计与操作留痕";
    return "平台运营概览";
  }, [activeNav]);

  const subTabsNode = useMemo(() => {
    if (activeNav === "access") {
      return (
        <div className="wb-header-tabs" role="tablist" aria-label="账号与权限页签">
          {[
            { key: "accounts", label: "账号管理" },
            { key: "roles", label: "角色权限矩阵" },
            { key: "orgs", label: "机构三源映射" },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={accessTab === tab.key}
              className={`wb-header-tab ${accessTab === tab.key ? "is-active" : ""}`}
              onClick={() => setAccessTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      );
    }
    if (activeNav === "skills") {
      return (
        <div className="wb-header-tabs" role="tablist" aria-label="技能与模型页签">
          {[
            { key: "catalog", label: "药事技能管理" },
            { key: "runtime", label: "模型与密钥配置" },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={skillsTab === tab.key}
              className={`wb-header-tab ${skillsTab === tab.key ? "is-active" : ""}`}
              onClick={() => setSkillsTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      );
    }
    return null;
  }, [activeNav, accessTab, skillsTab]);

  const kpi = overview?.kpi;
  const rt = runtime || overview?.runtime;

  if (!adminAuthed) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          background: token.colorBgLayout,
          color: token.colorText,
        }}
      >
        <Flex
          justify="space-between"
          align="center"
          style={{
            padding: "14px 24px",
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
            background: token.colorBgContainer,
          }}
        >
          <Flex align="center" gap={10}>
            <img
              src="/icons/agent-icon.png"
              alt="数智药政智能体"
              width={26}
              height={26}
              style={{ display: "block", borderRadius: 6 }}
            />
            <Text strong style={{ fontSize: 15 }}>
              {serviceMode === "agent" ? "数智药政智能体" : "湖北省药事工作台"} · 运营后台
            </Text>
          </Flex>
          <Space size={8}>
            <Button
              size="small"
              icon={<ArrowLeftOutlined />}
              onClick={() => onSwitchOrganization?.("commission", "hubei")}
            >
              返回省级工作台
            </Button>
            <Tooltip title={isDark ? "切换浅色模式" : "切换深色模式"}>
              <Button size="small" icon={isDark ? <SunOutlined /> : <MoonOutlined />} onClick={onToggleTheme} />
            </Tooltip>
          </Space>
        </Flex>

        <Flex flex={1} align="center" justify="center" style={{ padding: 24 }}>
          <Card
            style={{
              width: "100%",
              maxWidth: 400,
              borderRadius: 12,
              boxShadow: isDark ? "0 12px 32px rgba(0, 0, 0, 0.42)" : "0 10px 30px rgba(15, 23, 42, 0.08)",
            }}
            styles={{ body: { padding: "28px 28px 24px" } }}
          >
            <Flex vertical align="center" gap={10} style={{ marginBottom: 22 }}>
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: isDark ? "rgba(59, 130, 246, 0.16)" : "rgba(22, 119, 255, 0.1)",
                  color: token.colorPrimary,
                  fontSize: 20,
                }}
              >
                <LockOutlined />
              </div>
              <Title level={4} style={{ margin: 0 }}>
                运营后台登录
              </Title>
            </Flex>

            {loginError && (
              <Alert
                type="error"
                showIcon
                message={loginError}
                style={{ marginBottom: 16 }}
              />
            )}

            <Form
              form={loginForm}
              layout="vertical"
              onFinish={handleAdminLogin}
              requiredMark={false}
              autoComplete="on"
            >
              <Form.Item
                name="username"
                label="管理员账号"
                rules={[{ required: true, message: "请输入管理员账号" }]}
              >
                <Input
                  prefix={<UserOutlined style={{ color: token.colorTextTertiary }} />}
                  placeholder="请输入管理员账号"
                  autoComplete="username"
                  size="large"
                  autoFocus
                />
              </Form.Item>

              <Form.Item
                name="password"
                label="登录密码"
                rules={[{ required: true, message: "请输入登录密码" }]}
              >
                <Input.Password
                  prefix={<LockOutlined style={{ color: token.colorTextTertiary }} />}
                  placeholder="请输入登录密码"
                  autoComplete="current-password"
                  size="large"
                />
              </Form.Item>

              <Form.Item style={{ marginBottom: 8, marginTop: 20 }}>
                <Button
                  type="primary"
                  htmlType="submit"
                  size="large"
                  block
                  loading={loginSubmitting}
                >
                  登录运营后台
                </Button>
              </Form.Item>
            </Form>
          </Card>
        </Flex>
      </div>
    );
  }

  return (
    <AdminLayout
      portal="admin"
      serviceMode={serviceMode}
      peerUrls={peerUrls}
      brandTitle={serviceMode === "agent" ? "数智药政智能体" : "湖北省药事工作台"}
      actorLabel={adminUsername ? `运营后台 · ${adminUsername}` : "平台运营后台"}
      orgs={orgs}
      activeScopeKey="hubei"
      navItems={navItems}
      activeNav={activeNav}
      onSelectNav={setActiveNav}
      onGoHome={() => setActiveNav("overview")}
      hideChatSidebar
      onSwitchPortal={onSwitchPortal}
      onSwitchOrganization={onSwitchOrganization}
      onResetDemo={onResetDemo}
      resetting={resetting}
      boot={boot}
      pageTitle={pageTitleText}
      titleExtra={subTabsNode}
      scrollResetKey={`${activeNav}:${accessTab}:${skillsTab}`}
      headerExtra={
        <Space size={8}>
          <Button className="wb-topbar-pill-btn" onClick={() => onSwitchOrganization?.("commission", "hubei")}>
            前往省级工作台
          </Button>
          {serviceMode !== "agent" && (
            <Button className="wb-topbar-pill-btn" onClick={() => onSwitchOrganization?.("hospital", "hf_lead")}>
              前往医院药师端
            </Button>
          )}
          <Button
            className="wb-topbar-pill-btn"
            icon={<LogoutOutlined />}
            loading={loggingOut}
            onClick={handleAdminLogout}
          >
            退出登录
          </Button>
        </Space>
      }
      isDark={isDark}
      onToggleTheme={onToggleTheme}
    >
      {/* 1. 运营概览 */}
      {activeNav === "overview" && (
        <Flex vertical gap={16}>
          <Row gutter={[14, 14]}>
            <Col xs={24} sm={12} lg={6}>
              <Card
                size="small"
                className="dsh-kpi-card dsh-kpi-card--blue is-clickable"
                onClick={() => {
                  if (canManageAccounts) {
                    setActiveNav("access");
                    setAccessTab("accounts");
                  }
                }}
              >
                <Flex align="flex-start" justify="space-between" gap={10}>
                  <Statistic
                    title="启用账号"
                    value={kpi?.accounts_active ?? 0}
                    suffix={`/ ${kpi?.accounts_total ?? 0}`}
                  />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <TeamOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  覆盖 {kpi?.roles_total ?? 0} 类 RBAC 角色
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card
                size="small"
                className="dsh-kpi-card dsh-kpi-card--teal is-clickable"
                onClick={() => canManageSkills && setActiveNav("skills")}
              >
                <Flex align="flex-start" justify="space-between" gap={10}>
                  <Statistic
                    title="已上线药事技能"
                    value={kpi?.skills_enabled ?? 0}
                    suffix={`/ ${kpi?.skills_total ?? 0}`}
                  />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <AppstoreOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  绑定 {mcpTools.length || 5} 个只读 MCP 工具
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card
                size="small"
                className="dsh-kpi-card dsh-kpi-card--cyan is-clickable"
                onClick={() => {
                  if (canManageAccounts) {
                    setActiveNav("access");
                    setAccessTab("orgs");
                  }
                }}
              >
                <Flex align="flex-start" justify="space-between" gap={10}>
                  <Statistic
                    title="三源映射机构"
                    value={kpi?.orgs_total ?? 0}
                    suffix="家"
                  />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <ApiOutlined />
                  </span>
                </Flex>
                <div style={{ marginTop: 8, fontSize: 12, color: token.colorTextTertiary }}>
                  归属 {kpi?.ygt_total ?? 0} 个试点医共体
                </div>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card
                size="small"
                className={`dsh-kpi-card ${kpi?.audit_blocked > 0 ? "dsh-kpi-card--amber" : "dsh-kpi-card--blue"} is-clickable`}
                onClick={() => canViewAudit && setActiveNav("audit")}
              >
                <Flex align="flex-start" justify="space-between" gap={10}>
                  <Statistic
                    title="审计留痕"
                    value={kpi?.audit_total ?? 0}
                    suffix="条"
                  />
                  <span className="dsh-kpi-icon" aria-hidden="true">
                    <AuditOutlined />
                  </span>
                </Flex>
                <div
                  style={{
                    marginTop: 8,
                    fontSize: 12,
                    fontWeight: kpi?.audit_blocked > 0 ? 500 : 400,
                    color: kpi?.audit_blocked > 0 ? token.colorWarning : token.colorTextTertiary,
                  }}
                >
                  含越权 / 停用拦截 {kpi?.audit_blocked ?? 0} 次
                </div>
              </Card>
            </Col>
          </Row>

          {/* 全链路演示快捷入口 */}
          <Card
            size="small"
            title="全链路治理演示快捷通道"
            extra={
              <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={loadAll}>
                刷新状态
              </Button>
            }
          >
            <Row gutter={[12, 12]}>
              <Col xs={24} md={8}>
                <Card
                  size="small"
                  className="dsh-step-card"
                  style={{ background: token.colorFillAlter }}
                  styles={{ body: { display: "flex", flexDirection: "column", justifyContent: "space-between", height: "100%", gap: 12 } }}
                >
                  <div>
                    <Tag variant="filled" style={{ marginBottom: 8 }}>步骤 1 · 权限隔离</Tag>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>模拟只读账号进入医院端</div>
                    <Text type="secondary" style={{ fontSize: 12.5 }}>
                      以「院内只读观察员」登录鹤峰中心医院，验证缺药审批和智能体问数被自动拦截并写入审计日志。
                    </Text>
                  </div>
                  <Button
                    type="primary"
                    ghost
                    size="small"
                    icon={<LoginOutlined />}
                    disabled={!viewerDemoAccount}
                    onClick={() => viewerDemoAccount && onSimulateAccount?.(viewerDemoAccount)}
                  >
                    以只读观察员体验医院端
                  </Button>
                </Card>
              </Col>

              <Col xs={24} md={8}>
                <Card
                  size="small"
                  className="dsh-step-card"
                  style={{ background: token.colorFillAlter }}
                  styles={{ body: { display: "flex", flexDirection: "column", justifyContent: "space-between", height: "100%", gap: 12 } }}
                >
                  <div>
                    <Tag variant="filled" style={{ marginBottom: 8 }}>步骤 2 · 技能热更新</Tag>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>启停或新建药事智能体技能</div>
                    <Text type="secondary" style={{ fontSize: 12.5 }}>
                      关闭某个技能、限制适用端或新建自定义技能，切回省级/医院对话栏即可看到技能菜单同步变化。
                    </Text>
                  </div>
                  <Button
                    size="small"
                    icon={<AppstoreOutlined />}
                    onClick={() => {
                      setActiveNav("skills");
                      setSkillsTab("catalog");
                    }}
                  >
                    打开技能管理
                  </Button>
                </Card>
              </Col>

              <Col xs={24} md={8}>
                <Card
                  size="small"
                  className="dsh-step-card"
                  style={{ background: token.colorFillAlter }}
                  styles={{ body: { display: "flex", flexDirection: "column", justifyContent: "space-between", height: "100%", gap: 12 } }}
                >
                  <div>
                    <Tag variant="filled" style={{ marginBottom: 8 }}>步骤 3 · 合规审计</Tag>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>核查操作与拦截留痕</div>
                    <Text type="secondary" style={{ fontSize: 12.5 }}>
                      所有账号变更、技能发布、缺药审批、越权拦截与智能体工具调用轨迹均实时落库留存。
                    </Text>
                  </div>
                  <Button
                    size="small"
                    icon={<AuditOutlined />}
                    onClick={() => setActiveNav("audit")}
                  >
                    查看审计留痕
                  </Button>
                </Card>
              </Col>
            </Row>
          </Card>

          <Row gutter={[16, 16]}>
            <Col xs={24} lg={10}>
              <Card
                size="small"
                title="算力与合规红线状态"
                extra={
                  canManageSkills && (
                    <Button
                      type="link"
                      size="small"
                      onClick={() => {
                        setActiveNav("skills");
                        setSkillsTab("runtime");
                      }}
                    >
                      模型与密钥
                    </Button>
                  )
                }
              >
                <Descriptions column={1} size="small" bordered>
                  <Descriptions.Item label="当前推理模型">
                    <Tag color="blue">{rt?.model || "deepseek-flash"}</Tag>
                  </Descriptions.Item>
                  <Descriptions.Item label="算力部署模式">
                    {rt?.deployment_mode || "—"}
                  </Descriptions.Item>
                  <Descriptions.Item label="模型 API Key">
                    <Flex align="center" justify="space-between" wrap="wrap" gap={6}>
                      <Space size={6} wrap>
                        <Tag color={rt?.key_configured ? "success" : "warning"} style={{ margin: 0 }}>
                          {rt?.key_configured ? `已配置（${rt.api_key_masked}）` : "未配置"}
                        </Tag>
                        {rt?.api_key_source && rt.api_key_source !== "none" && (
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {rt.api_key_source === "admin_local"
                              ? "运营后台本机"
                              : rt.api_key_source === "env_var"
                                ? "环境变量"
                                : "本机 .env"}
                          </Text>
                        )}
                      </Space>
                      {canManageSkills && (
                        <Button
                          type="link"
                          size="small"
                          icon={<KeyOutlined />}
                          style={{ padding: 0, height: "auto" }}
                          onClick={openSecretConfig}
                        >
                          {rt?.key_configured ? "配置密钥" : "立即配置"}
                        </Button>
                      )}
                    </Flex>
                  </Descriptions.Item>
                  <Descriptions.Item label="月报数字白名单">
                    <Tag color={rt?.number_whitelist_enabled ? "success" : "default"}>
                      {rt?.number_whitelist_enabled ? "已开启防幻觉拦截" : "已关闭"}
                    </Tag>
                  </Descriptions.Item>
                  <Descriptions.Item label="患者身份脱敏">
                    <Space size={4}>
                      <LockOutlined style={{ color: token.colorSuccess }} />
                      <span>SHA-256 单向脱敏（强制锁定）</span>
                    </Space>
                  </Descriptions.Item>
                  <Descriptions.Item label="沙箱写库保护">
                    <Space size={4}>
                      <SafetyCertificateOutlined style={{ color: token.colorSuccess }} />
                      <span>只读 MCP 工具隔离（强制锁定）</span>
                    </Space>
                  </Descriptions.Item>
                </Descriptions>
              </Card>
            </Col>

            <Col xs={24} lg={14}>
              <Card
                size="small"
                title="最近安全审计动态"
                extra={
                  canViewAudit && (
                    <Button type="link" size="small" onClick={() => setActiveNav("audit")}>
                      全部留痕
                    </Button>
                  )
                }
              >
                <Table
                  size="small"
                  rowKey="id"
                  pagination={false}
                  dataSource={overview?.recent_audits || []}
                  columns={[
                    {
                      title: "时间",
                      dataIndex: "created_at",
                      width: 145,
                      render: (v) => <span className="tabular-nums" style={{ fontSize: 12 }}>{formatTime(v)}</span>,
                    },
                    {
                      title: "操作人",
                      dataIndex: "actor_name",
                      ellipsis: true,
                    },
                    {
                      title: "动作",
                      dataIndex: "action",
                      width: 130,
                      ellipsis: true,
                    },
                    {
                      title: "对象",
                      dataIndex: "target",
                      ellipsis: true,
                    },
                    {
                      title: "结果",
                      dataIndex: "result",
                      width: 78,
                      render: (r) => {
                        const info = RESULT_TAG[r] || { color: "default", text: r };
                        return <Tag color={info.color}>{info.text}</Tag>;
                      },
                    },
                  ]}
                />
              </Card>
            </Col>
          </Row>
        </Flex>
      )}

      {/* 2. 账号与权限 */}
      {activeNav === "access" && accessTab === "accounts" && (
        <Flex vertical gap={14}>
          <Card size="small">
            <Flex justify="space-between" align="center" wrap="wrap" gap={10}>
              <Space wrap size={8}>
                <Input
                  allowClear
                  prefix={<SearchOutlined />}
                  placeholder="搜索账号、姓名或机构"
                  style={{ width: 220 }}
                  value={accQuery}
                  onChange={(e) => setAccQuery(e.target.value)}
                />
                <Select
                  allowClear
                  placeholder="全部角色"
                  style={{ width: 165 }}
                  value={accRoleFilter || undefined}
                  onChange={(v) => setAccRoleFilter(v || "")}
                  options={roles.map((r) => ({ value: r.role_id, label: r.role_name }))}
                />
                <Select
                  allowClear
                  placeholder="全部状态"
                  style={{ width: 120 }}
                  value={accStatusFilter || undefined}
                  onChange={(v) => setAccStatusFilter(v || "")}
                  options={[
                    { value: "active", label: "已启用" },
                    { value: "disabled", label: "已停用" },
                  ]}
                />
              </Space>
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreateAccount}>
                新建账号
              </Button>
            </Flex>
          </Card>

          <Card size="small">
            <Table
              size="small"
              rowKey="account_id"
              loading={loading}
              dataSource={filteredAccounts}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
              columns={[
                {
                  title: "姓名 / 登录名",
                  dataIndex: "display_name",
                  render: (text, row) => (
                    <div>
                      <div style={{ fontWeight: 600 }}>{text}</div>
                      <Text type="secondary" style={{ fontSize: 12 }}>{row.username}</Text>
                    </div>
                  ),
                },
                {
                  title: "角色",
                  dataIndex: "role_name",
                  width: 155,
                  render: (val, row) => (
                    <Space orientation="vertical" size={2}>
                      <Tag color={row.role_id === "platform_admin" ? "blue" : row.role_id === "hospital_viewer" ? "orange" : "default"}>
                        {val}
                      </Tag>
                      <Text type="secondary" style={{ fontSize: 11.5 }}>
                        {PORTAL_LABELS[row.portal_type] || row.portal_type}
                      </Text>
                    </Space>
                  ),
                },
                {
                  title: "数据权限范围",
                  dataIndex: "org_label",
                  render: (val, row) => (
                    <div>
                      <div>{val}</div>
                      <Text type="secondary" style={{ fontSize: 11.5 }}>{row.scope_id}</Text>
                    </div>
                  ),
                },
                {
                  title: "状态",
                  dataIndex: "status",
                  width: 96,
                  render: (st, row) => (
                    <Switch
                      size="small"
                      checked={st === "active"}
                      checkedChildren="启用"
                      unCheckedChildren="停用"
                      onChange={(checked) => handleToggleAccountStatus(row, checked)}
                    />
                  ),
                },
                {
                  title: "最近活跃",
                  dataIndex: "last_login_at",
                  width: 150,
                  render: (v) => <span className="tabular-nums" style={{ fontSize: 12 }}>{formatTime(v)}</span>,
                },
                {
                  title: "操作",
                  key: "actions",
                  width: 210,
                  render: (_, row) => (
                    <Space size={4}>
                      <Tooltip title={row.status === "active" ? "以此账号身份直接进入对应工作台验证权限" : "已停用账号，点击可验证登录拦截"}>
                        <Button
                          size="small"
                          type="link"
                          icon={<LoginOutlined />}
                          onClick={() => onSimulateAccount?.(row)}
                        >
                          模拟进入
                        </Button>
                      </Tooltip>
                      <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEditAccount(row)}>
                        编辑
                      </Button>
                      {!row.is_builtin && (
                        <Popconfirm title="确认删除该自定义账号？" onConfirm={() => handleDeleteAccount(row)}>
                          <Button size="small" type="link" danger icon={<DeleteOutlined />} />
                        </Popconfirm>
                      )}
                    </Space>
                  ),
                },
              ]}
            />
          </Card>
        </Flex>
      )}

      {activeNav === "access" && accessTab === "roles" && (
        <Flex vertical gap={14}>
          {roles.map((role) => {
            const currentPerms = roleDrafts[role.role_id] || [];
            const dirty =
              JSON.stringify([...currentPerms].sort()) !== JSON.stringify([...(role.permissions || [])].sort());
            const isSuper = role.role_id === "platform_admin";
            return (
              <Card
                key={role.role_id}
                size="small"
                title={
                  <Space size={8}>
                    <span>{role.role_name}</span>
                    <Tag>{PORTAL_LABELS[role.portal_type] || role.portal_type}</Tag>
                    <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                      已绑定 {role.account_count} 个账号
                    </Text>
                  </Space>
                }
                extra={
                  <Button
                    type="primary"
                    size="small"
                    disabled={!dirty}
                    loading={savingRoleId === role.role_id}
                    onClick={() => handleSaveRole(role)}
                  >
                    保存权限
                  </Button>
                }
              >
                <Paragraph type="secondary" style={{ fontSize: 12.5, marginBottom: 12 }}>
                  {role.description}
                </Paragraph>
                <Checkbox.Group
                  value={currentPerms}
                  onChange={(vals) => setRoleDrafts((prev) => ({ ...prev, [role.role_id]: vals }))}
                  style={{ width: "100%" }}
                >
                  <Row gutter={[12, 10]}>
                    {permissionCatalog.map((perm) => {
                      const locked =
                        isSuper && ["manage_accounts", "manage_skills", "view_audit_log"].includes(perm.key);
                      return (
                        <Col xs={24} sm={12} lg={8} key={perm.key}>
                          <div
                            style={{
                              padding: "8px 10px",
                              borderRadius: 8,
                              border: `1px solid ${token.colorBorderSecondary}`,
                              background: currentPerms.includes(perm.key)
                                ? token.colorFillAlter
                                : "transparent",
                            }}
                          >
                            <Checkbox value={perm.key} disabled={locked}>
                              <span style={{ fontWeight: 500 }}>{perm.label}</span>
                            </Checkbox>
                            <div style={{ fontSize: 11.5, color: token.colorTextTertiary, paddingLeft: 24, marginTop: 2 }}>
                              {perm.description}
                            </div>
                          </div>
                        </Col>
                      );
                    })}
                  </Row>
                </Checkbox.Group>
              </Card>
            );
          })}
        </Flex>
      )}

      {activeNav === "access" && accessTab === "orgs" && (
        <Card size="small">
          <Table
            size="small"
            rowKey="std_org_id"
            loading={loading}
            dataSource={orgRows}
            pagination={false}
            columns={[
              {
                title: "医疗机构",
                dataIndex: "dept_name",
                render: (val, row) => (
                  <div>
                    <Space size={6}>
                      <span style={{ fontWeight: 600 }}>{val}</span>
                      <Tag>{row.hosp_level}</Tag>
                      {row.is_ld_org === "1" && <Tag color="blue">牵头院</Tag>}
                    </Space>
                    <div style={{ fontSize: 12, color: token.colorTextTertiary }}>{row.ygt_name}</div>
                  </div>
                ),
              },
              {
                title: "云药房 dept_id",
                dataIndex: "dept_id",
                render: (v) => <code style={{ fontSize: 12 }}>{v}</code>,
              },
              {
                title: "审方中心 lic_no",
                dataIndex: "lic_no",
                render: (v) => <code style={{ fontSize: 12 }}>{v}</code>,
              },
              {
                title: "AI 药师院区 ID",
                dataIndex: "qany_hospital_id",
                render: (v) => <code style={{ fontSize: 12 }}>{v || "—"}</code>,
              },
              {
                title: "启用账号 / 库存条数",
                key: "stats",
                render: (_, row) => (
                  <span className="tabular-nums">
                    {row.active_accounts} 人 · {row.inventory_rows} 品规
                  </span>
                ),
              },
              {
                title: "联络药师",
                key: "contact",
                render: (_, row) => (
                  <div>
                    <div>{row.leader || "—"}</div>
                    <Text type="secondary" style={{ fontSize: 12 }}>{row.phone || "—"}</Text>
                  </div>
                ),
              },
              {
                title: "同步状态",
                dataIndex: "status",
                width: 90,
                render: (st) =>
                  st === "0" ? <Badge status="success" text="正常" /> : <Badge status="warning" text="暂停" />,
              },
              {
                title: "操作",
                key: "op",
                width: 72,
                render: (_, row) => (
                  <Button size="small" type="link" onClick={() => openEditOrg(row)}>
                    编辑
                  </Button>
                ),
              },
            ]}
          />
        </Card>
      )}

      {/* 3. 技能与模型 */}
      {activeNav === "skills" && skillsTab === "catalog" && (
        <Flex vertical gap={14}>
          <Card size="small">
            <Flex justify="space-between" align="center" wrap="wrap" gap={10}>
              <Space size={10}>
                <Text strong>已纳管 {skills.length} 个药事技能</Text>
                <Tag color="success">启用 {skills.filter((s) => s.enabled).length}</Tag>
                <Tag>停用 {skills.filter((s) => !s.enabled).length}</Tag>
              </Space>
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreateSkill}>
                新建自定义技能
              </Button>
            </Flex>
          </Card>

          <Row gutter={[14, 14]}>
            {skills.map((sk) => (
              <Col xs={24} lg={12} key={sk.skill_id}>
                <Card
                  size="small"
                  style={{
                    height: "100%",
                    opacity: sk.enabled ? 1 : 0.72,
                  }}
                  title={
                    <Space size={8} wrap>
                      <span>{sk.name}</span>
                      <code style={{ fontSize: 12, color: token.colorTextTertiary }}>/{sk.skill_id}</code>
                      <Tag color={sk.category === "report" ? "purple" : "blue"}>
                        {sk.category === "report" ? "月报技能" : "对话技能"}
                      </Tag>
                      <Tag>{sk.version}</Tag>
                    </Space>
                  }
                  extra={
                    <Switch
                      size="small"
                      checked={sk.enabled}
                      checkedChildren="启用"
                      unCheckedChildren="停用"
                      onChange={(checked) => handleToggleSkill(sk, checked)}
                    />
                  }
                  actions={[
                    <Button key="edit" type="text" size="small" icon={<EditOutlined />} onClick={() => openEditSkill(sk)}>
                      编辑规范与工具
                    </Button>,
                    sk.is_builtin ? (
                      <Popconfirm
                        key="reset"
                        title={`恢复「${sk.name}」为预置默认？`}
                        onConfirm={() => handleResetSkill(sk)}
                      >
                        <Button type="text" size="small" icon={<UndoOutlined />}>
                          恢复默认
                        </Button>
                      </Popconfirm>
                    ) : (
                      <Popconfirm
                        key="del"
                        title={`确认删除自定义技能「${sk.name}」？`}
                        onConfirm={() => handleDeleteSkill(sk)}
                      >
                        <Button type="text" size="small" danger icon={<DeleteOutlined />}>
                          删除技能
                        </Button>
                      </Popconfirm>
                    ),
                  ]}
                >
                  <Flex vertical gap={10}>
                    <Text type="secondary" style={{ fontSize: 13 }}>
                      {sk.description || "无简介"}
                    </Text>

                    <Flex align="center" gap={6} wrap="wrap">
                      <Text type="secondary" style={{ fontSize: 12 }}>开放端：</Text>
                      {sk.allowed_portals.map((p) => (
                        <Tag key={p} style={{ margin: 0 }}>{PORTAL_LABELS[p] || p}</Tag>
                      ))}
                    </Flex>

                    <Flex align="center" gap={6} wrap="wrap">
                      <Text type="secondary" style={{ fontSize: 12 }}>只读工具：</Text>
                      {sk.allowed_tools.map((t) => (
                        <Tag key={t} color="cyan" style={{ margin: 0, fontSize: 11.5 }}>
                          {t}
                        </Tag>
                      ))}
                    </Flex>

                    <Text type="secondary" style={{ fontSize: 11.5 }}>
                      最近维护：{sk.updated_by} · {formatTime(sk.updated_at)}
                    </Text>
                  </Flex>
                </Card>
              </Col>
            ))}
          </Row>
        </Flex>
      )}

      {activeNav === "skills" && skillsTab === "runtime" && (
        <Row gutter={[16, 16]}>
          <Col xs={24} lg={14}>
            <Flex vertical gap={16}>
              <Card
                size="small"
                title={
                  <Space size={6}>
                    <KeyOutlined />
                    <span>模型密钥配置</span>
                  </Space>
                }
                extra={
                  <Tag color={rt?.key_configured ? "success" : "warning"} style={{ margin: 0 }}>
                    {rt?.key_configured ? `已配置 · ${rt.api_key_masked}` : "未配置"}
                  </Tag>
                }
              >
                <Flex vertical gap={12}>
                  <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
                    <Text type="secondary" style={{ fontSize: 12.5 }}>
                      当前来源：<Text strong style={{ fontSize: 12.5 }}>{rt?.api_key_source_label || "未配置"}</Text>
                    </Text>
                    {rt?.has_local_secret && rt?.local_secret_updated_at && (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        最近保存：{rt.local_secret_updated_by || "运营管理员"} · {formatTime(rt.local_secret_updated_at)}
                      </Text>
                    )}
                  </Flex>

                  <Flex gap={8} wrap="wrap">
                    <Input.Password
                      ref={secretInputRef}
                      value={secretInput}
                      onChange={(e) => setSecretInput(e.target.value)}
                      onPressEnter={handleSaveSecret}
                      autoComplete="new-password"
                      allowClear
                      aria-label="模型 API Key"
                      placeholder={
                        rt?.key_configured
                          ? "输入新的模型 API Key 以覆盖当前配置（不回显旧密钥）"
                          : "粘贴 DeepSeek 或省内兼容推理服务的 API Key"
                      }
                      style={{ flex: "1 1 280px" }}
                    />
                    <Button
                      type="primary"
                      icon={<KeyOutlined />}
                      loading={secretSaving}
                      disabled={!secretInput.trim()}
                      onClick={handleSaveSecret}
                    >
                      保存密钥
                    </Button>
                    {rt?.has_local_secret && (
                      <Popconfirm
                        title="确认清除运营后台保存的模型密钥？"
                        description={
                          rt?.has_env_fallback
                            ? `清除后将删除后台密钥，并回退使用${rt.env_fallback_source_label}。`
                            : "清除后智能体问数与动态月报将暂停，直到重新配置密钥。"
                        }
                        okText="确认清除"
                        cancelText="取消"
                        onConfirm={handleClearSecret}
                      >
                        <Button danger loading={secretClearing}>
                          清除后台密钥
                        </Button>
                      </Popconfirm>
                    )}
                  </Flex>

                  <Text type="secondary" style={{ fontSize: 12 }}>
                    <LockOutlined style={{ marginRight: 5, color: token.colorSuccess }} />
                    仅写入本机 <code>.local/llm_secrets.json</code>（权限 0600），不落数据库；已加入 <code>.gitignore</code> 与 Git 提交/推送防泄露检查，不会推送到远程仓库。
                  </Text>
                </Flex>
              </Card>

              <Card
                size="small"
                title="模型推理端点与沙箱参数"
                extra={
                  <Space size={6}>
                    {(rt?.presets || []).map((preset) => (
                      <Button
                        key={preset.id}
                        size="small"
                        onClick={() =>
                          runtimeForm.setFieldsValue({
                            base_url: preset.base_url,
                            model: preset.model,
                          })
                        }
                      >
                        {preset.id === "deepseek-cloud" ? "DeepSeek 云端" : "省内本地算力示例"}
                      </Button>
                    ))}
                  </Space>
                }
              >
                <Form form={runtimeForm} layout="vertical" size="middle">
                  <Form.Item
                    label="推理端点 Base URL"
                    name="base_url"
                    rules={[{ required: true, message: "请输入推理端点 URL" }]}
                  >
                    <Input placeholder="https://api.deepseek.com/anthropic" />
                  </Form.Item>
                  <Row gutter={12}>
                    <Col xs={24} sm={10}>
                      <Form.Item
                        label="模型名称"
                        name="model"
                        rules={[{ required: true, message: "请输入模型标识" }]}
                      >
                        <Input placeholder="deepseek-flash" />
                      </Form.Item>
                    </Col>
                    <Col xs={24} sm={8}>
                      <Form.Item label="默认思考深度" tooltip="对应 DeepSeek SDK 的 reasoning_effort 参数" name="reasoning_effort">
                        <Select
                          options={
                            rt?.reasoning_effort_options || [
                              { value: "", label: "模型默认" },
                              { value: "off", label: "关闭思考" },
                              { value: "low", label: "轻度思考" },
                              { value: "high", label: "深度思考" },
                              { value: "max", label: "极致思考" },
                            ]
                          }
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} sm={6}>
                      <Form.Item
                        label="单次超时（秒）"
                        name="request_timeout_seconds"
                        rules={[{ required: true }]}
                      >
                        <InputNumber min={15} max={300} style={{ width: "100%" }} />
                      </Form.Item>
                    </Col>
                  </Row>
                  <Form.Item
                    label="月度报告数字白名单防幻觉核验"
                    name="number_whitelist_enabled"
                    valuePropName="checked"
                  >
                    <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                  </Form.Item>

                  <Space size={10}>
                    <Button type="primary" loading={runtimeSaving} onClick={handleSaveRuntime}>
                      保存并生效
                    </Button>
                    <Button icon={<ApiOutlined />} loading={testingConn} onClick={handleTestConnectivity}>
                      执行连通性自检
                    </Button>
                  </Space>
                </Form>

                {connReport && (
                  <div style={{ marginTop: 16 }}>
                    <Alert
                      type={connReport.ok ? "success" : "warning"}
                      showIcon
                      title={`自检时间：${formatTime(connReport.checked_at)}`}
                      description={
                        <Flex vertical gap={6} style={{ marginTop: 6 }}>
                          {connReport.checks.map((c) => (
                            <Flex key={c.item} align="center" gap={8}>
                              {c.ok ? (
                                <CheckCircleOutlined style={{ color: token.colorSuccess }} />
                              ) : (
                                <CloseCircleOutlined style={{ color: token.colorWarning }} />
                              )}
                              <Text strong style={{ fontSize: 12.5 }}>{c.item}：</Text>
                              <Text style={{ fontSize: 12.5 }}>{c.detail}</Text>
                            </Flex>
                          ))}
                        </Flex>
                      }
                    />
                  </div>
                )}
              </Card>
            </Flex>
          </Col>

          <Col xs={24} lg={10}>
            <Card size="small" title="安全合规基线">
              <Descriptions
                column={1}
                size="small"
                bordered
                styles={{ label: { width: 112, whiteSpace: "nowrap" } }}
              >
                <Descriptions.Item label="API Key 凭据">
                  <Space size={6} wrap>
                    <Tag color={rt?.key_configured ? "success" : "warning"}>
                      {rt?.key_configured ? rt.api_key_masked : "未配置"}
                    </Tag>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {rt?.api_key_source_label || "未配置"}
                    </Text>
                  </Space>
                </Descriptions.Item>
                <Descriptions.Item label="密钥防提交保护">
                  <Tag icon={<LockOutlined />} color="success">不入库 · 已忽略提交</Tag>
                </Descriptions.Item>
                <Descriptions.Item label="环境默认端点">
                  <code style={{ fontSize: 12 }}>{rt?.env_base_url || "—"}</code>
                </Descriptions.Item>
                <Descriptions.Item label="患者身份脱敏">
                  <Tag icon={<LockOutlined />} color="success">强制开启 · SHA-256</Tag>
                </Descriptions.Item>
                <Descriptions.Item label="沙箱写库隔离">
                  <Tag icon={<LockOutlined />} color="success">强制只读 MCP</Tag>
                </Descriptions.Item>
                <Descriptions.Item label="会话持久化">
                  <Tag color="blue">已开启 · SDK resume_session</Tag>
                </Descriptions.Item>
                <Descriptions.Item label="图片与附件输入">
                  <Tag color="blue">已开启 · 支持图片 / Word / Excel / PDF</Tag>
                </Descriptions.Item>
                <Descriptions.Item label="本地 Office 引擎">
                  <Flex align="center" justify="space-between" gap={8} wrap="wrap">
                    <Tag color={rt?.office?.ready ? "success" : "warning"} style={{ margin: 0 }}>
                      {rt?.office?.ready ? "已就绪 · PDF / 预览 / 公式重算" : "未初始化"}
                    </Tag>
                    <Button
                      size="small"
                      loading={officeInstalling}
                      onClick={handleInstallOffice}
                    >
                      {rt?.office?.ready ? "重新校验" : "初始化引擎"}
                    </Button>
                  </Flex>
                </Descriptions.Item>
                <Descriptions.Item label="最近变更">
                  {rt?.updated_by || "系统预置"} · {formatTime(rt?.updated_at)}
                </Descriptions.Item>
              </Descriptions>

              <div style={{ marginTop: 14 }}>
                <Text strong style={{ fontSize: 13 }}>已注册只读 MCP 工具清单</Text>
                <Flex vertical gap={8} style={{ marginTop: 8 }}>
                  {mcpTools.map((tool) => (
                    <div
                      key={tool.id}
                      style={{
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: `1px solid ${token.colorBorderSecondary}`,
                      }}
                    >
                      <Flex justify="space-between" align="center" gap={6}>
                        <code style={{ fontSize: 12, fontWeight: 600 }}>{tool.id}</code>
                        <Tag style={{ margin: 0, fontSize: 11 }}>{tool.access}</Tag>
                      </Flex>
                      <div style={{ fontSize: 12, color: token.colorTextSecondary, marginTop: 3 }}>
                        {tool.description}
                      </div>
                    </div>
                  ))}
                </Flex>
              </div>
            </Card>
          </Col>
        </Row>
      )}

      {/* 4. 审计留痕 */}
      {activeNav === "audit" && (
        <Flex vertical gap={14}>
          <Card size="small">
            <Flex justify="space-between" align="center" wrap="wrap" gap={10}>
              <Space wrap size={8}>
                <Input
                  allowClear
                  prefix={<SearchOutlined />}
                  placeholder="搜索操作人、动作、目标或详情"
                  style={{ width: 240 }}
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value)}
                />
                <Select
                  style={{ width: 140 }}
                  value={auditCategory}
                  onChange={setAuditCategory}
                  options={AUDIT_CATEGORIES}
                />
                <Select
                  style={{ width: 120 }}
                  value={auditResult}
                  onChange={setAuditResult}
                  options={[
                    { value: "", label: "全部结果" },
                    { value: "success", label: "成功" },
                    { value: "blocked", label: "已拦截" },
                    { value: "failed", label: "失败" },
                  ]}
                />
              </Space>
              <Button icon={<ReloadOutlined />} loading={loading} onClick={loadAll}>
                刷新日志
              </Button>
            </Flex>
          </Card>

          <Card size="small">
            <Table
              size="small"
              rowKey="id"
              loading={loading}
              dataSource={auditLogs}
              locale={{ emptyText: <Empty description="暂无符合条件的审计日志" /> }}
              pagination={{ pageSize: 15, showSizeChanger: false }}
              expandable={{
                expandedRowRender: (record) => (
                  <pre
                    style={{
                      margin: 0,
                      padding: "8px 12px",
                      borderRadius: 8,
                      fontSize: 12,
                      background: token.colorFillAlter,
                      overflowX: "auto",
                    }}
                  >
                    {JSON.stringify(record.detail || {}, null, 2)}
                  </pre>
                ),
              }}
              columns={[
                {
                  title: "时间",
                  dataIndex: "created_at",
                  width: 155,
                  render: (v) => <span className="tabular-nums" style={{ fontSize: 12 }}>{formatTime(v)}</span>,
                },
                {
                  title: "操作人 / 角色",
                  dataIndex: "actor_name",
                  width: 195,
                  render: (val, row) => (
                    <div>
                      <div style={{ fontWeight: 500 }}>{val}</div>
                      <Text type="secondary" style={{ fontSize: 11.5 }}>{row.actor_role}</Text>
                    </div>
                  ),
                },
                {
                  title: "分类",
                  dataIndex: "category",
                  width: 96,
                  render: (cat) => <Tag>{AUDIT_CATEGORY_MAP[cat] || cat}</Tag>,
                },
                {
                  title: "动作",
                  dataIndex: "action",
                  width: 145,
                },
                {
                  title: "目标对象",
                  dataIndex: "target",
                  ellipsis: true,
                },
                {
                  title: "范围",
                  dataIndex: "scope",
                  width: 90,
                  render: (v) => <code style={{ fontSize: 12 }}>{v}</code>,
                },
                {
                  title: "结果",
                  dataIndex: "result",
                  width: 82,
                  render: (r) => {
                    const info = RESULT_TAG[r] || { color: "default", text: r };
                    return <Tag color={info.color}>{info.text}</Tag>;
                  },
                },
              ]}
            />
          </Card>
        </Flex>
      )}

      {/* 账号新建/编辑弹窗 */}
      <Modal
        title={editingAcc ? `编辑账号 · ${editingAcc.username}` : "新建运营账号"}
        open={accModalOpen}
        onCancel={() => setAccModalOpen(false)}
        onOk={handleSaveAccount}
        confirmLoading={accSaving}
        okText="保存"
        destroyOnHidden
      >
        <Form form={accForm} layout="vertical" style={{ marginTop: 12 }}>
          {!editingAcc && (
            <Form.Item
              label="登录账号"
              name="username"
              rules={[
                { required: true, message: "请输入登录账号" },
                { pattern: /^[a-zA-Z0-9_.-]{3,32}$/, message: "3-32 位字母、数字或 ._-" },
              ]}
            >
              <Input placeholder="例如：hf.pharm.zhao" />
            </Form.Item>
          )}
          <Form.Item
            label="显示名称"
            name="display_name"
            rules={[{ required: true, message: "请输入姓名或岗位名称" }]}
          >
            <Input placeholder="例如：赵药师（鹤峰中心医院）" />
          </Form.Item>
          <Form.Item
            label="分配角色"
            name="role_id"
            rules={[{ required: true, message: "请选择角色" }]}
          >
            <Select options={roles.map((r) => ({ value: r.role_id, label: `${r.role_name}（${PORTAL_LABELS[r.portal_type]}）` }))} />
          </Form.Item>
          <Form.Item
            label="数据权限范围"
            name="scope_id"
            rules={[{ required: true, message: "请选择机构或监管范围" }]}
          >
            <Select options={scopeOptions} showSearch optionFilterProp="label" />
          </Form.Item>
          <Form.Item label="联系电话" name="phone">
            <Input placeholder="选填" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 机构对接维护弹窗 */}
      <Modal
        title={editingOrg ? `维护机构映射 · ${editingOrg.dept_name}` : "维护机构"}
        open={orgModalOpen}
        onCancel={() => setOrgModalOpen(false)}
        onOk={handleSaveOrg}
        confirmLoading={orgSaving}
        okText="保存"
        destroyOnHidden
      >
        <Form form={orgForm} layout="vertical" style={{ marginTop: 12 }}>
          <Form.Item label="院内联络药师 / 负责人" name="leader" rules={[{ required: true, message: "请填写负责人" }]}>
            <Input />
          </Form.Item>
          <Form.Item label="联系电话" name="phone">
            <Input />
          </Form.Item>
          <Form.Item label="数据同步状态" name="status">
            <Select
              options={[
                { value: "0", label: "正常同步" },
                { value: "1", label: "暂停同步" },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* 技能编辑 / 新建抽屉 */}
      <Drawer
        title={editingSkill ? `编辑技能 · ${editingSkill.name}` : "新建自定义药事技能"}
        open={skillDrawerOpen}
        onClose={() => setSkillDrawerOpen(false)}
        styles={{ wrapper: { width: 640 } }}
        extra={
          <Space>
            <Button onClick={() => setSkillDrawerOpen(false)}>取消</Button>
            <Button type="primary" loading={skillSaving} onClick={handleSaveSkill}>
              发布生效
            </Button>
          </Space>
        }
      >
        <Form form={skillForm} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item
                label="技能标识（/命令名）"
                name="skill_id"
                rules={[
                  { required: true, message: "请输入技能标识" },
                  { pattern: /^[a-z0-9][a-z0-9_-]{1,38}$/, message: "小写字母、数字、连字符或下划线" },
                ]}
              >
                <Input disabled={Boolean(editingSkill)} placeholder="例如：coldchain-audit" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="技能名称" name="name" rules={[{ required: true, message: "请输入技能名称" }]}>
                <Input placeholder="例如：冷链与临期专项核查" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={12}>
              <Form.Item label="技能类型" name="category">
                <Select
                  disabled={Boolean(editingSkill)}
                  options={[
                    { value: "chat", label: "对话技能（出现在对话栏技能菜单）" },
                    { value: "report", label: "月报技能（月度公文生成链路）" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="启用状态" name="enabled" valuePropName="checked">
                <Switch checkedChildren="已启用" unCheckedChildren="已停用" />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item label="技能简介" name="description">
            <Input placeholder="说明该技能解决什么药学问题" />
          </Form.Item>

          <Form.Item label="快捷引导问题" name="prompt_template">
            <Input.TextArea rows={2} placeholder="选中技能后默认展示的示例问题" />
          </Form.Item>

          <Form.Item
            label="开放工作台端"
            name="allowed_portals"
            rules={[{ required: true, message: "请至少选择一个适用端" }]}
          >
            <Checkbox.Group
              options={[
                { value: "commission", label: "省级 / 医共体端" },
                { value: "hospital", label: "医院药师端" },
              ]}
            />
          </Form.Item>

          <Form.Item
            label="授权只读 MCP 工具"
            name="allowed_tools"
            rules={[{ required: true, message: "请至少绑定 1 个只读药学工具" }]}
          >
            <Checkbox.Group style={{ width: "100%" }}>
              <Flex vertical gap={6}>
                {mcpTools.map((t) => (
                  <Checkbox key={t.id} value={t.id}>
                    <code style={{ fontSize: 12 }}>{t.id}</code> — {t.label}
                  </Checkbox>
                ))}
              </Flex>
            </Checkbox.Group>
          </Form.Item>

          <Form.Item label="必调核查工具（可选，未调用则拦截输出）" name="required_tool">
            <Select
              allowClear
              placeholder="不限定特定工具（仍要求至少调用 1 个只读工具）"
              options={mcpTools.map((t) => ({ value: t.id, label: `${t.id}（${t.label}）` }))}
            />
          </Form.Item>

          <Form.Item
            label="技能规范正文（SKILL.md，实时写入 DSH 沙箱）"
            name="instruction_md"
            rules={[{ required: true, message: "请填写技能规范正文" }]}
          >
            <Input.TextArea
              rows={9}
              style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5 }}
            />
          </Form.Item>
        </Form>
      </Drawer>
    </AdminLayout>
  );
}
