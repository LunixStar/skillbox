// 项目级工作区页：设置项目根 → 扫描项目技能 → 收编到中央库 → 部署中央技能到项目。
// 后端复用 project_skills_dir 声明；本页只展示相对目录，真实路径由后端解析。

import { useMemo, useState, type CSSProperties } from "react";
import { FolderOpen, RefreshCw, Rocket } from "lucide-react";
import { ipcError } from "../api/ipc";
import { useDeployApply, useLibrary, useOpenPath, useTools } from "../api/queries";
import Badge from "../components/ui/Badge";
import { Button, EmptyState } from "../components/ui";
import { useToast } from "../components/Toast";
import { useI18n } from "../i18n";
import {
  projectScanSummary,
  useProjectRegister,
  useProjectRoot,
  useProjectScan,
  useProjectScanStatus,
  useSetProjectRoot,
} from "../hooks/useProjectWorkspace";

export default function ProjectPage() {
  const { t } = useI18n();
  const toast = useToast();
  const projectRoot = useProjectRoot();
  const setProjectRoot = useSetProjectRoot();
  const tools = useTools();
  const library = useLibrary();
  const register = useProjectRegister();
  const scanProject = useProjectScan();
  const scanStatus = useProjectScanStatus();
  const deployApply = useDeployApply();
  const openPath = useOpenPath();
  const [pathInput, setPathInput] = useState("");

  const root = projectRoot.data ?? null;
  const projectSkills = useMemo(
    () => projectScanSummary(scanStatus.data?.report ?? null, root),
    [scanStatus.data?.report, root],
  );
  const projectTools = useMemo(
    () => (tools.data ?? []).filter((x) => x.projectSkillsDir),
    [tools.data],
  );

  function saveRoot() {
    setProjectRoot.mutate(pathInput.trim(), {
      onSuccess: () => toast.show(t("project.rootSaved"), "success"),
      onError: (e) => toast.show(ipcError(e), "danger"),
    });
  }

  function adopt(path: string) {
    register.mutate(path, {
      onSuccess: () => toast.show(t("library.registeredToast"), "success"),
      onError: (e) => toast.show(ipcError(e), "danger"),
    });
  }

  function deploy(skillId: number, toolId: string) {
    deployApply.mutate(
      { skillId, tools: [toolId], mode: "symlink", overwrite: false, dryRun: false, scope: "project" },
      {
        onSuccess: () => toast.show(t("project.deployed"), "success"),
        onError: (e) => toast.show(ipcError(e), "danger"),
      },
    );
  }

  return (
    <div className="flex flex-1 flex-col px-8 py-6">
      <h1 className="text-lg font-semibold text-ink">{t("project.title")}</h1>
      <p className="mt-1 text-xs text-ink-secondary">{t("project.subtitle")}</p>

      <section className="sb-card sb-fade-up mt-5 p-4" style={{ "--sb-i": 0 } as CSSProperties}>
        <h3 className="text-sm font-semibold text-ink">{t("project.rootTitle")}</h3>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            placeholder={root ?? t("project.rootPlaceholder")}
            className="h-9 min-w-[320px] flex-1 rounded-btn border border-line bg-surface px-3 text-sm text-ink placeholder:text-ink-faint focus:border-primary focus:outline-none"
          />
          <Button variant="primary" disabled={setProjectRoot.isPending || pathInput.trim().length === 0} onClick={saveRoot}>
            <FolderOpen size={13} />
            {t("project.setRoot")}
          </Button>
          <Button
            variant="secondary"
            disabled={!root || openPath.isPending}
            onClick={() => openPath.mutate("project", { onError: (e) => toast.show(ipcError(e), "danger") })}
          >
            {t("project.openRoot")}
          </Button>
        </div>
        {root && <p className="mt-2 font-mono text-xs text-ink-faint">{root}</p>}
      </section>

      <section className="sb-card sb-fade-up mt-3 p-4" style={{ "--sb-i": 1 } as CSSProperties}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">{t("project.scanTitle")}</h3>
            <p className="mt-1 text-xs text-ink-secondary">{t("project.scanHint")}</p>
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={!root || scanProject.isPending || scanStatus.data?.running}
            onClick={() =>
              scanProject.mutate(undefined, {
                onSuccess: () => toast.show(t("project.scanStarted"), "success"),
                onError: (e) => toast.show(ipcError(e), "danger"),
              })
            }
          >
            <RefreshCw size={13} className={scanStatus.data?.running ? "animate-spin" : ""} />
            {scanStatus.data?.running ? t("project.scanning") : t("project.scan")}
          </Button>
        </div>
        <div className="mt-3 space-y-2">
          {projectSkills.length === 0 ? (
            <EmptyState title={t("project.noSkillsTitle")} description={t("project.noSkillsDesc")} />
          ) : (
            projectSkills.map((skill) => (
              <div key={skill.path} className="flex items-center justify-between gap-3 rounded-[8px] bg-surface px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm text-ink">{skill.name ?? skill.dirName}</div>
                  <div className="truncate font-mono text-xs text-ink-faint">{skill.path}</div>
                </div>
                <Button size="sm" disabled={register.isPending} onClick={() => adopt(skill.path)}>
                  {t("library.register")}
                </Button>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="sb-card sb-fade-up mt-3 p-4" style={{ "--sb-i": 1 } as CSSProperties}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">{t("project.toolsTitle")}</h3>
            <p className="mt-1 text-xs text-ink-secondary">{t("project.toolsHint")}</p>
          </div>
        </div>
        <div className="mt-3 divide-y divide-line">
          {projectTools.length === 0 ? (
            <EmptyState title={t("project.noToolsTitle")} description={t("project.noToolsDesc")} />
          ) : (
            projectTools.map((tool) => (
              <div key={tool.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm text-ink">{tool.displayName}</div>
                  <div className="truncate font-mono text-xs text-ink-faint">{tool.projectSkillsDir}</div>
                </div>
                <Badge tone="neutral">{tool.enabled ? t("project.enabled") : t("project.disabled")}</Badge>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="sb-card sb-fade-up mt-3 p-4" style={{ "--sb-i": 2 } as CSSProperties}>
        <h3 className="text-sm font-semibold text-ink">{t("project.centralTitle")}</h3>
        <p className="mt-1 text-xs text-ink-secondary">{t("project.centralHint")}</p>
        <div className="mt-3 space-y-2">
          {(library.data ?? []).slice(0, 20).map((skill) => (
            <div key={skill.id} className="flex items-center justify-between gap-3 rounded-[8px] bg-surface px-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-sm text-ink">{skill.name}</div>
                <div className="truncate text-xs text-ink-faint">{skill.description}</div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {projectTools.slice(0, 4).map((tool) => (
                  <Button key={tool.id} size="sm" disabled={deployApply.isPending} onClick={() => deploy(skill.id, tool.id)}>
                    <Rocket size={12} />
                    {tool.displayName}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
