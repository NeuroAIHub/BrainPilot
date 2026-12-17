import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Database, Download, ExternalLink, FilterX, FolderOpen, Loader2, MessageSquarePlus, RefreshCw, X } from "lucide-react";
import { useMarketplaceDialog } from "./useMarketplaceDialog";
import { useT } from "../../i18n/useT";
import { usePreferences } from "../../contexts/PreferencesContext";
import { api, type DatasetCatalogEntry, type DatasetDownloadJob } from "../../utils/api";
import { DATASET_DOMAINS, domainLabel, matchesDataset } from "./datasetDiscovery";
import { updateMarketplaceLocation, useWorkspaceLocation } from "../shell/workspaceNavigation";
import { datasetErrorKey, datasetWorkspacePath } from "./datasetFeedback";
import { StatusIcon } from "../primitives/StatusIcon";
import {
  InstallationSegmented,
  ResourceSelect,
  type ResourceInstallationFilter,
} from "./ResourcePageChrome";
import type { TranslateVars } from "../../i18n/translate";
import "./resourceClean.css";
export { matchesDataset } from "./datasetDiscovery";

type Translator = (key: string, vars?: TranslateVars) => string;

interface Props { query: string; onCount: (count: number) => void; onQueryChange?: (query: string) => void; refreshSignal?: number; onOpenDataset?: (path: string) => void; onUseDataset?: (path: string) => void; }
export type DatasetCardAction = "download" | "details";

export function canStartDatasetDownload(job?: DatasetDownloadJob): boolean {
  return job?.status !== "completed";
}

export function datasetCardAction(
  entry: DatasetCatalogEntry,
  job?: DatasetDownloadJob,
): DatasetCardAction {
  if (!canStartDatasetDownload(job) || job?.status === "queued" || job?.status === "downloading") return "details";
  return entry.downloadAvailable && !entry.downloadOptions?.length && !entry.downloadReviewRequired && !entry.credentialFields?.length ? "download" : "details";
}

export function handleDatasetCardAction(
  entry: DatasetCatalogEntry,
  actions: { download: (entry: DatasetCatalogEntry) => void; showDetails: (id: string) => void },
  job?: DatasetDownloadJob,
): DatasetCardAction {
  const action = datasetCardAction(entry, job);
  if (action === "download") actions.download(entry);
  else actions.showDetails(entry.id);
  return action;
}

export function hasRequiredDatasetCredentials(entry: DatasetCatalogEntry, credentials: Record<string, string>): boolean {
  return (entry.credentialFields ?? []).filter((field) => field.required).every((field) => Boolean(credentials[field.id]?.trim()));
}

/** Index a newest-first download list without letting older retries overwrite it. */
export function latestDatasetJobsByDataset(jobs: DatasetDownloadJob[]): Map<string, DatasetDownloadJob> {
  const latest = new Map<string, DatasetDownloadJob>();
  for (const job of jobs) {
    if (!latest.has(job.datasetId)) latest.set(job.datasetId, job);
  }
  return latest;
}

function statusClass(status: DatasetDownloadJob["status"]): string {
  return status === "failed" ? "is-incompatible" : status === "completed" ? "is-enabled" : "is-update";
}

function statusIconKind(status: DatasetDownloadJob["status"]): "failed" | "done" | "running" | "queued" | "stopped" {
  return status === "failed" ? "failed" : status === "completed" ? "done" : status === "queued" ? "queued" : status === "cancelled" ? "stopped" : "running";
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = value;
  let unit = "B";
  for (const candidate of units) {
    size /= 1024;
    unit = candidate;
    if (size < 1024) break;
  }
  return `${size.toFixed(size >= 10 ? 1 : 2)} ${unit}`;
}

/**
 * One compact catalogue row. Name, source, size and whether the data is
 * already on this machine are always visible; the single button either starts
 * the download or opens the local copy.
 */
export function DatasetEmptyState({
  title,
  hint,
  resetLabel,
  onReset,
  showReset,
}: {
  title: string;
  hint: string;
  resetLabel: string;
  onReset: () => void;
  showReset: boolean;
}) {
  return (
    <div className="plugin-market__empty">
      <Database size={22} strokeWidth={1.75} aria-hidden="true" />
      <strong>{title}</strong>
      {hint ? <p>{hint}</p> : null}
      {showReset ? (
        <button className="plugin-card__button plugin-card__button--ghost" onClick={onReset} type="button">
          <FilterX size={15} strokeWidth={1.75} aria-hidden="true" />
          {resetLabel}
        </button>
      ) : null}
    </div>
  );
}

