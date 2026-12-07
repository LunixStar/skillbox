//! project —— 项目级工作区（REVIEW N2 / v2.0 最小闭环）。
//!
//! 只消费 adapter 表已声明的 `project_skills_dir`，不新增自定义工具面。
//! 项目根由用户显式提供，本模块负责：目录解析、项目扫描根、项目级部署
//! 目录与 open_path 的安全 id。所有 IO 仍经 ports，路径拼接集中于此。

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use skillbox_adapters::{self as adapters, PathScope};
use skillbox_domain::{AppError, AppResult, ToolId};
use skillbox_ports::FileSystem;


use crate::env::scan_roots;
use crate::types::ScanRoot;

/// settings 表中的项目根键（组合根外唯一约定点）。
pub const PROJECT_ROOT_KEY: &str = "project.root";

/// 项目级工具目录。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectToolDir {
    pub tool_id: ToolId,
    pub path: PathBuf,
}

/// 校验并规范化用户选择的项目根。
///
/// - 必须是绝对路径；
/// - 必须已存在且为真实目录（拒绝链接，与 install 来源校验一致）。
pub fn normalize_project_root(
    fs: &dyn FileSystem,
    raw: &str,
) -> AppResult<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::invalid_input("项目根路径不能为空"));
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err(AppError::invalid_input("项目根必须是绝对路径"));
    }
    let meta = fs
        .symlink_metadata(&path)
        .map_err(|e| AppError::io(format!("读取项目根失败: {e}")))?;
    if meta.kind != skillbox_ports::EntryKind::Dir {
        return Err(AppError::invalid_input("项目根必须是真实目录"));
    }
    fs.canonicalize(&path)
}

/// 当前平台支持项目级路径的工具目录（按工具表顺序，去重）。
///
/// 仅返回**存在**的目录；项目工作区只展示正在使用的 agent，避免把一个
/// 空项目渲染成几十个可部署槽位。
pub fn project_tool_dirs(fs: &dyn FileSystem, root: &Path) -> Vec<ProjectToolDir> {
    let mut out = Vec::new();
    for adapter in adapters::all().iter().filter(|a| a.platform_matches()) {
        let Some(path) = adapter.resolve_project_skills_dir(root) else {
            continue;
        };
        if fs.exists(&path) && !out.iter().any(|d: &ProjectToolDir| d.path == path) {
            out.push(ProjectToolDir {
                tool_id: ToolId(adapter.id.to_string()),
                path,
            });
        }
    }
    out
}

/// 项目级扫描根：全部存在的项目工具目录（可部署，非 read-only）。
pub fn project_scan_roots(fs: &dyn FileSystem, root: &Path) -> Vec<ScanRoot> {
    project_tool_dirs(fs, root)
        .into_iter()
        .map(|d| ScanRoot::new(d.path).for_tool(d.tool_id))
        .collect()
}

/// 解析项目级部署目录：工具必须声明项目级路径且目录存在。
pub fn project_deploy_dir(
    fs: &dyn FileSystem,
    root: &Path,
    tool_id: &ToolId,
) -> AppResult<PathBuf> {
    let adapter = adapters::find(&tool_id.0)
        .ok_or_else(|| AppError::not_found(format!("未知工具: {}", tool_id.0)))?;
    let path = adapter
        .resolve_project_skills_dir(root)
        .ok_or_else(|| AppError::invalid_input(format!("工具 {} 无项目级 skills 目录", tool_id.0)))?;
    if !fs.exists(&path) {
        return Err(AppError::not_found(format!(
            "项目级目录不存在: {}",
            path.display()
        )));
    }
    Ok(path)
}

/// 全局扫描根 + 项目扫描根（项目根为 None 时等价全局扫描）。
pub fn global_and_project_scan_roots(
    fs: &dyn FileSystem,
    scope: &PathScope,
    central_root: &Path,
    project_root: Option<&Path>,
) -> Vec<ScanRoot> {
    let mut roots = scan_roots(fs, scope, &skillbox_adapters::ToolOverrides::new(), &[], central_root);
    if let Some(root) = project_root {
        roots.extend(project_scan_roots(fs, root));
    }
    roots
}

#[cfg(test)]
mod tests {
    use super::*;
    use skillbox_ports::ProdFileSystem;
    use tempfile::tempdir;

    #[test]
    fn normalize_project_root_requires_absolute_real_dir() {
        let fs = ProdFileSystem;
        let dir = tempdir().unwrap();
        let root = normalize_project_root(&fs, dir.path().to_str().unwrap()).unwrap();
        assert!(root.is_absolute());

        assert!(normalize_project_root(&fs, "relative").is_err());
    }

    #[test]
    fn project_roots_only_include_existing_declared_dirs() {
        let fs = ProdFileSystem;
        let root = tempdir().unwrap();
        std::fs::create_dir_all(root.path().join(".claude").join("skills")).unwrap();
        let dirs = project_tool_dirs(&fs, root.path());
        assert!(dirs.iter().any(|d| d.tool_id.0 == "claude_code"));
        let roots = project_scan_roots(&fs, root.path());
        assert!(roots.iter().any(|r| r.tool_id.as_ref().is_some_and(|t| t.0 == "claude_code")));
    }
}
