//! [`IndexStore`] 的 SQLite 实现（`skills` / `skill_targets` 两表写入面）。
//!
//! 与 [`crate::Store`] 共享同一 `Arc<Mutex<Connection>>`：ipc 侧一个连接
//! 同时服务读（Store）与写（DbIndexStore），WAL + busy_timeout 下无锁竞争
//! 之外的额外代价。

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use skillbox_domain::{AppError, AppResult, OriginKind, SkillId, SyncMode, ToolId};
use skillbox_ports::{IndexStore, OriginInfo};

fn db_err(e: rusqlite::Error) -> AppError {
    AppError::database(e.to_string())
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// SQLite 索引写入端口实现。
#[derive(Debug, Clone)]
pub struct DbIndexStore {
    conn: Arc<Mutex<Connection>>,
}

impl DbIndexStore {
    /// 以共享连接构造（`Store::index_store` 的底层）。
    pub fn new(conn: Arc<Mutex<Connection>>) -> Self {
        DbIndexStore { conn }
    }

    /// 独立打开（不与 Store 共享连接的场景）。
    pub fn open(path: &Path) -> AppResult<Self> {
        Ok(Self::new(Arc::new(Mutex::new(crate::open(path)?))))
    }
}

impl IndexStore for DbIndexStore {
    fn insert_skill(
        &self,
        name: &str,
        description: &str,
        origin: &OriginInfo,
        canonical_path: &Path,
        content_hash: Option<&str>,
    ) -> AppResult<SkillId> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        let now = now_ms();
        // state 列仅作"上次意图参考"，写入时磁盘真相未知，占位 unknown。
        conn.execute(
            "INSERT INTO skills (name, description, origin_kind, origin_ref, \
             origin_subpath, origin_revision, canonical_path, content_hash, \
             created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
            rusqlite::params![
                name,
                description,
                origin.kind.as_str(),
                origin.ref_path,
                origin.subpath,
                origin.revision,
                canonical_path.to_string_lossy(),
                content_hash,
                now,
            ],
        )
        .map_err(db_err)?;
        Ok(SkillId(conn.last_insert_rowid()))
    }

    fn upsert_target(
        &self,
        skill_id: SkillId,
        tool_id: &ToolId,
        path: &Path,
        mode: SyncMode,
        source_hash: Option<&str>,
    ) -> AppResult<()> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        conn.execute(
            "INSERT INTO skill_targets (skill_id, tool_id, path, mode, state, synced_at, source_hash) \
             VALUES (?1, ?2, ?3, ?4, 'unknown', ?5, ?6) \
             ON CONFLICT(skill_id, tool_id) DO UPDATE SET \
             path = excluded.path, mode = excluded.mode, state = excluded.state, \
             synced_at = excluded.synced_at, source_hash = excluded.source_hash",
            rusqlite::params![
                skill_id.0,
                tool_id.0,
                path.to_string_lossy(),
                mode.as_str(),
                now_ms(),
                source_hash,
            ],
        )
        .map_err(db_err)?;
        Ok(())
    }

    fn delete_target(&self, skill_id: SkillId, tool_id: &ToolId) -> AppResult<()> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        conn.execute(
            "DELETE FROM skill_targets WHERE skill_id = ?1 AND tool_id = ?2",
            rusqlite::params![skill_id.0, tool_id.0],
        )
        .map_err(db_err)?;
        Ok(())
    }

    fn delete_skill(&self, skill_id: SkillId) -> AppResult<()> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        let tx = conn.unchecked_transaction().map_err(db_err)?;
        tx.execute(
            "DELETE FROM skill_targets WHERE skill_id = ?1",
            [skill_id.0],
        )
        .map_err(db_err)?;
        tx.execute("DELETE FROM skill_tags WHERE skill_id = ?1", [skill_id.0])
            .map_err(db_err)?;
        // 预设成员清理（v1.4）：从所有预设移除该 id；清空的预设整行删除，
        // 维持「预设成员全部存在」不变量。
        cleanup_presets_on_delete(&tx, skill_id)?;
        tx.execute("DELETE FROM skills WHERE id = ?1", [skill_id.0])
            .map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(())
    }

    fn refresh_skill(
        &self,
        skill_id: SkillId,
        description: &str,
        origin: &OriginInfo,
        content_hash: Option<&str>,
    ) -> AppResult<()> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        let changed = conn
            .execute(
                "UPDATE skills SET description = ?1, origin_kind = ?2, origin_ref = ?3, \
                 origin_subpath = ?4, origin_revision = ?5, content_hash = ?6, \
                 updated_at = ?7 WHERE id = ?8",
                rusqlite::params![
                    description,
                    origin.kind.as_str(),
                    origin.ref_path,
                    origin.subpath,
                    origin.revision,
                    content_hash,
                    now_ms(),
                    skill_id.0,
                ],
            )
            .map_err(db_err)?;
        if changed == 0 {
            return Err(AppError::not_found(format!("skill #{skill_id} 不存在")));
        }
        Ok(())
    }
}

