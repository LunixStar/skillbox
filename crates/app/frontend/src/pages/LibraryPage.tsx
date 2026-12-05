/// 技能库页（§11.3）：搜索 · 来源/标签过滤 · 视图切换 · 扫描按钮；
/// 卡片网格 / 列表（>300 行走自建虚拟滚动）；
/// 已部署工具以品牌图标摘要展示，部署 / 撤销统一走「部署到…」弹出面板（v1.2）；
/// 两级删除语义：「取消部署」（正本不动）与「删除 Skill」（正本入回收站，二次确认）。

import { useMemo, useState, type CSSProperties } from "react";
import { Check, LayoutGrid, List, ListChecks, RefreshCw, Rocket, Search, Trash2 } from "lucide-react";
import {
  ipcError,
  isReadOnlySkill,
  type SkillMeta,
  type ToolDto,
} from "../api/ipc";
import {
  queryKeys,
  useDeployApply,
  useDeployRevoke,
  useInstallLocal,
  useLibrary,
  usePresets,
  useRemoveSkill,
  useSecurityReport,
  useTags,
  useTargets,
  useTools,
} from "../api/queries";
import { useRescan } from "../hooks/useRescan";
import { useBatchSelect } from "../hooks/useBatchSelect";
import VirtualList from "../components/VirtualList";
import DeployPopover from "../components/DeployPopover";
import BatchBar from "../components/BatchBar";
import PresetBar from "../components/PresetBar";
import ToolIcon from "../components/ToolIcon";
import { RiskBadge } from "../components/SecurityKit";
import { ScanResultModal, ScanRunningModal, TagFilterModal } from "../components/ScanModals";
import { useToast } from "../components/Toast";
import { Badge, Button, EmptyState, Modal, Skeleton, Tag } from "../components/ui";
import { useI18n } from "../i18n";
import { useQueryClient } from "@tanstack/react-query";
import SkillDetailPage from "./SkillDetailPage";

type OriginFilter = "all" | "local" | "git" | "archive";
type ViewMode = "grid" | "list";

type Confirm =
  | { kind: "revokeTool"; skill: SkillMeta; toolId: string }
  | { kind: "delete"; skill: SkillMeta; toolIds: string[] }
  | null;

const ORIGIN_LABEL_KEY: Record<SkillMeta["originKind"], string> = {
  local: "common.origin.local",
  git: "common.origin.git",
  archive: "common.origin.archive",
};

/// 卡片 / 行内的风险徽章：挂载即触发纯静态扫描（后端缓存，幂等廉价）。
function CardRiskBadge({ skillId }: { skillId: number }) {
  const security = useSecurityReport(skillId);
  return <RiskBadge level={security.data?.riskLevel} scanned={!!security.data} />;
}

