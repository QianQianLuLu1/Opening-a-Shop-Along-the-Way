"""Render the local release guide and reports from verified run artifacts."""
from base64 import b64encode
from pathlib import Path
import json
from markdown_it import MarkdownIt
from scripts.package_windows import ROOT as root

SAMPLES = ("杭州模拟看铺清单","杭州模拟商圈复查","杭州模拟双店资金缺口","杭州模拟多店组合")
REPORTS = ("模拟报告-店主行动版","模拟报告-合伙人决策版")
PREVIEWS = {
    "首页":"projects/home-1440", "确认条件":"criteria-1440", "考察建议":"suggestions-1440",
    "铺位评分":"projects/scores-1440","商圈复查":"refresh-1440","多店组合":"auto-1440",
    "资金缺口":"manual-1440","考察路线":"survey-1440","商圈资料":"projects/areas-1440",
    "竞品调查":"projects/rivals-1440","决策报告":"projects/report-1440",
    "手机首页":"projects/home-390","手机确认条件":"criteria-390","手机考察建议":"suggestions-390",
    "手机评分":"projects/scores-390","手机多店组合":"manual-390",
    "资料导入":"records/mapping-1440","租金谈判":"records/rent-1440","开店核查":"records/checks-1440",
    "报价更新":"v10-refresh-1440","本机复查":"v10-monitor-1440","采样覆盖":"v10-flow-1440",
    "试营业建议":"v10-retail-1440","开店筹备":"v10-preparation-1440","退租试算":"v10-exit-1440",
    "手机核对报价":"v10-refresh-390","手机采样覆盖":"v10-flow-390","手机退租试算":"v10-exit-390",
    "八种业态试算":"v10-industry-1440","团队拓店":"v10-team-1440",
    "手机业态试算":"v10-industry-390","手机团队拓店":"v10-team-390",
}
TABLES = ("商圈","招租线索","铺位","客流","客群","竞品","招租","月报")


def verified_checks(run: Path) -> list[dict]:
    from scripts.acceptance import plan
    results=json.loads((run/"progress.json").read_text("utf8"))
    steps=plan(run, release=True)[:-1]
    if (not isinstance(results,list) or len(results)!=len(steps)
            or any(not isinstance(item,dict) or item.get("key")!=step.key or item.get("title")!=step.title
                   or item.get("status")!="passed" or item.get("code")!=0
                   for item,step in zip(results,steps))):
        raise ValueError("交付检查缺失或未全部通过，不能生成交付页")
    return results