/// `skill_targets` 单行（读侧投影；engine 的 `TargetRecord` 组装原料）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetRow {
    pub skill_id: SkillId,
    pub tool_id: ToolId,
    pub path: PathBuf,
    pub mode: SyncMode,
    pub synced_at: i64,
    pub source_hash: Option<String>,
}

/// `audit_log` 单行（时间倒序读取用）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditRow {
    pub id: i64,
    pub at: i64,
    pub kind: String,
    pub target: String,
    pub message: String,
}

/// `skill_tags` 单行 (skill_id, tag)。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillTagRow {
    pub skill_id: SkillId,
    pub tag: String,
}

/// `presets` 单行（REVIEW C.2 #6：批量部署意图的命名存储）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetRow {
    pub name: String,
    /// 成员 skill id 列表（去重保序，JSON 存储于 `skill_ids` 列）。
    pub skill_ids: Vec<SkillId>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 行 → `TargetRow`。未知 mode 字面值报 Database（schema 违约）。
fn target_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TargetRow> {
    let tool_id: String = row.get(1)?;
    let mode: String = row.get(3)?;
    Ok(TargetRow {
        skill_id: SkillId(row.get(0)?),
        tool_id: ToolId(tool_id),
        path: PathBuf::from(row.get::<_, String>(2)?),
        mode: SyncMode::from_str_opt(&mode).ok_or_else(|| {
            rusqlite::Error::FromSqlConversionFailure(3, rusqlite::types::Type::Text, {
                let mode = mode.clone();
                Box::new(std::io::Error::other(format!("未知 mode 字面值: {mode}")))
            })
        })?,
        synced_at: row.get(4)?,
        source_hash: row.get(5)?,
    })
}

// ---------------------------------------------------------------------------
// Store：读侧 + settings（IPC 直接查询的落点，见 ports::IndexStore 文档）
// ---------------------------------------------------------------------------

use skillbox_domain::SkillMeta;

/// SQLite 读侧句柄（与 [`DbIndexStore`] 共享连接）。
#[derive(Debug, Clone)]
pub struct Store {
    conn: Arc<Mutex<Connection>>,
}

impl Store {
    /// 打开（或创建）`skillbox.db` 并跑到最新 schema。
    pub fn open(path: &Path) -> AppResult<Store> {
        Ok(Store {
            conn: Arc::new(Mutex::new(crate::open(path)?)),
        })
    }

    /// 共享同一连接的索引写入端口（`Arc<DbIndexStore>` 供 engine 注入）。
    pub fn index_store(&self) -> Arc<DbIndexStore> {
        Arc::new(DbIndexStore::new(self.conn.clone()))
    }

