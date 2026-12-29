import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ChangeEvent, ClipboardEvent, SyntheticEvent } from "react";
import {AtlasCitationCards} from "./AtlasCitationCards";
import {composeCitations,splitCitations,editCitation,removeCitation,type AtlasCitation} from "./atlasCitationState";
import { useDraft, draftStore, useDraftCitations } from "../../contexts/draftStore";
import { useT } from "../../i18n/useT";
import { MentionPicker } from "./MentionPicker";
import { offerClipboardImages } from "./clipboardImages";
import {
  applyMention,
  buildMentionItems,
  detectMention,
  firstSelectableIndex,
  moveActiveIndex,
  type MentionFile,
  type MentionPlugin,
  type MentionQuery,
  type SourceStatus,
} from "./mentionLogic";
import {
  composeDraftPayload,
  splitDraftPayload,
  useWorkspaceReferences,
  workspaceReferenceStore,
  type WorkspaceReference,
} from "./workspaceReferences";
import { FileText, X } from "lucide-react";
import "./workspaceReferences.css";

/**
 * D01: the placeholder no longer carries the whole `@` tutorial. The first
 * focus shows a one-time hint instead; the persisted flag keeps it to once
 * per browser without touching the `@` feature itself.
 */
const MENTION_HINT_SEEN_KEY = "brainpilot.mention-hint.seen.v1";

/** Stable empty list for draft payloads that carry no usable reference suffix. */
const NO_REFERENCES: readonly WorkspaceReference[] = [];

export type MentionSources = {
  plugins: SourceStatus<MentionPlugin>;
  files: SourceStatus<MentionFile>;
};

interface ComposerInputProps {
  zh?:boolean;
  /** Active session id; drafts are isolated per session. null disables editing. */
  sessionId: string | null;
  placeholder: string;
  /** Aria label for the textarea (sr-only label uses the same text). */
  ariaLabel: string;
  /** MCP + file sources for `@` mentions (#316). Optional for standalone use. */
  mentionSources?: MentionSources;
  /** Receives image files physically present in a paste event. */
  onPasteImages?: (files: File[]) => boolean;
}

/**
 * Isolated textarea bound to draftStore[sessionId].
 *
 * Splitting this out of PromptComposer is the whole point of the input-lag
 * fix: keystrokes used to re-render the whole chat subtree because draft state
 * lived on SessionContext. Now keystrokes only re-render this component (and
 * its sibling ComposerSendButton, which also subscribes to the same store).
 *
 * Form submission is owned by the enclosing <form> in PromptComposer; this
 * component just handles Enter-to-submit by walking up to the form.
 *
 * #316: also owns `@` mention detection, the candidate list, and keyboard nav
 * so PromptComposer never re-renders on each keystroke of an open menu.
 */
