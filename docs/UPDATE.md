# Tidoc 发布与更新机制

更新源使用车队已有的腾讯云 COS：桶 `bitfsae-1416420925`，地域 `ap-beijing`，与 `.github/workflows/release.yml` 中的配置一致。桶内 `tidoc/` 目录通过 CDN 公开读取：

- 公开地址：`https://img.bitfsae.com/tidoc`
- 清单：`https://img.bitfsae.com/tidoc/manifest.json`（正式版）
- 测试版清单：`https://img.bitfsae.com/tidoc/manifest-beta.json`（仅测试版发布时写入）

CDN 缓存规则：

- `/tidoc/manifest.json` 和 `/tidoc/manifest-beta.json` 不缓存
- `zip` / `exe` / `dmg` 缓存 30 天

## 本地下载统计

维护者可在仓库根目录生成离线 HTML 看板。桌面客户端不参与统计。默认输出到 `~/.tidoc-cdn/index.html`，用浏览器打开即可。每次运行重新汇总所选日志。

```bash
# 从腾讯云 CDN 控制台的「日志服务」下载 img.bitfsae.com 日志后，指定存放目录
python scripts/cdn_dashboard.py ~/Downloads/tidoc-logs

# 或用已配置只读权限的腾讯云 CLI 拉取最近 7 天的境内、境外日志
python scripts/cdn_dashboard.py --fetch 7

# 使用模拟数据预览，单独写入 ~/.tidoc-cdn/demo.html
python scripts/cdn_dashboard.py --demo
```

本地导入支持 .gz、.log、.txt，目录会递归读取。请将同一日志包只保留一份。只有 `--fetch` 联网，需要安装并配置 `tccli`，允许调用 `cdn:DescribeCdnDomainLogs`。可指定 1 至 30 天，重复拉取会替换同名包。拉取后汇总 `~/.tidoc-cdn/logs/` 下的全部历史日志，不带参数可离线重新生成。日志包含整个域名的访问路径和 IP，请限制访问并按需清理。HTML 只包含汇总数据。

