/// 维护面板（K1 / K2 / K3，§8 / §9.4）：回收站恢复 · 缓存清理 · 日志导出。
/// 从 ToolboxPage 拆出以守住 600 行上限；删除类操作一律先 dry_run 预览
/// 再确认执行（§8 硬约束）；日志导出返回 zip 路径并可一键打开目录。

import { useState } from "react";
import { FileDown, FolderOpen, HardDrive, RotateCcw, Trash2 } from "lucide-react";
import { ipcError, type CacheClearReport } from "../api/ipc";
import {
  useCacheClear,
  useCacheInspect,
  useLogsExport,
  useOpenPath,
  useTrashList,
  useTrashRestore,
} from "../api/queries";
import { useToast } from "./Toast";
import { Button, Modal, Skeleton } from "./ui";
import { useI18n } from "../i18n";

/// 人类可读的字节数（KB 起步，保留 1 位小数）。
function formatBytes(n: number): string {
  if (n < 1024) {
    return `${n} B`;
  }
  if (n < 1024 * 1024) {
    return `${(n / 1024).toFixed(1)} KB`;
  }
  if (n < 1024 * 1024 * 1024) {
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// ---------------------------------------------------------------------------
// 回收站（K2）：trash_list + trash_restore（仅恢复到中央库）
// ---------------------------------------------------------------------------

function TrashSection() {
  const trash = useTrashList();
  const restore = useTrashRestore();
  const toast = useToast();
  const { t } = useI18n();
  const entries = trash.data ?? [];

  function restoreOne(slot: string, name: string) {
    restore.mutate(
      { slot, name, dryRun: false },
      {
        onSuccess: () => toast.show(t("toolbox.trashRestoredToast", { name }), "success"),
        onError: (e) => toast.show(ipcError(e), "danger"),
      },
    );
  }

  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5">
        <Trash2 size={14} className="text-primary" />
        <h4 className="text-xs font-semibold text-ink">{t("toolbox.trashTitle")}</h4>
        <span className="text-xs text-ink-faint">{`(${entries.length})`}</span>
      </div>
      <div className="mt-2 max-h-52 space-y-1.5 overflow-y-auto">
        {trash.isLoading ? (
          [0, 1].map((i) => <Skeleton key={i} className="h-9 w-full rounded-[8px]" />)
        ) : entries.length === 0 ? (
          <p className="text-xs text-ink-faint">{t("toolbox.trashEmpty")}</p>
        ) : (
          entries.map((e) => (
            <div key={`${e.slot}/${e.name}`} className="flex items-center gap-2 rounded-[8px] bg-surface px-2.5 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs text-ink" title={e.name}>{e.name}</span>
                <span className="block text-[11px] leading-4 text-ink-faint">
                  {t("toolbox.trashMeta", { size: formatBytes(e.sizeBytes) })}
                </span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={restore.isPending}
                onClick={() => restoreOne(e.slot, e.name)}
              >
                <RotateCcw size={12} />
                {t("toolbox.trashRestore")}
              </Button>
            </div>
          ))
        )}
      </div>
      <p className="mt-1.5 text-[11px] leading-4 text-ink-faint">{t("toolbox.trashHint")}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 缓存（K3）：cache_inspect + cache_clear（dry-run 预览 → 确认执行）
// ---------------------------------------------------------------------------

function CacheSection() {
  const cache = useCacheInspect();
  const clear = useCacheClear();
  const toast = useToast();
  const { t } = useI18n();
  /// 待确认的清理意图：names = null 清全部；预览报告来自 dry-run。
  const [preview, setPreview] = useState<{ names: string[] | null; report: CacheClearReport } | null>(null);
  const entries = cache.data ?? [];

  /// 先 dry_run 预览（零写入），Modal 里确认后再真实执行。
  function requestClear(names: string[] | null) {
    clear.mutate(
      { names, dryRun: true },
      {
        onSuccess: (report) => setPreview({ names, report }),
        onError: (e) => toast.show(ipcError(e), "danger"),
      },
    );
  }

  function runClear() {
    if (!preview) {
      return;
    }
    const { names } = preview;
    clear.mutate(
      { names, dryRun: false },
      {
        onSuccess: (report) => {
          setPreview(null);
          toast.show(
            t("toolbox.cacheClearedToast", { n: report.removed.length, size: formatBytes(report.freedBytes) }),
            "success",
          );
        },
        onError: (e) => toast.show(ipcError(e), "danger"),
      },
    );
  }

  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5">
        <HardDrive size={14} className="text-primary" />
        <h4 className="text-xs font-semibold text-ink">{t("toolbox.cacheTitle")}</h4>
        <span className="text-xs text-ink-faint">{`(${entries.length})`}</span>
        <div className="flex-1" />
        <Button variant="ghost" size="sm" disabled={clear.isPending || entries.length === 0} onClick={() => requestClear(null)}>
          {t("toolbox.cacheClearAll")}
        </Button>
      </div>
      <div className="mt-2 max-h-52 space-y-1.5 overflow-y-auto">
        {cache.isLoading ? (
          [0, 1].map((i) => <Skeleton key={i} className="h-9 w-full rounded-[8px]" />)
        ) : entries.length === 0 ? (
          <p className="text-xs text-ink-faint">{t("toolbox.cacheEmpty")}</p>
        ) : (
          entries.map((e) => (
            <div key={e.name} className="flex items-center gap-2 rounded-[8px] bg-surface px-2.5 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs text-ink" title={e.name}>{e.name}</span>
                <span className="block text-[11px] leading-4 text-ink-faint">{formatBytes(e.sizeBytes)}</span>
              </span>
              <Button variant="ghost" size="sm" disabled={clear.isPending} onClick={() => requestClear([e.name])}>
                {t("toolbox.cacheClearOne")}
              </Button>
            </div>
          ))
        )}
      </div>
      <p className="mt-1.5 text-[11px] leading-4 text-ink-faint">{t("toolbox.cacheHint")}</p>

      {/* 清理确认：dry-run 报告（将删除项 + 释放字节数） */}
      <Modal
        open={preview !== null}
        onClose={() => setPreview(null)}
        title={t("toolbox.cacheConfirmTitle")}
        footer={
          <>
            <Button onClick={() => setPreview(null)}>{t("common.cancel")}</Button>
            <Button variant="danger" disabled={clear.isPending} onClick={runClear}>
              {t("toolbox.cacheConfirmOk")}
            </Button>
          </>
        }
      >
        {preview && (
          <p>
            {t("toolbox.cacheConfirmBody", {
              n: preview.report.removed.length,
              size: formatBytes(preview.report.freedBytes),
            })}
          </p>
        )}
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 日志导出（K1，§9.4）：zip 落盘 logs/，返回路径并可打开目录
// ---------------------------------------------------------------------------

function LogsSection() {
  const exportLogs = useLogsExport();
  const openPath = useOpenPath();
  const toast = useToast();
  const { t } = useI18n();
  /// 最近一次导出结果（zip 路径）；失败 / 未导出为 null。
  const [lastPath, setLastPath] = useState<string | null>(null);

  function runExport() {
    exportLogs.mutate(undefined, {
      onSuccess: (path) => {
        setLastPath(path);
        toast.show(t("toolbox.logsExportedToast", { path }), "success");
      },
      onError: (e) => toast.show(ipcError(e), "danger"),
    });
  }

  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5">
        <FileDown size={14} className="text-primary" />
        <h4 className="text-xs font-semibold text-ink">{t("toolbox.logsTitle")}</h4>
      </div>
      <p className="mt-2 text-xs leading-5 text-ink-secondary">{t("toolbox.logsHint")}</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Button variant="secondary" size="sm" disabled={exportLogs.isPending} onClick={runExport}>
          <FileDown size={13} className={exportLogs.isPending ? "animate-pulse" : ""} />
          {exportLogs.isPending ? t("toolbox.logsExporting") : t("toolbox.logsExport")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={openPath.isPending}
          onClick={() => openPath.mutate("logs", { onError: (e) => toast.show(ipcError(e), "danger") })}
        >
          <FolderOpen size={13} />
          {t("toolbox.logsOpenDir")}
        </Button>
      </div>
      {lastPath && (
        <p className="mt-1.5 break-all font-mono text-[11px] leading-4 text-ink-faint" title={lastPath}>
          {t("toolbox.logsLastPath", { path: lastPath })}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 面板
// ---------------------------------------------------------------------------

export default function MaintenanceKit() {
  const { t } = useI18n();
  return (
    <section className="sb-card p-4">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold text-ink">{t("toolbox.maintTitle")}</h3>
        <p className="text-xs text-ink-faint">{t("toolbox.maintSubtitle")}</p>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-4 border-t border-line pt-3 md:grid-cols-3">
        <TrashSection />
        <CacheSection />
        <LogsSection />
      </div>
    </section>
  );
}
