# 顺路开店 V4 · 高德多店选址智能体

**多等一秒，为什么要换一家店？再少一元，还会换回来吗？**

给连锁拓店负责人一张可复查的路线清单。先扣掉旧店已经服务的路径，枚举预算内的新店组合。再挑出最值得走一遍的路线，把导航时间、现场排队和租金报价放回同一套计算中，逐条解释推荐变化。

| 业态 | 需求场景 | 出发点与目的地 | 500 米配套采样 |
| --- | --- | --- | --- |
| 咖啡 | 上班通勤 | 地铁出口 → 写字楼 | 商务园区、公交站 |
| 茶饮 | 逛街休闲 | 地铁或公交站 → 商场、影院 | 餐厅、休闲娱乐 |
| 便利店 | 回家途中 | 地铁或公交站 → 住宅小区 | 社区服务、快递站 |

## 快速开始

| 使用方式 | 打开方法 | 能力 |
| --- | --- | --- |
| 参赛候选包 | 完整解压后双击 `开始体验.html` | 选择离线演示、完整应用、操作视频或答辩材料 |
| Windows 免安装版 | 解压 `顺路开店-V4-Windows.zip`，进入 `Shunlu`，双击 `start.cmd` | Windows 10/11 x64，自带 Python 和依赖。可按需接入高德与大模型 |
| 独立 HTML | 用新版 Edge 或 Chrome 打开 `顺路开店-V4-浏览器演示.html` | 三个合成商圈、示意街区、对话、试算、实勘记录与报告。计算在本机完成，无需联网 |
| 源码与预构建网页 | 解压后按下文启动，或使用 Docker | 包含前后端、自动化测试、技术文档及构建后的页面。开发使用 Python 3.12 和 Node.js 22 |