export function ComposerInput({
  zh=true,
  sessionId,
  placeholder,
  ariaLabel,
  mentionSources,
  onPasteImages,
}: ComposerInputProps) {
  const t = useT();
  const [draftPayload] = useDraft(sessionId);
  const confirmed=useDraftCitations(sessionId);
  const [workspaceRefs, removeWorkspaceRef] = useWorkspaceReferences(sessionId);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const listboxId = useId();

  /**
   * The payload is `body + "\n" + referenceSuffix`. Only an exact suffix match
   * is split apart; on mismatch the whole payload is the body and the stored
   * references are not shown, so no user text can be hidden behind a chip.
   */
  const { body: storedBody, matched: referencesMatch } = useMemo(
    () => splitDraftPayload(draftPayload, workspaceRefs),
    [draftPayload, workspaceRefs],
  );
  const activeReferences = referencesMatch ? workspaceRefs : NO_REFERENCES;
  const {text:draftBody,cards}=splitCitations(storedBody,referencesMatch?confirmed:[]);

  function updateText(value:string,refs:readonly WorkspaceReference[]=activeReferences){
    if(!sessionId)return;
    draftStore.setWithCitations(sessionId,composeDraftPayload(composeCitations(value,cards),refs),cards);
  }

  function changeCard(item:AtlasCitation,mode:"remove"|"edit"){
    if(!sessionId||draftStore.get(sessionId)!==draftPayload||draftStore.getCitations(sessionId)!==confirmed||
       workspaceReferenceStore.get(sessionId)!==workspaceRefs||!referencesMatch)return;
    const next=(mode==="edit"?editCitation:removeCitation)(storedBody,cards,item);
    if(!next)return;
    const raw=composeDraftPayload(composeCitations(next.text,next.cards),activeReferences);
    draftStore.setWithCitations(sessionId,raw,next.cards);
    requestAnimationFrame(()=>{
      const el=textareaRef.current;
      if(!el||el.value!==next.text||draftStore.get(sessionId)!==raw)return;
      const expanded=el.parentElement?.querySelector<HTMLButtonElement>('.atlas-citation-main[aria-expanded="true"]');
      if(mode==="remove"&&expanded){expanded.focus();return;}
      el.focus({preventScroll:true});
      const end=next.text.length;
      el.setSelectionRange(mode==="edit"?end-item.text.length:end,end);
      autoResize();
    });
  }

  const [mention, setMention] = useState<MentionQuery | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [showMentionHint, setShowMentionHint] = useState(false);
  const mentionHintSeenRef = useRef(false);
  // Keep menu open across blur only when the user is clicking a menu item.
  const suppressBlurCloseRef = useRef(false);

  useEffect(() => {
    try {
      mentionHintSeenRef.current =
        window.localStorage.getItem(MENTION_HINT_SEEN_KEY) === "1";
    } catch {
      // Storage unavailable: show the tip again next time; never block focus.
      mentionHintSeenRef.current = false;
    }
    // The composer is autofocused on the first screen, but that autofocus can
    // land after this effect (and the focus event can fire before React
    // attaches its handler). Watch briefly for the textarea becoming active so
    // the inline first-focus hint is not lost to the mount race.
    let interval = 0;
    const check = () => {
      if (mentionHintSeenRef.current) {
        if (interval) window.clearInterval(interval);
        return;
      }
      if (textareaRef.current && document.activeElement === textareaRef.current) {
        setShowMentionHint(true);
        if (interval) window.clearInterval(interval);
      }
    };
    check();
    interval = window.setInterval(check, 100);
    const timeout = window.setTimeout(() => {
      if (interval) window.clearInterval(interval);
    }, 2000);
    return () => {
      if (interval) window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, []);

  const markMentionHintSeen = () => {
    mentionHintSeenRef.current = true;
    setShowMentionHint(false);
    try {
      window.localStorage.setItem(MENTION_HINT_SEEN_KEY, "1");
    } catch {
      // Storage unavailable: the hint simply shows again next visit.
    }
  };

  const handleFocus = () => {
    if (!mentionHintSeenRef.current) setShowMentionHint(true);
  };

  const mentionLabels = useMemo(
    () => ({
      loading: t("chat.mention.loading"),
      empty: t("chat.mention.empty"),
      mcpEmpty: t("chat.mention.mcp.empty"),
      mcpError: t("chat.mention.mcp.error"),
      filesNeedSandbox: t("chat.mention.files.needSandbox"),
      filesError: t("chat.mention.files.error"),
      fileScopeSession: t("chat.mention.scope.session"),
      fileScopePersistent: t("chat.mention.scope.persistent"),
    }),
    [t],
  );

  const items = useMemo(() => {
    if (!mention || !mentionSources) return [];
    return buildMentionItems({
      plugins: mentionSources.plugins,
      files: mentionSources.files,
      query: mention.query,
      labels: mentionLabels,
    });
  }, [mention, mentionSources, mentionLabels]);

  const menuOpen = mention != null && mentionSources != null;

  // Reset highlight when the open menu's candidate set changes (open/close,
  // query filter, or source load). Keyed by item ids so equivalent lists do
  // not clobber arrow-key navigation.
  const itemsKey = items.map((i) => i.id).join("|");
  useEffect(() => {
    if (!menuOpen) {
      setActiveIndex(-1);
      return;
    }
    setActiveIndex(firstSelectableIndex(items));
    // items is derived from itemsKey; intentionally omit `items` from deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- itemsKey stands in for items
  }, [menuOpen, itemsKey]);

  // Grow textarea to fit content. Reading scrollHeight forces a layout — fine
  // here because only this component re-renders on draft change.
  const autoResize = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  };

  // Resize on body change (covers store-driven updates: slash menu /
  // suggestions / switching sessions) and initial mount with a pre-existing
  // draft (e.g. user typed, switched tabs, switched back).
  useEffect(() => {
    autoResize();
  }, [draftBody]);

  // A prefilled draft may wrap without changing its text when the public
  // viewer takes or releases the right column. Resize only on width changes.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    let shared = !!el.closest(".workspace--events");
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth || el.clientWidth === width) return;
      const next = !!el.closest(".workspace--events");
      width = el.clientWidth;
      if (shared || next) autoResize();
      shared = next;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /**
   * A payload that does not end with the exact reference suffix cannot be
   * attributed to the chips (legacy storage, a suggestion rewrote the draft, a
   * manual clear). The full text stays visible; the stale metadata is retired
   * on the next tick so a same-handler payload + metadata hand-off settles
   * first and is never mistaken for a mismatch.
   */
  useEffect(() => {
    if (!sessionId || referencesMatch || workspaceRefs.length === 0) return;
    const timer = window.setTimeout(() => {
      const refs = workspaceReferenceStore.get(sessionId);
      if (refs.length === 0) return;
      if (!splitDraftPayload(draftStore.get(sessionId), refs).matched) {
        workspaceReferenceStore.clear(sessionId);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [sessionId, referencesMatch, workspaceRefs]);

  const syncMentionFromCaret = (text: string, caret: number) => {
    if (!mentionSources) {
      setMention(null);
      return;
    }
    const next = detectMention(text, caret);
    // Only update when the token range/query actually changes — keyup/select
    // fire continuously and a fresh object identity would rebuild `items` and
    // reset the keyboard highlight via the effect below.
    setMention((prev) => {
      if (prev === null && next === null) return prev;
      if (
        prev &&
        next &&
        prev.start === next.start &&
        prev.end === next.end &&
        prev.query === next.query
      ) {
        return prev;
      }
      return next;
    });
  };

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value;
    // The textarea only ever shows the body; the reference suffix is rebuilt
    // verbatim so typing can never duplicate or rewrite it.
    updateText(value);
    autoResize();
    syncMentionFromCaret(value, event.target.selectionStart ?? value.length);
  };

  const handleSelect = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    const el = event.currentTarget;
    syncMentionFromCaret(el.value, el.selectionStart ?? 0);
  };

  const pickItem = (index: number) => {
    if (!mention || !sessionId) return;
    const item = items[index];
    if (!item || !item.selectable) return;
    const { text, caret } = applyMention(draftBody, mention, item.insertion);
    updateText(text);
    setMention(null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(caret, caret);
      autoResize();
    });
  };

  const composing=useRef(false), committed=useRef(-Infinity);
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if(event.key==="Enter"&&!event.shiftKey){
      if(event.nativeEvent.isComposing||composing.current||event.nativeEvent.keyCode===229)return;
      if(event.repeat||performance.now()-committed.current<100){event.preventDefault();return;}
    }
    if (menuOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((current) => moveActiveIndex(items, current, 1));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((current) => moveActiveIndex(items, current, -1));
        return;
      }
      if (event.key === "Escape") {
        if (event.nativeEvent.isComposing || composing.current || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        setMention(null);
        return;
      }
      if (event.key === "Tab") {
        setMention(null);
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
        if (activeIndex >= 0 && items[activeIndex]?.selectable) {
          event.preventDefault();
          pickItem(activeIndex);
          return;
        }
        // No selectable highlight: close and do not submit on bare Enter while
        // the menu is open with only status rows.
        event.preventDefault();
        setMention(null);
        return;
      }
    }

    // Shift+Enter inserts a newline; bare Enter submits. Skip while IME is
    // composing so CJK candidate selection doesn't fire submit.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) {
      return;
    }
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };

  const handleBlur = () => {
    if (showMentionHint) markMentionHintSeen();
    if (suppressBlurCloseRef.current) return;
    setMention(null);
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!onPasteImages) return;
    // Preserve the browser's text/HTML fallback when the current composer
    // cannot accept uploads (for example before a Sandbox exists).
    if (offerClipboardImages(event.clipboardData, onPasteImages)) event.preventDefault();
  };

  const removeReference = (path: string) => {
    if (!sessionId || !referencesMatch) return;
    // Rebuild only this session's payload from the untouched body plus the
    // remaining references. Nothing is searched, replaced, trimmed or collapsed
    // in the user's text.
    const remaining = workspaceRefs.filter((ref) => ref.path !== path);
    updateText(draftBody,remaining);
    removeWorkspaceRef(path);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const caret = el.value.length;
      el.setSelectionRange(caret, caret);
      autoResize();
    });
  };

  const activeOptionId =
    menuOpen && activeIndex >= 0 && items[activeIndex]
      ? `${listboxId}-${activeIndex}`
      : undefined;

  return (
    <div className="composer-input">
      <label className="sr-only" htmlFor="prompt-input">
        {ariaLabel}
      </label>
      {activeReferences.length > 0 ? (
        <div className="workspace-references" role="group" aria-label={t("chat.workspaceReferences.label")}>
          {activeReferences.map((ref) => (
            <span
              className="workspace-reference-chip"
              key={ref.path}
              title={`${t("chat.workspaceReferences.tooltip")} ${ref.path}`}
            >
              <FileText size={14} strokeWidth={1.75} aria-hidden="true" />
              <span className="workspace-reference-chip__label">
                {t("chat.workspaceReferences.prefix")} {ref.displayName}
              </span>
              <button
                type="button"
                className="workspace-reference-chip__remove"
                aria-label={t("chat.workspaceReferences.remove", { name: ref.displayName })}
                onClick={() => removeReference(ref.path)}
              >
                <X size={14} strokeWidth={1.75} />
              </button>
            </span>
          ))}
          <span className="workspace-references__hint">
            {t("chat.workspaceReferences.hint")}
          </span>
        </div>
      ) : null}
      {cards.length>0&&<AtlasCitationCards key={sessionId} cards={cards} zh={zh} change={changeCard}/>}
      <textarea
        ref={textareaRef}
        id="prompt-input"
        rows={1}
        value={draftBody}
        onChange={handleChange}
        onCompositionStart={()=>{composing.current=true;}}
        onCompositionEnd={()=>{composing.current=false;committed.current=performance.now();}}
        onKeyDown={handleKeyDown}
        onFocus={handleFocus}
        onSelect={handleSelect}
        onClick={handleSelect}
        onKeyUp={event => {
          // Escape dismisses the menu, but deliberately keeps the @ in the draft.
          if (event.key !== "Escape") handleSelect(event);
        }}
        onBlur={handleBlur}
        onPaste={handlePaste}
        placeholder={cards.length?(zh?"补充问题，或直接发送引用文字":"Add a question or send the citation text"):placeholder}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
      />
      {showMentionHint && !cards.length && !draftBody && !menuOpen && mentionSources ? (
        <span className="composer-mention-hint" role="status" data-testid="mention-hint">
          {t("chat.mention.hint")}
        </span>
      ) : null}
      {menuOpen ? (
        <MentionPicker
          items={items}
          activeIndex={activeIndex}
          listboxId={listboxId}
          ariaLabel={t("chat.aria.mentionList")}
          anchorRef={textareaRef}
          groupLabels={{
            mcp: t("chat.mention.group.mcp"),
            files: t("chat.mention.group.files"),
          }}
          onHover={setActiveIndex}
          onPick={pickItem}
          onMouseDown={(event) => {
            // Keep focus in the textarea so picking doesn't race with blur-close.
            event.preventDefault();
            suppressBlurCloseRef.current = true;
            requestAnimationFrame(() => {
              suppressBlurCloseRef.current = false;
            });
          }}
        />
      ) : null}
    </div>
  );
}
