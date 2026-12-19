export type ChecklistStorageMode = 'browser' | 'local'
export type ChecklistAvailability = { browser: boolean; local: boolean }
export type ChecklistSnapshot = {
  mode: ChecklistStorageMode
  checked: number[]
  availability: ChecklistAvailability
  notice: string
}
export type ChecklistSwitchResult =
  | { ok: true }
  | { ok: false; reason: 'invalid' | 'unavailable' | 'write' | 'mode' }

export const CHECKLIST_MODE_KEY = 'shunlu.checklist-storage.v1'
export const CHECKLIST_DATA_KEY = 'shunlu.checklist-progress.v1'
const PROBE_KEY = 'shunlu.checklist-probe.v1'

function isMode(value: unknown): value is ChecklistStorageMode {
  return value === 'browser' || value === 'local'
}

function validCount(count: number): boolean {
  return Number.isInteger(count) && count >= 1 && count <= 100
}

function storageFor(mode: ChecklistStorageMode): Storage | null {
  try {
    if (typeof window === 'undefined') return null
    return (mode === 'local' ? window.localStorage : window.sessionStorage) ?? null
  } catch {
    return null
  }
}

function normalizeProgress(value: unknown, count: number): number[] | undefined {
  if (!validCount(count) || !Array.isArray(value) || value.length > count) return undefined
  const result: number[] = []
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 0 || item >= count || result.includes(item)) {
      return undefined
    }
    result.push(item)
  }
  return result.sort((a, b) => a - b)
}

export function checklistStorageAvailable(mode: ChecklistStorageMode): boolean {
  if (!isMode(mode)) return false
  try {
    const slot = storageFor(mode)
    if (!slot) return false
    slot.setItem(PROBE_KEY, '1')
    slot.removeItem(PROBE_KEY)
    return true
  } catch {
    return false
  }
}

export function readChecklistMode(): ChecklistStorageMode {
  try {
    if (typeof window === 'undefined') return 'browser'
    return window.localStorage.getItem(CHECKLIST_MODE_KEY) === 'local' ? 'local' : 'browser'
  } catch {
    return 'browser'
  }
}

export function writeChecklistMode(mode: ChecklistStorageMode): boolean {
  if (!isMode(mode)) return false
  try {
    if (typeof window === 'undefined') return false
    const slot = window.localStorage
    slot.setItem(CHECKLIST_MODE_KEY, mode)
    return slot.getItem(CHECKLIST_MODE_KEY) === mode
  } catch {
    return false
  }
}

export function readChecklistProgress(mode: ChecklistStorageMode, count: number): number[] {
  if (!isMode(mode) || !validCount(count)) return []
  const slot = storageFor(mode)
  if (!slot) return []
  let raw: string | null
  try {
    raw = slot.getItem(CHECKLIST_DATA_KEY)
  } catch {
    return []
  }
  if (raw === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    try { slot.removeItem(CHECKLIST_DATA_KEY) } catch { /* Storage may be read-only. */ }
    return []
  }
  const items = normalizeProgress(parsed, count)
  if (!items) {
    try { slot.removeItem(CHECKLIST_DATA_KEY) } catch { /* Storage may be read-only. */ }
    return []
  }
  return items
}

export function writeChecklistProgress(mode: ChecklistStorageMode, checked: number[], count: number): boolean {
  if (!isMode(mode)) return false
  const items = normalizeProgress(checked, count)
  if (!items) return false
  try {
    const slot = storageFor(mode)
    if (!slot) return false
    const text = JSON.stringify(items)
    slot.setItem(CHECKLIST_DATA_KEY, text)
    return slot.getItem(CHECKLIST_DATA_KEY) === text
  } catch {
    return false
  }
}

export function clearChecklistProgress(mode: ChecklistStorageMode): boolean {
  if (!isMode(mode)) return false
  try {
    const slot = storageFor(mode)
    if (!slot) return false
    slot.removeItem(CHECKLIST_DATA_KEY)
    return true
  } catch {
    return false
  }
}

export function loadChecklistSnapshot(count: number): ChecklistSnapshot {
  const availability: ChecklistAvailability = {
    browser: checklistStorageAvailable('browser'),
    local: checklistStorageAvailable('local')
  }
  const requested = readChecklistMode()
  let mode = requested
  let notice = ''
  if (!availability[mode]) {
    const fallback = mode === 'browser' ? 'local' : 'browser'
    if (availability[fallback]) {
      mode = fallback
      notice = requested === 'local'
        ? '当前浏览器禁用了本机持久化存储，已临时使用浏览器缓存；关闭浏览器会话后进度将丢失。'
        : '当前浏览器禁用了浏览器缓存存储，已临时使用本机持久化存储。'
    } else {
      notice = '当前浏览器禁用了本地存储，勾选仅保留在当前页面。'
    }
  } else if (!availability.local) {
    notice = '当前浏览器禁用了本机持久化存储，仅可使用浏览器缓存存储。'
  }
  const checked = validCount(count) && availability[mode] ? readChecklistProgress(mode, count) : []
  return { mode, checked, availability, notice }
}

export function switchChecklistStorage(
  from: ChecklistStorageMode,
  to: ChecklistStorageMode,
  checked: number[],
  count: number
): ChecklistSwitchResult {
  if (!isMode(from) || !isMode(to)) return { ok: false, reason: 'invalid' }
  const items = normalizeProgress(checked, count)
  if (!items) return { ok: false, reason: 'invalid' }
  if (from === to) return { ok: true }
  if (!checklistStorageAvailable(to)) return { ok: false, reason: 'unavailable' }
  if (!writeChecklistProgress(to, items, count)) return { ok: false, reason: 'write' }
  if (!writeChecklistMode(to)) {
    clearChecklistProgress(to)
    return { ok: false, reason: 'mode' }
  }
  clearChecklistProgress(from)
  return { ok: true }
}
