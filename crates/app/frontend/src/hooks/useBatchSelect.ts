/// 批量选择 + 预设动作（REVIEW C.2 #6/#8）：选择模式状态与
/// 批量部署（逐 skill 循环既有 deploy_apply，命令面零新增）、
/// 存 / 删预设的统一入口。批量撤销不做（安全纪律：撤销必须逐项确认）。

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ipcError } from "../api/ipc";
import { queryKeys, useDeployApply, usePresetMut } from "../api/queries";
import { useToast } from "../components/Toast";
import { useI18n } from "../i18n";

export function useBatchSelect() {
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);

  const deployApply = useDeployApply();
  const presetMut = usePresetMut();
  const toast = useToast();
  const qc = useQueryClient();
  const { t } = useI18n();

  function toggleSelect(id: number) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function enterSelectMode(ids?: number[]) {
    setSelectMode(true);
    if (ids) {
      setSelectedIds(ids);
    }
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds([]);
  }

  /// 批量部署：失败不中断（逐项统计），结束后统一 toast。
  async function batchDeployTo(toolId: string) {
    setBatchBusy(true);
    let ok = 0;
    let fail = 0;
    for (const id of selectedIds) {
      try {
        await deployApply.mutateAsync({
          skillId: id,
          tools: [toolId],
          mode: "symlink",
          overwrite: false,
          dryRun: false,
        });
        ok++;
      } catch {
        fail++;
      }
    }
    setBatchBusy(false);
    toast.show(
      fail === 0
        ? t("library.batchDeployToast", { n: ok })
        : t("library.batchDeployPartial", { ok, fail }),
      fail === 0 ? "success" : "danger",
    );
    void qc.invalidateQueries({ queryKey: queryKeys.targets });
  }

  /// 存为预设（重名覆盖，后端 upsert 语义）；成功后退出批量模式。
  function savePreset(name: string) {
    setBatchBusy(true);
    presetMut.mutate(
      { action: "upsert", name, skillIds: selectedIds, dryRun: false },
      {
        onSuccess: () => {
          setBatchBusy(false);
          toast.show(t("library.presetSaveOk", { name }), "success");
          exitSelectMode();
        },
        onError: (e) => {
          setBatchBusy(false);
          toast.show(ipcError(e), "danger");
        },
      },
    );
  }

  function deletePreset(name: string) {
    presetMut.mutate(
      { action: "delete", name, skillIds: null, dryRun: false },
      {
        onSuccess: () => toast.show(t("library.presetDeleteToast", { name }), "success"),
        onError: (e) => toast.show(ipcError(e), "danger"),
      },
    );
  }

  return {
    selectMode,
    selectedIds,
    batchBusy,
    toggleSelect,
    enterSelectMode,
    exitSelectMode,
    batchDeployTo,
    savePreset,
    deletePreset,
  };
}
