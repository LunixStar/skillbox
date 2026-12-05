/// 只读双栏 diff（REVIEW C.2 #7）：本地正本 SKILL.md vs 上游远端最新
/// （`UpdateCheckOutcome.upstreamSkillMd`，≤256 KiB）。SKILL.md 层面的
/// 轻量行对齐（LCS），大文件（>1200 行）降级为原始双栏不再逐行标色。
/// 纯只读：不提供任何写操作，应用更新仍走详情页的确认流程。

import { useMemo } from "react";
import { useI18n } from "../i18n";
import { Modal } from "./ui";

/// 行对齐计算上限：超过即跳过 LCS（降级为原始双栏），避免大文件卡顿。
const DIFF_LINE_LIMIT = 1200;

interface DiffOp {
  type: "same" | "add" | "del";
  text: string;
}

interface DiffRow {
  left: DiffOp | null;
  right: DiffOp | null;
}

/// LCS 行 diff：`a` = 本地行，`b` = 上游行。
function lineDiff(a: string[], b: string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] =
        a[i] === b[j]
          ? dp[(i + 1) * w + j + 1] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
      ops.push({ type: "del", text: a[i] });
      i++;
    } else {
      ops.push({ type: "add", text: b[j] });
      j++;
    }
  }
  while (i < n) {
    ops.push({ type: "del", text: a[i] });
    i++;
  }
  while (j < m) {
    ops.push({ type: "add", text: b[j] });
    j++;
  }
  return ops;
}

/// 对齐行：删除与紧随的新增同行配对，其余独占一行。
function toRows(ops: DiffOp[]): DiffRow[] {
  const rows: DiffRow[] = [];
  let k = 0;
  while (k < ops.length) {
    const op = ops[k];
    if (op.type === "same") {
      rows.push({ left: op, right: op });
      k++;
    } else if (op.type === "del") {
      const next = ops[k + 1];
      if (next && next.type === "add") {
        rows.push({ left: op, right: next });
        k += 2;
      } else {
        rows.push({ left: op, right: null });
        k++;
      }
    } else {
      rows.push({ left: null, right: op });
      k++;
    }
  }
  return rows;
}

function cellClass(op: DiffOp | null): string {
  if (!op) {
    return "bg-surface";
  }
  if (op.type === "del") {
    return "sb-diff-del";
  }
  if (op.type === "add") {
    return "sb-diff-add";
  }
  return "";
}

function Pane({ title, rows, side }: { title: string; rows: DiffRow[]; side: "left" | "right" }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[8px] border border-line">
      <div className="shrink-0 border-b border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary">
        {title}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.map((row, i) => {
          const op = side === "left" ? row.left : row.right;
          return (
            <div
              key={i}
              className={`flex whitespace-pre-wrap break-all px-3 py-px font-mono text-xs leading-5 ${cellClass(op)}`}
            >
              {op ? op.text || "\u00A0" : "\u00A0"}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface DiffModalProps {
  open: boolean;
  onClose: () => void;
  skillName: string;
  /// 本地正本文本（SKILL.md 全文）。
  localText: string;
  /// 上游文本；null / 空串 = 不可得（提示后不可开）。
  upstreamText: string | null;
}

export default function DiffModal({ open, onClose, skillName, localText, upstreamText }: DiffModalProps) {
  const { t } = useI18n();

  const rows = useMemo<DiffRow[]>(() => {
    if (!upstreamText) {
      return [];
    }
    const a = localText.split("\n");
    const b = upstreamText.split("\n");
    if (a.length > DIFF_LINE_LIMIT || b.length > DIFF_LINE_LIMIT) {
      // 大文件降级：原始双栏逐行，不做对齐标色。
      const n = Math.max(a.length, b.length);
      return Array.from({ length: n }, (_, i) => ({
        left: { type: "same", text: a[i] ?? "" },
        right: { type: "same", text: b[i] ?? "" },
      }));
    }
    return toRows(lineDiff(a, b));
  }, [localText, upstreamText]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("detail.diffTitle", { skill: skillName })}
      footer={null}
    >
      {upstreamText ? (
        <>
          <div className="flex h-[60vh] gap-2">
            <Pane title={t("detail.diffCurrent")} rows={rows} side="left" />
            <Pane title={t("detail.diffUpstream")} rows={rows} side="right" />
          </div>
          <p className="mt-2 text-xs leading-5 text-ink-faint">
            {t("detail.diffLegend")}
          </p>
        </>
      ) : (
        <p className="py-6 text-center text-xs text-ink-secondary">{t("detail.diffUnavailable")}</p>
      )}
    </Modal>
  );
}
