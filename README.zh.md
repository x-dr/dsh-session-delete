# dsh-session-delete

[English](README.md) | 中文

为 DeepSeek Harness Web 侧栏添加「删除会话」。本分支的 `1.5.0` 面向 [DSH 0.3.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.1) 的默认 JSONL 存储。

本项目基于原仓库 [Jaylor-Wang/dsh-tool-session-delete](https://github.com/Jaylor-Wang/dsh-tool-session-delete) 的 v1.4.0 版本开发。[x-dr/dsh-session-delete](https://github.com/x-dr/dsh-session-delete) 将插件迁移到 TypeScript 和 TSX，并适配了 DSH 0.3 的会话菜单和存储接口。

**永久删除不经过回收站，无法撤销。** 操作范围是所选会话的独立日志目录、对应的投影缓存和工作区引用。插件不会清理其他会话的缓存、子会话的独立日志或项目文件。备份、外部索引和第三方扩展保留的数据不在清理范围内。

![侧栏会话菜单中的删除操作](docs/session-menu.png)

## 安装本分支

将本分支构建的安装包放到运行 DSH 的主机上，在安装包所在目录运行以下命令。如果已安装旧名称的插件，先将其停用，避免重复注册删除服务。

```bash
dsh plugin --profile web add "$PWD/dsh-session-delete-1.5.0.tgz"
dsh --profile web --dump-config | grep -B1 dsh-session-delete
```

配置中应当出现插件自带的 `cordis.patch.yml` 和 `dsh-session-delete`。重启当前 Web 服务并刷新浏览器。若由 systemd 托管，重启对应的服务即可。无需再启动第二个 `dsh web` 进程。

也可以在已经构建的项目根目录执行 `dsh plugin --profile web add "file:$PWD"`。插件通过 `dsh.bundle` 挂载，通常无需编辑用户配置。避免同时保留手写的重复注册项。

## 使用与限制

右击侧栏中的会话，或打开该行的 `…` 菜单，选择「删除会话」。确认前会读取日志大小、打开状态、运行中的轮次、子智能体、后台任务和提醒。信息加载失败时无法确认删除。旧版 Web 客户端缺少新版菜单服务时，插件会尝试使用原有的菜单插槽。

![会话删除确认框](docs/delete-confirm-dialog.png)

- 默认支持独立目录中的 `session.jsonl`、`session.vN.jsonl` 和对应的 `.zstd` 日志。优先使用宿主返回的实际文件位置。共享 SQLite 数据库和无法验证的路径会被拒绝。
- 确认后，插件通过宿主归档并停止工作，等待活动结束，刷新日志，释放活跃实例，再检查文件和可用的写锁。只有宿主支持的情况下才能检测其他进程的写入占用。
- 如果停止、刷新或获取写锁失败，插件会尽量恢复原先的归档与置顶状态。停止的任务、已移除的提醒无法自动恢复。
- 日志删除后，若缓存或工作区清理出现问题，弹窗会单独提示。请刷新页面并查看宿主日志。不要重复删除。
- 活跃实例的释放依赖 DSH 内部注册表接口。升级 DSH 后，建议先用临时会话验证，再处理重要记录。

## 开发

使用满足目标 DSH 版本要求的 Node.js。在仓库根目录执行以下命令。

```bash
npm ci
npm run typecheck
npm run check
npm pack
```

`npm run check` 先编译，再针对生成的 JavaScript 执行测试。`npm test` 可直接测试现有产物。测试使用临时目录和模拟宿主，完整 Web 联调还需在独立的 DSH 测试环境进行。

| 文件 | 作用 |
| --- | --- |
| `src/index.ts` | Typert RPC、活动检查、并发控制和工作区清理 |
| `src/artifacts.ts` | 校验日志路径、写锁、删除验证和缓存清理 |
| `src/client.tsx` | 菜单、确认弹窗、中英文文案 |
| `src/*.d.ts` | 浏览器、RPC 和宿主接口的最小类型声明 |
| `lib/*.js` | 随包交付的构建产物 |

修改 `src/` 后请重新构建，并同步提交 `lib/`。宿主以 ESM 加载服务，浏览器通过 `window.__ModuleLoader__` 加载普通脚本。React 和 DSH 模块由宿主提供，插件没有额外运行时依赖。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。

- 本分支修改部分 © 2026 x-dr
- 原始代码 © 2026 Jaylor-Wang
