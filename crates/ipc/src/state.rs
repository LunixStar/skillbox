//! AppState：Tauri managed state（§8 命令的共享上下文）。
//!
//! 命令 = 读 state → 组装 engine 上下文 → 调 engine。端口实例（fs / clock /
//! linker / hasher / git）在 init 时创建一次，此后只读共享。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use skillbox_domain::{AppError, AppResult, SkillId, ToolId};
use skillbox_engine::{
    CancellationToken, HealthContextInputs, IndexView, InstallContext, OpsContext, RiskLevel,
    ScanReport, SecurityReport, SkillRecord, TargetRecord, UpdateContext,
};
use skillbox_ports::{
    Clock, FileSystem, GitClient, Hasher, IndexStore, Linker, ProdClock, ProdFileSystem,
    ProdGitClient, ProdHasher, ProdLinker,
};
use skillbox_store::Store;

/// settings key：被禁用工具 id 的 JSON 数组（`tools_set_enabled` 维护）。
pub(crate) const DISABLED_TOOLS_KEY: &str = "tools.disabled";

/// 安全扫描缓存落盘文件名（与 `skillbox.db` 同目录，即 `~/.skillbox/`；
/// 不放 `cache/`——cache 是用户可一键清空的可再生内容）。
const SECURITY_CACHE_FILE: &str = "security-reports.json";

/// 落盘条目（`security-reports.json` 的元素）。
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SecurityCacheEntry {
    skill_id: SkillId,
    report: SecurityReport,
}

/// AppState 组装输入：app 层（组合根）负责创建目录后传入，ipc 保持
/// adapter-free（路径计算在 app / engine，不在 ipc）。
pub struct AppStateInputs {
    /// `skillbox.db` 路径（父目录需已存在）。
    pub db_path: PathBuf,
    /// 中央库 skills 根（`~/.skillbox/skills`）。
    pub central_root: PathBuf,
    pub cache_root: PathBuf,
    pub trash_root: PathBuf,
    pub logs_dir: PathBuf,
}

/// Tauri managed state。
pub struct AppState {
    pub store: Store,
    pub index_store: Arc<dyn IndexStore>,
    pub central_root: PathBuf,
    pub cache_root: PathBuf,
    pub trash_root: PathBuf,
    pub logs_dir: PathBuf,
    pub fs: Arc<dyn FileSystem>,
    pub clock: Arc<dyn Clock>,
    pub linker: Arc<dyn Linker>,
    pub hasher: Arc<dyn Hasher>,
    pub git: Arc<dyn GitClient>,
    /// 扫描会话（单活动实例）。
    pub scan: Arc<Mutex<ScanSession>>,
    /// 安全扫描结果缓存（skill → 最近一次报告；`security_scan` 写入，
    /// `security_report` 汇总读取；跨启动持久化到 `security-reports.json`）。
    pub security_cache: Arc<Mutex<HashMap<SkillId, SecurityReport>>>,
    /// 安全缓存落盘文件（`~/.skillbox/security-reports.json`）。
    security_file: PathBuf,
}

impl AppState {
    /// 组装 state。目录创建由 app 层负责（组合根职责）。
    pub fn init(inputs: AppStateInputs) -> AppResult<AppState> {
        let store = Store::open(&inputs.db_path)?;
        let index_store: Arc<dyn IndexStore> = store.index_store();
        let security_file = inputs
            .db_path
            .parent()
            .unwrap_or(std::path::Path::new("."))
            .join(SECURITY_CACHE_FILE);
        let fs: Arc<dyn FileSystem> = Arc::new(ProdFileSystem);
        let security_cache = Arc::new(Mutex::new(load_security_cache(fs.as_ref(), &security_file)));
        Ok(AppState {
            store,
            index_store,
            central_root: inputs.central_root,
            cache_root: inputs.cache_root,
            trash_root: inputs.trash_root,
            logs_dir: inputs.logs_dir,
            fs: fs.clone(),
            clock: Arc::new(ProdClock),
            linker: Arc::new(ProdLinker),
            hasher: Arc::new(ProdHasher),
            git: Arc::new(ProdGitClient),
            scan: Arc::new(Mutex::new(ScanSession::default())),
            security_cache,
            security_file,
        })
    }

    /// DB 快照 → engine `IndexView`（ipc 读侧转换；store 不依赖 engine）。
    pub fn index_view(&self) -> AppResult<IndexView> {
        let skills = self.store.list_skills()?;
        let records = self.store.list_targets()?;
        Ok(IndexView {
            skills: skills
                .into_iter()
                .map(|m| SkillRecord {
                    id: m.id,
                    name: m.name,
                    canonical_path: m.canonical_path,
                    content_hash: m.content_hash,
                })
                .collect(),
            records: records
                .into_iter()
                .map(|r| TargetRecord {
                    skill_id: r.skill_id,
                    tool_id: r.tool_id,
                    path: r.path,
                    mode: r.mode,
                    source_hash: r.source_hash,
                })
                .collect(),
        })
    }

    /// 入库上下文（`library_install_*` 用）。
    pub fn install_context(&self) -> InstallContext {
        InstallContext {
            central_root: self.central_root.clone(),
            cache_root: self.cache_root.clone(),
            fs: self.fs.clone(),
            clock: self.clock.clone(),
            git: self.git.clone(),
            hasher: self.hasher.clone(),
            linker: self.linker.clone(),
            index: self.index_store.clone(),
            watcher: None,
        }
    }

