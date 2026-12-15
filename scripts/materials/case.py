"""Reproduce all numerical exhibits from the local synthetic network, independent of the solver."""
from itertools import combinations
from pathlib import Path
import json
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parents[1]))
from server.sample import demo_network

n = demo_network()
t = n.times
od = [(a.id,b.id) for a in n.exits for b in n.offices if t[a.id][b.id] <= 900]
rent = {s.id:int(s.rent) for s in n.candidates}
def compare(limit,budget):
    coverage = {s.id: {(a,b) for a,b in od if t[a][s.id]+t[s.id][b]-t[a][b] <= limit} for s in n.stores+n.candidates}
    current = set.union(*(coverage[s.id] for s in n.stores))
    gain = {k: v-current for k,v in coverage.items()}
    options = [(len(set.union(*(gain[k] for k in sites))), -sum(rent[k] for k in sites), sites) for count in [1,2] for sites in combinations(rent,count) if sum(rent[k] for k in sites)<=budget]
    scores = sorted(options,reverse=True)
    print(limit,budget,len(current),scores[:3])
    return len(current),gain,scores
old,gain,options = compare(180,60000)
assert (len(od),old,len(gain['A']),len(gain['B']),len(gain['C'])) == (35,7,10,11,7)
assert options[0] == (17,-57000,('B','C'))
assert len(gain['B']&gain['A']) == 8 and len(gain['B']&gain['C']) == 1
assert compare(120,60000)[2][0]==(14,-50000,('A','H'))
assert compare(240,60000)[2][0]==(18,-56000,('A','C'))
assert compare(180,30000)[2][0]==(11,-28000,('B',))
assert [t['M3']['O8'],t['M3']['C'],t['C']['O8'],t['M3']['A'],t['A']['O8']]==[223,264,124,214,437]
data = {
    'compare': [['挑选方法','选中的位置','合计月租（元）','新增路线（条）'], ['按单店排名','B 和 A','55,000',13], ['按组合比较','B 和 C','57,000',17]],
    'source': '样板以钱江新城为背景。位置、租金和步行时间均为合成数据。35 条样本中，3 家旧店已覆盖 7 条。两种方法使用同一组 8 个候选点，最多选 2 个，允许多走 180 秒。',
    'recommendation': '先核查来福士南（B）与万象城西（C）的临街入口。相比单店排名前两名，这对组合每月多付 2,000 元，多覆盖 4 条样本。按每单贡献 14 元、每月营业 30 天计算，平均每天至少要多卖 5 单，才能抵消租金差额。'
}
(HERE/'.build').mkdir(exist_ok=True)
(HERE/'.build'/'case.json').write_text(json.dumps(data,ensure_ascii=False),encoding='utf-8')

