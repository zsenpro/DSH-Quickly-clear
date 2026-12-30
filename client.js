/**
 * Client half of DSH-Quickly-clear.
 *
 * Two surfaces:
 *   - a row in an archived Session's "..." menu;
 *   - a shell overlay where archived conversations can be selected in bulk,
 *     checked for shared content/artifacts, and permanently deleted.
 *
 * Deleting never reloads the page. DSH's workspace stream drops the archived
 * ids and ctx.sessions.refresh() removes the rows from the session catalog.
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

    const TEXT = {
      zh: {
        menuLabel: '删除对话',
        title: '管理已归档对话',
        subtitle: '选择要永久删除的已归档对话，并查看它们是否关联其他对话的内容或产物。',
        untitled: '未命名对话',
        loading: '正在读取已归档对话…',
        empty: '没有可删除的已归档对话。',
        selectAll: '全选',
        clearAll: '取消全选',
        selected: (count) => `已选 ${count} 条`,
        messages: '条消息',
        attachments: '个附件',
        artifacts: '个产物',
        checking: '正在检查关联…',
        noRelations: '未发现与其他对话的关联。',
        progressTitle: '删除前检查结果',
        progressLine: (count) => `即将删除 ${count} 条已归档对话：`,
        warningsTitle: (count) => `发现 ${count} 条关联提示，是否仍要删除？`,
        warningIntro: '以下内容可能仍被未归档或保留下来的对话使用。共享文件不会被删除，但对话记录本身永久删除。',
        keep: '取消',
        close: '关闭',
        next: '下一步：确认删除',
        back: '返回列表',
        confirm: '永久删除所选对话',
        confirmWithWarnings: '仍然删除所选对话',
        pending: '正在删除…',
        deleting: '正在清理会话、缓存和独占附件…',
        done: (count) => `已删除 ${count} 条对话，界面已更新。`,
        failed: '删除失败',
        someFailed: '部分对话删除失败',
        cleanupFailed: '对话已删除，但部分残留文件未能清理',
        scanUnknown: '无法完整检查',
        relationUnarchived: '未归档对话',
        relationArchived: '其他已归档对话',
        relationLineage: (title, detail, archived) => `「${title}」（${archived ? '其他已归档对话' : '未归档对话'}）是${detail}。`,
        relationAttachment: (title, sha, archived) => `「${title}」（${archived ? '其他已归档对话' : '未归档对话'}）共享同一附件 sha256:${sha.slice(0, 12)}…。`,
        relationArtifact: (title, path, archived) => `「${title}」（${archived ? '其他已归档对话' : '未归档对话'}）也在使用文件 ${path}。`,
        relationCascade: (title, archived) => `「${title}」（${archived ? '已归档' : '未归档'}）是它的子对话，会随根对话一起删除。`,
        relationScanError: (detail) => `无法完整检查该对话内容：${detail}`,
        details: '删除范围',
        scope: '将删除：会话记录、日志、归档/置顶/工作区登记、投影缓存，以及只被所选对话引用的附件副本。共享附件和磁盘工作文件会保留。',
        noSessions: '请先选择至少一条已归档对话。',
        escape: '按 Esc 取消',
        closeBusy: '删除中，暂不能关闭',
      },
      en: {
        menuLabel: 'Delete conversation',
        title: 'Manage archived conversations',
        subtitle: 'Select archived conversations to delete permanently and check whether their content or artifacts relate to other conversations.',
        untitled: 'Untitled conversation',
        loading: 'Reading archived conversations…',
        empty: 'There are no archived conversations to delete.',
        selectAll: 'Select all',
        clearAll: 'Clear all',
        selected: (count) => `${count} selected`,
        messages: 'messages',
        attachments: 'attachments',
        artifacts: 'artifacts',
        checking: 'Checking relations…',
        noRelations: 'No content or artifact relations found with other conversations.',
        progressTitle: 'Pre-deletion check',
        progressLine: (count) => `About to delete ${count} archived conversation(s):`,
        warningsTitle: (count) => `${count} related item(s) found. Delete anyway?`,
        warningIntro: 'These items may still be used by unarchived or remaining conversations. Shared files stay on disk, but the selected conversation records are deleted permanently.',
        keep: 'Cancel',
        close: 'Close',
        next: 'Next: confirm deletion',
        back: 'Back to list',
        confirm: 'Delete selected permanently',
        confirmWithWarnings: 'Delete selected anyway',
        pending: 'Deleting…',
        deleting: 'Removing sessions, caches and exclusive attachments…',
        done: (count) => `Deleted ${count} conversation(s). The interface is updated.`,
        failed: 'Delete failed',
        someFailed: 'Some conversations could not be deleted',
        cleanupFailed: 'Conversations were deleted, but some residual files could not be cleaned up',
        scanUnknown: 'Inspection incomplete',
        relationUnarchived: 'Unarchived conversation',
        relationArchived: 'Other archived conversation',
        relationLineage: (title, detail, archived) => `"${title}" (${archived ? 'other archived conversation' : 'unarchived conversation'}) is ${detail}.`,
        relationAttachment: (title, sha, archived) => `"${title}" (${archived ? 'other archived conversation' : 'unarchived conversation'}) shares attachment sha256:${sha.slice(0, 12)}… .`,
        relationArtifact: (title, path, archived) => `"${title}" (${archived ? 'other archived conversation' : 'unarchived conversation'}) also uses file ${path}.`,
        relationCascade: (title, archived) => `"${title}" (${archived ? 'archived' : 'unarchived'}) is a child conversation and will be deleted with its root.`,
        relationScanError: (detail) => `This conversation could not be fully inspected: ${detail}`,
        details: 'Deletion scope',
        scope: 'Removes: session records, logs, archive/pin/workspace entries, projection cache, and attachment copies referenced only by the selected conversations. Shared attachments and workspace files stay on disk.',
        noSessions: 'Select at least one archived conversation first.',
        escape: 'Press Esc to cancel',
        closeBusy: 'Deletion in progress; the dialog cannot close yet',
      },
    }

    function text() {
      try {
        const active = hostContext.locale.getLocale().active
        return typeof active === 'string' && active.toLowerCase().startsWith('zh') ? TEXT.zh : TEXT.en
      } catch {
        return TEXT.en
      }
    }

    function apiUrl(method) {
      const base = new URL(document.baseURI)
      const path = base.pathname
      const directory = path.endsWith('/') ? path : path.slice(0, path.lastIndexOf('/') + 1)
      return `${base.origin}${directory}DSH-Quickly-clear/api/${method}`
    }

    /* --------------------------------------------------------- shared state -- */

    const pending = {
      value: null,
      listeners: new Set(),
      set(next) {
        pending.value = next
        for (const listener of [...pending.listeners]) listener()
      },
      subscribe(listener) {
        pending.listeners.add(listener)
        return () => pending.listeners.delete(listener)
      },
    }

    function usePending() {
      const [, bump] = React.useState(0)
      React.useEffect(() => pending.subscribe(() => bump((value) => value + 1)), [])
      return pending.value
    }

    function isArchived(snapshot, sessionId) {
      const ids = snapshot?.archivedSessionIds
      if (ids === undefined || ids === null) return false
      if (typeof ids.has === 'function') return ids.has(sessionId)
      if (Array.isArray(ids)) return ids.includes(sessionId)
      return false
    }

    /* ----------------------------------------------------------------- icon -- */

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
.${ROW_CLASS}{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:7px 10px;border:0;border-radius:7px;background:transparent;cursor:pointer;text-align:left;font:13px/1.35 system-ui,"Segoe UI",sans-serif;color:var(--dsw-alias-label-primary,#ededed);transition:background 110ms ease,color 110ms ease;}
.${ROW_CLASS}:hover,.${ROW_CLASS}:focus-visible{background:color-mix(in oklab,var(--dsw-alias-label-primary,#ededed) 9%,transparent);outline:none;}
.${ROW_CLASS}:hover{color:var(--dsw-alias-state-error-primary,#ff5f5f);}
.${ROW_CLASS} svg{flex:none;}
.${ROW_CLASS}-label{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.qc-layer{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,0.46);box-sizing:border-box;}
.qc-card{width:min(660px,100%);max-height:min(82vh,760px);display:flex;flex-direction:column;gap:10px;padding:18px;border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.35));background:var(--dsw-alias-bg-overlay,#1f1f22);box-shadow:0 22px 60px rgba(0,0,0,0.46);color:var(--dsw-alias-label-primary,#ededed);font:13px/1.5 system-ui,"Segoe UI",sans-serif;box-sizing:border-box;}
.qc-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;}
.qc-title{font-size:15px;font-weight:600;}
.qc-subtitle{font-size:12px;color:var(--dsw-alias-label-secondary,#9a9a9a);margin-top:2px;}
.qc-close{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#9a9a9a);font-size:20px;line-height:1;padding:2px 6px;border-radius:6px;cursor:pointer;}
.qc-close:hover:not(:disabled){background:color-mix(in oklab,var(--dsw-alias-label-primary,#ededed) 10%,transparent);color:var(--dsw-alias-label-primary,#ededed);}
.qc-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary,#9a9a9a);}
.qc-link{border:0;background:transparent;color:var(--dsw-alias-label-primary,#ededed);text-decoration:underline;cursor:pointer;padding:2px 4px;font:inherit;border-radius:4px;}
.qc-link:disabled{opacity:.5;cursor:default;}
.qc-list{display:flex;flex-direction:column;gap:6px;overflow-y:auto;min-height:72px;max-height:42vh;padding:1px;}
.qc-row{display:flex;align-items:flex-start;gap:10px;padding:9px 10px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,0.25));background:var(--dsw-alias-bg-layer-1,#26262a);cursor:pointer;}
.qc-row:hover{background:color-mix(in oklab,var(--dsw-alias-label-primary,#ededed) 6%,var(--dsw-alias-bg-layer-1,#26262a));}
.qc-row input[type=checkbox]{margin:3px 0 0;accent-color:var(--dsw-alias-state-error-primary,#ff5f5f);flex:none;}
.qc-row-main{min-width:0;flex:1 1 auto;}
.qc-row-title{font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.qc-row-meta{font-size:11.5px;color:var(--dsw-alias-label-secondary,#9a9a9a);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.qc-badge{display:inline-block;margin-left:6px;padding:0 5px;border-radius:4px;font-size:10.5px;color:var(--dsw-alias-state-error-primary,#ff5f5f);border:1px solid color-mix(in oklab,var(--dsw-alias-state-error-primary,#ff5f5f) 45%,transparent);}
.qc-box{padding:10px 12px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,0.25));background:var(--dsw-alias-bg-layer-1,#26262a);font-size:12.5px;}
.qc-warning{border-color:color-mix(in oklab,var(--dsw-alias-state-warning-primary,#d29922) 55%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-warning-primary,#d29922) 9%,var(--dsw-alias-bg-layer-1,#26262a));}
.qc-box-title{font-weight:600;margin-bottom:4px;}
.qc-listbullets{margin:4px 0 0;padding-left:18px;max-height:26vh;overflow-y:auto;}
.qc-listbullets li{margin:2px 0;}
.qc-error{font-size:12px;color:var(--dsw-alias-state-error-primary,#ff5f5f);white-space:pre-wrap;}
.qc-status{font-size:12px;color:var(--dsw-alias-label-secondary,#9a9a9a);}
.qc-scope{font-size:11.5px;color:var(--dsw-alias-label-secondary,#9a9a9a);}
.qc-footer{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:2px;}
.qc-button{padding:7px 14px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,0.35));background:transparent;color:var(--dsw-alias-label-primary,#ededed);font:13px/1.2 system-ui,"Segoe UI",sans-serif;cursor:pointer;}
.qc-button:hover:not(:disabled){background:color-mix(in oklab,var(--dsw-alias-label-primary,#ededed) 8%,transparent);}
.qc-button:disabled{opacity:.55;cursor:default;}
.qc-button-danger{border-color:var(--dsw-alias-state-error-primary,#ff5f5f);background:color-mix(in oklab,var(--dsw-alias-state-error-primary,#ff5f5f) 16%,transparent);color:var(--dsw-alias-state-error-primary,#ff5f5f);}
.qc-spinner{display:inline-block;width:11px;height:11px;margin-right:6px;vertical-align:-1px;border-radius:50%;border:2px solid color-mix(in oklab,var(--dsw-alias-label-secondary,#9a9a9a) 35%,transparent);border-top-color:var(--dsw-alias-label-primary,#ededed);animation:qc-spin .8s linear infinite;}
@keyframes qc-spin{to{transform:rotate(360deg)}}
@media (max-width:560px){.qc-layer{padding:12px}.qc-card{max-height:92vh;padding:14px}.qc-list{max-height:36vh}}
`

    const ROW_FRAME = { borderTop: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.25))', paddingTop: '9px' }

    /* -------------------------------------------------------------- the row -- */

    function DeleteArchivedMenuItem(props) {
      const { sessionId, displayTitle, useMenuOpenState, useWorkspaces } = props
      const [, setMenuOpen] = typeof useMenuOpenState === 'function' ? useMenuOpenState() : [false, () => {}]
      const archived = typeof useWorkspaces === 'function' ? useWorkspaces((state) => isArchived(state, sessionId)) : false
      if (archived !== true) return null
      const labels = text()
      return h(
        React.Fragment,
        null,
        h('style', { key: 'qc-style-menu' }, CSS),
        h(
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
              pending.set({ sessionId, title: displayTitle ?? '' })
            },
          },
          h(TrashIcon, null),
          h('span', { className: `${ROW_CLASS}-label` }, labels.menuLabel),
        ),
      )
    }

    /* ----------------------------------------------------------- the dialog -- */

    const EMPTY_ANALYSIS = { relations: {}, sessions: [], cascade: {}, scanErrors: {} }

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
      return session.title && session.title !== '' ? session.title : labels.untitled
    }

    function DeleteArchivedDialog() {
      const request = usePending()
      const [phase, setPhase] = React.useState('list')
      const [sessions, setSessions] = React.useState([])
      const [selected, setSelected] = React.useState([])
      const [loading, setLoading] = React.useState(false)
      const [analyzing, setAnalyzing] = React.useState(false)
      const [analysis, setAnalysis] = React.useState(EMPTY_ANALYSIS)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [status, setStatus] = React.useState(null)
      const cancelRef = React.useRef(null)
      const selectedIds = React.useMemo(() => [...selected], [selected])

      const loadList = React.useCallback(async (preselectId) => {
        setLoading(true)
        setError(null)
        try {
          const response = await fetch(apiUrl('list'), { method: 'GET', cache: 'no-store' })
          const payload = await response.json()
          if (payload === null || payload.ok !== true) {
            setError(payload?.error?.message ?? `HTTP ${response.status}`)
            setSessions([])
            return
          }
          const list = Array.isArray(payload.sessions) ? payload.sessions : []
          setSessions(list)
          setSelected(preselectId && list.some((item) => item.id === preselectId) ? [preselectId] : [])
        } catch (failure) {
          setError(failure?.message ?? String(failure))
        } finally {
          setLoading(false)
        }
      }, [])

      const close = React.useCallback(() => {
        if (busy === true) return
        pending.set(null)
        setPhase('list')
        setError(null)
        setStatus(null)
        setAnalysis(EMPTY_ANALYSIS)
      }, [busy])

      const openRequest = request?.sessionId ?? null
      const requestRef = React.useRef(null)
      React.useEffect(() => {
        if (openRequest === null) {
          requestRef.current = null
          return
        }
        if (requestRef.current === openRequest) return
        requestRef.current = openRequest
        setPhase('list')
        setError(null)
        setStatus(null)
        setAnalysis(EMPTY_ANALYSIS)
        setSessions([])
        setSelected([])
        void loadList(openRequest)
      }, [openRequest, loadList])

      React.useEffect(() => {
        if (request === null) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            close()
          }
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [request, close])

      React.useEffect(() => {
        if (request === null) return undefined
        const focus = window.setTimeout(() => cancelRef.current?.focus?.(), 0)
        return () => window.clearTimeout(focus)
      }, [request, phase])

      // Whenever the selection changes, check relations for the fresh set.
      React.useEffect(() => {
        if (request === null || selectedIds.length === 0) {
          setAnalysis(EMPTY_ANALYSIS)
          setAnalyzing(false)
          return undefined
        }
        let cancelled = false
        setAnalyzing(true)
        const timer = window.setTimeout(async () => {
          try {
            const response = await fetch(apiUrl('inspect'), {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionIds: selectedIds }),
            })
            const payload = await response.json()
            if (cancelled) return
            if (payload?.ok === true) {
              const inspected = Array.isArray(payload.sessions) ? payload.sessions : []
              setAnalysis({
                relations: payload.relations ?? {},
                sessions: inspected,
                cascade: payload.cascade ?? {},
                scanErrors: payload.scanErrors ?? {},
              })
              setSessions((current) => current.map((item) => {
                const info = inspected.find((entry) => entry.id === item.id)
                return info === undefined
                  ? item
                  : {
                      ...item,
                      messageCount: info.messageCount,
                      attachmentCount: info.attachmentCount,
                      artifactCount: info.artifactCount,
                      scanError: info.scanError,
                    }
              }))
            } else {
              setError(payload?.error?.message ?? `HTTP ${response.status}`)
            }
          } catch (failure) {
            if (!cancelled) setError(failure?.message ?? String(failure))
          } finally {
            if (!cancelled) setAnalyzing(false)
          }
        }, 180)
        return () => {
          cancelled = true
          window.clearTimeout(timer)
        }
      }, [request, selectedIds])

      if (request === null) return null
      const labels = text()
      const selectedSet = new Set(selected)
      const selectedSessions = sessions.filter((item) => selectedSet.has(item.id))
      const relationList = relationRows(analysis, labels)
      const hasRelations = relationList.length > 0
      const allSelected = sessions.length > 0 && selected.length === sessions.length

      const toggle = (id) => {
        setStatus(null)
        setError(null)
        setSelected((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]))
      }

      const toggleAll = () => {
        setStatus(null)
        setError(null)
        setSelected(allSelected ? [] : sessions.map((item) => item.id))
      }

      const next = () => {
        if (selected.length === 0) {
          setError(labels.noSessions)
          return
        }
        setStatus(null)
        setError(null)
        setPhase('confirm')
      }

      const confirm = async () => {
        setBusy(true)
        setError(null)
        setStatus(labels.deleting)
        try {
          const response = await fetch(apiUrl('delete'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionIds: selectedIds, acknowledgeRelations: hasRelations }),
          })
          const payload = await response.json()
          if (payload?.ok !== true) {
            if (payload?.error?.code === 'relations-detected') {
              const inspected = Array.isArray(payload.sessions) ? payload.sessions : []
              setAnalysis({
                relations: payload.relations ?? {},
                sessions: inspected,
                cascade: payload.cascade ?? {},
                scanErrors: {},
              })
              setSessions((current) => current.map((item) => {
                const info = inspected.find((entry) => entry.id === item.id)
                return info === undefined
                  ? item
                  : {
                      ...item,
                      messageCount: info.messageCount,
                      attachmentCount: info.attachmentCount,
                      artifactCount: info.artifactCount,
                      scanError: info.scanError,
                    }
              }))
              setError(`${labels.failed}: ${payload.error.message}`)
              setStatus(null)
              return
            }
            const detail = payload?.error?.message ?? `HTTP ${response.status}`
            setError(`${labels.failed}: ${detail}`)
            setStatus(null)
            return
          }
          const deleted = Array.isArray(payload.deleted) ? payload.deleted : []
          const failures = Array.isArray(payload.failures) ? payload.failures : []
          const cleanupFailures = Array.isArray(payload.cleanupFailures) ? payload.cleanupFailures : []
          const remaining = sessions.filter((item) => !deleted.includes(item.id))
          setSessions(remaining)
          setSelected([])
          setAnalysis(EMPTY_ANALYSIS)
          try {
            await hostContext?.sessions?.refresh?.()
          } catch {
            /* the workspace stream still drops the deleted rows */
          }
          if (failures.length > 0) {
            setPhase('list')
            const lines = failures.map((item) => `${item.sessionId}: ${item.error?.message ?? 'failed'}`)
            setError(`${labels.someFailed}:\n${lines.join('\n')}`)
            setStatus(deleted.length > 0 ? labels.done(deleted.length) : null)
            return
          }
          if (cleanupFailures.length > 0) {
            setPhase('list')
            const lines = cleanupFailures.map((item) => `${item.path ?? '?'}: ${item.error?.message ?? 'failed'}`)
            setError(`${labels.cleanupFailed}:\n${lines.join('\n')}`)
            setStatus(labels.done(deleted.length))
            return
          }
          setStatus(labels.done(deleted.length))
          if (remaining.length === 0) {
            pending.set(null)
            setPhase('list')
          } else {
            setPhase('list')
          }
        } catch (failure) {
          setError(`${labels.failed}: ${failure?.message ?? String(failure)}`)
          setStatus(null)
        } finally {
          setBusy(false)
        }
      }

      const header = h(
        'div',
        { className: 'qc-header' },
        h(
          'div',
          null,
          h('div', { className: 'qc-title' }, labels.title),
          h('div', { className: 'qc-subtitle' }, labels.subtitle),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'qc-close',
            'aria-label': labels.close,
            title: busy ? labels.closeBusy : labels.close,
            disabled: busy,
            onClick: close,
          },
          '×',
        ),
      )

      const listView = h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'qc-toolbar' },
          h(
            'button',
            { type: 'button', className: 'qc-link', disabled: loading || busy || sessions.length === 0, onClick: toggleAll },
            allSelected ? labels.clearAll : labels.selectAll,
          ),
          h('span', null, labels.selected(selected.length)),
          analyzing ? h('span', null, h('span', { className: 'qc-spinner' }), labels.checking) : null,
        ),
        loading
          ? h('div', { className: 'qc-status' }, h('span', { className: 'qc-spinner' }), labels.loading)
          : sessions.length === 0
            ? h('div', { className: 'qc-box' }, labels.empty)
            : h(
                'div',
                { className: 'qc-list', role: 'group', 'aria-label': labels.title },
                sessions.map((session) => {
                  const checked = selectedSet.has(session.id)
                  const relationCount = analysis?.relations?.[session.id]?.length ?? 0
                  const date = session.createdAt ? new Date(session.createdAt).toLocaleString() : ''
                  const meta = [
                    date,
                    session.messageCount !== undefined ? `${session.messageCount} ${labels.messages}` : null,
                    session.attachmentCount ? `${session.attachmentCount} ${labels.attachments}` : null,
                    session.artifactCount ? `${session.artifactCount} ${labels.artifacts}` : null,
                  ].filter(Boolean).join(' · ')
                  return h(
                    'label',
                    { key: session.id, className: 'qc-row', 'data-quickly-clear-session': session.id },
                    h('input', {
                      type: 'checkbox',
                      checked,
                      disabled: busy,
                      onChange: () => toggle(session.id),
                    }),
                    h(
                      'div',
                      { className: 'qc-row-main' },
                      h(
                        'div',
                        { className: 'qc-row-title', title: sessionTitle(session, labels) },
                        sessionTitle(session, labels),
                        checked && relationCount > 0 && !analyzing
                          ? h('span', { className: 'qc-badge' }, `${relationCount}`)
                          : null,
                      ),
                      meta === '' ? null : h('div', { className: 'qc-row-meta' }, meta),
                    ),
                  )
                }),
              ),
        error === null ? null : h('div', { className: 'qc-error' }, error),
        status === null ? null : h('div', { className: 'qc-status' }, status),
        h('div', { className: 'qc-scope' }, labels.scope),
        h(
          'div',
          { className: 'qc-footer' },
          h('button', { type: 'button', ref: cancelRef, className: 'qc-button', disabled: busy, onClick: close, title: labels.escape }, labels.keep),
          h(
            'button',
            {
              type: 'button',
              className: 'qc-button qc-button-danger',
              disabled: busy || loading || analyzing || selected.length === 0,
              onClick: next,
            },
            labels.next,
          ),
        ),
      )

      const confirmView = h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'qc-box' },
          h('div', { className: 'qc-box-title' }, labels.progressTitle),
          h('div', null, labels.progressLine(selected.length)),
          h(
            'ul',
            { className: 'qc-listbullets' },
            selectedSessions.map((session) => h('li', { key: session.id }, sessionTitle(session, labels))),
          ),
        ),
        analyzing
          ? h('div', { className: 'qc-status' }, h('span', { className: 'qc-spinner' }), labels.checking)
          : hasRelations
            ? h(
                'div',
                { className: 'qc-box qc-warning', role: 'alert' },
                h('div', { className: 'qc-box-title' }, labels.warningsTitle(relationList.length)),
                h('div', null, labels.warningIntro),
                h(
                  'ul',
                  { className: 'qc-listbullets' },
                  relationList.map((row) => h('li', { key: row.key }, row.text)),
                ),
              )
            : h('div', { className: 'qc-box' }, labels.noRelations),
        error === null ? null : h('div', { className: 'qc-error' }, error),
        status === null ? null : h('div', { className: 'qc-status' }, status),
        h('div', { className: 'qc-scope' }, labels.scope),
        h(
          'div',
          { className: 'qc-footer' },
          h('button', { type: 'button', className: 'qc-button', disabled: busy, onClick: () => { setPhase('list'); setError(null); setStatus(null) } }, labels.back),
          h(
            'button',
            {
              type: 'button',
              className: 'qc-button qc-button-danger',
              disabled: busy || analyzing || selected.length === 0,
              onClick: confirm,
            },
            busy ? labels.pending : hasRelations ? labels.confirmWithWarnings : labels.confirm,
          ),
        ),
      )

      return h(
        React.Fragment,
        null,
        h('style', { key: 'qc-style-dialog' }, CSS),
        h(
          'div',
          {
            className: 'qc-layer',
            role: 'presentation',
            onMouseDown: (event) => {
              if (event.target === event.currentTarget) close()
            },
          },
          h(
            'div',
            { className: 'qc-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': labels.title },
            header,
            phase === 'list' ? listView : confirmView,
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'workspaces', 'sessions', 'locale'],
      apply(ctx) {
        hostContext = ctx
        ctx.slots.inject('sidebar.workspaces.session.menu.item', () =>
          ctx.slots.register(
            { name: 'sidebar.workspaces.session.menu.item', id: MENU_ID, order: MENU_ORDER },
            DeleteArchivedMenuItem,
          ),
        )
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({ name: 'shell.overlay', id: OVERLAY_ID, order: OVERLAY_ORDER }, DeleteArchivedDialog),
        )
        return () => {
          hostContext = null
          pending.set(null)
          pending.listeners.clear()
        }
      },
    }
  },
})
