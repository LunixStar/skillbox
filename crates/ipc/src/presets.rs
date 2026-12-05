//! presets_*：预设读写（§8 + §15 v1.4 修订：REVIEW C.2 #6）。
//!
//! 预设 = 批量部署意图的命名存储（`presets` 第 7 张表）。应用预设不设
//! 新命令——前端循环既有 `deploy_apply`（§8 硬约束：命令面 36 封顶）。
//!
//! 写命令支持 `dry_run`（§8 硬约束）：只校验（名称归一化 / 成员存在），
//! 零写盘，返回当前列表。两命令统一返回全量列表（名称字典序），前端
//! 无需二次拉取。

use skillbox_domain::{AppError, AppResult, SkillId};
use skillbox_store::{PresetRow, Store as DbStore};
use tauri::State;

use crate::state::AppState;

/// 预设写动作（`presets_mut` 单命令合并写）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PresetAction {
    /// 新建 / 覆盖同名预设（需 `skill_ids`）。
    Upsert,
    /// 删除预设。
    Delete,
}

/// 全部预设（名称字典序）。
#[tauri::command]
pub fn presets_list(state: State<'_, AppState>) -> AppResult<Vec<PresetRow>> {
    state.store.list_presets()
}

/// 预设写：`action = upsert`（需 `skill_ids`，去重保序，成员须全部存在）
/// 或 `delete`。`dry_run` 只校验零写盘。统一返回操作后的全量列表。
#[tauri::command]
pub fn presets_mut(
    state: State<'_, AppState>,
    action: PresetAction,
    name: String,
    skill_ids: Option<Vec<SkillId>>,
    dry_run: bool,
) -> AppResult<Vec<PresetRow>> {
    match action {
        PresetAction::Upsert => {
            let ids = skill_ids
                .ok_or_else(|| AppError::invalid_input("upsert 需要 skill_ids（delete 不需要）"))?;
            if dry_run {
                validate_upsert(&state, &name, &ids)?;
            } else {
                state.store.upsert_preset(&name, &ids)?;
                state.log_event(
                    "preset_set",
                    name.trim(),
                    &format!(
                        "预设成员 [{}]",
                        ids.iter()
                            .map(|i| i.0.to_string())
                            .collect::<Vec<_>>()
                            .join(", ")
                    ),
                );
            }
        }
        PresetAction::Delete => {
            if dry_run {
                // 归一化 + 存在性校验，零写盘。
                let normalized = DbStore::normalize_preset_name(&name)?;
                let exists = state
                    .store
                    .list_presets()?
                    .iter()
                    .any(|p| p.name == normalized);
                if !exists {
                    return Err(AppError::not_found(format!("预设 {:?} 不存在", normalized)));
                }
            } else {
                let normalized = DbStore::normalize_preset_name(&name)?;
                state.store.delete_preset(&name)?;
                state.log_event("preset_delete", &normalized, "删除预设");
            }
        }
    }
    state.store.list_presets()
}

/// upsert dry_run 校验：名称归一化 + 成员非空且全部存在（零写盘）。
fn validate_upsert(state: &AppState, name: &str, ids: &[SkillId]) -> AppResult<()> {
    DbStore::normalize_preset_name(name)?;
    let mut seen: Vec<SkillId> = Vec::new();
    for id in ids {
        if seen.contains(id) {
            continue;
        }
        seen.push(*id);
        if state.store.get_skill(*id)?.is_none() {
            return Err(AppError::not_found(format!("skill #{id} 不存在")));
        }
    }
    if seen.is_empty() {
        return Err(AppError::invalid_input("预设至少包含 1 个 Skill"));
    }
    Ok(())
}