def render(run: Path):
    results=verified_checks(run)
    dest=run/"V10"
    style="""*{box-sizing:border-box}
    :root{color-scheme:light;font:16px/1.75 "Segoe UI","Microsoft YaHei",system-ui,sans-serif;color:#173b32;background:#f7faf7;--line:#d4e4da;--ink:#0c5945}
    body,h1,h2,h3,p,figure{margin:0}
    a{color:var(--ink);text-decoration-color:#86ac9f;text-underline-offset:4px;font-weight:600}
    a:hover{color:#066240;text-decoration-thickness:2px}
    a:focus-visible{outline:3px solid #117a57;outline-offset:4px}
    header,footer,main{width:min(1140px,90%);margin:auto}
    header,footer,.brand,nav,.actions{display:flex;gap:14px 24px;align-items:center;flex-wrap:wrap}
    header,footer{padding-block:20px;justify-content:space-between}
    header{border-bottom:1px solid var(--line)}
    .brand{text-decoration:none;color:#11392e;font-size:21px;font-weight:740;gap:10px}
    .brand svg{width:35px}.brand span{color:#5d756a;font-size:14px}
    header nav a{padding:8px 0;font-size:14px}
    p,figcaption,footer{color:#425f53}
    h1{font-size:clamp(30px,3.4vw,44px);line-height:1.32;letter-spacing:-.025em;margin-bottom:18px}
    h2{font-size:clamp(22px,2vw,28px);line-height:1.45;letter-spacing:-.02em;margin:0 0 14px}
    section{padding:40px 0 44px;border-bottom:1px solid var(--line)}
    .intro{display:grid;grid-template-columns:1fr 1.1fr;align-items:center;gap:5%;padding:54px 0}
    .tag{color:#147557;font-weight:680;font-size:14px;margin-bottom:15px}
    .actions{margin:26px 0 16px}
    .primary{padding:10px 20px;border-radius:10px;background:#07694f;color:#fff;text-decoration:none;font-weight:620}
    .primary:hover{background:#00543e;color:white}
    .minor{font-size:13px;line-height:1.8;color:#576e64}
    img{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:13px;background:white}
    .intro img{box-shadow:0 12px 32px -20px #08492e55}
    .tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:22px}
    .tiles>div{padding:18px 20px;background:#fff;border:1px solid var(--line);border-radius:14px}
    .tiles a{font-size:17px;line-height:1.5}
    .tiles p{font-size:14px;margin-top:7px}
    .gallery{grid-template-columns:repeat(2,1fr)}
    figcaption{margin-top:9px}
    .chips{display:flex;gap:9px 26px;flex-wrap:wrap;margin-top:16px}
    .chips a{display:inline-block;padding:6px 0;font-size:15px}
    footer{font-size:14px;padding:24px 0 38px}
    article{max-width:860px;margin:auto;padding:44px 0;overflow-wrap:anywhere}
    article h2{margin-top:34px}
    article p,article li{margin-bottom:10px}
    article ul,article ol{padding-left:1.5em}
    table{width:100%;border-collapse:collapse;background:white;margin:20px 0;font-size:15px}
    th,td{border:1px solid var(--line);text-align:left;vertical-align:top;padding:10px 14px}
    th{background:#e5f2eb;color:var(--ink)}
    code{padding:2px 5px;background:#eaf3ed;border-radius:4px;font-size:.9em}
    table th:first-child{width:26%}
    @media(max-width:860px){.tiles{grid-template-columns:1fr;gap:14px}.intro{grid-template-columns:1fr;gap:25px;padding:32px 0}.intro p{max-width:38em}section,article{padding:28px 0}}
    @media(max-width:560px){header{padding:14px 0;gap:5px}nav{gap:16px}header nav a{font-size:13px}.actions{gap:15px;font-size:15px}td,th{padding:8px;font-size:14px}h1{font-size:28px}.chips{gap:6px 18px}}
    @media print{nav,footer{display:none}header,main{width:100%}body{background:white}article{padding:12px 0}h1,h2{break-after:avoid}tr,figure{break-inside:avoid}}"""
    intro="""<section class="intro">
      <div><p class="tag">杭州咖啡店 · 模拟选址</p>
      <h1>先去哪看铺？<br>开两家店要备多少钱？</h1>
      <p>点「体验杭州三商圈」，查看 12 处模拟铺位的考察建议。第一处每月预计结余 21,220 元，订单少 20% 后还剩 7,276 元。选中铺位可继续核对开店条件、模拟退租或比较双店资金缺口。</p>
      <div class="actions"><a class="primary" href="顺路开店-V10-浏览器演示.html">打开离线演示　→</a><a href="使用指南.html">阅读使用指南</a></div>
      <p class="minor">用新版 Edge 或 Chrome 打开，无需安装和密钥。模拟数据仅供练习。</p></div>
      <a href="界面预览/铺位评分.png"><img width="1440" height="900" alt="模拟的江畔办公楼北门在钱江新城排名第一，点击查看评分大图" src="界面预览/铺位评分.png"></a>
    </section>
    <section><h2>用自己的条件试一次</h2>
     <p>在首页输入「我有30万元，想在杭州开一家咖啡店，希望一年半回本」。确认可用资金 30 万元和回本目标 18 个月。月租另算，按示例的 80% 订单保本条件，单店建议月租上限为 26,400 元。可改成自己的目标。</p>
     <p style="margin-top:12px">还没定店型时，只写城市和预算即可<a href="界面预览/八种业态试算.png">比较八种业态</a>。已有多处铺位时，可从<a href="界面预览/团队拓店.png">团队拓店</a>筛选项目，切换盈利、回本和低风险三种排序。</p>
     <div class="tiles">
     <div><a href="顺路开店-V10-Windows.zip">Windows 免安装版　↓</a><p>完整解压 ZIP，打开 Shunlu 文件夹，双击 <code>start.cmd</code>。自带运行环境，适用于 Windows 10 或 11 x64。</p></div>
     <div><a href="顺路开店-V10-宝塔部署版.zip">宝塔部署版　↓</a><p>服务器使用 Python 3.12，按包内说明配置 <code>start.py</code> 和反向代理。访客自行配置地图和模型授权。</p></div>
     <div><a href="顺路开店-V10-源码与预构建网页.zip">源码与预构建网页　↓</a><p>包含前后端、网页构建结果、操作说明和自动化测试。继续开发请从包内 README 开始。</p></div>
     </div>
     <p class="minor" style="margin-top:16px">项目默认保存在当前浏览器。切换版本、网址或设备前，请先在「我的项目」逐个导出备份。高德、模型和外部接口需要联网版及相应授权。</p>
    </section>
    <section id="preview"><h2>查看操作界面</h2><p>点开图片查看原图。</p>
     <p class="minor" style="margin-top:10px">以下画面均来自隔离测试环境，含模拟项目和练习用的实勘记录。</p>
     <div class="tiles gallery">{gallery}</div>
     <div class="chips">{extra}</div>
    </section>
    <section><h2>模拟报告与看铺清单</h2>
     <p>钱江新城的江畔办公楼北门得了 85 分。店主版列出现场要核对的事项和开业安排，合伙人版另列现金流与备选方案。报告使用同一套模拟报价和客流，仅供练习。</p>
     <div class="chips"><a href="模拟报告-店主行动版.html">店主行动版</a><a href="模拟报告-合伙人决策版.html">合伙人决策版</a></div><div class="chips">{examples}</div>
    </section>
    <section id="templates"><h2>导入自己的资料</h2><p>首次比较，可用「商圈」或「招租线索」模板。导入时核对字段和预览结果，再选定商圈。高德地点样本只能辅助了解周边，真实客流和在租状态还需实地核实。</p>
     <div class="chips">{tables}</div></section>"""
    brand=(root/'public/mark.svg').read_text('utf8').replace('<svg ','<svg aria-hidden="true" ')
    icon='data:image/svg+xml;base64,'+b64encode(brand.encode()).decode()
    home='开始使用.html'
    def save(name,content):
        assert not (dest/name).is_symlink()
        p=dest/name
        p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes(content.encode() if isinstance(content,str) else content)

    def page(label,body):
        return f'''<!DOCTYPE html>
    <html lang="zh-CN">
    <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' file: data:; base-uri 'none'">
    <title>{label} · 顺路开店 V10</title>
    <link rel="icon" type="image/svg+xml" href="{icon}">
    <style>{style}
    .paper{{max-width:1024px}}.sheet{{width:100%;overflow:auto}}.sheet table{{min-width:645px}}.sheet td,.sheet th{{padding:9px 10px;font-size:14px}}.sheet th:first-child{{width:auto}}
    @media print{{.sheet{{overflow:visible}}.sheet table{{min-width:0}}.sheet td,.sheet th{{font-size:10pt;padding:4px 6px}}}}
    </style>
    </head>
    <body>
    <header><a class="brand" href="{home}">{brand}顺路开店 <span>V10</span></a><nav><a href="使用指南.html">使用指南</a><a href="{home}#preview">界面预览</a><a href="{home}#templates">导入模板</a><a href="验收结果.html">验收结果</a></nav></header>
    <main>{body}</main>
    <footer><a href="{home}">返回开始使用</a><div class="chips"><a href="V10使用指南.md">指南原文</a><a href="验收结果.md">验收记录</a><a href="SHA256SUMS.txt">SHA-256 校验清单</a></div></footer></body></html>'''

    photos=[]
    extra=[]
    for name,source in PREVIEWS.items():
        p="界面预览/"+name+".png"
        data=(run/"shots"/(source+".png")).read_bytes()
        assert data.startswith(b"\x89PNG")
        save(p,data)
        if len(photos)<6:
            photos.append(f'<figure><a href="{p}"><img loading="lazy" width="1440" height="900" src="{p}" alt="{name}"></a><figcaption>{name}</figcaption></figure>')
        else:
            extra.append(f'<a href="{p}">{name}</a>')
    tables=[]
    for title in TABLES:
        rel="templates/"+title+"导入模板.csv"
        save(rel,(root/"docs"/rel).read_bytes())
        tables.append(f'<a download href="{rel}">{title} CSV　↓</a>')

    timings=[f"| {r['title']} | 通过 {r['message']} | {r['seconds']:g} |" for r in results]
    report="\n".join([
        "# 顺路开店 V10 验收结果","",
        "本次交付使用 Windows x64、Python 3.12、Node.js 22 和 Microsoft Edge。网页与断网流程均使用隔离数据，接口与报价为模拟样本。","",
        "## 自动验收","",
        "下表从本次运行记录生成。用时仅包括生成本页之前的步骤。完整包另行解压、验证本地链接、比对 SHA-256 并试开离线演示，任一步失败均停止交付。","",
        "| 检查内容 | 结果 | 秒 |","| --- | --- | ---: |",*timings,"",
        "## 可复现的样例","",
        "- 杭州模拟首选为江畔办公楼北门，月租 24,500 元，稳定月结余 21,220 元，订单少 20% 时月结余 7,276 元，回本期 4.81 个月。钱江新城同组评分为 85 / 100。",
        "- 模拟双店按同名编号的两个不同铺位合计，月租 44,300 元，备款 358,600 元。资金 30 万元时缺口为 58,600 元。",
        "- 模拟修改报价后，钱江新城预算内有效报价由 3 处降至 2 处，首次比较保留。",
        "- 在三种排序间切换后，手选双店和资金缺口保持不变。通过团队拓店打开武林广场，查看同组 12 处候选和两期可比客流。",
        "- 验证八种业态的本机试算和模型摘要的单次确认。授权客群接口使用模拟响应，绑定不触发查询，更新旧画像需要逐条勾选。",
        "- 逐条核对招租变动和客流冲突，保存两次本机复查。检查了切换铺位、筹备勾选、调价、退租保存与清空，以及店主报告里的筹备和退租资料。",
        "- 逐档检查 1440、1024、820、768、390、320 像素宽度。主要容器无横向溢出。手机上向下滚动可以查看全部入口，宽表可在表内滑动。",
        "- 测试了关闭接口、请求取消、部分来源失败、跨市过滤和同址去重，核对了公告原文和访问令牌没有存入测试项目。","",
        "## 验证范围","",
        "本次报告仅汇总本次完整验收的自动检查。可按需查看随包截图，人工抽查不改变自动判定。",
        "浏览器自动检查覆盖交互和尺寸约束。视觉审美与真实设备体验仍需结合实际情况判断。网页打印检查验证文档内容，未使用实体打印机。",
        "没有在公网或实际宝塔面板部署，没有使用真实高德、模型、网盘或付费房源服务。公开网站可用性和数据授权以提供方为准。",
        "查看 [SHA-256 校验清单](SHA256SUMS.txt)。",""])
    save("验收结果.md",report)
    save("V10使用指南.md",(root/"docs/V10使用指南.md").read_bytes())
    for label in SAMPLES:
        save(label+".md",(run/"samples"/(label+".md")).read_bytes())
    markdown=MarkdownIt("commonmark",{"html":False}).enable("table")
    for label in ("使用指南","验收结果",*SAMPLES,*REPORTS):
        orig=("V10" if label=="使用指南" else "")+label+".md"
        text=(dest/orig).read_text("utf-8-sig")
        body=markdown.render(text)
        if label in REPORTS:
            assert "85 / 100" in body and body.count("<table>")>=2
        if label in SAMPLES[2:]:
            assert body.count("<table>")==1 and "<p>总月租" in body and "<p>一次性投入" in body
            assert "<td></td>" not in body and "<td>总月租" not in body
        body=body.replace("<table>",'<div class="sheet" role="region" tabindex="0" aria-label="数据表，可横向查看"><table>').replace("</table>","</table></div>")
        action=f'<p class="minor"><a href="{orig}" download>下载 Markdown 原文</a>　按 Ctrl + P 打印或另存为 PDF。</p>'
        save(label+".html",page(label,'<article class="paper">'+action+body+'</article>'))
    examples="".join(f'<a href="{title}.html">{title}</a>' for title in SAMPLES)
    save(home,page("开始使用",intro.format(gallery="".join(photos),extra="".join(extra),tables="".join(tables),examples=examples)))