    /// 编排上下文（deploy / revoke / remove 用）。
    pub fn ops_context(&self) -> OpsContext {
        OpsContext {
            central_root: self.central_root.clone(),
            trash_root: self.trash_root.clone(),
            fs: self.fs.clone(),
            clock: self.clock.clone(),
            linker: self.linker.clone(),
            index: self.index_store.clone(),
            watcher: None,
        }
    }

    /// 更新上下文（`updates_check` / `updates_apply` 用）。
    pub fn update_context(&self) -> UpdateContext {
        UpdateContext {
            central_root: self.central_root.clone(),
            cache_root: self.cache_root.clone(),
            trash_root: self.trash_root.clone(),
            fs: self.fs.clone(),
            clock: self.clock.clone(),
            git: self.git.clone(),
            hasher: self.hasher.clone(),
            linker: self.linker.clone(),
            index: self.index_store.clone(),
            watcher: None,
        }
    }

    /// 体检上下文输入（`doctor_run` / `doctor_fix` 用）。
    pub fn health_inputs(&self) -> AppResult<HealthContextInputs> {
        Ok(HealthContextInputs {
            fs: self.fs.clone(),
            clock: self.clock.clone(),
            linker: self.linker.clone(),
            hasher: self.hasher.clone(),
            central_root: self.central_root.clone(),
            index: self.index_view()?,
            disabled: self.disabled_tools()?,
        })
    }

    /// 被禁用工具（settings `tools.disabled`，JSON id 数组）。
    pub fn disabled_tools(&self) -> AppResult<Vec<ToolId>> {
        match self.store.get_setting(DISABLED_TOOLS_KEY)? {
            None => Ok(Vec::new()),
            Some(raw) => {
                let ids: Vec<String> = serde_json::from_str(&raw).map_err(|e| {
                    AppError::database(format!("settings {DISABLED_TOOLS_KEY} 已损坏: {e}"))
                })?;
                Ok(ids.into_iter().map(ToolId).collect())
            }
        }
    }

    /// 写回被禁用工具。
    pub fn set_disabled_tools(&self, ids: &[ToolId]) -> AppResult<()> {
        let raw = serde_json::to_string(&ids.iter().map(|t| t.0.as_str()).collect::<Vec<_>>())
            .map_err(|e| AppError::internal(format!("序列化失败: {e}")))?;
        self.store.set_setting(DISABLED_TOOLS_KEY, &raw)
    }

    /// 缓存单个 skill 的安全扫描结果，并 best-effort 落盘
    /// （写盘失败不影响扫描结果返回；下次启动读回已持久化的部分）。
    pub fn put_security_report(&self, id: SkillId, report: SecurityReport) {
        let mut cache = self.security_cache.lock().expect("security_cache poisoned");
        cache.insert(id, report);
        let entries: Vec<SecurityCacheEntry> = cache
            .iter()
            .map(|(skill_id, report)| SecurityCacheEntry {
                skill_id: *skill_id,
                report: report.clone(),
            })
            .collect();
        drop(cache);
        if let Ok(raw) = serde_json::to_string(&entries) {
            let _ = self.fs.write(&self.security_file, raw.as_bytes());
        }
    }

    /// 追加一条审计日志（best-effort：失败只忽略，绝不影响主操作结果）。
    /// 关键写操作（install / remove / deploy / revoke / set_mode / fix /
    /// update / tags_set / cache_clear / trash_restore / logs_export）的
    /// 落点——`system_logs_export` 据此产出真实的审计内容。
    pub fn log_event(&self, kind: &str, target: &str, message: &str) {
        let _ = self.store.audit_log_append(kind, target, message);
    }

    /// 全库安全概览：合并已扫描 skill 的缓存报告
    /// （risk_level 取最高，findings 合并后按文件 / 行排序）。
    pub fn security_overview(&self) -> SecurityReport {
        let cache = self.security_cache.lock().expect("security_cache poisoned");
        let mut risk_level = RiskLevel::Low;
        let mut findings = Vec::new();
        for report in cache.values() {
            if report.risk_level > risk_level {
                risk_level = report.risk_level;
            }
            findings.extend(report.findings.iter().cloned());
        }
        drop(cache);
        findings.sort_by(|a, b| (&a.rule_id, &a.file, a.line).cmp(&(&b.rule_id, &b.file, b.line)));
        SecurityReport {
            risk_level,
            findings,
        }
    }
}

/// 扫描会话（单活动实例；`scan_start` / `scan_cancel` / `scan_status` 共享）。
#[derive(Default)]
pub struct ScanSession {
    pub running: bool,
    pub started_at_ms: Option<i64>,
    pub cancel: Option<CancellationToken>,
    pub report: Option<ScanReport>,
    pub error: Option<String>,
}

/// 启动时读回持久化的安全扫描缓存（缺失 / 损坏 → 空表，静默降级）。
fn load_security_cache(
    fs: &dyn FileSystem,
    path: &std::path::Path,
) -> HashMap<SkillId, SecurityReport> {
    let mut map = HashMap::new();
    let Ok(raw) = fs.read_to_string(path) else {
        return map;
    };
    let Ok(entries) = serde_json::from_str::<Vec<SecurityCacheEntry>>(&raw) else {
        return map;
    };
    for entry in entries {
        map.insert(entry.skill_id, entry.report);
    }
    map
}
