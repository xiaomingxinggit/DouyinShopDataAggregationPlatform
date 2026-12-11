# AGENTS.md

本文件适用于 DouyinShopDataAggregationPlatform。技能按当前任务加载，并遵循本项目的协作约定。规则与技能来源见 [AgentMD](https://github.com/xiaomingxinggit/AgentMD/tree/95cfb5e0b4c277522bce153f7d5e13c693da2fb9)。

- **回答方式**　默认用简明中文和 Markdown 表格，第一行数据给结论。简单问题一行即可。用户指定格式时，按其要求输出。
- **工作方式**　先确认目标、现状和完成条件，说明影响结果的假设。只有不同理解会实质改变交付时才提问。做满足需求的最小改动，保留用户已有工作，通过实际使用入口验证结果并如实报告。
- **遇到阻塞**　逻辑冲突或安全漏洞阻碍实现时，暂停受影响的改动，说明原因并给出可行替代方案。

## 技能与工作流按需使用

按当前任务选用下列入口。只在进入对应步骤时读取正文，再按正文指引查阅相关资料。

| 任务 | 技能入口 |
| --- | --- |
| 编写、审查、修复或重构代码 | [Karpathy 编程指南](.agents/skills/karpathy-guidelines/SKILL.md) |
| 设计、实现或验收界面 | [界面设计与 HIG 验收](.agents/skills/project-ui/SKILL.md) |
| 制作架构图、流程图、时序图或关系图等独立图解 | [图解生成](.agents/skills/diagram-design/SKILL.md) |
| 为新项目确定 Git 仓库边界，或恢复任务所需的上游技能 | [项目初始化与技能恢复](.agents/skills/project-setup/SKILL.md) |
| 交付变更摘要、比较方案或编写分步说明 | [交付排版](.agents/skills/project-delivery/SKILL.md) |
| 用户点名工作流，或任务匹配已登记的固定流程 | [工作流索引](workflows/README.md) |

新增能力时，将专业规则放在对应技能中，将跨步骤的任务编排放在工作流中。根规则只保留通用协作约定和必要入口；技术栈、视觉风格及运行环境由匹配的技能或工作流按任务确定。