export function DatasetRow({
  entry,
  job,
  busy,
  t,
  onOpen,
  onAction,
}: {
  entry: DatasetCatalogEntry;
  job?: DatasetDownloadJob;
  busy: boolean;
  t: Translator;
  onOpen: () => void;
  onAction: () => void;
}) {
  const local = job?.status === "completed";
  const active = job?.status === "queued" || job?.status === "downloading";
  const statusIcon = local ? "done" : active ? "running" : job?.status === "failed" ? "failed" : "pending";
  const restricted = entry.access === "credentials" || entry.access === "application";
  const routine = !local && !active && !restricted && job?.status !== "failed";
  const statusText = local ? t("datasets.local")
    : job?.status === "queued" ? t("datasets.job.queued")
    : active ? t("datasets.downloadingShort")
    : job?.status === "failed" ? t("datasets.job.failed")
    : restricted ? t(`datasets.access.${entry.access}`)
    : t("datasets.notLocal");
  const actionLabel = local ? t("datasets.downloaded")
    : active ? t("marketplace.details")
    : job?.status === "failed" ? t("marketplace.retry")
    : t("datasets.downloadShort");
  const downloadActionDisabled = !local && !active && (!entry.downloadAvailable || busy);
  return (
    <article className="dataset-row dataset-row--clean" role="listitem">
      <div className="dataset-row__identity">
        <button className="dataset-title-button" onClick={onOpen} title={entry.name} type="button">{entry.name}</button>
        <span className="dataset-row__source" title={entry.provider}>{entry.provider}</span>
      </div>
      <span className="dataset-row__size">{entry.size ?? t("datasets.sizeNotProvided")}</span>
      <span className={`dataset-row__local ${local ? "is-local" : ""}`}>
        {!routine && <StatusIcon status={statusIcon} />}
        <span className={routine ? "sr-only" : undefined}>{statusText}</span>
      </span>
      <button
        aria-label={`${local ? t("datasets.openDownloaded") : actionLabel} · ${entry.name}`}
        aria-pressed={local ? true : undefined}
        className={`plugin-card__button ${local ? "plugin-card__button--state" : "plugin-card__button--ghost"}`}
        data-dataset-action={entry.id}
        disabled={downloadActionDisabled}
        onClick={onAction}
        title={local ? t("datasets.openDownloaded") : restricted ? t(`datasets.access.${entry.access}`) : actionLabel}
        type="button"
      >
        {local ? <Check size={14} strokeWidth={1.75} aria-hidden="true" /> : active ? <Loader2 className="is-spinning" size={14} strokeWidth={1.75} aria-hidden="true" /> : <Download size={14} strokeWidth={1.75} aria-hidden="true" />}
        {actionLabel}
      </button>
    </article>
  );
}

