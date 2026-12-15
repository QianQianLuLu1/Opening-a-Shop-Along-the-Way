# 顺路开店 V3 · 多业态智能选址工作台

给定开店数量、月租预算和顾客愿意多走的时间，顺路开店会在扣除旧店覆盖后，计算哪组新店能多服务哪些步行路线。你可以在高德三维地图上查看商圈，比较配套与同业分布，逐条核验经店路线，再用保本单量和实勘记录检查假设。先读[演示与验收指南](docs/V3验收与演示.md)可快速复现关键结果。

| 业态 | 需求场景 | 出发点与目的地 | 500 米配套采样 |
| --- | --- | --- | --- |
| 咖啡 | 上班通勤 | 地铁出口 → 写字楼 | 商务园区、公交站 |
| 茶饮 | 逛街休闲 | 地铁或公交站 → 商场、影院 | 餐厅、休闲娱乐 |
| 便利店 | 回家途中 | 地铁或公交站 → 住宅小区 | 社区服务、快递站 |

## 选择版本

| 使用方式 | 运行条件 | 能力 |
| --- | --- | --- |
| Windows 联调包 | Windows x64、Python 3.12，包内附预构建页面和离线依赖 | 合成样板、高德在线分析、可选大模型 |
| 源码或 Docker | 本地开发使用 Python 3.12、Node.js 22，容器使用项目 Dockerfile | 运行完整应用，源码环境还可开发和测试 |
| 单文件 HTML | 现代浏览器，双击 `顺路开店-V3-浏览器演示.html` | 三组独立合成案例、示意街区、双方案、手工人次与报告，全部在本机运行 |

## 快速开始

### 用 Windows 包启动

