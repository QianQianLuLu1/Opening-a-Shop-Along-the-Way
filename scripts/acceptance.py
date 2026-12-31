"""One local command for isolated regressions and verified release builds."""
from __future__ import annotations
import argparse
from dataclasses import asdict, dataclass
from datetime import datetime
from html import escape
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

from scripts.package_windows import ROOT, VERSION

REVIEW = (
    ("开店条件 · 手机", "criteria-390.png", 120),
    ("考察建议 · 桌面", "suggestions-1440.png", 180),
    ("双店资金缺口 · 手机", "manual-390.png", 180),
)
REVIEW_SECONDS = sum(seconds for _, _, seconds in REVIEW)
DAILY_SECONDS = 120
RELEASE_SECONDS = 480
# Retained only for consumers of the original report format. It never controls execution.
AGENT_BUDGET_SECONDS = 570
REVIEW_TIMER = """<div class="review-controls">
<button type="button" id="start-review">开始限时抽查</button>
<span role="timer"></span></div>
<script>
const start = document.getElementById('start-review')
const timer = document.querySelector('[role=timer]')
start.addEventListener('click', () => {
    start.disabled = true
    const cards = Array.from(document.querySelectorAll('figure[data-seconds]'))
    let end = Date.now()
    const limits = cards.map(card => end += Number(card.dataset.seconds) * 1000)
    function tick() {
        const now = Date.now()
        const index = limits.findIndex(limit => now < limit)
        cards.forEach((card, i) => card.setAttribute('aria-current',String(i === index)))
        if (index < 0) {
            timer.textContent = '抽查时间已到，可继续查看截图。自动结果保持不变。'
            clearInterval(interval)
            return
        }
        const left = Math.ceil((end - now) / 1000)
        const label = cards[index].querySelector('img').alt
        timer.textContent = label + ' · 剩余 ' + Math.floor(left / 60) + ' 分 ' + (left % 60) + ' 秒'
    }
    const interval = setInterval(tick, 500)
    tick()
}, {once: true})
</script>"""
STATES = {"passed":"通过","failed":"失败","timeout":"超时","blocked":"未执行"}
PY = (sys.executable, "-B", "-X", "utf8", "-m")


@dataclass(frozen=True)
class Step:
    key: str
    title: str
    command: tuple[str, ...]
    needs: tuple[str, ...] = ()
    timeout: float = 180


@dataclass
class Result:
    key: str
    title: str
    status: str
    seconds: float
    code: int | None
    message: str = ""


