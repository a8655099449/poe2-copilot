# Electron 桌面开发与预览

Electron 是项目的主要客户端。验证用户功能时使用桌面窗口和内置本机服务。右键物品的国服集市链接由客户端交给系统默认浏览器，官方登录会话留在该浏览器中。

## 日常开发

在仓库根目录执行 `pnpm dev:desktop`。首次使用需安装依赖，并已构建 daemon 所依赖的 workspace 包；如缺少依赖构建产物，可执行 `pnpm --filter @poe2-copilot/daemon^... build`。

- Daemon 使用 `127.0.0.1:18888`，构筑数据复用仓库 `data/builds`，PoB2 用户数据位于 `data/pob`。
- Electron 加载 `http://127.0.0.1:5173`；沿用 Vite 对 `/api` 和 `/ws` 的代理，修改 Web 组件即时 HMR，无须打包。
- Electron TypeScript 由 `tsc --watch` 监听，主进程 JS 变化后自动重启 Electron；开发态可按 `F12` 开关 DevTools、`Ctrl+R` 重载页面。
- 关闭开发窗口、托盘退出或在控制台按 `Ctrl+C` 会停止本次启动的进程。若端口已被占用，启动器报错，不会结束其他服务。
- Windows 窗口按钮位于工作区右上角，拖动工作区顶部空白处可移动窗口。安装版点击关闭会收起到托盘，最小化后可从任务栏恢复。

## Windows 安装包

在仓库根目录执行 `pnpm pack:desktop`。本机需先安装 workspace 依赖，准备 `vendor/pob2` 和 `vendor/luajit`。脚本编译应用、打包 x64 NSIS 安装包，再启动打包程序自检 Web、MCP 握手、PoB2 模拟和活动上报。

- 安装包位于 `apps/desktop/release/installers/PoE2-Copilot-Setup-<版本>-x64.exe`。
- Microsoft Store 商店包可执行 `pnpm pack:desktop:store`，生成未签名的 `apps/desktop/release/store/PoE2-Copilot-<版本>-x64.appx` 供上传 Partner Center（由微软审核后统一签名，无需商业代码签名证书）。
- 安装时确认适用账户即可开始，完成页面默认勾选启动 PoE2 Copilot。首次安装使用 Windows 的标准目录，升级会沿用相同账户范围下已登记的安装目录。
- `pnpm build:desktop` 同时生成便携版。若需要复用本机已经解压的对应版本 Electron，可执行 `pnpm pack:desktop --electron-dist <目录>`。
- 安装后启动应用，MCP Streamable HTTP 随本地守护服务开始监听，默认地址为 `http://127.0.0.1:18889/mcp`。默认端口被占用时，桌面端改用可用端口，实际地址显示在「设置 → 系统与接入」。已配置的 stdio 客户端仍可使用安装目录的 exe 加 `--mcp`。
- WorkBuddy 用户可在「设置 → 系统与接入」复制 WorkBuddy 配置，再去 WorkBuddy 的「自定义连接器 → 配置 MCP」粘贴并启用。连接后，PoE2 Copilot 会在同一设置页显示已连接客户端。其他使用 stdio 的客户端可选择「复制 stdio 配置」。
- 「复制 AI 接入说明」供直接粘贴到 AI 对话，首先提供本机 MCP 使用指南地址，再提供接入配置。客户端启动后在 `/docs/mcp-guide.md` 提供指南，默认地址为 `http://127.0.0.1:18889/docs/mcp-guide.md`。WorkBuddy 和 stdio 的配置按钮输出可直接导入的 JSON。

## Windows 发行签名

目前正式发包使用未签名安装包。恢复签名发行时可在 Windows 运行 `pnpm release:draft -RequireSignature`，或者单独执行 `pnpm pack:desktop --require-signature`。脚本用 Windows 验证发布者、嵌入式 Authenticode 签名和时间戳，自检通过后才为最终安装包计算 SHA-256。签名产物和对应的 `.exe.sha256` 文件位于 `apps/desktop/release/signed-installers/`。

本机可选以下一种签名方式，`POE2_SIGNING_PUBLISHER` 填证书发布者的完整通用名称（CN）。

- **Windows 证书存储**。将 `POE2_SIGNING_CERT_SHA1` 设为受 Windows 公共信任的代码签名证书的 40 位指纹。可访问的私钥和证书需在打包账号下可用。
- **Azure Artifact Signing**。登录 Azure CLI 后设置 `POE2_SIGNING_ENDPOINT`、`POE2_SIGNING_ACCOUNT` 和 `POE2_SIGNING_PROFILE`，分别填写区域 HTTPS 端点、Artifact Signing 账户和 Public Trust 证书配置文件。签名身份需拥有该配置文件的 **Artifact Signing Certificate Profile Signer** 角色。
- **Electron Builder 证书文件**。已有可用的受信任证书文件时，可通过其标准 `WIN_CSC_LINK` 和 `WIN_CSC_KEY_PASSWORD` 使用。证书文件和密码通过本机安全配置提供。

