/**
 * Load the four resource kinds for the composer picker. Each kind settles on
 * its own: a backend without `/api/skills`, a failed dataset catalog, or a slow
 * MCP list must not hide the rest.
 *
 * The external-tool runtime state is observed only while the picker is open:
 * one probe on open plus at most one refresh every ten seconds. A failed probe
 * is non-fatal — the saved configuration stays selectable.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { builtinSkillLabel, englishSkillPreview } from "./skillChoices";
import type { SessionResourceCatalog, SessionResourceItem, ToolRuntimeStatus } from "./sessionResources";
import { EMPTY_RESOURCE_CATALOG, mcpResourceItems } from "./sessionResources";
import type { McpServerEntry } from "../../contracts/backend";
import {
  api as defaultApi,
  type DatasetCatalogEntry,
  type McpRuntimeStatus,
  type SkillCatalogEntry,
} from "../../utils/api";

export interface SessionResourceCatalogApi {
  skills: { list: () => Promise<SkillCatalogEntry[]> };
  datasets: { catalog: () => Promise<DatasetCatalogEntry[]> };
  mcpServers: { list: () => Promise<McpServerEntry[]> };
  mcpRuntime: { status: () => Promise<McpRuntimeStatus> };
}

export interface LocalKnowledgeBaseLabels {
  name: string;
  description: string;
}

const TOOL_STATUS_INTERVAL_MS = 10_000;

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function datasetItems(
  entries: DatasetCatalogEntry[],
  language: "zh-CN" | "en-US",
  unsupportedText: string,
): SessionResourceItem[] {
  return entries.map((entry) => {
    const preferZh = language.startsWith("zh");
    const description = preferZh
      ? (entry.summaryZh || entry.summary || entry.description)
      : (entry.summary || entry.summaryZh || entry.description);
    return {
      id: entry.id,
      name: entry.name,
      description,
      source: "builtin",
      disabled: true,
      disabledReason: unsupportedText,
    };
  });
}

function observedStatus(status: McpRuntimeStatus): ToolRuntimeStatus {
  return {
    phase: "ready",
    servers: Object.fromEntries(
      status.servers.map((server) => [server.name, { state: server.state, error: server.error }]),
    ),
  };
}

export function useSessionResourcesCatalog(
  api: SessionResourceCatalogApi = defaultApi,
  active = false,
  sandboxReady = false,
  localKbLabels?: LocalKnowledgeBaseLabels,
  language: "zh-CN" | "en-US" = "zh-CN",
  unsupportedText = "暂不支持按对话选择",
): SessionResourceCatalog {
  const knowledgeBaseName = localKbLabels?.name ?? "本地知识库";
  const knowledgeBaseDesc = localKbLabels?.description ?? "检索本机已构建的知识库。";
  const [catalog, setCatalog] = useState<SessionResourceCatalog>({
    ...EMPTY_RESOURCE_CATALOG,
    knowledgeBases: [{
      id: "local",
      name: knowledgeBaseName,
      description: knowledgeBaseDesc,
      source: "builtin",
    }],
    loading: true,
  });
  const apiRef = useRef(api);
  apiRef.current = api;
  const [skillsSettled, setSkillsSettled] = useState(false);
  const refreshSkills = useRef<() => void>(() => {});
  const mcpEntriesRef = useRef<McpServerEntry[]>([]);
  const toolRuntimeRef = useRef<ToolRuntimeStatus>({ phase: "idle" });

  const applyTools = () => {
    setCatalog((current) => ({
      ...current,
      tools: mcpResourceItems(mcpEntriesRef.current, toolRuntimeRef.current),
    }));
  };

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

    // A new sandbox can return HTTP 200 [] before its skills are installed.
    // Serialize retries and leave successful data and unrelated tabs untouched.
    let loadingSkills = false;
    let populated = false;
    const loadSkills = async () => {
      if (cancelled || loadingSkills || populated) return;
      loadingSkills = true;
      await settle(
        () => apiRef.current.skills.list(),
        (entries) => {
          populated = entries.length > 0;
          setCatalog((current) => {
            if (!entries.length && !current.errors.skills) return current;
            const errors = { ...current.errors };
            delete errors.skills;
            return {
              ...current,
              errors,
              skills: entries.map(({ id, name, description, descriptionZh, aliases, source, version, definitionHash, contentHash, category, library }) => ({
                id,
                name,
                description,
                descriptionEn: description,
                descriptionZh,
                aliases,
                source,
                version,
                definitionHash,
                contentHash,
                category,
                library,
              })),
            };
          });
        },
        "skills",
      );
      loadingSkills = false;
      if (!cancelled) setSkillsSettled(true);
    };
    refreshSkills.current = loadSkills;
    const loadDatasets = settle(
      () => apiRef.current.datasets.catalog(),
      (entries) => {
        if (cancelled) return;
        setCatalog((current) => ({ ...current, datasets: datasetItems(entries, language, unsupportedText) }));
      },
      "datasets",
    );
    const loadTools = settle(
      () => apiRef.current.mcpServers.list(),
      (entries) => {
        if (cancelled) return;
        mcpEntriesRef.current = entries;
        applyTools();
      },
      "tools",
    );

    void Promise.all([loadSkills(), loadDatasets, loadTools]).then(() => {
      if (cancelled) return;
      setCatalog((current) => ({ ...current, loading: false }));
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update knowledge base labels when they change
  useEffect(() => {
    setCatalog((current) => ({
      ...current,
      knowledgeBases: [{
        id: "local",
        name: knowledgeBaseName,
        description: knowledgeBaseDesc,
        source: "builtin",
      }],
    }));
  }, [knowledgeBaseName, knowledgeBaseDesc]);

  // The effects depend on emptiness, not array identity. Repeated empty
  // responses never start a new cycle. Opening the picker is a separate retry.
  const staleSkills = skillsSettled && catalog.skills.length === 0;
  useEffect(() => {
    if (active && staleSkills) refreshSkills.current();
  }, [active, staleSkills]);

  useEffect(() => {
    if (!sandboxReady || !staleSkills) return;
    const timers = [1000, 4000].map((ms) => setTimeout(() => refreshSkills.current(), ms));
    return () => timers.forEach(clearTimeout);
  }, [sandboxReady, staleSkills]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let inFlight = false;

    const probe = async (initial: boolean) => {
      if (inFlight) return;
      inFlight = true;
      if (initial) {
        toolRuntimeRef.current = { phase: "loading" };
        applyTools();
      }
      try {
        const status = await apiRef.current.mcpRuntime.status();
        if (cancelled) return;
        toolRuntimeRef.current = observedStatus(status);
      } catch {
        if (cancelled) return;
        toolRuntimeRef.current = { phase: "unavailable" };
      } finally {
        inFlight = false;
      }
      if (!cancelled) applyTools();
    };

    void probe(true);
    const timer = setInterval(() => { void probe(false); }, TOOL_STATUS_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Resolve presentation at render time, including when a request started in
  // another language. Neither a refetch nor a selection change is needed.
  const skills = useMemo(() => catalog.skills.map(item => ({
    ...item,
    displayName: builtinSkillLabel(item, language) ?? item.name,
    description: language.startsWith("zh")
      ? item.descriptionZh || item.description
      : englishSkillPreview(item) ?? item.description,
  })), [catalog.skills, language]);
  return useMemo(() => ({ ...catalog, skills }), [catalog, skills]);
}
