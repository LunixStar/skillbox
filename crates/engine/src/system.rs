//! system —— cache / trash 资源管理（TASKBOOK §8 system 组的盘上操作）。
//!
//! - cache（`~/.skillbox/cache`）：git 克隆体等可再生内容。inspect 只读；
//!   clear 支持按名清理与 dry_run（真实执行前完成全部校验，零半清状态）。
//! - trash（`~/.skillbox/trash`）：v1 无硬删除（§5.3），所有删除先入
//!   `trash/<now_ms>/<name>`。list 按槽位时间倒序（最新在前）；
//!   restore 把条目搬回指定根目录（同卷 rename），dest 冲突整体拒绝。
//! - slot / name 只接受单段组件（拒绝 `..`、分隔符），杜绝路径穿越。

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use skillbox_domain::{AppError, AppResult, PathConflict};
use skillbox_ports::{EntryKind, EntryMeta, FileSystem, Linker, WatchMute};

use crate::deploy::write::MuteGuard;

// ---------------------------------------------------------------------------
// 结果类型
// ---------------------------------------------------------------------------

/// cache 条目（`cache_inspect` 返回）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheEntry {
    pub name: String,
    pub path: PathBuf,
    /// 目录为递归总字节；符号链接只计链接自身。
    pub size_bytes: u64,
    pub modified_ms: i64,
}

/// cache 清理报告。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheClearReport {
    pub dry_run: bool,
    /// 本次选中的条目名（按盘上顺序）。
    pub removed: Vec<String>,
    pub freed_bytes: u64,
}

/// trash 条目（`trash_list` 返回）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    /// 槽位目录名（移入 trash 时的 `now_ms`）。
    pub slot: String,
    pub name: String,
    pub path: PathBuf,
    pub kind: EntryKind,
    pub size_bytes: u64,
    pub modified_ms: i64,
}

/// trash 恢复结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashRestoreOutcome {
    pub dry_run: bool,
    pub restored_to: PathBuf,
}

// ---------------------------------------------------------------------------
// cache
// ---------------------------------------------------------------------------

/// 列出 cache 根的直接子项（按名排序）；cache 根不存在时返回空。
pub fn cache_inspect(fs: &dyn FileSystem, cache_root: &Path) -> AppResult<Vec<CacheEntry>> {
    let mut entries = list_dir(fs, cache_root)?;
    entries.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(entries
        .into_iter()
        .map(|e| CacheEntry {
            size_bytes: entry_size(fs, cache_root.join(&e.name), &e),
            path: cache_root.join(&e.name),
            name: e.name,
            modified_ms: e.modified_ms,
        })
        .collect())
}

/// 清理 cache。`names = None` 清全部；否则只清指定条目（任一不存在则
/// 整体拒绝，零写入）。`dry_run = true` 只报告不清。
pub fn cache_clear(
    fs: &dyn FileSystem,
    linker: &dyn Linker,
    watcher: Option<&Arc<dyn WatchMute>>,
    cache_root: &Path,
    names: Option<&[String]>,
    dry_run: bool,
) -> AppResult<CacheClearReport> {
    let all = list_dir(fs, cache_root)?;
    let selected: Vec<EntryMeta> = match names {
        None => all,
        Some(names) => {
            for name in names {
                ensure_safe_component(name)?;
            }
            let mut missing: Vec<String> = names
                .iter()
                .filter(|n| !all.iter().any(|e| &e.name == *n))
                .cloned()
                .collect();
            if !missing.is_empty() {
                missing.sort();
                return Err(AppError::not_found(format!(
                    "cache 中不存在以下条目: {}",
                    missing.join(", ")
                )));
            }
            all.into_iter()
                .filter(|e| names.contains(&e.name))
                .collect()
        }
    };
    let freed_bytes: u64 = selected
        .iter()
        .map(|e| entry_size(fs, cache_root.join(&e.name), e))
        .sum();
    let removed = selected.iter().map(|e| e.name.clone()).collect();
    let report = CacheClearReport {
        dry_run,
        removed,
        freed_bytes,
    };
    if dry_run {
        return Ok(report);
    }

    let _mute = MuteGuard::new(watcher);
    for entry in &selected {
        let path = cache_root.join(&entry.name);
        match entry.kind {
            EntryKind::Dir => fs.remove_dir_all(&path)?,
            EntryKind::Symlink => linker.remove_link(&path)?,
            EntryKind::File | EntryKind::Other => fs.remove_file(&path)?,
        }
    }
    Ok(report)
}

