/// 应用根：首启判定（settings `first_run.done`）→ 首次运行向导 / 主框架。
/// 无边框窗口：自绘标题栏常驻最顶（首启向导同样可拖动 / 最小化 / 关闭）。

import HighlightBar from "./components/HighlightBar";
import { Skeleton } from "./components/ui";
import FirstRun from "./first-run/FirstRun";
import MainShell from "./shell/MainShell";
import TitleBar from "./shell/TitleBar";
import { useFirstRunDone } from "./api/queries";

export default function App() {
  const firstRun = useFirstRunDone();

  return (
    <div className="flex h-screen flex-col bg-surface">
      {/* 无边框窗口自绘标题栏（REVIEW v1.1 #3） */}
      <TitleBar />
      {/* 标题栏下 2px 渐变高光条（§11.1，纯 CSS） */}
      <HighlightBar />
      {firstRun.isLoading ? (
        <div className="flex flex-1 items-center justify-center">
          <Skeleton className="h-24 w-96 rounded-card" />
        </div>
      ) : firstRun.data === "true" ? (
        <MainShell />
      ) : (
        <FirstRun />
      )}
    </div>
  );
}