export default function LibraryPage() {
  const library = useLibrary();
  const targets = useTargets();
  const tools = useTools();
  const deployApply = useDeployApply();
  const deployRevoke = useDeployRevoke();
  const removeSkill = useRemoveSkill();
  const install = useInstallLocal();
  const toast = useToast();
  const qc = useQueryClient();
  const { t } = useI18n();

  const [search, setSearch] = useState("");
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [deployPanel, setDeployPanel] = useState<{ skill: SkillMeta; x: number; y: number } | null>(null);
  const [showTags, setShowTags] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  // 批量选择 + 预设（REVIEW C.2 #6/#8）：状态与动作拆至 hooks/useBatchSelect。
  const presets = usePresets();
  const { selectMode, selectedIds, batchBusy, toggleSelect, enterSelectMode, exitSelectMode, batchDeployTo, savePreset, deletePreset } =
    useBatchSelect();

  // 重新扫描流程（启动 / 事件订阅 / 未登记发现）拆至 hooks/useRescan。
  const { rescan, setRescan, unregistered } = useRescan();

  // 标签（K4）：全库 (skill, tag) 行 → 卡片展示 + 多选过滤（AND 语义）。
  const tags = useTags();
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const tagsBySkill = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const r of tags.data ?? []) {
      const arr = m.get(r.skillId) ?? [];
      arr.push(r.tag);
      m.set(r.skillId, arr);
    }
    return m;
  }, [tags.data]);

  // 详情导航：按 id 派生，库数据刷新（更新/删除）后自动跟随或回落列表。
  const selected = useMemo(
    () => (selectedId == null ? null : (library.data ?? []).find((s) => s.id === selectedId) ?? null),
    [selectedId, library.data],
  );

  // §4.3 只读来源：正本位于任一工具插件缓存内的 Skill（后端另有部署硬守卫）。
  const readOnlyById = useMemo(() => {
    const m = new Map<number, boolean>();
    for (const s of library.data ?? []) {
      m.set(s.id, isReadOnlySkill(s.canonicalPath, tools.data ?? []));
    }
    return m;
  }, [library.data, tools.data]);

  // 部署意图索引：skillId → 已部署工具集合。
  const deployedBySkill = useMemo(() => {
    const m = new Map<number, Set<string>>();
    for (const x of targets.data ?? []) {
      const set = m.get(x.skillId) ?? new Set<string>();
      set.add(x.toolId);
      m.set(x.skillId, set);
    }
    return m;
  }, [targets.data]);

  // 可部署工具：已启用 + 已安装。
  const deployableTools = useMemo(
    () => (tools.data ?? []).filter((x) => x.enabled && x.installed),
    [tools.data],
  );
  const toolById = useMemo(() => {
    const m = new Map<string, ToolDto>();
    for (const x of tools.data ?? []) {
      m.set(x.id, x);
    }
    return m;
  }, [tools.data]);

  // 过滤（搜索 + 来源 + 标签 AND）。
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (library.data ?? []).filter((s) => {
      if (origin !== "all" && s.originKind !== origin) {
        return false;
      }
      if (selectedTags.length > 0) {
        const mine = new Set(tagsBySkill.get(s.id) ?? []);
        if (!selectedTags.every((tag) => mine.has(tag))) {
          return false;
        }
      }
      if (q) {
        const hay = `${s.name}\n${s.description}\n${s.originRef}`.toLowerCase();
        if (!hay.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [library.data, origin, search, selectedTags, tagsBySkill]);

  // ------------------------------------------------------------------
  // 操作
  // ------------------------------------------------------------------
  function applyOne(skill: SkillMeta, toolId: string) {
    deployApply.mutate(
      { skillId: skill.id, tools: [toolId], mode: "symlink", overwrite: false, dryRun: false },
      {
        onSuccess: () => toast.show(t("common.deployToast", { tool: toolById.get(toolId)?.displayName ?? toolId }), "success"),
        onError: (e) => toast.show(ipcError(e), "danger"),
      },
    );
  }

  /// 打开部署面板：锚定为「部署到…」按钮的左下角（视口坐标）。
  function openDeployPanel(e: React.MouseEvent<HTMLButtonElement>, skill: SkillMeta) {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    setDeployPanel({ skill, x: rect.left, y: rect.bottom });
  }

  function runConfirm() {
    if (!confirm) {
      return;
    }
    if (confirm.kind === "revokeTool") {
      deployRevoke.mutate(
        { skillId: confirm.skill.id, tools: [confirm.toolId], dryRun: false },
        {
          onSuccess: () =>
            toast.show(
              t("common.revokeToast", { tool: toolById.get(confirm.toolId)?.displayName ?? confirm.toolId }),
              "success",
            ),
          onError: (e) => toast.show(ipcError(e), "danger"),
        },
      );
    } else {
      removeSkill.mutate(
        { skillId: confirm.skill.id, mode: "delete", dryRun: false },
        {
          onSuccess: () => toast.show(t("library.deleteToast", { skill: confirm.skill.name }), "success"),
          onError: (e) => toast.show(ipcError(e), "danger"),
        },
      );
    }
    setConfirm(null);
  }

  function registerDiscovered(path: string, name: string | null) {
    install.mutate(
      { path, name, keepInPlace: true, dryRun: false },
      {
        onSuccess: () => {
          toast.show(t("library.registeredToast"), "success");
          void qc.invalidateQueries({ queryKey: queryKeys.library });
          void qc.invalidateQueries({ queryKey: queryKeys.targets });
        },
        onError: (e) => toast.show(ipcError(e), "danger"),
      },
    );
  }

  // ------------------------------------------------------------------
  // 卡片 / 行渲染
  // ------------------------------------------------------------------
  /// 已部署工具摘要（v1.2）：品牌图标 16px，最多 4 枚 + 「+n」，仅展示不交互；
  /// 部署 / 撤销入口统一收敛到「部署到…」弹出面板。
  function deployedIcons(skill: SkillMeta) {
    const deployed = [...(deployedBySkill.get(skill.id) ?? new Set<string>())]
      .map((id) => toolById.get(id))
      .filter((x): x is ToolDto => !!x);
    if (deployed.length === 0) {
      return <span className="text-xs text-ink-faint">{t("library.notDeployed")}</span>;
    }
    const shown = deployed.slice(0, 4);
    const rest = deployed.length - shown.length;
    return (
      <span className="flex items-center gap-1">
        {shown.map((x) => (
          <ToolIcon key={x.id} icon={x.icon} name={x.displayName} size={16} />
        ))}
        {rest > 0 && <span className="text-xs text-ink-faint">+{rest}</span>}
      </span>
    );
  }

  function skillActions(skill: SkillMeta) {
    const deployedTools = [...(deployedBySkill.get(skill.id) ?? new Set<string>())];
    return (
      <>
        <span className="flex min-w-0 flex-1 items-center">{deployedIcons(skill)}</span>
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => openDeployPanel(e, skill)}
        >
          <Rocket size={13} />
          {t("library.deployTo")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-danger hover:text-danger"
          disabled={removeSkill.isPending}
          onClick={() => setConfirm({ kind: "delete", skill, toolIds: deployedTools })}
        >
          <Trash2 size={13} />
          {t("library.deleteSkill")}
        </Button>
      </>
    );
  }

  /// 错峰 fade-up 内联样式（--sb-i 由 CSS 端 min() 截断到 10 项，§11.2）。
  function fadeStyle(i: number): CSSProperties {
    return { "--sb-i": i } as CSSProperties;
  }

  function renderCard(skill: SkillMeta, i: number) {
    const picked = selectedIds.includes(skill.id);
    const skillTags = tagsBySkill.get(skill.id) ?? [];
    return (
      <div
        key={skill.id}
        className={`sb-card sb-card--interactive sb-fade-up flex cursor-pointer flex-col p-4 ${
          picked ? "outline outline-2 -outline-offset-2 outline-primary" : ""
        }`}
        style={fadeStyle(i)}
        onClick={() => (selectMode ? toggleSelect(skill.id) : setSelectedId(skill.id))}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 truncate text-sm font-medium text-ink" title={skill.name}>
            {skill.name}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Badge tone={skill.originKind === "local" ? "neutral" : "blue"}>{t(ORIGIN_LABEL_KEY[skill.originKind])}</Badge>
            {(readOnlyById.get(skill.id) ?? false) && <Badge tone="danger">{t("common.readOnly")}</Badge>}
            <CardRiskBadge skillId={skill.id} />
          </div>
        </div>
        <p className="mt-1.5 line-clamp-2 min-h-8 text-xs leading-4 text-ink-secondary">
          {skill.description || t("common.noDescription")}
        </p>
        {skillTags.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {skillTags.slice(0, 3).map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
            {skillTags.length > 3 && <span className="text-xs text-ink-faint">+{skillTags.length - 3}</span>}
          </div>
        )}
        <div className="mt-3 flex items-center gap-1 border-t border-line pt-2.5">
          {selectMode ? (
            <>
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${
                  picked ? "border-primary bg-primary text-white" : "border-line"
                }`}
              >
                {picked && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="flex min-w-0 flex-1 items-center">{deployedIcons(skill)}</span>
            </>
          ) : (
            skillActions(skill)
          )}
        </div>
      </div>
    );
  }
  function renderRow(skill: SkillMeta, i: number) {
    const picked = selectedIds.includes(skill.id);
    return (
      <div
        key={skill.id}
        className={`sb-fade-up flex h-[60px] cursor-pointer items-center gap-3 border-b border-line px-4 transition-colors duration-120 hover:bg-surface ${
          picked ? "outline outline-2 -outline-offset-2 outline-primary" : ""
        }`}
        style={fadeStyle(i)}
        onClick={() => (selectMode ? toggleSelect(skill.id) : setSelectedId(skill.id))}
      >
        {selectMode && (
          <span
            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${
              picked ? "border-primary bg-primary text-white" : "border-line"
            }`}
          >
            {picked && <Check size={11} strokeWidth={3} />}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm text-ink">{skill.name}</span>
            <Badge tone={skill.originKind === "local" ? "neutral" : "blue"}>{t(ORIGIN_LABEL_KEY[skill.originKind])}</Badge>
            {(readOnlyById.get(skill.id) ?? false) && <Badge tone="danger">{t("common.readOnly")}</Badge>}
            <CardRiskBadge skillId={skill.id} />
          </div>
          <div className="truncate text-xs text-ink-faint">{skill.description || skill.canonicalPath}</div>
        </div>
        <div className="flex items-center gap-1">{selectMode ? deployedIcons(skill) : skillActions(skill)}</div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // 页面
  // ------------------------------------------------------------------
  // 详情页接管整个技能库区域（§9.4）；skill 被删除后自动回落列表。
  if (selected) {
    return <SkillDetailPage skill={selected} onBack={() => setSelectedId(null)} />;
  }

  const error = library.isError ? library.error : targets.isError ? targets.error : tools.isError ? tools.error : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col px-8 py-6">
      {/* 顶栏：搜索 · 来源过滤 · 标签 · 视图切换 · 扫描（§11.3） */}
      <div className="flex items-center gap-2">
        <div className="relative">
          <Search size={14} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-faint" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("library.searchPlaceholder")}
            className="h-8 w-56 rounded-btn border border-line bg-page pl-8 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-primary focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-0.5 rounded-btn border border-line bg-page p-0.5">
          {(["all", "local", "git", "archive"] as OriginFilter[]).map((f) => (
            <button
              key={f}
              type="button"
              className={`h-7 rounded-[6px] px-2.5 text-xs transition-colors duration-120 ${
                origin === f ? "bg-primary-soft font-medium text-primary-active" : "text-ink-secondary hover:bg-surface"
              }`}
              onClick={() => setOrigin(f)}
            >
              {f === "all" ? t("library.filterAll") : t(ORIGIN_LABEL_KEY[f])}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="sm" onClick={() => setShowTags(true)}>
          {t("library.tagFilterTitle")}
          {selectedTags.length > 0 && <Badge tone="blue">{selectedTags.length}</Badge>}
        </Button>
        {/* 批量选择入口（REVIEW C.2 #8）：进入后底部出现批量操作条 */}
        <Button
          variant={selectMode ? "primary" : "ghost"}
          size="sm"
          onClick={() => (selectMode ? exitSelectMode() : enterSelectMode())}
        >
          <ListChecks size={13} />
          {t("library.batch")}
        </Button>
        <div className="flex-1" />
        <div className="flex items-center gap-0.5 rounded-btn border border-line bg-page p-0.5">
          {(
            [
              ["grid", <LayoutGrid key="g" size={14} />],
              ["list", <List key="l" size={14} />],
            ] as [ViewMode, React.ReactNode][]
          ).map(([mode, icon]) => (
            <button
              key={mode}
              type="button"
              aria-label={mode === "grid" ? t("library.gridView") : t("library.listView")}
              className={`flex h-7 w-8 items-center justify-center rounded-[6px] transition-colors duration-120 ${
                viewMode === mode ? "bg-primary-soft text-primary-active" : "text-ink-faint hover:bg-surface"
              }`}
              onClick={() => setViewMode(mode)}
            >
              {icon}
            </button>
          ))}
        </div>
          <Button
          variant="primary"
          size="sm"
          disabled={rescan.phase === "running"}
          onClick={() => setRescan({ phase: "running", live: null })}
        >
          <RefreshCw size={13} className={rescan.phase === "running" ? "animate-spin" : ""} />
          {rescan.phase === "running" ? t("library.scanning") : t("library.scan")}
        </Button>
      </div>

      {/* 预设胶囊行（REVIEW C.2 #6）：点击 = 勾选成员进入批量模式；× = 确认删除 */}
      <PresetBar
        presets={presets.data ?? []}
        onApply={(p) => enterSelectMode(p.skillIds)}
        onDelete={deletePreset}
      />

      {/* 内容 */}
      <div className="mt-4 min-h-0 flex-1">
        {error ? (
          <EmptyState
            title={t("library.errorTitle")}
            description={ipcError(error)}
            action={
              <Button variant="primary" size="sm" onClick={() => void qc.invalidateQueries()}>
                {t("common.retry")}
              </Button>
            }
          />
        ) : library.isLoading || targets.isLoading || tools.isLoading ? (
          viewMode === "grid" ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} className="h-40 rounded-card" />
              ))}
            </div>
          ) : (
            <div className="space-y-1.5">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                <Skeleton key={i} className="h-[60px] w-full rounded-[8px]" />
              ))}
            </div>
          )
        ) : (library.data ?? []).length === 0 ? (
          <EmptyState
            title={t("library.emptyTitle")}
            description={t("library.emptyDesc")}
            action={
              <Button variant="primary" size="sm" onClick={() => setRescan({ phase: "running", live: null })}>
                {t("library.startScan")}
              </Button>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState title={t("library.noMatchTitle")} description={t("library.noMatchDesc")} />
        ) : viewMode === "grid" ? (
          <div key="view-grid" className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
            {filtered.map(renderCard)}
          </div>
        ) : filtered.length > 300 ? (
          <div key="view-vlist" className="overflow-hidden rounded-card border border-line bg-page">
            {/* >300 条：自建虚拟滚动（§11 DoD） */}
            <VirtualList
              items={filtered}
              itemHeight={60}
              height={560}
              renderItem={renderRow}
            />
          </div>
        ) : (
          <div key="view-list" className="overflow-hidden rounded-card border border-line bg-page">{filtered.map(renderRow)}</div>
        )}
      </div>

      {/* 标签过滤（K4）：多选 chips 实时过滤（AND 语义） */}
      <TagFilterModal
        open={showTags}
        onClose={() => setShowTags(false)}
        selected={selectedTags}
        onToggle={(tag) =>
          setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]))
        }
        onClear={() => setSelectedTags([])}
      />

      {/* 批量操作条（REVIEW C.2 #8）：选择模式固定于库底部 */}
      {selectMode && (
        <BatchBar
          count={selectedIds.length}
          deployableTools={deployableTools}
          busy={batchBusy}
          onDeployTo={batchDeployTo}
          onSavePreset={savePreset}
          onExit={exitSelectMode}
        />
      )}

      {/* 部署弹出面板（v1.2）：锚定于「部署到…」按钮下方 */}
      {deployPanel && (
        <DeployPopover
          skill={deployPanel.skill}
          anchor={{ x: deployPanel.x, y: deployPanel.y }}
          deployableTools={deployableTools}
          toolById={toolById}
          deployedIds={deployedBySkill.get(deployPanel.skill.id) ?? new Set<string>()}
          readOnly={readOnlyById.get(deployPanel.skill.id) ?? false}
          onClose={() => setDeployPanel(null)}
          onDeploy={(toolId) => applyOne(deployPanel.skill, toolId)}
          onRevoke={(toolId) => setConfirm({ kind: "revokeTool", skill: deployPanel.skill, toolId })}
        />
      )}

      {/* 重新扫描结果 */}
      {rescan.phase === "result" && (
        <ScanResultModal
          report={rescan.report}
          unregistered={unregistered}
          onClose={() => setRescan({ phase: "idle" })}
          onRegister={registerDiscovered}
        />
      )}

      {/* 重新扫描运行中提示 */}
      {rescan.phase === "running" && (
        <ScanRunningModal live={rescan.live} onClose={() => setRescan({ phase: "idle" })} />
      )}

      {/* 两级删除语义：一级「取消部署」 */}
      <Modal
        open={confirm?.kind === "revokeTool"}
        onClose={() => setConfirm(null)}
        title={t("library.revokeTitle")}
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>{t("common.holdOn")}</Button>
            <Button variant="primary" onClick={runConfirm}>
              {t("library.revokeOk")}
            </Button>
          </>
        }
      >
        {confirm?.kind === "revokeTool" && (
          <p>
            {t("library.revokeOne", {
              skill: confirm.skill.name,
              tool: toolById.get(confirm.toolId)?.displayName ?? confirm.toolId,
            })}
            <span className="font-medium text-ink">{t("library.revokeNote")}</span>
          </p>
        )}
      </Modal>

      {/* 两级删除语义：二级「删除 Skill（正本入回收站）」 */}
      <Modal
        open={confirm?.kind === "delete"}
        onClose={() => setConfirm(null)}
        title={t("library.deleteTitle")}
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>{t("common.cancel")}</Button>
            <Button variant="danger" onClick={runConfirm}>
              {t("library.deleteOk")}
            </Button>
          </>
        }
      >
        {confirm?.kind === "delete" && (
          <p>
            {t("library.deleteBodyPrefix", { skill: confirm.skill.name })}
            {confirm.toolIds.length > 0 && t("library.deleteBodyRevoke", { n: confirm.toolIds.length })}
            {t("library.deleteBodyTrash")}
            <span className="font-medium text-ink">{t("library.deleteBodyNote")}</span>
          </p>
        )}
      </Modal>
    </div>
  );
}
