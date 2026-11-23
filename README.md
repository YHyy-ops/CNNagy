# Antigravity 2.0 简体中文汉化包（Antigravity-zh-CN）

适用于 **Google Antigravity 2.0 独立桌面客户端**（Electron 桌面端）的非破坏式简体中文汉化补丁与语言切换工具。

> **适用版本提示**：本项目针对的是 **Antigravity 2.0 独立桌面应用**（Windows 默认位于 `%LOCALAPPDATA%\Programs\antigravity`），**不适用于**基于 VS Code 内核的 **Antigravity IDE**。

---

## 核心特性

* **原生壳层 + 主界面全覆盖**：
  * 汉化 Electron 原生菜单栏、系统托盘菜单、右键上下文菜单、更新状态提示、弹窗对话框、WSL 配置与断线重连提示页。
  * 通过 `preload.js` 注入轻量 DOM 翻译引擎，实时汉化本地 Web UI 界面（侧边栏、设置页、按钮、表单占位符等）。
* **支持不重启实时中 / 英切换**（多入口适配 Windows / macOS / Linux）：
  1. **顶部悬浮切换胶囊**：主窗口右上角提供可拖拽的 `中 / EN` 按钮（左键切换语言，右键可导出未翻词条或隐藏按钮；适配 Windows 隐藏标题栏设计）。
  2. **系统托盘右键菜单**：Windows 右键托盘图标即可切换「简体中文 / English」、控制悬浮按钮显示或导出词条。
  3. **应用顶部菜单栏**：macOS / Linux 顶部菜单栏新增 `语言 (Language)` 菜单项。
  4. **快捷键**：`Alt + Shift + L`（避免与内置新建对话快捷键 `Ctrl + Shift + L` 冲突）。
* **安全、不干扰核心功能**：
  * **零修改 `language_server.exe`**：不动后端核心二进制与用户数据，不影响模型请求、智能体执行、终端、MCP、技能或登录态。
  * **防误翻保护**：自动跳过 `pre`、`code`、代码编辑器、输入框、终端和聊天正文内容；只安全修改文本节点的 `nodeValue` 与标签属性，不增删 DOM 节点，避免破坏 React 渲染。
  * **版本无关入口挂钩架构**：通过重定向 `package.json` 的入口至 `bootstrap.js` 并在运行时代理 Electron 的 `Menu`、`Tray`、`dialog` 及快捷键 API（而非硬编码修改 `main.js`/`menu.js`/`tray.js` 等源码），同时自动扫描定位 `preload.js`、软降级处理可选 HTML 辅助页。Antigravity 后续升级时，无需修改汉化脚本源码，直接重新运行安装即可自动适配。
  * **自动版本防错保护**：安装器会自动检测原版 `app.asar` 是否为官方新版本，防止升级后被旧备份覆盖回退。
* **零外部依赖离线编译**：内置纯 Node.js ASAR 编解码与 SHA-256 校验生成器，无需联网下载 `@electron/asar` 即可编译打包。
* **内置未翻译词条采集器**：可一键把当前界面尚未命中词库的英文 UI 控件文案导出成 JSON 模板，方便社区用户补充词条并提交 PR。

---

## 环境要求

* **Node.js >= 18.0.0**（仅编译和运行安装脚本时需要，安装完成后日常使用 Antigravity 不依赖 Node.js）
* 已安装 **Google Antigravity 2.0 桌面端**

---

## 安装与使用教程

### 方式一：Windows 一键安装（推荐）