签名可以显示已验证的发布者并帮助积累 SmartScreen 信誉。新签名文件仍可能触发提示。 [微软 Artifact Signing 集成](https://learn.microsoft.com/en-us/azure/artifact-signing/how-to-signing-integrations) · [Microsoft SmartScreen 信誉说明](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)

## 公开发包与检查更新

发行仓库由桌面包清单的 `poe2ReleaseRepository` 指定，默认直接发布到当前开源仓库 `a8655099449/poe2-copilot`。GitHub Actions 工作流使用自带的 `GITHUB_TOKEN`（`permissions: contents: write`）直接创建发行草稿并上传附件，无需额外配置独立发行仓库或手动 `RELEASES_TOKEN`（如需跨仓库发布，仍可选择配置 `RELEASES_TOKEN` 覆盖）。

准备版本时更新 `apps/desktop/package.json` 中的 `version`，并写入 `docs/releases/<版本>.md`。工作流进入源码仓库的默认分支后，在 Actions 运行「打包 Windows 安装包并创建发行草稿」，或推送与版本一致的 `v<版本>` 源码标签。默认创建未签名正式版草稿。

本机也可在仓库根目录执行 `pnpm release:draft`，未签名预览版使用 `pnpm release:draft -UnsignedPreview`。本机需要 PowerShell 7.4 或更新版本和已有的 GitHub Git Credential Manager 登录，也可通过环境提供只允许写入发行仓库的 `RELEASES_TOKEN`。

两个入口均会打包并自检，将 NSIS 安装包、后台更新 ZIP、安装包校验文件和更新说明上传到 GitHub 草稿，再核对全部附件的大小与 SHA-256。更新说明会记录安装包和更新 ZIP 的 SHA-256，以及源码提交。工作流的 **Summary** 页面或本机命令输出会提供草稿地址。核对后在 GitHub 手动点击 **Publish release**，正式版发布时勾选 **Set as the latest release**。

上传中断后，可以在原打包工作区重新运行 `pnpm release:draft`。脚本会比对已有草稿的更新说明及产物 SHA-256，复用通过检查的安装包和更新 ZIP，补传未完成的附件。

安装版启动时查询最新正式版本，运行期间由主进程每 5 分钟检查一次，收起到托盘后也会继续检查。弹窗中的「跳过此版本」会保存该版本的选择，重启后自动检查仍会跳过。发现更高版本时会继续提示。设置中的「检查更新」直接刷新版本查询缓存，并可查看已跳过的版本。「稍后」只关闭本次运行中同一版本的自动提示。

弹窗显示版本号和更新说明，点「更新」可在客户端内下载并查看进度。点「后台下载」可关闭弹窗并继续使用工作台，在设置中仍可查看进度。下载完成后会校验文件大小和 GitHub 附件的 SHA-256。未签名客户端允许安装校验通过的未签名正式版，已签名客户端要求更新程序具备同发布者的有效签名和时间戳。更新准备好后，左侧「设置」上方出现「重启并更新」。便携版从发行页手动下载。

有 `PoE2-Copilot-Update-<版本>-x64.zip` 的版本会在后台校验并解包到用户数据目录的 `app-versions`。重启会直接启动准备好的新版，收到新版窗口启动确认后再记录生效版本。新版启动失败时恢复原客户端。客户端会保留当前和上一次运行的版本目录。现有客户首次升级到支持后台解包的版本时需要走一次 NSIS 安装包。之后的发行如果缺少 ZIP，客户端仍可使用 NSIS 安装包。

更新可跨版本安装。已开始的下载继续使用原版本，进度条显示实际下载的版本和实时速度。要切换到新发现的版本，可取消当前下载后选择「更新」。下载使用 Chromium 网络栈读取系统代理设置，连接中断时尝试从已写入的字节位置继续，服务器不支持续传时重新获取完整文件。

## 免安装预览目录

在仓库根目录执行 `pnpm pack:desktop:dir`，生成 `apps/desktop/release/win-unpacked/PoE2 Copilot.exe`，无需等待 NSIS 或 Portable EXE 压缩，可直接双击运行。依然需要本地已准备好的 LuaJIT 和 PoB2 vendor 资源。

应用代码归档为 `app.asar`。Web 构建产物和 LuaJIT、PoB2、Lua 桥接脚本通过 `extraResources` 放入安装包，使 LuaJIT 可以读取真实文件路径。正式桌面模式使用独立用户数据目录。

装备、珠宝和技能图标由 `apps/web/public/icons` 随 Web 构建产物打包。刷新图标索引后，在仓库根目录运行 `node scripts/vendor-poe2-icons.mjs` 下载新图，再构建客户端。
