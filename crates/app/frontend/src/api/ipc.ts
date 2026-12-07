// 类型化 IPC 层：Rust 命令（camelCase 自动映射）的 TS 镜像 + invoke 封装。
// 所有字段的来源是各 crate 的 serde 结构体（见 ipc/src/*.rs）。

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

// ---------------------------------------------------------------------------
// 类型镜像（Rust → TS，serde rename_all = "camelCase"）
// ---------------------------------------------------------------------------

export interface SkillMeta {
  id: number;
  name: string;
  description: string;
  originKind: "local" | "git" | "archive";
  originRef: string | null;
  originSubpath: string | null;
  originRevision: string | null;
  canonicalPath: string;
  contentHash: string;
  createdAt: number;
  updatedAt: number;
}

export interface TargetRow {
  skillId: number;
  toolId: string;
  path: string;
  mode: "symlink" | "copy";
  syncedAt: number;
  sourceHash: string | null;
}

export interface ToolDto {
  id: string;
  displayName: string;
  formFactor: "cli" | "ide" | "editorPlugin" | "terminalTui" | "desktopAssistant";
  installed: boolean;
  deployDir: string | null;
  linkCapability: "symlink" | "junction" | "copyOnly";
  icon: string;
  docsUrl: string;
  enabled: boolean;
  // 该工具项目内 skills 目录的相对声明；由后端解析，UI 仅展示。
  projectSkillsDir: string | null;
  // 插件缓存目录（extra_scan_dirs，已解析）：只读来源（§4.3）。
  extraScanDirs: string[];
}

export interface ScanProgress {
  scanned: number;
  totalHint: number | null;
  current: string;
  found: number;
  currentTool: string | null;
  foundByTool: Record<string, number>;
}

export interface DiscoveredSkill {
  toolId: string | null;
  path: string;
  dirName: string;
  name: string | null;
  description: string | null;
  fingerprint: { mtimeMs: number; size: number; childCount: number };
  readOnly: boolean;
}

export interface ScanReport {
  skills: DiscoveredSkill[];
  skipped: { path: string; reason: "blacklisted" | "tooDeep" | "symlink" | "nonLocalVolume" }[];
  warnings: string[];
  durationMs: number;
}

export interface ScanStatusInfo {
  running: boolean;
  startedAtMs: number | null;
  report: ScanReport | null;
  error: string | null;
}

export interface InstallOutcome {
  skillId: number | null;
  name: string;
  canonicalPath: string;
  dryRun: boolean;
}

// ---------------------------------------------------------------------------
// 更新（updates_check / updates_apply；§9.4 溯源·更新）
// ---------------------------------------------------------------------------

export type UpdateStatus = "upToDate" | "updateAvailable" | "unsupported";

export interface UpdateCheckOutcome {
  status: UpdateStatus;
  currentRevision: string | null;
  newRevision: string | null;
  diffSummary: string | null;
  // 上游 SKILL.md 头部（≤256 KiB；只读双栏 diff 的上游侧）。本地 /
  // 压缩包 / git 不可用时为 null。
  upstreamSkillMd: string | null;
  note: string | null;
}

export interface UpdateReport {
  revision: string | null;
  diffSummary: string | null;
}

// serde 外部标签：`{ "applied": {...} }` / `"upToDate"` / `{ "preview": {...} }` /
// `{ "unsupported": { "reason": "..." } }`。
export type UpdateOutcome =
  | { applied: UpdateReport }
  | "upToDate"
  | { preview: UpdateReport }
  | { unsupported: { reason: string } };

// ---------------------------------------------------------------------------
// 体检（doctor_run / doctor_fix；§6.2 七类差异）
// ---------------------------------------------------------------------------

export type Severity = "info" | "warning" | "critical";

export type DiscrepancyKind =
  | "unmanagedRealDir"
  | "brokenLink"
  | "foreignLink"
  | "missingTarget"
  | "unrecordedDeployment"
  | "copyDrift"
  | "duplicateName";

export type SuggestedFix =
  | "adopt"
  | "rebuildLink"
  | "removeLink"
  | "redeploy"
  | "registerRecord"
  | "updateCopy"
  | "convertToSymlink"
  | "chooseCanonical"
  | "manualReview";

export interface Discrepancy {
  kind: DiscrepancyKind;
  severity: Severity;
  skillId: number | null;
  toolId: string | null;
  path: string;
  related: string[];
  detail: string;
  suggestedFix: SuggestedFix;
}

