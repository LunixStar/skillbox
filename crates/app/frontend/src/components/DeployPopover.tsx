/// 部署弹出面板（REVIEW v1.1 #2）：固定定位轻量 Popover——
/// 列出全部可部署工具（品牌图标 + 名称 + 形态短标），点击未部署项立即部署、
/// 点击已部署项走撤销确认；替代 v1.0 卡片内 2 字符 chip 墙
///（7+ chips 溢出 240px 卡片、语义模糊、部署与撤销混点在同一面墙里）。
/// 部署成功后不关闭面板：targets 失效重拉，行状态实时翻转为「已部署」。

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Check } from "lucide-react";
import type { SkillMeta, ToolDto } from "../api/ipc";
import ToolIcon from "./ToolIcon";
import { useI18n } from "../i18n";

const POPOVER_W = 304;
const GAP = 6;
const EDGE = 8;
/// 高度估算（列表 ≤ 8 行 + 头尾），用于下方空间不足时向上翻转。
const POPOVER_H_EST = 360;

const FORM_SHORT_KEY: Record<ToolDto["formFactor"], string> = {
  cli: "tools.short.cli",
  ide: "tools.short.ide",
  editorPlugin: "tools.short.editorPlugin",
  terminalTui: "tools.short.terminalTui",
  desktopAssistant: "tools.short.desktopAssistant",
};

interface Row {
  tool: ToolDto;
  deployed: boolean;
  /// 只读来源：行仅可撤销，不可新增部署（后端另有硬守卫）。
  disabled: boolean;
}

interface DeployPopoverProps {
  skill: SkillMeta;
  /// 锚点（按钮左下角，视口坐标）。
  anchor: { x: number; y: number };
  /// 可部署（已启用 + 已安装）工具。
  deployableTools: ToolDto[];
  /// 全部工具索引（解析「已部署但当前不可部署」行的名称/图标）。
  toolById: Map<string, ToolDto>;
  deployedIds: Set<string>;
  readOnly: boolean;
  onClose: () => void;
  onDeploy: (toolId: string) => void;
  onRevoke: (toolId: string) => void;
}

export default function DeployPopover({
  skill,
  anchor,
  deployableTools,
  toolById,
  deployedIds,
  readOnly,
  onClose,
  onDeploy,
  onRevoke,
}: DeployPopoverProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({});

  // 行集合 = 可部署工具 ∪ 已部署工具（已部署但被停用的工具仍可撤销）。
  const rows: Row[] = (() => {
    const out: Row[] = deployableTools.map((tool) => ({
      tool,
      deployed: deployedIds.has(tool.id),
      disabled: readOnly && !deployedIds.has(tool.id),
    }));
    const seen = new Set(deployableTools.map((x) => x.id));
    for (const id of deployedIds) {
      if (!seen.has(id)) {
        const tool = toolById.get(id);
        if (tool) {
          out.push({ tool, deployed: true, disabled: false });
        }
      }
    }
    return out;
  })();

  // 定位：向下展开；下方放不下 / 超右缘时翻转与夹取。
  useEffect(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.min(Math.max(anchor.x, EDGE), vw - POPOVER_W - EDGE);
    const openUp = anchor.y + POPOVER_H_EST > vh - EDGE;
    setStyle(
      openUp
        ? { left, bottom: vh - anchor.y + GAP }
        : { left, top: anchor.y + GAP },
    );
  }, [anchor.x, anchor.y]);

  // 点击面板外 / Esc 关闭。
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      style={{ ...style, width: POPOVER_W }}
      className="fixed z-50 flex max-h-[min(420px,calc(100vh-24px))] flex-col overflow-hidden rounded-card border border-line bg-page shadow-lg"
    >
      <div className="border-b border-line px-3 py-2.5">
        <div className="truncate text-sm font-semibold text-ink">
          {t("library.deployPanelTitle", { skill: skill.name })}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {rows.length === 0 ? (
          <p className="px-3 py-4 text-xs leading-5 text-ink-secondary">
            {t("library.deployPanelEmpty")}
          </p>
        ) : (
          rows.map(({ tool, deployed, disabled }) => (
            <button
              key={tool.id}
              type="button"
              disabled={disabled}
              title={disabled ? t("library.deployPanelReadOnly") : tool.displayName}
              className={[
                "flex w-full items-center gap-2.5 px-3 py-1.5 text-left transition-colors duration-120",
                disabled
                  ? "cursor-not-allowed opacity-50"
                  : "hover:bg-surface",
              ].join(" ")}
              onClick={(e) => {
                e.stopPropagation();
                if (deployed) {
                  onRevoke(tool.id);
                } else {
                  onDeploy(tool.id);
                }
              }}
            >
              <ToolIcon icon={tool.icon} name={tool.displayName} size={22} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">{tool.displayName}</span>
                <span className="block text-[11px] text-ink-faint">{t(FORM_SHORT_KEY[tool.formFactor])}</span>
              </span>
              {deployed ? (
                <span className="flex items-center gap-1 rounded-tag bg-primary-soft px-1.5 py-0.5 text-[11px] font-medium text-primary-active">
                  <Check size={11} />
                  {t("library.deployedTag")}
                </span>
              ) : (
                <span className="text-xs text-ink-faint">{t("library.deployAction")}</span>
              )}
            </button>
          ))
        )}
      </div>
      <div className="border-t border-line px-3 py-2 text-[11px] leading-4 text-ink-faint">
        {t("library.deployPanelHint")}
      </div>
    </div>
  );
}
