# DSH-Quickly-clear

DeepSeek Harness 的侧边栏插件：在已归档对话的 `⋯` 菜单里加一项「删除对话」。点开后可以多选已归档对话，删除前检查内容与产物有没有关联到未归档对话，确认后批量永久删除，不刷新页面。未归档的对话不显示这个入口。

English: a DSH (DeepSeek Harness) plugin that adds **Delete conversation** to an archived Session's `⋯` menu. It opens a multi-select manager, checks whether the selected conversations share content or artifacts with unarchived conversations, asks for confirmation when related items exist, then permanently deletes the selection and updates the interface without a page reload. Unarchived Sessions never show the menu row.

## 功能

- **多选批量删除**：菜单入口会打开已归档对话列表，可逐条勾选或全选。
- **删除前检查**：每次选择变化都会调用 `/inspect`，检查三类关联：
  - 共享附件（日志中的 `sha256:` 附件引用）；
  - 共享产物或文件（`write` / `edit` / `apply_patch` 等文件工具写入的路径，被其他对话读取或使用）；
  - 对话谱系（父对话、fork 或会一并删除的子对话）。
- **关联警告与确认**：发现关联时，确认页会逐条列出哪些未归档或其他归档对话还在使用这些内容；用户确认「仍然删除」后，服务端会重新检查，再执行删除。
- **删后即时更新**：使用 `ctx.sessions.refresh()` 和 DSH 的 workspace 流更新列表，不再调用 `window.location.reload()`。
- **残留文件清理**：
  - 会话记录、日志、归档/置顶/工作区登记、子对话由 DSH 的 `workspaceRegistry.deleteSession()` 删除；
  - 投影缓存行和旧的 `session_projcache/sessions/<id>.json` 由插件补删；
  - 只被已删对话引用的附件对象、文件对象和文件别名会被删掉；仍被任何剩余对话引用的附件保留；
  - 只有剩余会话完全没有附件引用时，才清理可再生的 `cache/attachments/request-images` 派生缓存；
  - 工作区磁盘上的工作文件永不删除。

## 装上

要求：DSH 0.4 系列（验证环境为 0.4.0-rc.2），Node >= 20。

### 本地 link（开发）

```powershell
$src = 'D:\DSH\DSH-Quickly-clear'
$profile = Join-Path $env:USERPROFILE '.dsh\profiles\desktop'
New-Item -ItemType Junction -Path (Join-Path $profile 'node_modules\DSH-Quickly-clear') -Target $src
```

在 `$profile\package.json` 里登记依赖和 bundle：

```jsonc
{
  "dependencies": {
    "DSH-Quickly-clear": "link:D:/DSH/DSH-Quickly-clear"
  },
  "dsh": {
    "profile": {
      "bundles": [
        // ... 其它 bundle
        "DSH-Quickly-clear"
      ]
    }
  }
}
```

改动 `index.js` 需要重启 DSH Host；只改 `client.js` 走 HMR。卸载时从 `bundles` 和依赖里删掉，再删掉 Junction 和 `~/.dsh/DSH-Quickly-clear.log`。

### 插件管理器

```
plugin_manager install_bundle target=<克隆目录>
```

## 用法

1. 归档一个对话（`⋯` → 归档对话）。
2. 再打开它的 `⋯` 菜单，最后多出一行「删除对话」。
3. 对话框列出所有已归档对话，当前点击的那条默认勾选。勾选任意多条后，列表会显示已选数量和关联标记。
4. 点「下一步：确认删除」。确认页列出即将删除的对话；如果存在关联，会用警告框逐条列出关联对象，并把按钮改成「仍然删除所选对话」。
5. 删除完成后列表原地更新。有剩余对话时对话框留在列表中，全部删完自动关闭。

## 端点

三个端点都经过 `ctx.connection.requestRejection` 同源/可信连接校验：

| 方法 | 路径 | body | 作用 |
| --- | --- | --- | --- |
| GET / POST | `/DSH-Quickly-clear/api/list` | 无 | 列出 `workspaceRegistry.archivedSessionIds` 中的归档对话及其标题、时间和统计 |
| POST | `/DSH-Quickly-clear/api/inspect` | `{"sessionIds":["..."]}` | 只读检查；返回选中对话的摘要、关联列表和级联删除的子对话 |
| POST | `/DSH-Quickly-clear/api/delete` | `{"sessionIds":["..."],"acknowledgeRelations":true}` | 删除已归档对话并清理残留；有未确认的关联时返回 `relations-detected`，不执行删除 |

调用记录写入 `~/.dsh/DSH-Quickly-clear.log`。

## 验证

```powershell
node verify.js
```

10 项自检，全部在临时目录里跑，不连 Host、不碰真实数据：

- `encodeSegment` 和 `normalizePath`；
- 从事件流提取附件引用、文件工具产物与读取路径；
- 归档列表读取标题、元数据并只返回归档对话；
- 关联检查报告共享产物、共享附件和级联子对话；
- 有关系时未确认会拒绝删除，未归档对话会被拒绝；
- 批量删除只清理独占附件、投影缓存和会话目录，保留共享附件与其他附件存在时的图片请求缓存；
- 根对话级联删除时清理子对话缓存；
- 批量中部分失败时删除成功的条目并报告失败项。

## 实现备忘

- 菜单行注册进 `sidebar.workspaces.session.menu.item`，cell id `quickly-clear`，`order: 500`；可见性读 `useWorkspaces(...).archivedSessionIds`，未归档的会话不渲染。
- 对话框注册进 `shell.overlay`，cell id `quickly-clear-dialog`，`order: 940`，支持 Esc、点背景、取消；删除中禁用关闭。
- 客户端注入 `slots`、`workspaces`、`sessions`、`locale`，不 `require` 任何 Harness Client 包；颜色只使用 `--dsw-alias-*` token 并带回退值。
- 会话日志通过 `sessionPersistence.open(id, 'read')` 读取，附件引用从事件 JSON 的 `sha256:<64hex>` 扫描；文件产物从 `tool/call` 的 `arguments` 解析，相对路径按会话 `cwd` 解析。
- 删除使用 DSH 当前版本的 `workspaceRegistry.deleteSession(sessionId)`，它负责停止/释放会话、删记录、日志、归档/置顶/工作区引用和 subagent 后代。

## License

MIT
