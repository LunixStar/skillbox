##v1.0 demo已发现的问题：
1.大量按钮UI出现显示问题，鼠标未悬停在按钮上方时，部分按钮直接“隐身”，轮廓与文字都直接变成背景色，用户不知道按钮在哪里
2.能够识别的agent和CLI实在太少，workbuddy、devecocode等agent完全无法识别，完全无法像skills-manager那样识别六七十种agent
3.点击“打开本地库”等按钮时，无法正确弹出文件资源管理器，严重业务逻辑失误
4.“工具”页面内各agent无图标，视觉上不舒服
5.当前体检的三个情况均为误报，需要根据本机实际情况排查问题原因
6.“技能库”页面技能条目的加载动画有误，只为卡片排列制作了动画，条目视图未制作动画，且从条目视图切换为卡片排列无动画
7.为了保证视觉的统一性，每一页都应当具有和“体检”页一样的1动画加载效果
8.左下角的“打开中央库”与设置中的打开中央库功能冗余，可以考虑删去左下角按钮

---

## 修复记录（v1.1，2026-11）

| # | 问题 | 根因 | 修复 | 状态 |
|---|------|------|------|------|
| 1 | 按钮悬停前“隐身” | `tailwind.config.cjs` 主题色误写为 `primary: {...}`，`DEFAULT` 缺失，`bg-primary`/`text-primary` 等全部失效 | `DEFAULT:` 恢复 | ✅ |
| 2 | 可识别 agent 太少（19 个） | v1.0 声明表仅 19 项，且 6 项路径为待复核猜测 | 以 skills-manager（MIT）56 代理表为基准扩至 56 个（CLI 31 / IDE 8 / 插件 8 / TUI 3 / 桌面助手 6）+ 本机实证 DevEco Code 双根；`.config/` 前缀双候选展开（字面 `~/.config` + 平台配置根）；重叠 6 工具改用 SM 实证路径。详见 `docs/adapters.md` | ✅ |
| 3 | “打开本地库”无法弹出资源管理器 | Windows 下 shell `open` 命令走不通 | 引入 `tauri-plugin-opener`（`open_path` / `open_url`） | ✅ |
| 4 | 工具页无图标 | v1.0 无图标资源 | 打包 46 个品牌图标（来自 skills-manager，`frontend/public/agent-icons/`）+ `ToolIcon` 组件（缺失时 hue 字母回退），工具页已检测/未检测两行均接入 | ✅ |
| 5 | 体检三项均误报 | `inspect_disk` 把点目录（`.git` 等）与无 SKILL.md 的目录当 skill 统计；reconcile 把未纳管真实 skill 目录判为 Warning | doctor 跳过点目录与无 SKILL.md 目录；reconcile 降为 Info | ✅ |
| 6 | 技能库条目视图无动画 | 三视图分支缺 key / 动画类 | 视图分支补 `view-grid` / `view-vlist` / `view-list` key 与对应动画 | ✅ |
| 7 | 各页缺少与体检页一致的入场动画 | 仅 DoctorPage / LibraryPage 有 `sb-fade-up` 阶梯动画 | Overview / Tools / Toolbox / Settings / SkillDetail 五页补齐 `sb-card sb-fade-up` + `--sb-i` 阶梯延迟 | ✅ |
| 8 | 左下角“打开中央库”与设置冗余 | 历史遗留 | 删除侧栏底部按钮 | ✅ |

---

## v1.1体验反馈
1.“工具”页内DevEco Code、WorkBuddy、Zcode、DeepSeek Harness、MiniMax Code、Zed、Gitlab Duo、EasyClaw、QClaw、AutoClaw等均无SVG图像，而Trae CN的图标也不是官方最新的LOGO
2.“技能库”页面的一键部署到其他模型的功能的交互逻辑太差，且ui超出卡片范围，需要更舒适有效的交互逻辑
3.应当将窗口上边的“最小化、全屏/退出全屏、关闭”栏目融入整个画面的渲染，去边框化

