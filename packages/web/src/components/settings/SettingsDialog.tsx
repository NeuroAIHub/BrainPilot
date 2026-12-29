import { DetailsSection } from "../primitives/DetailsSection";
import { FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Activity, ArrowLeft, ArrowUpRight, Bell, Check, Database, Eye, EyeOff, Globe, Loader2, Moon, Package, Palette, Pencil, Plug, Plus, Settings, Shield, SlidersHorizontal, Sun, Trash2, UserRound, Wrench, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import "./researchSettings.css";
import "./settingsClean.css";
import type {
  McpServerEntry,
  ProviderProfile,
  ProviderApi,
  ProviderContextWindow,
} from "../../contracts/backend";
import { useAuth } from "../../contexts/AuthContext";
import { usePreferences } from "../../contexts/PreferencesContext";
import { useT } from "../../i18n/useT";
import { api, type McpRuntimeStatus } from "../../utils/api";
import { runtimeConfig } from "../../config";
import { EXAMPLE_MODEL } from "@brainpilot/protocol";
import { CustomSelect } from "../primitives/CustomSelect";
import { IconButton } from "../primitives/IconButton";
import { useRetryFocus, type RememberRetryFocus } from "../primitives/useRetryFocus";
import { KnowledgeBasePanel } from "./KnowledgeBasePanel";
import { BuiltinToolsSection } from "./BuiltinToolsSection";
import { McpByokCard } from "./McpByokCard";
import { resolveMcpEntryView } from "./mcpPresetView";
import { restoreFocusAfterModalClose } from "./settingsFocusReturn";
import {
  canSubmitProviderForm,
  providerFieldErrorKey,
  validateProviderForm,
} from "./providerFormValidation";
import {
  contextWindowLabel,
  contextWindowOptions,
  contextWindowSelectValue,
  parseContextWindowOption,
  providerContextPayload,
  shouldShowCompactionHint,
  shouldShowSmallContextWindowHint,
} from "./providerContextWindow";
import { listFocusable, resolveEscapeLayer, trapFocusKeyDown } from "./settingsModalStack";
import { groupProviders, providerActionPermissions, providerApiLabel, shouldConfirmProviderRemoval } from "./providerSettingsView";
import { isConfirmedEmpty, resourceItems, type SettingsResource } from "./settingsResources";
import { installedPluginViewStatus, pluginDisplayName, pluginRuntimeFailed, statusLabelKey } from "../plugins/pluginCatalog";
import { updateMarketplaceLocation } from "../shell/workspaceNavigation";
import { useSettingsResources } from "./useSettingsResources";
import { SettingsSectionState } from "./SettingsSectionState";
import { StatusIcon } from "../primitives/StatusIcon";

export type SettingsTab = "account" | "providers" | "mcp" | "plugins" | "knowledgeBase" | "preferences";

type SettingsDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  /** Deep-link target: when opening, jump straight to this tab (e.g. the
   *  no-provider banner opens directly to "providers"). */
  initialTab?: SettingsTab;
  /** Explicit opener for Safari, which may not focus a pointer-clicked button. */
  returnFocusTo?: HTMLElement | null;
};

const ALL_TABS: Array<{ id: SettingsTab; labelKey: string; icon: LucideIcon }> = [
  { id: "account", labelKey: "settings.tab.account", icon: UserRound },
  { id: "providers", labelKey: "settings.tab.providers", icon: SlidersHorizontal },
  // "工具" tab: hosts both the built-in tool toggles (BuiltinToolsSection at
  // the top) and the MCP servers CRUD (below). Kept as tab id "mcp" for URL
  // stability; the label + icon shift to a generic tool motif since the tab
  // now covers more than MCP.
  { id: "mcp", labelKey: "settings.tab.mcp", icon: Wrench },
  { id: "plugins", labelKey: "settings.tab.plugins", icon: Package },
  { id: "knowledgeBase", labelKey: "settings.tab.knowledgeBase", icon: Database },
  { id: "preferences", labelKey: "settings.tab.preferences", icon: Settings },
];

type SettingsTabConfig = Pick<
  typeof runtimeConfig,
  "localMode" | "knowledgeBaseSettingsEnabled"
> & {
  /** Omitted means enabled: a host that predates the flag serves `/api/plugins/*`. */
  pluginsSettingsEnabled?: boolean;
};

/** Apply deployment capabilities to the Settings navigation. */
export function getSettingsTabs(config: SettingsTabConfig) {
  return ALL_TABS.filter((tab) => {
    // Local single-user mode has no host-managed identity — the account tab
    // would only show placeholder "local / local / 1970" values.
    if (config.localMode && tab.id === "account") return false;
    // Managed deployments may ship a pre-provisioned knowledge base and hide
    // the local build/configuration surface while retaining retrieval tools.
    if (!config.knowledgeBaseSettingsEnabled && tab.id === "knowledgeBase") return false;
    // A runtime-only backend serves no `/api/plugins/*`, so hide the
    // downloaded-plugin tab rather than rendering a permanent load error.
    if (config.pluginsSettingsEnabled === false && tab.id === "plugins") return false;
    return true;
  });
}

const tabs = getSettingsTabs(runtimeConfig);

/**
 * Resolve the tab to show for a requested deep link. A capability can hide the
 * requested tab (e.g. the no-provider banner deep-links to "providers"; a
 * deployment with plugins off still offers other entry points), so an
 * unavailable request falls back to the first visible tab instead of rendering
 * an active tab that is not in the nav.
 */
export function resolveInitialTab(
  requested: SettingsTab | undefined,
  available: Array<{ id: SettingsTab }>,
): SettingsTab {
  if (requested && available.some((tab) => tab.id === requested)) return requested;
  return available[0]?.id ?? "preferences";
}

const DEFAULT_PROVIDER_FORM = {
  name: "",
  baseUrl: "https://api.anthropic.com",
  api: "anthropic-messages" as ProviderApi,
  apiKey: "",
  apiKeyMasked: "",
  models: [EXAMPLE_MODEL],
  contextWindow: undefined as ProviderContextWindow | undefined,
  maxTokens: "",
  iconColor: "#111111",
  notes: "",
};

const DEFAULT_MCP_FORM = {
  name: "",
  type: "http" as McpServerEntry["type"],
  command: "",
  args: "",
  url: "",
};

const colorOptions = ["#111111", "#16a34a", "#2563eb", "#7c3aed", "#f59e0b", "#d92d20", "#64748b"];
const PROVIDER_UPDATED_EVENT = "provider-profiles-updated";

/**
 * Status/error text belongs to the section that triggered the operation. The
 * dialog used to keep one global pair, so a provider 403 stayed pinned over
 * Preferences and Account until the dialog was closed.
 */
type SettingsFeedback = {
  section: SettingsTab;
  kind: "status" | "error";
  message: string;
};

function errorMessage(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}

