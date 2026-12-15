/** Run the same conversation as tests/test_v4_advisor against the actual single-file code. */
import {buildSync} from 'esbuild'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const file=buildSync({entryPoints:['src/browserApi.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
const {offline}=await import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
const input=execFileSync('python',['-B','-X','utf8','-c',
  "from server.main import demo\nimport json\nprint(json.dumps({k:demo(k) for k in ('coffee','tea','convenience')}))"],{encoding:'utf8'})
globalThis.window={__SHUNLU_CASE__:JSON.parse(input)}
const initial=offline('demo')
let current=initial
function ask(text,ids){
  current=offline('chat',{...current,text})
  assert.deepEqual(current.result.best.ids,ids,text)
  assert.equal(current.settings.budget,60000)
  assert.equal(current.settings.limit,180)
  return current.text
}
assert.match(ask('C 店排队 15 秒',['B','C']),/15 秒/)
assert.match(ask('那再多等一秒呢？',['B','H']),/22,999/)
ask('租金谈到 23,000 元',['B','H'])
ask('C 店租金降到 22999 元',['B','C'])
assert.equal(current.result.best.rent,50999)
assert.match(offline('report',current).markdown,/16 秒/)
ask('恢复默认',['B','C'])
assert.deepEqual(current.settings,initial.settings)
assert.match(ask('先复核哪一条？',['B','C']),/165 秒/)
assert.match(ask('Z 店排队30秒',['B','C']),/请/)
for(const kind of ['tea','convenience']){
  const data=offline('demo?industry='+kind)
  const next=offline('chat',{...data,text:'B 店等半分钟，C店排队一分半，绕行上限改为四分钟'})
  assert.deepEqual(next.settings.waitSeconds,{B:30,C:90})
  assert.equal(next.settings.limit,240)
}
console.log('PASS browser-only itinerary, multistep waiting, leases and industry cases')
