# DSH A2UI Studio

**你的机器与应用，由 Agent 管理，由 A2UI Studio 记住。**

把机器和应用交给 DeepSeek Harness 中的 Agent 管理。你交代目标与需求，Agent 可以完成机器登记、应用调查、知识记录和专属界面生成；插件把这些成果留给下一次使用。

[English](README.md) · [下载 v0.3.6](https://github.com/zhaochengggg/dsh-a2ui-studio/releases/tag/v0.3.6) · [安装与维护](docs/setup.zh-CN.md) · [完整使用故事](docs/story.md)

## 1. 交代目标，Agent 完成纳管

> “把这台机器登记为队列服务器，看看任务队列放在哪里，帮我记下来。”

Agent 查重后调用 `machine_manage` 登记或更新档案。需要远程访问时，通过已有的安全访问配置提供连接信息；手动填表只是备用入口，不是使用前提。

![回看 Agent 登记结果并打开已保存的机器档案](docs/media/agent-register.gif)

*8 秒：从 Agent 已完成的登记结果，打开机器档案。*

## 2. 理解应用，留下专属工作界面

> “做一个只读面板，让我看到运行中、等待、完成、失败和并发占用。”

Agent 读取应用、记录用途与位置，再提出适合这个应用的卡片。你审阅执行定义后发布，插件保存说明、卡片版本和操作回执。

![查看已记录的应用知识与发布后的卡片](docs/media/agent-card.gif)

*8 秒：展开应用说明，回到卡片刷新状态。*

## 3. 平时直接用，需要时继续委托

打开机器就能使用已保存的面板。需要调查或调整时，点击 **@** 把机器带入对话，Agent 可以读取已有档案，不必每次重新交代环境。

![点击 @ 将机器引用到对话](docs/media/agent-mention.gif)

*7.5 秒：点击 @ 带入对话，没有提交新请求。*

*三段真实 DSH 短录屏，使用虚构的本地演示数据；回看已完成的结果，不冒充实时生成。[说明与静态图](docs/story.md)。* 插件保留 Agent 明确写入的知识，不是自动记住所有聊天。

另一个应用案例：[双 GPU 监控与功耗控制](docs/gpu-walkthrough.md)。同样的管理方式，可以留下完全不同的工作界面。

## 一个包里有什么

| 能力 | 用途 |
| --- | --- |
| 机器目录 | 持久化记录、多条 SSH 连接、默认路径、连接探测与 @ 引用 |
| 应用卡片 | 自动排版或自由设计，支持模型切换、服务启停、监控对比、参数联动与任务执行 |
| 持久化操作 | 卡片修订、发布审核、执行授权与操作回执 |
| UI 扩展 | 标准组件不够时，使用自定义卡片扩展 |
| 配套 skills | 教模型如何管理机器、编写卡片、开发扩展与验证真实界面 |

这是 **A2UI-inspired** 的实现：模型描述结构化界面，宿主负责渲染；并不宣称完整兼容 A2UI 协议。自定义扩展包含代码，需要单独审查，不能等同于纯声明式布局。

在 **设置 → 计算机 → 卡片生成模式** 手动选择，也可以从插件详情修改同一设置。默认「自动设计」由插件按业务意图生成界面；「自由设计」允许 Agent 编排目录组件。切换模式不重排已发布卡片，也不更改权限。切换推理模型需要应用提供真实的当前模型、候选和切换动作。[自动设计示例](apps/skills/app-cards-authoring/references/automatic.md)

自动设计 v2 覆盖 12 类场景，按业务优先级安排读数、告警、动态列表和可回读的设置，兼容已保存的 v1 卡片。从源码验收：安装 Playwright 和浏览器后运行 `npm run test:gallery -- <截图目录>`，按三种宽度和两套主题检查 [模拟场景](apps/tests/auto-cases.ts)。打开输出目录中的 `index.html` 交互预览，操作只记录到本地内存。

## 安装

原名 DSH Control Studio。安装包和插件标识暂时保留 `dsh-control-studio`，保证已有安装兼容；本次展示名称变更无需迁移数据或重新安装。

**当前为预发布版。** v0.3.6 支持 DSH 0.2（从 `0.2.1-alpha.1` 起）、0.3（从 `0.3.0-alpha.1` 起）和 0.4（从 `0.4.0-alpha.1` 起）。实测版本见[兼容测试矩阵](docs/compatibility.md)，另见 [Windows 安装与能力边界](docs/windows.md)。非 DeepSeek 官方插件。

编辑自动设计 v2 卡片前，请确保宿主和客户端都加载了 v0.3.6 插件。安装后重启 DSH，并彻底刷新网页或重启桌面应用。已有 v1 卡片和自由设计卡片无需迁移。

先下载并校验：

```sh
curl -fL -o dsh-control-studio-0.3.6.tgz \
  https://github.com/zhaochengggg/dsh-a2ui-studio/releases/download/v0.3.6/dsh-control-studio-0.3.6.tgz
curl -fL -o SHA256SUMS \
  https://github.com/zhaochengggg/dsh-a2ui-studio/releases/download/v0.3.6/SHA256SUMS
sha256sum -c SHA256SUMS
```

确认输出 `OK` 后，以运行 DSH 的用户安装：

```sh
dsh plugin --profile web add ./dsh-control-studio-0.3.6.tgz --allow-build=esbuild
dsh --profile web --dump-config
```

重启 DSH、刷新浏览器。`web` 按实际 profile 名称替换。只需这一个包，不需要旧的两个插件。推荐使用预构建包；`--allow-build=esbuild` 仅批准扩展构建器需要的依赖脚本。市场若显示 Git 来源，请先看[源码构建与授权](docs/setup.zh-CN.md#从-git-安装)。

## 第一次建议先做只读面板

已经安装 `dsh-machine-apps` 的用户，请先阅读[改名迁移说明](docs/migration.md)，不要同时启用两个包。

让 Agent 使用 `machine-management` 登记机器并记录连接，再用 `app-cards-authoring` 检查目标应用、提出只读卡片。已有机器可以直接 @ 到对话。确认数据来源和显示正确后，再添加操作按钮。

本地执行默认未授权；远程操作使用登记的 SSH 身份。打开卡片不会自动应用设置。安装插件也不会修改网络开放、代理、认证或 GPU 服务。目录白名单、数据路径、备份与升级见[安装与维护](docs/setup.zh-CN.md)。

想接入自己的应用？欢迎[提交 issue](https://github.com/zhaochengggg/dsh-a2ui-studio/issues)，说明 DSH 版本、想要的面板和脱敏后的错误信息。不要上传凭据或私有机器地址。
