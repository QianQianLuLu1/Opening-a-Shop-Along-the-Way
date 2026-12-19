/** Offline behavior of checklist storage modes, validation and migration. */
import assert from 'node:assert/strict'
import {
  CHECKLIST_DATA_KEY, CHECKLIST_MODE_KEY,
  checklistStorageAvailable, clearChecklistProgress, loadChecklistSnapshot,
  readChecklistMode, readChecklistProgress, switchChecklistStorage,
  writeChecklistMode, writeChecklistProgress
} from '../src/checklistStorage.ts'

class MemoryStorage {
  constructor() {
    this.map = new Map()
    this.failSet = null
    this.failGet = false
  }
  get length() { return this.map.size }
  key(index) { return [...this.map.keys()][index] ?? null }
  getItem(key) {
    if (this.failGet) throw new DOMException('blocked', 'SecurityError')
    return this.map.has(key) ? this.map.get(key) : null
  }
  setItem(key, value) {
    if (this.failSet?.(key, String(value))) throw new DOMException('quota', 'QuotaExceededError')
    this.map.set(key, String(value))
  }
  removeItem(key) { this.map.delete(key) }
  clear() { this.map.clear() }
}

let local = new MemoryStorage()
let session = new MemoryStorage()
let blockLocal = false
let blockSession = false
globalThis.window = {
  get localStorage() {
    if (blockLocal) throw new DOMException('blocked', 'SecurityError')
    return local
  },
  get sessionStorage() {
    if (blockSession) throw new DOMException('blocked', 'SecurityError')
    return session
  }
}
function reset() {
  local = new MemoryStorage()
  session = new MemoryStorage()
  blockLocal = false
  blockSession = false
}

// 默认模式与空进度不写入任何键。
reset()
assert.equal(readChecklistMode(), 'browser')
assert.deepEqual(loadChecklistSnapshot(4), {
  mode: 'browser', checked: [], availability: { browser: true, local: true }, notice: ''
})
assert.equal(local.length, 0)
assert.equal(session.length, 0)

// 浏览器缓存写入 sessionStorage，更新与清除正常，不触碰本地持久化数据。
reset()
assert.equal(writeChecklistProgress('browser', [2, 0], 4), true)
assert.deepEqual(readChecklistProgress('browser', 4), [0, 2])
assert.equal(session.getItem(CHECKLIST_DATA_KEY), '[0,2]')
assert.equal(local.getItem(CHECKLIST_DATA_KEY), null)
assert.equal(writeChecklistProgress('browser', [1], 4), true)
assert.deepEqual(readChecklistProgress('browser', 4), [1])
assert.equal(clearChecklistProgress('browser'), true)
assert.equal(readChecklistProgress('browser', 4) instanceof Array && readChecklistProgress('browser', 4).length, 0)
assert.equal(session.getItem(CHECKLIST_DATA_KEY), null)

// 本机持久化写入 localStorage，读取忽略损坏/非法数据并清理坏键。
reset()
assert.equal(writeChecklistProgress('local', [0, 3], 4), true)
assert.deepEqual(readChecklistProgress('local', 4), [0, 3])
assert.equal(local.getItem(CHECKLIST_DATA_KEY), '[0,3]')
assert.equal(session.getItem(CHECKLIST_DATA_KEY), null)
for (const bad of ['{', '[0,99,"x",0]', '[0,0]', '{"checked":[0]}', `[${Array.from({length: 5}, (_, i) => i).join(',')}]`]) {
  local.setItem(CHECKLIST_DATA_KEY, bad)
  assert.deepEqual(readChecklistProgress('local', 4), [], bad)
  assert.equal(local.getItem(CHECKLIST_DATA_KEY), null, bad)
}
for (const bad of [[4], [1, 1], ['0'], [1.5], [-1], null, {}, 'x']) {
  local.setItem(CHECKLIST_DATA_KEY, '[0]')
  assert.equal(writeChecklistProgress('local', bad, 4), false, JSON.stringify(bad))
  assert.equal(local.getItem(CHECKLIST_DATA_KEY), '[0]')
}
assert.equal(writeChecklistProgress('local', [0], 0), false)
assert.equal(writeChecklistProgress('local', [0], 4.5), false)
assert.deepEqual(readChecklistProgress('local', 0), [])

// 模式偏好保存在 localStorage，未知值回退 browser。
reset()
assert.equal(writeChecklistMode('local'), true)
assert.equal(local.getItem(CHECKLIST_MODE_KEY), 'local')
assert.equal(readChecklistMode(), 'local')
local.setItem(CHECKLIST_MODE_KEY, 'cloud')
assert.equal(readChecklistMode(), 'browser')

