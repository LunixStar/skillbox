// 项目级工作区数据流：项目根读写、项目扫描、项目技能收编、项目部署。
// 只扩展现有 IPC 命令参数，命令面保持 36/36。

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  libraryInstallLocal,
  settingsGet,
  settingsSet,
  type ScanReport,
} from "../api/ipc";
import { queryKeys } from "../api/queries";
import { scanStart, scanStatus } from "../api/ipc";

export const PROJECT_ROOT_KEY = "project.root";

export function useProjectRoot() {
  return useQuery({
    queryKey: queryKeys.projectRoot,
    queryFn: () => settingsGet(PROJECT_ROOT_KEY),
    staleTime: Infinity,
  });
}

export function useSetProjectRoot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (path: string) =>
      settingsSet({ key: PROJECT_ROOT_KEY, value: path, dryRun: false }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.projectRoot });
      void qc.invalidateQueries({ queryKey: queryKeys.library });
      void qc.invalidateQueries({ queryKey: queryKeys.targets });
    },
  });
}

export function useProjectRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (path: string) =>
      libraryInstallLocal({ path, name: null, keepInPlace: true, dryRun: false }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.library });
      void qc.invalidateQueries({ queryKey: queryKeys.targets });
    },
  });
}

export function useProjectScan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => scanStart("project"),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.projectRoot });
    },
  });
}

export function projectScanSummary(report: ScanReport | null | undefined, root: string | null | undefined) {
  if (!report || !root) {
    return [];
  }
  const prefix = root.replace(/[\\/]+$/, "");
  return report.skills.filter((s) =>
    s.path === prefix || s.path.startsWith(`${prefix}\\`) || s.path.startsWith(`${prefix}/`),
  );
}

export function useProjectScanStatus() {
  return useQuery({
    queryKey: ["projectScanStatus"],
    queryFn: scanStatus,
    refetchInterval: 1200,
  });
}