def plan(out: Path, release: bool, deliver: bool = False) -> list[Step]:
    npm = "npm.cmd" if os.name == "nt" else "npm"
    cmd = shutil.which(npm) or npm
    stage = out/"V10"
    shots, samples = out/"shots", out/"samples"
    offline = str(stage/"顺路开店-V10-浏览器演示.html")
    steps = [
        Step("build", "类型检查和生产构建", (cmd, "run", "build")),
        Step("node", "业务规则、经营模型与数据交换", (cmd, "test")),
        Step("python", "后端、存储、接口和部署约束", (*PY,"pytest","-q","-x"), ("build",), 360),
        Step("wizard", "V10 选址、公告、授权、商圈复查和多店测算",
             (*PY,"scripts.check_v9","--shots",str(shots),"--samples",str(samples)), ("build",)),
        Step("projects", "项目兼容、地图模拟和六档布局",
             (*PY,"scripts.check_v8","--shots",str(shots/"projects")), ("build",)),
        Step("offline", "制作独立 HTML", (*PY,"scripts.standalone","--output",offline), ("build",)),
        Step("offline-flow", "断网选址、报价、组合与报告", (*PY,"scripts.check_v9","--offline",offline), ("offline",)),
    ]
    if not release:
        return steps
    steps += [
        Step("mobile", "手机实勘、断网与协作", (*PY,"scripts.check_v6"), ("build",)),
        Step("imports", "表格、接口、谈租和规划书", (*PY,"scripts.check_v7","--shots",str(shots/"records")), ("build",)),
        Step("appearance", "九档显示、指针、键盘与无障碍", (*PY,"scripts.check_appearance"), ("build",)),
        Step("public", "公开模式和访客隔离", (*PY,"scripts.check_public_ui"), ("build",)),
        Step("online", "账户、授权和模型模拟", (*PY,"scripts.check_project_online"), ("build",)),
        Step("motion", "动效及减少动态效果模式", (*PY,"scripts.check_motion","--standalone",offline), ("offline",)),
        Step("offline-legacy", "独立 HTML 旧版流程与两种打印稿", (*PY,"scripts.release_checks","offline",str(out)), ("offline",), 420),
        Step("windows", "免安装版解压、独立启动与 V4 至 V10 回归",
             (*PY,"scripts.portable_windows","--smoke","--output",str(stage/"顺路开店-V10-Windows.zip")), ("build",), 720),
        Step("baota", "构建宝塔部署包", (*PY,"scripts.package_baota","--output",str(stage/"顺路开店-V10-宝塔部署版.zip")), ("build",)),
        Step("source", "源码与预构建网页", (*PY,"scripts.package_windows","--output",str(stage/"顺路开店-V10-源码与预构建网页.zip")), ("build",)),
        Step("packages", "三份 ZIP 内容对照、宝塔本机启动与浏览器回归",
             (*PY,"scripts.release_checks","packages",str(out)), ("windows","baota","source"), 420),
    ]
    steps.append(Step("bundle", "说明、样例、链接、校验值和完整包解压验证",
                      (*PY,"scripts.release_bundle",str(out),*(["--deliver"] if deliver else [])),
                      tuple(x.key for x in steps), 300))
    return steps


def focused_plan(out: Path, only: str | None, tests: list[str] | None) -> list[Step]:
    """Run the selected tests, including only the inputs their steps need."""
    if tests:
        return [Step("python", "指定 pytest 用例 · " + " ".join(tests), (*PY, "pytest", "-q", "-x", *tests))]
    if only == "docs":
        return [Step("docs", "项目文档、链接和发布引用", (*PY, "scripts.check_docs"))]
    steps = plan(out, release=True)[:-1]  # A partial run must never publish a bundle.
    selected = {only}
    for step in reversed(steps):
        if step.key in selected:
            selected.update(step.needs)
    return [step for step in steps if step.key in selected]


def clean_env(directory: str) -> dict[str,str]:
    env={k:v for k,v in os.environ.items() if not k.upper().startswith(
        ("AMAP_","LLM_","SHUNLU_","OPENAI_","VITE_","NODE_OPTIONS","PYTHONPATH","PYTEST_","PYTHONOPTIMIZE"))}
    env.update(SHUNLU_DATA_DIR=directory, SHUNLU_ACCEPTANCE="1", PYTHON_DOTENV_DISABLED="1",
               PYTHONDONTWRITEBYTECODE="1", PYTHONIOENCODING="utf-8",
               PYTHONUTF8="1", PYTHONUNBUFFERED="1", NO_COLOR="1", npm_config_audit="false",
               npm_config_fund="false")
    return env


def failure_summary(content: str) -> str:
    """Give the first actionable error, even when a second traceback wraps it."""
    lines = [line.strip() for line in content.splitlines() if line.strip()]
    for i, line in enumerate(lines):
        if line.startswith(("FAILED ", "not ok ", "ERROR tests/")):
            return line[:330]
        if line.startswith("Traceback (most recent call last)"):
            trace = lines[i+1:]
            end = next((j for j,s in enumerate(trace) if s.startswith("Traceback (")),len(trace))
            trace = trace[:end]
            frames = [j for j,s in enumerate(trace) if s.startswith('File "') and
                      re.search(r'[/\\](?:scripts|tests)[/\\]|^File "(?:scripts|tests)[/\\]',s)]
            if frames:
                pos = frames[-1]
                location = re.sub(r'^File ".*[/\\]', '', trace[pos]).replace('", line ', ' 第 ')
                detail = next((s for s in trace[pos+1:] if re.match(r'^[\w.]+(?:Error|Exception)(?:$|:)',s)), '')
                return " · ".join(dict.fromkeys([location, *trace[pos+1:pos+2], detail])).strip(" ·")[:330]
    return " ".join(lines[-2:])[-330:]