1. **下载或克隆本仓库**到本地任意目录（例如 `D:\CNNagy`）：
   ```bash
   git clone https://github.com/YHyy-ops/CNNagy.git
   ```
   仓库主页：[https://github.com/YHyy-ops/CNNagy](https://github.com/YHyy-ops/CNNagy)
2. **完全退出 Antigravity**：
   * 关闭主窗口；
   * 检查 Windows 右下角系统托盘，确保没有残留的 Antigravity 图标（如有，右键选择退出）。
3. **双击运行 `安装汉化.bat`**：
   * 脚本会自动检测 `Antigravity.exe` 是否已退出；
   * 自动将官方原始 `app.asar` 备份为 `app.asar.bak`；
   * 自动从原版备份编译生成汉化版 `dist_out\app.asar` 并写入安装目录；
   * 自动重新启动 Antigravity。

### 方式二：命令行编译与安装（Windows / macOS / Linux）

在项目根目录打开终端：

```bash
# 1. 仅编译汉化包（不改动正在运行的程序，输出到 dist_out/app.asar）
npm run build

# 如果 Antigravity 安装在非默认路径，可手动指定原版 app.asar 路径：
node scripts/build.mjs --input "C:\你的路径\resources\app.asar" --output ".\dist_out\app.asar"
```

```bash
# 2. 安装汉化包（请先彻底退出 Antigravity）
npm run install-patch

# 安装到自定义目录并自动重启：
node scripts/install.mjs --resources "C:\你的路径\resources" --relaunch
```

---

## 怎么切换语言与使用附加功能

安装成功后，默认启用**简体中文**，语言偏好会保存在用户配置目录的 `i18n-config.json` 中（独立于官方设置，卸载还原也不污染数据）。

* **切换中 / 英文**：
  * 点击窗口右上角 **`中 / EN`** 小胶囊按钮；
  * 或右键系统托盘图标 -> **界面语言：简体中文（点击切换英文）**；
  * 或按快捷键 **`Alt + Shift + L`**；
  * 或在应用菜单栏选择 **`语言 (Language)`**。
* **隐藏 / 恢复右上角 `中 / EN` 胶囊按钮**：
  * 如果觉得右上角小按钮不需要，可在该按钮上**右键 -> 隐藏顶部语言切换按钮**，或者拖动它放到窗口顶部任意顺手的位置；
  * 隐藏后随时可通过**系统托盘右键菜单**或**应用菜单栏**重新勾选显示。

---

## 如何还原回英文原版

### Windows 一键还原

1. 完全退出 Antigravity（含系统托盘图标）。
2. 双击项目目录下的 **`还原英文.bat`**，脚本会自动用 `app.asar.bak` 还原为官方原版并启动。

### 命令行还原

```bash
npm run uninstall-patch
```

*(如果仅仅是临时想看英文对照，直接按 `Alt + Shift + L` 或点右上角 `中 / EN` 就能免重启秒切回英文，无需卸载。)*

---

## 如何补充词条 / 向社区提交翻译（欢迎 PR）

由于 Antigravity 2.0 主界面前端打包在 `language_server.exe` 内，且会随版本迭代新增界面文案，本项目内置了**未翻译词条采集功能**，欢迎大家一起完善词库：

1. 在 Antigravity 中点击菜单栏 **`语言 (Language)`**（或右键系统托盘图标 / 右键右上角 `中 / EN` 胶囊），根据需要选择以下两种采集方式之一：
   * **`导出未翻译词条...`**：导出你已经打开并浏览过的界面里尚未命中词库的 UI 文案（含长段设置说明及 Shadow DOM 内容）。
   * **`深度扫描前端脚本提取全部未译词条...`**：无需逐个点开子菜单，自动扫描当前界面加载的同源前端 JS 资源中的 React UI 文案并一次性汇总导出未翻译清单。
2. 若使用普通采集，建议导出前先把左侧边栏、设置页、弹窗、任务面板等常用界面点一遍；若使用深度扫描，直接点击即可自动扫描导出。
3. 导出后会得到一个 JSON 模板文件（例如 `antigravity-untranslated-ui.json`），格式如下：
   ```json
   {
     "New Feature Label": "",
     "Some Button Text": ""
   }
   ```
4. 填好中文翻译后，将词条合入以下对应词典文件并提交 Pull Request：
   * [`dict/ui-exact.json`](dict/ui-exact.json)：主界面精确词条（按键名精确或大小写无关匹配）
   * [`dict/ui-regex.json`](dict/ui-regex.json)：含动态数字或变量的正则模板（如 `3 agents running`）
   * [`dict/shell-zh-cn.json`](dict/shell-zh-cn.json)：Electron 原生菜单、托盘与对话框词条
5. 修改词典后，重新运行 `编译打包.bat` 或 `安装汉化.bat` 即可生效。

---

## 项目目录结构

```text
antigravity-zh-cn/
├── dict/
│   ├── ui-exact.json       # 主界面 Hub Web UI 精确词库
│   ├── ui-regex.json       # 主界面动态正则词库
│   └── shell-zh-cn.json    # Electron 菜单 / 托盘 / 对话框词库
├── src/
│   ├── asar-codec.mjs      # 零依赖纯 Node.js ASAR 读写与完整性元数据生成器
│   ├── bootstrap.js        # 版本无关入口引导器：运行时代理 Electron Menu/Tray/dialog/快捷键
│   ├── i18n-runtime.js     # 主进程语言状态管理、词典查找与实时切换控制器
│   └── dom-translator.js   # 内联至 preload.js 的沙盒兼容 DOM 翻译器与未翻词条采集器
├── scripts/
│   ├── build.mjs           # 自动识别入口与 preload、软补丁、语法检查并编译输出 dist_out/app.asar
│   ├── install.mjs         # 进程检查、自动识别新版原包并更新 app.asar.bak、写入安装
│   └── uninstall.mjs       # 从 app.asar.bak 恢复官方原版
├── 编译打包.bat            # Windows 一键编译
├── 安装汉化.bat            # Windows 一键安装并启动
├── 还原英文.bat            # Windows 一键还原
├── LICENSE                 # MIT 协议
└── README.md               # 说明文档
```

---

## 常见问题（FAQ）

**Q：Antigravity 官方自动更新后汉化没了怎么办？**
A：官方自动更新会覆盖替换 `resources\app.asar`，软件本身仍可正常使用（只是恢复成英文）。此时只需彻底退出 Antigravity，重新双击一遍 **`安装汉化.bat`** 即可——安装器会自动识别新版原版 `app.asar`、刷新 `app.asar.bak` 备份，并通过版本无关的 `bootstrap.js` 入口引导机制与 `preload.js` 自动定位重新完成编译安装，无需手动改代码（如新版本界面新增了少许英文文案，可再用内置「导出未翻译词条...」补充进 `dict/`）。

**Q：开源仓库里为什么没有直接放编译好的 `app.asar`？**
A：`app.asar` 包含 Google 官方的客户端代码与依赖，为遵守版权与开源规范，仓库（`.gitignore`）排除了 `dist_out/`、`*.asar` 和 `*.bak`。使用者只需本地执行一次 `编译打包.bat` 或 `安装汉化.bat`，即可在 1 秒内基于自己本地的官方客户端编译出完全匹配当前版本的汉化包。

**Q：为什么没有给 Antigravity 自动翻译代码块或 AI 的回复？**
A：为了避免破坏代码语义、路径和命令，DOM 翻译器会主动跳过代码块、输入框和对话正文。如果你想让 AI 智能体默认用中文回复，直接在 Antigravity 的「自定义配置 -> 规则」中写一条中文回复规则即可。

---

## 免责声明

本项目为社区开源的第三方本地化补丁工具，与 Google 官方无任何关联。本仓库仅包含汉化词库与补丁脚本源码（基于 MIT 协议开源），不包含任何原版客户端专有二进制或专有源码。使用前安装脚本会自动备份原文件，请按说明操作。