---

## 修复记录（v1.2，2026-11）

| # | 问题 | 根因 | 修复 | 状态 |
|---|------|------|------|------|
| 1 | 10 工具无图标；Trae 图标非官方最新 | 上游 skills-manager 旧 tag 仅 49 图标；trae.svg 过时 | **改从 SM 最新版 1.43.3 取官方图标**：workbuddy.png、zcode.svg、gitlab_duo.svg、deepseek_harness.svg、minimax_code.png（覆盖自制稿）+ zed（simple-icons `#084CCF`）；trae.svg 换官方最新 Logo（simple-icons，`#32F08C`）；devecocode 用华为 DevEco 官方品牌标志（本机 `devecostudio.svg`）；QClaw / EasyClaw / AutoClaw（OpenClaw 生态衍生，无独立 Logo）经 ALIASES 沿用供应商 OpenClaw 品牌图标（用户确认）。**56 工具全部有品牌图标，字母回退清零** | ✅ |
| 2 | 一键部署交互差、chip 墙溢出卡片 | v1.1 卡片内为每个可部署工具渲染 2 字符 chip（7+ 枚溢出 240px 卡片，“Cl/Co”语义模糊，部署与撤销混点） | 卡片改为「已部署工具品牌图标摘要（≤4 枚 + n）+『部署到…』按钮」；点击弹出固定定位轻量 Popover（`DeployPopover`）：列出全部可部署工具（图标 + 名称 + 形态短标，已部署高亮），点击未部署项立即部署（toast，面板实时翻转状态、不关闭），点击已部署项走撤销确认弹窗；只读来源仅可撤销；卡片/列表两视图一致接入；移除 chip 墙与「取消部署（n）」按钮（撤销统一收敛到面板） | ✅ |
| 3 | 窗口原生标题栏未融入画面 | `tauri.conf.json` 未设 `decorations` | `decorations: false` + 自绘 `TitleBar`（VSCode 式整条 `data-tauri-drag-region`：拖动 / 双击最大化 / 贴边 Snap；右侧最小化·最大化/还原·关闭，关闭悬停红 `#e81123`；应用名与副标题自侧栏头部上移）；capabilities 增补 `core:window:allow-minimize/toggle-maximize/close/start-dragging/is-maximized` | ✅ |

---

# 零记忆复审（2026-11-20）

> 以未参与开发的审查者视角重新通读 docs/ 与 crates/，实测核查关键声明，调研市面相似产品，给出改进与新增建议。本节为评审意见，不构成已排期任务。

## A. 项目重新分析

### A.1 项目定位（一句话）

SkillBox 是一个 Tauri 2 + Rust 桌面应用：把散落在 56 个 AI 编码工具目录里的 Skill（`SKILL.md` 目录包）收敛为「一份正本（`~/.skillbox/skills/`）+ N 处链接」，配 GUI 管理安装、部署、更新、体检、安全扫描与上下文成本。

### A.2 实测核查结果（零记忆验证，非转述文档）

| 核查项 | 方法 | 结果 |
|---|---|---|
| 架构分层 | 读 `crates/` 七 crate 结构 + `ipc/src/lib.rs` 命令清单 | ✅ app→ipc→engine→adapters→domain 单向；核心五 crate 无 `tauri::`；IPC 恰 32 命令（=§8 上限，**已满**） |
| 性能 | PERFORMANCE.md 实测表 | ✅ 冷启动 228ms / RSS 28.9MB / exe 8.06MB / 扫描 5000 目录 124ms，全部远优于预算 |
| 测试 | PROGRESS 自检记录 | ✅ 212 tests / 0 failed（engine 155） |
| UI 完成度 | 页面行数扫描 | Library 549 / SkillDetail 528 / Doctor 334 / Toolbox 287 行，七个页面全部实装，无占位页 |
| 图标 | v1.2 验证记录 | ✅ 56/56 品牌图标，字母回退 0 |

