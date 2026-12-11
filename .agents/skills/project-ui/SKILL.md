---
name: project-ui
description: 设计、实现或验收油猴、独立 Web 与 Electron 的 React 界面。默认原生 HTML/CSS 控件，按任务加载平台适配、Apple 交互、Liquid Glass 材质和 HIG 验收规则。
---

# 项目界面开发

根据需求确定运行环境、目标视口和本次交付范围，再读取相应资料。技术选型集中在 [React 原生组件约定](references/react.md)，不在各设计技能中重复定义。

| 进入哪个步骤 | 按需读取 |
| --- | --- |
| 规划布局或制作原型 | [Apple HIG](../apple-hig-review/SKILL.md) 的项目约定与 Design improvement mode。按任务支持的设备和窗口尺寸规划；需要可操作原型时实现主要操作。 |
| 实现 React 组件与主题 | [React 原生组件](references/react.md)，确定语义控件、CSS 变量与依赖。 |
| 处理加载、校验或结果变化导致的控件位移 | [交互靶点漂移](references/interactive-layout-shift.md)，按场景选择布局并复验。 |
| 将界面注入油猴宿主 | [油猴适配](references/userscript.md)，处理挂载、样式与弹层隔离。 |
| 开发独立 Web 或 Electron | [Web 与桌面](references/web-desktop.md)，区分浏览器页面和桌面壳的职责。 |
| 实现手势、动效或操作反馈 | [Apple Design](../apple-design/SKILL.md)。拖动跟随指针，回弹可中断，并提供键盘或其他等价操作。 |
| 制作玻璃材质 | [材质接入](references/materials.md)，再按需要读取 Xenit 的材质与折射资料。 |
| 交付或审查界面 | [界面验收](references/acceptance.md)，按影响范围调用 HIG 并运行验证。 |

只加载当前步骤相关的资料。Web 任务不默认增加桌面壳；桌面任务不自动扩展移动端。
