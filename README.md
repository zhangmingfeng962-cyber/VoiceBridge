# VoiceBridge 0.15.0 · 游戏连麦与音乐房间

[官网](https://voicebridge-room.cn/) · [下载 Windows 安装版](https://github.com/zhangmingfeng962-cyber/VoiceBridge/releases/download/v0.15.0/VoiceBridgeSetup.exe) · [GitHub Release](https://github.com/zhangmingfeng962-cyber/VoiceBridge/releases/tag/v0.15.0)

[测试网站](https://preview.voicebridge-room.cn/) · [测试与发布顺序](docs/PREVIEW-0.15.0.md)

安装版包含国内服务器地址，登录即可建房。已安装的用户可在软件内检查更新。

## 使用

1. 下载安装版，按提示为当前 Windows 用户安装。无需额外安装 .NET 或虚拟声卡。
2. 首次验证邮箱并设置密码、昵称和头像，以后用邮箱与密码登录，默认记住登录状态 30 天。新密码最少 6 个字符，至少包含字母、数字、符号中的两类。创建房间并填写房间名。只有勾选“公开到房间大厅”才会对大厅访客开放；私密房间使用完整邀请加入。
3. 入房后自动开麦，网页首次使用时需要授权。一个账号在同一房间占一个席位。底部可关麦、切换自由发言/全局按键说话，调整麦克风与房间收听音量；成员卡片分别调节每人的人声与音乐。
4. 播放目标程序，在「我的音乐」选择音源后共享。支持应用音频的网页浏览器可以直接选择软件窗口。Windows 软件会列出可独立采集的程序。
5. 默认点击关闭窗口会收起到托盘并继续连麦，可在设置中改为直接退出。使用“退出房间”离开，或托盘“退出程序”结束运行。在软件或网页打开「房间画面」可开启摄像头、共享屏幕或观看其他成员。每位成员同时发送一路画面，房间支持多路摄像头和一路屏幕共享。关闭画面面板后，Windows 原生连麦继续运行。
6. 公开大厅可搜索、刷新和直接加入，房主管理入口支持改名、停止公开和移出成员。房主离开会转交管理权，活跃房间不限时，全员离开 30 分钟后回收。最多 4 房间、每房间 8 人。

## 更新与下载

安装版启动时、每 6 小时检查签名更新清单。点击更新可查看设置栏中的版本说明。在房间内只预约退房后更新，不下载、安装或重启连麦进程。离开房间后才准备更新。签名、包大小或 SHA-256 校验失败时保留当前版本。可用差分包时优先差分，否则回退完整包。官网的安装包链接直达 GitHub。软件内更新使用国内服务器的共享下载预算，会根据语音和视频负载调整速度。

安装文件位于 `%LOCALAPPDATA%\VoiceBridge.Desktop`，与旧版资料目录分开。音频偏好保存在 `%APPDATA%\VoiceBridge\preferences.json`；昵称与头像随账号保存。Windows 会话由当前用户 DPAPI 保护，网页会话使用安全 Cookie。旧客户端需更新后登录，原私密邀请仍可使用。

## 构建

- Windows 10/11 x64。程序独立音频捕获需要 Windows build 20348 或更新版本。较早的 Windows 10 可连麦和收听。网页支持共享其他标签页，也支持通过兼容浏览器的系统选择器共享指定软件的声音。
- 固定 SDK .NET 10.0.403，随包运行时 10.0.14；Node.js 22.23.3；Velopack CLI/NuGet 1.2.161。音频 NAudio 2.2.1、Concentus 2.2.2、RNNoise 0.2。
- `dotnet restore VoiceBridge.sln --locked-mode`，`dotnet test VoiceBridge.sln -c Release`。
- `cd relay` 后 `npm ci --ignore-scripts`、`npm test`。
- `pwsh scripts/Build-Installer.ps1` 构建安装版与更新包；`scripts/Package-Preview.ps1` 打包源码。
- RNNoise 原生 DLL 已随源码提供，重建及许可见 `third-party` 与 `scripts/Build-RNNoise.sh`。

## 服务器与隐私

服务沿用杭州 ECS、域名、HTTPS 与 TURN，运行说明见 `docs/DEPLOYMENT-0.13.0.md`。默认服务不是无限容量；房间是内存会话，维护重启后需要重新建房。公开列表不返回私密邀请、客户端控制或恢复凭据。公开房间入房材料由服务器发放，不能沿用私密邀请的隐私承诺。音频为有损 Opus 48 kHz；屏幕 1080p60 是设备与网络允许时的目标。

更新验证公钥可随源码公开。签名私钥仅放在受限发布环境，绝不能上传 GitHub、放进客户端或服务公开目录。没有 Windows 商业代码签名证书，更新清单签名不等于 Windows Authenticode 签名。

0.15.0 使用已验收的 0.15.0-beta.2 应用文件。自动测试覆盖画面缩放、音量反馈、程序音频隔离和 Windows 安装。[Beta 构建验证](https://github.com/zhangmingfeng962-cyber/VoiceBridge/actions/runs/46357870955) · [正式安装验证](https://github.com/zhangmingfeng962-cyber/VoiceBridge/actions/runs/46397737924)

网页同一标签页在 90 秒内刷新时，会自动恢复身份、关麦和音量；明确退出后不会自动返回。浏览器限制自动播放时，点击“恢复浏览器声音”继续收听。按键说话不会恢复按住状态，音乐和屏幕来源需要重新选择。
