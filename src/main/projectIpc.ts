import { requireFeature } from './license'
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { IPC } from '../shared/ipc'
import { listLogs, verifyLog } from './sessions/logStore'
import { isLogOpen } from './sessions/sessionLog'
import type { ProjectStore } from './store/projects'
import { buildReport, type ReportLog } from './report'

const isObj = (p: unknown): p is Record<string, unknown> => typeof p === 'object' && p !== null
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Documents, or home when Windows cannot say where it is. */
function docs(): string {
  try {
    return app.getPath('documents')
  } catch {
    return app.getPath('home')
  }
}

export function registerProjectIpc(projects: ProjectStore, logDir: () => string): void {
  ipcMain.handle(IPC.projectsList, () => ({
    projects: projects.list(),
    active: projects.active()?.id ?? null
  }))
  ipcMain.handle(IPC.projectsSave, (_e, p: unknown) => {
    requireFeature('project')
    return projects.save(p)
  })
  ipcMain.handle(IPC.projectsRemove, (_e, p: unknown) => {
    if (isObj(p)) projects.remove(str(p.id))
  })
  ipcMain.handle(IPC.projectsActivate, (_e, p: unknown) => {
    if (!isObj(p)) throw new Error('INVALID_ARGS')
    projects.setActive(p.id === null ? null : str(p.id))
  })
  ipcMain.handle(IPC.evidenceList, (_e, p: unknown) => {
    if (!isObj(p)) throw new Error('INVALID_ARGS')
    return projects.evidence(str(p.id))
  })
  ipcMain.handle(IPC.evidenceAdd, (_e, p: unknown) => {
    if (!isObj(p)) throw new Error('INVALID_ARGS')
    const active = projects.active()
    if (!active) throw new Error('NO_PROJECT')
    return projects.addEvidence(active.id, {
      source: p.source,
      cwd: p.cwd,
      text: p.text,
      image: p.image,
      note: p.note
    })
  })
  ipcMain.handle(IPC.evidenceNote, (_e, p: unknown) => {
    if (!isObj(p)) throw new Error('INVALID_ARGS')
    projects.noteEvidence(str(p.id), str(p.evidenceId), p.note, p.severity)
  })
  ipcMain.handle(IPC.captureScreenshot, async (e, p: unknown) => {
    if (!isObj(p)) throw new Error('INVALID_ARGS')
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) throw new Error('NOT_READY')
    const r = {
      x: Math.max(0, Math.round(Number(p.x) || 0)),
      y: Math.max(0, Math.round(Number(p.y) || 0)),
      width: Math.max(1, Math.round(Number(p.width) || 1)),
      height: Math.max(1, Math.round(Number(p.height) || 1))
    }
    const img = await w.webContents.capturePage(r)
    return img.toPNG().toString('base64')
  })
  ipcMain.handle(IPC.evidenceRemove, (_e, p: unknown) => {
    if (!isObj(p)) throw new Error('INVALID_ARGS')
    projects.removeEvidence(str(p.id), str(p.evidenceId))
  })
  ipcMain.handle(IPC.projectReport, async (e, p: unknown) => {
    if (!isObj(p) || (p.format !== 'markdown' && p.format !== 'html'))
      throw new Error('INVALID_ARGS')
    const project = projects.list().find((x) => x.id === p.id)
    if (!project) throw new Error('INVALID_ARGS')
    const dir = logDir()
    const entries = listLogs(dir)
    const logs: ReportLog[] = []
    for (const name of project.logs) {
      const l = entries.find((x) => x.name === name)
      if (!l) continue
      let sha: string | null = null
      try {
        sha =
          fs
            .readFileSync(path.join(dir, name + '.sha256'), 'utf8')
            .trim()
            .split(/\s+/)[0] || null
      } catch {
        /* not sealed */
      }
      const open = isLogOpen(path.join(dir, name))
      logs.push({
        name,
        label: l.label,
        started: l.started,
        size: l.size,
        sha256: sha,
        verdict: open ? 'open' : await verifyLog(dir, name)
      })
    }
    const ext = p.format === 'html' ? 'html' : 'md'
    const safe = project.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 60) || 'report' // eslint-disable-line no-control-regex
    const opts: Electron.SaveDialogOptions = {
      title: 'Export report',
      defaultPath: path.join(
        docs(),
        `${safe}-report-${new Date().toISOString().slice(0, 10)}.${ext}`
      ),
      filters: [
        p.format === 'html'
          ? { name: 'HTML', extensions: ['html'] }
          : { name: 'Markdown', extensions: ['md'] }
      ]
    }
    const w = BrowserWindow.fromWebContents(e.sender)
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    const out = buildReport({
      project,
      evidence: projects.evidence(project.id),
      logs,
      format: p.format,
      redact: p.redact !== false,
      now: new Date(),
      app: app.getVersion()
    })
    fs.writeFileSync(r.filePath, out.text, 'utf8')
    return { redacted: out.redacted }
  })
}