// ---------------------------------------------------------------------------
// trash
// ---------------------------------------------------------------------------

/// 列出 trash 全部条目：槽位按时间倒序（最新在前），槽内按名排序。
/// trash 根不存在时返回空。
pub fn trash_list(fs: &dyn FileSystem, trash_root: &Path) -> AppResult<Vec<TrashEntry>> {
    let mut out = Vec::new();
    if !fs.exists(trash_root) {
        return Ok(out);
    }
    let mut slots: Vec<(i64, String)> = fs
        .read_dir(trash_root)?
        .into_iter()
        .filter(|e| e.kind == EntryKind::Dir)
        .map(|e| (e.name.parse::<i64>().unwrap_or(i64::MIN), e.name))
        .collect();
    slots.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    for (_, slot) in slots {
        let slot_dir = trash_root.join(&slot);
        let mut entries = list_dir(fs, &slot_dir)?;
        entries.sort_by(|a, b| a.name.cmp(&b.name));
        for e in entries {
            out.push(TrashEntry {
                size_bytes: entry_size(fs, slot_dir.join(&e.name), &e),
                path: slot_dir.join(&e.name),
                kind: e.kind,
                name: e.name,
                modified_ms: e.modified_ms,
                slot: slot.clone(),
            });
        }
    }
    Ok(out)
}

/// 把 `trash/<slot>/<name>` 恢复到 `dest_root/<name>`（同卷 rename）。
/// dest 已存在 → `TargetConflict` 整体拒绝（零写入）。
pub fn trash_restore(
    fs: &dyn FileSystem,
    watcher: Option<&Arc<dyn WatchMute>>,
    trash_root: &Path,
    slot: &str,
    name: &str,
    dest_root: &Path,
    dry_run: bool,
) -> AppResult<TrashRestoreOutcome> {
    ensure_safe_component(slot)?;
    ensure_safe_component(name)?;
    let src = trash_root.join(slot).join(name);
    if !fs.exists(&src) {
        return Err(AppError::not_found(format!(
            "trash 中不存在该条目: {}/{}",
            slot, name
        )));
    }
    let dest = dest_root.join(name);
    if fs.exists(&dest) {
        return Err(AppError::target_conflict(
            "目标位置已存在同名条目，拒绝覆盖（未做任何写盘）",
            vec![PathConflict {
                path: dest,
                reason: "恢复目标已存在".to_string(),
            }],
        ));
    }
    if dry_run {
        return Ok(TrashRestoreOutcome {
            dry_run: true,
            restored_to: dest,
        });
    }

    let _mute = MuteGuard::new(watcher);
    fs.create_dir_all(dest_root)?;
    fs.rename(&src, &dest).map_err(|e| {
        AppError::io(format!(
            "恢复失败（可能跨卷；trash 条目未动）: {} -> {}: {e}",
            src.display(),
            dest.display()
        ))
    })?;
    // 槽位空了就顺手清掉（remove_dir 只删空目录，失败可忽略）。
    let _ = fs.remove_dir(&trash_root.join(slot));
    Ok(TrashRestoreOutcome {
        dry_run: false,
        restored_to: dest,
    })
}

// ---------------------------------------------------------------------------
// logs export（§9.4：logs/ + 最近 500 条 audit_log → zip）
// ---------------------------------------------------------------------------

/// `audit_log` 条目（zip 内 `audit-log.json` 的元素；IPC 从 store 行转换）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub at_ms: i64,
    pub kind: String,
    pub target: String,
    pub message: String,
}

/// 日志导出结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogsExportOutcome {
    /// zip 落盘路径。
    pub path: PathBuf,
    /// zip 内文件数（日志文件 + audit-log.json）。
    pub file_count: u64,
}