export interface DoctorIssue {
  id: string;
  severity: Severity;
  discrepancy: Discrepancy;
}

export interface DoctorReport {
  issues: DoctorIssue[];
  checkedTools: string[];
  durationMs: number;
}

// serde 外部标签：`"applied"` / `{ "skipped": { "reason" } }` /
// `{ "failed": { "reason" } }` / `{ "needsConfirmation": { "reason" } }`。
export type FixOutcome =
  | "applied"
  | { skipped: { reason: string } }
  | { failed: { reason: string } }
  | { needsConfirmation: { reason: string } };

export interface FixResult {
  issueId: string;
  outcome: FixOutcome;
}

export interface FixReport {
  results: FixResult[];
}

// ---------------------------------------------------------------------------
// 专业面板（security_scan / security_report / cost_report；§9.1 / §9.2）
// ---------------------------------------------------------------------------

export type RiskLevel = "low" | "medium" | "high";

// §9.1 八条静态规则之一命中。
export interface SecurityFinding {
  // shell_exec / network_egress / credential_access / path_traversal /
  // obfuscation / symlink_escape / hidden_files / excessive_scope。
  ruleId: string;
  severity: Severity;
  // 相对 skill 根的路径。
  file: string;
  // 行号；0 = 不适用。
  line: number;
  snippet: string;
  advice: string;
}

export interface SecurityReport {
  riskLevel: RiskLevel;
  findings: SecurityFinding[];
}

export interface ToolCost {
  toolId: string;
  skillCount: number;
  descriptionChars: number;
  // ~3.5 字符/token 折算（估算值，UI 必须标注）。
  estimatedTokens: number;
}

export interface ConflictMember {
  skillId: number;
  name: string;
  toolId: string;
}

export interface ConflictGroup {
  members: ConflictMember[];
  keywords: string[];
  similarity: number;
}

export interface CostReport {
  perTool: ToolCost[];
  conflicts: ConflictGroup[];
}

// ---------------------------------------------------------------------------
// 标签（library_tags_list / library_tags_set；K4）
// ---------------------------------------------------------------------------

// `skill_tags` 单行 (skill_id, tag)；`skillId` 即 SQLite `skills.id`。
export interface TagRow {
  skillId: number;
  tag: string;
}

// ---------------------------------------------------------------------------
// 预设（presets_list / presets_mut；REVIEW C.2 #6）
// ---------------------------------------------------------------------------

// `presets` 单行：批量部署意图的命名存储。
export interface PresetRow {
  name: string;
  skillIds: number[];
  createdAt: number;
  updatedAt: number;
}

export type PresetAction = "upsert" | "delete";

// ---------------------------------------------------------------------------
// 维护面板（§8：cache / trash / logs；K1 / K2 / K3）
// ---------------------------------------------------------------------------

export interface CacheEntry {
  name: string;
  path: string;
  // 目录为递归总字节；符号链接只计链接自身。
  sizeBytes: number;
  modifiedMs: number;
}

export interface CacheClearReport {
  dryRun: boolean;
  // 本次选中的条目名（按盘上顺序）。
  removed: string[];
  freedBytes: number;
}

export interface TrashEntry {
  // 槽位目录名（移入 trash 时的 now_ms）。
  slot: string;
  name: string;
  path: string;
  kind: "dir" | "file" | "symlink" | "other";
  sizeBytes: number;
  modifiedMs: number;
}

export interface TrashRestoreOutcome {
  dryRun: boolean;
  restoredTo: string;
}

// ---------------------------------------------------------------------------
// SKILL.md 编辑器（§9.3：doc_read / doc_write / doc_validate）
// ---------------------------------------------------------------------------

// 单条校验发现；`line` 为 1 起始行号（0 = 无确切行，行内标记用）。
export interface DocIssue {
  // missing_name / invalid_name / name_mismatch / missing_description /
  // short_description / long_description / unclosed_fence / missing_file。
  rule: string;
  message: string;
  line: number;
}

export interface DocCheckReport {
  errors: DocIssue[];
  warnings: DocIssue[];
}

export interface DocWriteOutcome {
  dryRun: boolean;
  // 写入前自动备份的旧文路径（keep 1）。
  backup: string | null;
  warnings: DocIssue[];
  // 保存后单 skill 增量重扫是否已刷新索引。
  indexRefreshed: boolean;
  indexError: string | null;
}

// ---------------------------------------------------------------------------
// invoke 封装（仅本步骤 UI 用到的命令；全集见 dev/IPCTester）
// ---------------------------------------------------------------------------

