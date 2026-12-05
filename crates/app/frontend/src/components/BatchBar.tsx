/// 批量操作条（REVIEW C.2 #8）：批量选择模式下滑入库底部——
/// 「部署到…」（可部署工具弹层）、「存为预设」（命名弹窗）与退出。
/// 批量部署 = 前端逐 skill 循环既有 deploy_apply（命令面零新增，§8 封顶）；
/// 批量撤销不做（安全纪律：撤销必须逐项确认）。

import { useEffect, useRef, useState } from "react";
import { Rocket, Save, X } from "lucide-react";
import type { ToolDto } from "../api/ipc";
import ToolIcon from "./ToolIcon";
import { useToast } from "./Toast";
import { Button, Modal } from "./ui";
import { useI18n } from "../i18n";

interface BatchBarProps {
  /// 已选 skill 数。
  count: number;
  /// 可部署（已启用 + 已安装）工具。
  deployableTools: ToolDto[];
  /// 批量部署 / 存预设进行中（父级置位，按钮禁用防重入）。
  busy: boolean;
  onDeployTo: (toolId: string) => void;
  onSavePreset: (name: string) => void;
  onExit: () => void;
}

export default function BatchBar({ count, deployableTools, busy, onDeployTo, onSavePreset, onExit }: BatchBarProps) {
  const { t } = useI18n();
  const toast = useToast();
  const [showTools, setShowTools] = useState(false);
  const [showSave, setShowSave] = useState(false);
  const [presetName, setPresetName] = useState("");
  const toolsRef = useRef<HTMLDivElement>(null);

  // 点击弹层外关闭工具列表。
  useEffect(() => {
    if (!showTools) {
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (toolsRef.current && !toolsRef.current.contains(e.target as Node)) {
        setShowTools(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showTools]);

  function confirmSave() {
    const name = presetName.trim();
    if (!name) {
      toast.show(t("library.presetEmpty"), "danger");
      return;
    }
    onSavePreset(name);
    setPresetName("");
    setShowSave(false);
  }

  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-8">
        <div className="sb-pop-enter pointer-events-auto flex items-center gap-2 rounded-card border border-line bg-page px-3 py-2 shadow-lg">
          <span className="text-sm font-medium text-ink">
            {t("library.batchSelected", { n: count })}
          </span>
          <div className="relative" ref={toolsRef}>
            <Button
              variant="primary"
              size="sm"
              disabled={busy || count === 0 || deployableTools.length === 0}
              onClick={() => setShowTools((v) => !v)}
            >
              <Rocket size={13} />
              {t("library.batchDeployTo")}
            </Button>
            {showTools && (
              <div className="absolute bottom-full left-0 z-50 mb-2 w-64 overflow-hidden rounded-card border border-line bg-page shadow-lg">
                {deployableTools.map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors duration-120 hover:bg-surface"
                    onClick={() => {
                      setShowTools(false);
                      onDeployTo(tool.id);
                    }}
                  >
                    <ToolIcon icon={tool.icon} name={tool.displayName} size={20} />
                    <span className="min-w-0 flex-1 truncate text-sm text-ink">{tool.displayName}</span>
                    <span className="text-xs text-ink-faint">{t("library.deployAction")}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <Button variant="secondary" size="sm" disabled={busy || count === 0} onClick={() => setShowSave(true)}>
            <Save size={13} />
            {t("library.savePreset")}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onExit}>
            <X size={13} />
            {t("library.batchExit")}
          </Button>
        </div>
      </div>

      {/* 存为预设：命名弹窗（重名 = 覆盖，由后端 upsert 语义保证） */}
      <Modal
        open={showSave}
        onClose={() => setShowSave(false)}
        title={t("library.savePreset")}
        footer={
          <>
            <Button onClick={() => setShowSave(false)}>{t("common.cancel")}</Button>
            <Button variant="primary" disabled={busy || presetName.trim().length === 0} onClick={confirmSave}>
              {t("common.save")}
            </Button>
          </>
        }
      >
        <input
          value={presetName}
          onChange={(e) => setPresetName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              confirmSave();
            }
          }}
          placeholder={t("library.presetNameLabel")}
          maxLength={64}
          className="h-9 w-full rounded-btn border border-line bg-surface px-3 text-sm text-ink placeholder:text-ink-faint focus:border-primary focus:outline-none"
        />
        <p className="mt-2 text-xs leading-5 text-ink-faint">{t("library.presetSaveHint")}</p>
      </Modal>
    </>
  );
}