/// 把 `logs_dir` 全部文本日志 + `audit_rows` 打成 zip 写到 `dest`。
///
/// - zip 在内存中组装（`Vec<u8>`），最后经 `fs.write` 落盘——所有 IO
///   走 ports 注入，engine 不直接碰 std::fs。
/// - 递归收集 `logs_dir` 下的文本文件；跳过 `*.zip`（历史导出包不
///   二次打包）与符号链接；读取失败的单个文件跳过（日志导出尽力而为）。
/// - `logs_dir` 不存在时 zip 内仅含 `audit-log.json`。
pub fn logs_export(
    fs: &dyn FileSystem,
    logs_dir: &Path,
    audit_rows: &[AuditEntry],
    dest: &Path,
) -> AppResult<LogsExportOutcome> {
    // 1. 先收集（dest 常在 logs_dir 内，收集完再写盘不会打进自己）。
    let mut log_files: Vec<(String, String)> = Vec::new();
    collect_text_files(fs, logs_dir, "", &mut log_files);

    // 2. 内存组装 zip。
    let audit_json = serde_json::to_string_pretty(audit_rows)
        .map_err(|e| AppError::internal(format!("序列化 audit_log 失败: {e}")))?;
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut zw = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zw.start_file("audit-log.json", opts).map_err(zip_err)?;
        zw.write_all(audit_json.as_bytes())
            .map_err(|e| AppError::io(format!("写入 zip 条目失败: {e}")))?;
        for (name, content) in &log_files {
            zw.start_file(format!("logs/{name}"), opts)
                .map_err(zip_err)?;
            zw.write_all(content.as_bytes())
                .map_err(|e| AppError::io(format!("写入 zip 条目失败: {e}")))?;
        }
        zw.finish().map_err(zip_err)?;
    }

    // 3. 经端口落盘。
    if let Some(parent) = dest.parent() {
        fs.create_dir_all(parent)?;
    }
    fs.write(dest, &buf.into_inner())?;
    Ok(LogsExportOutcome {
        path: dest.to_path_buf(),
        file_count: log_files.len() as u64 + 1,
    })
}

fn zip_err(e: zip::result::ZipError) -> AppError {
    AppError::io(format!("打包 zip 失败: {e}"))
}

/// 递归收集文本文件（相对路径用 `/` 连接，zip 内统一分隔符）。
/// 非文本 / 不可读文件静默跳过（日志导出尽力而为，不因单文件失败中断）。
fn collect_text_files(
    fs: &dyn FileSystem,
    dir: &Path,
    prefix: &str,
    out: &mut Vec<(String, String)>,
) {
    let entries = match fs.read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    for entry in entries {
        let rel = if prefix.is_empty() {
            entry.name.clone()
        } else {
            format!("{prefix}/{}", entry.name)
        };
        let path = dir.join(&entry.name);
        match entry.kind {
            EntryKind::Dir => collect_text_files(fs, &path, &rel, out),
            EntryKind::File | EntryKind::Other => {
                if entry.name.to_ascii_lowercase().ends_with(".zip") {
                    continue;
                }
                if let Ok(content) = fs.read_to_string(&path) {
                    out.push((rel, content));
                }
            }
            EntryKind::Symlink => {}
        }
    }
}

// ---------------------------------------------------------------------------
// 内部
// ---------------------------------------------------------------------------

/// 列目录直接子项；目录不存在返回空（cache / trash 均允许缺失）。
fn list_dir(fs: &dyn FileSystem, dir: &Path) -> AppResult<Vec<EntryMeta>> {
    if !fs.exists(dir) {
        return Ok(Vec::new());
    }
    fs.read_dir(dir)
}

/// 条目大小：目录递归累计；其余取 lstat len（符号链接不跟随）。
fn entry_size(fs: &dyn FileSystem, path: PathBuf, meta: &EntryMeta) -> u64 {
    match meta.kind {
        EntryKind::Dir => dir_size(fs, &path),
        _ => meta.len,
    }
}