    /// 全部 skill 行（按 id 升序）。
    pub fn list_skills(&self) -> AppResult<Vec<SkillMeta>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, description, origin_kind, origin_ref, origin_subpath, \
                 origin_revision, canonical_path, content_hash, created_at, updated_at \
                 FROM skills ORDER BY id",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], skill_meta_row)
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        Ok(rows)
    }

    /// 单个 skill 行。
    pub fn get_skill(&self, id: SkillId) -> AppResult<Option<SkillMeta>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        conn.query_row(
            "SELECT id, name, description, origin_kind, origin_ref, origin_subpath, \
             origin_revision, canonical_path, content_hash, created_at, updated_at \
             FROM skills WHERE id = ?1",
            [id.0],
            skill_meta_row,
        )
        .optional()
        .map_err(db_err)
    }

    /// 全部部署意图记录（按 skill_id, tool_id 升序）。
    pub fn list_targets(&self) -> AppResult<Vec<TargetRow>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        let mut stmt = conn
            .prepare(
                "SELECT skill_id, tool_id, path, mode, synced_at, source_hash \
                 FROM skill_targets ORDER BY skill_id, tool_id",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], target_row)
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        Ok(rows)
    }

    /// 读 settings 值。
    pub fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
            r.get::<_, String>(0)
        })
        .optional()
        .map_err(db_err)
    }

    /// 写 settings 值（upsert）。
    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) \
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params![key, value],
        )
        .map_err(db_err)?;
        Ok(())
    }

    /// 全部标签行（skill_id, tag 升序）。
    pub fn list_all_tags(&self) -> AppResult<Vec<SkillTagRow>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        let mut stmt = conn
            .prepare("SELECT skill_id, tag FROM skill_tags ORDER BY skill_id, tag")
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], |row| {
                Ok(SkillTagRow {
                    skill_id: SkillId(row.get(0)?),
                    tag: row.get(1)?,
                })
            })
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        Ok(rows)
    }

    /// 标签校验规则（`set_skill_tags` 与 IPC 共用）。
    pub const TAG_MAX_LEN: usize = 32;
    pub const TAG_MAX_COUNT: usize = 16;

    /// 归一化标签列表：逐项 trim → 拒空 / 拒超长 → 按原序去重 → 拒超数。
    /// 返回归一化结果（写入方与 dry_run 预览共用）。
    pub fn normalize_tags(tags: &[String]) -> AppResult<Vec<String>> {
        let mut out: Vec<String> = Vec::new();
        for raw in tags {
            let tag = raw.trim();
            if tag.is_empty() {
                return Err(AppError::invalid_input("标签不能为空（或全为空白）"));
            }
            if tag.chars().count() > Self::TAG_MAX_LEN {
                return Err(AppError::invalid_input(format!(
                    "标签超长（≤ {} 字符）: {tag:?}",
                    Self::TAG_MAX_LEN
                )));
            }
            if !out.iter().any(|t| t == tag) {
                out.push(tag.to_string());
            }
        }
        if out.len() > Self::TAG_MAX_COUNT {
            return Err(AppError::invalid_input(format!(
                "单个 skill 标签数超限（≤ {} 个）",
                Self::TAG_MAX_COUNT
            )));
        }
        Ok(out)
    }

    /// 整组替换某 skill 的标签（全删全插，单事务）。
    /// skill 不存在 → NotFound；tags 经 [`Self::normalize_tags`] 归一化。
    pub fn set_skill_tags(&self, skill_id: SkillId, tags: &[String]) -> AppResult<Vec<String>> {
        let normalized = Self::normalize_tags(tags)?;
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        let exists: bool = conn
            .query_row(
                "SELECT COUNT(*) FROM skills WHERE id = ?1",
                [skill_id.0],
                |r| r.get::<_, i64>(0),
            )
            .map_err(db_err)?
            > 0;
        if !exists {
            return Err(AppError::not_found(format!("skill #{skill_id} 不存在")));
        }
        let tx = conn.unchecked_transaction().map_err(db_err)?;
        tx.execute("DELETE FROM skill_tags WHERE skill_id = ?1", [skill_id.0])
            .map_err(db_err)?;
        for tag in &normalized {
            tx.execute(
                "INSERT INTO skill_tags (skill_id, tag) VALUES (?1, ?2)",
                rusqlite::params![skill_id.0, tag],
            )
            .map_err(db_err)?;
        }
        tx.commit().map_err(db_err)?;
        Ok(normalized)
    }

    /// 追加一条审计日志（关键写操作的落点，`log_event` 调用）。
    pub fn audit_log_append(&self, kind: &str, target: &str, message: &str) -> AppResult<()> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        conn.execute(
            "INSERT INTO audit_log (at, kind, target, message) VALUES (?1, ?2, ?3, ?4)",
            rusqlite::params![now_ms(), kind, target, message],
        )
        .map_err(db_err)?;
        Ok(())
    }

    /// 最近 `limit` 条审计日志（id 倒序 = 时间倒序）。
    pub fn audit_log_recent(&self, limit: u64) -> AppResult<Vec<AuditRow>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, at, kind, target, message FROM audit_log \
                 ORDER BY id DESC LIMIT ?1",
            )
            .map_err(db_err)?;
        let rows = stmt
            .query_map([limit], |row| {
                Ok(AuditRow {
                    id: row.get(0)?,
                    at: row.get(1)?,
                    kind: row.get(2)?,
                    target: row.get(3)?,
                    message: row.get(4)?,
                })
            })
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        Ok(rows)
    }

    // -----------------------------------------------------------------
    // 预设（REVIEW C.2 #6；`presets` 第 7 张表）
    // -----------------------------------------------------------------

    /// 预设名校验上限。
    pub const PRESET_NAME_MAX_LEN: usize = 64;

    /// 全部预设（名称字典序）。
    pub fn list_presets(&self) -> AppResult<Vec<PresetRow>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        let mut stmt = conn
            .prepare("SELECT name, skill_ids, created_at, updated_at FROM presets ORDER BY name")
            .map_err(db_err)?;
        let rows = stmt
            .query_map([], preset_row)
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        Ok(rows)
    }

    /// 预设名归一化：trim → 拒空 / 拒超长。
    pub fn normalize_preset_name(name: &str) -> AppResult<String> {
        let name = name.trim();
        if name.is_empty() {
            return Err(AppError::invalid_input("预设名不能为空（或全为空白）"));
        }
        if name.chars().count() > Self::PRESET_NAME_MAX_LEN {
            return Err(AppError::invalid_input(format!(
                "预设名超长（≤ {} 字符）: {name:?}",
                Self::PRESET_NAME_MAX_LEN
            )));
        }
        Ok(name.to_string())
    }

    /// 新建 / 覆盖同名预设：name 归一化，skill_ids 去重保序、
    /// 非空且全部存在（不存在整体拒绝，零写入）。`created_at` 首建时写入。
    pub fn upsert_preset(&self, name: &str, skill_ids: &[SkillId]) -> AppResult<PresetRow> {
        let name = Self::normalize_preset_name(name)?;
        let mut ids: Vec<SkillId> = Vec::new();
        for id in skill_ids {
            if !ids.contains(id) {
                ids.push(*id);
            }
        }
        if ids.is_empty() {
            return Err(AppError::invalid_input("预设至少包含 1 个 Skill"));
        }
        let raw = serde_json::to_string(&ids.iter().map(|i| i.0).collect::<Vec<_>>())
            .map_err(|e| AppError::internal(format!("序列化失败: {e}")))?;
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        // 成员存在性预检：任一 id 不在 skills 表 → 整体拒绝。
        let mut stmt = conn
            .prepare("SELECT COUNT(*) FROM skills WHERE id = ?1")
            .map_err(db_err)?;
        for id in &ids {
            let exists: bool = stmt
                .query_row([id.0], |r| r.get::<_, i64>(0))
                .map_err(db_err)?
                > 0;
            if !exists {
                return Err(AppError::not_found(format!("skill #{} 不存在", id.0)));
            }
        }
        drop(stmt);
        let now = now_ms();
        conn.execute(
            "INSERT INTO presets (name, skill_ids, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?3) \
             ON CONFLICT(name) DO UPDATE SET \
             skill_ids = excluded.skill_ids, updated_at = excluded.updated_at",
            rusqlite::params![name, raw, now],
        )
        .map_err(db_err)?;
        // 回读 DB 正本：覆盖时 created_at 保留首建值。
        let mut stmt = conn
            .prepare("SELECT name, skill_ids, created_at, updated_at FROM presets WHERE name = ?1")
            .map_err(db_err)?;
        let row = stmt.query_row([&name], preset_row).map_err(db_err)?;
        Ok(row)
    }

    /// 删除预设；不存在 → NotFound。
    pub fn delete_preset(&self, name: &str) -> AppResult<()> {
        let name = Self::normalize_preset_name(name)?;
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::database("DB 连接锁中毒"))?;
        let removed = conn
            .execute("DELETE FROM presets WHERE name = ?1", [name.clone()])
            .map_err(db_err)?;
        if removed == 0 {
            return Err(AppError::not_found(format!("预设 {name:?} 不存在")));
        }
        Ok(())
    }
}