### A.3 优势（市场稀缺，应保留并放大）

1. **形态化 adapter 表**（CLI/IDE/插件/TUI/桌面助手五形态分组）——同类产品独有；
2. **安全体检引擎**（8 条纯静态规则 + 结构性零执行证明 + 风险徽章）——skills-manager 无此能力，skills.sh 的 audits 是平台侧报告而非本地引擎；
3. **上下文成本面板**（token 估算 + description 触发冲突 Jaccard 检测 + 一键停用）——同类独有，切中「skill 装太多拖垮 agent」真实痛点；
4. **磁盘即真相**（reconcile/doctor/fix 七类差异 + dry-run 全覆盖 + 两级删除语义 + trash 暂存）——安全纪律严于 skills-manager；
5. 极致性能与体积（8MB exe / 29MB RSS vs SM 同为 Tauri 但含同步引擎更重）。

### A.4 发现的问题

**新发现（此前文档未记录）：**

| # | 问题 | 证据 | 严重度 |
|---|---|---|---|
| N1 | **§2.4 插件位点未兑现**：TASKBOOK 硬约束要求 engine 定义 `SkillSourceProvider` / `WorkspaceProvider` 两个空 trait + 注册表，全代码库 grep 为 0 命中——为 v2 市场接入预留的口子**实际不存在** | `grep SkillSourceProvider\|WorkspaceProvider crates/**/*.rs` → 空 | 中（契约违背，无运行时影响） |
| N2 | **project_skills_dir 声明零消费**：adapter 表 20+ 工具声明了项目级技能路径，`resolve.rs:262` 实现了 `resolve_project_skills_dir()`，但 engine/IPC/UI 无任何调用点——「项目级技能」整个使用面缺失，而 skills-manager 有完整 Project Workspaces。真实世界约一半 skill 使用发生在项目级（`.claude/skills`、`.opencode/skills` 等） | `grep resolve_project_skills_dir engine/` → 空 | 高（功能面缺口） |
| N3 | **IPC 命令面已满（32/32）**：任何新增功能（标签写入、预设、项目级扫描）都被上限卡死，需先修订 TASKBOOK 约束才能演进 | `ipc/src/lib.rs:14` 命令清单 | 中（演进瓶颈） |

**已知欠账（PROGRESS 备案但值得提升优先级）：**

| # | 欠账 | 现状 | 影响 |
|---|---|---|---|
| K1 | `system_logs_export` 为占位命令 | `ipc/src/system.rs:34` 返回「尚未实现：日志导出（Phase 4）」 | 唯一未兑现的 IPC 承诺 |
| K2 | 回收站无恢复 UI | `trash_list`/`trash_restore` IPC 已有，前端无界面 | 「删除可恢复」承诺只能靠手动进 `~/.skillbox/trash/` 兑现 |
| K3 | 缓存管理无 UI | `cache_inspect`/`cache_clear` IPC 已有，前端无入口 | 设置项形同虚设 |
| K4 | 标签无写入路径 | `skill_tags` 表 + 标签过滤弹层存在，但无任何写入口 | 过滤器永久诚实空态 |
| K5 | 安全体检结果不持久 | `AppState.security_cache` 为内存 Mutex<HashMap>，重启即空 | 每次重启需重新「全部体检」 |
| K6 | dev 页面静态打进 release bundle | IS_DEV 守卫但未 tree-shake | 白增体积数十 KB |

## B. 市场相似产品调研

### B.1 skills-manager（github.com/xingkongliang/skills-manager，MIT，本项目 56 工具表的上游基准）

同类最直接的竞品，同为 Tauri 2 + React 19 + Rust + SQLite。当前版本（1.43.x）提供：

