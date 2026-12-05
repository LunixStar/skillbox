/// 无边框窗口自定义标题栏（REVIEW v1.1 #3）：整条 data-tauri-drag-region
/// 可拖动 / 双击最大化还原 / 拖至屏幕边缘触发系统 Snap（tao 内建）；
/// 右侧最小化 · 最大化/还原 · 关闭三键走 @tauri-apps/api/window。
/// 应用名与副标题从侧边栏头部上移至此（避免与标题栏重复）。

import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { useI18n } from "../i18n";

/// 窗控按钮基类：40px 高、44px 宽的命中区，贴近系统标题栏手感。
const CTRL_BTN =
  "flex h-10 w-11 items-center justify-center text-ink-secondary transition-colors duration-120";

export default function TitleBar() {
  const { t } = useI18n();
  const [maximized, setMaximized] = useState(false);

  // 最大化状态跟随窗口尺寸变化（还原 / 贴边 Snap / 系统按键均覆盖）。
  useEffect(() => {
    const win = getCurrentWindow();
    let un: (() => void) | undefined;
    let cancelled = false;
    const update = () => {
      void win
        .isMaximized()
        .then((m) => {
          if (!cancelled) {
            setMaximized(m);
          }
        })
        .catch(() => {});
    };
    update();
    void win
      .onResized(update)
      .then((u) => {
        if (cancelled) {
          u();
        } else {
          un = u;
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      un?.();
    };
  }, []);

  return (
    <div
      data-tauri-drag-region
      className="flex h-10 shrink-0 select-none items-center border-b border-line bg-page pl-4"
    >
      <span data-tauri-drag-region className="text-sm font-semibold text-ink">
        SkillBox
      </span>
      <span data-tauri-drag-region className="ml-2 truncate text-xs text-ink-faint">
        {t("sidebar.subtitle")}
      </span>
      <div data-tauri-drag-region className="flex-1" />
      <div className="flex items-stretch">
        <button
          type="button"
          aria-label={t("titlebar.minimize")}
          title={t("titlebar.minimize")}
          className={`${CTRL_BTN} hover:bg-surface hover:text-ink`}
          onClick={() => void getCurrentWindow().minimize()}
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          aria-label={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
          title={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
          className={`${CTRL_BTN} hover:bg-surface hover:text-ink`}
          onClick={() => void getCurrentWindow().toggleMaximize()}
        >
          {maximized ? <Copy size={13} /> : <Square size={12} />}
        </button>
        <button
          type="button"
          aria-label={t("titlebar.close")}
          title={t("titlebar.close")}
          className={`${CTRL_BTN} hover:bg-[#e81123] hover:text-white`}
          onClick={() => void getCurrentWindow().close()}
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
