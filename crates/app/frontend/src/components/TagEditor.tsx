/// 标签编辑器（K4，§9.4）：详情页右列的标签管理卡片。
/// 交互流：进入编辑 → 本地增删（chips + 回车添加）→ 保存时整组替换
/// （`library_tags_set`，后端校验 trim / 去重 / ≤32 字符 / ≤16 个）；
/// 校验失败后端 reject，错误信息直接 toast。

import { useMemo, useState } from "react";
import { Plus, Tag as TagIcon, X } from "lucide-react";
import { ipcError } from "../api/ipc";
import { useSetTags, useTags } from "../api/queries";
import { useToast } from "./Toast";
import { Button } from "./ui";
import { useI18n } from "../i18n";

/// 后端硬约束镜像（store normalize_tags）：单个 ≤32 字符、整组 ≤16 个。
const TAG_MAX_LEN = 32;
const TAG_MAX_COUNT = 16;

export default function TagEditor({ skillId }: { skillId: number }) {
  const tags = useTags();
  const setTags = useSetTags();
  const toast = useToast();
  const { t } = useI18n();

  /// 已保存的本 skill 标签（tags 查询为全库行，本地过滤）。
  const saved = useMemo(
    () => (tags.data ?? []).filter((r) => r.skillId === skillId).map((r) => r.tag),
    [tags.data, skillId],
  );

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const [input, setInput] = useState("");

  const current = editing ? draft : saved;
  const full = current.length >= TAG_MAX_COUNT;

  function startEdit() {
    setDraft(saved);
    setInput("");
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setInput("");
  }

  /// 本地预校验（后端仍是权威闸门）：空 / 超长 / 重复 / 超量。
  function addOne() {
    const v = input.trim();
    if (!v) {
      return;
    }
    if (v.length > TAG_MAX_LEN) {
      toast.show(t("detail.tagsMaxLen", { n: TAG_MAX_LEN }), "danger");
      return;
    }
    if (draft.includes(v)) {
      toast.show(t("detail.tagsDup"), "danger");
      return;
    }
    if (draft.length >= TAG_MAX_COUNT) {
      toast.show(t("detail.tagsMaxCount", { n: TAG_MAX_COUNT }), "danger");
      return;
    }
    setDraft((d) => [...d, v]);
    setInput("");
  }

  function saveTags() {
    setTags.mutate(
      { skillId, tags: draft, dryRun: false },
      {
        onSuccess: () => {
          setEditing(false);
          setInput("");
          toast.show(t("detail.tagsSavedToast"), "success");
        },
        onError: (e) => toast.show(ipcError(e), "danger"),
      },
    );
  }

  return (
    <section className="sb-card p-4">
      <div className="flex items-center gap-2">
        <TagIcon size={14} className="text-primary" />
        <h3 className="text-sm font-semibold text-ink">{t("detail.tagsTitle")}</h3>
        <div className="flex-1" />
        {editing ? (
          <>
            <Button size="sm" disabled={setTags.isPending} onClick={cancelEdit}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" size="sm" disabled={setTags.isPending} onClick={saveTags}>
              {t("common.save")}
            </Button>
          </>
        ) : (
          <Button variant="secondary" size="sm" disabled={tags.isLoading} onClick={startEdit}>
            <Plus size={13} />
            {t("common.edit")}
          </Button>
        )}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {current.length === 0 && !editing && (
          <p className="text-xs text-ink-faint">{t("detail.tagsEmpty")}</p>
        )}
        {current.map((tag) =>
          editing ? (
            <button
              key={tag}
              type="button"
              className="flex items-center gap-1 rounded-btn border border-line bg-surface px-2 py-0.5 text-xs text-ink transition-colors duration-120 hover:border-danger hover:text-danger"
              onClick={() => setDraft((d) => d.filter((x) => x !== tag))}
              title={t("detail.tagsRemove")}
            >
              {tag}
              <X size={11} />
            </button>
          ) : (
            <span key={tag} className="rounded-btn border border-line bg-surface px-2 py-0.5 text-xs text-ink">
              {tag}
            </span>
          ),
        )}
        {editing && (
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addOne();
              }
            }}
            disabled={full}
            placeholder={full ? t("detail.tagsMaxCount", { n: TAG_MAX_COUNT }) : t("detail.tagsAddPlaceholder")}
            className="h-7 w-40 rounded-btn border border-line bg-page px-2 text-xs text-ink placeholder:text-ink-faint focus:border-primary focus:outline-none"
          />
        )}
      </div>
      {editing && <p className="mt-2 text-xs text-ink-faint">{t("detail.tagsHint")}</p>}
    </section>
  );
}
