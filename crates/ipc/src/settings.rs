//! settings_get / settings_set（§8）。
//!
//! 约定 key（v1）：`tools.disabled`（工具禁用列表，`tools_set_enabled` 维护）。
//! 其余 key 由前端自由使用。

use skillbox_domain::AppResult;
use skillbox_engine::{normalize_project_root, PROJECT_ROOT_KEY};
use tauri::State;

use crate::state::AppState;

#[tauri::command]
pub fn settings_get(state: State<'_, AppState>, key: String) -> AppResult<Option<String>> {
    state.store.get_setting(&key)
}

#[tauri::command]
pub fn settings_set(
    state: State<'_, AppState>,
    key: String,
    value: String,
    dry_run: bool,
) -> AppResult<()> {
    if key == PROJECT_ROOT_KEY {
        normalize_project_root(state.fs.as_ref(), &value)?;
    }
    if dry_run {
        return Ok(());
    }
    state.store.set_setting(&key, &value)
}
