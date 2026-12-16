"""Run the actual browser negotiation grid and verify every cell through Python."""
import json
from pathlib import Path
import subprocess
import pytest
from server.engine import solve
from server.profiles import defaults
from server.sample import demo_network
from server.models import Settings

ROOT=Path(__file__).resolve().parents[1]
NODE="""
import {buildSync} from 'esbuild'
import {readFileSync} from 'node:fs'
const module=buildSync({entryPoints:['src/offerGrid.ts'],bundle:true,write:false,platform:'node',format:'esm'}).outputFiles[0]
const {offerGrid}=await import('data:text/javascript;base64,'+Buffer.from(module.contents).toString('base64'))
const inputs=JSON.parse(readFileSync(0,'utf8')), outputs=[]
for(const data of inputs){
 const saved=JSON.stringify(data)
 const table=await offerGrid(data,'C',data.network.industry==='coffee'?'M3-O8':undefined)
 if(JSON.stringify(data)!==saved)throw new Error('mutated input')
 outputs.push(table)
}
const c=new AbortController()
c.abort()
try{await offerGrid(inputs[0],'C',undefined,c.signal);throw new Error('ignored cancellation')}
catch(e){if(e.name!=='AbortError')throw e}
process.stdout.write(JSON.stringify(outputs))
"""


@pytest.fixture(scope="module")
def boards():
    samples=[]
    for kind in ('coffee','tea','convenience'):
        for strategy in ('coverage','balanced'):
            n,s=demo_network(kind),defaults(kind)
            s.strategy=strategy
            samples.append((n,s))
    for wait,rent,cap in ((0,0,0),(3599,23000,60000),(3600,22999.99,60000),(16,23000,60000),(42,1e9,1000)):
        n=demo_network()
        s=Settings(rents={'C':rent},waitSeconds={'C':wait},budget=cap)
        samples.append((n,s))
    data=[dict(network=n.model_dump(),settings=s.model_dump(),result=solve(n,s)) for n,s in samples]
    node=subprocess.run(['node','--input-type=module','-e',NODE],cwd=ROOT,
                        input=json.dumps(data).encode(),capture_output=True,timeout=40)
    assert node.returncode==0,node.stderr.decode(errors='replace')[:500]
    return list(zip(samples,json.loads(node.stdout),strict=True))


def test_witness_and_same_price_tiebreak(boards):
    grid=boards[0][1]
    assert grid["waits"]==[0,15,16] and grid["quotes"]==[22999,23000,29000]
    assert grid["trigger"]==16 and grid["threshold"]==22999
    assert next(x for x in grid["cells"] if x["wait"]==16 and x["quote"]==22999)["plan"]["ids"]==["B","C"]
    assert next(x for x in grid["cells"] if x["wait"]==16 and x["quote"]==23000)["plan"]["ids"]==["B","H"]


def test_every_cell_is_a_new_optimization_for_the_current_strategy(boards):
    for (net,s),table in boards:
        assert len(set(table["waits"]))==len(set(table["quotes"]))==3
        assert len(table["cells"])==9
        assert len([c for c in table["cells"] if c["current"]])==1
        for cell in table["cells"]:
            trial=Settings.model_validate({**s.model_dump(),"waitSeconds":{"C":cell["wait"]},"rents":{"C":cell["quote"]}})
            result=solve(net,trial)
            target="balanced" if s.strategy=="balanced" else "best"
            assert cell["plan"]==result[target]
