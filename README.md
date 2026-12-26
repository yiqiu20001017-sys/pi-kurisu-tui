# pi-kurisu-tui

面向 macOS 的 Pi TUI 一键美化包：**牧瀬紅莉栖（Makise Kurisu）盲文首图** + **christina 暗紫红主题** + **Terminal.app 毛玻璃描述文件** + **右侧 Sidebar 工作台**。

> 参考并致敬 [pi-sakura-cyberdeck](https://github.com/beautifulrem/pi-sakura-cyberdeck)（已 fork 到 [yiqiu20001017-sys/pi-sakura-cyberdeck](https://github.com/yiqiu20001017-sys/pi-sakura-cyberdeck)）。本包是独立实现：首图、配色、macOS 描述文件均为原创，仅沿用「visual pack for Pi」的打包形态。

![pi-kurisu-tui 预览](assets/preview.png)

> 上图：macOS Terminal.app 开启 `Kurisu Frosted` 毛玻璃后的真实窗口——左上 Kurisu 盲文首图、christina 主题配色、右侧 Sidebar（当前为 Status 标签）。

## 包含内容

| 模块 | 位置 | 作用 |
|---|---|---|
| Kurisu 首图 | `extensions/kurisu-header.ts` | 48×12 盲文字符画，底栏 `────  ◈ LAB MEMBER 004 ◈  ────` |
| christina 主题 | `themes/christina.json` | 深紫黑底 `#121116` + 珊瑚色 `#E68A72` + 长春花蓝 `#A4A5FF` |
| 备用主题 | `themes/kurisu-cobalt.json` | 钴蓝配色（早期版本，按需 `/theme kurisu-cobalt` 切换） |
| 右侧 Sidebar | `sidebar/`（`@suemi994/pi-sidebar` 的 fork） | Sessions / Overview / Status / BTW 四标签，Sessions 为 WorkBuddy 风格工作台 |
| 毛玻璃 | `macos/apply-frosted.py`、`macos/Kurisu-Frosted.terminal` | 给 Terminal.app 安装半透明 + 背景模糊的窗口描述文件 |

## 安装

要求：macOS、Pi 1.11+、Node ≥ 22.19，终端为 **Terminal.app** 全屏模式（Sidebar 需窗口 ≥ 120 列）。

```sh
# 1. 安装 Pi 包（含扩展 + 主题，自动装依赖 @narumitw/pi-tui-kit）
pi install git:github.com/yiqiu20001017-sys/pi-kurisu-tui

# 2. 启用主题（写入 ~/.pi/agent/settings.json 的 "theme": "christina"）
pi        # 启动后输入 /theme，选择 christina

# 3. 安装毛玻璃描述文件（macOS Terminal.app）
git clone https://github.com/yiqiu20001017-sys/pi-kurisu-tui /tmp/pi-kurisu-tui
python3 /tmp/pi-kurisu-tui/macos/apply-frosted.py
# 然后完全退出 Terminal（Cmd+Q，所有窗口）再重新打开
```

> **避免重复安装**：本包已自带 Sidebar 和首图扩展。若你之前装过 `npm:@suemi994/pi-sidebar`，或把 `kurisu-header.ts` 手动放在 `~/.pi/agent/extensions/`，请先移除
> （`pi remove npm:@suemi994/pi-sidebar` 并删除 `~/.pi/agent/extensions/kurisu-header.ts`），否则侧边栏/头部会重复注册。

## 毛玻璃：Terminal.app 描述文件

「毛玻璃」不是 Pi 自身的功能，而是 macOS Terminal 的窗口描述文件（`BackgroundBlur` + 带 alpha 的背景色）实现的。`macos/apply-frosted.py` 会把名为 **Kurisu Frosted** 的描述文件合并进 Terminal 偏好设置，并把默认/启动描述文件指到它：

```sh
python3 macos/apply-frosted.py                # 默认 alpha 0.72、blur 1.0，并设为默认描述文件
python3 macos/apply-frosted.py --alpha 0.62   # 更通透
python3 macos/apply-frosted.py --no-default   # 只新增描述文件，不改默认
python3 macos/apply-frosted.py --unset-default  # 把默认描述文件改回 Basic
```

- 背景色使用 `#1E1826`，与 christina 主题的紫黑底同色系，alpha 0.72、前/后台均开启 blur 1.0。
- 脚本改动前会把 Terminal 偏好备份到 `~/Library/Application Support/pi-kurisu-tui/terminal-backup-<时间>.plist`。
- 运行后必须在 Terminal 里 **Cmd+Q 完全退出**（并关闭所有窗口）再重开，新描述文件才会生效；当前已打开的窗口可在 `终端 → 设置 → 描述文件` 里手动选 `Kurisu Frosted`。
- 手动方式：双击 `macos/Kurisu-Frosted.terminal` 按提示导入，再 `defaults write com.apple.Terminal 'Default Window Settings' -string 'Kurisu Frosted'`。
- 仅适用于 Terminal.app；iTerm2 / Ghostty / kitty 用户请自行开启各自的 transparency + blur，Pi 端主题不受影响。

## Kurisu 首图

![Kurisu 首图特写](assets/header.png)

`extensions/kurisu-header.ts` 通过 `ctx.ui.setHeader` 渲染自己的 header：

- 64×16 的原始盲文字符画按面积加权平均缩到 48×12，阈值 0.42，左对齐并留 2 列内边距；
- 眼睛、领带、边框等区域用主题 token 着色（`eyes` / `accent` / `hairLight` …），切主题时自动跟随；
- 底栏为 `────  ◈ LAB MEMBER 004 ◈  ────`（窄于 50 列时退化为纯标题行）；
- 与 Pi 默认行为一致：header 随对话内容滚动，不置顶。

（早先用过置顶版 header 的 workaround，后来明确不再需要，故不包含在本包内；header 保持 Pi 默认的随文档滚动。）

## christina 主题

`themes/christina.json` 是整套「牧瀬紅莉栖」配色的主主题：

- 底色 `#121116` / 表面 `#1D1B22` / 抬升 `#39313E`（紫黑系，不是纯黑）
- 主色（珊瑚红发色）`#E68A72`，高光 `#F6AD87`，暗部 `#B85D51`
- 眼睛（蓝紫）`#A4A5FF`，高亮 `#C0CEFF`
- 点缀：琥珀 `#FFB457`、薄荷 `#89D7B2`、危险 `#FF697B`

切换：Pi 内 `/theme` → `christina`（备选 `kurisu-cobalt`）。

## 右侧 Sidebar 工作台

`sidebar/` 是 `@suemi994/pi-sidebar@0.3.0` 的修改版 fork（MIT，详见 `sidebar/FORK-NOTES.md`）：

- 全屏模式下窗口 ≥ 120 列自动出现；`/sidebar` 隐藏/恢复，`/sidebar tabs` 聚焦侧栏；
- 标签顺序：**Sessions / Overview / Status / BTW**；
- **Sessions**（默认标签）为工作台：`ACTIVE` 显示当前会话 + 其他存活会话；`PROJECTS` 列出历史项目目录，鼠标点击项目即在同面板展开该目录的会话；点击会话即可恢复，支持 ☆ 置顶、✎ 改名、× 删除；
- **Overview**：上下文与 tool view；**Status**：todo/子代理/插件状态；**BTW**：可恢复的 `/btw` 旁支会话。

## 仓库结构

```
pi-kurisu-tui/
├── package.json            # Pi 包清单（extensions / themes / 依赖）
├── extensions/
│   └── kurisu-header.ts    # Kurisu 盲文首图
├── assets/
│   ├── preview.png         # 全窗口预览（毛玻璃 + 主题 + Sidebar）
│   └── header.png          # 首图特写
├── themes/
│   ├── christina.json      # 主主题
│   └── kurisu-cobalt.json  # 备用主题
├── sidebar/                # @suemi994/pi-sidebar fork（src + vendor）
├── macos/
│   ├── apply-frosted.py    # 安装 Kurisu Frosted 描述文件
│   └── Kurisu-Frosted.terminal
├── licenses/               # 第三方许可证副本
├── LICENSE / NOTICE
└── CHANGELOG.md
```

## 卸载

```sh
pi remove git:github.com/yiqiu20001017-sys/pi-kurisu-tui
```

Terminal 描述文件可在 `终端 → 设置 → 描述文件` 中删除 `Kurisu Frosted`，或运行 `python3 macos/apply-frosted.py --unset-default` 恢复默认。

## 致谢与许可

- 本包原创部分：MIT © 2026 yiqiu20001017-sys（`LICENSE`）
- `sidebar/`：fork 自 [`@suemi994/pi-sidebar`](https://www.npmjs.com/package/@suemi994/pi-sidebar) 0.3.0（MIT）；其 `vendor/ui` 来自 `pi-ui-extension` 1.20.5（MIT © 1993yihuan），`vendor/btw` 来自 `@narumitw/pi-btw` 0.63.8（MIT © narumiruna）
- 参考项目：[`pi-sakura-cyberdeck`](https://github.com/beautifulrem/pi-sakura-cyberdeck)（MIT © beautifulrem），fork 见 [yiqiu20001017-sys/pi-sakura-cyberdeck](https://github.com/yiqiu20001017-sys/pi-sakura-cyberdeck)
- 第三方许可证副本见 `licenses/`，完整声明见 `NOTICE`。

---

## English (short)

A macOS-focused visual pack for Pi: the Makise Kurisu braille header, the
`christina` plum-and-coral theme (plus `kurisu-cobalt` as an alternate), a
right-hand sidebar workbench forked from `@suemi994/pi-sidebar`, and a script
that installs a frosted-glass Terminal.app profile.

```sh
pi install git:github.com/yiqiu20001017-sys/pi-kurisu-tui
python3 macos/apply-frosted.py   # then Cmd+Q Terminal and reopen
```

MIT licensed; third-party attributions in `NOTICE` and `licenses/`.