- **统一技能库**：Git 仓库 / 本地目录 / zip/.skill 压缩包 / **skills.sh 市场一键安装**；
- **预设（Presets）**：技能编组为命名预设，任意工作区点击预设药丸即批量启停——其易用性王牌；
- **三级工作区**：全局工作区（按 agent 分页，含非 SM 安装的技能）/ **项目工作区**（项目级技能目录管理与双向同步）/ 关联工作区（任意目录挂为技能根）；
- **agent 可自管理**：内置 `manage-skills` skill + 随应用发布 CLI 至 `~/.skills-manager/bin/`，Claude Code/Codex 等 agent 可驱动 SM 安装/部署/汇报——**其当前头牌特性**；
- **备份与多设备同步**：GitHub 设备流一键登录私有备份仓库，skill 级智能合并（重命名+编辑可合并），冲突不阻塞（keep mine / use remote / keep both），快照可恢复；
- **技能对比**：应用内对比本地内容与上游版本；
- 批量操作、标签（含 Untagged 筛选）、更新跟踪、活动日志 + 导出 zip、主题/字号/语言/代理/agent 排序等丰富设置、**应用内更新**（通知+点击安装）、自定义工具、macOS 公证签名、CLI 独立二进制（mac/win/linux）。

### B.2 skills.sh（Vercel 运营的开放技能目录，事实上的分发标准）

- `npx skills add <owner/repo>` 一条命令安装，覆盖 27+ agent（Claude Code/Cursor/Codex/Copilot/Windsurf/Gemini/Cline/AMP/Antigravity/OpenClaw/Goose/Kiro/OpenCode/Roo/Trae/VS Code/Zed…）；
- 榜单/趋势/热度统计（周活动 147 万次量级）、Packs（技能包）、Topics、Official（anthropics/microsoft/supabase/prisma/remotion 等官方技能集）；
- **Audits**：平台侧技能安全审计报告——与 SkillBox 本地扫描互补（平台看分发热度与审计，本地看落盘内容）；
- 大厂官方入驻（Microsoft azure-skills、Google agents-cli、Supabase、Prisma、Remotion、Larksuite、HeyGen…）证明「技能分发生态」已是平台级市场。

### B.3 anthropics/skills 与官方生态（Apache 2.0）

- 官方示例技能库（含 Claude 文档能力背后的 docx/pdf/pptx/xlsx 生产级技能）+ `skill-creator` 元技能 + 模板；
- 分发走 Claude Code `/plugin marketplace`（`/plugin marketplace add anthropics/skills`）、Claude.ai 付费计划内置、Skills API；
- agentskills.io 承载 Agent Skills 开放规范。

### B.4 obra/superpowers（最大第三方技能集合，MIT）

- 完整开发方法论技能集（brainstorming → writing-plans → TDD → subagent-driven-development → code-review → finishing）；
- **分发方式**：为约 18 个 harness 各自接入官方/自有插件市场（Claude Code 官方市场、Codex 官方、Cursor `/add-plugin`、Gemini extensions、OpenCode、Grok 官方、Kimi、Qwen、Pi、Droid、Hermes、Devin、Copilot CLI、Muse…）；
- 启示：头部内容方选择「逐 harness 市场分发」而非「桌面管理器」，桌面管理器的价值在**自有存量治理**而非内容分发。

### B.5 横向对比