启动器默认打开[本机工作台](http://127.0.0.1:8000/)，端口被占用时请以窗口显示为准。保持窗口开启，使用完毕按 Ctrl+C。可在 PowerShell 中执行 `.\start.cmd --check` 自检，详见 [Windows 免安装说明](docs/Windows免安装.md)。

### 先看一条决定组合的路线

默认是杭州钱江新城咖啡**合成样板**。选择顶部「3 分钟演示」跟随六步导览，或在「覆盖优先」下逐句询问助手。退出导览会恢复原方案，使用自己的数据前先退出导览。

| 对助手说 | 入选与新增 | 复算依据 |
| --- | --- | --- |
| 保持默认 | B + C，17 条 | 预算 60,000 元，最多两店。B + C 月租 57,000 元。简单取单店前两名仅新增 13 条 |
| C 店排队 15 秒 | B + C，17 条 | 江锦路 C 口经 C 到杭州平安金融中心，多走 165 秒，加上等待刚好 180 秒 |
| 那再多等一秒呢？ | B + H，16 条 | 181 秒超限，B + C 最多也只能新增 16 条，B + H 月租少 6,000 元 |
| 租金谈到 23,000 元 | B + H，16 条 | 两组总租都为 51,000 元。B + H 平均用时更短，36.3 秒对 54.8 秒 |
| C 店月租降到 22999 元 | B + C，16 条 | 总租 50,999 元，便宜 1 元。丢失的临界路线仍然超时，比较两组路线明细可看到覆盖对象变化 |

「等待与报价试算表」将三档等待和三档报价交叉复算。可以只预览，或应用某格条件再撤销。入选格数只描述这些假设。按分报价时，22,999.99 元也能打破平局。**一秒与一元展示的是算法边界，签约前需多次实测。** 更多操作及验证范围见[演示与验收指南](docs/V4验收与演示.md)。

### 怎样读结果

- 样板含 4 个出口、12 个目的地、8 个候选点和 3 家旧店。48 对起终点中 35 对直达不超过 15 分钟，初始等权，旧店覆盖 7 对。路线条数不代表客流、订单或盈利。
- 每条路径的额外用时 = 起点到店 + 店到终点 − 直达 + 该店等待。直达缺失时排除样本，经店缺段或比直达快超过 1 秒时该经店路径按未知处理。旧店覆盖不明时不计入确定新增。遇到重叠只计一次。详见[算法验证](docs/validation.md)。
- 「覆盖优先」依次比较新增覆盖权重、总月租、平均额外用时。「综合权衡」还考虑竞品与配套。两者共用硬约束。地图的「总览、热力、价值、竞品、配套、流向、差异」共用当前方案。
- 「热力 → 实勘」记录三个时段各 15 分钟的人次，空白表示未采集，0 表示确实观察到零人次。此项仅本页展示。店铺实勘中的报价和排队秒数会参与重算。刷新、恢复示例或切换业态前先导出需要的报告。

### 使用高德在线分析

1. 在完整版点击顶部「合成演示」，选择「在线演示」。填入本人获授权的 Web 服务 Key、JS API Key 和配套安全密钥，或使用服务端已配置的凭据。
2. 选择城市与商圈，必要时在「高级设置」缩小采样。连接测试、地图、检索、步行与实勘链接会消耗额度。点击「保存并开始分析」，先看覆盖预览，再核对周边抽样、地图与分析依据。
3. 在「验证实验室」选一条路径，查看两段经店步行与直达路线。核对入口与方向，确认后将用时应用到该路线。另行填写排队和报价，再看新增、失去的路径。准备实勘时可生成专属地图。高德地点不证明铺位正在招租。
4. 返回「合成演示」可恢复此前的示例。切回时保留会话配置，共用电脑请主动清除。授权或地图核验失败时会提示原因，保留可用的方案。详见[高德接入与额度](docs/高德接入.md)。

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

安装前述依赖及 Microsoft Edge。以下检查默认使用合成样本和模拟接口，不需要高德或模型密钥。双引擎对照使用支持 `--experimental-strip-types` 的 Node.js 22。

```powershell
$py = ".\.venv\Scripts\python.exe"
& $py -m pip install pytest playwright
& $py -X utf8 -m pytest -q
& $py -X utf8 -m scripts.verify_browser_engine
& $py -X utf8 -m scripts.verify_engine
node scripts/check_agent.mjs
node --experimental-strip-types scripts/check_scenarios.mjs
& $py -X utf8 scripts/check_live_v4.py
& $py -X utf8 scripts/check_online_ui.py
& $py -X utf8 scripts/check_v3_map.py
& $py -X utf8 scripts/check_v4_map.py
```

`verify_engine` 会重新生成 `docs/validation.md`，用时随本机环境变化。另启动无凭据的应用，再执行以下交互回归。脚本默认访问本机 8000 端口，也可在文件名后附本机 URL 或独立 HTML 的文件 URI。

```powershell
& $py -X utf8 scripts/check_v4.py
& $py -X utf8 scripts/check_v3.py
& $py -X utf8 scripts/check_ui.py
& $py -X utf8 scripts/check_motion.py
```

`check_live_v4.py` 缺省只做模拟。旧联调脚本、单独的三点补测及显式联网选项可能消耗真实额度。常规验收无需运行它们。

## 构建交付版本

Windows x64 维护者可以按 [打包说明](docs/Windows免安装.md) 准备依赖。下列命令使用已校验的本地缓存，首次构建免安装包时可用 `--fetch` 获取固定版本。

```powershell
npm.cmd run build
& $py -X utf8 scripts/portable_windows.py --check
& $py -X utf8 scripts/portable_windows.py --smoke
& $py -X utf8 scripts/standalone.py --smoke
& $py -X utf8 scripts/package_windows.py
```

三项输出默认写入 `deliverables/V4/`。已有文件不会被覆盖，重复构建请传 `--output` 指向新文件。源码包可另传 `--wheels .artifacts/wheels` 加入已校验的离线依赖。

## Docker 单服务部署

```sh
docker build -t shunlu:local .
docker run --rm --name shunlu -p 127.0.0.1:8000:8000 shunlu:local
```

如需读取已有 `.env`，在镜像名之前增加 `--env-file .env`。容器启动后可检查首页、`/amap.html` 和 `/api/status`。

远程部署时通过同源 HTTPS 转发页面、地图入口、`/api/` 和 `/_AMapService/`，保留原始 Host，并设置 `X-Forwarded-Proto` 为 `https`。按 [Uvicorn 代理配置](https://uvicorn.dev/settings/) 指定受信任的代理来源。对 `/api/analyze` 关闭代理缓冲，读取超时建议超过 120 秒。关闭接口缓存及敏感日志，按使用范围限制访问和调用频率。当前会话与配额计数位于进程内，使用单个服务进程可保持状态一致。
