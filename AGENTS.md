# AGENTS.md

本文件是 AI agents（以及人类协作者）在本仓库工作的首要指引。

## 项目概述

`saffron-plugin-telegram` 是 Saffron 的独立 Telegram 频道发布插件，不随桌面应用内置。它通过 Saffron 插件 API 运行，插件 id 为 `saffron.telegram`。

## 文件索引

| 路径 | 说明 | 何时必须读取 |
| --- | --- | --- |
| `AGENTS.md` | 本文件 | 任何任务开始前 |
| `README.md` | 安装、使用与开发命令 | 修改安装方式、用户使用步骤、依赖或开发流程时 |
| `docs/spec.md` | 插件行为契约、错误与测试要求 | 修改任何插件行为、机器人绑定、频道账号、发布或媒体上传逻辑前 |
| `saffron-plugin.json` | 插件清单 | 修改命令、发布目标或设置页贡献点时 |
| `src/main.ts` | 插件实现：机器人绑定、频道账号与发布流程 | 修改插件行为时 |
| `src/format.ts` | Markdown 到 Telegram 消息 / 媒体序列的转换 | 修改发布内容格式、长文拆分或图片顺序时 |
| `src/telegram.ts` | Telegram Bot API 请求、错误映射与令牌脱敏 | 修改 API 请求或错误处理时 |
| `src/messages.ts` | 插件中文文案 | 修改用户可见文案时 |
| `src/format.test.ts` | 内容转换单元测试 | 修改内容格式或测试时 |
| `src/telegram.test.ts` | 插件行为单元测试 | 修改插件行为或测试时 |
| `package.json`、`pnpm-lock.yaml` | 依赖与脚本锁定 | 安装、更新依赖或调整脚本时 |
| `tsconfig.json` | TypeScript 检查配置 | 修改类型检查范围或 TS 配置时 |
| `vite.config.ts` | 单文件插件打包配置 | 修改构建产物或依赖打入方式时 |
| `scripts/package-plugin.mjs` | 生成可安装插件目录 | 修改安装产物布局时 |
| `.editorconfig` | 编辑器格式约定 | 新增文件类型或调整代码格式规范时 |
| `.gitignore` | Git 忽略规则 | 新增构建产物、依赖目录、本地配置或密钥类文件时 |

## 工作约定

- 行为变更必须同步更新 `docs/spec.md` 与测试。
- 界面与错误文案使用中文；代码标识符与提交信息使用英文。
- `@saffron/plugin-api` 与 `@saffron/markdown` 只用 `package.json` 中固定到同一 Saffron 提交的版本，不使用浮动分支。
- 插件运行期只能通过 `ctx` 与核心交互，不得直接访问 DOM、文件系统或网络 API。
- 机器人令牌只能保存在 `ctx.secrets`，不得提交、记录日志或写入插件存储。
- `dist/` 与 `release/` 是构建产物，不提交。
- 一次提交只做一件事，提交信息说明「为什么」。

## 构建与验证

- 安装：`pnpm install --frozen-lockfile`
- 类型检查：`pnpm check`
- 单元测试：`pnpm test`
- 构建：`pnpm build`；产物必须是单文件 `dist/main.js`
- 安装产物：`pnpm package:plugin`；输出 `release/saffron-plugin-telegram/`，只含插件清单与入口文件