def run_one(step: Step, path: Path, env: dict[str,str], *, deadline: float | None = None) -> Result:
    start=time.monotonic()
    end = start + step.timeout
    if deadline is not None:
        end = min(end, deadline)
    if end <= start:
        return Result(step.key, step.title, "timeout", 0, None, "已用完本次测试预算，未启动该步骤。")
    timeout_message = ("已用完本次测试预算，已停止该步骤。" if end == deadline
                       else f"超过 {step.timeout:g} 秒，已停止该步骤。")
    code=None
    status="failed"
    flags=getattr(subprocess,"CREATE_NO_WINDOW",0)
    with path.open("wb") as log:
        try:
            process=subprocess.Popen(step.command,stdout=log,stderr=subprocess.STDOUT,stdin=subprocess.DEVNULL,
                  cwd=ROOT,env=env,creationflags=flags,start_new_session=os.name!="nt")
            try:
                code=process.wait(timeout=max(0, end-time.monotonic()))
                status="timeout" if time.monotonic()>end else ("passed" if code==0 else "failed")
            except (subprocess.TimeoutExpired, KeyboardInterrupt) as e:
                if process.poll() is None:
                    if os.name=="nt":
                        subprocess.run(["taskkill.exe","/PID",str(process.pid),"/T","/F"],
                                       stdout=log,stderr=subprocess.STDOUT,creationflags=flags,check=False)
                    else:
                        import signal
                        try:
                            os.killpg(process.pid,signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                    if process.poll() is None:
                        process.kill()
                    process.wait(timeout=10)
                if isinstance(e, KeyboardInterrupt):
                    raise
                status="timeout"
                log.write(("\n"+timeout_message+"\n").encode())
        except OSError as e:
            log.write(str(e).encode())
    content=path.read_text("utf8",errors="replace")
    # A skipped test must remain visible even when the runner exits successfully.
    if step.key in {"node","python"}:
        pattern=r"^# pass (\d+)$" if step.key=="node" else r"\b(\d+) passed\b"
        found=re.search(pattern,content,re.M)
        skipped=re.search(r"(?:# (?:fail|skipped|cancelled|todo) [1-9]\d*|\b[1-9]\d* (?:failed|errors?|skipped|xfailed|xpassed|deselected)\b)",content)
        if status=="passed" and (not found or not int(found[1]) or skipped):
            status="failed"
            content+="\n未确认完整通过，检查跳过项和测试计数。"
        if status=="passed":
            content=found[1]+" 项通过"+("，有依赖提醒" if "warning" in content.lower() else "")
    if status=="passed":
        message=content if step.key in {"node","python"} else ""
    elif status=="timeout":
        message=timeout_message
    else:
        message=failure_summary(content) or f"进程异常结束，退出码 {code}。"
    return Result(step.key,step.title,status,round(time.monotonic()-start,2),code,message)


def execute(steps: list[Step], out: Path, budget_seconds: float = DAILY_SECONDS) -> list[Result]:
    deadline = time.monotonic() + budget_seconds
    results=[]
    (out/"logs").mkdir(parents=True,exist_ok=True)
    states={}
    with tempfile.TemporaryDirectory(prefix="shunlu-tests-") as data:
        for i,step in enumerate(steps,1):
            print(f"[{i}/{len(steps)}] {step.title}",flush=True)
            dependencies=[k for k in step.needs if states.get(k)!="passed"]
            if dependencies:
                result=Result(step.key,step.title,"blocked",0,None,"、".join(dependencies))
            else:
                result=run_one(step,out/"logs"/(step.key+".log"),clean_env(data),deadline=deadline)
            results.append(result)
            states[step.key]=result.status
            print(f"  {STATES[result.status]}  {result.seconds:g} 秒  {result.message}",flush=True)
            if result.status != "passed":
                results.extend(Result(s.key, s.title, "blocked", 0, None,
                                      f"{step.key} 未通过，后续检查已停止。") for s in steps[i:])
            (out/"progress.json").write_text(json.dumps([asdict(x) for x in results],ensure_ascii=False,indent=2),"utf8")
            if result.status != "passed":
                break
    return results

def write_report(out: Path, results: list[Result], release: bool, *, focused: bool = False,
                 budget_seconds: int | None = None, elapsed: float | None = None) -> int:
    mode = "release" if release else ("focused" if focused else "daily")
    label = {"release":"交付","focused":"定向","daily":"日常"}[mode]
    budget = budget_seconds if budget_seconds is not None else (RELEASE_SECONDS if release else DAILY_SECONDS)
    duration = elapsed if elapsed is not None else sum(r.seconds for r in results)
    ok=bool(results) and duration <= budget and all(r.status=="passed" and r.code==0 for r in results)
    if release:
        ok = ok and not focused and [r.key for r in results] == [s.key for s in plan(out, True)]
    passed=sum(r.status=="passed" for r in results)
    seconds=round(duration,2)
    doc={"version":VERSION,"mode":mode,"status":"passed" if ok else "failed","budget_seconds":budget,
         "automated_seconds":seconds,"review_budget_seconds":REVIEW_SECONDS,"agent_budget_seconds":AGENT_BUDGET_SECONDS,"manual_required":False,
         "checks":[asdict(r) for r in results]}
    (out/"result.json").write_text(json.dumps(doc,ensure_ascii=False,indent=2)+"\n","utf8")
    rows=[]
    for r in sorted(results,key=lambda r:r.status=="passed"):
        path="logs/"+r.key+".log"
        link=('<a href="'+path+'">日志</a>') if (out/path).is_file() and r.status!="blocked" else ""
        rows.append(f'<li class="{r.status}"><b>{STATES[r.status]}</b><div>{escape(r.title)}'
                    f'<small>{escape(r.message)}</small></div><span>{r.seconds:g} 秒</span>{link}</li>')
    cards=[]
    for caption,name,review_seconds in REVIEW:
        if (out/"shots"/name).is_file():
            cards.append(f'<figure data-seconds="{review_seconds}"><figcaption>{caption} · {review_seconds//60} 分钟</figcaption>'
                         f'<a href="shots/{name}" target="_blank" rel="noopener"><img alt="{caption}" src="shots/{name}"></a></figure>')
    heading=("定向检查" if focused else "自动验收") + ("通过" if ok else "未通过")
    hint="结果仅覆盖本次所列检查。" if ok else "请查看首个失败项和日志，修复后只复测该项。"
    if duration > budget:
        hint = "本次测试已超出预算，未通过验收。请核对各项用时与未执行的检查。"
    if not release:
        hint += "本次未进行完整交付验收。"
    review=""
    if ok and len(cards)==len(REVIEW):
        review=f"""<h2>可选截图复核</h2>
<p>可点击任一截图查看原图。{REVIEW_SECONDS//60} 分钟计时器仅提供提醒，不影响自动结果。</p>
{REVIEW_TIMER}<section>{''.join(cards)}</section>"""
    body=f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>顺路开店 · 验收结果</title>
<style>
*{{box-sizing:border-box}}body{{margin:0 auto;padding:24px 5%;max-width:1180px;background:#f5f9f6;color:#173b32;font:16px/1.65 "Microsoft YaHei",sans-serif}}
h1{{margin:20px 0 0;font-size:30px}} h2{{font-size:20px;margin:26px 0 4px}}p{{margin:5px 0 16px}}
ul{{padding:0;background:white;border:1px solid #d7e6dd;border-radius:12px}}li{{padding:12px 15px;display:grid;grid-template-columns:65px 1fr auto auto;gap:10px;align-items:center}}
li+li{{border-top:1px solid #e0e8e3}}li b{{color:#a5391d}}.passed b,a{{color:#076046}}.blocked b{{color:#795622}}
small{{display:block;color:#486459;overflow-wrap:anywhere}}a{{text-underline-offset:4px}}section{{display:grid;grid-template-columns:1fr 2fr 1fr;gap:15px;align-items:start}}
figure{{margin:0}}figure[aria-current=true]{{outline:3px solid #137253;outline-offset:4px;border-radius:6px}}
.review-controls{{display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin:18px 0}}
button{{background:#076046;color:white;border-radius:8px;padding:10px 16px;font:inherit;border:0;cursor:pointer}}
button:disabled{{background:#536e64;cursor:default}}[role=timer]{{font-variant-numeric:tabular-nums}}
figcaption{{font-size:14px;margin-bottom:7px}}img{{display:block;width:100%;height:auto;border:1px solid #c2d9ca;border-radius:10px}}
@media(max-width:680px){{section{{grid-template-columns:1fr}}li{{grid-template-columns:52px minmax(0,1fr) auto;font-size:14px}}li a{{grid-column:2}}}}
</style></head><body><main>
<a href="result.json">机器可读结果</a>
<h1>{heading}</h1>
<p>顺路开店 {VERSION} · {label}检查 · {passed} / {len(results)} 项通过 · 自动执行 {seconds:g} 秒 · 本次上限 {budget} 秒</p>
<p>{hint}</p><ul>{''.join(rows)}</ul>
{review}
<p>范围限本机测试资料和模拟接口，未验证真实商铺、付费服务或线上部署。</p>
</main></body></html>"""
    (out/"index.html").write_text(body,"utf8")
    print(heading,f"{passed}/{len(results)}，自动执行 {seconds:g} 秒",flush=True)
    print("结果页",out/"index.html",flush=True)
    return 0 if ok else 1


def parse_args(argv=None):
    parser=argparse.ArgumentParser(description="不指定范围时执行日常集成检查。开发时可选择单项或 pytest 用例。")
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--release",action="store_true",help="额外生成及验证全套交付物")
    scope.add_argument("--only", choices=["docs", *(s.key for s in plan(ROOT, True)[:-1])],
                       help="仅执行所选检查及其前置步骤")
    scope.add_argument("--pytest", nargs="+", metavar="用例", help="指定 pytest 文件或用例编号")
    parser.add_argument("--budget-seconds", type=int, help="当前任务剩余的自动测试秒数，只能缩短上限")
    parser.add_argument("--deliver",action="store_true",help="完整检查通过后复制到本机 deliverables，不覆盖已有交付")
    args=parser.parse_args(argv)
    if args.deliver and not args.release:
        parser.error("--deliver 需要配合 --release")
    limit = RELEASE_SECONDS if args.release else DAILY_SECONDS
    if args.budget_seconds is None:
        args.budget_seconds = limit
    elif not 1 <= args.budget_seconds <= limit:
        parser.error(f"--budget-seconds 需在 1 至 {limit} 秒之间")
    return args


def main() -> int:
    args = parse_args()
    base=ROOT/".artifacts"/"acceptance"
    out=base/datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    out.mkdir(parents=True)
    print("本次检查",out,flush=True)
    (base/"latest.txt").write_text(out.name+"\n","utf8")
    (base/"index.html").write_text(f'<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url={out.name}/index.html"><a href="{out.name}/index.html">查看本次自动验收</a>',"utf8")
    (out/"index.html").write_text('<!doctype html><meta charset="utf-8"><title>验收进行中</title>本次验收尚未完成。<a href="progress.json">查看已完成步骤</a>',"utf8")
    (out/"progress.json").write_text("[]\n","utf8")
    focused = bool(args.only or args.pytest)
    steps = focused_plan(out,args.only,args.pytest) if focused else plan(out,args.release,args.deliver)
    start = time.monotonic()
    results=execute(steps,out,args.budget_seconds)
    return write_report(out,results,args.release,focused=focused,budget_seconds=args.budget_seconds,
                        elapsed=time.monotonic()-start)


if __name__=="__main__":
    raise SystemExit(main())
