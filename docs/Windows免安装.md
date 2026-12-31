# 顺路开店 V10 · Windows 免安装版

首页可直接输入开店需求，也可点「体验杭州三商圈」练习商圈对比、铺位评分和报告导出。升级前先备份旧项目和实勘包，解压到新目录，保留原版。首次体验请参阅同目录的 [V10 使用指南](V10使用指南.md)。

## 第一次打开

1. 在 Windows 10 或 11 的 x64 电脑上，将 `顺路开店-V10-Windows.zip` 完整解压到一个新目录，例如 `D:\演示\顺路 开店`。如果拿到的是 `顺路开店-V10-完整交付包.zip`，先解压外层，再解压这份 Windows ZIP。
2. 进入 `Shunlu`，双击 `start.cmd`。保留命令窗口，浏览器会自动打开首页或上次项目。程序优先使用 [本机 8000 端口](http://127.0.0.1:8000/)，若被占用会换到其他空闲端口，请以窗口显示的网址为准。
3. 首次进入可点「进入工作台」，在默认咖啡样板中选择「覆盖优先」。先输入「C 店排队 15 秒」，再问「那再多等一秒呢？」。推荐会从 B + C 变为 B + H，新增路线由 17 条变为 16 条，总月租减少 6,000 元。上述结果来自合成样板。在线地图与真实步行路线需联网和自己的高德授权，详见[高德接入](高德接入.md)。
4. 在首页选择「我的项目 → 新建项目」，或在工作台打开「项目管理」后新建项目，录入自己的铺位。项目默认保存在当前浏览器的 IndexedDB 中。换浏览器、端口或电脑前请导出备份。普通 JSON 去掉了联系人、电话字段和照片附件，可能仍含有定位与备注。需要传递照片或联系人时，请在「实勘包与备份」中勾选对应内容。联网协作需访问同一服务器。
5. 结束时在启动窗口按 Ctrl+C。使用公共电脑时请先清除在线配置，关闭本页和服务。

免安装版自带网页、Python 和项目依赖。启动不需要管理员、Node.js、系统 Python 或在线安装。程序仅监听本机回环地址，未附带高德或模型凭据。通过页面配置的密钥默认以明文保存在 `Shunlu/data/credentials.json`。同一电脑上的其他进程也可以访问本机端口和密钥导出接口，请勿对外转发此服务。

## 自检和故障排查

在 `Shunlu` 目录的 PowerShell 中可运行这些命令。

| 命令 | 用途 |
| --- | --- |
| `.\start.cmd --check` | 核对网页、地图入口、八种业态的覆盖优先和综合权衡，并用咖啡样板检查盈利优先与等待试算。自检不占端口，不连接外部服务 |
| `.\start.cmd --no-browser` | 启动本机服务后自行打开窗口中显示的网址 |
| `.\start.cmd --port 8123` | 指定本机端口。如果该端口已占用，会提示更换 |

若自检提示缺文件或版本不符，请核对发布方提供的 SHA-256，将 ZIP 完整解压到较短的新路径。不要只复制 `start.cmd` 或在压缩文件预览窗口中运行。若设备策略限制脚本或应用，请联系设备管理员，也可双击独立分发的 `顺路开店-V10-浏览器演示.html`。单文件版支持合成样板和实勘比铺，无须安装或联网。地图授权、三维显示与外部模型需要另行验证。

## 维护者复现

在 Windows x64 上准备 Node.js 22、Python 3.12 和 Microsoft Edge，在源码根目录激活项目虚拟环境。首次准备依赖和打包缓存时运行以下命令。已有缓存时去掉 `--fetch`，即可复用本机文件。

```powershell
npm.cmd ci
python -m pip install -r requirements.txt -r requirements-release.txt
npm.cmd run build
python -m scripts.portable_windows --fetch --check
```

`--fetch` 从 Python 官网、PyPI 和上游许可仓库下载缺失的固定版本文件并校验 SHA-256。运行时及许可缓存位于 `.artifacts/runtime-v4/`，wheel 缓存位于 `.artifacts/wheels/`。目录名沿用打包脚本的默认值。

**本机正式出包**使用 `npm run accept:release -- --deliver`，详见[自动验收说明](自动验收.md)。发布流程会检查 ZIP 文件、解压并启动程序，同时核对预构建网页与源码是否匹配。

**单独检查免安装版**可用 `python -m scripts.portable_windows --check`。它只检查输入，不写入 ZIP。若需单独定位启动问题，运行 `python -m scripts.portable_windows --smoke --output .artifacts/windows-smoke.zip`。请指定尚不存在的输出文件，`--smoke` 与 `--check` 分开使用。

`--smoke` 会把新包解压到含中文和空格的临时路径，用内置 Python 执行 `start.cmd --check`，再启动本机服务。维护者电脑上的 Playwright 和 Edge 会检查工作台、项目管理、实勘及选址流程。通过后才写入指定的 ZIP。单独构建源码包、宝塔版或独立网页的方法见 [README](../README.md#构建交付版本)。

运行时采用 [CPython 3.12.10 Windows x64 嵌入分发包](https://www.python.org/downloads/release/python-31210/)，仅调整模块搜索路径，并随附固定版本的 18 个 wheel 文件解压内容。Python 许可和组件清单位于 `runtime/LICENSE.txt`、`runtime/notices`，依赖许可在 `runtime/Lib/site-packages` 的对应 `.dist-info/licenses`，前端许可及清单见根目录 `THIRD_PARTY_NOTICES.txt`。其中 `certifi/cacert.pem` 是 HTTPS 校验使用的公共根证书集合。

免安装版使用固定的嵌入式运行时。需要长期部署时，使用持续获得安全更新的 Python 环境，按[宝塔部署说明](宝塔部署说明.md)配置公开入口。
