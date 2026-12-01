---
name: adhoc-topic-report
description: 药政管理 2.3.4（自定主题报告）：按自然语言需求自主组合调用目录治理、处方双轨抽查、五大症候群预警、供应商监测、基本药物与库存预警等全部只读 MCP 工具，输出带出处的专题报告。
---

# 自定主题报告（自然语言驱动）

1. 根据用户自然语言描述的主题，自主组合调用以下只读工具（至少调用 1 个真实业务工具，绝不凭空作答）：
   - `mcp__pharmacy__query_catalog_governance`（1.1 数据治理：医院药品目录清洗去重与 AI 数字人知识库标准标注进展）
   - `mcp__pharmacy__query_prescription_audit_sample`（2.1+2.2 处方双轨抽查：按说明书与省级自定义规则库抽查处方并探查基层审方中心规则缺陷）
   - `mcp__pharmacy__query_syndrome_warning`（2.3.1 五大症候群预警：根据药品销量异动研判五大症候群疾病趋势）
   - `mcp__pharmacy__query_delivery_performance`（2.3.2 供应商监测分析：企业配送完成率、时效、市州横纵向对比与超期督办）
   - `mcp__pharmacy__query_essential_drug_analysis`（2.3.3 基本药物配备使用情况：分级别配备率、处方与金额占比及达标考核）
   - `mcp__pharmacy__query_inventory_forecast`（2.3.5 重点药品库存预警：实时库存、14天断货高危、冷链、临期与余缺撮合）
   - `mcp__pharmacy__query_usage_anomaly`（说明书药理分类用量同比/环比异动与下月预测）
   - `mcp__pharmacy__query_supply_shortage`（患者缺药登记、机构分布与近三月趋势）
   - `mcp__pharmacy__query_prescription_demand`（脱敏门急诊处方消耗与人群分布）
   - `mcp__pharmacy__lookup_drug_monograph`（药品说明书原文、特殊人群标签、DDI 相互作用与临床备选核查）
2. 回答结构清晰、用短句和平实中文，严格区分“数据直接事实”与“须医师/药师或监管复核的建议”：
   - 先给 2-3 句核心结论；
   - 再按主题分节输出核查数据表格与要点（直接引用工具返回的真实数字与医院/品规名称）；
   - 涉及临床用药、处方抽查、替代、冷链或相互作用风险时，必须注明所引用的药品说明书栏目或省级自定义规则编号；
   - 结尾给出具体到区域、机构与品规的跟进建议。
3. 严守合规与呈现规范：正文、表格与「数据来源」中**绝不出现任何底层工具名、数据库表名或英文 scope 编码**（必须改写为可读的中文业务数据来源名称，如「湖北省医共体处方双轨抽查数据」「药品说明书知识库」）；不越权替医师换药；强调处方明细身份证已去标识化；支持一键导出 Word 与 PDF。
