/**
 * First-run "three steps" guide: visibility, per-step completion, and the
 * persisted dismissal.
 *
 * Kept free of React so it is unit-testable in this package's `node` vitest
 * environment. Storage access is deliberately defensive: a blocked or full
 * `localStorage` must show the guide again on the next visit, never break the
 * first screen.
 */
import type { ComposerProviderNotice } from "./noProviderBanner";

/** Versioned so a future onboarding revision can start fresh without clearing site data. */
export const ONBOARDING_DISMISSED_KEY = "brainpilot.onboarding.dismissed.v1";

/** The smallest slice of the Storage API the guide needs (also easy to fake in tests). */
export interface OnboardingStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Resolve `window.localStorage` without assuming it is reachable. Some privacy
 * modes throw on the property access itself, not just on `getItem`.
 */
function onboardingStorage(): OnboardingStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** `true` only when a previous dismissal was actually read back. */
export function readOnboardingDismissed(storage?: OnboardingStorage | null): boolean {
  try {
    const store = storage === undefined ? onboardingStorage() : storage;
    return store?.getItem(ONBOARDING_DISMISSED_KEY) === "1";
  } catch {
    // Storage unavailable: the guide shows every time, and the page stays up.
    return false;
  }
}

/** Persist the dismissal; a failing write is intentionally swallowed. */
export function writeOnboardingDismissed(storage?: OnboardingStorage | null): void {
  try {
    const store = storage === undefined ? onboardingStorage() : storage;
    store?.setItem(ONBOARDING_DISMISSED_KEY, "1");
  } catch {
    // Storage unavailable: the guide simply shows again next time.
  }
}

/** Step 3 is explanatory only and is never marked complete. */
export type OnboardingStepDone = readonly [boolean, boolean, false];

export interface OnboardingViewInput {
  /** A stored dismissal, from `readOnboardingDismissed()`. */
  dismissed: boolean;
  /** The provider-profile list is non-empty (step 1). */
  hasProvider: boolean;
  /** Any session or message exists, not only the current one (step 2). */
  hasSessionOrMessages: boolean;
  /** The guide belongs to the empty first screen, not to a conversation. */
  hasMessages: boolean;
}

export interface OnboardingView {
  visible: boolean;
  steps: OnboardingStepDone;
}

/**
 * The guide is a first-screen checklist. It stays visible until dismissed, but
 * disappears as soon as the conversation has messages — at that point the user
 * has already started and the checklist would push the transcript down.
 */
export function resolveOnboardingView(input: OnboardingViewInput): OnboardingView {
  return {
    visible: !input.dismissed && !input.hasMessages,
    steps: [input.hasProvider, input.hasSessionOrMessages, false],
  };
}

export type ProviderNoticeKind = ComposerProviderNotice["kind"];

/**
 * The Add Provider banner and step 1 are the same entrance to Settings →
 * Providers. Rendering both at once was already fixed once; keep the banner
 * suppressed only while the guide (with its own step-1 action) is on screen.
 * Every other notice keeps its existing precedence.
 */
export function providerNoticeVisible(
  kind: ProviderNoticeKind,
  onboardingVisible: boolean,
): boolean {
  if (kind === "none") return false;
  if (kind === "add-provider") return !onboardingVisible;
  return true;
}
