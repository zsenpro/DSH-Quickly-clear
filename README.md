# DSH-Quickly-clear

DeepSeek Harness 的侧边栏插件：在工作区列表里批量或单条永久删除已归档对话。

普通状态下，在工作区标题栏的视图菜单底部会多出红色「删除已归档」。点击后进入删除模式，列表切到「全部对话（显示已归档）」，只有已归档对话左侧出现复选框，标题栏出现「确认删除」和退出按钮。普通对话不显示复选框。已归档对话的 `⋯` 菜单里仍保留「删除对话」，点击后直接删除这一条。

English: a DSH (DeepSeek Harness) plugin for deleting archived conversations from the native workspace list. Batch mode lives in the view menu and workspace header; single deletion lives in each archived Session's `⋯` menu. Unarchived Sessions never get checkboxes or the menu entry.

## 功能

- 批量删除只作用于当前归档集合。删除前重新检查选中项，未归档对话会被拒绝。
- 单条删除不进入删除模式，不打开管理弹窗，只删除当前点击的已归档对话。
- 删除前读取会话事件，检查共享附件、共享产物或文件、对话谱系，以及会随根对话一起删除的子对话。
- 发现关联时先展示警告，列出仍在引用这些内容的其他对话。确认后才带 `acknowledgeRelations: true` 重试，服务端再次检查后执行删除。
- 批量删除全部成功后自动切回原生「隐藏已归档」；取消警告、删除失败、部分失败时保留当前筛选和删除模式。单条删除不改变筛选。删除成功后通过 `ctx.sessions.refresh()` 和 workspace 快照原地更新列表，不刷新页面。
- 残留清理覆盖会话记录、日志、归档/置顶/工作区登记、subagent 后代、投影缓存行、旧投影缓存文件，以及只被所选对话引用的附件对象、文件对象和文件别名。仍被其他对话引用的附件保留。
- 只有剩余会话完全没有附件引用时，才清理可再生的 `cache/attachments/request-images` 派生缓存。工作区磁盘上的工作文件不删除。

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

改动 `index.js` 需要重启 DSH Host；只改 `client.js` 走 HMR。卸载时从 `bundles` 和依赖里删掉，再删 Junction 和 `~/.dsh/DSH-Quickly-clear.log`。

### 插件管理器

```
plugin_manager install_bundle target=<克隆目录>
```

## 用法

### 批量删除

1. 点击工作区标题栏的视图菜单（搜索按钮右边的滑杆图标）。
2. 在「筛选会话」下方点击红色「删除已归档」。菜单关闭，列表切到全部对话，进入删除模式。
3. 已归档对话左侧出现复选框，按需勾选；未归档对话没有复选框。工具栏「确认删除」在未勾选时不可用。
4. 点击「确认删除」。有内容关联时先出现警告，可取消或点「仍然删除」；确认后重新检查并删除。
5. 删除完成后退出删除模式、清空选择、切回「隐藏已归档」并原地更新列表。删除失败会保留删除模式并显示错误；部分失败时删除成功的条目，失败项留在列表，仍停留在当前筛选和删除模式。

按 Esc、点标题栏 `×` 或切回普通状态可退出删除模式。普通状态不显示确认删除和退出按钮。

### 单条删除

已归档对话的 `⋯` 菜单里有红色「删除对话」。点击后直接检查并删除这一条，不进入删除模式；有关联时同样先显示警告。未归档对话不显示该菜单项。

## 端点

三个端点由 DSH 0.4 WebServer 的默认 `required` 认证策略保护。接口错误统一返回 JSON；客户端遇到空响应或非 JSON 响应时显示可读的 HTTP 状态。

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

14 项 Node 自检在临时目录里运行，不连 Host、不碰真实数据，覆盖：

- 分段文件名转义和路径归一化；
- 从事件流提取附件引用、文件工具产物与读取路径；
- 归档列表、关联检查、级联子对话、未确认拒绝和未归档拒绝；
- 批量删除只清理独占附件、投影缓存和会话目录，保留共享附件与其他附件存在时的图片请求缓存；
- 根对话级联清理和部分失败报告；
- Host 路由错误都以 JSON 返回；
- 客户端响应解析、关联提示格式与去重。

客户端控制器另用真实 Chromium DOM 夹具验证了 30 项交互：视图菜单注入、进入/退出删除模式、标题栏按钮展开、仅归档行出现复选框、确认按钮启用条件、关联警告取消与二次确认、成功后无刷新更新、单条删除和卸载清理。恢复筛选的回归夹具另验证了 12 项：完整批量成功后通过原生菜单切回「隐藏已归档」，关联警告、取消和部分失败均保持当前筛选。`node verify.js` 同时验证了恢复筛选的条件判断。

## 实现备忘

- 批量入口是工作区标题栏视图菜单的原生 DOM 注入：克隆「仅显示已归档」菜单项，追加分隔线和「删除已归档」，再程序化点击原生「全部对话（显示已归档）」。批量全部删除成功后重新打开该菜单，点击原生「隐藏已归档」恢复筛选。React 重渲染后由 `MutationObserver` 重新同步。
- 删除模式工具栏挂到工作区标题栏搜索按钮左侧；复选框只注入 `data-row-key="session:<id>"` 且在归档集合中的行首槽位。两者都从普通 DOM 状态里退出或卸载时清理。
- 单条「删除对话」仍注册在 `sidebar.workspaces.session.menu.item`，cell id `quickly-clear`，`order: 500`，通过归档快照控制可见性。
- 关联警告和操作结果提示注册在 `shell.overlay`，cell id `quickly-clear-dialog`，`order: 940`；支持 Esc、点背景和取消，删除中禁用关闭。普通状态不显示管理列表或删除工具栏。
- 客户端注入 `slots`、`workspaces`、`sessions`、`locale`，不 `require` 任何 Harness Client 包；颜色使用 `--dsw-alias-*` token 并带回退值。
- 会话日志通过 `sessionPersistence.open(id, 'read')` 读取。附件引用从事件 JSON 的 `sha256:<64hex>` 扫描；文件产物和读取从 `tool/call` 的 `arguments` 解析，相对路径按会话 `cwd` 解析。
- 删除调用 DSH 的 `workspaceRegistry.deleteSession(sessionId)`，由它停止/释放会话、删除记录、日志、归档/置顶/工作区引用和 subagent 后代；插件补做投影缓存、独占附件和剩余空目录清理。

## License

MIT
