//! system_*：路径打开 / 缓存 / 回收站（§8，6 个命令）。
//!
//! 【硬约束】`system_open_path` 只接受后端生成的路径 id
//! （`central` / `trash` / `cache` / `logs` / `project` / `skill:<id>` / `tool:<id>`），
//! 前端不得自由传路径（防路径穿越）。唯一例外：`http(s)://` URL
//! （溯源页"打开仓库页面"）——scheme 白名单 + 拒绝空白 / 控制字符。

use std::path::{Path, PathBuf};

use skillbox_domain::{AppError, AppResult, SkillId, ToolId};
use skillbox_engine::{
    cache_clear, cache_inspect, logs_export, tool_deploy_dir, trash_list, trash_restore,
    AuditEntry, CacheClearReport, CacheEntry, PathScope, ToolOverrides, TrashEntry,
    TrashRestoreOutcome, PROJECT_ROOT_KEY,
};
use tauri::State;

use crate::state::AppState;

#[tauri::command]
pub fn system_open_path(state: State<'_, AppState>, id: String) -> AppResult<()> {
    // http(s) URL：默认浏览器打开（溯源"打开仓库页面"）。
    if let Some(url) = http_url_of(&id) {
        return open_in_browser(url);
    }
    let path = resolve_path_id(&state, &id)?;
    if !state.fs.exists(&path) {
        return Err(AppError::not_found(format!(
            "路径不存在: {}",
            path.display()
        )));
    }
    open_in_file_manager(&path)
}

/// 日志导出（§9.4）：`logs/` 全部文本日志 + 最近 500 条 `audit_log`
/// 打成 zip，存到 `~/.skillbox/logs/skillbox-log-<ts>.zip`，返回路径
/// （前端展示并可调 `system_open_path("logs")` 打开目录）。
#[tauri::command]
pub fn system_logs_export(state: State<'_, AppState>) -> AppResult<String> {
    let rows = state.store.audit_log_recent(500)?;
    let entries: Vec<AuditEntry> = rows
        .into_iter()
        .map(|r| AuditEntry {
            at_ms: r.at,
            kind: r.kind,
            target: r.target,
            message: r.message,
        })
        .collect();
    let ts = state.clock.now_ms();
    let dest = state.logs_dir.join(format!("skillbox-log-{ts}.zip"));
    let outcome = logs_export(state.fs.as_ref(), &state.logs_dir, &entries, &dest)?;
    state.log_event(
        "logs_export",
        "logs",
        &format!(
            "导出 {} 个文件 → {}",
            outcome.file_count,
            outcome.path.display()
        ),
    );
    Ok(outcome.path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn system_cache_inspect(state: State<'_, AppState>) -> AppResult<Vec<CacheEntry>> {
    cache_inspect(state.fs.as_ref(), &state.cache_root)
}

/// `names = None` 清全部；指定则只清列出的条目（任一不存在整体拒绝）。
#[tauri::command]
pub fn system_cache_clear(
    state: State<'_, AppState>,
    names: Option<Vec<String>>,
    dry_run: bool,
) -> AppResult<CacheClearReport> {
    let report = cache_clear(
        state.fs.as_ref(),
        state.linker.as_ref(),
        None,
        &state.cache_root,
        names.as_deref(),
        dry_run,
    )?;
    if !dry_run {
        state.log_event(
            "cache_clear",
            "cache",
            &format!(
                "清除 {} 项，释放 {} 字节",
                report.removed.len(),
                report.freed_bytes
            ),
        );
    }
    Ok(report)
}

#[tauri::command]
pub fn system_trash_list(state: State<'_, AppState>) -> AppResult<Vec<TrashEntry>> {
    trash_list(state.fs.as_ref(), &state.trash_root)
}

/// 恢复 trash 条目；v1 仅支持恢复到中央库（`dest = "central"`）。
#[tauri::command]
pub fn system_trash_restore(
    state: State<'_, AppState>,
    slot: String,
    name: String,
    dest: String,
    dry_run: bool,
) -> AppResult<TrashRestoreOutcome> {
    if dest != "central" {
        return Err(AppError::invalid_input(
            "v1 仅支持恢复到中央库（dest = \"central\"）",
        ));
    }
    let outcome = trash_restore(
        state.fs.as_ref(),
        None,
        &state.trash_root,
        &slot,
        &name,
        &state.central_root,
        dry_run,
    )?;
    if !dry_run {
        state.log_event(
            "trash_restore",
            &name,
            &format!("从 trash/{slot} 恢复到 {}", outcome.restored_to.display()),
        );
    }
    Ok(outcome)
}

/// 路径 id → 绝对路径（只接受后端生成的 id，§8 硬约束）。
fn resolve_path_id(state: &AppState, id: &str) -> AppResult<PathBuf> {
    match id {
        "central" => return Ok(state.central_root.clone()),
        "trash" => return Ok(state.trash_root.clone()),
        "cache" => return Ok(state.cache_root.clone()),
        "logs" => return Ok(state.logs_dir.clone()),
        _ => {}
    }
    if let Some(skill) = id.strip_prefix("skill:") {
        let sid: i64 = skill
            .parse()
            .map_err(|_| AppError::invalid_input(format!("非法的 skill id: {skill:?}")))?;
        let meta = state
            .store
            .get_skill(SkillId(sid))?
            .ok_or_else(|| AppError::not_found(format!("skill #{sid} 不存在")))?;
        return Ok(meta.canonical_path);
    }
    if id == "project" {
        return state
            .store
            .get_setting(PROJECT_ROOT_KEY)?
            .map(PathBuf::from)
            .ok_or_else(|| AppError::not_found("未设置项目根"));
    }
    if let Some(tool) = id.strip_prefix("tool:") {
        if tool.is_empty() {
            return Err(AppError::invalid_input("路径 id 缺少工具名: \"tool:\""));
        }
        return tool_deploy_dir(
            &ToolId(tool.to_string()),
            state.fs.as_ref(),
            &PathScope::current(),
            &ToolOverrides::new(),
        );
    }
    Err(AppError::invalid_input(format!(
        "未知的路径 id: {id:?}（只接受 central / trash / cache / logs / project / skill:<id> / tool:<id>）"
    )))
}

/// 合法 http(s) URL：scheme 白名单 + 拒绝空白 / 控制字符
/// （命令注入防护，§8 硬约束）。
fn http_url_of(id: &str) -> Option<&str> {
    let lower = id.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return None;
    }
    if id.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    Some(id)
}

/// 用系统文件管理器打开目录。
///
/// 【修复】此前 Windows 用 `Command::new("explorer").arg(path)`（CreateProcess），
/// Win11 上进程能启动但不弹窗；改走官方 opener 插件（ShellExecuteW 语义，
/// 与资源管理器右键"打开"一致），macOS/Linux 由插件分别代理 open / xdg-open。
fn open_in_file_manager(path: &Path) -> AppResult<()> {
    tauri_plugin_opener::open_path(path, None::<&str>)
        .map_err(|e| AppError::io(format!("打开路径失败: {e}")))
}

/// 用默认浏览器打开 URL（跨平台；参数已过 `http_url_of` 白名单校验）。
fn open_in_browser(url: &str) -> AppResult<()> {
    tauri_plugin_opener::open_url(url, None::<&str>)
        .map_err(|e| AppError::io(format!("打开 URL 失败: {e}")))
}
