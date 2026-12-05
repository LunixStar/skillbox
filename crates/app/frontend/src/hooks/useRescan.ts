/// 重新扫描流程 hook（从 LibraryPage 拆出以守住 600 行上限）：
/// 启动 / 订阅扫描事件 / 轮询兜底，并派生「未登记的发现目录」。
/// 库与部署数据直接走 react-query 缓存（与页面同一查询键，零额外 IPC）。

import { useEffect, useMemo, useState } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { ipcError, listenScanEvents, scanStart, scanStatus, type ScanProgress, type ScanReport } from "../api/ipc";
import { useLibrary, useTargets } from "../api/queries";
import { useToast } from "../components/Toast";
import { useI18n } from "../i18n";

export type RescanState =
  | { phase: "idle" }
  | { phase: "running"; live: ScanProgress | null }
  | { phase: "result"; report: ScanReport };

export function useRescan(): {
  rescan: RescanState;
  setRescan: (s: RescanState) => void;
  /// 扫描结果中尚未入库（library + targets 去重后）的发现目录。
  unregistered: ScanReport["skills"];
} {
  const library = useLibrary();
  const targets = useTargets();
  const toast = useToast();
  const { t } = useI18n();
  const [rescan, setRescan] = useState<RescanState>({ phase: "idle" });

  useEffect(() => {
    if (rescan.phase !== "running") {
      return;
    }
    let cancelled = false;
    let off: UnlistenFn | null = null;
    let timer = 0;
    const finish = (report: ScanReport) => {
      window.clearInterval(timer);
      if (!cancelled) {
        setRescan({ phase: "result", report });
      }
    };
    void (async () => {
      off = await listenScanEvents({
        onProgress: (p) => setRescan({ phase: "running", live: p }),
        onDone: finish,
        onError: (m) => {
          window.clearInterval(timer);
          if (!cancelled) {
            setRescan({ phase: "idle" });
            toast.show(t("common.scanFailed", { msg: m }), "danger");
          }
        },
      });
      const st = await scanStatus();
      if (cancelled) {
        return;
      }
      if (!st.running && !st.report) {
        try {
          await scanStart();
        } catch (e) {
          setRescan({ phase: "idle" });
          toast.show(ipcError(e), "danger");
        }
      } else if (!st.running && st.report) {
        finish(st.report);
      }
      timer = window.setInterval(() => {
        void scanStatus()
          .then((s) => {
            if (cancelled || s.running) {
              return;
            }
            if (s.report) {
              finish(s.report);
            }
          })
          .catch(() => {});
      }, 1200);
    })();
    return () => {
      cancelled = true;
      off?.();
      window.clearInterval(timer);
    };
  }, [rescan.phase, toast, t]);

  const unregistered = useMemo(() => {
    if (rescan.phase !== "result") {
      return [];
    }
    const known = new Set<string>();
    for (const s of library.data ?? []) {
      known.add(s.canonicalPath);
    }
    for (const x of targets.data ?? []) {
      known.add(x.path);
    }
    return rescan.report.skills.filter((s) => !known.has(s.path));
  }, [rescan, library.data, targets.data]);

  return { rescan, setRescan, unregistered };
}
