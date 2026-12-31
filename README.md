# 顺路开店 · 高德多店选址智能体

**说出开店计划，比较同城商圈，再对照各处铺位的租金、保本单量和回本期。**

Windows 免安装版解压后双击 `start.cmd`。从 Git 获取的源码需先[安装依赖并构建网页](#从源码启动)。

在首页输入“我有 30 万元，想在杭州开一家咖啡店，希望一年半回本”，核对城市、业态、可用资金和单独的月租预算。首页选址支持开 1 至 4 家店，可比较同城最多 3 个商圈。点「体验杭州三商圈」可用模拟数据走完流程。

还没确定店型时，可以只写“我有 20 万元，想在杭州开店”。开店顾问先在本机比较八种店型的月租上限。填入总月租后，可对照日保本单量和订单少 20% 时的月结余。点击「让模型解读」可先核对准备发送的分类摘要。已有项目的团队可从首页「团队拓店」进入。

[V10 使用指南](docs/V10使用指南.md)包含租金建议、公告提取、授权接口、考察建议、商圈复查和跨商圈多店试算。按订单降至 80% 时的保本能力给出可编辑的租金建议。单店投入和回本目标已知时再按较低上限计算。目标默认提示风险，可开启严格筛选。没有可靠报价时给出找铺方向与现场清单。

在考察和自动组合中切换「盈利优先」「回本优先」「低风险优先」，可查看不同条件下的入选方案。低风险仅按订单少 20% 后的月结余比较，其他风险仍需逐项核实。签约前可查看同款竞品价格和销量、两期客流变化、商圈复查趋势与规划公告。开业后可在「经营复盘」对照实际月报，预览并导出脱敏案例。

在「数据来源管理」绑定已保存的 HTTPS 模板，可为招租、客流和客群分别设置本机提醒。到期后由用户发起查询并核对差异，令牌不写入模板。网站没有内置实时房源或客流供应商，独立 HTML 支持本机表格导入。

每个商圈独立保存。综合评分按盈利与回本、资金与月租、可比客流、步行和竞争五项合计 100 分。资料不全时保留分项结果。点击「使用最新数据重新比较」可查看报价与排序的变化。进入「多店组合试算」可以给同组最多 3 个商圈、4 家店设置共用预算，自动推荐或手动选店，再下载试算报告。

网站的 `POST /api/selection/intent` 按规则识别 1 至 500 字开店需求，默认不调用外部模型。模型辅助识别需先核对服务并确认发送当次原文。不要在原文中写入密钥或联系人信息。独立 HTML 使用同一份规则离线识别。

进入「铺位对比」记录报价与竞品，进入「经营分析」切换单店、现金流与分流、压力测试和经营复盘。在 HTTPS 站点通过 `/?field=1` 打开手机实勘，等待「可离线使用」再断网。导出普通项目 JSON 时会移除联系人、电话字段和照片附件，仍可能含有地址、定位与备注。跨设备交换附件请用「我的项目 → 实勘包与备份」。

项目默认保存到当前浏览器的 IndexedDB。同一浏览器和站点地址下，下次打开时会尝试恢复上次项目。更换协议、主机名、端口或设备前请先导出备份。使用「我的项目 → 账号与同步」可以在同一个服务器内共享项目、分配角色，也可接入自选 WebDAV 云盘备份和恢复。首次同步或备份前请核对照片、联系人、定位和备注。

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
| Windows 免安装版 | 解压 `顺路开店-V10-Windows.zip`，进入 `Shunlu`，双击 `start.cmd` | Windows 10/11 x64，自带 Python 和依赖。可按需接入高德与大模型 |
| 宝塔公开版 | 解压 `顺路开店-V10-宝塔部署版.zip`，按[宝塔部署说明](docs/宝塔部署说明.md)配置 Python 项目 | 访客各自配置高德和模型密钥。内含预构建网页，服务器无需 Node.js |
| 独立 HTML | 用新版 Edge 或 Chrome 打开 `顺路开店-V10-浏览器演示.html` | 离线识别、杭州三商圈模拟、八种业态的路线示例、项目管理、实勘比铺、经营分析和报告 |
| 源码与预构建网页 | Windows x64 已安装 Python 3.12 时可解压后运行 `start.cmd`。其他方式见[源码启动](#从源码启动)与 [Docker 部署](#docker-单服务部署) | 包含前后端、自动化测试、技术文档及构建后的页面。开发使用 Python 3.12 和 Node.js 22 |

Windows 启动器优先打开[本机工作台](http://127.0.0.1:8000/)，端口被占用时请以窗口显示为准。保持窗口开启，使用完毕按 Ctrl+C。可在 PowerShell 中执行 `.\start.cmd --check` 自检，详见 [Windows 免安装说明](docs/Windows免安装.md)。

使用源码和预构建网页包时，启动器会检查 Python 依赖。缺少依赖时会使用项目的 `.venv`，优先从包内 `wheels/` 安装，未附带离线依赖时会联网安装。

### 用自己的铺位试算

1. 在首页选择「对比已有铺位」，填写商圈和业态，填写月租预算、店数、可用资金和绕行上限。选择「自定义业态」可以指定高德出发点、目的地、配套、竞品关键词与综合权重。
2. 在「铺位对比」录入铺位名称和月租即可试算。下载 UTF-8 CSV 模板可批量导入[铺位](docs/templates/铺位导入模板.csv)、[客流](docs/templates/客流导入模板.csv)、[客群](docs/templates/客群导入模板.csv)、[商圈](docs/templates/商圈导入模板.csv)、[竞品](docs/templates/竞品导入模板.csv)和[月报](docs/templates/月报导入模板.csv)。[招租表](docs/templates/招租导入模板.csv)从「导入招租」单独预览，新报价经勾选后更新已有铺位。
3. 在「经营分析」核对每店订单和成本，用「保本转化率」核对所需到店成交率，用「租金谈判」算出月租上限，再试算分流、涨租、用工、税费和淡旺季。「压力测试」需确认采用才会写入。复盘沿用锁定时的开业预测。
4. 在「预览推荐条件 → 盈利优先」核对收支，勾选确认后预览，再选择是否应用。可离线比较各组合。要核对路线，先用「带入高德核对」提交有报价和坐标的候选点，再预览经营条件。
5. 在「实勘与报价」逐张核查门店照片。可直接手填，使用支持图片的模型时需逐张确认。请勿上传含有个人隐私的图片。商圈人口、消费和客流仅来自人工或授权资料，系统不会把高德地点数当成人流量。
6. 在「决策报告」选择店主行动版或合伙人决策版，下载 Markdown 或打印为 PDF。在「我的项目」导出项目备份。跨设备传递照片时使用实勘包并明确勾选包含照片。

### 先看一条决定组合的路线

首次使用时，在首页点「进入工作台」打开杭州钱江新城咖啡**合成样板**。已有项目的用户可在「我的项目」中点击「返回合成演示」。选择顶部「3 分钟演示」跟随六步导览，或在「覆盖优先」下逐句询问助手。退出导览会恢复原方案，使用自己的数据前先退出导览。

| 对助手说 | 入选与新增 | 复算依据 |
| --- | --- | --- |
| 保持默认 | B + C，17 条 | 预算 60,000 元，最多两店。B + C 月租 57,000 元。简单取单店前两名仅新增 13 条 |
| C 店排队 15 秒 | B + C，17 条 | 江锦路 C 口经 C 到杭州平安金融中心，多走 165 秒，加上等待刚好 180 秒 |
| 那再多等一秒呢？ | B + H，16 条 | 181 秒超限，B + C 最多也只能新增 16 条，B + H 月租少 6,000 元 |
| 租金谈到 23,000 元 | B + H，16 条 | 两组总租都为 51,000 元。B + H 平均用时更短，36.3 秒对 54.8 秒 |
| C 店月租降到 22999 元 | B + C，16 条 | 总租 50,999 元，便宜 1 元。丢失的临界路线仍然超时，比较两组路线明细可看到覆盖对象变化 |

「等待与报价试算表」将三档等待和三档报价交叉复算。可以只预览，或应用某格条件再撤销。入选格数只描述这些假设。按分报价时，22,999.99 元也能打破平局。**一秒与一元展示的是算法边界，签约前需多次实测。**

### 怎样读结果

- 样板含 4 个出口、12 个目的地、8 个候选点和 3 家旧店。48 对起终点中 35 对直达不超过 15 分钟，初始等权，旧店覆盖 7 对。路线条数不代表客流、订单或盈利。
- 路线工作台的「开店数量」和「更多条件」都支持 0 至 4 家。设为 0 家只评估已有覆盖，仍可点开候选点查看单店测算。已有门店各自覆盖的路线可能重合，合计时只计一次。
- 点击地图上的已有门店，选择「记录等待与备注」，也可从报告的「已有门店实勘」进入。保存后重算已有覆盖、新增覆盖及合计覆盖。等待支持 0 至 3600 整秒，备注最多 160 字。候选点可另填月租和排除状态。
- 每条路径的额外用时 = 起点到店 + 店到终点 − 直达 + 该店等待。直达缺失时排除样本，经店缺段或比直达快超过 1 秒时该经店路径按未知处理。旧店覆盖不明时不计入确定新增。遇到重叠只计一次。详见[算法验证](docs/validation.md)。
- 「覆盖优先」依次比较新增覆盖权重、总月租、平均额外用时。「综合权衡」还考虑竞品与配套。两者共用硬约束。地图的「总览、热力、价值、竞品、配套、流向、差异」共用当前方案。
- 「热力 → 实勘」记录三个时段各 15 分钟的人次，空白表示未采集，0 表示确实观察到零人次。可勾选「同时保存到本机项目」，在项目里预览并采用起点权重。店铺实勘中的报价和排队秒数会参与重算。刷新、恢复示例或切换业态前先导出需要的报告。

### 调整材质和点触光感

在完整版打开「设置 → 外观」，在独立 HTML 打开顶部「合成演示」。点预览中的「街区」或「热力」查看背景透色，切换「真实」（8 px）、「自然」（默认，16 px）或「柔和」（26 px）即可调整模糊程度。地图浮层、导航和弹窗使用通透材质，列表及报告正文保持清晰底色。预览使用合成街区，不会切换工作台地图或消耗联网额度。

「点触光感」默认开启。按下按钮时，微光从触点亮起，键盘激活时居中亮起。开启系统「减少动态效果」会暂停光感和动画。系统减少透明度时默认使用实色，可在外观中开启「通透材质」。高对比度模式和缺少背景模糊支持的浏览器保留实色。外观偏好只存于当前浏览器，禁用本地存储时仅在当前页面生效。

### 在「设置」中填写密钥

完整版工作台的「设置」包含「高德地图」「选址助手」「外观」和「数据来源管理」入口。高德地图和选址助手可独立使用，打开设置不会启动分析。独立 HTML 支持导入本地资料，地图使用合成样本，助手使用本地规则。

| 目标 | 在哪里填写 | 需要准备 |
| --- | --- | --- |
| 用高德检索商圈、复核路线 | 「设置」→「高德地图」→「在线演示」。也可点顶部「合成演示」或「在线演示」直达 | 高德 Web 服务 Key、JS API Key 和配套 JS 安全密钥 |
| 自定义对话模型 | 「设置」→「选址助手」。也可点左侧输入框下方的「本地分析」或当前模型名称直达 | 模型 API Key、接口地址（Base URL）和模型名称 |

在模型页选择服务商或「自定义」，核对 Base URL 和模型名称后填写 API Key。页面配置仅支持公网 HTTPS 的 OpenAI 兼容接口，模型需支持 JSON 输出。程序会自动追加 `/chat/completions`。点击「保存配置」后下一轮对话即可使用，无需重启。「测试连接」不会保存配置，测试和对话都可能产生费用。详见[选址助手模型接入](docs/高德接入.md#可选大模型)。

高德地图和选址助手共用**密钥保存方式**。宝塔公开版默认「仅本次会话」，也可主动选择「浏览器缓存」。选择前已提交的密钥需要重新填写才能被记住。切回会话时浏览器会清除这两项缓存。

本机版保存密钥后可切换以下两种方式。

- **本机保存（默认）** 会将密钥以明文写入服务端本机文件 `data/credentials.json`（可用 `SHUNLU_DATA_DIR` 改变目录，POSIX 下权限为 `0600`），关闭浏览器或重启应用后仍保留，下次打开无需重新填写。共用电脑可在页面点击「清除配置」。手动删除该文件前先停止服务，文件中两项配置会一并移除。
- **浏览器缓存** 会将密钥以明文保存在当前浏览器的 `localStorage` 中，会话缺失时自动恢复。清除浏览器数据后需重新填写，共享电脑请谨慎使用。

在本机与浏览器缓存之间切换时，页面先写入目标位置，成功后再清除原位置的配置。写入失败会保留原密钥并提示原因。仅使用 `.env` 服务端默认配置时不显示切换控件，环境默认密钥也不会被导出。

### 使用高德在线分析

1. 打开「设置」→「高德地图」→「在线演示」，填入三项高德凭据，或使用服务端已配置的凭据。
2. 选择城市、商圈和业态。展开「自有点位」，可以手填名称和高德坐标，也可以下载模板后导入 CSV。已有门店最多 40 家，候选点最多 20 个。提交自有候选点后默认只分析这些点，勾选「用高德自动补充候选点」可按目标总数补足。
3. 检查「高级设置」的请求估算，点击「保存并开始分析」。在线地图、检索、步行和实勘链接等会消耗高德额度。
4. 点「查看地点详情」核对品牌、评分、营业时间和导航位置。按实际动线选择 POI 坐标、导航入口或导航出口。修改已加入的店铺需确认重算，再到「验证实验室」核对两段经店步行与直达路线。高德地点不证明铺位正在招租。
5. 返回「合成演示」可恢复此前的示例。切回时保留会话配置，共用电脑请主动清除。授权或地图核验失败时会提示原因。详见[高德接入与额度](docs/高德接入.md)。

## 架构与配置

- **完整应用**使用 React 和 Zustand 管理交互与当前方案。FastAPI 校验参数，`server/providers.py` 和 `server/amap.py` 负责高德调用，`server/engine.py` 用 NumPy 枚举组合。浏览器保存当前方案，提交复算时带上路网和条件，本机比铺无需安装数据库。首次使用账号或协作时由 Python 内置 SQLite 建立数据文件。
- **地图与搜索**由同源 `/amap.html` 加载高德 JS API 2.0、PlaceSearch、AutoComplete、Geocoder、Scale 和 Loca 2.0.0。`src/amapLayers.ts` 管理原生图层及动画生命周期，`src/mapScene.ts` 将算出的路线、地点和分时记录转换为主题数据，`src/poi.ts` 处理搜索与降级。
- **静态演示**由 `scripts/standalone.py` 把合成样本、页面和资源打入 HTML。`src/browserApi.ts` 处理本地指令，`src/browserEngine.ts` 在浏览器中求解。它不使用服务端凭据。
- **调参**时修改预算、租金、绕行、评价权重和经营参数会复用现有矩阵。移动或新增候选点、导入门店后只补发生变化或缺失的路段，重查受影响点位的周边。新商圈重置关站、起点权重、排除点和报价。覆盖优先和综合权衡共用基础约束。综合权衡按每条确定新增路线的最高点位系数计分。盈利优先额外检查已确认的经营假设、分流后月结余与可选的建议备款上限。
- **可选模型**可识别助手意图并提取参数。配置模型后，即使在合成演示中，助手也可能调用外部模型。解析失败时回退到本地规则。图片能力单独逐张确认，只提供可手工修正的观察建议。覆盖、组合和经营数字均由程序计算。

本机版按当前会话、本机密钥文件、服务端环境配置的顺序查找高德与模型凭据。清除其中一项只移除该项的会话与本机配置，恢复该项的服务端默认值，另一项保持不变。选择浏览器缓存时密钥转存 `localStorage`，会话空闲 2 小时或进程重启后由缓存自动恢复。清除浏览器数据后需重新填写。

如需设置默认值，可将 `.env.example` 复制为 `.env` 并按需填写。已有进程需重启才能读到修改，进程环境中的同名变量优先。

| 配置项 | 用途或默认值 |
| --- | --- |
| `PORT` | `python start.py` 默认监听 `localhost:8000`，可设置 1 至 65535 的整数端口。Windows 本机启动器使用 `--port` 参数。 |
| `SHUNLU_TEAM`、`SHUNLU_SIGNUP_CODE` | 本站协作开关（默认 1，0 禁用），注册邀请码（默认空，允许自行注册）。对外部署优先设置邀请码。 |
| `AMAP_WEB_KEY`、`AMAP_JS_KEY`、`AMAP_JS_SECURITY_CODE` | 仅本机版读取的高德默认凭据，可留空后在页面配置 |
| `AMAP_QPS`、`AMAP_MAX_REQUESTS` | 初始每秒请求上限 3、每次作业请求上限 60 |
| `MAX_REMOTE_CALLS_PER_MINUTE` | 每进程每分钟默认允许 24 次高德、授权数据源或模型业务请求，地图 JS 代理另计 |
| `SHUNLU_DATA_DIR` | 默认是项目根目录下的 `data/`，协作数据库为 `team.sqlite3`，本机版另可写入 `credentials.json`。部署时指向静态目录外、仅服务账号可读写的持久化目录 |
| `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL` | 仅本机版读取的可选模型配置。默认兼容接口为 `https://dashscope.aliyuncs.com/compatible-mode/v1`，模型为 `qwen-plus` |

详见[高德接入、额度和故障处理](docs/高德接入.md)。

## 宝塔公开部署

在宝塔使用 Python 3.12 独立环境安装 `requirements.txt`，项目路径选 `/www/wwwroot/shunlu`，自定义命令填 `python start.py`。以 `www` 用户运行一个进程，默认监听 `localhost:8000`。同机 Nginx 转发至 `http://localhost:8000`，保留原始 Host 和协议。若修改 `PORT`，同步更新面板端口和所用 Nginx 配置中的目标端口。

已用 `dist` 提供静态首页时，将 `nginx-static-proxy.conf.example` 的内容放到该域名的 `server` 内，仅转发 `/api/` 和 `/_AMapService/`。新站点可选用整站反代模板 `nginx.conf.example`。两种方案只选一种，检查配置并重载 Nginx 后生效。

在服务器运行 `curl --noproxy '*' -fsS http://localhost:8000/api/status`。如果本机正常而域名接口返回 404，请按[宝塔部署说明](docs/宝塔部署说明.md)检查域名绑定和反代规则。部署包中该文档与 `start.py` 同级。确认 HTTPS 证书覆盖当前域名、域名下的 `/api/status` 返回公开模式后再输入密钥。

公开入口从 `.env` 读取 `PORT`、三项调用限制、`SHUNLU_TEAM`、`SHUNLU_SIGNUP_CODE` 和 `SHUNLU_DATA_DIR`，忽略本机密钥文件及环境中的高德和模型默认凭据。用 `GET /api/status` 确认 `publicMode` 是 `true`。本机版的凭据迁移接口会导出本机文件里的密钥，请勿直接把本机服务开放给匿名访客。

没有 `.env` 文件时，公开入口使用面板环境变量和默认值。部署包在 `requirements.txt` 中固定 `python-dotenv==1.2.4`，源码环境允许 `python-dotenv>=1.1,<2`。部署包制作方法见[构建交付版本](#构建交付版本)。

## 从源码启动

以下命令在项目根目录执行，开发环境使用 Node.js 22 和 Python 3.12。Git 源码不含 `dist/`，首次使用或前端改动后需要构建。已解压源码与预构建网页包、只需运行服务时可跳过两条 npm 命令。

Windows PowerShell 中的 `$py` 指向项目虚拟环境，另开终端时需重新设置该变量。

```powershell
npm.cmd ci
npm.cmd run build
py -3.12 -m venv .venv
$py = ".\.venv\Scripts\python.exe"
& $py -m pip install -r requirements.txt
& $py -m uvicorn server.main:app --host localhost --port 8000 --no-access-log
```

Linux 和 macOS 可使用以下命令。

```sh
npm ci
npm run build
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn server.main:app --host localhost --port 8000 --no-access-log
```

服务启动后访问 [http://localhost:8000/](http://localhost:8000/)。开发前端时保持后端运行，另开终端执行 `npm run dev` 并打开 Vite 输出的地址。Vite 将 `/api` 和 `/_AMapService` 转发到 `http://localhost:8000`。浏览器始终使用同域路径。宝塔发布版由 Nginx 转发，服务器无需启动 Vite。`npm.cmd run check` 仅检查类型，`npm.cmd run build` 同时检查类型并构建 `dist/index.html`、`dist/amap.html` 及静态资源。

### 接口速查

后端启动后可在 [FastAPI 文档](http://localhost:8000/docs) 查看请求模型。常规 POST 使用 `application/json`，请求需带 `Content-Length` 且不超过 1,000,000 字节。项目同步与单张照片分析分别采用独立大小限制。

下表中的本机文件操作只适用于本机版。宝塔公开版的高德和模型配置请求统一使用 `storage: "session"`，浏览器缓存由前端管理。公开版禁止调用 `/api/storage/export` 和 `/api/storage/mode`，清除有效会话时须携带对应的版本头。

| 请求 | 用途 |
| --- | --- |
| `GET /api/status`、`GET /api/demo?industry=coffee` | 读取配置状态、加载独立合成样板。业态取 `coffee`、`tea`、`convenience`、`restaurant`、`fastfood`、`bakery`、`pharmacy` 或 `fruit`。`live` 表示已配置高德，`llm` 表示已配置模型。`amap.source` 与 `llmConfig.source` 为 `session`、`local`、`env` 或 `none`，`persisted` 表示本机文件是否含对应配置。实际授权另行核验 |
| `POST /api/selection/intent` | `text` 为 1 至 500 字的开店需求，默认用本站规则识别。启用 `useModel: true` 时需 `X-Selection-Consent: once` 和 `X-LLM-Revision` |
| `POST /api/data/test`、`POST /api/data/query` | 请求授权的公网 HTTPS 接口。测试返回记录数和列名，查询另返回数据行。访问令牌仅用于本次请求 |
| `GET /api/llm/plan-target`、`POST /api/llm/plan` | 先核对服务域名、模型和版本，确认后向模型发送本次规划书摘要。请求需带 `X-Plan-Consent: once` 和 `X-LLM-Revision` |
| `POST /api/llm/industry-advice` | 复用 `GET /api/llm/plan-target` 核对服务。请求需带 `X-Industry-Consent: once` 和 `X-LLM-Revision`。只接收 `rent`、`funding` 分类和 `candidates` 中的业态、淡季盈亏、报价有无，返回 `focus` 和 `action`。分类解读不参与排序 |
| `POST /api/amap/config`、`DELETE /api/amap/config` | 保存或清除高德配置。本机版默认 `storage: "local"` 写入本机文件，`storage: "browser"` 由浏览器保管密钥、服务端仅保留会话。清除时同步移除本机对应配置 |
| `POST /api/amap/test` | 核验 Web 地点检索，浏览器另行测试地图 |
| `POST /api/amap/search`、`POST /api/amap/detail` | 按城市、关键词或类型、圆形或多边形范围分页检索，查询 POI 详情或按坐标反查地址 |
| `GET /api/llm/photo-target` | 确认服务域名、模型与配置标识。未配置时返回 `enabled: false` |
| `POST /api/llm/inspect-photo` | 仅允许单张 `image/jpeg`，上限 2 MiB。携带 `X-LLM-Revision` 和 `X-Photo-Consent: once`。不自动重试 |
| `POST /api/llm/test` | 传 `{}` 测试当前模型，或传 `apiKey`、`baseUrl`、`model` 临时测试一组配置。测试不保存 |
| `POST /api/llm/config`、`DELETE /api/llm/config` | 提交 `apiKey`、`baseUrl`、`model` 与可选 `storage`（规则同高德配置）保存模型，或清除会话及本机配置并恢复服务端默认值 |
| `POST /api/storage/export` | 请求体为 `{}`。只读导出本机文件中的高德（`webKey`、`jsKey`、`securityCode`、`options`）与模型配置，无则为 `null`。仅此接口显式返回完整凭据且响应 `no-store` |
| `POST /api/storage/mode` | `{"mode":"browser"}` 删除本机密钥文件并保留当前会话。`mode` 为 `local` 时至少提供 `amap` 和 `llm` 中的一项。校验通过后整体替换本机配置并建立会话，未提交的另一项不会保留 |
| `POST /api/analyze` | `source` 默认为 `demo`。使用 `live` 检索新商圈时可传 `centerPoiId`、`stores`、`candidates` 和 `supplementCandidates`（默认 `false`）。传入已有 `network` 时刷新对应矩阵 |
| `POST /api/simulate`、`POST /api/chat` | 按当前路网和参数重新选点，或解析对话并返回计算结果 |
| `POST /api/route`、`POST /api/trip` | 在线复核 2 至 3 个点的步行路线。传 3 个点和 `compareDirect: true` 可对照直达。实勘链接支持 1 至 8 个点 |
| `POST /api/report` | 复算并返回 `markdown` 字段，供下载或打印 |

协作接口使用独立的同源 HttpOnly Cookie。账号入口在 `/api/team/register`、`/api/team/login`、`/api/team/logout` 和 `/api/team/me`。项目读写走 `/api/team/projects` 与其项目编号子路径，更新需传版本号，冲突返回 409。成员在 `members` 子路径管理。JPEG 先通过 `PUT /api/team/uploads/{key}` 上传，随版本提交。云盘在 `/api/team/dav/` 下连接、列举、备份、恢复。数据目录需持久化且位于网站静态根目录之外。

`/api/team/projects` 及其子路径的 POST 请求体上限为 9 MiB。保存时按整理后的项目 JSON 计算，最多 8 MiB。上传的单张 JPEG 最多 2 MiB，单项目资料及照片合计最多 64 MiB。`PUT /api/team/dav/backup` 接收 `application/octet-stream` 实勘包，上限为 64 MiB。

浏览器使用同源 Cookie。高德请求使用 `X-AMap-Revision`，对应 `amap.revision`。模型请求和助手对话使用 `X-LLM-Revision`，对应 `llmConfig.revision`。会话被替换或过期后重新读取状态。状态接口只回传加载地图所需的 JS Key，日志中应避免记录凭据、请求体、Cookie 和完整查询串。

`/api/analyze` 在开始前可返回 HTTP 错误。开始后以 `application/x-ndjson` 逐行发送 `stage` 进度。新商圈在线分析会发送 `preview` 覆盖预览，最后一条为 `data` 结果或带 `error` 和 `code` 的错误。即使 HTTP 为 200，也要检查流内错误和最终结果是否完整。输出中 `best` 始终指覆盖优先，`balanced` 为综合权衡，`profit` 为盈利优先，`profitReason` 说明暂缓开店的原因，`context` 为各点依据与有效权重，`gap` 为当前策略的未覆盖路线和补点假设。

## 测试与复核

日常开发按改动选择定向测试，每项任务累计最多 120 秒。仅在交付前运行一次完整验收，限时 480 秒。首次失败即停止，修复后只复测失败项。未执行的检查要单独注明，模拟接口、离线数据与真实线上验证分开记录。

纯文档改动用 `npm run accept -- --only docs`。代码改动可用 `--pytest` 指定用例，用 `--budget-seconds` 传入本任务剩余整秒。手动运行日常集成检查用 `npm run accept`。npm 脚本使用当前终端的 `python`，请先激活虚拟环境并安装 `requirements.txt` 和 `requirements-release.txt` 中的依赖。命令选择、结果判定与故障排查见[自动验收说明](docs/自动验收.md)。

### 地名索引与许可

区划索引取自 [china-division 2.7.0](https://registry.npmjs.org/china-division/-/china-division-2.7.0.tgz) 的 `pca-code.json`，许可见[许可文件](docs/china-division-LICENSE.txt)。站点名称与编号取自 [GeoNames 中国条目](https://download.geonames.org/export/dump/CN.zip)。运行 `python -m scripts.public_districts --divisions pca-code.json --geo CN.zip` 可重建 `server/selection_places.json`。未指定的输入文件会从上游下载。地名用于检索提示，请核对现名与营业状态。

城市背景资料另取自 [GeoNames cities15000](https://download.geonames.org/export/dump/cities15000.zip)。运行 `python -m scripts.public_cities` 会联网更新 `src/cityReferences.ts`，条目修改日不代表人口普查日期。两类 GeoNames 数据均按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 精简使用。更新后请核对条目数量并重新构建网页。

## 构建交付版本

Windows x64 维护者先按 [Windows 免安装说明](docs/Windows免安装.md)准备固定版本的运行环境和 wheel 缓存。完整验收与本机正式出包按交付目标二选一。

- 仅验证交付内容时运行 `npm run accept:release`，完整包留在本次验收目录的 `verified/` 下。
- 需要本机正式出包时直接运行 `npm run accept:release -- --deliver`。通过后在 `deliverables/` 下生成 `V10/`、`顺路开店-V10-完整交付包.zip` 和对应的 `.sha256` 文件。已有同名目标时会停止。

**单项自查**适合排查构建或打包故障。先安装依赖并执行 `npm run build`，再按需选用一条命令。`--check` 只检查构建输入和内容，不写入交付文件。

| 检查对象 | 命令 |
| --- | --- |
| Windows 免安装版 | `python -m scripts.portable_windows --check` |
| 源码与预构建网页 | `python -m scripts.package_windows --check` |
| 宝塔部署版 | `python -m scripts.package_baota --check` |
| 独立 HTML | `python -m scripts.standalone --check` |

单独构建时去掉 `--check`，默认写入 `deliverables/V10/`。可用 `--output` 指定尚不存在的新文件，避免与正式交付目录冲突。源码包可另传 `--wheels .artifacts/wheels` 附带已校验的 Windows 离线依赖。

## Docker 单服务部署

```sh
docker build -t shunlu:local .
docker run --rm --name shunlu -p 127.0.0.1:8000:8000 -v shunlu-data:/app/data shunlu:local
```

镜像默认启动 `server.main:app`，使用本机凭据策略。示例只向宿主机回环地址开放端口。镜像内 `/app/data` 已授权给运行用户 `10001`，命名卷可保留本机密钥和协作数据库。如需读取已有 `.env`，在镜像名之前增加 `--env-file .env`。容器启动后可检查首页、`/amap.html` 和 `/api/status`。

面向匿名访客部署请使用[宝塔公开入口](#宝塔公开部署)。仅向可信用户提供本机版远程访问时，通过同源 HTTPS 转发页面、地图入口、`/api/` 和 `/_AMapService/`，保留原始 Host，并设置 `X-Forwarded-Proto` 为 `https`。按 [Uvicorn 代理配置](https://uvicorn.dev/settings/) 指定受信任的代理来源。对 `/api/analyze` 关闭代理缓冲，读取超时建议超过 120 秒。关闭接口缓存及敏感日志，按使用范围限制访问和调用频率。当前会话与配额计数位于进程内，使用单个服务进程可保持状态一致。