fn dir_size(fs: &dyn FileSystem, path: &Path) -> u64 {
    let Ok(entries) = fs.read_dir(path) else {
        return 0;
    };
    entries
        .into_iter()
        .map(|e| match e.kind {
            EntryKind::Dir => dir_size(fs, &path.join(&e.name)),
            _ => e.len,
        })
        .sum()
}

/// slot / name 必须是单段安全组件：非空、非 `.`/`..`、不含分隔符。
fn ensure_safe_component(s: &str) -> AppResult<()> {
    if s.is_empty() || s == "." || s == ".." || s.contains('/') || s.contains('\\') {
        return Err(AppError::invalid_input(format!("非法的路径组件: {s:?}")));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_env::CountingFs;
    use skillbox_ports::{ProdFileSystem, ProdLinker};

    struct SysEnv {
        root: tempfile::TempDir,
        cache: PathBuf,
        trash: PathBuf,
        dest: PathBuf,
        fs: Arc<ProdFileSystem>,
        linker: Arc<ProdLinker>,
    }

    impl SysEnv {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let cache = root.path().join("cache");
            let trash = root.path().join("trash");
            let dest = root.path().join("dest");
            std::fs::create_dir_all(&cache).unwrap();
            std::fs::create_dir_all(&trash).unwrap();
            std::fs::create_dir_all(&dest).unwrap();
            SysEnv {
                root,
                cache,
                trash,
                dest,
                fs: Arc::new(ProdFileSystem),
                linker: Arc::new(ProdLinker),
            }
        }

        fn counting(&self) -> (Arc<CountingFs>, Arc<std::sync::atomic::AtomicUsize>) {
            CountingFs::wrap(self.fs.clone())
        }

        /// 造一个 cache 条目：目录（含 name.txt）或文件。
        fn cache_item(&self, name: &str, bytes: usize) {
            let path = self.cache.join(name);
            if name.contains('.') {
                std::fs::write(&path, vec![b'x'; bytes]).unwrap();
            } else {
                std::fs::create_dir_all(&path).unwrap();
                std::fs::write(path.join("SKILL.md"), vec![b'x'; bytes]).unwrap();
            }
        }

        /// 在 trash/<slot>/<name> 造一个目录条目（含 SKILL.md）。
        fn trash_item(&self, slot: &str, name: &str, marker: &str) -> PathBuf {
            let dir = self.trash.join(slot).join(name);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("SKILL.md"), marker).unwrap();
            dir
        }
    }

    #[test]
    fn cache_inspect_reports_sizes_and_handles_missing_root() {
        let env = SysEnv::new();
        env.cache_item("demo", 10);
        env.cache_item("b.txt", 5);
        let entries = cache_inspect(env.fs.as_ref(), &env.cache).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].name, "b.txt");
        assert_eq!(entries[0].size_bytes, 5);
        assert_eq!(entries[1].name, "demo");
        assert_eq!(entries[1].size_bytes, 10);
        assert!(entries[0].modified_ms > 0);

        let missing = env.root.path().join("no-such-cache");
        assert!(cache_inspect(env.fs.as_ref(), &missing).unwrap().is_empty());
    }

    #[test]
    fn cache_clear_all_removes_everything() {
        let env = SysEnv::new();
        env.cache_item("demo", 10);
        env.cache_item("b.txt", 5);
        let report = cache_clear(
            env.fs.as_ref(),
            env.linker.as_ref(),
            None,
            &env.cache,
            None,
            false,
        )
        .unwrap();
        assert_eq!(report.removed, vec!["b.txt", "demo"]);
        assert_eq!(report.freed_bytes, 15);
        assert!(!report.dry_run);
        assert!(cache_inspect(env.fs.as_ref(), &env.cache)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn cache_clear_selected_names_only() {
        let env = SysEnv::new();
        env.cache_item("demo", 10);
        env.cache_item("other", 7);
        let names = vec!["demo".to_string()];
        cache_clear(
            env.fs.as_ref(),
            env.linker.as_ref(),
            None,
            &env.cache,
            Some(&names),
            false,
        )
        .unwrap();
        let left = cache_inspect(env.fs.as_ref(), &env.cache).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].name, "other");
    }

    #[test]
    fn cache_clear_missing_name_rejected_zero_writes() {
        let env = SysEnv::new();
        env.cache_item("demo", 10);
        let (fs, writes) = env.counting();
        let names = vec!["demo".to_string(), "nope".to_string()];
        let err = cache_clear(
            fs.as_ref(),
            env.linker.as_ref(),
            None,
            &env.cache,
            Some(&names),
            false,
        )
        .unwrap_err();
        assert_eq!(err.kind, skillbox_domain::ErrorKind::NotFound);
        assert_eq!(writes.load(std::sync::atomic::Ordering::Relaxed), 0);
        assert_eq!(cache_inspect(env.fs.as_ref(), &env.cache).unwrap().len(), 1);
    }

    #[test]
    fn cache_clear_dry_run_zero_writes() {
        let env = SysEnv::new();
        env.cache_item("demo", 10);
        let (fs, writes) = env.counting();
        let report = cache_clear(
            fs.as_ref(),
            env.linker.as_ref(),
            None,
            &env.cache,
            None,
            true,
        )
        .unwrap();
        assert!(report.dry_run);
        assert_eq!(report.removed, vec!["demo"]);
        assert_eq!(report.freed_bytes, 10);
        assert_eq!(writes.load(std::sync::atomic::Ordering::Relaxed), 0);
        assert_eq!(cache_inspect(env.fs.as_ref(), &env.cache).unwrap().len(), 1);
    }

    #[test]
    fn trash_list_sorted_newest_slot_first_and_missing_root_empty() {
        let env = SysEnv::new();
        env.trash_item("100", "alpha", "a");
        env.trash_item("200", "beta", "b");
        let entries = trash_list(env.fs.as_ref(), &env.trash).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(
            (entries[0].slot.as_str(), entries[0].name.as_str()),
            ("200", "beta")
        );
        assert_eq!(entries[1].slot, "100");
        assert_eq!(entries[0].size_bytes, 1);

        let missing = env.root.path().join("no-such-trash");
        assert!(trash_list(env.fs.as_ref(), &missing).unwrap().is_empty());
    }

    #[test]
    fn trash_restore_moves_entry_to_dest() {
        let env = SysEnv::new();
        let src = env.trash_item("100", "alpha", "hello");
        let outcome = trash_restore(
            env.fs.as_ref(),
            None,
            &env.trash,
            "100",
            "alpha",
            &env.dest,
            false,
        )
        .unwrap();
        assert!(!outcome.dry_run);
        assert_eq!(outcome.restored_to, env.dest.join("alpha"));
        assert!(!src.exists());
        assert_eq!(
            std::fs::read_to_string(env.dest.join("alpha").join("SKILL.md")).unwrap(),
            "hello"
        );
    }

    #[test]
    fn trash_restore_conflict_rejected_zero_writes() {
        let env = SysEnv::new();
        let src = env.trash_item("100", "alpha", "hello");
        std::fs::create_dir_all(env.dest.join("alpha")).unwrap();
        let (fs, writes) = env.counting();
        let err = trash_restore(
            fs.as_ref(),
            None,
            &env.trash,
            "100",
            "alpha",
            &env.dest,
            false,
        )
        .unwrap_err();
        assert_eq!(err.kind, skillbox_domain::ErrorKind::TargetConflict);
        assert_eq!(writes.load(std::sync::atomic::Ordering::Relaxed), 0);
        assert!(src.exists());
    }

    #[test]
    fn trash_restore_dry_run_zero_writes() {
        let env = SysEnv::new();
        let src = env.trash_item("100", "alpha", "hello");
        let (fs, writes) = env.counting();
        let outcome = trash_restore(
            fs.as_ref(),
            None,
            &env.trash,
            "100",
            "alpha",
            &env.dest,
            true,
        )
        .unwrap();
        assert!(outcome.dry_run);
        assert_eq!(outcome.restored_to, env.dest.join("alpha"));
        assert_eq!(writes.load(std::sync::atomic::Ordering::Relaxed), 0);
        assert!(src.exists());
        assert!(!env.dest.join("alpha").exists());
    }

    #[test]
    fn trash_restore_rejects_traversal_and_bad_components() {
        let env = SysEnv::new();
        for (slot, name) in [
            ("..", "alpha"),
            ("100", "a/b"),
            ("100", ".."),
            ("", "alpha"),
            ("100", ""),
        ] {
            let err = trash_restore(
                env.fs.as_ref(),
                None,
                &env.trash,
                slot,
                name,
                &env.dest,
                false,
            )
            .unwrap_err();
            assert_eq!(
                err.kind,
                skillbox_domain::ErrorKind::InvalidInput,
                "应拒绝 {slot:?}/{name:?}"
            );
        }
    }

    #[test]
    fn trash_restore_missing_entry_not_found() {
        let env = SysEnv::new();
        let err = trash_restore(
            env.fs.as_ref(),
            None,
            &env.trash,
            "100",
            "ghost",
            &env.dest,
            false,
        )
        .unwrap_err();
        assert_eq!(err.kind, skillbox_domain::ErrorKind::NotFound);
    }

    #[test]
    fn cache_clear_rejects_unsafe_names() {
        let env = SysEnv::new();
        let names = vec!["..".to_string()];
        let err = cache_clear(
            env.fs.as_ref(),
            env.linker.as_ref(),
            None,
            &env.cache,
            Some(&names),
            false,
        )
        .unwrap_err();
        assert_eq!(err.kind, skillbox_domain::ErrorKind::InvalidInput);
    }

    #[test]
    fn logs_export_packs_logs_and_audit_json() {
        let env = SysEnv::new();
        let logs = env.root.path().join("logs");
        std::fs::create_dir_all(logs.join("sub")).unwrap();
        std::fs::write(logs.join("app.log"), "line1\nline2").unwrap();
        std::fs::write(logs.join("sub").join("deep.log"), "deep").unwrap();
        std::fs::write(logs.join("old.zip"), "binary-ish").unwrap(); // 应被跳过

        let audit = vec![AuditEntry {
            at_ms: 123,
            kind: "install".into(),
            target: "demo".into(),
            message: "安装成功".into(),
        }];
        let dest = logs.join("skillbox-log-999.zip");
        let outcome = logs_export(env.fs.as_ref(), &logs, &audit, &dest).unwrap();
        assert_eq!(outcome.path, dest);
        assert_eq!(
            outcome.file_count, 3,
            "app.log + sub/deep.log + audit-log.json"
        );

        // 读回 zip 验证内容（测试侧允许直接用 std::fs / zip 读档）。
        let file = std::fs::File::open(&dest).unwrap();
        let mut za = zip::ZipArchive::new(file).unwrap();
        let mut names: Vec<String> = za.file_names().map(|n| n.to_string()).collect();
        names.sort();
        assert_eq!(
            names,
            vec!["audit-log.json", "logs/app.log", "logs/sub/deep.log"]
        );
        assert!(
            !names.iter().any(|n| n.contains("old.zip")),
            "zip 不二次打包"
        );
        assert!(
            !names.iter().any(|n| n.contains("skillbox-log-999")),
            "不打进自己"
        );

        let deep = {
            let mut entry = za.by_name("logs/sub/deep.log").unwrap();
            let mut content = String::new();
            std::io::Read::read_to_string(&mut entry, &mut content).unwrap();
            content
        };
        assert_eq!(deep, "deep");

        let json = {
            let mut entry = za.by_name("audit-log.json").unwrap();
            let mut json = String::new();
            std::io::Read::read_to_string(&mut entry, &mut json).unwrap();
            json
        };
        assert!(json.contains("\"kind\": \"install\""));
        assert!(json.contains("安装成功"));
    }

    #[test]
    fn logs_export_missing_logs_dir_yields_audit_only() {
        let env = SysEnv::new();
        let logs = env.root.path().join("no-such-logs");
        let dest = env.root.path().join("out").join("export.zip");
        let outcome = logs_export(env.fs.as_ref(), &logs, &[], &dest).unwrap();
        assert_eq!(outcome.file_count, 1, "仅 audit-log.json");
        assert!(dest.exists(), "父目录自动创建");
    }
}
