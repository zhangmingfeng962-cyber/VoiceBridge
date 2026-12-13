# 0.13.0

- 邮箱验证注册、密码登录、30 天自动登录、找回密码与个人头像昵称。
- 同频桥图标、深色标题栏、白色开启／黑色关闭、减少动态效果支持。
- 内嵌 WebView2 屏幕面板、双击放大、画面内全屏、关闭行为设置。
- Worker 音频与连接管理、被动断线恢复、关麦状态保护。
- 精简安装资源与差分更新；详见 docs/RELEASE-NOTES-0.13.0.md。

# 0.12.0

- 原生独立连麦与设备恢复、网页状态修订检查、应用心跳确认、关闭收起托盘。
- 具名房间大厅、主动公开、短期入房票据、房主管理和受限软件加入入口。
- 软件与网页统一深色设计，成员与音乐优先，常驻音频控制。
- .NET 10 自包含安装版、签名更新清单、退房后预约更新、差分及完整回退。
- 独立下载进程、全局自适应预算、断点续传；复用较小图标加快网页加载。

# 0.11.0

活跃房间不限时、房主离开不散房、90 秒恢复、昵称保存、独立麦克风降噪、音乐与聊天优先布局、1080p/最高60帧目标、ICE 续期与双段中继预算。见 docs/CHANGES-0.11.0.md。

# 0.10.0 — 2026-10-28

- 公共网站迁移到杭州阿里云和已备案域名 voicebridge-room.cn，启用 HTTPS 与自动续期。
- 客户端内置公共地址，下载即可建房；新增网站首页、邀请入房和备案链接。
- 屏幕共享支持窗口/桌面、多人观看、暂停、切换、画质自适应和临时鉴权 TURN 中继。
- 中继采用实际出口总限速，避免按连接预留带宽使多人观看被提前拒绝。

# 0.10.0-preview.1

- 新增单人屏幕共享、多人观看、暂停恢复、来源更换和全屏/放大。
- 新增独立 WebRTC 视频、房间级占用与连接隔离、临时 TURN 凭据和带宽预算。
- 共享声音复用原有程序音乐通道，保留人声和音乐控制。
- 提供本机预览脚本、屏幕中继准备/启用脚本与发布验收说明；公共服务尚未切换。

# Changelog

## [0.18.0]

- 网页和 Windows 消息区支持表情、图片、GIF 及单个最多 25 MiB 的附件。图片随消息直接显示。
- 调整房间导航、顶部媒体控制和方形成员卡片，增加房间封面和默认头像。
- 网页在 Windows 接管后可继续聊天。新建房间时可释放当前账号未使用的预留。

## [0.17.0]

- 建房后自动入房。建房重试沿用原房间，并区分容量、限频和连接错误。
- 网页和 Windows 采用三栏房间布局，支持加密文字消息和断线补收。
- 短暂断线后恢复原席位、关麦和音量设置。Windows 设置可复制连接诊断。

## [0.16.1]

- 更新网页登录、退出登录、下载、入房和通用开关的样式。
- 房间总收听和成员人声收听与静音图标同步。
- 入房和退出登录显示等待状态，失败后可重试。

## [0.16.0]

- 修复从 Windows 软件打开的网页房间无法使用摄像头和屏幕共享的问题。
- 统一音乐来源选择，断网重连后刷新 Windows 程序音源接管入口。
- 画面开关移到声音栏，摄像头视频的左下角显示头像，右侧显示成员信息。
- 更新下载、入房和开关的样式和动效。

## [0.15.1]

- 修复 Windows 房间打开「自由发言」或「音乐来源」时可能闪退的问题。

## [0.15.0]

- 分开首页和房间大厅。更新网页登录、Windows 登录窗、选择器和音量反馈。
- 网页可直接打开对应的 Windows 房间，客户端接管原成员席位时保留网页的关麦选择。
- 成员摄像头预览加大。单击摄像头或共享屏幕可放大，再单击还原。
- 支持通过兼容浏览器共享单个软件窗口的应用音频。网站安装包使用 GitHub 下载链接。

## [0.14.0]

- 新增多人摄像头，与单路屏幕共享共用房间画面面板。
- 更新首页背景、标题、房间开关和音量滑块；修复 Windows 高缩放下的滚动和账号字段对比度。
- 同一账号在同一房间保留一个连接；修复网页首次开麦和快速调音量时的掉线。
- 新密码至少 6 个字符、两类字符；已有密码仍可使用。

## 0.9.1 — 2026-10-19

- Keep disabled Windows buttons dark and readable.
- Built-in domestic public room service; remove import UI, private profile reader and profile-generation script. Anonymous creation is opt-in on the server and rate/capacity limited.
- Edit your nickname inside the web room without rejoining.
- Local member join/leave tones follow listening volume and never enter the music stream directly.
- Open the microphone on room entry; first controller attachment preserves it, manual mute remains respected, replacement/closed controllers still mute.


## 0.9.0 — 2026-10-18

- Room-only Windows client and web control page; removes all legacy virtual-device/scenario/tray/startup/tunnel features from this version.
- Per-user microphone 0–400%, total room listening 0–200%, free talk/PTT with configurable key; independent per-member voice/music receive levels.
- Any member can share one application source using the companion; automatic WASAPI session discovery and web source switching. Browser-only participants can share another tab's audio.
- Independent 20 ms Opus voice/stereo music, 60–400 ms adaptive jitter target, bounded queues and late trimming.
- Native receive playback keeps companion-owned room audio outside browser process capture. Private per-device encrypted controls and explicit microphone permission lifecycle.
- Protocol 3 replaces 0.8; every participant and the relay must upgrade together. No claim of zero echo, lossless transport or fixed total latency.
