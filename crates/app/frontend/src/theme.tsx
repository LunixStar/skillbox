/// 主题（REVIEW C.2 #9）：深浅双主题，令牌正本在 index.css 的 CSS 变量。
/// 本文件只负责「settings 表 `theme` 键 → `<html data-theme>`」的同步，
/// 持久化与语言（i18n/index.tsx）同款：读取失败回退浅色，写入失败不阻断。

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { settingsGet, settingsSet } from "./api/ipc";

export type Theme = "light" | "dark";

const THEME_KEY = "theme";

interface ThemeApi {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeApi | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("light");

  useEffect(() => {
    let cancelled = false;
    settingsGet(THEME_KEY)
      .then((v) => {
        if (!cancelled && (v === "light" || v === "dark")) {
          setThemeState(v);
        }
      })
      .catch(() => {
        /* 设置表不可用则维持默认浅色 */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 主题变化 → <html data-theme>（index.css 的深色令牌覆盖挂在该属性上）。
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    settingsSet({ key: THEME_KEY, value: next, dryRun: false }).catch(() => {
      /* 持久化失败不阻断切换（会话内仍生效） */
    });
  }, []);

  const api = useMemo<ThemeApi>(() => ({ theme, setTheme }), [theme, setTheme]);

  return <ThemeContext.Provider value={api}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeApi {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme 必须在 ThemeProvider 内使用");
  }
  return ctx;
}
