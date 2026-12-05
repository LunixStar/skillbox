/// 预设条（REVIEW C.2 #6）：预设胶囊行，位于技能库过滤栏下方——
/// 点击胶囊 = 勾选其成员并进入批量模式；× = 二次确认后删除。
/// 空预设列表不渲染（首条预设由批量模式的「存为预设」创建）。

import { useState } from "react";
import { Layers, X } from "lucide-react";
import type { PresetRow } from "../api/ipc";
import { Button, Modal } from "./ui";
import { useI18n } from "../i18n";

interface PresetBarProps {
  presets: PresetRow[];
  onApply: (preset: PresetRow) => void;
  onDelete: (name: string) => void;
}

export default function PresetBar({ presets, onApply, onDelete }: PresetBarProps) {
  const { t } = useI18n();
  const [pendingDelete, setPendingDelete] = useState<PresetRow | null>(null);

  if (presets.length === 0) {
    return null;
  }

  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="flex items-center gap-1 text-xs text-ink-faint">
          <Layers size={12} />
          {t("library.presetBarLabel")}
        </span>
        {presets.map((p) => (
          <span
            key={p.name}
            className="group flex items-center gap-1 rounded-tag border border-line bg-primary-soft py-0.5 pl-2.5 pr-1 text-xs text-primary-active transition-colors duration-120"
          >
            <button
              type="button"
              title={t("library.presetApplyHint", { n: p.skillIds.length })}
              className="font-medium"
              onClick={() => onApply(p)}
            >
              {p.name}
              <span className="ml-1 text-primary-active/80">{p.skillIds.length}</span>
            </button>
            <button
              type="button"
              aria-label={t("library.presetDelete")}
              className="rounded-full p-0.5 text-ink-faint transition-colors duration-120 hover:bg-page hover:text-danger"
              onClick={() => setPendingDelete(p)}
            >
              <X size={11} />
            </button>
          </span>
        ))}
      </div>

      {/* 删除预设二次确认 */}
      <Modal
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        title={t("library.presetDeleteTitle")}
        footer={
          <>
            <Button onClick={() => setPendingDelete(null)}>{t("common.cancel")}</Button>
            <Button
              variant="danger"
              onClick={() => {
                if (pendingDelete) {
                  onDelete(pendingDelete.name);
                }
                setPendingDelete(null);
              }}
            >
              {t("library.presetDeleteOk")}
            </Button>
          </>
        }
      >
        <p>{t("library.presetDeleteBody", { name: pendingDelete?.name ?? "" })}</p>
      </Modal>
    </>
  );
}
