/**
 * Client half of DSH-Quickly-clear.
 *
 * Bulk deletion lives in DSH's native workspace list:
 *   - View options menu -> 删除已归档 -> switches to the archived-visible list;
 *   - only archived rows receive a checkbox;
 *   - confirm / exit controls sit at the left edge of the workspace icon group.
 *
 * An archived session's "..." menu still deletes just that one session. The
 * shell overlay is used only for relation warnings and transient feedback.
 */

window.__ModuleLoader__.load({
  id: 'DSH-Quickly-clear',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const MENU_ID = 'quickly-clear'
    const OVERLAY_ID = 'quickly-clear-dialog'
    const MENU_ORDER = 500
    const OVERLAY_ORDER = 940
    const ROW_CLASS = 'qc-menu-row'

    let hostContext = null
    let activeController = null

    const TEXT = {
      zh: {
        menuLabel: '删除对话',
        filterAction: '删除已归档',
        deleteMode: '删除已归档',
        confirmDelete: '确认删除',
        exitDelete: '退出删除模式',
        selectSession: '选择此已归档对话',
        noSessions: '请先勾选至少一条已归档对话。',
        untitled: '未命名对话',
        failed: '删除失败',
        someFailed: '部分对话删除失败',
        cleanupFailed: '对话已删除，但部分残留文件未能清理',
        done: (count) => `已删除 ${count} 条对话。`,
        pending: '删除中…',
        confirmCount: (count) => `确认删除已选中的 ${count} 条对话`,
        warningTitle: (count) => `发现 ${count} 条关联提示，是否仍要删除？`,
        warningIntro: '以下内容可能仍被未归档或保留下来的对话使用。共享文件不会被删除，但对话记录本身永久删除。',
        keep: '取消',
        close: '关闭',
        confirmWithWarnings: '仍然删除',
        closeBusy: '删除中，暂不能关闭',
        scanUnknown: '无法完整检查',
        relationUnarchived: '未归档对话',
        relationArchived: '其他已归档对话',
        relationLineage: (title, detail, archived) => `「${title}」（${archived ? '其他已归档对话' : '未归档对话'}）是${detail}。`,
        relationAttachment: (title, sha, archived) => `「${title}」（${archived ? '其他已归档对话' : '未归档对话'}）共享同一附件 sha256:${sha.slice(0, 12)}…。`,
        relationArtifact: (title, path, archived) => `「${title}」（${archived ? '其他已归档对话' : '未归档对话'}）也在使用文件 ${path}。`,
        relationCascade: (title, archived) => `「${title}」（${archived ? '已归档' : '未归档'}）是它的子对话，会随根对话一起删除。`,
        relationScanError: (detail) => `无法完整检查该对话内容：${detail}`,
        scope: '将删除：会话记录、日志、归档/置顶/工作区登记、投影缓存，以及只被所选对话引用的附件副本。共享附件和磁盘工作文件会保留。',
        escape: '按 Esc 取消',
        filterFailed: '无法切换会话筛选，请重试。',
        native: {
          viewOptions: '视图选项',
          hideArchived: '隐藏已归档',
          showArchived: '全部对话（显示已归档）',
          onlyArchived: '仅显示已归档',
        },
      },
      en: {
        menuLabel: 'Delete conversation',
        filterAction: 'Delete archived',
        deleteMode: 'Delete archived',
        confirmDelete: 'Confirm delete',
        exitDelete: 'Exit delete mode',
        selectSession: 'Select this archived conversation',
        noSessions: 'Select at least one archived conversation first.',
        untitled: 'Untitled conversation',
        failed: 'Delete failed',
        someFailed: 'Some conversations could not be deleted',
        cleanupFailed: 'Conversations were deleted, but some residual files could not be cleaned up',
        done: (count) => `Deleted ${count} conversation(s).`,
        pending: 'Deleting…',
        confirmCount: (count) => `Delete the ${count} selected conversation(s)`,
        warningTitle: (count) => `${count} related item(s) found. Delete anyway?`,
        warningIntro: 'These items may still be used by unarchived or remaining conversations. Shared files stay on disk, but the selected conversation records are deleted permanently.',
        keep: 'Cancel',
        close: 'Close',
        confirmWithWarnings: 'Delete anyway',
        closeBusy: 'Deletion in progress; the dialog cannot close yet',
        scanUnknown: 'Inspection incomplete',
        relationUnarchived: 'Unarchived conversation',
        relationArchived: 'Other archived conversation',
        relationLineage: (title, detail, archived) => `"${title}" (${archived ? 'other archived conversation' : 'unarchived conversation'}) is ${detail}.`,
        relationAttachment: (title, sha, archived) => `"${title}" (${archived ? 'other archived conversation' : 'unarchived conversation'}) shares attachment sha256:${sha.slice(0, 12)}… .`,
        relationArtifact: (title, path, archived) => `"${title}" (${archived ? 'other archived conversation' : 'unarchived conversation'}) also uses file ${path}.`,
        relationCascade: (title, archived) => `"${title}" (${archived ? 'archived' : 'unarchived'}) is a child conversation and will be deleted with its root.`,
        relationScanError: (detail) => `This conversation could not be fully inspected: ${detail}`,
        scope: 'Removes: session records, logs, archive/pin/workspace entries, projection cache, and attachment copies referenced only by the selected conversations. Shared attachments and workspace files stay on disk.',
        escape: 'Press Esc to cancel',
        filterFailed: 'Could not switch the conversation filter. Try again.',
        native: {
          viewOptions: 'View options',
          hideArchived: 'Hide archived',
          showArchived: 'All conversations (show archived)',
          onlyArchived: 'Archived only',
        },
      },
    }

    function activeLanguage() {
      try {
        const active = hostContext?.locale?.getLocale?.().active
        return typeof active === 'string' && active.toLowerCase().startsWith('zh') ? 'zh' : 'en'
      } catch {
        return 'en'
      }
    }

    function text() {
      return TEXT[activeLanguage()]
    }

    function nativeLabel(key) {
      const language = activeLanguage()
      const fallback = TEXT[language].native[key]
      const localeKey = key === 'viewOptions' ? 'viewOptions.label' : `viewOptions.${key}`
      try {
        const translated = hostContext?.locale?.translate?.('workspace', localeKey)
        if (typeof translated === 'string' && translated !== '' && translated !== localeKey) return translated
      } catch {
        /* older/different locale services fall back to the bundled labels */
      }
      return fallback
    }

    function apiUrl(method) {
      const base = new URL(document.baseURI)
      const path = base.pathname
      const directory = path.endsWith('/') ? path : path.slice(0, path.lastIndexOf('/') + 1)
      return `${base.origin}${directory}DSH-Quickly-clear/api/${method}`
    }

    async function readApiPayload(response) {
      const status = typeof response?.status === 'number' ? response.status : 0
      const statusText = typeof response?.statusText === 'string' ? response.statusText.trim() : ''
      const httpStatus = statusText === '' ? `HTTP ${status}` : `HTTP ${status} ${statusText}`
      let raw
      try {
        raw = await response.text()
      } catch (failure) {
        return {
          ok: false,
          error: { code: 'unreadable-response', message: failure?.message ?? String(failure) },
        }
      }
      const body = typeof raw === 'string' ? raw.trim() : ''
      if (body === '') {
        return {
          ok: false,
          error: {
            code: 'empty-response',
            message: response?.ok === true ? 'The server returned an empty response.' : httpStatus,
          },
        }
      }
      try {
        const parsed = JSON.parse(body)
        if (parsed === null || typeof parsed !== 'object') {
          return {
            ok: false,
            error: { code: 'invalid-response', message: 'The server returned an invalid response.' },
          }
        }
        return parsed
      } catch {
        return {
          ok: false,
          error: { code: 'invalid-response', message: `${httpStatus}: ${body.replace(/\s+/g, ' ').slice(0, 160)}` },
        }
      }
    }

    async function requestDelete(sessionIds, acknowledgeRelations) {
      try {
        const response = await fetch(apiUrl('delete'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionIds, acknowledgeRelations }),
        })
        const payload = await readApiPayload(response)
        return payload ?? {
          ok: false,
          error: { code: 'invalid-response', message: 'The server returned an invalid response.' },
        }
      } catch (failure) {
        return {
          ok: false,
          error: { code: 'network-error', message: failure?.message ?? String(failure) },
        }
      }
    }

    /* --------------------------------------------------------- pure helpers -- */

    function normalizeLabel(value) {
      return typeof value === 'string' ? value.replace(/\s+/g, '') : ''
    }

    function shouldRestoreArchivedFilter(options, wasInMode, failures) {
      return options?.batch === true && wasInMode === true
        && Array.isArray(failures) && failures.length === 0
    }

    function archivedIdSet(snapshot) {
      const ids = snapshot?.archivedSessionIds
      if (ids === undefined || ids === null) return new Set()
      if (typeof ids.has === 'function') return new Set(ids)
      if (Array.isArray(ids)) return new Set(ids)
      try {
        return new Set(ids)
      } catch {
        return new Set()
      }
    }

    function isArchived(snapshot, sessionId) {
      return archivedIdSet(snapshot).has(sessionId)
    }

    function relationRows(analysis, labels) {
      const rows = []
      for (const [sessionId, relations] of Object.entries(analysis?.relations ?? {})) {
        for (const relation of relations ?? []) {
          const title = relation.otherTitle && relation.otherTitle !== '' ? relation.otherTitle : labels.untitled
          if (relation.kind === 'lineage') {
            rows.push({ key: `${sessionId}|lineage|${relation.otherSessionId}`, text: labels.relationLineage(title, relation.detail, relation.archived === true) })
          } else if (relation.kind === 'attachment') {
            rows.push({ key: `${sessionId}|attachment|${relation.otherSessionId}|${relation.attachment}`, text: labels.relationAttachment(title, relation.attachment ?? '', relation.archived === true) })
          } else if (relation.kind === 'artifact') {
            rows.push({ key: `${sessionId}|artifact|${relation.otherSessionId}|${relation.path}`, text: labels.relationArtifact(title, relation.path ?? '', relation.archived === true) })
          } else if (relation.kind === 'cascade') {
            rows.push({ key: `${sessionId}|cascade|${relation.otherSessionId}`, text: labels.relationCascade(title, relation.archived === true) })
          } else if (relation.kind === 'scan-error') {
            rows.push({ key: `${sessionId}|scan-error`, text: labels.relationScanError(relation.detail ?? '') })
          }
        }
      }
      const seen = new Set()
      return rows.filter((row) => (seen.has(row.text) ? false : (seen.add(row.text), true)))
    }

    function sessionTitle(session, labels) {
      return session?.title && session.title !== '' ? session.title : labels.untitled
    }

    /* ----------------------------------------------------------------- icon -- */

    const TRASH_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.6 4.3h10.8"/><path d="M6.4 4.3V3.1a1 1 0 0 1 1-1h1.2a1 1 0 0 1 1 1v1.2"/><path d="M4.1 4.3l.7 8.4a1.2 1.2 0 0 0 1.2 1.1h4a1.2 1.2 0 0 0 1.2-1.1l.7-8.4"/><path d="M6.7 6.9v4.2M9.3 6.9v4.2"/></svg>'
    const CLOSE_SVG = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.4 2.4l7.2 7.2M9.6 2.4L2.4 9.6"/></svg>'

    function TrashIcon() {
      return h(
        'svg',
        {
          width: 14,
          height: 14,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M2.6 4.3h10.8' }),
        h('path', { d: 'M6.4 4.3V3.1a1 1 0 0 1 1-1h1.2a1 1 0 0 1 1 1v1.2' }),
        h('path', { d: 'M4.1 4.3l.7 8.4a1.2 1.2 0 0 0 1.2 1.1h4a1.2 1.2 0 0 0 1.2-1.1l.7-8.4' }),
        h('path', { d: 'M6.7 6.9v4.2M9.3 6.9v4.2' }),
      )
    }

    /* -------------------------------------------------------------- styles -- */

    const CSS = `
[data-sidebar-workspace-header]:has(> div > [data-qc-toolbar]):not(:has(button[aria-expanded="true"])) > span:first-child{max-width:3.2em;min-width:0;flex-shrink:1;overflow:hidden;text-overflow:ellipsis;}
[data-sidebar-workspace-header] > div:has(> [data-qc-toolbar]):not(:has(button[aria-expanded="true"])){flex:0 0 auto;max-width:126px;min-width:114px;margin-left:auto;}
.${ROW_CLASS}{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:7px 10px;border:0;border-radius:7px;background:transparent;cursor:pointer;text-align:left;font:13px/1.35 system-ui,"Segoe UI",sans-serif;color:var(--dsw-alias-label-primary,#ededed);transition:background 110ms ease,color 110ms ease;}
.${ROW_CLASS}:hover,.${ROW_CLASS}:focus-visible{background:color-mix(in oklab,var(--dsw-alias-label-primary,#ededed) 9%,transparent);outline:none;}
.${ROW_CLASS}:hover{color:var(--dsw-alias-state-error-primary,#ff5f5f);}
.${ROW_CLASS} svg{flex:none;}
.${ROW_CLASS}-label{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.qc-workspace-toolbar{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto;margin:0 2px 0 4px;vertical-align:middle;}
.qc-header-confirm{height:24px;padding:0 8px;border-radius:7px;border:1px solid color-mix(in oklab,var(--dsw-alias-state-error-primary,#ef5a62) 45%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-error-primary,#ef5a62) 10%,transparent);color:var(--dsw-alias-state-error-primary,#ef7a80);display:inline-flex;align-items:center;justify-content:center;gap:4px;font:600 11.5px/1 system-ui,"Segoe UI",sans-serif;white-space:nowrap;cursor:pointer;box-sizing:border-box;transition:background 120ms ease,border-color 120ms ease,color 120ms ease,box-shadow 120ms ease;}
.qc-header-confirm:not(:disabled){background:var(--dsw-alias-state-error-primary,#eb4d56);border-color:var(--dsw-alias-state-error-primary,#eb4d56);color:#fff;box-shadow:0 0 0 3px color-mix(in oklab,var(--dsw-alias-state-error-primary,#eb4d56) 17%,transparent);}
.qc-header-confirm:hover:not(:disabled){filter:brightness(1.08);}
.qc-header-confirm:disabled{opacity:.62;cursor:default;}
.qc-header-exit{width:24px;height:24px;padding:0;border-radius:7px;border:1px solid color-mix(in oklab,var(--dsw-alias-label-primary,#ededed) 14%,transparent);background:color-mix(in oklab,var(--dsw-alias-label-primary,#ededed) 6%,transparent);color:var(--dsw-alias-label-secondary,#c6c6ca);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;box-sizing:border-box;}
.qc-header-exit:hover:not(:disabled){background:color-mix(in oklab,var(--dsw-alias-label-primary,#ededed) 12%,transparent);color:var(--dsw-alias-label-primary,#f1f1f3);}
.qc-header-exit:disabled{opacity:.5;cursor:default;}
.qc-header-confirm svg,.qc-header-exit svg{flex:none;}
.qc-native-checkbox{width:14px;height:14px;margin:0;padding:0;flex:none;accent-color:var(--dsw-alias-state-error-primary,#eb4d56);cursor:pointer;vertical-align:middle;}
.qc-native-checkbox:disabled{cursor:default;opacity:.55;}
[data-qc-slot="true"]{display:inline-flex;align-items:center;justify-content:center;flex:0 0 16px;width:16px;min-width:16px;opacity:1;}
[data-row-key^="session:"][data-qc-selected="true"]{background:color-mix(in oklab,var(--dsw-alias-state-error-primary,#eb4d56) 12%,transparent)!important;border-radius:8px;}
.qc-filter-menu-item{display:flex;align-items:center;gap:8px;width:100%;color:var(--dsw-alias-state-error-primary,#ef6d73)!important;}
.qc-filter-menu-item:hover,.qc-filter-menu-item:focus-visible{color:var(--dsw-alias-state-error-primary,#ff8a8f)!important;}
.qc-filter-menu-item .qc-menu-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:0 0 16px;}
.qc-filter-menu-item .qc-menu-label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;}
.qc-layer{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,0.46);box-sizing:border-box;}
.qc-card{width:min(580px,100%);max-height:min(82vh,720px);display:flex;flex-direction:column;gap:12px;padding:18px;border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.35));background:var(--dsw-alias-bg-overlay,#1f1f22);box-shadow:0 22px 60px rgba(0,0,0,0.46);color:var(--dsw-alias-label-primary,#ededed);font:13px/1.5 system-ui,"Segoe UI",sans-serif;box-sizing:border-box;}
.qc-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;}
.qc-title{font-size:15px;font-weight:600;line-height:1.45;}
.qc-close{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#9a9a9a);font-size:20px;line-height:1;padding:2px 6px;border-radius:6px;cursor:pointer;}
.qc-close:hover:not(:disabled){background:color-mix(in oklab,var(--dsw-alias-label-primary,#ededed) 10%,transparent);color:var(--dsw-alias-label-primary,#ededed);}
.qc-close:disabled{opacity:.45;cursor:default;}
.qc-box{padding:10px 12px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,0.25));background:var(--dsw-alias-bg-layer-1,#26262a);font-size:12.5px;}
.qc-box.qc-warning{border-color:color-mix(in oklab,var(--dsw-alias-state-warning-primary,#d29922) 55%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-warning-primary,#d29922) 9%,var(--dsw-alias-bg-layer-1,#26262a));}
.qc-listbullets{margin:4px 0 0;padding-left:18px;max-height:34vh;overflow-y:auto;}
.qc-listbullets li{margin:2px 0;}
.qc-error{font-size:12px;color:var(--dsw-alias-state-error-primary,#ff6b72);white-space:pre-wrap;}
.qc-scope{font-size:11.5px;color:var(--dsw-alias-label-secondary,#9a9a9a);}
.qc-footer{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:2px;}
.qc-button{padding:7px 14px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.35));background:transparent;color:var(--dsw-alias-label-primary,#ededed);font:13px/1.2 system-ui,"Segoe UI",sans-serif;cursor:pointer;}
.qc-button:hover:not(:disabled){background:color-mix(in oklab,var(--dsw-alias-label-primary,#ededed) 8%,transparent);}
.qc-button:disabled{opacity:.55;cursor:default;}
.qc-button-danger{border-color:var(--dsw-alias-state-error-primary,#ff5f5f);background:color-mix(in oklab,var(--dsw-alias-state-error-primary,#ff5f5f) 16%,transparent);color:var(--dsw-alias-state-error-primary,#ff6b72);}
.qc-toast-stack{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:80;display:flex;flex-direction:column;align-items:center;gap:8px;width:min(520px,calc(100vw - 32px));pointer-events:none;}
.qc-toast{pointer-events:auto;display:flex;align-items:flex-start;gap:10px;width:fit-content;max-width:100%;box-sizing:border-box;padding:9px 10px 9px 13px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.35));background:var(--dsw-alias-bg-overlay,#222226);box-shadow:0 12px 34px rgba(0,0,0,0.38);color:var(--dsw-alias-label-primary,#ededed);font:12.5px/1.5 system-ui,"Segoe UI",sans-serif;}
.qc-toast--success{border-color:color-mix(in oklab,var(--dsw-alias-state-success-primary,#3fb950) 45%,transparent);}
.qc-toast--error{border-color:color-mix(in oklab,var(--dsw-alias-state-error-primary,#ef5a62) 60%,transparent);color:var(--dsw-alias-state-error-primary,#ff868c);}
.qc-toast-message{white-space:pre-wrap;overflow-wrap:anywhere;min-width:0;}
.qc-toast-close{border:0;background:transparent;color:currentColor;opacity:.65;cursor:pointer;font-size:16px;line-height:1.2;padding:0 2px;flex:none;}
.qc-toast-close:hover{opacity:1;}
@media (max-width:560px){.qc-layer{padding:12px}.qc-card{max-height:92vh;padding:14px}.qc-workspace-toolbar{margin-left:2px}.qc-header-confirm{padding:0 6px;font-size:11px}}
`

    /* -------------------------------------------------------------- module state -- */

    const EMPTY_UI = {
      mode: false,
      selected: new Set(),
      archived: new Set(),
      busy: false,
      warning: null,
      warningBusy: false,
      warningError: null,
      toast: null,
    }

    function useControllerState() {
      const [, bump] = React.useState(0)
      React.useEffect(() => {
        const controller = activeController
        if (!controller) return undefined
        return controller.subscribe(() => bump((value) => value + 1))
      }, [])
      return activeController?.getState?.() ?? EMPTY_UI
    }

    /* -------------------------------------------------------------- menu row -- */

    const ROW_FRAME = { borderTop: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.25))', paddingTop: '9px' }

    function DeleteArchivedMenuItem(props) {
      const { sessionId, displayTitle, useMenuOpenState, useWorkspaces } = props
      const [, setMenuOpen] = typeof useMenuOpenState === 'function' ? useMenuOpenState() : [false, () => {}]
      const fromHook = typeof useWorkspaces === 'function' ? useWorkspaces((state) => isArchived(state, sessionId)) : false
      const archived = fromHook === true || activeController?.getState?.().archived?.has?.(sessionId) === true
      if (archived !== true) return null
      const labels = text()
      return h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          className: ROW_CLASS,
          'data-quickly-clear': sessionId,
          title: labels.menuLabel,
          style: ROW_FRAME,
          onClick: () => {
            setMenuOpen(false)
            void activeController?.deleteSingle?.(sessionId, displayTitle)
          },
        },
        h(TrashIcon, null),
        h('span', { className: `${ROW_CLASS}-label` }, labels.menuLabel),
      )
    }

    /* --------------------------------------------------------- warning / toast -- */

    function DeleteWarningOverlay() {
      const state = useControllerState()
      const warning = state.warning
      const labels = text()
      const relationList = warning === null ? [] : relationRows(warning, labels)
      const busy = state.busy === true

      React.useEffect(() => {
        if (warning === null || busy) return undefined
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          activeController?.cancelWarning?.()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [warning, busy])

      if (warning === null && state.toast === null) return null
      const toast = state.toast

      return h(
        React.Fragment,
        null,
        warning === null
          ? null
          : h(
              'div',
              {
                className: 'qc-layer',
                role: 'presentation',
                onMouseDown: (event) => {
                  if (event.target === event.currentTarget) activeController?.cancelWarning?.()
                },
              },
              h(
                'div',
                { className: 'qc-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': labels.warningTitle(relationList.length) },
                h(
                  'div',
                  { className: 'qc-header' },
                  h('div', { className: 'qc-title' }, labels.warningTitle(relationList.length)),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'qc-close',
                      'aria-label': labels.close,
                      title: busy ? labels.closeBusy : labels.close,
                      disabled: busy,
                      onClick: () => activeController?.cancelWarning?.(),
                    },
                    '×',
                  ),
                ),
                h(
                  'div',
                  { className: 'qc-box qc-warning', role: 'alert' },
                  h('div', null, labels.warningIntro),
                  h(
                    'ul',
                    { className: 'qc-listbullets' },
                    relationList.map((row) => h('li', { key: row.key }, row.text)),
                  ),
                ),
                state.warningError === null ? null : h('div', { className: 'qc-error', role: 'alert' }, state.warningError),
                h('div', { className: 'qc-scope' }, labels.scope),
                h(
                  'div',
                  { className: 'qc-footer' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'qc-button',
                      disabled: busy,
                      title: labels.escape,
                      onClick: () => activeController?.cancelWarning?.(),
                    },
                    labels.keep,
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'qc-button qc-button-danger',
                      disabled: busy || state.warningBusy === true,
                      onClick: () => activeController?.confirmWarning?.(),
                    },
                    busy ? labels.pending : labels.confirmWithWarnings,
                  ),
                ),
              ),
            ),
        toast === null
          ? null
          : h(
              'div',
              { className: 'qc-toast-stack', 'aria-live': 'polite' },
              h(
                'div',
                {
                  className: `qc-toast qc-toast--${toast.kind}`,
                  role: toast.kind === 'error' ? 'alert' : 'status',
                },
                h('div', { className: 'qc-toast-message' }, toast.message),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'qc-toast-close',
                    'aria-label': labels.close,
                    title: labels.close,
                    onClick: () => activeController?.dismissToast?.(),
                  },
                  '×',
                ),
              ),
            ),
      )
    }

    /* ------------------------------------------------------------ controller -- */

    function createController(ctx) {
      hostContext = ctx
      let state = { ...EMPTY_UI, selected: new Set(), archived: new Set() }
      const listeners = new Set()
      const optimisticGone = new Set()
      let installed = false
      let disposed = false
      let observer = null
      let styleElement = null
      let syncTimer = 0
      let toastTimer = 0
      let filterRestoreTimer = 0

      const getState = () => state
      function emit(patch) {
        state = { ...state, ...patch }
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch {
            /* one component must not break the others */
          }
        }
      }
      function setState(patch) {
        emit(patch)
        scheduleSync()
      }
      function subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }

      function scheduleSync() {
        if (!installed || disposed || syncTimer !== 0) return
        syncTimer = window.setTimeout(() => {
          syncTimer = 0
          sync()
        }, 0)
      }

      function refreshArchived() {
        let snapshot = null
        try {
          snapshot = ctx.workspaces?.list?.getSnapshot?.() ?? null
        } catch {
          snapshot = null
        }
        const raw = archivedIdSet(snapshot)
        for (const id of [...optimisticGone]) {
          if (!raw.has(id)) optimisticGone.delete(id)
        }
        const archived = new Set([...raw].filter((id) => !optimisticGone.has(id)))
        const selected = new Set([...state.selected].filter((id) => archived.has(id)))
        emit({ archived, selected })
        scheduleSync()
      }

      function showToast(kind, message, duration = kind === 'error' ? 10000 : 4000) {
        if (toastTimer !== 0) window.clearTimeout(toastTimer)
        emit({ toast: { kind, message } })
        toastTimer = window.setTimeout(() => {
          toastTimer = 0
          if (state.toast?.message === message) emit({ toast: null })
        }, duration)
      }

      function dismissToast() {
        if (toastTimer !== 0) window.clearTimeout(toastTimer)
        toastTimer = 0
        emit({ toast: null })
      }

      function enterMode() {
        if (state.busy) return
        setState({ mode: true, selected: new Set() })
      }

      function exitMode() {
        if (state.busy) return
        setState({ mode: false, selected: new Set() })
      }

      function toggleSession(sessionId, checked) {
        if (state.busy || !state.archived.has(sessionId)) return
        const selected = new Set(state.selected)
        if (checked) selected.add(sessionId)
        else selected.delete(sessionId)
        setState({ selected })
      }

      function cancelWarning() {
        if (state.busy) return
        setState({ warning: null, warningBusy: false, warningError: null })
      }

      function makeWarning(payload, sessionIds, batch) {
        return {
          sessionIds: [...sessionIds],
          relations: payload.relations ?? {},
          sessions: Array.isArray(payload.sessions) ? payload.sessions : [],
          cascade: payload.cascade ?? {},
          scanErrors: payload.scanErrors ?? {},
          batch: batch === true,
        }
      }

      function findArchivedFilterItem(key) {
        const wanted = normalizeLabel(nativeLabel(key))
        if (wanted === '') return null
        for (const menu of document.querySelectorAll('[role="menu"]')) {
          for (const button of menu.querySelectorAll('button[role="menuitem"]')) {
            if (button.hasAttribute('data-qc-filter-item') || button.disabled === true) continue
            if (normalizeLabel(button.textContent).includes(wanted)) return button
          }
        }
        return null
      }

      function restoreHiddenArchivedFilter() {
        if (!installed || disposed || filterRestoreTimer !== 0) return
        const direct = findArchivedFilterItem('hideArchived')
        if (direct) {
          direct.click()
          return
        }
        const header = document.querySelector('[data-sidebar-workspace-header]')
        const filterButton = header === null ? null : findFilterButton(header)
        if (filterButton === null || filterButton.disabled === true) return
        filterButton.click()
        let attempts = 0
        const selectWhenOpen = () => {
          filterRestoreTimer = 0
          if (!installed || disposed) return
          const item = findArchivedFilterItem('hideArchived')
          if (item) {
            item.click()
            return
          }
          attempts += 1
          if (attempts < 12) {
            filterRestoreTimer = window.setTimeout(selectWhenOpen, 25)
            return
          }
          if (filterButton.getAttribute?.('aria-expanded') === 'true') filterButton.click()
        }
        selectWhenOpen()
      }

      async function handleDeleteSuccess(payload, options) {
        const deleted = Array.isArray(payload.deleted) ? payload.deleted : []
        const failures = Array.isArray(payload.failures) ? payload.failures : []
        const cleanupFailures = Array.isArray(payload.cleanupFailures) ? payload.cleanupFailures : []
        for (const id of deleted) optimisticGone.add(id)
        const deletedSet = new Set(deleted)
        let selected = new Set([...state.selected].filter((id) => !deletedSet.has(id)))
        const archived = new Set([...state.archived].filter((id) => !deletedSet.has(id)))
        let mode = state.mode
        const restoreArchivedFilter = shouldRestoreArchivedFilter(options, mode, failures)
        if (mode && failures.length === 0) {
          mode = false
          selected = new Set()
        }
        emit({
          busy: false,
          mode,
          selected,
          archived,
          warning: null,
          warningBusy: false,
          warningError: null,
        })
        try {
          await ctx.sessions?.refresh?.()
        } catch {
          /* the workspace stream still drops the deleted rows */
        }
        if (disposed) return
        refreshArchived()
        if (restoreArchivedFilter) restoreHiddenArchivedFilter()
        const labels = text()
        if (failures.length > 0) {
          const lines = failures.map((item) => `${item.sessionId ?? '?'}: ${item.error?.message ?? 'failed'}`)
          let message = `${labels.someFailed}:\n${lines.join('\n')}`
          if (cleanupFailures.length > 0) {
            message += `\n${labels.cleanupFailed}:\n${cleanupFailures.map((item) => `${item.path ?? '?'}: ${item.error?.message ?? 'failed'}`).join('\n')}`
          }
          showToast('error', message, 12000)
          return
        }
        if (cleanupFailures.length > 0) {
          const lines = cleanupFailures.map((item) => `${item.path ?? '?'}: ${item.error?.message ?? 'failed'}`)
          showToast('error', `${labels.cleanupFailed}:\n${lines.join('\n')}`, 12000)
          return
        }
        if (deleted.length > 0) showToast('success', labels.done(deleted.length), 4000)
      }

      async function runDelete(sessionIds, acknowledgeRelations, options) {
        if (state.busy || disposed) return
        const labels = text()
        const fromWarning = options?.fromWarning === true
        setState({
          busy: true,
          ...(fromWarning ? { warningBusy: true, warningError: null } : {}),
        })
        const payload = await requestDelete(sessionIds, acknowledgeRelations)
        if (disposed) return
        if (payload?.ok === true) {
          await handleDeleteSuccess(payload, options ?? {})
          return
        }
        if (payload?.error?.code === 'relations-detected' && acknowledgeRelations !== true) {
          setState({
            busy: false,
            warning: makeWarning(payload, sessionIds, options?.batch === true),
            warningBusy: false,
            warningError: null,
          })
          return
        }
        const detail = payload?.error?.message ?? 'Delete failed'
        if (fromWarning && state.warning !== null) {
          setState({
            busy: false,
            warningBusy: false,
            warningError: `${labels.failed}: ${detail}`,
          })
        } else {
          setState({ busy: false })
          showToast('error', `${labels.failed}: ${detail}`)
        }
      }

      function deleteSingle(sessionId, displayTitle) {
        void displayTitle
        if (state.busy || state.warning !== null) return
        void runDelete([sessionId], false, { batch: false, fromWarning: false })
      }

      function confirmWarning() {
        if (state.busy || state.warning === null) return
        const warning = state.warning
        void runDelete(warning.sessionIds, true, {
          batch: warning.batch === true,
          fromWarning: true,
        })
      }

      /* ------------------------------------------------------------ DOM sync -- */

      function updateToolbar(toolbar) {
        const labels = text()
        const confirm = toolbar.querySelector('[data-qc-action="confirm"]')
        const exit = toolbar.querySelector('[data-qc-action="exit"]')
        const count = state.selected.size
        if (confirm) {
          confirm.disabled = state.busy || count === 0
          confirm.title = count === 0 ? labels.noSessions : labels.confirmCount(count)
          confirm.setAttribute('aria-label', labels.confirmDelete)
        }
        if (exit) {
          exit.disabled = state.busy
          exit.title = labels.exitDelete
          exit.setAttribute('aria-label', labels.exitDelete)
        }
        toolbar.setAttribute('aria-label', labels.deleteMode)
      }

      function createToolbar() {
        const labels = text()
        const toolbar = document.createElement('div')
        toolbar.className = 'qc-workspace-toolbar'
        toolbar.setAttribute('data-qc-toolbar', '')
        toolbar.setAttribute('data-qc-owned', 'toolbar')
        toolbar.setAttribute('role', 'toolbar')
        toolbar.setAttribute('aria-label', labels.deleteMode)
        toolbar.innerHTML = `<button type="button" class="qc-header-confirm" data-qc-action="confirm">${TRASH_SVG}<span>${labels.confirmDelete}</span></button><button type="button" class="qc-header-exit" data-qc-action="exit">${CLOSE_SVG}</button>`
        toolbar.querySelector('[data-qc-action="confirm"]')?.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (state.busy) return
          if (state.selected.size === 0) {
            showToast('info', text().noSessions, 2600)
            return
          }
          void runDelete([...state.selected], false, { batch: true, fromWarning: false })
        })
        toolbar.querySelector('[data-qc-action="exit"]')?.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          exitMode()
        })
        return toolbar
      }

      function findFilterButton(header) {
        const buttons = [...header.querySelectorAll('button')]
        const wanted = normalizeLabel(nativeLabel('viewOptions'))
        return buttons.find((button) => normalizeLabel(button.getAttribute('aria-label')) === wanted)
          ?? buttons.find((button) => button.hasAttribute('aria-haspopup'))
          ?? null
      }

      function syncHeader() {
        const headers = [...document.querySelectorAll('[data-sidebar-workspace-header]')]
        if (!state.mode) {
          for (const toolbar of [...document.querySelectorAll('[data-qc-toolbar]')]) toolbar.remove()
          return
        }
        const labels = text()
        for (const header of headers) {
          const filterButton = findFilterButton(header)
          if (!filterButton) continue
          const builtins = filterButton.parentElement
          let searchSlot = builtins?.previousElementSibling
          if (!searchSlot || !searchSlot.querySelector?.('button[aria-expanded]')) {
            searchSlot = [...header.children].find((child) => child.querySelector?.('button[aria-expanded]')) ?? null
          }
          if (!searchSlot) continue
          let toolbar = header.querySelector('[data-qc-toolbar]')
          if (!toolbar) toolbar = createToolbar()
          if (toolbar.parentElement !== searchSlot) searchSlot.insertBefore(toolbar, searchSlot.firstChild)
          toolbar.querySelector('.qc-header-confirm span')?.replaceChildren(document.createTextNode(labels.confirmDelete))
          const searchButton = searchSlot.querySelector('button[aria-expanded]')
          toolbar.style.display = searchButton?.getAttribute('aria-expanded') === 'true' ? 'none' : ''
          updateToolbar(toolbar)
        }
      }

      function syncRows() {
        const rows = document.querySelectorAll('[data-row-key^="session:"]')
        for (const row of rows) {
          const key = row.getAttribute('data-row-key') ?? ''
          const sessionId = key.slice('session:'.length)
          const slot = row.firstElementChild
          if (!slot || slot.tagName !== 'SPAN') continue
          const archived = state.mode && state.archived.has(sessionId)
          let checkbox = slot.querySelector(':scope > input[data-qc-checkbox]')
          if (!archived) {
            if (checkbox) checkbox.remove()
            if (slot.hasAttribute('data-qc-slot')) slot.removeAttribute('data-qc-slot')
            if (row.hasAttribute('data-qc-selected')) row.removeAttribute('data-qc-selected')
            continue
          }
          if (!checkbox) {
            checkbox = document.createElement('input')
            checkbox.type = 'checkbox'
            checkbox.className = 'qc-native-checkbox'
            checkbox.setAttribute('data-qc-checkbox', 'true')
            checkbox.setAttribute('data-session-id', sessionId)
            checkbox.draggable = false
            checkbox.addEventListener('click', (event) => event.stopPropagation())
            checkbox.addEventListener('dblclick', (event) => event.stopPropagation())
            checkbox.addEventListener('pointerdown', (event) => event.stopPropagation())
            checkbox.addEventListener('dragstart', (event) => event.preventDefault())
            checkbox.addEventListener('change', (event) => {
              event.stopPropagation()
              toggleSession(sessionId, event.currentTarget.checked === true)
            })
            slot.insertBefore(checkbox, slot.firstChild)
          }
          slot.setAttribute('data-qc-slot', 'true')
          checkbox.checked = state.selected.has(sessionId)
          checkbox.disabled = state.busy
          checkbox.setAttribute('aria-label', text().selectSession)
          checkbox.title = text().selectSession
          if (state.selected.has(sessionId)) row.setAttribute('data-qc-selected', 'true')
          else row.removeAttribute('data-qc-selected')
        }
      }

      function findMenuButton(menu, label) {
        const wanted = normalizeLabel(label)
        if (wanted === '') return null
        for (const button of menu.querySelectorAll('button[role="menuitem"]')) {
          if (normalizeLabel(button.textContent).includes(wanted)) return button
        }
        return null
      }

      function injectFilterMenu(menu, labels) {
        if (menu.querySelector('[data-qc-filter-wrap]')) return
        const buttons = [...menu.querySelectorAll('button[role="menuitem"]')]
        const hide = buttons.find((button) => normalizeLabel(button.textContent).includes(normalizeLabel(nativeLabel('hideArchived'))))
        const show = buttons.find((button) => normalizeLabel(button.textContent).includes(normalizeLabel(nativeLabel('showArchived'))))
        const only = buttons.find((button) => normalizeLabel(button.textContent).includes(normalizeLabel(nativeLabel('onlyArchived'))))
        if (!hide || !show || !only) return
        const wrapper = only.parentElement
        const container = wrapper?.parentElement
        if (!wrapper || !container) return
        for (const oldSep of [...menu.querySelectorAll('[data-qc-filter-sep]')]) oldSep.remove()
        const originalSeparator = menu.querySelector('[role="separator"]')
        if (originalSeparator) {
          const separator = originalSeparator.cloneNode(true)
          separator.setAttribute('data-qc-filter-sep', 'true')
          separator.setAttribute('data-qc-owned', 'filter-sep')
          container.appendChild(separator)
        }
        const clone = wrapper.cloneNode(true)
        clone.setAttribute('data-qc-filter-wrap', 'true')
        clone.setAttribute('data-qc-owned', 'filter-wrap')
        const button = clone.querySelector('button[role="menuitem"]')
        if (!button) {
          clone.remove()
          return
        }
        button.classList.add('qc-filter-menu-item')
        button.setAttribute('data-qc-filter-item', 'true')
        button.removeAttribute('aria-keyshortcuts')
        button.setAttribute('aria-label', labels.filterAction)
        button.innerHTML = `<span class="qc-menu-icon" aria-hidden="true">${TRASH_SVG}</span><span class="qc-menu-label"></span>`
        const label = button.querySelector('.qc-menu-label')
        if (label) label.textContent = labels.filterAction
        button.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (!activeController || activeController.getState().busy) return
          activeController.enterMode()
          if (show.isConnected === true && show.disabled !== true) {
            show.click()
          } else {
            activeController.showToast('error', text().filterFailed, 5000)
          }
        })
        container.appendChild(clone)
      }

      function syncMenus() {
        const labels = text()
        const menus = document.querySelectorAll('[role="menu"]')
        for (const menu of menus) injectFilterMenu(menu, labels)
      }

      function sync() {
        if (!installed || disposed) return
        const activeObserver = observer
        activeObserver?.disconnect()
        try {
          syncHeader()
          syncRows()
          syncMenus()
        } finally {
          if (installed && !disposed) {
            activeObserver?.observe(document.body ?? document.documentElement, {
              subtree: true,
              childList: true,
              attributes: true,
              attributeFilter: ['class', 'data-row-key', 'aria-expanded', 'aria-hidden'],
            })
          }
        }
      }

      function onWorkspaceChange() {
        refreshArchived()
      }

      let unsubscribeWorkspace = null

      function install() {
        if (installed || disposed || typeof document === 'undefined') return () => {}
        installed = true
        styleElement = document.createElement('style')
        styleElement.id = 'qc-runtime-style'
        styleElement.setAttribute('data-qc-owned', 'style')
        styleElement.textContent = CSS
        document.head.appendChild(styleElement)
        const workspaces = ctx.workspaces?.list
        if (typeof workspaces?.subscribe === 'function') {
          unsubscribeWorkspace = workspaces.subscribe(onWorkspaceChange)
        }
        if (typeof MutationObserver === 'function') {
          observer = new MutationObserver(() => scheduleSync())
          observer.observe(document.body ?? document.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['class', 'data-row-key', 'aria-expanded', 'aria-hidden'],
          })
        }
        refreshArchived()
        sync()
        return dispose
      }

      function dispose() {
        if (disposed) return
        disposed = true
        installed = false
        if (syncTimer !== 0) window.clearTimeout(syncTimer)
        if (toastTimer !== 0) window.clearTimeout(toastTimer)
        if (filterRestoreTimer !== 0) window.clearTimeout(filterRestoreTimer)
        syncTimer = 0
        toastTimer = 0
        filterRestoreTimer = 0
        observer?.disconnect()
        observer = null
        try {
          unsubscribeWorkspace?.()
        } catch {
          /* ignore disposal errors */
        }
        unsubscribeWorkspace = null
        if (typeof document !== 'undefined') {
          for (const node of [...document.querySelectorAll('[data-qc-owned]')]) node.remove()
          for (const node of [...document.querySelectorAll('[data-qc-checkbox]')]) node.remove()
          for (const node of [...document.querySelectorAll('[data-qc-slot]')]) node.removeAttribute('data-qc-slot')
          for (const node of [...document.querySelectorAll('[data-qc-selected]')]) node.removeAttribute('data-qc-selected')
        }
        styleElement = null
        listeners.clear()
      }

      const controller = {
        install,
        dispose,
        getState,
        subscribe,
        enterMode,
        exitMode,
        toggleSession,
        deleteSingle,
        cancelWarning,
        confirmWarning,
        dismissToast,
        showToast,
      }
      activeController = controller
      return controller
    }

    return {
      inject: ['slots', 'workspaces', 'sessions', 'locale'],
      internals: { readApiPayload, relationRows, normalizeLabel, shouldRestoreArchivedFilter, createController },
      apply(ctx) {
        hostContext = ctx
        const controller = createController(ctx)
        activeController = controller
        ctx.slots.inject('sidebar.workspaces.session.menu.item', () =>
          ctx.slots.register(
            { name: 'sidebar.workspaces.session.menu.item', id: MENU_ID, order: MENU_ORDER },
            DeleteArchivedMenuItem,
          ),
        )
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({ name: 'shell.overlay', id: OVERLAY_ID, order: OVERLAY_ORDER }, DeleteWarningOverlay),
        )
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => controller.install(), 'DSH-Quickly-clear: workspace controls')
        } else {
          controller.install()
        }
        return () => {
          controller.dispose()
          if (activeController === controller) activeController = null
          if (hostContext === ctx) hostContext = null
        }
      },
    }
  },
})