export function DatasetMarketplace({ query, onCount, onQueryChange, refreshSignal, onOpenDataset, onUseDataset }: Props) {
  const t = useT();
  const { language } = usePreferences();
  const chinese = language === "zh-CN";
  const [catalog, setCatalog] = useState<DatasetCatalogEntry[]>([]);
  const [jobs, setJobs] = useState<DatasetDownloadJob[]>([]);
  const { searchParams } = useWorkspaceLocation();
  const selectedId = searchParams.get("dataset");
  const selectionId = searchParams.get("scope") ?? catalog.find((entry) => entry.id === selectedId)?.downloadOptions?.[0]?.id ?? "full";
  const setSelectionId = (scope: string) => updateMarketplaceLocation({ scope });
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const startingRef = useRef(false);
  const domain = searchParams.get("topic") ?? "all";
  const setDomain = (value: string) => updateMarketplaceLocation({ topic: value === "all" ? null : value });
  const [installationFilter, setInstallationFilter] = useState<ResourceInstallationFilter>("all");
  const [showJobs, setShowJobs] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadGeneration = useRef(0);
  const closeDetails = useCallback(() => { updateMarketplaceLocation({ dataset: null, scope: null }); setCredentials({}); }, []);
  const dialogRef = useMarketplaceDialog(selectedId, closeDetails);
  const selected = catalog.find((entry) => entry.id === selectedId) ?? null;
  const selectedOption = selected?.downloadOptions?.find((option) => option.id === selectionId);
  const selectedJob = jobs.find((job) => job.datasetId === selectedId && (job.selectionId ?? "full") === selectionId);
  const [requirements, setRequirements] = useState<{ key: string; tools: string[]; missing: string[]; error?: string } | null>(null);
  const [requirementsRefresh, setRequirementsRefresh] = useState(0);
  const requirementsKey = `${selectedId}:${selectionId}`;
  const checkedRequirements = requirements?.key === requirementsKey ? requirements : null;
  useEffect(() => {
    setCredentials({}); setError(null);
  }, [selectedId, selectionId]);
  useEffect(() => {
    if (!selected?.downloadAvailable) return;
    let cancelled = false;
    setRequirements(null);
    void api.datasets.requirements(selected.id, selectionId).then((result) => {
      if (!cancelled) setRequirements({ key: requirementsKey, ...result });
    }).catch((reason) => {
      if (!cancelled) setRequirements({ key: requirementsKey, tools: [], missing: [], error: String(reason) });
    });
    return () => { cancelled = true; };
  }, [selected?.id, selected?.downloadAvailable, selectionId, requirementsKey, requirementsRefresh]);
  const errorMessage = (message: string) => message === t("datasets.copyFailed") ? message : t(datasetErrorKey(message));
  const datasetActions = (job: DatasetDownloadJob) => job.status === "completed" ? <>
    {onOpenDataset ? <button className="plugin-card__button plugin-card__button--ghost" type="button" onClick={() => onOpenDataset(datasetWorkspacePath(job))}><FolderOpen size={15} strokeWidth={1.75} aria-hidden="true" />{t("datasets.openFiles")}</button> : null}
    {onUseDataset ? <button className="plugin-card__button" type="button" onClick={() => onUseDataset(datasetWorkspacePath(job))}><MessageSquarePlus size={15} strokeWidth={1.75} aria-hidden="true" />{t("datasets.useInResearch")}</button> : null}
  </> : null;
  const jobsByDataset = useMemo(() => latestDatasetJobsByDataset(jobs), [jobs]);
  const activeCount = jobs.filter((job) => job.status === "queued" || job.status === "downloading").length;
  const scopeLabel = (job: DatasetDownloadJob) => {
    const option = catalog.find((entry) => entry.id === job.datasetId)?.downloadOptions?.find((item) => item.id === job.selectionId);
    return option ? chinese ? option.labelZh : option.label : job.selectionLabel ?? t(job.selectionId && job.selectionId !== "full" ? "datasets.subset" : "datasets.fullDataset");
  };
  const summary = (entry: DatasetCatalogEntry) => chinese ? entry.summaryZh ?? entry.summary : entry.summary;

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setError(null);
    try {
      const [entries, downloads] = await Promise.all([api.datasets.catalog(), api.datasets.downloads()]);
      if (generation !== loadGeneration.current) return;
      setCatalog(entries); setJobs(downloads); onCount(entries.length);
    } catch (reason) {
      if (generation === loadGeneration.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally { if (generation === loadGeneration.current) setLoading(false); }
  }, [onCount]);
  useEffect(() => { void load(); return () => { ++loadGeneration.current; }; }, [load, refreshSignal]);
  const downloading = activeCount > 0;
  useEffect(() => {
    if (!downloading) return;
    let disposed = false;
    let timer: number;
    const poll = async () => {
      if (document.visibilityState === "visible") {
        try { const next = await api.datasets.downloads(); if (!disposed) setJobs(next); }
        catch (reason) { if (!disposed) setError(reason instanceof Error ? reason.message : String(reason)); }
      }
      if (!disposed) timer = window.setTimeout(poll, 2_000);
    };
    timer = window.setTimeout(poll, 2_000);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [downloading]);

  const domains = useMemo(() => Object.keys(DATASET_DOMAINS).map((item) => ({
    value: item,
    label: `${domainLabel(item, chinese)} (${catalog.filter((entry) => entry.domains?.includes(item)).length})`,
  })), [catalog, chinese]);
  const visible = useMemo(() => catalog.filter((entry) => matchesDataset(entry, query)
    && (domain === "all" || entry.domains?.includes(domain))
    && (installationFilter === "all"
      || (installationFilter === "installed" && jobsByDataset.get(entry.id)?.status === "completed"))), [catalog, jobsByDataset, query, domain, installationFilter]);
  const filtered = Boolean(query || domain !== "all" || installationFilter !== "all");
  const reset = () => { updateMarketplaceLocation({ topic: null }); onQueryChange?.(""); setInstallationFilter("all"); };
  const showDetails = (id: string, option?: string) => {
    updateMarketplaceLocation({ dataset: id, scope: option ?? catalog.find((entry) => entry.id === id)?.downloadOptions?.[0]?.id ?? "full" }, false);
    setCredentials({}); setError(null); setCopied(null);
  };
  const updateJob = (job: DatasetDownloadJob) => setJobs((current) => [job, ...current.filter((item) => item.id !== job.id)].sort((a, b) => b.startedAt.localeCompare(a.startedAt)));
  const start = async (entry: DatasetCatalogEntry) => {
    if (startingRef.current) return;
    startingRef.current = true; setBusy(true); setError(null);
    try {
      const scope = entry.id === selectedId ? selectionId : "full";
      const check = await api.datasets.requirements(entry.id, scope);
      if (check.missing.length) { showDetails(entry.id, scope); return; }
      updateJob(await api.datasets.download(entry.id, entry.id === selectedId ? credentials : {}, scope));
      setCredentials({}); setShowJobs(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { startingRef.current = false; setBusy(false); }
  };
  const cancel = async (id: string) => {
    setBusy(true); setError(null);
    try { updateJob(await api.datasets.cancel(id)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  const copyPath = async (job: DatasetDownloadJob) => {
    try { await navigator.clipboard.writeText(job.targetDir); setCopied(job.id); }
    catch { setError(t("datasets.copyFailed")); }
  };

  if (loading && catalog.length === 0) return <div className="plugin-market__empty" role="status"><Loader2 className="is-spinning" size={22} strokeWidth={1.75} aria-hidden="true" /><strong>{t("datasets.loading")}</strong></div>;
  return <>
    <div className="plugin-market__filters--clean">
      <ResourceSelect
        label={t("datasets.domain")}
        value={domain}
        options={[{ value: "all", label: t("marketplace.filterAll") }, ...domains]}
        onChange={setDomain}
      />
      <div className="plugin-market__filter-right">
        <InstallationSegmented
          onChange={setInstallationFilter}
          t={t}
          value={installationFilter}
          variant="datasets"
        />
      </div>
    </div>
    {error && !selected ? <div role="alert" className="plugin-market__notice plugin-market__notice--error"><span>{errorMessage(error)}</span><button onClick={() => void load()} type="button">{t("marketplace.retry")}</button></div> : null}
    {showJobs ? <section className="dataset-downloads" aria-label={t("datasets.myDownloads")}>
      <header><h3>{t("datasets.myDownloads")}</h3><span>{t("datasets.queueHint")}</span></header>
      {jobs.length === 0 ? <p>{t("datasets.noDownloads")}</p> : <div className="dataset-downloads__list">{jobs.map((job) => <article key={job.id}>
        <div><button className="dataset-title-button" onClick={() => showDetails(job.datasetId, job.selectionId ?? "full")} type="button">{job.datasetName}</button><small>{scopeLabel(job)}</small><span className={`plugin-card__state ${statusClass(job.status)}`}><StatusIcon status={statusIconKind(job.status)} />{t(`datasets.job.${job.status}`)}</span>{job.bytesDownloaded !== undefined ? <span>{formatBytes(job.bytesDownloaded)}{job.totalBytes ? ` / ${formatBytes(job.totalBytes)}` : ""}</span> : null}{job.error ? <p className="dataset-job-error">{errorMessage(job.error)}</p> : null}</div>
        <div>{datasetActions(job)}<button className="plugin-card__button plugin-card__button--ghost" onClick={() => void copyPath(job)} type="button"><Copy size={15} strokeWidth={1.75} aria-hidden="true" />{t(copied === job.id ? "datasets.copied" : "datasets.copyPath")}</button>{job.status === "queued" || job.status === "downloading" ? <button className="plugin-card__button plugin-card__button--ghost" disabled={busy} onClick={() => void cancel(job.id)} type="button"><X size={15} strokeWidth={1.75} aria-hidden="true" />{t("datasets.cancel")}</button> : job.status === "failed" || job.status === "cancelled" ? <button className="plugin-card__button" onClick={() => showDetails(job.datasetId, job.selectionId ?? "full")} type="button"><RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />{t("marketplace.retry")}</button> : null}</div>
      </article>)}</div>}
    </section> : null}
    {!loading && visible.length === 0 ? (
      <DatasetEmptyState
        title={t("datasets.empty")}
        hint={t("datasets.emptyHint")}
        resetLabel={t("datasets.resetFilters")}
        onReset={reset}
        showReset={filtered}
      />
    ) : null}
    <div className="dataset-list" role="list">
      {visible.map((entry) => {
        const job = jobsByDataset.get(entry.id);
        return <DatasetRow
          busy={busy}
          entry={entry}
          job={job}
          key={entry.id}
          t={t}
          onAction={() => handleDatasetCardAction(entry, { download: (target) => void start(target), showDetails }, job)}
          onOpen={() => showDetails(entry.id)}
        />;
      })}
    </div>
    {selected ? <div className="plugin-detail-layer" onMouseDown={(event) => { if (event.currentTarget === event.target) closeDetails(); }}>
      <section ref={dialogRef} tabIndex={-1} aria-labelledby="dataset-detail-title" aria-modal="true" className="plugin-detail plugin-detail--clean" role="dialog">
        <header className="plugin-detail__header"><div className="plugin-card__icon plugin-card__icon--datasets"><Database size={19} strokeWidth={1.75} aria-hidden="true" /></div><div><span>{selected.provider}</span><h2 id="dataset-detail-title">{selected.name}</h2></div><button className="plugin-detail__close" onClick={closeDetails} aria-label={t("marketplace.close")} title={t("marketplace.close")} type="button"><X size={16} strokeWidth={1.75} aria-hidden="true" /></button></header>
        <div className="plugin-detail__body">
          {error ? <p role="alert" className="dataset-job-error">{error}</p> : null}
          <section><h3>{t("datasets.about")}</h3>{chinese ? <><p>{summary(selected)}</p><details className="plugin-detail__disclosure"><summary>{t("datasets.englishNotes")}</summary><p>{selected.description}</p></details></> : <p>{selected.description}</p>}</section>
          {selected.researchQuestions?.length ? <section><h3>{t("datasets.researchQuestion")}</h3>{selected.researchQuestions.map((question) => <p key={question.en}>{chinese ? question.zh : question.en}</p>)}</section> : null}
          {selected.downloadOptions?.length ? <section className="dataset-selection"><h3>{t("datasets.downloadScope")}</h3><label><span className="sr-only">{t("datasets.downloadScope")}</span><select value={selectionId} onChange={(event) => setSelectionId(event.target.value)}>{selected.downloadOptions.map((option) => <option key={option.id} value={option.id}>{chinese ? option.labelZh : option.label}</option>)}<option value="full">{t("datasets.fullDataset")}{selected.size ? ` · ${selected.size}` : ""}</option></select></label><p>{selectedOption ? chinese ? selectedOption.descriptionZh : selectedOption.description : t("datasets.fullHint")}</p></section> : null}
          <dl className="plugin-detail__facts">
            <div><dt>{t("datasets.provider")}</dt><dd>{selected.provider}</dd></div><div><dt>{t("datasets.accessLabel")}</dt><dd>{t(`datasets.access.${selected.access}`)}</dd></div>
            {selected.subjects ? <div><dt>{t("datasets.subjects")}</dt><dd>{selected.subjects}</dd></div> : null}
            {selected.size ? <div><dt>{t(selected.downloadOptions?.length ? "datasets.fullSize" : "datasets.size")}</dt><dd>{selected.size}</dd></div> : null}
            <div><dt>{t("datasets.license")}</dt><dd>{selected.license}</dd></div>
            {selected.version ? <div><dt>{t("datasets.version")}</dt><dd>{selected.version}</dd></div> : null}
            {selected.formats?.length ? <div><dt>{t("datasets.formats")}</dt><dd>{selected.formats.join(" · ")}</dd></div> : null}
            {selected.reviewedAt ? <div><dt>{t("datasets.reviewedAt")}</dt><dd>{selected.reviewedAt}</dd></div> : null}
            <div><dt>{t("datasets.modalities")}</dt><dd>{selected.modalities.join(" · ")}</dd></div>
            {selected.tool ? <div><dt>{t("datasets.tool")}</dt><dd>{selectedOption?.tool ?? selected.tool}</dd></div> : null}
          </dl>
          {selected.downloadAvailable ? <section aria-live="polite">
            <h3>{t("datasets.requirementsTitle")}</h3>
            <p>{!checkedRequirements ? t("datasets.checkingTools") : checkedRequirements.error ? errorMessage(checkedRequirements.error) : checkedRequirements.missing.length ? t("datasets.missingTools", { tools: checkedRequirements.missing.join(", ") }) : t("datasets.toolsReady")}</p>
            {checkedRequirements?.missing.length ? <>
              {checkedRequirements.tools.includes("datalad") ? <a href="https://handbook.datalad.org/en/latest/intro/installation.html" target="_blank" rel="noreferrer">{t("datasets.installHelp")} (DataLad / git-annex)</a> : <a href={selected.homepage} target="_blank" rel="noreferrer">{t("datasets.providerInstructions")}</a>}
            </> : null}
            <button className="plugin-card__button plugin-card__button--ghost" type="button" onClick={() => setRequirementsRefresh((value) => value + 1)} disabled={!checkedRequirements}><RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />{t("datasets.recheckTools")}</button>
          </section> : null}
          <div className="plugin-detail__warning"><AlertTriangle size={15} strokeWidth={1.75} aria-hidden="true" /><span>{chinese ? selected.accessNoteZh ?? selected.accessNote : selected.accessNote}</span></div>
          {selected.checksumUrl ? <a className="dataset-external-link" href={selected.checksumUrl} rel="noreferrer" target="_blank">{t("datasets.checksums")} <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" /></a> : null}
          {selected.citation ? <section><h3>{t("datasets.citation")}</h3><p>{selected.citation}</p></section> : null}
          {selected.downloadCommand ? <details className="plugin-detail__disclosure"><summary>{t("datasets.downloadCommand")}</summary><code className="dataset-download-command">{selected.downloadCommand}</code></details> : null}
          {selected.credentialFields?.length ? <section className="dataset-credentials"><h3>{t("datasets.credentials")}</h3><p>{t("datasets.credentialsHint")}</p>{selected.credentialFields.map((field) => <label key={field.id}><span>{field.label}{field.required ? " *" : ""}</span><input autoComplete="off" onChange={(event) => setCredentials((current) => ({ ...current, [field.id]: event.target.value }))} type={field.secret ? "password" : "text"} value={credentials[field.id] ?? ""} />{field.help ? <small>{field.help}</small> : null}</label>)}</section> : null}
          {selectedJob ? <section><h3>{t("datasets.downloadStatus")}</h3><p className={`plugin-card__state ${statusClass(selectedJob.status)}`}><StatusIcon status={statusIconKind(selectedJob.status)} />{t(`datasets.job.${selectedJob.status}`)}</p>{selectedJob.bytesDownloaded !== undefined ? <p>{formatBytes(selectedJob.bytesDownloaded)}{selectedJob.totalBytes ? ` / ${formatBytes(selectedJob.totalBytes)}` : ""}</p> : null}{selectedJob.error ? <p className="dataset-job-error">{errorMessage(selectedJob.error)}</p> : null}<p className="dataset-job-path">{selectedJob.targetDir}</p>{datasetActions(selectedJob)}<button className="plugin-card__button plugin-card__button--ghost" onClick={() => void copyPath(selectedJob)} type="button"><Copy size={15} strokeWidth={1.75} aria-hidden="true" />{t(copied === selectedJob.id ? "datasets.copied" : "datasets.copyPath")}</button></section> : null}
        </div>
        <footer className="plugin-detail__actions">{selected ? <><a className="plugin-card__button plugin-card__button--ghost" href={selected.homepage} rel="noreferrer" target="_blank">{t("datasets.openProvider")} <ExternalLink size={13} strokeWidth={1.75} aria-hidden="true" /></a>{selectedJob?.status === "queued" || selectedJob?.status === "downloading" ? <button className="plugin-card__button" disabled={busy} onClick={() => void cancel(selectedJob.id)} type="button"><X size={15} strokeWidth={1.75} aria-hidden="true" />{t("datasets.cancel")}</button> : selected.downloadAvailable ? <button className="plugin-card__button" disabled={busy || !checkedRequirements || Boolean(checkedRequirements.error) || checkedRequirements.missing.length > 0 || !hasRequiredDatasetCredentials(selected, credentials)} onClick={() => void start(selected)} type="button"><Download size={15} strokeWidth={1.75} aria-hidden="true" />{t(selectedJob?.status === "completed" ? "datasets.runAgain" : "datasets.startDownload")}</button> : null}</> : <button className="plugin-card__button" onClick={closeDetails} type="button"><X size={15} strokeWidth={1.75} aria-hidden="true" />{t("marketplace.close")}</button>}</footer>
      </section>
    </div> : null}
  </>;
}
