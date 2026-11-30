/**
 * Load the four resource kinds for the composer picker. Each kind settles on
 * its own: a backend without `/api/skills`, a failed dataset catalog, or a slow
 * MCP list must not hide the rest.
 */
import { useEffect, useRef, useState } from "react";
import type { SessionResourceCatalog, SessionResourceItem } from "./sessionResources";
import { EMPTY_RESOURCE_CATALOG } from "./sessionResources";
import type { McpServerEntry } from "../../contracts/backend";
import { api as defaultApi, type DatasetCatalogEntry, type SkillCatalogEntry } from "../../utils/api";

export interface SessionResourceCatalogApi {
  skills: { list: () => Promise<SkillCatalogEntry[]> };
  datasets: { catalog: () => Promise<DatasetCatalogEntry[]> };
  mcpServers: { list: () => Promise<McpServerEntry[]> };
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function datasetItems(entries: DatasetCatalogEntry[]): SessionResourceItem[] {
  return entries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    description: entry.summaryZh ?? entry.summary ?? entry.description,
    source: "builtin",
    disabled: true,
    disabledReason: "暂不支持按对话选择",
  }));
}

function mcpItems(entries: McpServerEntry[]): SessionResourceItem[] {
  return entries.map((entry) => {
    const address = entry.type === "stdio" ? entry.command : entry.url;
    return {
      id: entry.name,
      name: entry.name,
      description: [entry.type ?? "stdio", address].filter(Boolean).join(" · ") || "外部工具",
      source: "installed",
    };
  });
}

export function useSessionResourcesCatalog(
  api: SessionResourceCatalogApi = defaultApi,
): SessionResourceCatalog {
  const [catalog, setCatalog] = useState<SessionResourceCatalog>({
    ...EMPTY_RESOURCE_CATALOG,
    knowledgeBases: [{
      id: "local",
      name: "本地知识库",
      description: "检索本机已构建的知识库。",
      source: "builtin",
    }],
    loading: true,
  });
  const apiRef = useRef(api);
  apiRef.current = api;

  useEffect(() => {
    let cancelled = false;
    const settle = async <T,>(
      load: () => Promise<T>,
      apply: (value: T) => void,
      kind: "skills" | "datasets" | "tools",
    ) => {
      try {
        const value = await load();
        if (!cancelled) apply(value);
      } catch (reason) {
        if (!cancelled) {
          setCatalog((current) => ({
            ...current,
            errors: { ...current.errors, [kind]: errorMessage(reason) },
          }));
        }
      }
    };

    const loadSkills = settle(
      () => apiRef.current.skills.list(),
      (entries) => {
        if (cancelled) return;
        setCatalog((current) => ({
          ...current,
          skills: entries.map((entry) => ({
            id: entry.id,
            name: entry.name,
            description: entry.description,
            source: entry.source,
          })),
        }));
      },
      "skills",
    );
    const loadDatasets = settle(
      () => apiRef.current.datasets.catalog(),
      (entries) => {
        if (cancelled) return;
        setCatalog((current) => ({ ...current, datasets: datasetItems(entries) }));
      },
      "datasets",
    );
    const loadTools = settle(
      () => apiRef.current.mcpServers.list(),
      (entries) => {
        if (cancelled) return;
        setCatalog((current) => ({ ...current, tools: mcpItems(entries) }));
      },
      "tools",
    );

    void Promise.all([loadSkills, loadDatasets, loadTools]).then(() => {
      if (cancelled) return;
      setCatalog((current) => ({ ...current, loading: false }));
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return catalog;
}