export const scanStart = (scope: "global" | "project" = "global") =>
  invoke<void>("scan_start", { scope });
export const scanCancel = () => invoke<void>("scan_cancel");
export const scanStatus = () => invoke<ScanStatusInfo>("scan_status");

export const libraryList = () => invoke<SkillMeta[]>("library_list");
export const libraryTargets = () => invoke<TargetRow[]>("library_targets");

export function libraryInstallLocal(opts: {
  path: string;
  name: string | null;
  keepInPlace: boolean;
  dryRun: boolean;
}) {
  return invoke<InstallOutcome>("library_install_local", opts);
}

export function libraryRemove(opts: {
  skillId: number;
  mode: "undeploy" | "delete";
  dryRun: boolean;
}) {
  return invoke<unknown>("library_remove", opts);
}

// git 入库（REVIEW C.2 #10）：`url` 支持 `owner/repo` 简写与
// skills.sh 短链（后端归一化为 github URL）。
export function libraryInstallGit(opts: {
  url: string;
  subpath: string | null;
  revision: string | null;
  name: string | null;
  dryRun: boolean;
}) {
  return invoke<InstallOutcome>("library_install_git", opts);
}

export function deployApply(opts: {
  skillId: number;
  tools: string[];
  mode: "symlink" | "copy";
  overwrite: boolean;
  dryRun: boolean;
  scope?: "global" | "project";
}) {
  return invoke<unknown>("deploy_apply", opts);
}

export function deployRevoke(opts: {
  skillId: number;
  tools: string[];
  dryRun: boolean;
}) {
  return invoke<unknown>("deploy_revoke", opts);
}

// 切换既有部署的同步模式（symlink ↔ copy）。
export function deploySetMode(opts: {
  skillId: number;
  tool: string;
  mode: "symlink" | "copy";
  dryRun: boolean;
}) {
  return invoke<unknown>("deploy_set_mode", opts);
}

export const toolsList = () => invoke<ToolDto[]>("tools_list");

export function toolsSetEnabled(opts: { toolId: string; enabled: boolean; dryRun: boolean }) {
  return invoke<unknown>("tools_set_enabled", opts);
}

export function updatesCheck(skillId: number) {
  return invoke<UpdateCheckOutcome>("updates_check", { skillId });
}

export function updatesApply(skillId: number, dryRun: boolean) {
  return invoke<UpdateOutcome>("updates_apply", { skillId, dryRun });
}

// 体检（只读，任何时候可安全运行；§6.3）。
export function doctorRun() {
  return invoke<DoctorReport>("doctor_run", { tools: null, minSeverity: null });
}

// 逐项修复：先 dry_run=true 预览影响清单（NeedsConfirmation.reason），
// 用户逐个确认后 confirmed=true + dry_run=false 执行（§6.3 硬约束：
// 危险项禁止批量、禁止"一键修复全部"作为默认行为）。
export function doctorFix(opts: { items: string[]; confirmed: boolean; dryRun: boolean }) {
  return invoke<FixReport>("doctor_fix", opts);
}

export function libraryGet(skillId: number) {
  return invoke<SkillMeta>("library_get", { skillId });
}

export function libraryDocRead(skillId: number) {
  return invoke<string>("library_doc_read", { skillId });
}

export function libraryDocWrite(opts: { skillId: number; contents: string; dryRun: boolean }) {
  return invoke<DocWriteOutcome>("library_doc_write", opts);
}

// 元数据校验：`contents` 给定时校验编辑器中的文本（实时，零写盘），
// 省略时校验盘上内容。错误阻断保存、告警不阻断（§9.3）。
export function libraryDocValidate(skillId: number, contents?: string) {
  return invoke<DocCheckReport>("library_doc_validate", { skillId, contents: contents ?? null });
}

export function settingsGet(key: string) {
  return invoke<string | null>("settings_get", { key });
}

export function settingsSet(opts: { key: string; value: string; dryRun: boolean }) {
  return invoke<unknown>("settings_set", opts);
}

export function systemOpenPath(id: string) {
  return invoke<unknown>("system_open_path", { id });
}

// ---------------------------------------------------------------------------
// 维护面板（K1 / K2 / K3）与标签（K4）
// ---------------------------------------------------------------------------

// 日志导出（§9.4）：logs/ 文本日志 + 最近 500 条 audit_log 打成 zip，
// 存 `~/.skillbox/logs/skillbox-log-<ts>.zip`，返回路径字符串。
export const systemLogsExport = () => invoke<string>("system_logs_export");

