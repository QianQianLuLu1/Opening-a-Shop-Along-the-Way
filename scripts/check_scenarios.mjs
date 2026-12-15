/** Offline public behavior for recording, changing and retiring field evidence. */
import assert from 'node:assert/strict'
import {pointSignature,scenarioSettings,pruneEvidence} from '../src/scenarios.ts'
const a={id:'M1',lng:120.2,lat:30.2}
const c={id:'C',lng:120.22,lat:30.21,rent:29000}
const b={id:'O8',lng:120.23,lat:30.22}
const network={exits:[a],offices:[b],candidates:[c],stores:[]}
const settings={rents:{},exclude:[],reviews:[{exit:a.id,office:b.id,site:c.id,coords:pointSignature([a,c,b]),first:264,second:124,direct:223}]}
const field=scenarioSettings(settings,'C',15,23000,{note:'南门需刷卡',closed:false})
assert.deepEqual(field.observedSites,['C'])
assert.equal(field.fieldNotes.C,'南门需刷卡')
assert.equal(field.waitSeconds.C,15)
assert.equal(field.rents.C,23000)
const whatIf=scenarioSettings(field,'C',16)
assert.equal(whatIf.rents.C,23000)
assert.deepEqual(whatIf.observedSites,[])
assert.equal(field.waitSeconds.C,15)
const data={network,settings:field}
assert.equal(pruneEvidence(data,network).reviews.length,1)
const retired=pruneEvidence(data,{...network,candidates:[{...c,lng:120.321}]})
assert.deepEqual(retired.reviews,[])
assert.deepEqual(retired.fieldNotes,{})
assert.deepEqual(retired.observedSites,[])
assert.deepEqual(retired.waitSeconds,{})
assert.deepEqual(retired.rents,{})
assert.deepEqual(scenarioSettings(field,'C',15,23000,{note:'闭店',closed:true}).exclude,['C'])
console.log('PASS field observations, hypotheses, coordinate changes and closure')
