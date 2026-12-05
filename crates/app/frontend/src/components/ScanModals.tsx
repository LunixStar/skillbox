/// 技能库扫描对话框（结果 / 运行中）+ 标签过滤弹层：
/// 从 LibraryPage 拆出以守住 600 行上限。

import { useMemo } from "react";
import type { ScanProgress, ScanReport } from "../api/ipc";
import { useTags } from "../api/queries";
import { useI18n } from "../i18n";
import { Button, EmptyState, Modal, Skeleton } from "./ui";

interface ScanResultModalProps {
  report: ScanReport;
  /// 已入库（library + targets 去重后）仍未登记的发现目录。
  unregistered: ScanReport["skills"];
  onClose: () => void;
  onRegister: (path: string, name: string | null) => void;
}

export function ScanResultModal({ report, unregistered, onClose, onRegister }: ScanResultModalProps) {
  const { t } = useI18n();
  return (
    <Modal open onClose={onClose} title={t("library.scanDoneTitle")} footer={<Button variant="primary" onClick={onClose}>{t("common.close")}</Button>}>
      <p>
        {t("library.scanDoneBody", {
          total: report.skills.length,
          known: report.skills.length - unregistered.length,
        })}
        {report.skills.length - unregistered.length > 0 && t("library.scanDoneKnownNote")}
      </p>
      {unregistered.length > 0 && (
        <div className="mt-3 space-y-1.5">
          <p className="text-xs text-ink-faint">{t("library.scanDoneUnregistered")}</p>
          <div className="max-h-44 space-y-1 overflow-y-auto">
            {unregistered.map((s) => (
              <div key={s.path} className="flex items-center gap-2 rounded-[8px] bg-surface px-2.5 py-1.5">
                <span className="min-w-0 flex-1 truncate text-xs text-ink">{s.name ?? s.dirName}</span>
                <Button size="sm" onClick={() => onRegister(s.path, s.name)}>
                  {t("library.register")}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

export function ScanRunningModal({ live, onClose }: { live: ScanProgress | null; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal open onClose={onClose} title={t("library.scanRunningTitle")}>
      <div className="sb-pulse h-1.5 w-full overflow-hidden rounded-full bg-line">
        <div className="h-full w-1/3 rounded-full bg-primary" />
      </div>
      <p className="mt-3">
        {live
          ? t("library.scanRunningProgress", { scanned: live.scanned, found: live.found })
          : t("library.scanStarting")}
      </p>
    </Modal>
  );
}

interface TagFilterModalProps {
  open: boolean;
  onClose: () => void;
  /// 当前选中的标签（多选 AND 语义：skill 需全部命中）。
  selected: string[];
  onToggle: (tag: string) => void;
  onClear: () => void;
}

/// 标签过滤弹层（K4）：全库标签去重排序 → 多选 chips，实时过滤列表。
/// 无标签时诚实空态（提示先在详情页给 Skill 打标签）。
export function TagFilterModal({ open, onClose, selected, onToggle, onClear }: TagFilterModalProps) {
  const tags = useTags();
  const { t } = useI18n();
  /// 全库标签去重（保持首个出现顺序；skill_tags 行已按 tag 排序）。
  const all = useMemo(() => [...new Set((tags.data ?? []).map((r) => r.tag))], [tags.data]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("library.tagFilterTitle")}
      footer={
        <Button variant="secondary" disabled={selected.length === 0} onClick={onClear}>
          {t("library.tagFilterClear")}
        </Button>
      }
    >
      {tags.isLoading ? (
        <div className="space-y-1.5">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-6 w-full rounded-btn" />
          ))}
        </div>
      ) : all.length === 0 ? (
        <EmptyState title={t("library.noTagsTitle")} description={t("library.noTagsDesc")} />
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {all.map((tag) => {
            const active = selected.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                className={`rounded-btn border px-2.5 py-1 text-xs transition-colors duration-120 ${
                  active
                    ? "border-primary bg-primary-soft font-medium text-primary-active"
                    : "border-line bg-page text-ink-secondary hover:bg-surface"
                }`}
                onClick={() => onToggle(tag)}
              >
                {tag}
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