function splitList(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

// Profile health may be refreshed while a test is pending. Match edits, not
// health-only changes. The request identity never leaves this dialog.
function testRevision(p: ProviderProfile) {
  return JSON.stringify([p.createdAt, p.updatedAt, p.api, p.baseUrl, p.models, p.isShared]);
}

type ProviderTest = { revision: string; status: "testing" | "tested" | "error"; message: string };

export function SettingsDialog({ isOpen, onClose, initialTab, returnFocusTo }: SettingsDialogProps) {
  const { user } = useAuth();
  const preferences = usePreferences();
  const t = useT();
  const [activeTab, setActiveTab] = useState<SettingsTab>(() => resolveInitialTab(initialTab, tabs));
  const [providerForm, setProviderForm] = useState(DEFAULT_PROVIDER_FORM);
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [isProviderFormOpen, setIsProviderFormOpen] = useState(false);
  const [showProviderKey, setShowProviderKey] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [incompleteOutput, setIncompleteOutput] = useState(false);
  const [showProviderValidation, setShowProviderValidation] = useState(false);
  const [mcpForm, setMcpForm] = useState(DEFAULT_MCP_FORM);
  const [editingMcpName, setEditingMcpName] = useState<string | null>(null);
  const [isMcpFormOpen, setIsMcpFormOpen] = useState(false);
  // Operation feedback is scoped to the section that produced it: a provider
  // failure must not appear over the Account or Preferences tab.
  const [feedback, setFeedback] = useState<SettingsFeedback | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const testRequests = useRef(new Map<string, ProviderTest>());
  const [providerTestResults, setProviderTestResults] = useState(new Map<string, ProviderTest>());
  /** Non-null while the last-provider removal confirmation is open. */
  const [removeConfirmProvider, setRemoveConfirmProvider] = useState<ProviderProfile | null>(null);
  const [mcpRuntime, setMcpRuntime] = useState<McpRuntimeStatus | null>(null);

  const {
    providers: providerResource,
    mcpServers: mcpResource,
    installedPlugins: pluginResource,
    mcpByok: mcpByokStatus,
    reloadProviders,
    reloadMcpServers,
    reloadPlugins,
    refreshMcpByok,
    updateProviders,
    updateMcpServers,
  } = useSettingsResources({
    isOpen,
    pluginsEnabled: runtimeConfig.pluginsSettingsEnabled,
    fallbackError: t("settings.loadFailed"),
    // Background refresh only while the tab that shows provider health is up.
    autoRefresh: activeTab === "providers",
  });

  const providers = resourceItems(providerResource);
  const mcpServers = resourceItems(mcpResource);
  const installedPlugins = resourceItems(pluginResource);

  // A successful retry unmounts the failure notice the Retry button lives in;
  // each resource keeps its own record so focus lands on that section's heading
  // instead of falling to <body>.
  const rememberProviderRetryFocus = useRetryFocus(isOpen, providerResource);
  const rememberMcpRetryFocus = useRetryFocus(isOpen, mcpResource);
  const rememberPluginRetryFocus = useRetryFocus(isOpen, pluginResource);

  // One modal and focus boundary. Keep the overview mounted to preserve its scroll,
  // pending edits and focused opener across a visit to the detail view.
  const detail = removeConfirmProvider ? "remove" : isProviderFormOpen ? "provider" : isMcpFormOpen ? "mcp" : null;
  const opener = useRef<HTMLElement | null>(null);
  const overview = useRef<HTMLDivElement | null>(null);
  const scroll = useRef(0);
  const settingsRootRef = useRef<HTMLDivElement | null>(null);
  const settingsPanelRef = useRef<HTMLElement | null>(null);
  const mcpDialogRef = useRef<HTMLDivElement | null>(null);
  const removeConfirmRef = useRef<HTMLDivElement | null>(null);
  const providersHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const providerNameInputRef = useRef<HTMLInputElement | null>(null);
  function rememberOverview(trigger?: HTMLButtonElement) {
    opener.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    scroll.current = overview.current?.querySelector(".settings-content")?.scrollTop ?? 0;
    setFeedback(null);
  }

  function returnToOverview() {
    const target = opener.current;
    opener.current = null;
    window.requestAnimationFrame(() => {
      const list = overview.current;
      if (!list || list.hidden) return;
      const content = list.querySelector<HTMLElement>(".settings-content");
      if (content) content.scrollTop = scroll.current;
      const button = target && list.contains(target) && !target.matches(":disabled")
        ? target : list.querySelector<HTMLElement>(".settings-section__header button, .settings-tabs [aria-pressed=true]");
      button?.focus({preventScroll:true});
    });
  }

  const setSectionStatus = (section: SettingsTab, message: string) =>
    setFeedback({ section, kind: "status", message });
  const setSectionError = (section: SettingsTab, message: string) =>
    setFeedback({ section, kind: "error", message });

  const forgetTest = (id: string) => {
    testRequests.current.delete(id);
    setProviderTestResults(prev => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  };

  // Discard callbacks on close/unmount without claiming the server was stopped.
  useLayoutEffect(() => {
    const pending = testRequests.current;
    return () => pending.clear();
  }, [isOpen]);
  useLayoutEffect(() => {
    for (const [id, test] of providerTestResults) {
      const profile = providers.find(p => p.id === id);
      if (!isOpen || !profile || testRevision(profile) !== test.revision) forgetTest(id);
    }
  }, [isOpen, providers, providerTestResults]);

  const testProvider = async (providerId: string) => {
    const currentProfile = providers.find(p => p.id === providerId);
    if (!currentProfile || testRequests.current.has(providerId)) return;
    const request: ProviderTest = {revision:testRevision(currentProfile), status:"testing", message:""};
    const currentTest = () => testRequests.current.get(providerId) === request;
    testRequests.current.set(providerId, request);
    setProviderTestResults(prev => new Map(prev).set(providerId, request));
    try {
      const result = await api.providers.test(providerId, currentProfile);
      if (!currentTest()) return;
      const shouldUpdateGlobal =
        typeof result.healthCheckedAt === "number" &&
        result.modelHealth &&
        Array.isArray(result.modelHealth);
      updateProviders((current) =>
        current.map((p) => {
          if (p.id !== providerId || testRevision(p) !== request.revision) return p;
          if (
            p.isShared === true &&
            result.isShared === true &&
            !p.id.toLowerCase().startsWith("custom-model") &&
            typeof p.healthCheckedAt === "number" &&
            typeof result.healthCheckedAt === "number" &&
            p.healthCheckedAt > result.healthCheckedAt
          ) {
            return p;
          }
          return { ...p, healthStatus: result.healthStatus, healthCheckedAt: result.healthCheckedAt, modelHealth: result.modelHealth };
        }),
      );

      const totalCount = result.modelHealth?.length ?? 0;
      let displayMessage = "";
      if (totalCount === 0) {
        displayMessage = t("settings.providers.test.noModels");
      } else {
        const healthyCount = result.modelHealth?.filter((m) => m.status === "healthy").length ?? 0;
        const degradedCount = result.modelHealth?.filter((m) => m.status === "degraded").length ?? 0;
        const unknownCount = result.modelHealth?.filter((m) => m.status === "unknown").length ?? 0;
        const unavailableCount = result.modelHealth?.filter((m) => m.status === "unavailable").length ?? 0;

        const workingCount = healthyCount + degradedCount;
        if (workingCount === totalCount) {
          displayMessage = degradedCount > 0
            ? t("settings.providers.test.allWorkingSlow", { slow: degradedCount, total: totalCount })
            : t("settings.providers.test.allWorking", { total: totalCount });
        } else if (workingCount > 0) {
          displayMessage = t("settings.providers.test.partialWorking", { working: workingCount, total: totalCount });
        } else if (unknownCount === totalCount) {
          displayMessage = t("settings.providers.test.allUnknown");
        } else if (unavailableCount > 0) {
          displayMessage = t("settings.providers.test.unavailable", { unavailable: unavailableCount, total: totalCount });
        } else {
          displayMessage = t("settings.providers.test.noResult");
        }
      }

      setProviderTestResults((prev) => new Map(prev).set(providerId, {
        revision: request.revision,
        status: "tested",
        message: displayMessage,
      }));
      if (shouldUpdateGlobal) {
        emitProviderUpdated();
      }
    } catch (err) {
      if (!currentTest()) return;
      setProviderTestResults((prev) => new Map(prev).set(providerId, {
        revision: request.revision,
        status: "error",
        message: errorMessage(err, t("settings.providers.testFailed")),
      }));
    } finally {
      if (currentTest()) testRequests.current.delete(providerId);
    }
  };

  useEffect(() => {
    if (isOpen) {
      // Honour a deep-link target (e.g. the composer's no-provider banner jumps
      // straight to Providers). Only on the open transition, so a user can still
      // navigate to other tabs while the dialog stays open. A request for a tab
      // this deployment hides falls back to the first visible section.
      setActiveTab((current) => resolveInitialTab(initialTab ?? current, tabs));
      setFeedback(null);
      // A confirmation is dialog-local state; never resurrect it on reopen.
      setRemoveConfirmProvider(null);
      void api.getVersion().then((v) => setVersion(v.version)).catch(() => setVersion(null));
    }
  }, [isOpen]);

  // A closed shell must not reopen a partially edited detail form.
  useEffect(() => {
    if (!isOpen) {
      opener.current = null;
      setIsProviderFormOpen(false);
      setIsMcpFormOpen(false);
      setShowProviderKey(false);
      setProviderForm(DEFAULT_PROVIDER_FORM);
      setMcpForm(DEFAULT_MCP_FORM);
      setRemoveConfirmProvider(null);
    }
  }, [isOpen]);

  // Plugin health is a display-only overlay; Settings still never mutates it.
  useEffect(() => {
    if (!isOpen || activeTab !== "plugins") return;
    let disposed = false;
    void api.mcpRuntime.status()
      .then((status) => { if (!disposed) setMcpRuntime(status); })
      .catch(() => {});
    return () => { disposed = true; };
  }, [isOpen, activeTab]);

  // Capture the control that opened Settings and restore focus on close (#328).
  useEffect(() => {
    if (!isOpen) return;
    returnFocusRef.current = returnFocusTo
      ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    // Focus the settings panel after paint.
    const id = window.requestAnimationFrame(() => {
      const panel = settingsPanelRef.current;
      if (!panel) return;
      const focusable = listFocusable(panel);
      (focusable[0] ?? panel).focus();
    });
    return () => {
      window.cancelAnimationFrame(id);
      restoreFocusAfterModalClose(returnFocusRef.current);
    };
  }, [isOpen, returnFocusTo]);

  // Isolate background content from AT while any settings layer is open (#328).
  useEffect(() => {
    if (!isOpen) return;
    const root = settingsRootRef.current;
    const parent = root?.parentElement;
    if (!parent || !root) return;
    const siblings = Array.from(parent.children).filter((c) => c !== root);
    for (const el of siblings) {
      if (el instanceof HTMLElement) {
        el.setAttribute("inert", "");
        el.setAttribute("aria-hidden", "true");
      }
    }
    return () => {
      for (const el of siblings) {
        if (el instanceof HTMLElement) {
          el.removeAttribute("inert");
          el.removeAttribute("aria-hidden");
        }
      }
    };
  }, [isOpen]);

  // Escape goes back one level. A picker or IME owns the first Escape.
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const layer = resolveEscapeLayer({
        isSettingsOpen: isOpen,
        isProviderFormOpen,
        isMcpFormOpen,
        isRemoveConfirmOpen: removeConfirmProvider !== null,
      });
      const topEl = settingsPanelRef.current;
      if (topEl && trapFocusKeyDown(topEl, event)) {
        return;
      }
      if (event.key === "Escape" || event.key === "Esc") {
        const picker = topEl?.querySelector<HTMLButtonElement>('.custom-select.is-open button[aria-expanded="true"]');
        if (picker) {
          event.preventDefault();
          event.stopPropagation();
          picker.click();
          picker.focus();
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (layer === "remove-confirm") {
          closeRemoveConfirm();
        } else if (layer === "mcp") {
          closeMcpForm();
        } else if (layer === "provider") {
          closeProviderForm();
        } else {
          onClose();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, isProviderFormOpen, isMcpFormOpen, onClose, removeConfirmProvider]);

  // Focus the first field on entering the provider editor.
  useEffect(() => {
    if (!isProviderFormOpen) return;
    const id = window.requestAnimationFrame(() => {
      providerNameInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [isProviderFormOpen]);

  // Focus the least destructive action when the removal confirmation opens.
  useEffect(() => {
    if (!removeConfirmProvider) return;
    const id = window.requestAnimationFrame(() => {
      const dialog = removeConfirmRef.current;
      if (!dialog) return;
      const focusable = listFocusable(dialog);
      focusable[0]?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [removeConfirmProvider]);

  // Skip the disabled name field when editing a server.
  useEffect(() => {
    if (!isMcpFormOpen) return;
    const id = window.requestAnimationFrame(() => {
      const dialog = mcpDialogRef.current;
      dialog?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [isMcpFormOpen]);

  if (!isOpen) {
    return null;
  }

  const providerValidation = validateProviderForm(providerForm, {
    isEdit: Boolean(editingProviderId),
  });
  const providerFieldErrors = providerValidation.errors;
  const outputInvalid = incompleteOutput || !!providerFieldErrors.maxTokens;
  const canSubmitProvider = !incompleteOutput && canSubmitProviderForm(providerForm, {
    isEdit: Boolean(editingProviderId),
  });
  const optionSummary = [
    providerForm.contextWindow && contextWindowLabel(providerForm.contextWindow),
    !outputInvalid && providerForm.maxTokens.trim() && t("settings.providerForm.outputValue", {count:providerForm.maxTokens}),
    providerForm.notes.trim() && t("settings.providerForm.hasNotes"),
    providerForm.iconColor !== DEFAULT_PROVIDER_FORM.iconColor && t("settings.providerForm.color"),
  ].filter(Boolean).join(" · ");

  const emitProviderUpdated = () => {
    window.dispatchEvent(new Event(PROVIDER_UPDATED_EVENT));
  };

  const openProviderForm = (event?: React.MouseEvent<HTMLButtonElement>) => {
    rememberOverview(event?.currentTarget);
    setEditingProviderId(null);
    setProviderForm(DEFAULT_PROVIDER_FORM);
    setShowProviderKey(false);
    setIncompleteOutput(false);
    setShowOptions(false);
    setShowProviderValidation(false);
    setIsProviderFormOpen(true);
  };

  const closeProviderForm = () => {
    setEditingProviderId(null);
    setProviderForm(DEFAULT_PROVIDER_FORM);
    setShowProviderKey(false);
    setIncompleteOutput(false);
    setShowOptions(false);
    setShowProviderValidation(false);
    setIsProviderFormOpen(false);
    returnToOverview();
  };

  const saveProvider = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedback(null);
    // Browsers can expose an incomplete number (e.g. 1e) as an empty string.
    // Only a genuine clear should ask the server to remove an existing override.
    const form = event.currentTarget;
    const badInput = form.querySelector<HTMLInputElement>("#provider-form-maxTokens")?.validity.badInput;
    if (!providerValidation.ok || incompleteOutput || badInput) {
      setShowProviderValidation(true);
      if (badInput) setIncompleteOutput(true);
      if (badInput || outputInvalid) setShowOptions(true);
      window.requestAnimationFrame(() => {
        if (form.isConnected) form.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
      });
      return;
    }
    const models = providerForm.models.map((model) => model.trim()).filter(Boolean);
    try {
      const provider = editingProviderId
        ? await api.providers.update(editingProviderId, {
            name: providerForm.name,
            baseUrl: providerForm.baseUrl,
            api: providerForm.api,
            ...(providerForm.apiKey ? { apiKey: providerForm.apiKey } : {}),
            models,
            ...providerContextPayload(providerForm, { isEdit: true }),
            iconColor: providerForm.iconColor,
            notes: providerForm.notes,
          })
        : await api.providers.create({
            name: providerForm.name,
            baseUrl: providerForm.baseUrl,
            api: providerForm.api,
            apiKey: providerForm.apiKey,
            models,
            ...providerContextPayload(providerForm, { isEdit: false }),
            iconColor: providerForm.iconColor,
            notes: providerForm.notes,
          });
      forgetTest(provider.id);
      updateProviders((current) => [provider, ...current.filter((item) => item.id !== provider.id)]);
      setProviderForm(DEFAULT_PROVIDER_FORM);
      setEditingProviderId(null);
      setShowProviderKey(false);
      setIsProviderFormOpen(false);
      setSectionStatus("providers", editingProviderId ? t("settings.providers.updated") : t("settings.providers.added"));
      emitProviderUpdated();
      returnToOverview();
    } catch (err) {
      setSectionError("providers", errorMessage(err, t("settings.providers.saveFailed")));
    }
  };

  const editProvider = (provider: ProviderProfile, trigger: HTMLButtonElement) => {
    rememberOverview(trigger);
    setEditingProviderId(provider.id);
    setShowProviderValidation(false);
    setIncompleteOutput(false);
    setShowOptions(Boolean(provider.contextWindow || provider.maxTokens != null || provider.notes ||
      (provider.iconColor && provider.iconColor !== DEFAULT_PROVIDER_FORM.iconColor)));
    setProviderForm({
      name: provider.name,
      baseUrl: provider.baseUrl,
      api: provider.api,
      apiKey: "",
      apiKeyMasked: provider.apiKeyMasked || "",
      models: provider.models.length ? provider.models : [""],
      contextWindow: provider.contextWindow,
      maxTokens: provider.maxTokens?.toString() ?? "",
      iconColor: provider.iconColor || "#111111",
      notes: provider.notes,
    });
    setShowProviderKey(false);
    setIsProviderFormOpen(true);
  };

  const activateProvider = async (providerId: string) => {
    setFeedback(null);
    try {
      const active = await api.providers.setActive(providerId);
      updateProviders((current) => current.map((provider) => ({ ...provider, isActive: provider.id === active.id })));
      setSectionStatus("providers", t("settings.providers.activeSwitched", { name: active.name }));
      emitProviderUpdated();
    } catch (err) {
      // A hosted backend 403s on a profile the user may not manage; without this
      // the promise rejected unhandled and the row silently stayed as it was.
      setSectionError("providers", errorMessage(err, t("settings.providers.activateFailed")));
    }
  };

  const removeProvider = async (providerId: string) => {
    setFeedback(null);
    try {
      await api.providers.remove(providerId);
      forgetTest(providerId);
      updateProviders((current) => current.filter((provider) => provider.id !== providerId));
      emitProviderUpdated();
    } catch (err) {
      setSectionError("providers", errorMessage(err, t("settings.providers.removeFailed")));
    }
  };

  /**
   * The only remaining provider is removable, but it is also the app's whole
   * model configuration. Ask once, in a real dialog (Escape + focus return),
   * instead of disabling the button and leaving the user stuck.
   */
  const requestRemoveProvider = (provider: ProviderProfile, trigger: HTMLButtonElement) => {
    if (!shouldConfirmProviderRemoval(providers, provider)) {
      void removeProvider(provider.id);
      return;
    }
    rememberOverview(trigger);
    setRemoveConfirmProvider(provider);
  };

  const closeRemoveConfirm = () => {
    setRemoveConfirmProvider(null);
    returnToOverview();
  };

  const confirmRemoveProvider = async () => {
    const provider = removeConfirmProvider;
    if (!provider) return;
    // The trigger row disappears with the provider, so the confirmation action
    // focuses the section heading instead of a detached Remove button.
    returnToOverview();
    setRemoveConfirmProvider(null);
    await removeProvider(provider.id);
    window.requestAnimationFrame(() => {
      const heading = providersHeadingRef.current;
      if (!heading) return;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    });
  };

  const updateProviderModel = (index: number, value: string) => {
    setProviderForm((current) => ({
      ...current,
      models: current.models.map((model, modelIndex) => (modelIndex === index ? value : model)),
    }));
  };

  const addProviderModel = () => {
    setProviderForm((current) => ({ ...current, models: [...current.models, ""] }));
  };

  const removeProviderModel = (index: number) => {
    setProviderForm((current) => ({
      ...current,
      models: current.models.filter((_, modelIndex) => modelIndex !== index),
    }));
  };

  const openMcpForm = (event?: React.MouseEvent<HTMLButtonElement>) => {
    rememberOverview(event?.currentTarget);
    setEditingMcpName(null);
    setMcpForm(DEFAULT_MCP_FORM);
    setIsMcpFormOpen(true);
  };

  const closeMcpForm = () => {
    setEditingMcpName(null);
    setMcpForm(DEFAULT_MCP_FORM);
    setIsMcpFormOpen(false);
    returnToOverview();
  };

  const saveMcpServer = async (event: FormEvent) => {
    event.preventDefault();
    setFeedback(null);
    try {
      const config: Omit<McpServerEntry, "name"> =
        mcpForm.type === "stdio"
          ? { type: "stdio", command: mcpForm.command, args: splitList(mcpForm.args) }
          : { type: mcpForm.type, url: mcpForm.url };
      const server = editingMcpName
        ? await api.mcpServers.update(editingMcpName, config)
        : await api.mcpServers.add(mcpForm.name, config);
      updateMcpServers((current) => [server, ...current.filter((item) => item.name !== server.name)]);
      setMcpForm(DEFAULT_MCP_FORM);
      setEditingMcpName(null);
      setIsMcpFormOpen(false);
      setSectionStatus("mcp", editingMcpName ? t("settings.mcp.updated") : t("settings.mcp.added"));
      returnToOverview();
    } catch (err) {
      setSectionError("mcp", errorMessage(err, t("settings.mcp.saveFailed")));
    }
  };

  const editMcpServer = (server: McpServerEntry, trigger: HTMLButtonElement) => {
    rememberOverview(trigger);
    setEditingMcpName(server.name);
    setMcpForm({
      name: server.name,
      type: server.type,
      command: server.command || "",
      args: (server.args || []).join(", "),
      url: server.url || "",
    });
    setIsMcpFormOpen(true);
  };

  const removeMcpServer = async (name: string) => {
    setFeedback(null);
    try {
      await api.mcpServers.remove(name);
      updateMcpServers((current) => current.filter((server) => server.name !== name));
    } catch (err) {
      // #377: the backend now 403s on a platform-managed entry. Surface it rather
      // than rejecting unhandled and leaving the row silently in place.
      setSectionError("mcp", errorMessage(err, t("settings.mcp.removeFailed")));
    }
  };

  /**
   * Per-section load state. A section that is still loading says so; a section
   * that failed shows friendly localized copy plus a retry (the raw transport
   * message — e.g. "404 Not Found" — is kept as a tooltip rather than shown as
   * the dialog's state). Any data already loaded stays rendered underneath.
   *
   * The retry removes itself when it succeeds, so `rememberFocus` records the
   * section heading as the landing spot; `useRetryFocus` moves focus there
   * after React has committed the new DOM (never at click time).
   */
  const openPluginResources = (pluginId?: string) => {
    onClose();
    updateMarketplaceLocation({ plugin: pluginId ?? null });
  };

  const renderResourceState = <T,>(
    resource: SettingsResource<T[]>,
    failedCopyKey: string,
    retry: () => Promise<void>,
    rememberFocus: RememberRetryFocus,
  ) => {
    const pending = resource.status === "loading" || resource.status === "idle";
    if (!pending && resource.status !== "error") return null;
    return (
      <SettingsSectionState
        status={pending ? "loading" : "error"}
        message={t(pending ? "settings.loading" : failedCopyKey)}
        detail={resource.error}
        retryLabel={t("settings.section.retry")}
        onRetryClick={(trigger) => {
          const heading = trigger.closest("section")?.querySelector<HTMLElement>("h3") ?? null;
          if (heading) heading.tabIndex = -1;
          rememberFocus(trigger, heading);
        }}
        onRetry={() => void retry()}
      />
    );
  };

  return (
    <div
      className="settings-modal"
      ref={settingsRootRef}
      role={detail === "remove" ? "alertdialog" : "dialog"}
      aria-modal="true"
      aria-labelledby={detail === "remove" ? "provider-remove-confirm-title" :
        detail === "provider" ? "provider-form-title" : detail === "mcp" ? "mcp-form-title" : "settings-dialog-title"}
      aria-describedby={detail === "remove" ? "provider-remove-confirm-message" : undefined}
    >
      <div className="settings-modal__backdrop" onClick={detail === "remove" ? closeRemoveConfirm :
        detail === "provider" ? closeProviderForm : detail === "mcp" ? closeMcpForm : onClose} />
      <section
        className="settings-modal__panel"
        ref={settingsPanelRef}
        tabIndex={-1}
      >
        <div ref={overview} className="settings-overview" hidden={!!detail}>
        <header className="settings-modal__header">
          <div>
            <span className="settings-modal__eyebrow">{t("settings.eyebrow.workspace")}</span>
            <h2 id="settings-dialog-title">{t("settings.title")}</h2>
          </div>
          <IconButton label={t("settings.aria.close")} onClick={onClose}>
            <X size={16} />
          </IconButton>
        </header>

        <div className="settings-modal__body">
          <nav className="settings-tabs" aria-label={t("settings.aria.sections")}>
            {tabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  className={activeTab === tab.id ? "is-active" : ""}
                  key={tab.id}
                  aria-label={t(tab.labelKey)}
                  title={t(tab.labelKey)}
                  aria-pressed={activeTab === tab.id}
                  onClick={(event) => {
                    setActiveTab(tab.id);
                    // WebKit can return focus to the dialog container after the
                    // active section rerenders. Restore the activating control
                    // so keyboard users continue from the section they chose.
                    const button = event.currentTarget;
                    window.requestAnimationFrame(() => button.focus({ preventScroll: true }));
                  }}
                  type="button"
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{t(tab.labelKey)}</span>
                </button>
              );
            })}
          </nav>

          <div className="settings-content">
            {!detail && feedback && feedback.section === activeTab ? (
              <p className={feedback.kind === "error" ? "settings-note settings-note--error" : "settings-note"}>
                {feedback.message}
              </p>
            ) : null}

            {activeTab === "account" ? (
              <section className="settings-section">
                <h3 className="settings-section__title">{t("settings.account.title")}</h3>
                <dl className="settings-kv">
                  <div>
                    <dt>{t("settings.account.username")}</dt>
                    <dd>{user?.username || "-"}</dd>
                  </div>
                  <div>
                    <dt>{t("settings.account.userId")}</dt>
                    <dd>{user?.id || "-"}</dd>
                  </div>
                  <div>
                    <dt>{t("settings.account.created")}</dt>
                    <dd>{user?.createdAt ? new Date(user.createdAt).toLocaleString() : "-"}</dd>
                  </div>
                </dl>
                <p className="settings-note">{t("settings.account.managedByHost")}</p>
              </section>
            ) : null}

            {activeTab === "providers" ? (
              <section className="settings-section">
                <div className="settings-section__header">
                  <div>
                    <h3 className="settings-section__title" ref={providersHeadingRef}>{t("settings.providers.title")}</h3>
                  </div>
                  <div className="provider-header-actions">
                    {/* The empty state owns its own add button; showing both at
                        once gives the same action two equally prominent homes. */}
                    {isConfirmedEmpty(providerResource) ? null : (
                      <button className="settings-button" onClick={openProviderForm} type="button">
                        <Plus size={16} aria-hidden="true" />
                        {t("settings.providers.add")}
                      </button>
                    )}
                  </div>
                </div>

                {renderResourceState(providerResource, "settings.providers.loadFailed", () => reloadProviders(), rememberProviderRetryFocus)}

                {(() => {
                  // `isShared` is the backend's authority (hosted preset ids are
                  // arbitrary), and shared profiles get no Edit/Remove — only
                  // Use/Test, which the backend does allow.
                  const { shared: sharedProviders, private: privateProviders } =
                    groupProviders(providers);

                  const renderProviderCard = (provider: ProviderProfile) => {
                    const permissions = providerActionPermissions(provider);
                    const healthStatusLabel = t(`settings.providers.health.${provider.healthStatus}`);
                    const testResult = providerTestResults.get(provider.id);
                    const isTesting = testResult?.status === "testing";
                    return (
                    <article className="settings-list-item" key={provider.id}>
                      <div>
                        <strong>
                          <span className="provider-color-dot" style={{ backgroundColor: provider.iconColor }} aria-hidden="true" />
                          {provider.name}
                        </strong>
                        {/* The summary is deliberately four facts: name is the
                            heading, then status, model count and the default pill.
                            Connection/credential details live in Details. */}
                        <div className="provider-summary">
                          {provider.isActive ? <span className="provider-active-pill"><Check size={12} aria-hidden="true" />{t("settings.providers.default")}</span> : null}
                          {/* R2: the health dot is a color cue for the status text
                              that follows it. It used to trail the provider name,
                              where a gray dot had no visible meaning. The text
                              alone names the state; the dot is decorative. */}
                          <span className="provider-health">
                            <span
                              className={`provider-health-dot provider-health-dot--${provider.healthStatus}`}
                              title={healthStatusLabel}
                              aria-hidden="true"
                            />
                            <StatusIcon status={provider.healthStatus} />
                            {t(`settings.providers.health.${provider.healthStatus}`)}
                          </span>
                          <span>{t("settings.providers.modelCount", { count: provider.models.length })}</span>
                        </div>
                        <DetailsSection summary={t("settings.providers.details")} className="provider-details">
                          <dl className="provider-details__facts">
                            <div>
                              <dt>{t("settings.providers.baseUrl")}</dt>
                              <dd>{provider.baseUrl}</dd>
                            </div>
                            <div>
                              <dt>{t("settings.providers.protocol")}</dt>
                              <dd>{providerApiLabel(provider.api)}</dd>
                            </div>
                            <div>
                              <dt>{t("settings.providers.apiKey")}</dt>
                              <dd>{provider.apiKeyMasked || "-"}</dd>
                            </div>
                            <div>
                              <dt>{t("settings.providers.contextWindow")}</dt>
                              <dd>{contextWindowLabel(provider.contextWindow) ?? t("settings.providerForm.contextAuto")}</dd>
                            </div>
                            {!permissions.canEdit ? (
                              <div>
                                <dt>{t("settings.providers.access")}</dt>
                                <dd>{t("settings.providers.readOnly")}</dd>
                              </div>
                            ) : null}
                          </dl>
                          <div className="provider-model-health-row">
                            {provider.models.map((model) => {
                              const health = provider.modelHealth.find((item) => item.model === model);
                              const status = health?.status ?? "unknown";
                              return <span key={model} className={`provider-model-pill provider-model-pill--${status}`} title={health?.error || t(`settings.providers.health.${status}`)}>
                                <span className={`model-status-dot model-status-dot--${status}`} aria-hidden="true" />
                                {model}{health?.latencyMs !== undefined ? ` (${health.latencyMs}ms)` : ""}
                              </span>;
                            })}
                          </div>
                          {provider.notes ? <p>{provider.notes}</p> : null}
                        </DetailsSection>
                      </div>
                      <div className="settings-list-item__actions provider-actions">
                        {permissions.canEdit ? (
                          <button onClick={(event) => editProvider(provider, event.currentTarget)} type="button" title={t("settings.providers.edit")}>
                            <Pencil size={16} aria-hidden="true" />
                            {t("settings.providers.edit")}
                          </button>
                        ) : null}
                        <button
                          onClick={() => void testProvider(provider.id)}
                          disabled={isTesting}
                          type="button"
                          title={t("settings.providers.testHint")}
                          aria-label={t("settings.providers.test")}
                          aria-busy={isTesting}
                        >
                          {isTesting ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Activity size={16} aria-hidden="true" />}
                          {t("settings.providers.test")}
                        </button>
                        {provider.isActive ? null : (
                          <button onClick={() => void activateProvider(provider.id)} type="button" title={t("settings.providers.use")}>
                            <Check size={16} aria-hidden="true" />
                            {t("settings.providers.use")}
                          </button>
                        )}
                        {permissions.canRemove ? (
                          <button
                            disabled={provider.isActive && !shouldConfirmProviderRemoval(providers, provider)}
                            onClick={(event) => requestRemoveProvider(provider, event.currentTarget)}
                            type="button"
                            title={t("settings.providers.remove")}
                          >
                            <Trash2 size={16} aria-hidden="true" />
                            {t("settings.providers.remove")}
                          </button>
                        ) : null}
                      </div>
                      {isTesting || testResult ? (
                        <div
                          className={`provider-test-result ${testResult?.status === 'error' ? 'provider-test-result--error' : ''}`}
                          role="status"
                          aria-live="polite"
                        >
                          {isTesting ? (
                            <span>{t("settings.mcp.testInProgress")}</span>
                          ) : testResult?.status === 'tested' ? (
                            <span>{testResult.message}</span>
                          ) : testResult?.status === 'error' ? (
                            <span>{testResult.message}</span>
                          ) : null}
                        </div>
                      ) : null}
                    </article>
                    );
                  };

                  // Only a confirmed-empty success may claim there is nothing
                  // configured; loading and failed states render nothing here.
                  if (isConfirmedEmpty(providerResource)) {
                    return (
                      <div className="settings-empty">
                        <SlidersHorizontal size={32} aria-hidden="true" />
                        <strong>{t("settings.providers.empty")}</strong>
                        <button className="settings-button" onClick={openProviderForm} type="button">
                          <Plus size={16} aria-hidden="true" />
                          {t("settings.providers.add")}
                        </button>
                      </div>
                    );
                  }

                  return (
                    <>
                      {sharedProviders.length > 0 ? (
                        <div className="provider-group">
                          <h4 className="provider-group-title">{t("settings.providers.shared")}</h4>
                          <div className="settings-list">
                            {sharedProviders.map(renderProviderCard)}
                          </div>
                        </div>
                      ) : null}
                      {privateProviders.length > 0 ? (
                        <div className="provider-group">
                          <h4 className="provider-group-title">{t("settings.providers.private")}</h4>
                          <div className="settings-list">
                            {privateProviders.map(renderProviderCard)}
                          </div>
                        </div>
                      ) : null}
                    </>
                  );
                })()}
              </section>
            ) : null}

            {activeTab === "mcp" ? (
              <section className="settings-section">
                <div className="settings-section__header">
                  <div>
                    <h3 className="settings-section__title">{t("settings.tools.title")}</h3>
                  </div>
                </div>

                <BuiltinToolsSection />

                <div className="settings-subsection settings-subsection--external">
                  <div className="settings-subsection__header">
                    <div>
                      <h4 className="settings-section__title">{t("settings.mcp.title")}</h4>
                    </div>
                    {isConfirmedEmpty(mcpResource) ? null : (
                      <button className="settings-button" onClick={openMcpForm} type="button">
                        <Plus size={16} aria-hidden="true" />
                        {t("settings.mcp.addServer")}
                      </button>
                    )}
                  </div>
                  {renderResourceState(mcpResource, "settings.mcp.loadFailed", () => reloadMcpServers(), rememberMcpRetryFocus)}
                  {isConfirmedEmpty(mcpResource) ? (
                    <div className="settings-empty">
                      <Plug size={32} aria-hidden="true" />
                      <strong>{t("settings.mcp.empty")}</strong>
                      <button className="settings-button" onClick={openMcpForm} type="button">
                        <Plus size={16} aria-hidden="true" />
                        {t("settings.mcp.addServer")}
                      </button>
                    </div>
                  ) : mcpServers.length > 0 ? (
                    <div className="settings-list">
                      {mcpServers.map((server) => {
                        const view = resolveMcpEntryView(server, mcpByokStatus);
                        const displayName = server.name;
                        const displaySubtitle = view.subtitle ?? t("settings.mcp.presetHiddenUrl");
                        return (
                          <article className="settings-list-item" key={server.name}>
                            <div>
                              <strong>{displayName}</strong>
                              <span>{displaySubtitle}</span>
                              <DetailsSection className="mcp-entry-details" summary={t("settings.mcp.techDetails")}>
                                <dl className="settings-technical-list">
                                  <div>
                                    <dt>{t("settings.mcpForm.transport")}</dt>
                                    <dd><code>{server.type}</code></dd>
                                  </div>
                                  {view.managed ? null : (
                                    server.type === "stdio" && server.command ? (
                                      <>
                                        <div>
                                          <dt>{t("settings.mcpForm.command")}</dt>
                                          <dd><code>{server.command}</code></dd>
                                        </div>
                                        {server.args && server.args.length > 0 ? (
                                          <div>
                                            <dt>{t("settings.mcpForm.arguments")}</dt>
                                            <dd><code>{server.args.join(", ")}</code></dd>
                                          </div>
                                        ) : null}
                                      </>
                                    ) : server.url ? (
                                      <div>
                                        <dt>{t("settings.mcpForm.url")}</dt>
                                        <dd><code>{server.url}</code></dd>
                                      </div>
                                    ) : null
                                  )}
                                  {view.managed ? (
                                    <div>
                                      <dt>{t("settings.mcp.presetChip")}</dt>
                                      <dd>{t("settings.mcp.presetManaged")}</dd>
                                    </div>
                                  ) : null}
                                </dl>
                              </DetailsSection>
                            </div>
                            {view.managed ? null : (
                              <div className="settings-list-item__actions mcp-actions">
                                <button onClick={(event) => editMcpServer(server, event.currentTarget)} type="button" title={t("settings.mcp.edit")}>
                                  <Pencil size={16} aria-hidden="true" />
                                  {t("settings.mcp.edit")}
                                </button>
                                <button onClick={() => void removeMcpServer(server.name)} type="button" title={t("settings.mcp.remove")}>
                                  <Trash2 size={16} aria-hidden="true" />
                                  {t("settings.mcp.remove")}
                                </button>
                              </div>
                            )}
                            {view.byok ? (
                              <McpByokCard
                                configured={view.byok.configured}
                                kind={view.byok.kind}
                                onChanged={refreshMcpByok}
                              />
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </section>
            ) : null}

            {activeTab === "plugins" ? (
              <section className="settings-section">
                <div className="settings-section__header">
                  <div><h3 className="settings-section__title">{t("settings.plugins.title")}</h3></div>
                </div>
                {renderResourceState(pluginResource, "settings.plugins.loadFailed", () => reloadPlugins(), rememberPluginRetryFocus)}
                {isConfirmedEmpty(pluginResource) ? (
                  <div className="settings-empty">
                    <Package size={32} aria-hidden="true" />
                    <strong>{t("settings.plugins.empty")}</strong>
                    <button className="settings-button settings-button--ghost" onClick={() => openPluginResources()} type="button"><ArrowUpRight size={16} aria-hidden="true" />{t("marketplace.openResources")}</button>
                  </div>
                ) : installedPlugins.length > 0 ? (
                  <div className="settings-list">
                    {installedPlugins.map((plugin) => {
                      const status = installedPluginViewStatus(plugin, pluginRuntimeFailed(mcpRuntime, plugin.manifest.id));
                      return (
                        <article className="settings-list-item" key={plugin.manifest.id}>
                          <div>
                            <strong>{pluginDisplayName(plugin, preferences.language)}{plugin.verified ? ` · ${t("marketplace.verified")}` : ""}</strong>
                            <span className="settings-plugin-status"><StatusIcon status={status} />{t(statusLabelKey(status))}</span>
                            <DetailsSection className="plugin-installed-details" summary={t("settings.plugins.details")}>
                              <dl className="settings-technical-list">
                                <div>
                                  <dt>{t("settings.plugins.publisher")}</dt>
                                  <dd>{plugin.publisher}</dd>
                                </div>
                                <div>
                                  <dt>{t("settings.plugins.version")}</dt>
                                  <dd>v{plugin.activeVersion}</dd>
                                </div>
                              </dl>
                            </DetailsSection>
                          </div>
                          <div className="settings-list-item__actions">
                            <button onClick={() => openPluginResources(plugin.manifest.id)} type="button" title={t("marketplace.manage")}>
                              <ArrowUpRight size={16} aria-hidden="true" />
                              {t("marketplace.manage")}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            ) : null}

            {runtimeConfig.knowledgeBaseSettingsEnabled && activeTab === "knowledgeBase" ? (
              <KnowledgeBasePanel />
            ) : null}

            {activeTab === "preferences" ? (
              <section className="settings-section">
                <h3 className="settings-section__title">{t("settings.prefs.title")}</h3>

                <div className="research-prefs-section">
                  <h4 className="research-prefs-section__title">{t("settings.prefs.groupAppearance")}</h4>
                  <div className="research-prefs-row">
                    <Palette size={18} className="research-prefs-row__icon" aria-hidden="true" />
                    <span className="research-prefs-row__label">{t("settings.prefs.theme")}</span>
                    <div className="research-prefs-row__control">
                      <CustomSelect
                        ariaLabel={t("settings.prefs.theme")}
                        onChange={(value) => preferences.setTheme(value as typeof preferences.theme)}
                        options={[
                          { label: t("settings.prefs.themeLight"), value: "light", indicator: <Sun size={14} aria-hidden="true" /> },
                          { label: t("settings.prefs.themeDark"), value: "dark", indicator: <Moon size={14} aria-hidden="true" /> },
                          { label: t("settings.prefs.themeSystem"), value: "system" },
                        ]}
                        value={preferences.theme}
                      />
                    </div>
                  </div>
                  <div className="research-prefs-row">
                    <Globe size={18} className="research-prefs-row__icon" aria-hidden="true" />
                    <span className="research-prefs-row__label">{t("settings.prefs.language")}</span>
                    <div className="research-prefs-row__control">
                      <CustomSelect
                        ariaLabel={t("settings.prefs.language")}
                        onChange={(value) => preferences.setLanguage(value as typeof preferences.language)}
                        options={[
                          { label: "简体中文", value: "zh-CN" },
                          { label: "English", value: "en-US" },
                        ]}
                        value={preferences.language}
                      />
                    </div>
                  </div>
                </div>

                <div className="research-prefs-section">
                  <h4 className="research-prefs-section__title">{t("settings.prefs.groupBehavior")}</h4>
                  <label className="research-prefs-row">
                    <Shield size={18} className="research-prefs-row__icon" aria-hidden="true" />
                    <span className="research-prefs-row__label">{t("settings.prefs.confirmDangerous")}</span>
                    <div className="research-prefs-row__control">
                      <input
                        checked={preferences.security.confirmDangerousActions}
                        onChange={(event) => preferences.setSecurity({ ...preferences.security, confirmDangerousActions: event.target.checked })}
                        type="checkbox"
                      />
                    </div>
                  </label>
                  <label className="research-prefs-row">
                    <Bell size={18} className="research-prefs-row__icon" aria-hidden="true" />
                    <span className="research-prefs-row__label">{t("settings.prefs.notifyDone")}</span>
                    <div className="research-prefs-row__control">
                      <input
                        checked={preferences.notifications.agentDone}
                        onChange={(event) => preferences.setNotifications({ ...preferences.notifications, agentDone: event.target.checked })}
                        type="checkbox"
                      />
                    </div>
                  </label>
                </div>
              </section>
            ) : null}
          </div>
        </div>

        {version ? (
          <footer className="settings-modal__footer">
            <span className="settings-version">{version}</span>
          </footer>
        ) : null}
      </div>

      {detail === "remove" && removeConfirmProvider ? (
        <div className="settings-detail settings-detail--remove" ref={removeConfirmRef}>
          <div className="provider-form provider-form--modal settings-confirm">
            <header className="provider-form-modal__header">
              <h3 id="provider-remove-confirm-title">{t("settings.providers.removeLastTitle")}</h3>
            </header>
            <p id="provider-remove-confirm-message">
              <strong className="settings-confirm__name">{removeConfirmProvider.name}</strong>
              {t("settings.providers.removeLastMessage")}
            </p>
            <div className="settings-actions">
              <button className="settings-button settings-button--ghost" onClick={closeRemoveConfirm} type="button">
                {t("settings.providers.removeLastCancel")}
              </button>
              <button className="settings-button" onClick={() => void confirmRemoveProvider()} type="button">
                {t("settings.providers.removeLastConfirm")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {detail === "provider" ? (
        <div className="settings-detail settings-detail--provider">
          <form className="provider-form provider-form--modal" onSubmit={saveProvider} noValidate>
            <header className="provider-form-modal__header">
              <div>
                <button className="settings-detail__back" type="button" onClick={closeProviderForm}>
                  <ArrowLeft size={15} aria-hidden="true" />{t("settings.providers.back")}
                </button>
                <h3 id="provider-form-title">
                  {editingProviderId ? t("settings.providerForm.editTitle") : t("settings.providerForm.addTitle")}
                </h3>
              </div>
            </header>
            <div className="settings-detail__fields">
            <p className="settings-field-guide">
              {t("settings.providerForm.sourceGuide")}
            </p>
            <div className="provider-form__grid">
              <label>
                <span>
                  {t("settings.providerForm.name")}
                  <span className="provider-form__required" aria-hidden="true"> *</span>
                </span>
                <input
                  ref={providerNameInputRef}
                  id="provider-form-name"
                  placeholder="Anthropic"
                  required
                  aria-required="true"
                  aria-invalid={showProviderValidation && providerFieldErrors.name ? true : undefined}
                  aria-describedby={
                    showProviderValidation && providerFieldErrors.name
                      ? "provider-form-name-error"
                      : undefined
                  }
                  value={providerForm.name}
                  onChange={(event) => setProviderForm({ ...providerForm, name: event.target.value })}
                />
                {showProviderValidation && providerFieldErrors.name ? (
                  <span id="provider-form-name-error" className="provider-form__error" role="alert">
                    {t(providerFieldErrorKey("name"))}
                  </span>
                ) : null}
              </label>
              <label>
                <span>
                  {t("settings.providerForm.baseUrl")}
                  <span className="provider-form__required" aria-hidden="true"> *</span>
                </span>
                <input
                  id="provider-form-baseUrl"
                  placeholder="https://api.anthropic.com"
                  required
                  aria-required="true"
                  aria-invalid={showProviderValidation && providerFieldErrors.baseUrl ? true : undefined}
                  aria-describedby={
                    showProviderValidation && providerFieldErrors.baseUrl
                      ? "provider-form-baseUrl-error"
                      : undefined
                  }
                  value={providerForm.baseUrl}
                  onChange={(event) => setProviderForm({ ...providerForm, baseUrl: event.target.value })}
                />
                {showProviderValidation && providerFieldErrors.baseUrl ? (
                  <span id="provider-form-baseUrl-error" className="provider-form__error" role="alert">
                    {t(providerFieldErrorKey("baseUrl"))}
                  </span>
                ) : null}
              </label>
              <div className="provider-form__field">
                <span>{t("settings.providerForm.protocol")}</span>
                <CustomSelect
                  ariaLabel={t("settings.providerForm.protocolAria")}
                  onChange={(value) => setProviderForm({ ...providerForm, api: value as ProviderApi })}
                  options={[
                    { label: "Anthropic Messages", value: "anthropic-messages" },
                    { label: "OpenAI Completions", value: "openai-completions" },
                    { label: "OpenAI Responses", value: "openai-responses" },
                    { label: "Azure OpenAI Responses", value: "azure-openai-responses" },
                  ]}
                  value={providerForm.api}
                />
              </div>
              <div className="provider-form__field">
                <label htmlFor="provider-form-apiKey">
                  {t("settings.providerForm.apiKey")}{" "}
                  {editingProviderId ? t("settings.providerForm.apiKeyKeep") : (
                    <span className="provider-form__required" aria-hidden="true">
                      *
                    </span>
                  )}
                </label>
                <div className="provider-form__key">
                <input
                  id="provider-form-apiKey"
                  placeholder={editingProviderId ? (providerForm.apiKeyMasked || "****") : ""}
                  required={!editingProviderId}
                  aria-required={!editingProviderId ? true : undefined}
                  aria-invalid={showProviderValidation && providerFieldErrors.apiKey ? true : undefined}
                  aria-describedby={
                    showProviderValidation && providerFieldErrors.apiKey
                      ? "provider-form-apiKey-error"
                      : undefined
                  }
                  type={showProviderKey ? "text" : "password"}
                  value={providerForm.apiKey}
                  onChange={(event) => setProviderForm({ ...providerForm, apiKey: event.target.value })}
                />
                <button aria-label={showProviderKey ? t("settings.providerForm.hideKey") : t("settings.providerForm.showKey")} onClick={() => setShowProviderKey((current) => !current)} type="button">
                  {showProviderKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
                </div>
                {showProviderValidation && providerFieldErrors.apiKey ? (
                  <span id="provider-form-apiKey-error" className="provider-form__error" role="alert">
                    {t(providerFieldErrorKey("apiKey"))}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="provider-form__models">
              <div className="provider-form__models-header">
                <span>
                  {t("settings.providerForm.models")}
                  <span className="provider-form__required" aria-hidden="true"> *</span>
                </span>
                <button onClick={addProviderModel} type="button">
                  <Plus size={16} aria-hidden="true" />
                  {t("settings.providerForm.addModel")}
                </button>
              </div>
              <div
                className="provider-model-list"
                aria-invalid={showProviderValidation && providerFieldErrors.models ? true : undefined}
                aria-describedby={
                  showProviderValidation && providerFieldErrors.models
                    ? "provider-form-models-error"
                    : undefined
                }
              >
                {providerForm.models.map((model, index) => (
                  <div className="provider-model-row" key={`${index}-${providerForm.models.length}`}>
                    <input
                      placeholder={EXAMPLE_MODEL}
                      value={model}
                      aria-label={t("settings.providerForm.modelIndex",{count:index+1})}
                      aria-required={providerForm.models.length===1}
                      aria-invalid={showProviderValidation && providerFieldErrors.models ? true : undefined}
                      aria-describedby={showProviderValidation && providerFieldErrors.models ? "provider-form-models-error" : undefined}
                      onChange={(event) => updateProviderModel(index, event.target.value)}
                    />
                    <button
                      aria-label={t("settings.providerForm.removeModel")}
                      disabled={providerForm.models.length <= 1}
                      onClick={() => removeProviderModel(index)}
                      type="button"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
              {showProviderValidation && providerFieldErrors.models ? (
                <span id="provider-form-models-error" className="provider-form__error" role="alert">
                  {t(providerFieldErrorKey("models"))}
                </span>
              ) : (
                <p className="provider-form__models-hint">
                  {t("settings.providerForm.modelsHint")}
                </p>
              )}
            </div>

            <details className="provider-options" open={showOptions}
              onToggle={event => setShowOptions(event.currentTarget.open)}>
              <summary>
                <span>{t("settings.providerForm.options")}</span>
                {!showOptions && optionSummary && <small>{optionSummary}</small>}
              </summary>
              <div className="provider-form__grid">
                <div className="provider-form__field">
                  <span>{t("settings.providerForm.contextWindow")}</span>
                  <CustomSelect
                    ariaLabel={t("settings.providerForm.contextWindowAria")}
                    onChange={(value) => setProviderForm({
                      ...providerForm,
                      contextWindow: parseContextWindowOption(value),
                    })}
                    options={contextWindowOptions(t("settings.providerForm.contextAuto"))}
                    value={contextWindowSelectValue(providerForm.contextWindow)}
                  />
                  {showOptions && shouldShowCompactionHint(providerForm.contextWindow) ? (
                    <small>{t("settings.providerForm.contextWindowHint")}</small>
                  ) : null}
                </div>
                <label className="provider-form__field">
                  <span>{t("settings.providerForm.maxTokens")}</span>
                  <input
                    id="provider-form-maxTokens"
                    aria-invalid={outputInvalid}
                    aria-describedby={outputInvalid ? "provider-form-maxTokens-error" : undefined}
                    onInput={(event) => setIncompleteOutput(event.currentTarget.validity.badInput)}
                    inputMode="numeric"
                    max={1_000_000}
                    min={1}
                    onChange={(event) => setProviderForm({ ...providerForm, maxTokens: event.target.value })}
                    placeholder={t("settings.providerForm.maxTokensAuto")}
                    type="number"
                    value={providerForm.maxTokens}
                  />
                  <small>{t("settings.providerForm.maxTokensHint")}</small>
                  {showOptions && outputInvalid && (
                    <small id="provider-form-maxTokens-error" className="provider-form__error" role="alert">
                      {t("settings.providerForm.error.maxTokens")}
                    </small>
                  )}
                  {showOptions && !outputInvalid && shouldShowSmallContextWindowHint(providerForm.contextWindow, providerForm.maxTokens) ? (
                    <small className="provider-form__context-hint">
                      {t("settings.providerForm.smallContextWindowHint")}
                    </small>
                  ) : null}
                </label>
                <label>
                  <span>{t("settings.providerForm.notes")}</span>
                  <input placeholder={t("settings.providerForm.notesPlaceholder")} value={providerForm.notes} onChange={(event) => setProviderForm({ ...providerForm, notes: event.target.value })} />
                </label>
              </div>
              <div className="provider-form__appearance">
                <div>
                  <span>{t("settings.providerForm.color")}</span>
                  <div className="provider-color-row">
                    {colorOptions.map((color) => (
                      <button
                        aria-label={t("settings.providerForm.useColor", { color })}
                        className={providerForm.iconColor === color ? "is-selected" : ""}
                        key={color}
                        onClick={() => setProviderForm({ ...providerForm, iconColor: color })}
                        style={{ backgroundColor: color }}
                        type="button"
                      />
                    ))}
                  </div>
                </div>
              </div>
            </details>
            {!showOptions && outputInvalid && (
              <p id="provider-form-maxTokens-error" className="provider-form__error" role="alert">
                {t("settings.providerForm.maxTokens")} · {t("settings.providerForm.error.maxTokens")}
              </p>
            )}
            {!showOptions && !outputInvalid && shouldShowSmallContextWindowHint(providerForm.contextWindow, providerForm.maxTokens) && (
              <p className="provider-form__context-hint" role="status">{t("settings.providerForm.smallContextWindowHint")}</p>
            )}
            {!showOptions && shouldShowCompactionHint(providerForm.contextWindow) && (
              <p className="provider-form__context-hint" role="status">{t("settings.providerForm.contextWindowHint")}</p>
            )}

            </div>
            <footer className="settings-detail__footer">
              {feedback?.kind === "error" && feedback.section === "providers" && (
                <p role="alert" tabIndex={0} className="settings-note settings-note--error">{feedback.message}</p>
              )}
              <div className="settings-actions provider-form-modal__actions">
                <button className="settings-button settings-button--ghost" onClick={closeProviderForm} type="button"><X size={16} aria-hidden="true" />{t("settings.providerForm.cancel")}</button>
                <button
                  className="settings-button"
                  type="submit"
                  aria-disabled={!canSubmitProvider}
                >
                  <Check size={16} aria-hidden="true" />
                  {editingProviderId ? t("settings.providerForm.save") : t("settings.providerForm.addTitle")}
                </button>
              </div>
            </footer>
          </form>
        </div>
      ) : null}

      {detail === "mcp" ? (
        <div className="settings-detail settings-detail--mcp" ref={mcpDialogRef}>
          <form className="provider-form provider-form--modal mcp-form--modal" onSubmit={saveMcpServer}>
            <header className="provider-form-modal__header">
              <div>
                <button className="settings-detail__back" type="button" onClick={closeMcpForm}>
                  <ArrowLeft size={15} aria-hidden="true" />{t("settings.mcp.back")}
                </button>
                <h3 id="mcp-form-title">{editingMcpName ? t("settings.mcpForm.editTitle") : t("settings.mcpForm.addTitle")}</h3>
              </div>
            </header>
            <div className="settings-detail__fields">
            <div className="provider-form__grid">
              <label>
                <span>{t("settings.mcpForm.name")}{!editingMcpName && " *"}</span>
                <input
                  disabled={!!editingMcpName}
                  placeholder="filesystem"
                  required
                  id="mcp-form-name"
                  value={mcpForm.name}
                  onChange={(event) => setMcpForm({ ...mcpForm, name: event.target.value })}
                />
              </label>
              <div className="provider-form__field">
                <span>{t("settings.mcp.connectionType")}</span>
                <CustomSelect
                  ariaLabel={t("settings.mcpForm.transportAria")}
                  onChange={(value) => setMcpForm({ ...mcpForm, type: value as McpServerEntry["type"] })}
                  options={[
                    { label: t("settings.mcp.connectionType.service"), value: "http" },
                    { label: t("settings.mcp.connectionType.local"), value: "stdio" },
                    { label: t("settings.mcp.connectionType.sse"), value: "sse" },
                  ]}
                  value={mcpForm.type}
                />
              </div>
              {mcpForm.type === "stdio" ? (
                <>
                  <p className="settings-field-guide mcp-form__wide" id="mcp-command-guide">
                    {t("settings.mcpForm.runScope")}
                  </p>
                  <label>
                    <span>{t("settings.mcpForm.command")} *</span>
                    <input
                      id="mcp-form-command"
                      aria-describedby="mcp-command-guide"
                      placeholder="npx"
                      required
                      value={mcpForm.command}
                      onChange={(event) => setMcpForm({ ...mcpForm, command: event.target.value })}
                    />
                  </label>
                  <label>
                    <span>{t("settings.mcpForm.arguments")}</span>
                    <input
                      id="mcp-form-arguments"
                      placeholder={t("settings.mcpForm.argumentHint")}
                      value={mcpForm.args}
                      onChange={(event) => setMcpForm({ ...mcpForm, args: event.target.value })}
                    />
                  </label>
                </>
              ) : (
                <label className="mcp-form__wide">
                  <span>{t("settings.mcpForm.url")} *</span>
                  <input
                    id="mcp-form-url"
                    aria-describedby="mcp-address-guide"
                    placeholder="https://example.com/mcp"
                    required
                    value={mcpForm.url}
                    onChange={(event) => setMcpForm({ ...mcpForm, url: event.target.value })}
                  />
                  <small id="mcp-address-guide">{t(mcpForm.type === "sse"
                    ? "settings.mcpForm.sseGuide" : "settings.mcpForm.addressGuide")}</small>
                </label>
              )}
            </div>

            </div>
            <footer className="settings-detail__footer">
              {feedback?.kind === "error" && feedback.section === "mcp" && (
                <p role="alert" tabIndex={0} className="settings-note settings-note--error">{feedback.message}</p>
              )}
              <div className="settings-actions provider-form-modal__actions">
                <button className="settings-button settings-button--ghost" onClick={closeMcpForm} type="button"><X size={16} aria-hidden="true" />{t("settings.mcpForm.cancel")}</button>
                <button className="settings-button" type="submit"><Check size={16} aria-hidden="true" />{editingMcpName ? t("settings.mcpForm.save") : t("settings.mcpForm.addTitle")}</button>
              </div>
            </footer>
          </form>
        </div>
      ) : null}
      </section>
    </div>
  );
}