// 浏览器缓存 → 本机持久化：目标写入成功后清理源数据。
reset()
writeChecklistProgress('browser', [0, 2], 4)
assert.deepEqual(switchChecklistStorage('browser', 'local', [0, 2], 4), { ok: true })
assert.equal(local.getItem(CHECKLIST_MODE_KEY), 'local')
assert.equal(local.getItem(CHECKLIST_DATA_KEY), '[0,2]')
assert.equal(session.getItem(CHECKLIST_DATA_KEY), null)
assert.deepEqual(readChecklistProgress('local', 4), [0, 2])

// 本机持久化 → 浏览器缓存：保留当前进度，规范排序后写入 sessionStorage。
reset()
writeChecklistProgress('local', [1, 3], 4)
writeChecklistMode('local')
assert.deepEqual(switchChecklistStorage('local', 'browser', [3, 1], 4), { ok: true })
assert.equal(local.getItem(CHECKLIST_MODE_KEY), 'browser')
assert.equal(session.getItem(CHECKLIST_DATA_KEY), '[1,3]')
assert.equal(local.getItem(CHECKLIST_DATA_KEY), null)
assert.deepEqual(readChecklistProgress('browser', 4), [1, 3])

// 目标写入失败：保留源数据与旧模式，目标不残留半成品。
reset()
writeChecklistProgress('browser', [0], 4)
local.failSet = key => key === CHECKLIST_DATA_KEY
assert.deepEqual(switchChecklistStorage('browser', 'local', [0], 4), { ok: false, reason: 'write' })
assert.equal(readChecklistMode(), 'browser')
assert.equal(local.getItem(CHECKLIST_MODE_KEY), null)
assert.equal(local.getItem(CHECKLIST_DATA_KEY), null)
assert.equal(session.getItem(CHECKLIST_DATA_KEY), '[0]')

// 模式偏好写入失败：清理已写目标数据，保留源数据与旧模式。
reset()
writeChecklistProgress('browser', [1], 4)
local.failSet = key => key === CHECKLIST_MODE_KEY
assert.deepEqual(switchChecklistStorage('browser', 'local', [1], 4), { ok: false, reason: 'mode' })
assert.equal(local.getItem(CHECKLIST_DATA_KEY), null)
assert.equal(local.getItem(CHECKLIST_MODE_KEY), null)
assert.equal(session.getItem(CHECKLIST_DATA_KEY), '[1]')

// 目标不可用与非法参数。
reset()
blockLocal = true
assert.equal(checklistStorageAvailable('local'), false)
assert.equal(checklistStorageAvailable('browser'), true)
assert.deepEqual(switchChecklistStorage('browser', 'local', [0], 4), { ok: false, reason: 'unavailable' })
assert.deepEqual(switchChecklistStorage('browser', 'browser', [9], 4), { ok: false, reason: 'invalid' })
assert.deepEqual(switchChecklistStorage('browser', 'browser', [0], 4), { ok: true })
assert.deepEqual(switchChecklistStorage('cloud', 'browser', [0], 4), { ok: false, reason: 'invalid' })

// 存储不可用时的回退与双禁用降级。
reset()
blockLocal = true
session.setItem(CHECKLIST_DATA_KEY, '[0]')
const fallback = loadChecklistSnapshot(4)
assert.equal(fallback.mode, 'browser')
assert.deepEqual(fallback.checked, [0])
assert.deepEqual(fallback.availability, { browser: true, local: false })
assert.match(fallback.notice, /本机持久化/)
blockLocal = false
blockSession = true
local.setItem(CHECKLIST_MODE_KEY, 'browser')
local.setItem(CHECKLIST_DATA_KEY, '[1]')
const reverse = loadChecklistSnapshot(4)
assert.equal(reverse.mode, 'local')
assert.deepEqual(reverse.checked, [1])
assert.match(reverse.notice, /会话缓存|浏览器缓存/)
blockLocal = true
blockSession = true
const blocked = loadChecklistSnapshot(4)
assert.deepEqual(blocked.checked, [])
assert.deepEqual(blocked.availability, { browser: false, local: false })
assert.match(blocked.notice, /仅保留在当前页面/)
assert.equal(writeChecklistProgress('browser', [0], 4), false)

// 读取 getItem 抛异常时不崩溃且返回空进度。
reset()
local.failGet = true
assert.deepEqual(readChecklistProgress('local', 4), [])
assert.equal(readChecklistMode(), 'browser')

console.log('PASS checklist storage: modes, validation, migration, rollback and fallbacks')
