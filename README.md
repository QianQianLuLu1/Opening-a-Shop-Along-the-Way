# 顺路开店 · 高德多店选址智能体

**说出开店计划，比较同城商圈，再对照各处铺位的租金、保本单量和回本期。**

双击 `start.cmd` 打开顺路开店。首页可直接输入“我有30万元，想在杭州开一家咖啡店，希望一年半回本”。核对城市、业态、可用资金和单独的月租预算，再比较同城最多 3 个商圈。点「体验杭州三商圈」可用模拟数据查看完整流程。原有「寻找商铺」「对比已有铺位」「体验示例」及工作台仍可直接进入。同一浏览器下次打开时会恢复上次项目。点左上角「顺路开店」回到首页。

[V9 使用指南](docs/V9使用指南.md)包含租金建议、公告提取、授权接口、考察建议、商圈复查和跨商圈多店试算。按订单降至 80% 时的保本能力给出可编辑的租金建议。单店投入和回本目标已知时再按较低上限计算。目标默认提示风险，可开启严格筛选。没有可靠报价时给出找铺方向与现场清单。

开发验收可直接运行 `npm run accept`，详见[自动验收说明](docs/自动验收.md)。

每个商圈独立保存。综合评分按盈利与回本、资金与月租、可比客流、步行和竞争五项合计 100 分。资料不全时保留分项结果。点击「使用最新数据重新比较」可查看报价与排序的变化。进入「多店组合试算」可以给同组最多 3 个商圈、4 家店设置共用预算，自动推荐或手动选店，再下载试算报告。旧版工作台说明见 [V8 使用指南](docs/V8使用指南.md)。

网站的 `POST /api/selection/intent` 按规则识别 1 至 500 字开店需求，默认不调用外部模型。模型辅助识别需先核对服务并确认发送当次原文。不要在原文中写入密钥或联系人信息。独立 HTML 使用同一份规则离线识别。

进入「铺位对比」记录报价与竞品，进入「经营分析」切换单店、现金流与分流、压力测试和经营复盘。在 HTTPS 站点通过 `/?field=1` 打开手机实勘，等待「可离线使用」再断网。普通 JSON 不含联系方式与照片，跨设备交换附件请用「项目管理 → 实勘包与备份」。

默认仅在本机保存。使用「项目管理 → 账号与同步」可以在同一个服务器内共享项目、分配角色，也可接入自选 WebDAV 云盘备份和恢复。首次同步或备份前请核对照片、联系人、定位和备注。

[V7 使用指南](docs/V7使用指南.md)包含保本转化率与谈租上限的算例、开店核查、竞品调查和两版开店规划书。旧项目可参考 [V6 使用指南](docs/V6使用指南.md)。

「商铺招租」只筛选已收集的线索，支持[线索表](docs/templates/招租线索导入模板.csv)、Excel 和自选授权接口。「商圈数据」内置 267 条带来源的 GeoNames 城市背景数据。地名索引另含 369 个城市或地区条目、3,018 个区县等地名和 258 个交通站点参考。区划参考截至 2023 年 6 月。可查全国或部分地方的交易平台，入口仅供人工查阅。公告、门前实测、竞品销量和真实租金均需单独核实。

个人和小团队可以按下面的步骤复查路线。先扣掉旧店已经服务的路径，枚举预算内的新店组合。再挑出最值得走一遍的路线，把导航时间、现场排队和租金报价放回同一套计算中，逐条解释推荐变化。

| 业态 | 需求场景 | 出发点与目的地 | 500 米配套采样 |
| --- | --- | --- | --- |
| 咖啡 | 上班通勤 | 地铁出口 → 写字楼 | 商务园区、公交站 |
| 茶饮 | 逛街休闲 | 地铁或公交站 → 商场、影院 | 餐厅、休闲娱乐 |
| 便利店 | 回家途中 | 地铁或公交站 → 住宅小区 | 社区服务、快递站 |
| 正餐 | 下班聚餐 | 交通站点 → 写字楼、商场 | 休闲娱乐、公交站 |
| 快餐 | 工作日午餐 | 交通站点 → 办公楼、园区 | 便利店、公交站 |
| 烘焙 | 早餐与下午茶 | 交通站点 → 写字楼、社区 | 咖啡、购物中心 |
| 药店 | 就医与社区购药 | 交通站点 → 医院、社区 | 社区服务、诊所 |
| 水果店 | 下班采购 | 交通站点 → 小区、菜市场 | 快递站、社区服务 |

