<p align="center">
  <a href="https://tidoc.bitfsae.com"><img src="docs/public/og-image.png" alt="Tidoc：报账发票与材料整理" width="720"></a>
</p>

# Tidoc

[![最新正式版](https://img.shields.io/github/v/release/BITFSAE/tidoc?label=latest)](https://github.com/BITFSAE/tidoc/releases/latest)
[![CI](https://github.com/BITFSAE/tidoc/actions/workflows/ci.yml/badge.svg)](https://github.com/BITFSAE/tidoc/actions/workflows/ci.yml)
[![发布工作流](https://github.com/BITFSAE/tidoc/actions/workflows/release.yml/badge.svg)](https://github.com/BITFSAE/tidoc/actions/workflows/release.yml)
[![Docs](https://github.com/BITFSAE/tidoc/actions/workflows/docs.yml/badge.svg)](https://github.com/BITFSAE/tidoc/actions/workflows/docs.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

> 通用的报账凭证管理与整理工具。

**[文档站 tidoc.bitfsae.com](https://tidoc.bitfsae.com)**　·　[下载安装](https://tidoc.bitfsae.com/start/install.html)　·　[快速入门](https://tidoc.bitfsae.com/start/quickstart.html)　·　[演示视频](https://www.bilibili.com/video/BV1XN3q69EPi/)　·　[常见问题](https://tidoc.bitfsae.com/faq.html)

Tidoc 是一款跨平台桌面程序（Windows、macOS、Linux x86_64），以一张发票为工作单元，完成发票导入、材料补齐、识别提醒、筛选和批次整理，并导出可交换或打印的报账材料。适合个人、团队和社团使用。

- **整理**：把一张发票和对应付款截图、实物图、查验单放在同一个条目中。
- **核对**：集中查看待补充条目、识别提醒、人工修正和阿里云识别结果。
- **协作**：临时或离线交接使用 `.tidoc` 绑定包；固定团队可按需接入[协同共享区](docs/guide/shared-hub.md)，凭个人登录码同步材料、在线审核退回与整批标记已报销。
- **输出**：生成总览 Excel、附件整理包、材料 PDF，以及报账方案定义的 Word 文档。
- **存储**：业务数据和材料保存在本机，可整体迁移和备份。

## 下载

- [文档站下载页](https://tidoc.bitfsae.com/start/install.html)：直接提供 Windows 和 macOS 最新版安装包的下载按钮。
- [GitHub Releases](https://github.com/BITFSAE/tidoc/releases/latest)：下载最新 Windows 或 macOS 安装包。
- [BITFSAE 官网](https://www.bitfsae.com/)：首页底部选择「报账软件」可直达本文档站。

Linux x86_64 可使用含 Linux 构件的版本，Ubuntu 推荐安装 .deb，其他桌面环境可用 AppImage。依赖与安装步骤见[Linux 安装说明](docs/start/install.md#linux)。

Windows 下载 `tidoc-core-windows-v{version}.exe` 后按提示安装。macOS 下载 `tidoc-core-macos-v{version}.dmg`，打开后把 Tidoc 拖入“应用程序”。

## 使用

使用方法只在文档站维护，这里不重复：

- [快速入门](https://tidoc.bitfsae.com/start/quickstart.html)：五步走完选择方案、导入发票、补齐材料、核对、整理并导出。
- [基本概念](https://tidoc.bitfsae.com/guide/concepts.html)：条目、材料、报账人、标签、报账批次、绑定包、识别提醒等词的含义。
- [使用指南](https://tidoc.bitfsae.com/guide/import.html)：导入、补齐材料、核对、批次、导出打印、报账方案和快捷操作。
- [阿里云 OCR](https://tidoc.bitfsae.com/guide/aliyun-ocr.html)：可选的云识别，开通和配置步骤。
- [设置与数据](https://tidoc.bitfsae.com/guide/settings.html)：数据位置、备份恢复，以及软件在哪些情况下会联网。
- [软件和组件更新](https://tidoc.bitfsae.com/update/)：核心软件、打印导出组件和 OCR 识别组件的更新。

软件内也有入口：主界面右上角的书本图标，以及「设置」底部「关于」里的「文档站」。

## 开发

Ubuntu 源码运行需要 GTK 3 和 WebKitGTK 4.1。使用系统 Python 时，先安装 `python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1`，创建虚拟环境时加 `--system-site-packages`。安装包内置 Python 和 PyGObject。

```bash
git clone https://github.com/BITFSAE/tidoc.git
cd tidoc
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
pip install -r requirements-print.txt   # 可选：启用打印导出组件
pip install -r requirements-ocr.txt     # 可选：启用阿里云云识别组件

# 需要 Node.js 20 或更高版本，CI 使用 Node.js 22
npm --prefix frontend ci
python -m scripts.build_frontend --typecheck
npm --prefix frontend test
npm --prefix frontend run bench    # 可选，使用虚构数据测量列表更新耗时
python -m tidoc                    # 启动应用
python -m tidoc --debug            # 打开 WebView 调试
pytest                             # 运行测试
```

修改前端后重新构建并刷新窗口。开发时可另开终端运行 `npm --prefix frontend run dev`，保存时自动构建。安装版无需 Node.js。

从源码运行时优先使用当前工作区的 `tidoc_print` / `tidoc_ocr`；发布版只调用已安装并校验过的独立组件。

文档站（`docs/`，VitePress）本地预览：`cd docs && npm ci && npm run dev`；构建检查：`npm run build`（死链接和缺失截图会使构建失败）。页面标题、描述、站点地图和分享图的约定见 [AGENTS.md](AGENTS.md) 的 Documentation site 一节。应用界面截图与分享图（`docs/public/images/*.png` 及 `docs/public/og-image.png`，不含阿里云控制台截图）用 `python -m scripts.docs_screenshots` 重新生成（需要 Chrome 或 Edge 和 Pillow，数据是脚本里的虚构数据，不会读写真实数据目录）。

团队适配包开发入口见[开发手册](docs/adapters/README.md)。

```bash
python -m tidoc.adapter_tools --help
python -m tidoc.adapter_tools validate examples/adapters/generic
```

## 项目结构

```text
frontend/         Vue 组件、TypeScript 源码与 Vite 构建配置
tidoc/            核心（pywebview + pypdf + Send2Trash + jsonschema + Pillow + zxing-cpp）
├─ engine/        发票 XML / PDF 解析与金额校验
├─ adapters/      适配包协议、规则、内置包加载和方案服务
├─ builtin_adapters/  内置报账方案（通用、BITFSAE）
├─ adapter_tools/ 适配包命令行工具
├─ db/            SQLite、附件仓库、报账人、条目和批次
├─ services/      导入、汇总、绑定包、导出、打印适配和更新
├─ web/           窗口入口、图标与前端构建产物
├─ api.py         PyWebView JS ↔ Python 桥
└─ app.py         应用入口
tidoc_print/      打印导出组件（可选，含 Word / PDF 重依赖）
tidoc_ocr/        OCR 识别组件（可选，含阿里云 SDK，只在用户点击时联网）
tidoc_hub/        团队协同共享区轻量服务端（可选自建，纯 Python 标准库 + SQLite + 腾讯云 COS 私有桶）
schemas/          团队适配包 JSON Schema
examples/         团队适配包示例
docs/             文档站（VitePress）：使用文档、开发文档和截图
scripts/          构建、版本号注入和打包入口
packaging/        Windows 安装器脚本
icon/             方形母版及 Windows 圆角 / macOS 方形平台图标
tests/            pytest 测试
.github/          CI、文档构建和发布流程
```

## 状态

### 已可用

- **识别与核对**：发票 XML / PDF 解析，支持购销方竖排标签分行、名称标签带空格、连写名称按左右栏分离，区分票头成品油分类与购销方名称、按票面位置分离品名与换行规格、补齐容量单位、单位跨行续接、品名换行、跨页续接、免税与不征税明细、同品名折扣合并；按票面「价税合计」取总额，支持金额与人民币符号错序时按坐标补读，并核对不含税合计加税额、大写金额、两种读取方式的结果和 18 位信用代码校验位；XML 与 PDF 交叉核对，票面核对依据随条目保存；付款截图 AI 金额识别（实验性，在开发者选项填 Key；Key 保存后可在「云识别」手动识别，添加时自动识别默认关闭；多张截图累加后与实付比对，非付款凭证、金额不一致逐条写入识别提醒，详情可采用识别合计；支持 DeepSeek / Qwen 与兼容服务、按服务商分开保存 Key、可编辑提示词、DeepSeek 余额查询、并发进度及费用估算）、识别提醒、在线查验辅助（Windows / macOS / Linux GTK 自动保存并归档查验单；可用 AI 自动填写验证码（开发者选项里可关闭），单条最多尝试 10 次，批量查验默认同时开 2 个窗口，已有查验单的条目默认跳过、可勾选重新查验并替换；读取查验次数与时间，详情里逐份显示第几次查验，第 2 次及以后、读不出次数、正文发票号码与条目不同都进入识别提醒；已有查验单时重新查验前选好替换哪一份或另加一份，新增时确认替换，保留多份会在识别提醒中提示）；可选阿里云 OCR（开发者选项内填密钥，点击「云识别」时才联网，已保存原文可在本机重新整理后与本地结果比对采用）。
- **取票二维码导入**：拖入或粘贴商家给的取票二维码图片，联网下载发票 PDF 和 XML（只在放入二维码时联网；已在深圳、广东、湖北的链接上验证，PDF 与 XML 同时下载，慢平台自动重试，支持取消和失败重试；平台改版会失效，可手工导入）。
- **条目与材料**：一张发票对应一个条目，可补付款截图、查验单和实物图，支持备注、标签、批量选择、右键菜单和键盘导航；报账抬头、税号和材料要求可配置，首次可选通用方案或含北理工与教育基金会抬头的 BITFSAE 方案。
- **铁路电子客票**：本机读取 12306 原版 PDF 或铁路 XML，乘车人与报账人分开保存，可按乘车人或往返分组，退票费按手续费单独标记。操作见[铁路电子客票](docs/guide/railway.md)。
- **筛选与批次**：「待补充」集中查看缺材料、实付未确认或有严重问题的条目；按材料状态、识别提醒（可按类别筛选，逐条标为已核对）和手动修改（关键信息、明细、实际物资名称和实付金额）筛选，排序可切换方向，点击抬头、报账人或标签按钮切换可折叠分组，右侧下拉框独立筛选；条目归属单一报账批次（在办 / 已归档），可把整批标记为「已报销」（可选报销日期、报销备注，共享批次可同时归档），标记后批次和条目锁定金额、归属与材料，只保留备注、标签和查看、搜索、导出、打印，一步「撤回已报销」即可恢复，旧版「已交财务」记录升级后归为「整理中」；在办中搜索时提示已归档里的匹配条数并可一键查看；批次栏可拖动排序，抬头筛选选项限于当前批次，报账人统计可点击筛选；导入时选择批次，弹窗内可新建报账人。
- **界面**：浅色、深色和跟随系统；长列表只排版视口附近的卡片；提供常用快捷键速查。
- **交接**：`.tidoc` 绑定包携带完整条目、材料、批次催办备注、修改历史、发票识别版本与付款截图 AI 识别结论（接收方未配置 AI Key 时仍保留导入的付款截图识别提醒，换掉问题截图或修正实付后自动消除）；支持多选、拖入、粘贴或系统同时打开多个包，自动预检并识别重复包、跨包重叠与需核对项，可统一安排批次、方案与标签，支持中途停止与单包预览；已有条目支持基于交接基线的三方合并与两方差异对比，可识别材料及字段更新、按行显示发票明细差异、保留本机独有材料与修改、逐项选择替换/保留/合并，并对已归档批次条目提供默认保护；导入预览默认全选，支持本机情况筛选、搜索和批量选择，更新已有条目默认保留原批次，可明确选择统一移动或逐条设置。导入时检测包内文件是否被手工改动（只能发现改动，不能防伪造）；Windows / macOS / Linux .deb 关联 `.tidoc` 文件，重复启动会激活已有窗口；macOS 接收 Finder 的原生文件打开请求，软件已运行时双击 `.tidoc` 会交给已有窗口。另提供可选的团队协同共享区（默认未配置，自动同步按批次开启）：自建零依赖服务端 `tidoc_hub/`（SQLite + 腾讯云 COS 私有桶预签名直传，含本地文件存储回退），支持邀请码加入、按权限搜索共享条目摘要、增量提交与附件并行上传、上传进度与停止、失败重试与防重、跨周期重复发票拦截、退回修改 / 审核通过并锁定 / 撤回，以及带审核变化提示的三方合并预览；支持关联共享批次和按批次开启自动同步，操作见[协同共享区](docs/guide/shared-hub.md)。 管理员成员列表支持检索、跨电脑复制有效登录码及删除无历史的误建空账号。
- **输出**：总览 Excel、附件整理包；安装「打印导出组件」后可生成材料 PDF 和 Word 文档，材料 PDF 支持按材料种类单独拼接，默认剔除查验单空白尾页，可取消。材料和信息缺项只作提醒，PDF 跳过缺失或不可打印的文件，不补空白页。绑定包和各类输出可在生成前分别修改文件名。
- **更新**：核心软件与两个可选组件独立更新，有 SHA256 校验和修复入口；核心支持后台下载、实时进度与断点续传；可选测试版通道，默认关闭；启动版本不兼容时提供下载入口，一键更新失败时先确认数据兼容性再回退；按发票识别版本和材料变化提示重新识别，可关闭提醒；来自更新方法的结果默认保留，重新识别保护人工修正与明细。
- **团队适配包**：团队用 JSON 和 Word 模板定义自己的抬头、材料要求和输出，附命令行工具、示例和[开发手册](docs/adapters/README.md)。
- **文档站**：[tidoc.bitfsae.com](https://tidoc.bitfsae.com)（VitePress，`docs/`），软件内有入口。
- **开发评测**：独立的[付款截图 AI 评测脚本](docs/dev/payment-ai-benchmark.md)，支持 Qwen / DeepSeek、多个密钥、并发、图片压缩和本地缓存。

### 尚未完成

- [ ] 团队适配包的逐项人工验收：真实应用界面、XML 单独扫描导入、兼容组合和旧数据升级。
- [ ] Windows / macOS 上 Word、WPS 打开导出文档的版式核对，以及完整的跨平台发布检查。

自动化测试覆盖解析、数据库、导出和适配包。部分解析回归需要真实发票样本，仓库不附带，设置环境变量 `TIDOC_INVOICE_SAMPLES` 指向样本目录即可运行；没有样本时这些测试会跳过。

设计细节见 [DESIGN.md](DESIGN.md)，变更记录见 [CHANGELOG.md](CHANGELOG.md)，更新发布流程见 [docs/UPDATE.md](docs/UPDATE.md)。

## 参与贡献

欢迎提交 Issue 和 Pull Request。请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE)
