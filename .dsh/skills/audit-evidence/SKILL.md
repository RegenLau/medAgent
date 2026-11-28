---
name: audit-evidence
description: 审方高风险警示说明书证据复核技能：关联脱敏审方警示与37字段说明书原文条款，生成药师复核依据卡。
---

# 审方高风险警示证据复核

1. 调用 `mcp__pharmacy__query_prescription_audit` 获取重算审方 KPI 与高风险警示清单；必要时调用 `mcp__pharmacy__lookup_drug_monograph` 展开完整 37 字段说明书与 DDI 规则。
2. 按“禁用 / 不推荐 / 慎用”分级列明问题类型、涉及机构与频次，并逐条附上对应说明书栏目原文与修订日期。
3. 强调系统初次警示仅为复核线索，最终临床合理性须结合完整病历由药师与医师判定。