## 快速开始

| 使用方式 | 打开方法 | 能力 |
| --- | --- | --- |
| Windows 免安装版 | 解压 `顺路开店-V9-Windows.zip`，进入 `Shunlu`，双击 `start.cmd` | Windows 10/11 x64，自带 Python 和依赖。可按需接入高德与大模型 |
| 宝塔公开版 | 解压 `顺路开店-V9-宝塔部署版.zip`，按[宝塔部署说明](docs/宝塔部署说明.md)配置 Python 项目 | 访客各自配置高德和模型密钥。内含预构建网页，服务器无需 Node.js |
| 独立 HTML | 用新版 Edge 或 Chrome 打开 `顺路开店-V9-浏览器演示.html` | 离线识别、杭州三商圈模拟、八种业态的路线示例、项目管理、实勘比铺、经营分析和报告 |
| 源码与预构建网页 | 解压后按下文启动，或使用 Docker | 包含前后端、自动化测试、技术文档及构建后的页面。开发使用 Python 3.12 和 Node.js 22 |

Windows 启动器默认打开[本机工作台](http://127.0.0.1:8000/)，端口被占用时请以窗口显示为准。保持窗口开启，使用完毕按 Ctrl+C。可在 PowerShell 中执行 `.\start.cmd --check` 自检，详见 [Windows 免安装说明](docs/Windows免安装.md)。

### 用自己的铺位试算

1. 在首页选择「对比已有铺位」，填写商圈和业态，填写月租预算、店数、可用资金和绕行上限。选择「自定义业态」可以指定高德出发点、目的地、配套、竞品关键词与综合权重。
2. 在「铺位对比」录入铺位名称和月租即可试算。下载 UTF-8 CSV 模板可批量导入[铺位](docs/templates/铺位导入模板.csv)、[客流](docs/templates/客流导入模板.csv)、[客群](docs/templates/客群导入模板.csv)、[商圈](docs/templates/商圈导入模板.csv)、[竞品](docs/templates/竞品导入模板.csv)和[月报](docs/templates/月报导入模板.csv)。[招租表](docs/templates/招租导入模板.csv)从「导入招租」单独预览，新报价经勾选后更新已有铺位。
3. 在「经营分析」核对每店订单和成本，用「保本转化率」核对所需到店成交率，用「租金谈判」算出月租上限，再试算分流、涨租、用工、税费和淡旺季。「压力测试」需确认采用才会写入。复盘沿用锁定时的开业预测。
4. 在「预览推荐条件 → 盈利优先」核对收支，勾选确认后预览，再选择是否应用。可离线比较各组合。要核对路线，先用「带入高德核对」提交有报价和坐标的候选点，再预览经营条件。
5. 在「实勘与报价」逐张核查门店照片。可直接手填，使用支持图片的模型时需逐张确认。请勿上传含有个人隐私的图片。商圈人口、消费和客流仅来自人工或授权资料，系统不会把高德地点数当成人流量。
6. 在「决策报告」选择店主行动版或合伙人决策版，下载 Markdown 或打印为 PDF。在「项目管理」导出项目备份。跨设备传递照片时使用实勘包并明确勾选包含照片。

### 先看一条决定组合的路线

首页点「进入工作台」打开杭州钱江新城咖啡**合成样板**。选择顶部「3 分钟演示」跟随六步导览，或在「覆盖优先」下逐句询问助手。退出导览会恢复原方案，使用自己的数据前先退出导览。

| 对助手说 | 入选与新增 | 复算依据 |
| --- | --- | --- |
| 保持默认 | B + C，17 条 | 预算 60,000 元，最多两店。B + C 月租 57,000 元。简单取单店前两名仅新增 13 条 |
| C 店排队 15 秒 | B + C，17 条 | 江锦路 C 口经 C 到杭州平安金融中心，多走 165 秒，加上等待刚好 180 秒 |
| 那再多等一秒呢？ | B + H，16 条 | 181 秒超限，B + C 最多也只能新增 16 条，B + H 月租少 6,000 元 |
| 租金谈到 23,000 元 | B + H，16 条 | 两组总租都为 51,000 元。B + H 平均用时更短，36.3 秒对 54.8 秒 |
| C 店月租降到 22999 元 | B + C，16 条 | 总租 50,999 元，便宜 1 元。丢失的临界路线仍然超时，比较两组路线明细可看到覆盖对象变化 |

「等待与报价试算表」将三档等待和三档报价交叉复算。可以只预览，或应用某格条件再撤销。入选格数只描述这些假设。按分报价时，22,999.99 元也能打破平局。**一秒与一元展示的是算法边界，签约前需多次实测。** V7 项目与经营指标见[使用指南](docs/V7使用指南.md)，原有临界路线的详细演练见[V4 演示与验收指南](docs/V4验收与演示.md)。

### 怎样读结果

- 样板含 4 个出口、12 个目的地、8 个候选点和 3 家旧店。48 对起终点中 35 对直达不超过 15 分钟，初始等权，旧店覆盖 7 对。路线条数不代表客流、订单或盈利。
- 「开店数量」和「更多条件」都支持 0 至 4 家。设为 0 家只评估已有覆盖，仍可点开候选点查看单店测算。已有门店各自覆盖的路线可能重合，合计时只计一次。
- 点击地图上的已有门店，选择「记录等待与备注」，也可从报告的「已有门店实勘」进入。保存后重算已有覆盖、新增覆盖及合计覆盖。等待支持 0 至 3600 整秒，备注最多 160 字。候选点可另填月租和排除状态。
- 每条路径的额外用时 = 起点到店 + 店到终点 − 直达 + 该店等待。直达缺失时排除样本，经店缺段或比直达快超过 1 秒时该经店路径按未知处理。旧店覆盖不明时不计入确定新增。遇到重叠只计一次。详见[算法验证](docs/validation.md)。
- 「覆盖优先」依次比较新增覆盖权重、总月租、平均额外用时。「综合权衡」还考虑竞品与配套。两者共用硬约束。地图的「总览、热力、价值、竞品、配套、流向、差异」共用当前方案。
- 「热力 → 实勘」记录三个时段各 15 分钟的人次，空白表示未采集，0 表示确实观察到零人次。可勾选「同时保存到本机项目」，在项目里预览并采用起点权重。店铺实勘中的报价和排队秒数会参与重算。刷新、恢复示例或切换业态前先导出需要的报告。

### 调整材质和点触光感

在完整版打开「设置 → 外观」，在独立 HTML 打开顶部「合成演示」。点预览中的「街区」或「热力」查看背景透色，切换「真实」（8 px）、「自然」（默认，16 px）或「柔和」（26 px）即可调整模糊程度。地图浮层、导航和弹窗使用通透材质，列表及报告正文保持清晰底色。预览使用合成街区，不会切换工作台地图或消耗联网额度。

「点触光感」默认开启。按下按钮时，微光从触点亮起，键盘激活时居中亮起。开启系统「减少动态效果」会暂停光感和动画。系统减少透明度时默认使用实色，可在外观中开启「通透材质」。高对比度模式和缺少背景模糊支持的浏览器保留实色。外观偏好只存于当前浏览器，禁用本地存储时仅在当前页面生效。

### 在「设置」中填写密钥

完整版顶部的 **「设置」** 集中管理两项服务。高德地图和选址助手可独立使用，打开设置不会启动分析。独立 HTML 只使用本地样本和规则。

| 目标 | 在哪里填写 | 需要准备 |
| --- | --- | --- |
| 用高德检索商圈、复核路线 | 「设置」→「高德地图」→「在线演示」。也可点顶部「合成演示」或「在线演示」直达 | 高德 Web 服务 Key、JS API Key 和配套 JS 安全密钥 |
| 自定义对话模型 | 「设置」→「选址助手」。也可点左侧输入框下方的「本地分析」或当前模型名称直达 | 模型 API Key、接口地址（Base URL）和模型名称 |

在模型页选择服务商或「自定义」，核对 Base URL 和模型名称后填写 API Key。页面配置仅支持公网 HTTPS 的 OpenAI 兼容接口，模型需支持 JSON 输出。程序会自动追加 `/chat/completions`。点击「保存配置」后下一轮对话即可使用，无需重启。「测试连接」不会保存配置，测试和对话都可能产生费用。详见[选址助手模型接入](docs/高德接入.md#可选大模型)。

高德地图和选址助手共用**密钥保存方式**。宝塔公开版默认「仅本次会话」，也可主动选择「浏览器缓存」。选择前已提交的密钥需要重新填写才能被记住。切回会话时浏览器会清除这两项缓存。

本机版保存密钥后可切换以下两种方式。

- **本机保存（默认）**：密钥写入服务端本机文件 `data/credentials.json`（可用 `SHUNLU_DATA_DIR` 改变目录，POSIX 下权限为 `0600`），关闭浏览器或重启应用后仍保留，下次打开无需重新填写。共用电脑可在页面点击「清除配置」或删除该文件。
- **浏览器缓存**：密钥以明文保存在当前浏览器的 `localStorage` 中，会话缺失时自动回灌；清除浏览器数据后需重新填写，共享电脑请谨慎使用。

在本机与浏览器缓存之间切换时，页面会先完成双向迁移再删除源数据；写入失败会保留原密钥并提示原因。仅使用 `.env` 服务端默认配置时不显示切换控件，环境默认密钥也不会被导出。

### 使用高德在线分析

1. 打开「设置」→「高德地图」→「在线演示」，填入三项高德凭据，或使用服务端已配置的凭据。
2. 选择城市、商圈和业态。展开「自有点位」，可以手填名称和高德坐标，也可以下载模板后导入 CSV。已有门店最多 40 家，候选点最多 20 个。提交自有候选点后默认只分析这些点，勾选「用高德自动补充候选点」可按目标总数补足。
3. 检查「高级设置」的请求估算，点击「保存并开始分析」。在线地图、检索、步行和实勘链接等会消耗高德额度。
4. 点「查看地点详情」核对品牌、评分、营业时间和导航位置。按实际动线选择 POI 坐标、导航入口或导航出口。修改已加入的店铺需确认重算，再到「验证实验室」核对两段经店步行与直达路线。高德地点不证明铺位正在招租。
5. 返回「合成演示」可恢复此前的示例。切回时保留会话配置，共用电脑请主动清除。授权或地图核验失败时会提示原因。详见[高德接入与额度](docs/高德接入.md)及[功能检查清单](docs/前后端功能检查清单.md)。

## 架构与配置

- **完整应用**使用 React 和 Zustand 管理交互与当前方案。FastAPI 校验参数，`server/providers.py` 和 `server/amap.py` 负责高德调用，`server/engine.py` 用 NumPy 枚举组合。浏览器保存当前方案，提交复算时带上路网和条件，本机比铺无需安装数据库。首次使用账号或协作时由 Python 内置 SQLite 建立数据文件。
- **地图与搜索**由同源 `/amap.html` 加载高德 JS API 2.0、PlaceSearch、AutoComplete、Geocoder、Scale 和 Loca 2.0.0。`src/amapLayers.ts` 管理原生图层及动画生命周期，`src/mapScene.ts` 将算出的路线、地点和分时记录转换为主题数据，`src/poi.ts` 处理搜索与降级。
- **静态演示**由 `scripts/standalone.py` 把合成样本、页面和资源打入 HTML。`src/browserApi.ts` 处理本地指令，`src/browserEngine.ts` 在浏览器中求解。它不使用服务端凭据。
- **调参**时修改预算、租金、绕行、评价权重和经营参数会复用现有矩阵。移动或新增候选点、导入门店后只补发生变化或缺失的路段，重查受影响点位的周边。新商圈重置关站、起点权重、排除点和报价。覆盖优先和综合权衡共用基础约束。综合权衡按每条确定新增路线的最高点位系数计分。盈利优先额外检查已确认的经营假设、分流后月结余与可选的建议备款上限。
- **可选模型**可识别助手意图并提取参数。配置模型后，即使在合成演示中，助手也可能调用外部模型。解析失败时回退到本地规则。图片能力单独逐张确认，只提供可手工修正的观察建议。覆盖、组合和经营数字均由程序计算。

本机版高德和模型配置分别保存在服务进程的会话内存及本机密钥文件中，默认写入本机文件并优先于 `.env` 默认值，当前浏览器会话优先于本机文件。清除其中一项只移除该项的会话与本机配置，恢复该项的服务端默认值，另一项保持不变。选择浏览器缓存时密钥转存 `localStorage`，会话空闲 2 小时或进程重启后由缓存自动回灌；清除浏览器数据后需重新填写。

如需设置默认值，可将 `.env.example` 复制为 `.env` 并按需填写。已有进程需重启才能读到修改，进程环境中的同名变量优先。

| 配置项 | 用途或默认值 |
| --- | --- |
| `SHUNLU_TEAM`、`SHUNLU_SIGNUP_CODE` | 本站协作开关（默认 1，0 禁用），注册邀请码（默认空，允许自行注册）。对外部署优先设置邀请码。 |
| `AMAP_WEB_KEY`、`AMAP_JS_KEY`、`AMAP_JS_SECURITY_CODE` | 高德默认凭据，使用页面密钥配置时可留空 |
| `AMAP_QPS`、`AMAP_MAX_REQUESTS` | 初始每秒请求上限 3、每次作业请求上限 60 |
| `MAX_REMOTE_CALLS_PER_MINUTE` | 每进程每分钟最多 24 次联网业务请求，含调用模型的对话 |
| `SHUNLU_DATA_DIR` | 本机密钥文件目录，默认项目根 `data/`，其中文件为 `credentials.json`。部署时指向可写且仅服务账号可访问的目录 |
| `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL` | 可选模型配置。默认兼容接口为 `https://dashscope.aliyuncs.com/compatible-mode/v1`，模型为 `qwen-plus` |

详见[高德接入、额度和故障处理](docs/高德接入.md)。

## 宝塔公开部署

在宝塔使用 Python 3.12 独立环境安装 `requirements.txt`，项目路径选 `/www/wwwroot/shunlu`，自定义命令填 `python start.py`。以 `www` 用户运行一个进程，默认监听 `localhost:8000`。同机 Nginx 转发至 `http://localhost:8000`，保留原始 Host 和协议。若修改 `PORT`，同步更新面板端口和所用 Nginx 配置中的目标端口。

已用 `dist` 提供静态首页时，将 `nginx-static-proxy.conf.example` 的内容放到该域名的 `server` 内，仅转发 `/api/` 和 `/_AMapService/`。新站点可选用整站反代模板 `nginx.conf.example`。两种方案只选一种，检查配置并重载 Nginx 后生效。

在服务器运行 `curl --noproxy '*' -fsS http://localhost:8000/api/status`。如果本机正常而域名接口返回 404，请按包内 `宝塔部署说明.md` 检查域名绑定和反代规则。确认 HTTPS 证书覆盖当前域名、域名下的 `/api/status` 返回公开模式后再输入密钥。

公开入口只读取端口与调用限制，忽略本机保存的密钥及环境默认凭据。用 `GET /api/status` 确认 `publicMode` 是 `true`。本机版的凭据迁移接口会导出本机文件里的密钥，请勿直接把本机服务开放给匿名访客。

没有 `.env` 文件时直接使用面板环境变量和默认值。使用 `.env` 时需要安装 `python-dotenv`，宝塔包将它固定为 `1.2.4`。旧包报「无法加载 dotenv」时，可在项目虚拟环境运行 `python -m pip install -r requirements.txt`，确认 `python -c "import start; print(start.app.title)"` 输出「顺路开店」再重启。

从源码重新制作部署包时，在构建机上运行以下命令。默认输出到 `deliverables/V9/顺路开店-V9-宝塔部署版.zip`。已有同名文件时可用 `--output` 另选路径。

```sh
npm ci
npm run build
python -m scripts.package_baota
```

## 从源码启动

在项目根目录执行。下面使用 Windows PowerShell，`$py` 指向新建的虚拟环境。另开终端时需重新设置该变量。

```powershell
npm.cmd ci
npm.cmd run build
py -3.12 -m venv .venv
$py = ".\.venv\Scripts\python.exe"
& $py -m pip install -r requirements.txt
& $py -m uvicorn server.main:app --host localhost --port 8000 --no-access-log
```

Linux 和 macOS 可使用以下命令。后续示例中的 `npm.cmd` 换为 `npm`，`& $py` 换为 `.venv/bin/python`。

```sh
npm ci
npm run build
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn server.main:app --host localhost --port 8000 --no-access-log
```

开发前端时保持后端运行，另开终端执行 `npm.cmd run dev`。Vite 将 `/api` 和 `/_AMapService` 转发到 `http://localhost:8000`。浏览器始终使用同域路径。宝塔发布版由 Nginx 转发，服务器无需启动 Vite。`npm.cmd run check` 仅检查类型，`npm.cmd run build` 同时检查类型并构建 `dist/index.html`、`dist/amap.html` 及静态资源。

### 接口速查

后端启动后可在 [FastAPI 文档](http://localhost:8000/docs) 查看请求模型。常规 POST 使用 `application/json`，请求需带 `Content-Length` 且不超过 1,000,000 字节。项目同步与单张照片分析分别采用独立大小限制。

下表中的本机文件操作只适用于本机版。宝塔公开版的高德和模型配置请求统一使用 `storage: "session"`，浏览器缓存由前端管理。公开版禁止调用 `/api/storage/export` 和 `/api/storage/mode`，清除有效会话时须携带对应的版本头。

| 请求 | 用途 |
| --- | --- |
| `GET /api/status`、`GET /api/demo?industry=coffee` | 读取配置状态、加载独立合成样板。业态取 `coffee`、`tea`、`convenience`、`restaurant`、`fastfood`、`bakery`、`pharmacy` 或 `fruit`。`live` 表示已配置高德，`llm` 表示已配置模型。`amap.source` 与 `llmConfig.source` 为 `session`、`local`、`env` 或 `none`，`persisted` 表示本机文件是否含对应配置。实际授权另行核验 |
| `POST /api/amap/config`、`DELETE /api/amap/config` | 保存或清除高德配置。可传 `storage: "local" \| "browser"`（默认 `local`）选择写入本机文件或仅保留浏览器会话；清除会同时删除本机对应配置 |
| `POST /api/amap/test` | 核验 Web 地点检索，浏览器另行测试地图 |
| `POST /api/amap/search`、`POST /api/amap/detail` | 按城市、关键词或类型、圆形或多边形范围分页检索，查询 POI 详情或按坐标反查地址 |
| `GET /api/llm/photo-target` | 确认服务域名、模型与配置标识。未配置时返回 `enabled: false` |
| `POST /api/llm/inspect-photo` | 仅允许单张 `image/jpeg`，上限 2 MiB。携带 `X-LLM-Revision` 和 `X-Photo-Consent: once`。不自动重试 |
| `POST /api/llm/test` | 传 `{}` 测试当前模型，或传 `apiKey`、`baseUrl`、`model` 临时测试一组配置。测试不保存 |
| `POST /api/llm/config`、`DELETE /api/llm/config` | 提交 `apiKey`、`baseUrl`、`model` 与可选 `storage`（默认 `local`）保存模型，或清除会话及本机配置并恢复服务端默认值 |
| `POST /api/storage/export` | 请求体为 `{}`。只读导出本机文件中的高德（`webKey`、`jsKey`、`securityCode`、`options`）与模型配置，无则为 `null`。仅此接口显式返回完整凭据且响应 `no-store` |
| `POST /api/storage/mode` | `{"mode":"browser"}` 删除本机文件并保留当前会话；`{"mode":"local","amap"?:…,"llm"?:…}` 校验后一次原子写入本机文件并建立当前浏览器会话 |
| `POST /api/analyze` | `source` 默认为 `demo`。使用 `live` 检索新商圈时可传 `centerPoiId`、`stores`、`candidates` 和 `supplementCandidates`（默认 `false`）。传入已有 `network` 时刷新对应矩阵 |
| `POST /api/simulate`、`POST /api/chat` | 按当前路网和参数重新选点，或解析对话并返回计算结果 |
| `POST /api/route`、`POST /api/trip` | 在线复核 2 至 3 个点的步行路线。传 3 个点和 `compareDirect: true` 可对照直达。实勘链接支持 1 至 8 个点 |
| `POST /api/report` | 复算并返回 `markdown` 字段，供下载或打印 |

协作接口使用独立的同源 HttpOnly Cookie。账号入口在 `/api/team/register`、`/api/team/login`、`/api/team/logout` 和 `/api/team/me`。项目读写走 `/api/team/projects` 与其项目编号子路径，更新需传版本号，冲突返回 409。成员在 `members` 子路径管理。JPEG 先上传到 `/api/team/uploads/{key}`，随版本提交。云盘在 `/api/team/dav/` 下连接、列举、备份、恢复。数据目录需持久化且位于网站静态根目录之外。

浏览器使用同源 Cookie。高德请求使用 `X-AMap-Revision`，对应 `amap.revision`。模型请求和助手对话使用 `X-LLM-Revision`，对应 `llmConfig.revision`。会话被替换或过期后重新读取状态。服务端只回传加载地图所需的 JS Key，日志中应避免记录凭据、请求体、Cookie 和完整查询串。

`/api/analyze` 在开始前可返回 HTTP 错误。开始后以 `application/x-ndjson` 逐行发送 `stage` 进度。新商圈在线分析会发送 `preview` 覆盖预览，最后一条为 `data` 结果或带 `error` 和 `code` 的错误。即使 HTTP 为 200，也要检查流内错误和最终结果是否完整。输出中 `best` 始终指覆盖优先，`balanced` 为综合权衡，`profit` 为盈利优先，`profitReason` 说明暂缓开店的原因，`context` 为各点依据与有效权重，`gap` 为当前策略的未覆盖路线和补点假设。

## 测试与复核

日常运行 `npm run accept`，完整交付运行 `npm run accept:release`。两者均由脚本完成验证。打开 `.artifacts/acceptance/index.html` 查看结果，可选抽看 3 张截图。结果页提供 8 分钟倒计时，包含启动与读取摘要在内的操作预算共 9 分 30 秒。详细步骤见 `docs/自动验收.md`。首次安装测试依赖请执行 `python -m pip install -r requirements-release.txt`。以下单项命令用于排查失败。


安装前述依赖及 Microsoft Edge。源码交付包含应用测试。仓库中的大赛文档生成、材料归档测试依赖独立的参赛材料工具，仅在完整开发仓库中运行。以下检查默认使用合成样本和模拟接口，不需要高德或模型密钥。双引擎对照使用支持 `--experimental-strip-types` 的 Node.js 22。

```powershell
$py = ".\.venv\Scripts\python.exe"
& $py -m pip install pytest playwright
& $py -X utf8 -m pytest -q
& $py -X utf8 -m scripts.verify_browser_engine
& $py -X utf8 -m scripts.verify_engine
npm.cmd test
& $py -B -X utf8 scripts/check_v6.py --shots .artifacts/v6-review
& $py -B -X utf8 -m scripts.check_v7 --shots .artifacts/v7-review
& $py -B -X utf8 -m scripts.check_v8 --shots .artifacts/v8-review
& $py -B -X utf8 -m scripts.check_v9 --shots .artifacts/v9-review --samples .artifacts/v9-examples
& $py -B -X utf8 -m scripts.check_project_online
& $py -X utf8 scripts/check_live_v4.py
& $py -X utf8 scripts/check_online_ui.py
& $py -X utf8 -m scripts.check_public_ui
& $py -X utf8 scripts/check_appearance.py
& $py -X utf8 scripts/check_initial_sites.py
& $py -X utf8 scripts/check_walk_anchors.py
& $py -X utf8 scripts/check_v3_map.py
& $py -X utf8 scripts/check_v4_map.py
```

`python -X utf8 scripts/check_improvements.py` 在本机测试引导、盈利推荐、压力、客流、商圈、招租、逐张照片授权和自定义业态。模型返回使用模拟数据。

`check_v6.py` 默认在本机临时目录启动测试服务，以模拟项目测试手机断网、照片与实勘包、资金试算、复盘和双账号冲突。WebDAV 的往返测试由 `tests/test_team.py` 在模拟服务中完成。请勿向测试脚本传入真实账号服务地址。

`check_appearance.py` 使用 `npm run build` 生成的页面并自启临时服务，也可传入 `--standalone "文件路径.html"` 断网验证独立版。`verify_engine` 会重新生成 `docs/validation.md`，用时随本机环境变化。另启动无凭据的应用，再执行以下交互回归。脚本默认访问本机 8000 端口，也可在文件名后附本机 URL 或独立 HTML 的文件 URI。

```powershell
& $py -X utf8 scripts/check_v5.py http://127.0.0.1:8000/
& $py -X utf8 scripts/check_v4.py
& $py -X utf8 scripts/check_store_review.py
& $py -X utf8 scripts/check_v3.py
& $py -X utf8 scripts/check_ui.py
& $py -X utf8 scripts/check_motion.py
```

`check_online_ui.py` 通过模拟服务验证高德和选址助手的设置流程，以及默认本机保存、浏览器缓存自动回灌、双向迁移、失败回滚与清除；脚本使用临时密钥目录，不会写入仓库 `data/`。`check_live_v4.py` 缺省只做模拟。旧联调脚本、单独的三点补测及显式联网选项可能消耗真实额度。常规验收无需运行它们。

### 地名索引与许可

地名参考来自 [china-division 2.7.0](https://registry.npmjs.org/china-division/-/china-division-2.7.0.tgz) 的 pca-code.json 与 [GeoNames 中国条目](https://download.geonames.org/export/dump/CN.zip)。前者的发布包许可保存在 `docs/china-division-LICENSE.txt`，后者按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 精简为站名和编号。重建可运行 `python -m scripts.public_districts --divisions pca-code.json --geo CN.zip`，不传文件时会联网读取上游数据。仅将地名用于检索提示，请核对现名与营业状态。资料日期和城市统计的适用范围见使用指南。

## 构建交付版本

Windows x64 维护者可以按 [打包说明](docs/Windows免安装.md) 准备依赖。下列命令使用已校验的本地缓存，首次构建免安装包时可用 `--fetch` 获取固定版本。

```powershell
npm.cmd run build
& $py -X utf8 scripts/portable_windows.py --check
& $py -X utf8 scripts/portable_windows.py --smoke
& $py -X utf8 scripts/standalone.py --smoke
& $py -X utf8 scripts/package_windows.py
& $py -B -X utf8 -m scripts.package_baota
```

四项输出默认写入 `deliverables/V9/`。已有文件不会被覆盖，重复构建请传 `--output` 指向新文件。源码包可另传 `--wheels .artifacts/wheels` 加入已校验的离线依赖。

## Docker 单服务部署

```sh
docker build -t shunlu:local .
docker run --rm --name shunlu -p 127.0.0.1:8000:8000 -v shunlu-data:/app/data shunlu:local
```

镜像内 `/app/data` 已授权给运行用户 `10001`。挂载命名卷可让默认的本机密钥保存在容器重建后仍保留；也可用 `-e SHUNLU_DATA_DIR=/app/data` 显式指定数据目录。如需读取已有 `.env`，在镜像名之前增加 `--env-file .env`。容器启动后可检查首页、`/amap.html` 和 `/api/status`。

远程部署时通过同源 HTTPS 转发页面、地图入口、`/api/` 和 `/_AMapService/`，保留原始 Host，并设置 `X-Forwarded-Proto` 为 `https`。按 [Uvicorn 代理配置](https://uvicorn.dev/settings/) 指定受信任的代理来源。对 `/api/analyze` 关闭代理缓冲，读取超时建议超过 120 秒。关闭接口缓存及敏感日志，按使用范围限制访问和调用频率。当前会话与配额计数位于进程内，使用单个服务进程可保持状态一致。
