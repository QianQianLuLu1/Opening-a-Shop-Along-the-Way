# 顺路开店 V9 · Windows 免安装版

首页可直接输入开店需求，也可点「体验杭州三商圈」练习商圈对比、铺位评分和报告导出。升级前先备份旧项目和实勘包，解压到新目录，保留原版。首次体验请参阅同目录的《V9使用指南.md》。

## 第一次打开

1. 在 Windows 10 或 11 的 x64 电脑上，将 `顺路开店-V9-Windows.zip` 完整解压到一个新目录，例如 `D:\演示\顺路 开店`。如果拿到的是比赛总包，先解压外层，再解压这份 Windows ZIP。
2. 进入 `Shunlu`，双击 `start.cmd`。保留命令窗口，浏览器会自动打开首页或上次项目。程序优先使用 [本机 8000 端口](http://127.0.0.1:8000/)，若被占用会换到其他空闲端口，请以窗口显示的网址为准。
3. 首次进入可点「进入工作台」，在默认咖啡样板中选择「覆盖优先」。先输入「C 店排队 15 秒」，再问「那再多等一秒呢？」。推荐会从 B + C 变为 B + H，新增路线由 17 条变为 16 条，总月租减少 6,000 元。上述结果来自合成样板。在线地图与真实步行路线需联网和自己的高德授权，详见[高德接入](高德接入.md)。
4. 点击「项目 → 新建项目」，参照包内同目录的《V9使用指南.md》录入自己的铺位。项目保存在当前浏览器，换浏览器、端口或电脑前请导出 JSON 或含照片的实勘包。本机账号不能直接在另一台电脑使用，联网协作需访问相同服务器。
5. 结束时在启动窗口按 Ctrl+C。使用公共电脑时请先清除在线配置，关闭本页和服务。

免安装版自带网页、Python 和项目依赖。启动不需要管理员、Node.js、系统 Python 或在线安装。程序只监听本机回环地址，没有随包提供高德或模型凭据。服务运行期间，同一电脑上的进程仍可访问本机端口。

## 自检和故障排查

在 `Shunlu` 目录的 PowerShell 中可运行这些命令。

| 命令 | 用途 |
| --- | --- |
| `.\start.cmd --check` | 核对网页、地图入口、八种业态、两种策略及等待试算。自检不占端口，不连接外部服务 |
| `.\start.cmd --no-browser` | 启动本机服务后自行打开窗口中显示的网址 |
| `.\start.cmd --port 8123` | 指定本机端口。如果该端口已占用，会提示更换 |

若自检提示缺文件或版本不符，请核对发布方提供的 SHA-256，将 ZIP 完整解压到较短的新路径。不要只复制 `start.cmd` 或在压缩文件预览窗口中运行。若设备策略限制脚本或应用，请联系设备管理员，也可双击独立分发的 `顺路开店-V9-浏览器演示.html`。单文件版支持合成样板和实勘比铺，无须安装或联网。地图授权、三维显示与外部模型需要另行验证。

## 维护者复现

在 Windows x64 源码环境准备 Node.js 22、Python 3.12 和项目依赖。浏览器验收还需在维护者电脑上安装 Edge 和 Python 的 Playwright。以下命令从项目根目录执行。首次构建可用 `python -X utf8 scripts/portable_windows.py --fetch --check` 补齐来自 Python 官网、PyPI 及上游许可仓库的固定文件。已有本地依赖缓存时无需 `--fetch`。

```powershell
npm.cmd ci
npm.cmd run build
python -X utf8 scripts/portable_windows.py --check
python -X utf8 scripts/portable_windows.py --smoke
python -X utf8 scripts/standalone.py --smoke
python -X utf8 scripts/package_windows.py
```

三个脚本默认输出到 `deliverables/V9/`，都支持 `--check` 仅检查输入，也可用 `--output` 指定新文件路径。已有文件不会被覆盖。`顺路开店-V9-源码与预构建网页.zip` 供开发者复现，运行它需要另备 Python 3.12 和依赖。

两种 ZIP 均从清单选择项目文件，复核前端版本，在内存中重新构建网页，并逐个比较 SHA-256。也可用 `--dist` 指定当前源码的独立构建目录。缺失、混版、疑似凭据或依赖哈希不符会阻止发布。打包器不读取真实 `.env`。

Windows 版的 `--smoke` 会解压到中文含空格的临时目录，在不提供系统 Python、Node 和服务凭据的环境中执行入口自检并启动本机服务。维护者的浏览器再检查交互、撤销、报告和六种视口。单文件版的 `--smoke` 则使用浏览器断网模式打开本地文件。请求验收后，只有通过检查才会写入指定的成品路径。

运行时采用 [CPython 3.12.10 Windows x64 嵌入分发包](https://www.python.org/downloads/release/python-31210/)，仅调整模块搜索路径，并随附固定版本的 18 个 wheel 文件解压内容。Python 许可和组件清单位于 `runtime/LICENSE.txt`、`runtime/notices`，依赖许可在 `runtime/Lib/site-packages` 的对应 `.dist-info/licenses`，前端许可及清单见根目录 `THIRD_PARTY_NOTICES.txt`。其中 `certifi/cacert.pem` 是 HTTPS 校验使用的公共根证书集合。

Python 官方[后续 3.12 安全更新](https://www.python.org/downloads/release/python-31216/)采用源码发布。本包用于本机演示，请勿将本机服务端口映射到公网。需要持续部署时应使用保持安全更新的运行环境，重新验证兼容性。