/// 行 → `PresetRow`（`skill_ids` JSON 损坏 → Database 违约上报）。
fn preset_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PresetRow> {
    let raw: String = row.get(1)?;
    let ids: Vec<i64> = serde_json::from_str(&raw).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(1, rusqlite::types::Type::Text, {
            let raw = raw.clone();
            Box::new(std::io::Error::other(format!(
                "presets.skill_ids 已损坏 ({e}): {raw}"
            )))
        })
    })?;
    Ok(PresetRow {
        name: row.get(0)?,
        skill_ids: ids.into_iter().map(SkillId).collect(),
        created_at: row.get(2)?,
        updated_at: row.get(3)?,
    })
}

/// 事务内预设成员清理（`delete_skill` 级联）：从所有预设移除被删 id；
/// 清空的预设整行删除。损坏的 JSON 行跳过（读取侧另行上报），删除流程
/// 不因此失败。
fn cleanup_presets_on_delete(tx: &rusqlite::Transaction<'_>, skill_id: SkillId) -> AppResult<()> {
    let mut stmt = tx
        .prepare("SELECT name, skill_ids FROM presets")
        .map_err(db_err)?;
    let rows: Vec<(String, String)> = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(db_err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(db_err)?;
    drop(stmt);
    for (name, raw) in rows {
        let Ok(ids) = serde_json::from_str::<Vec<i64>>(&raw) else {
            continue;
        };
        let total = ids.len();
        let kept: Vec<i64> = ids.into_iter().filter(|id| *id != skill_id.0).collect();
        if kept.len() == total {
            continue;
        }
        if kept.is_empty() {
            tx.execute("DELETE FROM presets WHERE name = ?1", [name])
                .map_err(db_err)?;
        } else {
            let raw = serde_json::to_string(&kept)
                .map_err(|e| AppError::internal(format!("序列化失败: {e}")))?;
            tx.execute(
                "UPDATE presets SET skill_ids = ?1, updated_at = ?2 WHERE name = ?3",
                rusqlite::params![raw, now_ms(), name],
            )
            .map_err(db_err)?;
        }
    }
    Ok(())
}

/// 行 → `SkillMeta`。
fn skill_meta_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SkillMeta> {
    let origin_kind: String = row.get(3)?;
    Ok(SkillMeta {
        id: SkillId(row.get(0)?),
        name: row.get(1)?,
        description: row.get(2)?,
        origin_kind: OriginKind::from_str_opt(&origin_kind).ok_or_else(|| {
            rusqlite::Error::FromSqlConversionFailure(3, rusqlite::types::Type::Text, {
                let origin_kind = origin_kind.clone();
                Box::new(std::io::Error::other(format!(
                    "未知 origin_kind: {origin_kind}"
                )))
            })
        })?,
        origin_ref: row.get(4)?,
        origin_subpath: row.get(5)?,
        origin_revision: row.get(6)?,
        canonical_path: PathBuf::from(row.get::<_, String>(7)?),
        content_hash: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 共享内存库（同一 `Connection` 模拟 Store + DbIndexStore 共存）。
    fn shared() -> (Store, Arc<DbIndexStore>) {
        let conn = crate::open_in_memory().unwrap();
        let conn = Arc::new(Mutex::new(conn));
        let store = Store { conn: conn.clone() };
        (store, Arc::new(DbIndexStore::new(conn)))
    }

    #[test]
    fn insert_then_read_skill_meta() {
        let (store, index) = shared();
        let origin = OriginInfo::git("https://x", Some("sub".into()), Some("r1".into()));
        let id = index
            .insert_skill(
                "demo",
                "描述",
                &origin,
                Path::new("/central/demo"),
                Some("h1"),
            )
            .unwrap();

        let meta = store.get_skill(id).unwrap().unwrap();
        assert_eq!(meta.id, id);
        assert_eq!(meta.name, "demo");
        assert_eq!(meta.origin_kind, OriginKind::Git);
        assert_eq!(meta.origin_ref.as_deref(), Some("https://x"));
        assert_eq!(meta.origin_subpath.as_deref(), Some("sub"));
        assert_eq!(meta.origin_revision.as_deref(), Some("r1"));
        assert_eq!(meta.canonical_path, PathBuf::from("/central/demo"));
        assert_eq!(meta.content_hash.as_deref(), Some("h1"));
        assert_eq!(store.list_skills().unwrap().len(), 1);
        assert!(store.get_skill(SkillId(999)).unwrap().is_none());
    }

    #[test]
    fn refresh_skill_updates_mutable_columns() {
        let (store, index) = shared();
        let id = index
            .insert_skill(
                "demo",
                "旧描述",
                &OriginInfo::local(),
                Path::new("/central/demo"),
                Some("h1"),
            )
            .unwrap();
        let old = store.get_skill(id).unwrap().unwrap();

        index
            .refresh_skill(
                id,
                "新描述",
                &OriginInfo::git("https://x", Some("sub".into()), Some("r2".into())),
                Some("h2"),
            )
            .unwrap();
        let meta = store.get_skill(id).unwrap().unwrap();
        assert_eq!(meta.description, "新描述");
        assert_eq!(meta.origin_kind, OriginKind::Git);
        assert_eq!(meta.origin_revision.as_deref(), Some("r2"));
        assert_eq!(meta.content_hash.as_deref(), Some("h2"));
        assert_eq!(meta.name, "demo", "名称不可变");
        assert_eq!(meta.canonical_path, old.canonical_path, "正本位置不可变");
        assert!(meta.updated_at >= old.updated_at);

        let err = index
            .refresh_skill(SkillId(999), "x", &OriginInfo::local(), None)
            .unwrap_err();
        assert!(matches!(err.kind, skillbox_domain::ErrorKind::NotFound));
    }

    #[test]
    fn target_upsert_delete_roundtrip() {
        let (store, index) = shared();
        let id = index
            .insert_skill(
                "demo",
                "",
                &OriginInfo::local(),
                Path::new("/central/demo"),
                None,
            )
            .unwrap();
        let tool = ToolId("claude_code".into());

        index
            .upsert_target(id, &tool, Path::new("/a/demo"), SyncMode::Symlink, None)
            .unwrap();
        index
            .upsert_target(id, &tool, Path::new("/a2/demo"), SyncMode::Copy, Some("h"))
            .unwrap();
        let rows = store.list_targets().unwrap();
        assert_eq!(
            rows.len(),
            1,
            "UNIQUE(skill_id, tool_id) 应 upsert 而非追加"
        );
        assert_eq!(rows[0].path, PathBuf::from("/a2/demo"));
        assert_eq!(rows[0].mode, SyncMode::Copy);
        assert_eq!(rows[0].source_hash.as_deref(), Some("h"));

        index.delete_target(id, &tool).unwrap();
        assert!(store.list_targets().unwrap().is_empty());
    }

    #[test]
    fn delete_skill_cascades_rows() {
        let (store, index) = shared();
        let id = index
            .insert_skill(
                "demo",
                "",
                &OriginInfo::local(),
                Path::new("/central/demo"),
                None,
            )
            .unwrap();
        let tool = ToolId("codex".into());
        index
            .upsert_target(id, &tool, Path::new("/c/demo"), SyncMode::Symlink, None)
            .unwrap();
        conn_tag(&store, id);

        index.delete_skill(id).unwrap();
        assert!(store.get_skill(id).unwrap().is_none());
        assert!(store.list_targets().unwrap().is_empty());
        let tags: i64 = {
            let conn = store.conn.lock().unwrap();
            conn.query_row(
                "SELECT COUNT(*) FROM skill_tags WHERE skill_id = ?1",
                [id.0],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert_eq!(tags, 0);
    }

    fn conn_tag(store: &Store, id: SkillId) {
        let conn = store.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO skill_tags (skill_id, tag) VALUES (?1, 't')",
            [id.0],
        )
        .unwrap();
    }

    #[test]
    fn settings_upsert() {
        let (store, _index) = shared();
        assert_eq!(store.get_setting("k").unwrap(), None);
        store.set_setting("k", "v1").unwrap();
        assert_eq!(store.get_setting("k").unwrap().as_deref(), Some("v1"));
        store.set_setting("k", "v2").unwrap();
        assert_eq!(store.get_setting("k").unwrap().as_deref(), Some("v2"));
    }

    #[test]
    fn duplicate_canonical_path_rejected() {
        let (store, index) = shared();
        index
            .insert_skill("a", "", &OriginInfo::local(), Path::new("/x/a"), None)
            .unwrap();
        let dup = index.insert_skill("b", "", &OriginInfo::local(), Path::new("/x/a"), None);
        assert!(dup.is_err());
        assert!(matches!(
            dup.unwrap_err().kind,
            skillbox_domain::ErrorKind::Database
        ));
        assert!(store.get_skill(SkillId(1)).is_ok());
    }

    #[test]
    fn tags_set_full_replace_and_list() {
        let (store, index) = shared();
        let id = index
            .insert_skill(
                "demo",
                "",
                &OriginInfo::local(),
                Path::new("/central/demo"),
                None,
            )
            .unwrap();
        assert!(store.list_all_tags().unwrap().is_empty());

        store
            .set_skill_tags(id, &[" rust ".into(), "cli".into(), "rust".into()])
            .unwrap();
        let rows = store.list_all_tags().unwrap();
        assert_eq!(
            rows,
            vec![
                SkillTagRow {
                    skill_id: id,
                    tag: "cli".into()
                },
                SkillTagRow {
                    skill_id: id,
                    tag: "rust".into()
                },
            ],
            "trim + 按原序去重（列出时按 tag 排序）"
        );

        store.set_skill_tags(id, &["only".into()]).unwrap();
        let rows = store.list_all_tags().unwrap();
        assert_eq!(
            rows,
            vec![SkillTagRow {
                skill_id: id,
                tag: "only".into()
            }],
            "整组替换"
        );

        store.set_skill_tags(id, &[]).unwrap();
        assert!(store.list_all_tags().unwrap().is_empty(), "空列表 = 清空");
    }

    #[test]
    fn tags_validation_rejects_bad_input() {
        let (store, index) = shared();
        let id = index
            .insert_skill(
                "demo",
                "",
                &OriginInfo::local(),
                Path::new("/central/demo"),
                None,
            )
            .unwrap();
        // 空 / 全空白
        assert!(store.set_skill_tags(id, &["".into()]).is_err());
        assert!(store.set_skill_tags(id, &["   ".into()]).is_err());
        // 超长（> 32 字符）
        let long = "x".repeat(33);
        assert!(store.set_skill_tags(id, &[long]).is_err());
        // 超数（> 16 个）
        let many: Vec<String> = (0..17).map(|i| i.to_string()).collect();
        assert!(store.set_skill_tags(id, &many).is_err());
        // skill 不存在
        let err = store
            .set_skill_tags(SkillId(999), &["a".into()])
            .unwrap_err();
        assert!(matches!(err.kind, skillbox_domain::ErrorKind::NotFound));
        // 以上全部失败：表应保持为空
        assert!(store.list_all_tags().unwrap().is_empty());
    }

    #[test]
    fn audit_log_append_and_recent_desc() {
        let (store, _index) = shared();
        assert!(store.audit_log_recent(10).unwrap().is_empty());
        for i in 0..3 {
            store
                .audit_log_append("install", &format!("skill-{i}"), "安装")
                .unwrap();
        }
        let rows = store.audit_log_recent(2).unwrap();
        assert_eq!(rows.len(), 2, "LIMIT 生效");
        assert_eq!(rows[0].target, "skill-2", "id 倒序 = 最新在前");
        assert_eq!(rows[1].target, "skill-1");
        assert_eq!(rows[0].kind, "install");
        assert!(rows[0].at > 0);
        let all = store.audit_log_recent(500).unwrap();
        assert_eq!(all.len(), 3);
    }

    #[test]
    fn preset_roundtrip_overwrite_delete() {
        let (store, index) = shared();
        let a = index
            .insert_skill("a", "", &OriginInfo::local(), Path::new("/x/a"), None)
            .unwrap();
        let b = index
            .insert_skill("b", "", &OriginInfo::local(), Path::new("/x/b"), None)
            .unwrap();

        // 名字 trim + 成员去重保序
        let row = store.upsert_preset("  daily  ", &[a, b, a]).unwrap();
        assert_eq!(row.name, "daily");
        assert_eq!(row.skill_ids, vec![a, b]);
        let rows = store.list_presets().unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].name, "daily");

        // 覆盖同名：成员整体替换，created_at 保留首建值
        let row2 = store.upsert_preset("daily", &[b]).unwrap();
        assert_eq!(row2.skill_ids, vec![b]);
        assert_eq!(row2.created_at, row.created_at, "覆盖保留首建 created_at");
        assert!(row2.updated_at >= row.updated_at);
        let rows = store.list_presets().unwrap();
        assert_eq!(rows.len(), 1, "同名覆盖而非追加");
        assert_eq!(rows[0].skill_ids, vec![b]);

        // 删除
        store.delete_preset("daily").unwrap();
        assert!(store.list_presets().unwrap().is_empty());
        let err = store.delete_preset("daily").unwrap_err();
        assert!(matches!(err.kind, skillbox_domain::ErrorKind::NotFound));
    }

    #[test]
    fn preset_validation_rejects_bad_input() {
        let (store, index) = shared();
        let a = index
            .insert_skill("a", "", &OriginInfo::local(), Path::new("/x/a"), None)
            .unwrap();

        // 空 / 全空白名
        assert!(store.upsert_preset("", &[a]).is_err());
        assert!(store.upsert_preset("   ", &[a]).is_err());
        // 超长（> 64 字符）
        let long = "x".repeat(65);
        assert!(store.upsert_preset(&long, &[a]).is_err());
        // 空成员
        assert!(store.upsert_preset("p", &[]).is_err());
        // 成员不存在 → 整体拒绝
        let err = store.upsert_preset("p", &[a, SkillId(999)]).unwrap_err();
        assert!(matches!(err.kind, skillbox_domain::ErrorKind::NotFound));
        // 以上全部失败：表应保持为空
        assert!(store.list_presets().unwrap().is_empty());
    }

    #[test]
    fn delete_skill_cleans_preset_membership() {
        let (store, index) = shared();
        let a = index
            .insert_skill("a", "", &OriginInfo::local(), Path::new("/x/a"), None)
            .unwrap();
        let b = index
            .insert_skill("b", "", &OriginInfo::local(), Path::new("/x/b"), None)
            .unwrap();
        store.upsert_preset("both", &[a, b]).unwrap();
        store.upsert_preset("only-a", &[a]).unwrap();

        index.delete_skill(a).unwrap();
        let presets = store.list_presets().unwrap();
        // 成员移除
        assert_eq!(
            presets.iter().find(|p| p.name == "both").unwrap().skill_ids,
            vec![b],
            "被删 skill 从预设成员中移除"
        );
        // 清空的预设整行删除
        assert!(
            presets.iter().all(|p| p.name != "only-a"),
            "清空的预设被删除"
        );
    }
}