export const systemCacheInspect = () => invoke<CacheEntry[]>("system_cache_inspect");

// `names` 省略清全部；指定则只清列出的条目（任一不存在整体拒绝）。
// 先 `dry_run: true` 预览（报告将删除项与释放字节数），确认后执行。
export function systemCacheClear(opts: { names: string[] | null; dryRun: boolean }) {
  return invoke<CacheClearReport>("system_cache_clear", opts);
}

export const systemTrashList = () => invoke<TrashEntry[]>("system_trash_list");

// 恢复 trash 条目；v1 仅支持恢复到中央库（dest = "central"）。
export function systemTrashRestore(opts: {
  slot: string;
  name: string;
  dest: "central";
  dryRun: boolean;
}) {
  return invoke<TrashRestoreOutcome>("system_trash_restore", opts);
}

// 全部 (skill, tag) 行（卡片标签展示与标签筛选的数据源）。
export const libraryTagsList = () => invoke<TagRow[]>("library_tags_list");

// 整组替换某 skill 的标签（trim / 去重 / ≤32 字符 / ≤16 个）。
// `dry_run: true` 只做校验并返回归一化预览，零写盘。
export function libraryTagsSet(opts: { skillId: number; tags: string[]; dryRun: boolean }) {
  return invoke<string[]>("library_tags_set", opts);
}

// 全部预设（名称字典序）。
export const presetsList = () => invoke<PresetRow[]>("presets_list");

// 预设写：upsert（需 skillIds，去重保序，成员须全部存在）或 delete。
// `dry_run: true` 只校验零写盘。统一返回操作后的全量列表。
export function presetsMut(opts: {
  action: PresetAction;
  name: string;
  skillIds: number[] | null;
  dryRun: boolean;
}) {
  return invoke<PresetRow[]>("presets_mut", opts);
}

// 单个 skill 的纯静态安全扫描（§9.1；结果同时缓存在后端，
// `security_report` 汇总读取）。
export function securityScan(skillId: number) {
  return invoke<SecurityReport>("security_scan", { skillId });
}

// 全库安全概览（合并后端缓存的各 skill 扫描结果）。
export const securityReport = () => invoke<SecurityReport>("security_report");

// 上下文成本报告（§9.2；token 为 ~3.5 字符/token 估算值）。
export const costReport = () => invoke<CostReport>("cost_report");

// §4.3 只读来源判定（前端侧）：正本位于任一工具的插件缓存
// （extra_scan_dirs）内 → 只读，不可部署（后端另有硬守卫）。
export function isReadOnlySkill(canonicalPath: string, tools: ToolDto[]): boolean {
  return tools.some((t) =>
    t.extraScanDirs.some(
      (d) => canonicalPath === d || canonicalPath.startsWith(d + "\\") || canonicalPath.startsWith(d + "/"),
    ),
  );
}

// ---------------------------------------------------------------------------
// 错误规范化：invoke reject 的值可能是 AppError 序列化对象、字符串或 Error。
// ---------------------------------------------------------------------------

export function ipcError(e: unknown): string {
  if (typeof e === "string") {
    return e;
  }
  if (e && typeof e === "object") {
    const m = (e as { message?: unknown }).message;
    if (typeof m === "string" && m.length > 0) {
      return m;
    }
  }
  return String(e);
}

// ---------------------------------------------------------------------------
// 扫描事件（Tauri event，scan.rs 工作线程推送）
// ---------------------------------------------------------------------------

export interface ScanEventHandlers {
  onProgress?: (p: ScanProgress) => void;
  onDone?: (report: ScanReport) => void;
  onError?: (message: string) => void;
}

// 订阅三类扫描事件；返回解除函数（组件卸载时调用）。
export async function listenScanEvents(handlers: ScanEventHandlers): Promise<UnlistenFn> {
  const offs = await Promise.all([
    listen<ScanProgress>("scan://progress", (e) => handlers.onProgress?.(e.payload)),
    listen<ScanReport>("scan://done", (e) => handlers.onDone?.(e.payload)),
    // AppError 序列化为结构体；这里只取 message 字段（缺失时兜底整串）。
    listen<Record<string, unknown>>("scan://error", (e) => {
      const p = e.payload;
      const msg = typeof p?.message === "string" ? p.message : JSON.stringify(p);
      handlers.onError?.(msg);
    }),
  ]);
  return () => offs.forEach((off) => off());
}