按日、周或月切换趋势，点击柱形查看对应时段。文件下载按同一 IP、同一文件的 200 和 206 响应估算，相邻间隔不超过 30 分钟则合并。各时段独立去重。共享网络、重试和未完成的下载都会影响估算。检查更新统计清单 GET 请求，不能据此确定实际人数或安装结果。统计不含 GitHub Releases。[腾讯云 CDN 日志](https://cloud.tencent.com/document/product/228/6316)默认保留 30 天，最近一天的日志可能仍在追加。

### 手动从 GitHub Actions 获取看板

在仓库根目录运行以下命令。需要 GitHub CLI、OpenSSL 和运行工作流的权限。首次使用时在本机生成密钥，已有密钥时跳过生成步骤。只将公开证书传给工作流，私钥仅保存在本机。

```bash
mkdir -p ~/.tidoc-cdn/ci
chmod 700 ~/.tidoc-cdn/ci
cd ~/.tidoc-cdn/ci
if [ ! -e key.pem ]; then
  openssl req -x509 -newkey rsa:3072 -nodes -subj /CN=tidoc-dashboard -keyout key.pem -out cert.pem -days 365
fi
gh workflow run cdn-dashboard.yml -R BITFSAE/tidoc --ref main -f days=1 -f certificate="$(openssl base64 -A -in cert.pem)"
```

工作流只在 main 手动运行，使用仓库已有的腾讯云密钥。运行成功后，将下方的 RUN_ID 替换为该次运行编号，在同一目录下载并解密。公开仓库的加密产物保留一天，运行结束后清理日志和明文。每次看板仅包含该次拉取的日志。

```bash
gh run download RUN_ID -R BITFSAE/tidoc -n cdn-dashboard -D RUN_ID
openssl cms -decrypt -binary -inform DER -in RUN_ID/dashboard.cms -inkey key.pem -out index.html
```

## 铁路电子客票

核心从原版铁路 PDF 内嵌的 XBRL XML 或独立 XML 读取客票，全部在本机处理。铁路类型和结构化字段保存在现有 `recognition_data` 中，没有新增依赖或数据库迁移。已有文件不自动改写，用户在条目或批量栏点「重新识别」后生效，人工修改和报账归属保留。

铁路字段随绑定包与共享区交接，普通发票的序列化结果不变。打印上下文仍为 v1，铁路客票的总览列由核心生成，不要求更新打印导出组件。打印组件 `0.1.25` 增加 PDF 页面拼版，通过 `pdf_features` 中的 `page_layout` 声明能力：旧组件不显示拼版选项，仍按原尺寸输出；携带拼版要求的任务会被拒绝并提示更新。旧方案仅设置 `page_size=a4` 时保留满页铺放，显式选择 `page_layout=preserve` 时使用原尺寸。拼版保留原页面的旋转方向与可见裁切区域，不改写原文件。用户操作见[铁路电子客票](/guide/railway)。

## Linux 桌面包

`linux.yml` 在 Ubuntu 22.04 x86_64 构建 .deb 与 AppImage，在 Ubuntu 22.04、24.04、26.04 容器内使用虚拟显示器验证。发布前检查两个文件是否列入上传计划和 GitHub Release。清单中 `core.platforms.linux` 对应 .deb，`core.platforms.linux-appimage` 对应 AppImage。Linux 不单独发布组件，不进行静默提权。

## 查验单自动保存

核心升级后，Windows / macOS / Linux GTK 在线查验可在发票详情出现后自动保存查验单。Windows 使用 WebView2 的异步 PDF 输出，A4 横向；macOS 使用 WKWebView 原生异步打印并设置横向。Linux 使用 WebKitGTK 打印到 PDF。三端使用相同版式，内容缩小到 70% 并居中，在分页前缩小，不裁剪正文。复用系统 WebView 和已有 PDF 读取依赖，无需安装打印导出组件或迁移数据库。两端保留系统打印与目录归档作为失败时的备选。操作与失败处理见[材料说明](/guide/materials#在线查验并归档查验单)。

Windows 原生打印回归可运行 `python tests/verification_windows_smoke.py`：用虚构页面验证 iframe 打印转发、异步输出、缩放和多页正文保留，不联网；结果写入本机 `output/windows-verification/`。日常单元测试不打开原生窗口。

查验次数提醒使用现有附件识别缓存列，无数据库迁移或新增依赖。升级启动时在本机补读尚未缓存的已有查验单，后续复用缓存；绑定包导入后按包内 PDF 重新读取，不采信外部缓存。已有查验单时再添加会先确认替换或保留，保留多份时写入识别提醒，不改变材料齐备状态。发票原字段与原 PDF 保留。用户说明见[查看查验次数](/guide/materials#查看查验次数)。

打印组件 0.1.26 使用 docform 1.1.0 渲染 Word 模板，修复表格缺少列网格定义时导出失败的问题。

## 本地发票重新识别

本次更新提高本地发票解析规则版本，已有发票通过「重新识别」处理，不在启动时自动改写。购销方名称只采用已核实的本地结果；旧解析器把商品行、标点、「小计」或「下载次数」误写成抬头分区时，按识别修改记录修复，保留人工指定的抬头。空缺总额可用已核实的结果补齐，已有总额及人工清空的金额保留。无需数据库迁移或新增依赖。操作见[重新识别](/guide/check#重新识别)。

## 绑定包发票识别版本

绑定包格式保持 v5，新增可选的逐条发票识别版本与指纹，复用现有数据库列。旧包缺少记录时按版本未知处理，不推断来源。导入与转发不自动解析或联网；较新规则的结果默认跳过本机重识别。格式超出本机支持范围时提示升级。重识别按单张事务保存，复用现有人工修改记录保护字段和明细，并按保留后的明细重算校验。无需新增依赖。用户操作见[重新识别](/guide/check#重新识别)。

## 识别提醒类别与已核对

`entries` 新增 `check_reviewed` 列，启动时自动补上，不改 `schema_version`，旧版本打开同一数据库会忽略这一列。新写入的提醒每条带类别标记；升级前已有的提醒没有标记，读取时按内容归类，重新识别或材料变化后写上标记。已核对状态不写入绑定包，接收方需要自己核对。操作见[核对识别结果](/guide/check#出现识别提醒时怎么办)。

## 绑定包写入与导入一致性

绑定包导出复用同目录临时文件和原子替换，成功生成后才记录交接基线；写入失败清理临时文件，已有同名成品仍拒绝覆盖。导入预览与恢复共用目标方案，新建批次在导入事务内继承当前默认方案，失败一起回滚。文件格式不变，无新增依赖或数据库迁移。

材料类型修改与角色修改共用规则校验和历史记录；更换文件后数据库写入失败时恢复原材料。切换报账人在事务内重算齐备状态。付款截图检查复用自动识别开关，并减少相邻重复状态重算。旧数据库、绑定包和 OCR 撤销记录的读取兼容保留。

## 绑定包导入批次行为调整

升级后，已有条目的批次默认保持不变。导入参数 `move_existing_entries` 默认为 `false`，明确启用时才把选中的已有条目加入统一目标，包括内容无变化的条目；逐条覆盖新增 `keep` 模式。旧调用方未传参数时采用保留规则，绑定包文件格式不变，无需数据库迁移或新增依赖。操作见[导入绑定包](/guide/export#导入绑定包)。

## 方案绑定、更改与恢复

共享批次拉取时，后台同步先按本地批次的 `default_scheme_id` 解析目标方案；该方案已停用或不存在时改用当前默认方案（`default_binding()`）。预览传入 `target_scheme_id`，应用传入 `scheme_id`，新加入的条目不再以未绑定状态写入。

绑定包导入在找不到目标方案修订时保留空的 `scheme_id`、`scheme_revision_id`，条目按 `partial` 状态保留，不再追加「来自其他报账方案的材料」「本机尚未绑定该方案规则。」。指定了目标方案时，按目标方案的抬头目录匹配 `title_profile_id`，并清掉旧版本写入的这两行提示。

更改方案时，目标方案支持且未超出份数上限的内置材料角色（发票、付款截图、查验单、实物图、其他材料）按 `builtin_material_mapping` 自动保留对应，必需或可选份数不同不阻止匹配；预览的字段求值合并目标方案字段默认值。应用后清除已过期的未绑定方案提示，以及抬头已在目标方案里的「购买方抬头…不在已配置的抬头内」提示；提醒全部清空时 `check_status` 回到 `pass`，已核对清单按剩余提醒文字过滤。绑定包格式不变，无数据库结构变更和新增依赖。

更新后的恢复提示由 `bitfsae_scheme_recovery_status` 判断：当前版本不高于 `0.1.45`、本次启动检测到升级、初始化已完成，默认方案是迁移生成的旧方案，或默认使用内置 BITFSAE 方案且仍有在办条目、在办批次处于迁移方案或未绑定状态，且该版本尚未提示过、未选择不再提醒时返回 `should_prompt`。更新完成窗口关闭后才显示，同一版本只提示一次；已提示版本记入 `meta` 的 `tidoc.scheme.bitfsaeRecoverySeenVersion`，选择不再提醒时写入 `tidoc.scheme.bitfsaeRecoveryOptOut`。确认后 `restore_default_bitfsae_scheme` 启用并设为默认，迁移方案级和批次的收款对应（目标方案已有对应时不覆盖），更新在办批次的默认方案与修订，按目标方案更新在办条目（只属于已归档批次的条目保持原样），停用并保留「原有报账方案」。用户说明见[报账方案](/guide/schemes)。

## 共享区客户端兼容

「审核通过并锁定」与「已审核」沿用原有 `locked` 状态，无需迁移服务端数据。旧客户端仍显示「审核锁定」或「已锁定」，权限保护保持一致。

单条快捷通过和批量通过复用已有审核接口，每条独立执行权限与版本检查。批量停止不回滚已完成项，重试跳过已确认成功的条目；结果未确认时继续核对同一次提交。

自动同步的本机指纹缓存仅保存在进程内，不迁移数据库，也不新增联网请求。应用重启、重新连接或缓存淘汰后的首轮重新核对，手动「立即同步」保持完整核对。材料文件状态变化会使对应条目退出快速跳过流程。

共享拉取与鉴权性能升级支持客户端与 `tidoc_hub` 服务端平滑兼容，无需数据库迁移或新增依赖：

- 服务端新增受权限控制的 `POST /api/v1/blobs/presign-download-batch`（能力标记 `batch_blob_download`，每组最多 8 份，逐项验证成员/空间/条目/SHA 引用，越权整组拒绝）并保留单文件 `presign-download`。缺少该能力、接口返回 `405`，或能力尚未确认时返回 `404`，客户端回退单文件预签名；已确认支持后返回的 `404` 按条目或文件缺失处理。客户端按 `sha256` 去重后以最多 3 个并发任务下载到独立临时文件并校验完整性，失败或取消时清理临时文件且不写入业务库。
- `hub_preview_pull` 与 `hub_apply_pull` 拆出网络等待，在预览与附件下载期间释放主界面 `_api_lock` 与数据库事务，允许界面读取与状态轮询；落库前重新核对账号与世代、本地预览版本及飞行中本机编辑。
- 服务端 `HubDB.authenticate` 保持每次从库实时校验令牌、停用状态、角色与会话（停用或重置立即拒绝），仅对 `last_seen_at` 写库更新做约 60 秒内存节流。

审核优化需要服务端自动补建 `review_receipts` 回执表和条目查询索引；原有数据与管理员令牌保留。客户端无变化审核直接调用审核接口，有本机修改时增量提交材料，网络等待期间释放本机操作锁。响应未确认时保留原提交编号，连接失败与提交未确认分别处理；升级前后均保留版本冲突保护。

统一成员名册与整批报销进度需要在团队协作场景下同时升级客户端与 `tidoc_hub` 服务端：

- 客户端本地数据库升至 `SCHEMA_VERSION = 16`，自动补建 `hub_member_links`、`batch_reimbursement_history` 与 `batches.reimbursement_*` 列（既有批次默认处于 `organizing` 阶段）；未连接共享区或连接旧服务端时的离线本地批次可直接使用整批报销进度与历史记录。
- 服务端启动时自动为 `users` 补充 `prev_names_json`，为 `spaces` 补充 `reimbursement_*` 列，并建出 `team_profile_links` 与 `space_reimbursement_history`。`team_profile_links` 仅自动迁移历史 `member_profiles` 中无争议的一对一记录，若存在多管理员冲突映射则留在未关联状态等待管理员通过预览窗口显式确认或解绑，不静默接管或按姓名合并。
- 共享空间报销进度通过 `POST /api/v1/spaces/<id>/reimbursement` 与 `GET /api/v1/spaces/<id>/reimbursement-history` 维护，按 `expected_revision` 乐观并发校验并返回 `reimbursement_conflict`（409）或 `space_archived`（423）或 `forbidden`（403）。连接未升级的服务端时，客户端仅标记 `reimbursement_needs_upgrade` 并在共享界面提示升级服务端，本地未共享批次不受影响。
- 成员降级（`admin -> member`）会吊销原 `login_code_hash`、`login_code_version` 与全部设备会话并轮换令牌摘要；成员升级为管理员（`member -> admin`）保留原登录码与现有会话（仍可随时通过登录码接口按需重置），并通过 `/api/v1/me`、`/api/v1/spaces` 与 `/api/v1/spaces/<id>/sync-state` 中的当前账号角色同步本机权限状态。管理员可通过 `/api/v1/admin/users/<id>` 编辑姓名/审核人/角色并按原 `login_code` 路由为管理员或成员生成/重置个人登录码（禁止停用/降级当前操作者或最后一个管理员）。网络预览/落库前按连接实例、服务器 URL、账号 ID 与状态世代核对一致性。
- 管理员「已加入成员」列表按姓名/审核人、角色与状态在本机筛选，行尾使用「管理」入口。服务端为 `users` 补建 `login_code` 列；生成或重置时与摘要、版本一起保存，降级时同时清空。`GET /api/v1/admin/users?include_login_codes=1` 通过管理员鉴权后返回有效明文码，普通名册、登录和普通用户响应不返回；响应沿用 `Cache-Control: no-store`。服务器数据库与备份包含这些凭证。
- 打开成员列表或导出账号时，新客户端把按当前服务器与管理员账号隔离的旧本机码提交到 `POST /api/v1/admin/login-codes`。服务端逐条核对当前版本与摘要，只补充尚未保存的有效码，不覆盖新码，不重置会话。旧服务端缺少明文字段时继续只读本机缓存，界面提示升级。
- 新增 `DELETE /api/v1/admin/users/<id>`（能力标记 `member_delete`）用于彻底删除无业务/审核历史的误建空账号：校验管理员权限并禁止删除本人或最后一位启用中管理员，事务内检查 `space_entries`、`entry_revisions`、`push_receipts`、`invoice_registry`、`blobs`、`spaces`、`space_reimbursement_history` 与 `invites` 引用，存在历史时返回 `409 user_has_history` 拒绝删除且不级联删除业务数据，仅清理无历史账号的会话与纯身份关联；连接缺少 `member_delete` 能力或返回 `404/405/501` 的旧服务端时客户端明确提示升级且不误报成功。
- 名册解绑与映射同步：`tidoc_hub` 新增 `team_profile_unbound` 解绑墓碑表，防止另一台电脑凭过期 `hub_user_id` 在上传或预览时恢复已解除的授权；`hub_apply_roster_sync` 先确认远端 `save_member_bindings` 写入成功再提交本机事务并拒绝为已停用成员新建/关联；`hub_preview_roster_sync` 优先呈现服务端映射冲突；`hub_update_user` 修改当前操作者信息时同步更新本机配置。

固定成员账号与个人登录码需要同时升级客户端和 `tidoc_hub` 服务端。服务端启动时为 `users` 补充登录码摘要和版本列，为 `space_entries` 补充上传来源，补建 `member_sessions`、`member_profiles` 和初始化请求记录表 `member_account_operations`；既有条目上传来源按原归属回填。保留原数据库与文件存储后重启服务端，无新增依赖。原管理员令牌与邀请码仍可使用，旧服务端上的个人码登录和账号初始化会提示升级，不会回退为新建同名账号。

账号初始化先预览，再确认报账人对应账号及条目交接；同名冲突阻止提交，整次分配在服务端事务内完成。交接不复制对象存储文件，沿用已有材料引用；更新归属、乐观锁版本、防重登记和操作历史。个人码由服务端保存，管理员可跨电脑查看或导出；重置使旧会话与旧令牌失效。旧码无法从摘要恢复，原电脑仍有有效缓存时可补存，否则需显式重置。客户端和服务端数据备份均应按包含凭证管理。

个人账号可在登录页选择自动接收本人新批次，之后在共享区设置关闭。后台批次发现复用现有同步线程，按账号权限查询；已取消关联或已删除的本地批次不会自动建回。自动接收的批次可跟随共享名称变化，保留本机自定义名称，归档后暂停且保留材料。操作步骤见[共享批次](/guide/organize#共享批次)，新增联网范围见[设置与数据](/guide/settings#本机数据与联网)。

本次修正共享记录不可见时的同步结果：已有本机关联但当前账号读不到远端条目时，显示「待核对」，同步明细说明审核状态未同步；原上传账号与当前队员账号不同时提示核对账号。无需升级服务端或迁移数据库，不改变条目归属和权限。用户说明见[共享批次](/guide/organize#共享批次)。

共享批次移动复用现有撤回和上传接口，不增加依赖。解除其他空间关联前检查 `hub_entry_links.review_state`，仍有效的共享记录必须先撤回；防止丢失撤回入口后被全局发票防重登记阻挡。撤回版本冲突时刷新可见审核信息，保留原同步版本并提示先同步核对，不自动采用未见过的版本重试。多条撤回、本机移动和目标上传分阶段执行，失败时保留已完成结果，前端显示数量并允许继续。

共享批次把本地批次与远端空间关联，关联信息和逐批自动同步开关保存在本机配置，不随绑定包交换。默认只手动同步；用户开启自动同步后，应用运行期间静默检查变化，只在确实需要拉取或上传时切换为「同步中」，已有锁定或冲突条目在无变化时保持「待核对」不再反复闪烁，网络失败时退避。后台同步与主界面使用独立连接或短事务，应用变更前核对本地预览指纹；进入共享批次时列表上方直接展示同步状态、逐条明细（按需展开）及「停止 / 继续同步」控制。操作步骤见[共享批次](/guide/organize#共享批次)，联网边界见[设置与数据](/guide/settings#本机数据与联网)。

增量上传、批量附件上传、提交重试防重和条目摘要需要同时更新 Tidoc 客户端和 `tidoc_hub` 服务端。服务端启动时会为现有 SQLite 数据库补建提交结果表。客户端连接旧服务端时继续使用逐条提交、逐文件接口和完整条目列表。旧客户端连接新服务端时也可继续工作。操作见[团队协同共享区](/guide/export#团队协同共享区)。

上传准备结果只用于复用已有材料；是否「无需上传」由服务端在写事务内核对当前版本和内容后决定。重试命中旧提交结果时，同一事务内检查条目当前版本与审核信息，期间有变化就返回版本冲突，要求先拉取，不把新版本作为成功结果直接写入本机关联。新增请求选项和响应标记为可选字段，旧服务端仍按原提交处理。

## 「已修改」与批次顺序

「已修改」改为读取时按当前值、原值、修改记录和已保存的识别依据计算，不改表结构，无需迁移。升级后，只是实付与发票金额不同、但没有手动修改记录的条目（例如由付款截图识别填写实付）会离开「已修改」，卡片上的「差异」照常显示。明细的手动增删改从本版起记录前后完整内容，旧版本的明细修改没有这类记录，不计入。批次栏顺序存于 `meta` 的 `tidoc.batch_order`，用户拖动之前沿用按最近更新的排列。

## 付款截图 AI 配置与迁移

付款截图系统 OCR 已移除；旧方案识别开关不启用新功能。AI 默认为关闭，由本机设置保存开关、服务地址、模型和并发；API Key 按服务商和地址分开保存，不随绑定包或方案导出。核心直接使用标准库 HTTPS、现有 Pillow 与 jsonschema，无新增组件或数据库迁移。已有截图、旧识别值和人工实付保留。

新结果使用 `payment_ai` 来源和独立规则指纹，复用附件识别列。后台任务只在短暂写入时持有 API 锁，网络请求不持锁；添加或改类截图时后端只采用任务或本机缓存的结果，不再同步请求；设置关闭后停止排队请求，已发出的请求仍可能计费。缓存只存校验通过的结构化结果，不存图片或 Key。macOS 打包版的 OpenSSL 默认证书路径指向构建机，识别请求额外加载系统根证书（`security find-certificate`）后校验，证书校验始终开启；校验失败时提示检查网络或代理，不重试。费用单价来源与离线节假日表见 `tidoc/services/payment_ai.py`；需要随供应商调价更新，不自动联网查询。DeepSeek 余额只在用户点击「查询余额」时请求，只发送 Key。设置新增的 `custom_base_url`、`custom_model`、`prompt` 由默认值补齐，无需迁移；`prompt` 为空表示内置提示词，内置提示词下旧缓存和识别版本仍然有效。用量统计新增缓存命中 Token，旧记录按记下的实际费用估算。用户操作见[设置说明](/guide/settings)。

## 部分材料导出与打印组件兼容

按材料种类分别拼接使用现有 PDF 渲染协议，无需数据库迁移或新增依赖。核心在生成计划中剔除缺失和不可打印资源；整组无材料时不安排 PDF，其他输出继续执行。方案的材料及字段要求改为提醒，保留金额空值；资源路径、摘要、模板和结构检查仍阻断技术错误。

跨方案或修订合并通用 PDF 时，核心核对组件的 `render_features: ["cross_scheme_pdf"]` 能力。方案 Word 仍按修订分组，通用 PDF 按真实抬头分组。

缺收款对象时生成 Word 由组件通过 `render_features: ["incomplete_payee"]` 声明。未声明该能力的旧组件仍可生成收款信息已填的 Word，以及 Excel、附件包和材料 PDF；缺收款对象的 Word 会提示更新组件。用户操作见[打印与 Word](/guide/export#打印与-word)。

## 发布

构建核心前，在仓库根目录运行 `npm --prefix frontend ci`、`npm --prefix frontend test` 和 `python -m scripts.build_frontend --typecheck`。使用 Node.js 22，按 `frontend/package-lock.json` 安装依赖。确认 `tidoc/web/dist/tidoc.js` 和 `tidoc/web/dist/tidoc.css` 随入口页面一起进入核心包。更新前端源码或切换分支后重新构建，避免打入旧脚本。

打印组件 `0.1.24` 增加查验单空白尾页筛选能力，通过 `--capabilities` 的 `pdf_features: ["skip_blank_inspection_tails"]` 声明。核心在预检和调用组件前核对能力，旧组件可以照常生成保留全部页面的材料 PDF，启用筛选时需更新组件。打印窗口在组件支持时默认勾选该功能，用户可取消。历史任务仍沿用当时的选择，不改写原记录。本次选择按各材料 PDF 输出分别保存在输出定义中，历史任务重新生成时沿用；无需数据库迁移或新增依赖。用户操作见[打印与 Word](/guide/export#打印与-word)。

查验单可包含用 ICCBased 色彩空间和填充矩形绘制的空备注栏残页，不能只凭存在非白绘制指令判断有内容。筛选按前页备注标签、尾页文字、裁剪后边框位置与粗细共同确认；未知色彩空间、绘制指令或实际正文均保留。回归使用虚构模板，真实附件仅在本机只读验证，不收入仓库或文档截图。

仓库 Secrets 需要存在：

- `TENCENT_SECRET_ID`
- `TENCENT_SECRET_KEY`

打 tag 后推送即可触发：

```bash
git tag v0.1.1
git push origin v0.1.1
```

### 测试版（预发布）

版本号带预发布后缀的 tag（如 `v0.1.39-beta.1`、`v0.1.39-rc.1`）走测试版通道：

```bash
git tag -a v0.1.39-beta.1 -m "Tidoc 0.1.39-beta.1"
git push origin v0.1.39-beta.1
```

- 构建、自检和上传与正式版相同；区别是只写入 `manifest-beta.json`，**不会改写 `manifest.json`**，所以没有打开「接收测试版更新」的用户不受影响。
- 版本号必须是 `1.2.3` 或 `1.2.3-beta.1`、`1.2.3-rc.2` 这种形式：连字符后只能是字母、数字和点（`1.2.3-rc-1` 会被拒绝）。发布流程第一步就会检查，不合格时不会开始构建。
- 打印、OCR 组件每次发布都会重新构建，并以固定的「组件+版本」文件名上传；PyInstaller 的产物每次字节都不同，而 CDN 对 `zip` / `exe` / `dmg` 缓存 30 天。已发布的同版本组件在 COS 和 CDN 上必须保持内容不可变：如果再次上传同一组件版本并改写清单里的校验值，已发布清单或仍命中 CDN 缓存的客户端就会下载到与清单 SHA256 不符的文件。因此 `build_manifest.py` 会同时读取线上的 `manifest.json`（`--stable-manifest`）与 `manifest-beta.json`（`--beta-manifest`）：
  - 测试版发布跳过正式版清单已经在用的组件版本；若组件版本已由先前的测试版发布在 `manifest-beta.json`，则直接复用该清单中的原 metadata 与线上文件，不加入 `upload_plan.tsv`，也不再重新上传。
  - 正式版发布若发现组件版本已在 `manifest.json` 或 `manifest-beta.json` 发布，同样复用既有清单中的原 metadata 与线上文件，不覆盖上传。
  - 读不到所需清单时发布直接失败，不会冒险上传。
- GitHub Release 标为预发布（Pre-release），不会成为 Latest。
- 更新说明取 `CHANGELOG.md` 最新一节，测试版发布时可以保留「Unreleased」标题；正式版发布时再改成带版本号的标题。
- 客户端打开「接收测试版更新」后同时读取两份清单，每个组件取较新的版本。版本按 semver 比较：`0.1.39-beta.1 < 0.1.39-beta.2 < 0.1.39 < 0.1.40-beta.1`，所以同版本的正式版发布后，测试版用户会被提示更新到正式版。
- Windows 安装器的文件版本信息只能是数字，测试版用其数字部分（`0.1.39`）；安装包文件名和应用内版本仍带完整后缀。CI 编译测试版安装器后读取四个数字版本字段校验，避免版本文本的尾部填充空格导致误报。
- 软件更新窗口在读取本地信息前即显示，并可立即关闭；加载中关闭不会被返回结果重新打开。返回设置后只刷新组件与更新摘要，保留设置表单。
- 用户在设置里关闭「接收测试版更新」时，已下载但还没安装的测试版核心更新包会被丢弃（正在安装的撤不回，正在下载的下载完后丢弃）；已经装上的测试版不降级。

GitHub Actions 会并行打包 macOS / Windows / Linux，汇总后运行
`scripts/build_manifest.py` 生成清单和 `upload_plan.tsv`，再通过 `scripts/verify_manifest.py` 确认本次计划上传的可选组件键尚未存在于 COS，随后用腾讯云官方
`coscli` 上传新增文件。所有清单引用的文件会先经 HTTPS GET 逐一核对大小和 SHA256，校验通过后最后上传 `manifest.json` / `manifest-beta.json` 并再次核对线上清单，避免客户端读到半成品或与 CDN 缓存不一致的清单。

## COS 路径

以下为路径格式，版本占位符分别替换为实际发布的核心、打印和 OCR 版本；不表示对应产物已上传。

```text
tidoc/manifest.json
tidoc/core/windows/tidoc-core-windows-v<core_version>.exe
tidoc/core/windows/tidoc-core-windows-v<core_version>-update.zip
tidoc/core/macos/tidoc-core-macos-v<core_version>.dmg
tidoc/core/macos/tidoc-core-macos-v<core_version>-update.zip
tidoc/print/windows/tidoc-print-windows-v<print_version>.exe
tidoc/print/macos/tidoc-print-macos-v<print_version>.zip
tidoc/ocr/windows/tidoc-ocr-windows-v<ocr_version>.exe
tidoc/ocr/macos/tidoc-ocr-macos-v<ocr_version>.zip
```

预发布流程只上传尚未发布的新组件版本，并保留正式版和此前测试版已发布的组件文件；正式版发布时同样复用已发布的组件文件与校验值，仅上传有新版本号的组件。正式版与测试版清单指向同一组件版本时，测试版客户端以正式版清单为准。具体版本变化见 [CHANGELOG.md](../CHANGELOG.md)，兼容性仍需检查 `--capabilities`，不能只依赖版本号。

## 客户端行为

- 软件启动完成后默认读取公开 manifest，应用持续运行时也会按到期时间继续检查，每小时最多联网一次；用户可在设置关闭。自动检查只显示设置旁的下载动作，不会自动下载或安装。
- 自动发现核心更新时只显示顶栏下载动作；升级后的首次启动显示升级前后版本号和本次更新内容。完整使用指南仍可从设置打开。
- 核心发布除首次安装用的 EXE / DMG 外，还包含 `-update.zip` 一键更新包。用户点击顶栏下载动作后，程序在后台下载、显示百分比、已下载大小和速度，再校验 SHA256 并解压到暂存目录；顶栏与更新弹窗会分别显示「下载」「校验」「准备更新文件」，完成后动作切换为「重启更新」。Windows 对支持 HTTP Range 的更新包默认四路分段下载，并保留各分段进度供失败后续传；服务器不支持分段或并发连接失败时，会把已有连续数据交给单连接继续下载。macOS 保持单连接下载并支持从已有临时文件续传。
- Windows 发布版由隐藏 PowerShell 助手等待旧进程退出、交换安装目录、保留 Inno Setup 卸载文件并启动新版本；新界面写入版本与进程健康标记后才清理旧目录。macOS 安装位置可写时由同构 shell 助手替换 `.app`；不可写时继续使用 DMG 覆盖安装。整个一键流程不显示首次安装向导。
- 从 `0.1.44-beta.3` 发起的更新，启动失败后先结束并等待新进程退出，再用备份程序的 `--check-data-compatibility` 只读检查实际数据目录。确认兼容才恢复旧程序；检查失败或数据版本较新时保留两份程序，以新版 `--update-recovery` 打开不访问业务数据库的帮助窗口。不会自动恢复旧数据库副本，避免丢弃升级后的修改。此前版本内置的安装助手仍沿用此前逻辑。
- 普通启动遇到较新数据库时继续拒绝写入，通过启动帮助提供下载入口。自动更新启动遇到初始化错误时立即返回失败，由助手处理，避免帮助窗口阻塞安装判定。`--check-data-compatibility` 不迁移、不写业务数据；帮助窗口只有点击下载按钮时打开外部链接。
- 新版本首次启动会按当前核心版本重算上次检查缓存并清理失效的待更新标记，避免设置按钮继续显示旧的橙色提示。
- 发票解析规则变化时递增 `LOCAL_INVOICE_RECOGNITION_VERSION`，使旧条目可重新识别，并在列表显示可关闭的提示；只升级核心版本、解析规则未变时不重复提示。关闭记录保存在当前数据目录中，以解析版本为界。用户操作见[重新识别](/guide/check#重新识别)。
- 打印组件可直接下载安装到本机数据目录的 `components/print/<platform>/` 下；安装成功后自动清理同平台旧版本目录，只保留当前版本，个别目录删除失败时不影响安装结果。OCR 识别组件同构，安装到 `components/ocr/<platform>/`。
- 核心与打印、OCR 组件使用独立版本。`scripts/set_version.py` 只写入核心版本；只有 `tidoc_print` 代码、`requirements-print.txt` 或核心与组件的 JSON 调用协议变化时，才在 `tidoc_print/__init__.py` 增加组件版本；`tidoc_ocr` 同理，版本在 `tidoc_ocr/__init__.py` 维护。普通核心发布即使重新构建组件包，也不会让客户端误报组件更新。
- 客户端会同时检查各组件的版本标记、可执行文件和安装校验值；文件缺失或损坏时显示“需要修复”，最新版本也允许重新安装。
- OCR 识别组件只负责执行阿里云识别调用（`ocr-api.cn-hangzhou.aliyuncs.com`），密钥由用户在设置内自填并仅存本机；组件自检（`--self-test`）不联网。0.2.0 起，多页 PDF 临时拆页逐页识别并合并，`pypdf` 随组件打包；0.2.1 起，空名称负数折扣行会并回上一商品；0.2.2 修正跨页品名续行的合并和合法分类名称误折叠。核心与组件共用标准库实现的结果整理模块，查看或采用已保存结果时在本机重新整理明细，不新增云调用，不改写原始记录。核心会按实际页数提示并记录调用次数。识别结果（含原始 JSON 和自动补齐 / 历史修正快照）落库在 `ocr_results` 表，与更新通道无关。Windows 核心以不创建控制台窗口的方式启动组件，避免批量识别逐张闪出终端黑框。
- 核心下载点击后立即显示「连接」，收到数据且已知文件总大小时显示实际百分比；总大小未知时显示已下载大小。顶栏和更新弹窗共用串行轮询，同步更新百分比、阶段和按钮，关闭后再打开弹窗也会恢复当前进度。复用已有完整包时直接显示「校验」，通过后进入「准备」。完成后原位显示「重启更新」，无需重新联网检查。组件安装过程仍在设置弹窗显示，完成后立即刷新状态。
- 软件内始终提供 GitHub Releases 手动下载入口；更新服务不可用时仍可访问。
- 高级数据维护可清理拖拽中转文件与旧更新包，但会保留业务数据、导出文件、组件和待安装更新包。
- 客户端不保存腾讯云密钥，只做 HTTPS 下载和 SHA256 完整性校验。
- macOS 上如果应用内 Python/OpenSSL 不能验证系统已信任的证书链，会用系统 `curl` 重试读取清单和下载文件；不会关闭证书校验。文件下载按接收的字节持续回报进度，失败时保留错误信息，不会报为已完成。

## 发布自动化

团队适配资源、迁移和成品核对要求见下节。用户安装的方案、包资源、修订和导出任务位于用户数据目录，核心升级不覆盖这些目录。

日常 CI 始终在 Ubuntu 和 Windows 上运行全量测试。Ubuntu 还执行前端类型检查和单元测试。各测试系统都构建离线前端，用 pytest-xdist 按文件分配给两个进程跑全量测试，包含适配包、示例、CLI 和打印测试。

`scripts/ci_targets.py` 比较一次推送前后的文件，或比较 PR 分支与目标分支共同祖先以来的文件。重命名同时检查新旧路径，多类改动合并执行对应任务。

- 只改文档、普通界面、前端单测或已列出的 Windows 专用文件时，只跑常规两平台测试。
- 改 macOS 专用文件时加跑 macOS 全量测试。改 Linux 打包或 Linux 查验实现时加跑 .deb 和 AppImage 打包及三个 Ubuntu 版本的安装验证。
- 改启动、桥接、共用后端、依赖、工作流或其他未列出的路径时全跑。没有可比较的文件或 Git 比较失败时也全跑。

在 GitHub Actions 选择「CI」→「Run workflow」可对所选分支手动跑全部检查，不发布版本。手动和自动 CI 分开排队，同类 CI 和文档构建会自动取消同一来源分支的旧任务。发布流程独立运行三平台全量测试和 Linux 打包、安装验证，不按文件筛选，也不自动取消。

核心 `--self-test` 检查前端入口、非空的前端脚本、适配包 Schema、共享 context Schema 和两个内置包是否可加载，并现场生成一个虚构二维码、经 PNG 和 JPEG 往返识别，确认二维码识别库能加载。该检查确认资源能读取，不会执行办公软件界面检查。CI 和发布测试配置运行旧 IPC 转换、新 IPC、内置包、示例和适配 CLI 测试，并安装 `requirements-print.txt`，使打印用例具备真实依赖。真实 Windows / macOS 发布包和办公软件验收需要另行执行并记录。

打印组件 `--self-test` 在临时目录通过正式 IPC v2 实际渲染一份中文／金额 DOCX，以及一份包含样例发票 PDF、图片和编号的材料 PDF。它核对 DOCX 文本及金额和材料 PDF 的两页结果，然后清理临时目录。成功结果包含 `smoke_outputs: ["docx", "pdf_bundle"]`；依赖实际加载或渲染失败时报告 `COMPONENT_SELF_TEST_FAILED`，退出码为 1。能找到依赖模块但无法加载其运行库的情况也会被此流程发现。

自检通过时输出 `smoke_outputs: ["docx", "pdf_bundle"]`，发布成品的自检配置也会执行它。实际渲染自检不能代替原生 Word／WPS、字体回退、长表分页或平台界面的检查。

- 推送 `v*.*.*` tag 后，GitHub Actions 自动测试、构建 macOS DMG 与 Windows 安装器、生成更新清单、上传 COS，并发布带安装包的 GitHub Release。
- Windows / macOS 核心、打印组件和 OCR 组件打包后执行 `--self-test`，确认最终成品中的代码、资源与依赖可加载；自检失败会中止发布。
- Windows 核心在生成安装器前通过 PowerShell 启动成品并等待退出，显式检查进程退出码。配置存在不等于对应成品已经运行成功，结果须随实际构建记录。
- macOS 核心包构建后只剥离实际存在的依赖库 Mach-O 符号（`*.so` / `*.dylib` / 名为 `Python` 的解释器），保留主可执行文件末尾的 PyInstaller 内嵌归档，再以 ad-hoc 签名重签；没有匹配文件时跳过，不中断发布。DMG 使用 ULMO（LZMA）压缩。打印组件在 PyInstaller 收集阶段剥离符号，由 `--self-test` 兜底校验。
- Release 说明和客户端 What’s changed 都从 `CHANGELOG.md` 最新一节生成；`scripts/set_version.py` 同时把该节嵌入核心程序，更新完成弹窗优先使用检查缓存、缓存缺失或过期时回退到安装包内说明，确保一键更新和手动安装都能显示，避免多处手工维护后内容不一致。
- 文档站的更新日志页在构建时读取同一个 `CHANGELOG.md`，所以版本标题必须写成 `## 2026-10-08 · v0.1.39`、`## 2026-09-14`（没有版本号的日期记录）或 `## Unreleased`，小节标题用 `### Added`、`### Changed`、`### Fixed`，条目写成单行 `- ` 列表；标题写成其他形式会让文档站构建失败。`Unreleased` 一节在改成带版本号的标题之前不会出现在站点上。条目的第一句会在页面里作为要点单独突出，所以第一句要能独立说明改了什么。
- 更新弹窗（发现新版本、更新完成）只列最新一节的前 6 条，下方的「查看完整更新日志」打开 `https://tidoc.bitfsae.com/update/changelog.html#v<版本号>`，页面会展开对应版本；测试版链接不带锚点。
- Windows 核心首次安装仍使用 Inno Setup 的按用户安装器；安装到用户目录，不要求管理员权限，并提供开始菜单、可选桌面快捷方式和卸载入口。发布任务同时把 `dist/tidoc` 打成带单一 `tidoc/` 根目录的一键更新 ZIP。macOS 同时用 `ditto` 生成保留应用包元数据的 `tidoc.app/` 更新 ZIP。
- 平台图标集中在 `icon/`：`source/icon-master.png` 是完整方形母版；Windows 使用 `windows/icon-rounded.png` 和多尺寸 `windows/icon.ico`，透明圆角由素材提供；macOS 使用不手工裁圆角的 `macos/icon-1024.png` 和 `macos/icon.icns`，交给系统裁切。`scripts/generate_brand_assets.py` 可从方形源图重建这些文件及 Web 用 PNG。

## 团队适配资源与迁移

核心资源根必须包含 `schemas/team-adapter/1/`、`tidoc/builtin_adapters/` 和 `tidoc_print/context_fields.json`。共享目录通过轻量 `tidoc_print.context` 读取，因此核心不能排除整个 `tidoc_print` 包。Word 和 PDF 的渲染重依赖仍属于可选组件。

旧独立校验调用的兼容名称及税号常量也读取同一 BITFSAE 内置 `scheme.json`，不能因移除代码中的字面量而省略该资源。应用业务路径继续使用显式条目修订上下文。

独立打印组件必须包含 `tidoc_print/context_fields.json`、`schemas/team-adapter/1/context.schema.json`、`tidoc_print/templates/`，以及旧 IPC v1 所需的 `tidoc/builtin_adapters/org.bitfsae.reimbursement/scheme.json`。核心与组件使用唯一的 context Schema，不维护独立副本定义。Windows / macOS 打印构建将这份源文件放入相同的 `schemas/team-adapter/1/` 资源路径。

核心的四类输出预检和打印组件的实际 IPC 均通过 `tidoc_print.context_validation` 加载唯一 context Schema，使用 `jsonschema` 检查完整上下文。打印依赖由 `requirements-print.txt` 安装；v1 转换后的 v2、源码和外部进程均在渲染前执行同一检查。IPC v2 的模板仍来自请求资源表。组件无需导入核心的 `adapters.registry`、数据库或 API，也无需打包其他适配包 Schema。

缺少 `jsonschema` 或 context Schema、Schema 损坏时，`--capabilities` 报告缺项并停用 DOCX 和 PDF 渲染能力，`--self-test` 返回失败；核心自检也检查 context Schema。frozen 运行不会借用相邻源码目录的资源。上下文校验错误只给 JSON Pointer 和约束，不回显账号、备注等资料。

共享 Schema 的 `$defs`、闭合选项和齐备属性由核心与打印组件使用同一源文件，无需在发布脚本中维护第二份定义。两者自检覆盖该资源；每次发布仍需核对对应构建中的 Windows 和 macOS 成品自检结果。

数据库升级前使用 SQLite 备份接口保存一致性副本。当前版本为 v15：v13 增加销售方税号和本地解析证据，v14 增加条目交接基线，v15 增加共享区条目关联；v12 的报账方案迁移仍按原流程执行。旧条目的解析证据在重新识别后补齐，不根据已有字段编造票面数据。同一次启动里已经保存过升级前备份时，初始化报账方案不再重复保存第二份；没有任何用户数据的全新安装不保存备份。备份超过 2 份时，设置的“数据位置”提供“清理旧备份”（保留最近 2 份，需确认，不会自动删除）。旧抬头、材料要求、输出偏好和完整或部分收款资料迁入“原有报账方案”。显式空值保留，收款资料按原对象迁移。旧库配置和前端偏好尚未补齐时，先完成迁移确认再创建或打印条目。新代码拒绝写入高于当前版本的数据库。

数据迁移和备份应包含 `adapters/`、`export_jobs/`、附件、数据库及原交付文件。回退到旧程序前，恢复迁移前备份到独立位置，并保留升级后的数据供人工迁回。直接用旧程序打开 v15 数据库不属于受支持的回退方式。

发布前分别在 Windows 和 macOS 成品上执行核心与组件 `--self-test`，再检查空目录首次选择、旧库迁移、组件安装与修复、四类导出、取消、历史重新生成和数据目录迁移。源码测试、模拟 frozen 资源定位和成功构建都不能替代这些检查。Word、WPS 或 LibreOffice 的中文字体、长表分页和实际打印版式需记录办公软件及平台版本。

新增资源参数已写入工作流，不等于对应平台成品通过验收。

## 文件关联

- Windows 安装器把 `.tidoc` 扩展名注册为「Tidoc 绑定包」（按用户写入 `Software\Classes`）：资源管理器直接从已嵌入多尺寸 ICO 的 `tidoc.exe` 取文件图标，不依赖会被原位更新替换的独立图标文件。双击调用 `tidoc.exe "<文件>"` 进入导入预览；Tidoc 已运行时，第二个进程只把路径转交给已有窗口并退出。已有安装在首次启动新版本时会把旧的 `tidoc-file.ico` 注册值迁移到主程序并通知资源管理器刷新关联。卸载时自动删除关联键。macOS 构建把 `tidoc-file.icns` 放进应用资源、注册 `com.bitfsae.tidoc.bindle` 文档类型，并在修改后重新签名应用包；文件事件交给 Cocoa 应用委托处理，不启用 PyInstaller 的 `--argv-emulation`，以免启动器提前消费首次打开事件。单实例锁使用系统运行目录，不放在可迁移的数据根内，避免迁移数据时失效。

macOS 发布验收需分别检查：退出 Tidoc 后双击绑定包、软件已运行时再打开另一份、窗口最小化时打开，以及填写弹窗期间打开。应显示或排队等待导入预览，不出现系统的格式不支持提示；中文和带空格的路径也要检查。核心 `--self-test` 不覆盖 Finder 文件事件。