| 能力 | SkillBox v1.2 | skills-manager | skills.sh | superpowers |
|---|:---:|:---:|:---:|:---:|
| 中央库 + 链接部署 | ✅ | ✅ | —（直接写 agent 目录） | — |
| 支持 agent 数 | 56 | 56 | 27+（安装器） | ~18（插件市场） |
| 形态分类 | ✅ | ❌ | ❌ | ❌ |
| 项目级工作区 | ❌（N2） | ✅ | 部分 | — |
| 预设组合 | ❌ | ✅ | — | — |
| 安装来源 | 本地/git/zip | 本地/git/zip/**市场** | **市场** | 各 harness 市场 |
| 更新跟踪 + 上游 diff | 跟踪+文字摘要 | 跟踪+**应用内对比** | — | 多为自动 |
| 安全审计 | ✅ **本地引擎** | ❌ | ✅ 平台侧 audits | — |
| 上下文成本/冲突检测 | ✅ **独有** | ❌ | ❌ | ❌ |
| doctor/reconcile + trash | ✅ | 部分（无 reconcile 语义） | — | — |
| agent 自管理（CLI） | ❌（内核可复用但未发布） | ✅ 头牌 | ✅（npx） | — |
| 备份/多设备同步 | ❌ | ✅（GitHub 设备流） | — | — |
| 应用内更新 | ❌ | ✅ | — | — |
| 深色主题 | ❌ | ✅ | — | — |
| 活动日志导出 | 占位（K1） | ✅ | — | — |

## C. 建议清单

### C.1 P0 —— v1.3 补全欠账（全部在既有架构与 IPC 面内，零约束修订）

1. **回收站恢复 UI + 缓存管理 UI + 日志导出实装**（K1/K2/K3）：四个既有 IPC 命令全部接通 UI；`system_logs_export` 补真实现（logs/ + audit_log 500 条 → zip）。这是把「删除可恢复」「日志可导出」从承诺变成可点击功能的最小闭环。
2. **安全体检结果落盘**（K5）：写入预留的 `cache/` 目录，重启恢复；顺带解决「总览依赖内存缓存」的诚实空态。
3. **标签写入路径**（K4）：`skill_tags` 表已有，缺一个写命令（受 N3 卡住，见 C.3）。
4. **补定义 §2.4 插件位点**（N1）：两个空 trait + 注册表，半天工作量，把 TASKBOOK 硬约束补兑现，为 C.2 做地基。
5. dev 页动态 import 剔除 release bundle（K6）。

### C.2 P1 —— v1.4 体验对标（skills-manager 已验证的用户预期）

6. **预设（Presets）**：SM 的易用性王牌。映射到现有 deploy/revoke 即「批量部署意图的命名存储」；数据层可启用 SQLite 第 7 张表配额（现 6/7），或以 `skill_tags` 的 `preset:` 前缀承载（免新表但语义混杂，不推荐）。
7. **上游 diff 对比视图**：现在只有 `diff_summary` 文字，补一个只读双栏 diff（SKILL.md 层面）即对齐 SM 的「应用内对比」。
8. **批量部署（多 skill 多选）**：engine `deploy_apply` 本就接受 `Vec<ToolId>`，纯 UI 工作；批量撤销继续不做（安全纪律）。
9. **深色主题**：市场标配，设计系统已有 CSS 变量正本，成本可控。
10. **安装来源简写**：`install_git` 接受 `owner/repo` 简写与 skills.sh 链接（仅输入框，不做市场浏览——不触碰 §0.3「内置市场/榜单」红线，属于「用户主动触发的 git 操作」）。

### C.3 P2 —— v2.0 生态接入（需要 TASKBOOK 版本修订）

11. **项目级工作区**（N2）：最大功能缺口。adapter 表 20+ 工具已声明 `project_skills_dir`，解析函数已实现，缺 engine 扫描/部署链路 + 「打开项目根」入口。建议范围：项目级扫描（选目录 → 扫描该目录下各 agent 项目技能）+ 与中央库互推（中央 → 项目、项目 adopt 入中央）。
12. **CLI 供 agent 自管理**：「内核保持 CLI 可复用」本就是 K 教义，SM 已验证 agent 驱动管理器是头牌场景。发布 `skillbox-cli`（list/install/deploy/revoke/status，JSON 输出），让 Claude Code 等 agent 经 CLI 而非绕过管理器直写目录。
13. **自定义工具 UI**（§0.3 解禁项）：adapter 声明表 + 路径覆写入口。
14. **应用内更新检查**（§0.3 解禁项，仅「检查+跳转下载」，不做静默安装）。
15. **本地 git 快照备份**（可选）：`~/.skillbox/skills/` 定期 `git commit` 本地快照；多设备远程同步**不建议跟进**（SM 的 skill 级智能合并是其护城河，重投入且偏离治理定位）。

### C.4 约束修订建议（配合 N3）

- IPC 上限 32 → **36**（v1.3 起）：P0 需 +1（tag 写入），P1 需 +2~3（preset CRUD 并非都需新命令，可合并为 `preset_mut` 单命令 + action 参数）；36 给足余量且仍远小于同类。
- SQLite 上限 7：**保持**，第 7 张配额留给 `presets`。
- TASKBOOK 增补一条修订记录段，避免「硬约束被静默突破」。

### C.5 明确不建议跟进

| 项 | 理由 |
|---|---|
| 市场浏览 UI / 榜单 / 语义搜索 | §0.3 红线；skills.sh 已是标准，浏览器即达；管理器价值在存量治理 |
| 技能使用统计 / 触发频率 | 需解析各 agent 会话日志，脆弱、侵入、且违离线原则 |
| 系统托盘 / 常驻后台 | §0.3 红线；技能管理是低频操作 |
| 多设备冲突合并引擎 | SM 护城河，投入产出比差；本地 git 快照已覆盖「防丢」需求 |

### C.6 建议路线图

```
v1.3（补全）  ：C.1 全部 + C.4 约束修订        —— 兑现全部既有承诺
v1.4（对标）  ：预设 + diff 视图 + 批量部署 + 深色主题 + 来源简写
v2.0（生态）  ：项目级工作区 + CLI 自管理 + 自定义工具 + 更新检查
```

---

# v1.3 P0 落实记录（2026-11-20）

C.1 五项 + C.4 约束修订全部完成，逐项销账：

| # | 项 | 落实 | 状态 |
|---|---|---|---|
| K1 | `system_logs_export` 占位 | 真实现：`engine::logs_export`（zip 2 内存组装，经 fs port 落盘）收集 logs/ 全部文本日志 + `audit_log` 最近 500 条（`audit-log.json`）→ `~/.skillbox/logs/skillbox-log-<ts>.zip`，返回路径；前端「导出日志」+「打开日志目录」 | ✅ |
| K2 | 回收站无恢复 UI | 工具箱「维护」面板：trash 列表 + 逐条「恢复」（`system_trash_restore`，仅恢复到中央库；成功后失效 trash/library/targets） | ✅ |
| K3 | 缓存管理无 UI | 维护面板：cache 条目列表（递归字节数）+ 逐项 / 全部清除，一律先 `dry_run` 预览（删除项数 + 释放字节）→ Modal 确认 → 执行 | ✅ |
| K4 | 标签无写入路径 | 新 IPC `library_tags_list` / `library_tags_set`（整组替换，`normalize_tags`：trim / 去重 / ≤32 字符 / ≤16 个，支持 dry_run 预览）；详情页 `TagEditor`（chips + 回车添加，保存整组替换）；库页卡片标签展示 + `TagFilterModal` 多选过滤（AND 语义） | ✅ |
| K5 | 安全体检结果不持久 | `AppState` 启动时从 `~/.skillbox/security-reports.json`（skillbox.db 同级；**不放 cache/**——cache 一键可清而报告不可再生）恢复 `security_cache`，`put_security_report` 改为写穿（best-effort，失败不阻断扫描） | ✅ |
| K6 | dev 页打进 release bundle | `MainShell` 改 `React.lazy` + `IS_DEV ? lazy(import) : null` 三元守卫（模块顶层）；release 构建 Vite 静态替换 + 死代码消除后 **bundle 单 chunk，dev 页源码零进入**（vite build 实测） | ✅ |
| N1 | §2.4 插件位点未兑现 | `engine/src/plugins.rs`：`SkillSourceProvider` / `WorkspaceProvider` trait（Send+Sync）+ `RemoteSkill` + `PluginRegistry`（注册 / fetch_all 错误隔离 / all_roots），engine lib 注册导出，2 测试 | ✅ |
| C.4 | 约束修订 | TASKBOOK §15 修订记录：IPC 32 → 36（现用 34/36：+`library_tags_list` / `library_tags_set`）；logs_export 落盘位置偏离（返回路径 + `system_open_path("logs")` 打开，不引入 tauri-plugin-dialog）已备案 | ✅ |

附带完成：全库 12 处 `log_event` 审计埋点（install ×2 / remove / deploy / revoke / set_mode / fix / update / tags_set / cache_clear / trash_restore / logs_export，best-effort）；`adapters/resolve.rs` 两处 clippy `needless_borrow` 清零；TASKBOOK §15 append-only 修订记录段建立。

自检：`cargo clippy --workspace --all-targets` 零警告；`cargo test --workspace` 219 通过（engine 159 / store 16 / …）；前端 `tsc --noEmit && vite build` 通过（单 chunk 1.06MB）；i18n 校验 missing: none。

---

# v1.4 P1 落实记录（2026-11-21）

C.2 五项（#6–#10）全部完成，逐项销账：

| # | 项 | 落实 | 状态 |
|---|---|---|---|
| 6 | 预设（Presets） | SQLite 第 7 张表 `presets`（name 主键 / skill_ids JSON / created_at；7/7 配额用满）：`store` 层 `list_presets` / `upsert_preset`（成员存在性预检、去重保序、覆盖保 created_at）/ `delete_preset` / `normalize_preset_name`（≤64）；`delete_skill` 事务内级联清理预设成员（清空即删预设）；迁移 MIGRATE_V1_TO_V2。IPC `presets_list` / `presets_mut`（upsert/delete 合并，dry_run 支持，统一返回操作后全量；36/36 封顶）。前端 `PresetBar`（胶囊：点击勾选成员入批量模式，× 二次确认删除）+ 批量模式「存为预设」命名弹窗 | ✅ |
| 7 | 上游 diff 视图 | `UpdateCheckOutcome.upstreamSkillMd`（check_git_head 读 clone+subpath 下 SKILL.md 前 256 KiB，读失败仅置 None 不阻断检查）；前端 `DiffModal` 只读双栏（本地正本 vs 上游最新）+ LCS 行对齐（≤1200 行，超限降级原始双栏）+ 令牌化增删底色；详情页更新区「查看差异」入口 | ✅ |
| 8 | 批量部署 | `hooks/useBatchSelect` + `BatchBar`（底部操作条：已选 n 项 / 部署到… / 存为预设 / 退出）；批量部署 = 前端逐 skill 循环既有 `deploy_apply`（命令面零新增，失败不中断逐项统计 toast）；库页卡片/行选择模式（勾选框 + outline 高亮）。批量撤销继续不做（安全纪律） | ✅ |
| 9 | 深色主题 | `theme.tsx`（ThemeProvider：settings `theme` 键 → `<html data-theme>`，与 i18n 同款持久化与回退）+ `index.css` `:root[data-theme="dark"]` 全套令牌覆盖（color-scheme / 表面 / 墨色 / 阴影）；设置页「外观」浅/深 pills 切换 | ✅ |
| 10 | 安装来源简写 | `engine/install.rs` `normalize_git_url`：`owner/repo` → github https 补全；skills.sh 链接（https / www / 裸域）→ 取前两段路径补全；完整 URL / SSH / git@ 直通；空串 InvalidInput；install_git 入口统一归一（origin 记录归一化 URL）。入口 = 命令面板 `act:install-git` + Git 安装 Modal（URL + 子路径），无市场浏览（§0.3 红线不触碰） | ✅ |

守界确认：SQLite 表 7/7、IPC 36/36（双双封顶，后续扩容须 §15 新修订）；单文件 ≤600 行（LibraryPage 568 / SkillDetailPage 547）；前端运行时依赖零新增。

自检：`cargo clippy --workspace --all-targets` 零警告；`cargo test --workspace` 227 通过（engine 163 / store 20 含迁移）；前端 `tsc --noEmit && vite build` 通过（单 chunk 1.08MB）；i18n 校验 missing: none；`tauri build` 成功。