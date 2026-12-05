//! plugins —— 插件位点（TASKBOOK §2.4：只为留口子，v1 不许实现）。
//!
//! 只定义两个空 trait 与注册表，**不写任何具体插件**：
//! - [`SkillSourceProvider`]：远程技能目录数据源（v2.0 生态接入位）。
//! - [`WorkspaceProvider`]：项目级工作区根目录发现（v2.0 生态接入位）。
//!
//! 【硬约束】本模块不得引入任何网络 / 磁盘实现；注册表允许空注册。

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// 远程技能条目（`SkillSourceProvider::fetch` 返回项）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSkill {
    /// 提供方内部唯一 id（如 `skills.sh/foo/bar`）。
    pub id: String,
    pub name: String,
    pub description: String,
    /// 可安装来源（git URL / 本地路径等，语义同 `InstallSource`）。
    pub source_url: String,
}

/// 远程技能目录数据源（§2.4，v1 无实现）。
pub trait SkillSourceProvider: Send + Sync {
    fn id(&self) -> &str;
    fn fetch(&self, q: &str) -> Result<Vec<RemoteSkill>, String>;
}

/// 项目工作区根目录发现（§2.4，v1 无实现）。
pub trait WorkspaceProvider: Send + Sync {
    fn id(&self) -> &str;
    fn roots(&self) -> Vec<PathBuf>;
}

/// 插件注册表：v1 允许为空（`PluginRegistry::default()`）。
#[derive(Default)]
pub struct PluginRegistry {
    sources: Vec<Box<dyn SkillSourceProvider>>,
    workspaces: Vec<Box<dyn WorkspaceProvider>>,
}

impl PluginRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    /// 注册一个远程技能数据源。
    pub fn register_source(&mut self, provider: Box<dyn SkillSourceProvider>) {
        self.sources.push(provider);
    }

    /// 注册一个工作区发现器。
    pub fn register_workspace(&mut self, provider: Box<dyn WorkspaceProvider>) {
        self.workspaces.push(provider);
    }

    /// 已注册的数据源 id 列表（诊断 / UI 展示用）。
    pub fn source_ids(&self) -> Vec<&str> {
        self.sources.iter().map(|p| p.id()).collect()
    }

    /// 已注册的工作区发现器 id 列表。
    pub fn workspace_ids(&self) -> Vec<&str> {
        self.workspaces.iter().map(|p| p.id()).collect()
    }

    /// 依次查询全部数据源，汇总结果；单源失败记入错误列表，不中断其余源。
    pub fn fetch_all(&self, q: &str) -> (Vec<RemoteSkill>, Vec<String>) {
        let mut skills = Vec::new();
        let mut errors = Vec::new();
        for provider in &self.sources {
            match provider.fetch(q) {
                Ok(mut found) => skills.append(&mut found),
                Err(e) => errors.push(format!("{}: {e}", provider.id())),
            }
        }
        (skills, errors)
    }

    /// 汇总全部工作区根目录。
    pub fn all_roots(&self) -> Vec<PathBuf> {
        self.workspaces.iter().flat_map(|p| p.roots()).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeSource;

    impl SkillSourceProvider for FakeSource {
        fn id(&self) -> &str {
            "fake"
        }
        fn fetch(&self, q: &str) -> Result<Vec<RemoteSkill>, String> {
            if q == "boom" {
                return Err("查询失败".to_string());
            }
            Ok(vec![RemoteSkill {
                id: "fake/1".into(),
                name: "one".into(),
                description: String::new(),
                source_url: "https://x/one".into(),
            }])
        }
    }

    struct FakeWorkspace;

    impl WorkspaceProvider for FakeWorkspace {
        fn id(&self) -> &str {
            "fake-ws"
        }
        fn roots(&self) -> Vec<PathBuf> {
            vec![PathBuf::from("/ws")]
        }
    }

    #[test]
    fn empty_registry_is_valid() {
        let registry = PluginRegistry::new();
        assert!(registry.source_ids().is_empty());
        assert!(registry.workspace_ids().is_empty());
        let (skills, errors) = registry.fetch_all("q");
        assert!(skills.is_empty());
        assert!(errors.is_empty());
        assert!(registry.all_roots().is_empty());
    }

    #[test]
    fn registry_aggregates_providers_and_isolates_failures() {
        let mut registry = PluginRegistry::new();
        registry.register_source(Box::new(FakeSource));
        registry.register_workspace(Box::new(FakeWorkspace));
        assert_eq!(registry.source_ids(), vec!["fake"]);
        assert_eq!(registry.workspace_ids(), vec!["fake-ws"]);

        let (skills, errors) = registry.fetch_all("ok");
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0].id, "fake/1");
        assert!(errors.is_empty());

        let (skills, errors) = registry.fetch_all("boom");
        assert!(skills.is_empty());
        assert_eq!(errors, vec!["fake: 查询失败"]);
        assert_eq!(registry.all_roots(), vec![PathBuf::from("/ws")]);
    }
}