1. 完整解压 `顺路开店-V3-高德联调版-Windows.zip` 到可写目录。若手中是应用交付包，先解压外层，再解压其中的 Windows 包。
2. 进入 `Shunlu`，双击 `start.cmd`。启动器优先使用已满足版本要求的 Python 环境，否则创建或复用 `.venv`。Windows 下有 `wheels/*.whl` 时离线安装，否则通过 pip 下载。运行预构建页面无需安装 Node.js。
3. 打开[本地工作台](http://127.0.0.1:8000/)，保持启动窗口开启，按 Ctrl+C 停止。以下命令可在 `Shunlu` 目录的 PowerShell 中分别使用。

| 命令 | 作用 |
| --- | --- |
| `.\start.cmd --check` | 自检页面入口、地图入口、三个业态和两种方案，不监听端口，不打开浏览器 |
| `.\start.cmd --port 8123` | 改用 8123 端口 |
| `.\start.cmd --no-browser` | 只启动服务 |

### 用合成样板复核结果

打开工作台后默认载入杭州钱江新城。样板有 4 个地铁出口、12 个办公入口、8 个候选点和 3 家旧店。48 对起终点中有 35 对可在 15 分钟内直达。每对初始等权，默认绕行上限下旧店已覆盖 7 对。

| 从默认样板开始操作 | 可以核对的结果 |
| --- | --- |
| 总月租 6 万元，最多 2 家，绕行 180 秒 | B、C 月租 57,000 元，新增 17 条，重复 1 条。按单店排名选入 B、A 时新增 13 条，重复 8 条 |
| 切换「综合权衡」 | B、H 月租 51,000 元，新增 16 条，平均绕行 36.3 秒。相比 B、C 节省月租 6,000 元，少覆盖 1 条 |
| 保持「覆盖优先」，问「哪里有覆盖缺口？」 | 11 条确认未覆盖。保留 B、C 再加 H 可补 2 条，需要多开 1 家并增加 20,000 元预算 |
| 输入「最多绕行 120 秒」 | A、H 月租 50,000 元，新增 14 条 |
| 恢复默认后输入「如果只能开一家」 | B 新增 11 条。接着输入「预算降到 2 万」，当前报价下建议暂缓开店 |
| 恢复默认后输入「关闭 M2 出口」 | A、C 新增 11 条 |

「重置」或输入「恢复默认」可重置当前选区参数。修改过点位、导入过门店或切换过商圈时，使用选址助手旁的「恢复杭州示例」可重新载入初始点位和参数。合成模式按业态分别设定经营假设，在线切换业态时先核对分析设置。

地图的「总览、热力、价值、竞品、配套、流向、差异」共用当前方案。点击图例可展开明细，点击路线可查看用时。热力默认把一条样本的权重平分给起终点，反映潜在需求。切换「实勘」后可逐个起点录入三个时段的 15 分钟通过人次，空白表示未采集。记录只在当前页面内存中供分时比较，不随计算请求上传，也不影响评分。刷新、切换业态、重载在线地图或恢复案例会清空。

额外步行时间等于出口到店与店到楼宇两段用时之和减去直达用时。直达时间缺失时不纳入样本。经店路段缺失或经店比直达快超过 1 秒时，按未知处理。同一路线只计算一次，旧店覆盖情况不明时不计入确定新增。可行方案按确认新增的加权覆盖量排序，同分优先低月租，再比较平均绕行时间。路线样本不能直接换算为客流或订单。详见[算法实验与复现方法](docs/validation.md)。

### 使用高德在线分析

1. 在完整版顶部点击「合成演示」，打开「在线演示」。填写 Web 服务 Key、JS API Key 和配套的 JS 安全密钥，或沿用服务端配置。
2. 填写城市与商圈。可先点「测试连接」核验 Web 地点检索和 JS 地图，已有配置时可选定联想结果。按需在「高级设置」调整采样、月租假设和请求上限。
3. 点击「保存并开始分析」。步行矩阵完成后先显示覆盖建议。系统继续取样配套与竞品，待底图和 JS 逆地理编码核验通过后切换在线模式。用「街区近景」观察建筑与周边道路，用「搜地点」进行多范围筛选。在「分析依据」查看调用和缺失路段，在验证实验室核对直达与经店步行，在决策报告中准备实勘地图。
4. 在模式入口选择「合成演示」，可返回本页上一次合成方案。切回模式会保留在线配置，共用电脑用完后可点「清除会话配置」。

测试连接和在线查询会消耗高德额度。地点与步行时间取自高德，自动候选的可租状态和租金仍需核实。分析新商圈后需要重新导入已有门店。凭据失效、授权错误或实际底图核验失败时，页面保留或恢复合成方案并说明原因。一般查询失败时保留上次有效结果。

## 架构与配置

- **完整应用**使用 React 和 Zustand 管理交互与当前方案。FastAPI 校验参数，`server/providers.py` 和 `server/amap.py` 负责高德调用，`server/engine.py` 用 NumPy 枚举组合。浏览器保存当前方案，提交复算时带上路网和条件，无需安装数据库。
- **地图与搜索**由同源 `/amap.html` 加载高德 JS API 2.0、PlaceSearch、AutoComplete、Geocoder、Scale 和 Loca 2.0.0。`src/amapLayers.ts` 管理原生图层及动画生命周期，`src/mapScene.ts` 将算出的路线、地点和分时记录转换为主题数据，`src/poi.ts` 处理搜索与降级。
- **静态演示**由 `scripts/standalone.py` 把合成样本、页面和资源打入 HTML。`src/browserApi.ts` 处理本地指令，`src/browserEngine.ts` 在浏览器中求解。它不使用服务端凭据。
- **调参**时修改预算、租金、绕行、评价权重和经营参数会复用现有矩阵。移动或新增候选点、导入门店后只补发生变化或缺失的路段，重查受影响点位的周边。新商圈重置关站、起点权重、排除点和报价。两种策略共用同一组硬约束，综合权衡按每条确定新增路线的最高点位系数计分。
- **可选模型**只识别意图和提取参数。完整版配置模型后，即使在合成模式下，助手也可能调用外部模型。未配置时使用本地规则，模型解析失败时回退到规则。覆盖、组合和经营数字均由程序计算。

页面提交的高德配置优先于服务端默认值，保存在单个服务进程的会话内存中。空闲 2 小时、进程重启或主动清除后失效。清除会话不会删除服务端默认值。

如需设置默认值，可将 `.env.example` 复制为 `.env` 并按需填写。已有进程需重启才能读到修改，进程环境中的同名变量优先。

| 配置项 | 用途或默认值 |
| --- | --- |
| `AMAP_WEB_KEY`、`AMAP_JS_KEY`、`AMAP_JS_SECURITY_CODE` | 高德默认凭据，使用页面会话时可留空 |
| `AMAP_QPS`、`AMAP_MAX_REQUESTS` | 初始每秒请求上限 3、每次作业请求上限 60 |
| `MAX_REMOTE_CALLS_PER_MINUTE` | 每进程每分钟最多 24 次联网业务请求，含调用模型的对话 |
| `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL` | 可选模型配置。默认兼容接口为 `https://dashscope.aliyuncs.com/compatible-mode/v1`，模型为 `qwen-plus` |

详见[高德接入、额度和故障处理](docs/高德接入.md)。

## 从源码启动

在项目根目录执行。下面使用 Windows PowerShell，`$py` 指向新建的虚拟环境。另开终端时需重新设置该变量。

```powershell
npm.cmd ci
npm.cmd run build
py -3.12 -m venv .venv
$py = ".\.venv\Scripts\python.exe"
& $py -m pip install -r requirements.txt
& $py -m uvicorn server.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Linux 和 macOS 可使用以下命令。后续示例中的 `npm.cmd` 换为 `npm`，`& $py` 换为 `.venv/bin/python`。

```sh
npm ci
npm run build
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn server.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

开发前端时保持后端运行，另开终端执行 `npm.cmd run dev`。Vite 将 `/api` 和 `/_AMapService` 转发到本机 8000 端口。`npm.cmd run check` 仅检查类型，`npm.cmd run build` 同时检查类型并构建 `dist/index.html`、`dist/amap.html` 及静态资源。

### 接口速查

后端启动后可在 [FastAPI 文档](http://127.0.0.1:8000/docs) 查看请求模型。POST 使用 `application/json`，请求需带 `Content-Length` 且不超过 1,000,000 字节。

| 请求 | 用途 |
| --- | --- |
| `GET /api/status`、`GET /api/demo?industry=coffee` | 读取配置状态、加载独立合成样板。业态取 `coffee`、`tea` 或 `convenience`。`live` 表示三项配置已齐，实际授权另行核验 |
| `POST /api/amap/config`、`DELETE /api/amap/config` | 保存或清除当前浏览器会话中的高德配置 |
| `POST /api/amap/test` | 核验 Web 地点检索，浏览器另行测试地图 |
| `POST /api/amap/search`、`POST /api/amap/detail` | 按城市、关键词或类型、圆形或多边形范围分页检索，查询 POI 详情或按坐标反查地址 |
| `POST /api/analyze` | `source` 默认为 `demo`。使用 `live` 检索新商圈时可传 `centerPoiId`，传入已有 `network` 时刷新对应矩阵 |
| `POST /api/simulate`、`POST /api/chat` | 按当前路网和参数重新选点，或解析对话并返回计算结果 |
| `POST /api/route`、`POST /api/trip` | 在线复核 2 至 3 个点的步行路线。传 3 个点和 `compareDirect: true` 可对照直达。实勘链接支持 1 至 8 个点 |
| `POST /api/report` | 复算并返回 `markdown` 字段，供下载或打印 |

浏览器在线业务请求使用同源 Cookie 与 `X-AMap-Revision`，版本来自最近一次状态或配置响应的 `amap.revision`。当前会话被替换或过期后重新读取状态。服务端只回传加载地图所需的 JS Key，日志中应避免记录凭据、请求体、Cookie 和完整查询串。

`/api/analyze` 在开始前可返回 HTTP 错误。开始后以 `application/x-ndjson` 逐行发送 `stage` 进度。新商圈在线分析会发送 `preview` 覆盖预览，最后一条为 `data` 结果或带 `error` 和 `code` 的错误。即使 HTTP 为 200，也要检查流内错误和最终结果是否完整。输出中 `best` 始终指覆盖优先，`balanced` 为综合权衡，`context` 为各点依据与有效权重，`gap` 为当前策略的未覆盖路线和补点假设。

## 测试与复核

### 本地计算

```powershell
$py = ".\.venv\Scripts\python.exe"
& $py -m pip install pytest
& $py -m pytest -q
& $py -X utf8 -m scripts.verify_browser_engine
& $py -X utf8 -m scripts.verify_engine
```

后端测试使用模拟上游。双引擎对照通过 Node 的 `--experimental-strip-types` 运行 TypeScript，请使用支持该参数的 Node.js 22 版本。最后一条命令重新生成 `docs/validation.md`，本机用时会随环境变化。

### 浏览器与交互

安装 Microsoft Edge 和 Python 测试依赖。以下命令在完整应用已构建后运行，模拟在线测试自行启动临时服务。

```powershell
$py = ".\.venv\Scripts\python.exe"
& $py -m pip install playwright
& $py -X utf8 scripts/check_online_ui.py
& $py -X utf8 scripts/check_v3_map.py
```

两个脚本都使用模拟上游。`check_v3_map.py` 在浏览器中验证原生覆盖物、图层数据、检索回调、三维初始化失败和可视化降级。另行启动未配置高德与模型凭据的本机服务后，分别运行 `& $py -X utf8 scripts/check_ui.py`、`& $py -X utf8 scripts/check_motion.py` 和 `& $py -X utf8 scripts/check_v3.py`。默认访问 `http://127.0.0.1:8000/`，也可在脚本名后传入其他本机 URL。

生成独立 HTML 并在断网浏览器中验证时，可指定输出文件和对应的文件 URI。

```powershell
& $py -X utf8 scripts/standalone.py --output .artifacts/standalone.html
$page = ([Uri](Resolve-Path -LiteralPath .artifacts/standalone.html).Path).AbsoluteUri
& $py -X utf8 scripts/check_ui.py $page
& $py -X utf8 scripts/check_motion.py $page
& $py -X utf8 scripts/check_v3.py $page
```

省略 `--output` 只写入 `deliverables/顺路开店-V3-浏览器演示.html`。以上三个浏览器脚本的 `--standalone` 固定读取该路径。V2 演示和静态预览目录保留原版本。

首次打开时，数据就绪即显示工作台，无启动动画或额外等待。加载失败可点击「重试」。

交互测试检查快速调参、请求取消、失败回退、键盘焦点、移动端布局和减少动态效果。下表是成功操作的最短展示设置，实际帧采样会有偏差。请求较慢时不额外等待，失败、取消、页面隐藏或启用减少动态效果时跳过剩余等待。

| 操作 | 最短展示时间 |
| --- | ---: |
| 助手对话 | 900 毫秒 |
| 分析新商圈 | 1,200 毫秒 |
| 条件或经营参数复算 | 400 毫秒 |
| 恢复杭州示例、重置条件 | 600 毫秒 |
| 移动或新增候选点、导入门店 | 650 毫秒 |
| 切换推荐组合与候选点位 | 300 毫秒 |
| 切换工作台、验证实验室与决策报告 | 350 毫秒 |
| 切换对照组或路线筛选 | 250 毫秒 |
| 校验 CSV | 500 毫秒 |
| 复核路线、准备实勘地图、下载或打印 | 700 毫秒 |

### 四城联网验收

服务端凭据配齐后，可先用 `& $py -X utf8 -m scripts.check_live_map` 做单城浏览器检查。脚本临时启动本机服务，在 Edge 里分析杭州钱江新城，检查地图画布、三维切换、各专题的 Loca 状态和原生 PlaceSearch 结果。会消耗高德额度。退出码 2 表示缺少配置，1 表示检查未通过，0 表示通过。浏览器须支持 WebGL。脚本不保存截图和响应，建筑细节及路线位置仍应人工看图确认。

`& $py -X utf8 -m scripts.online_check` 在当前进程中直接调用 FastAPI，依次检查杭州钱江新城、上海陆家嘴、深圳南山科技园、北京国贸。它只读取进程环境或 `.env`，不继承浏览器会话。配置齐全时会消耗真实额度。

每城执行商圈分析和步行复核，总超时 120 秒。分别记录首份覆盖和完整分析耗时，并检查每个候选点的三类周边采样、两套推荐和两段经店路线与直达折线。完整分析是否达到 30 秒目标单独列出。遇到配置失效、授权失败或配额耗尽时停止后续城市检查。退出码 `0` 表示四城均通过后端检查，`1` 表示至少一城失败、采样不完整或 MCP 降级，`2` 表示缺少配置且未发起请求。

原四城联调报告记录的是 V2。V3 的三维渲染、地点检索、Loca、周边取样和路径复核需要使用本版脚本及有效账号再次验收。客户端唤起、模型调用、远程部署和实际经营表现另行核验。

## Windows 打包

在 Windows x64、Python 3.12 环境中构建。以下示例使用专用 wheel 目录和新文件名，便于验证后再替换发布包。

```powershell
$py = ".\.venv\Scripts\python.exe"
npm.cmd run build
& $py -m pip download --only-binary=:all: -r requirements.txt --dest .artifacts/wheels
& $py -X utf8 scripts/package_windows.py --wheels .artifacts/wheels --check
& $py -X utf8 scripts/package_windows.py --wheels .artifacts/wheels --output .artifacts/Shunlu-new.zip
```

`--check` 只检查清单。打包器将应用源码、测试、构建后的网页、启动器和技术文档装入 `Shunlu/`，排除真实 `.env`。只将本项目所需的 wheel 放入指定目录。省略 `--wheels` 时，首次补装依赖可能需要联网。

默认目标为 `deliverables/顺路开店-V3-高德联调版-Windows.zip`。打包器不会覆盖已有文件，重复构建请指定新的 `--output` 路径。完整解压新包，在 `Shunlu` 中运行 `.\start.cmd --check`。

## Docker 单服务部署

```sh
docker build -t shunlu:local .
docker run --rm --name shunlu -p 127.0.0.1:8000:8000 shunlu:local
```

如需读取已有 `.env`，在镜像名之前增加 `--env-file .env`。容器启动后可检查首页、`/amap.html` 和 `/api/status`。

远程部署时通过同源 HTTPS 转发页面、地图入口、`/api/` 和 `/_AMapService/`，保留原始 Host，并设置 `X-Forwarded-Proto` 为 `https`。按 [Uvicorn 代理配置](https://uvicorn.dev/settings/) 指定受信任的代理来源。对 `/api/analyze` 关闭代理缓冲，读取超时建议超过 120 秒。关闭接口缓存及敏感日志，按使用范围限制访问和调用频率。当前会话与配额计数位于进程内，使用单个服务进程可保持状态一致。
