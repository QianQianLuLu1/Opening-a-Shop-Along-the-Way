import { useState } from 'react'
import { useApp } from './store'
import {
  loadChecklistSnapshot,
  switchChecklistStorage,
  writeChecklistProgress,
  type ChecklistAvailability,
  type ChecklistStorageMode
} from './checklistStorage'

export function useChecklistStorage(count: number) {
  const [snapshot] = useState(() => loadChecklistSnapshot(count))
  const [mode, setMode] = useState<ChecklistStorageMode>(snapshot.mode)
  const [done, setDone] = useState<number[]>(snapshot.checked)
  const [availability] = useState<ChecklistAvailability>(snapshot.availability)
  const [error, setError] = useState('')

  function toggle(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= count) return
    const next = done.includes(index)
      ? done.filter(value => value !== index)
      : [...done, index].sort((a, b) => a - b)
    setDone(next)
    const saved = writeChecklistProgress(mode, next, count)
    setError(saved ? '' : '当前浏览器存储不可用，本次勾选仅保留在当前页面；刷新或关闭后将丢失。')
  }

  function switchMode(next: ChecklistStorageMode) {
    if (next === mode) return
    if (!availability[next]) {
      const message = next === 'local'
        ? '当前浏览器禁用了本机持久化存储，无法切换。'
        : '当前浏览器禁用了浏览器缓存存储，无法切换。'
      setError('切换存储方式失败：' + message)
      useApp.getState().toast(message, 'error')
      return
    }
    const result = switchChecklistStorage(mode, next, done, count)
    if (!result.ok) {
      const reason = result.reason === 'unavailable'
        ? '目标存储方式不可用'
        : result.reason === 'invalid'
          ? '当前勾选数据无效'
          : result.reason === 'mode'
            ? '无法保存存储方式偏好'
            : '无法写入目标存储'
      const message = '切换存储方式失败：' + reason + '，当前进度已保留在原存储中。'
      setError(message)
      useApp.getState().toast(message, 'error')
      return
    }
    setMode(next)
    setError('')
    useApp.getState().toast(
      next === 'local'
        ? '已切换到本机持久化存储，当前勾选进度已迁移。'
        : '已切换到浏览器缓存存储，当前勾选进度已迁移；关闭浏览器会话后将丢失。',
      'success'
    )
  }

  return { done, mode, availability, error, toggle, switchMode }
}

function modeNote(mode: ChecklistStorageMode, availability: ChecklistAvailability) {
  if (!availability.browser && !availability.local) {
    return '当前浏览器禁用了本地存储，勾选仅保留在当前页面，刷新或关闭后将丢失。'
  }
  if (!availability.local) {
    return '当前浏览器禁用了本机持久化存储，仅可使用浏览器缓存存储；关闭当前浏览器会话后进度将丢失。'
  }
  if (!availability.browser && mode === 'local') {
    return '当前浏览器禁用了浏览器缓存存储，已临时使用本机持久化存储。'
  }
  return mode === 'local'
    ? '当前为本机持久化存储：关闭浏览器或重启后仍保留；更换浏览器、设备或清除浏览器数据后不会自动同步，需手动迁移。切换存储方式时会立即迁移当前勾选进度。'
    : '当前为浏览器缓存存储：刷新页面仍保留；关闭当前浏览器会话、清除浏览器数据或更换设备后将丢失。切换存储方式时会立即迁移当前勾选进度。'
}

export function ChecklistStorageSettings({
  mode,
  availability,
  error,
  onSwitch
}: {
  mode: ChecklistStorageMode
  availability: ChecklistAvailability
  error: string
  onSwitch: (next: ChecklistStorageMode) => void
}) {
  return (
    <section className="in-storage" aria-label="核验清单存储方式">
      <h3>存储方式</h3>
      <div className="in-storage-options" role="radiogroup" aria-label="核验清单存储方式">
        <button type="button" role="radio" aria-checked={mode === 'browser'} disabled={!availability.browser}
          onClick={() => mode !== 'browser' && onSwitch('browser')}>
          <b>浏览器缓存存储<em>默认</em></b>
          <small>数据仅保存在当前浏览器会话缓存中，关闭当前会话、清除浏览器缓存或更换设备后丢失。</small>
        </button>
        <button type="button" role="radio" aria-checked={mode === 'local'} disabled={!availability.local}
          onClick={() => mode !== 'local' && onSwitch('local')}>
          <b>本机持久化存储</b>
          <small>数据保存在本机浏览器中，可跨浏览器会话保留；更换设备需手动迁移。</small>
        </button>
      </div>
      <p className="in-note" role="status">{modeNote(mode, availability)}</p>
      {error && <p className="in-alert" role="alert">{error}</p>}
    </section>
  )
}
