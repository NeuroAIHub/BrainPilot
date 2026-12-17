import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, it, expect, vi } from "vitest";

// No jsdom/@testing-library in the monorepo (deps not installable here), so we
// render to static markup with react-dom/server and assert on the output. This
// covers the level→class mapping for the bubble and the structural shape of the
// ask_user card and auto-retry indicator. Interaction (submit/cancel) is covered
// by the pure helpers in newUiEvents.test.ts (resolveAskUserSubmission etc.),
// which are the exact functions these components call.
vi.mock("../i18n/useT", () => ({
  useT: () => (k: string, v?: Record<string, unknown>) => (v ? `${k}:${JSON.stringify(v)}` : k),
}));

import { renderToStaticMarkup } from "react-dom/server";
import { SystemMessageBubble } from "../components/chat/SystemMessageBubble";
import { AskUserCard } from "../components/chat/AskUserCard";
import { AskUserComposer } from "../components/chat/AskUserComposer";
import { AutoRetryIndicator } from "../components/chat/AutoRetryIndicator";

describe("SystemMessageBubble — 4 levels", () => {
  for (const level of ["info", "warning", "error", "fatal"] as const) {
    it(`renders the ${level} bubble`, () => {
      const html = renderToStaticMarkup(
        <SystemMessageBubble
          view={{ level, message: `${level} text`, recoverable: level !== "fatal" }}
        />,
      );
      expect(html).toContain(`system-message--${level}`);
      expect(html).toContain(`${level} text`);
      expect(html).toContain(`data-level="${level}"`);
    });
  }

  it("fatal gets the emphasis modifier + alert role", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble view={{ level: "fatal", message: "boom", recoverable: false }} />,
    );
    expect(html).toContain("system-message--emphasis");
    expect(html).toContain('role="alert"');
  });

  it("renders a friendly principal name and plain compaction copy", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble
        view={{
          level: "info",
          message: "✅ Agent principal 上下文压缩完成 (接近上下文上限)：25,857 → ~19,752 tokens",
          agent: "principal",
          recoverable: true,
        }}
      />,
    );
    expect(html).toContain("chat.agent.principal");
    expect(html).toContain("chat.compaction.done");
    expect(html).not.toContain("Agent principal");
    expect(html).toContain("<details");
    expect(html).toContain("25,857");
  });

  it("renders an expandable details block when details present", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble
        view={{ level: "error", message: "oops", details: "stack-trace-here", recoverable: true }}
      />,
    );
    expect(html).toContain("<details");
    expect(html).toContain("stack-trace-here");
  });

  it("renders a localized workspace restore summary without internal paths", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble
        view={{
          level: "info",
          message: "fallback",
          recoverable: true,
          code: "workspace_restored",
          workspaceRestore: {
            mode: "checkpoint",
            checkpointId: "checkpoint_abcdef123456",
            restoredAt: "2026-08-21T01:02:03.000Z",
            files: ["reports/result.md"],
            fileCount: 1,
          },
        }}
      />,
    );
    expect(html).toContain("chat.restore.title");
    expect(html).toContain("chat.restore.checkpointSuccess");
    expect(html).toContain("result.md");
    expect(html).not.toContain("reports/result.md");
  });

  it("shows a provider rejection headline plus the provider reason as a hint", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble
        view={{
          level: "error",
          message: "⚠️ BrainPilot 遇到错误: 请求被拒绝（400）",
          details: '400 {"error":{"message":"invalid tool name"}}',
          hint: "invalid tool name",
          recoverable: true,
          terminal: true,
        }}
      />,
    );
    expect(html).toContain("请求被拒绝（400）");
    expect(html).toContain("invalid tool name");
    expect(html).not.toContain("chat.errorRecovery.unknown");
    expect(html).toContain("system-message__hint");
  });

  it("does not render the hint line when no non-JSON reason was extracted", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble
        view={{
          level: "error",
          message: "⚠️ BrainPilot 遇到错误: 请求被拒绝（400）",
          details: '400 {"error":{"message":"{\\"nested\\":true}"}}',
          recoverable: true,
          terminal: true,
        }}
      />,
    );
    expect(html).toContain("请求被拒绝（400）");
    expect(html).not.toContain("system-message__hint");
  });

  it("keeps the dedicated balance, rate-limit and no-provider cards unchanged", () => {
    const cases = [
      { details: '402 {"error":{"message":"Insufficient Balance"}}', key: "chat.errorRecovery.balance" },
      { details: '429 {"error":{"message":"rate limited"}}', key: "chat.errorRecovery.rateLimit" },
      { details: "no model service configured", key: "chat.errorRecovery.noProvider" },
    ];
    for (const { details, key } of cases) {
      const html = renderToStaticMarkup(
        <SystemMessageBubble
          view={{
            level: "error",
            message: "⚠️ BrainPilot 遇到错误: 请求被拒绝（400）",
            details,
            hint: "should not render",
            recoverable: true,
            terminal: true,
          }}
        />,
      );
      expect(html).toContain(key);
      expect(html).not.toContain("should not render");
    }
  });

  it("renders localized retry/edit actions for a terminal rate-limit failure", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble
        view={{
          level: "error",
          message: "provider rejected",
          details: '429 {"request_id":"req-rate"}',
          recoverable: true,
          terminal: true,
        }}
        failedPrompt="retry me"
        onRetry={() => {}}
        onEdit={() => {}}
      />,
    );
    expect(html).toContain("chat.errorRecovery.rateLimit");
    expect(html).toContain("chat.errorRecovery.retry");
    expect(html).toContain("chat.errorRecovery.edit");
    expect(html).toContain("req-rate");
    expect(html.indexOf("req-rate")).toBeGreaterThan(html.indexOf("<details"));
  });

  it("routes authentication failure to Provider settings instead of blind retry", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble
        view={{ level: "error", message: "401 unauthorized", recoverable: true, terminal: true }}
        failedPrompt="retry me"
        onRetry={() => {}}
        onEdit={() => {}}
        onOpenProviderSettings={() => {}}
      />,
    );
    expect(html).toContain("chat.errorRecovery.auth");
    expect(html).toContain("chat.errorRecovery.providerSettings");
    expect(html).not.toContain("chat.errorRecovery.retry");
  });

  it("offers a new conversation for a terminal context-compaction failure", () => {
    const html = renderToStaticMarkup(
      <SystemMessageBubble
        view={{
          level: "error",
          message: "Context compaction failed [CONTEXT_COMPACTION_NO_CUT_POINT]: no cut point",
          details: "Context compaction failed [CONTEXT_COMPACTION_NO_CUT_POINT]: no cut point",
          recoverable: true,
          terminal: true,
          code: "CONTEXT_COMPACTION_NO_CUT_POINT",
        }}
        failedPrompt="the long failed prompt"
        onRetry={() => {}}
        onEdit={() => {}}
        onChangeModel={() => {}}
        onNewChat={() => {}}
      />,
    );
    expect(html).toContain("chat.errorRecovery.context");
    expect(html).toContain("chat.errorRecovery.newChat");
    expect(html).not.toContain("chat.errorRecovery.retry");
    expect(html).not.toContain("chat.errorRecovery.edit");
    expect(html).not.toContain("chat.errorRecovery.changeModel");
    // Technical cause stays folded under "details".
    expect(html).toContain("CONTEXT_COMPACTION_NO_CUT_POINT");
    expect(html.indexOf("CONTEXT_COMPACTION_NO_CUT_POINT")).toBeGreaterThan(html.indexOf("<details"));
  });
});

describe("AskUserCard — structure", () => {
  it("folds the pending question and its options, leaving only the composer interactive", () => {
    // #272: the card is a record only; interaction moved to the composer
    // takeover. Options are listed for context but there are no buttons/inputs.
    const html = renderToStaticMarkup(
      <AskUserCard
        view={{ requestId: "r1", agent: "principal", question: "Pick", options: ["A", "B"], allowFreeText: true }}
      />,
    );
    expect(html).toContain("ask-user");
    expect(html).toContain('data-request-id="r1"');
    expect(html).toContain(">A<");
    expect(html).toContain(">B<");
    // no interactive controls in the stream card anymore
    expect(html).not.toContain("ask-user__input");
    expect(html).not.toContain("<button");
    expect(html).toContain("ask-user__pending");
    expect(html).toMatch(/^<details\b/);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    const summary = html.match(/<summary[^>]*>(.*?)<\/summary>/s)?.[1] ?? "";
    expect(summary).toContain("chat.ask.title");
    expect(summary).not.toContain("Pick");
    expect(html.slice(html.indexOf("</summary>"))).toContain(">Pick<");
    expect(html.match(/ask-user__option-record/g)).toHaveLength(2);
    expect(html).toContain("chat.ask.pendingInComposer");
    expect(html).not.toMatch(/<input|<textarea|role="listbox"/);
  });

  it("keeps option-only questions read-only on replay and answers only in the composer", () => {
    const html = renderToStaticMarkup(
      <AskUserCard
        view={{
          requestId: "r-options",
          agent: "principal",
          question: "Pick",
          options: ["A", "B"],
          allowFreeText: false,
        }}
      />,
    );
    expect(html).toContain("chat.ask.pendingInComposer");
    expect(html).not.toMatch(/<button|<input|<textarea|role="listbox"/);
    const composer = renderToStaticMarkup(
      <AskUserComposer view={{ requestId: "r-options", agent: "principal", question: "Pick", options: ["A", "B"], allowFreeText: false }} onSubmit={() => {}} />,
    );
    expect((html + composer).match(/role="listbox"/g)).toHaveLength(1);
    expect(composer.match(/role="option"/g)).toHaveLength(2);
    expect(composer).not.toContain("<input");
    expect(composer.match(/class="ask-user-composer__submit"/g)).toHaveLength(1);
    expect(html).not.toContain("chat.ask.pending.withFreeText");
  });

  it("renders the answered state once resolved", () => {
    const html = renderToStaticMarkup(
      <AskUserCard view={{ requestId: "r1", agent: "principal", question: "Pick", answer: "A" }} />,
    );
    expect(html).toContain("ask-user--answered");
    expect(html).toContain("chat.ask.answered");
    expect(html).toContain("&quot;answer&quot;:&quot;A&quot;");
    expect(html).not.toMatch(/ask-user__pending|<button|<input|role="listbox"/);
    expect(html).not.toContain("ask-user__option-record");
  });

  it("renders a cancelled request as a read-only expired record", () => {
    const html = renderToStaticMarkup(
      <AskUserCard
        view={{
          requestId: "r1",
          agent: "principal",
          question: "Pick",
          status: "cancelled",
          cancellationReason: "interrupted",
        }}
      />,
    );
    expect(html).toContain("ask-user--cancelled");
    expect(html).toContain("chat.ask.cancelled");
    expect(html).not.toContain("ask-user__pending");
  });

  it("renders submitting separately from answered", () => {
    const html = renderToStaticMarkup(
      <AskUserCard
        view={{
          requestId: "r1",
          agent: "principal",
          question: "Pick",
          answer: "A",
          status: "submitting",
        }}
      />,
    );
    expect(html).toContain("ask-user--submitting");
    expect(html).toContain("chat.ask.submitting");
    expect(html).not.toContain("ask-user--answered");
  });
});

describe("AskUserComposer — takeover picker (#272)", () => {
  it("selects without sending, then sends only the confirmed answer", () => {
    const submit = vi.fn();
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AskUserComposer
        view={{ requestId: "choice", agent: "principal", question: "Pick", options: ["A", "B"], allowFreeText: false }}
        onSubmit={submit}
      />);
    });
    try {
      const second = tree.root.findAllByProps({ role: "option" })[1];
      act(() => second.props.onClick());
      expect(second.props["aria-selected"]).toBe(true);
      expect(submit).not.toHaveBeenCalled();
      const confirm = tree.root.findByProps({ className: "ask-user-composer__submit" });
      act(() => confirm.props.onClick());
      expect(submit).toHaveBeenCalledTimes(1);
      expect(submit).toHaveBeenCalledWith("choice", "B");
    } finally {
      act(() => tree.unmount());
    }
  });

  it("renders numbered options + submit when options are present", () => {
    const html = renderToStaticMarkup(
      <AskUserComposer
        view={{ requestId: "r1", agent: "principal", question: "Pick", options: ["Walk", "Coffee"] }}
        onSubmit={() => {}}
      />,
    );
    expect(html).toContain("ask-user-composer");
    expect(html).toContain('data-request-id="r1"');
    expect(html).toContain(">Walk<");
    expect(html).toContain(">Coffee<");
    // numbered (1-indexed) + submit control
    expect(html).toContain(">1<");
    expect(html).toContain(">2<");
    expect(html).toContain("ask-user-composer__submit");
    expect(html).toContain('role="listbox"');
    expect(html).toContain('role="option"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("aria-activedescendant");
    // #272: no escape hatch — there is no "ignore/dismiss" control.
    expect(html).not.toContain("ask-user-composer__ignore");
    // Free text defaults to enabled when the tool omits the flag.
    expect(html).toContain("ask-user-composer__input");
    expect(html).toContain("ask-user-composer__option--free");
  });

  it("renders a free-text row when there are no options", () => {
    const html = renderToStaticMarkup(
      <AskUserComposer
        view={{ requestId: "r3", agent: "principal", question: "Free?" }}
        onSubmit={() => {}}
      />,
    );
    expect(html).toContain("ask-user-composer__input");
  });

  it("hides the free-text row when the tool disables it", () => {
    const html = renderToStaticMarkup(
      <AskUserComposer
        view={{
          requestId: "r4",
          agent: "principal",
          question: "Pick",
          options: ["A", "B"],
          allowFreeText: false,
        }}
        onSubmit={() => {}}
      />,
    );
    expect(html).toContain(">A<");
    expect(html).not.toContain("ask-user-composer__input");
    expect(html).not.toContain("ask-user-composer__option--free");
  });
});

describe("AutoRetryIndicator — structure", () => {
  it("renders countdown + cancel button while active", () => {
    const html = renderToStaticMarkup(
      <AutoRetryIndicator
        view={{ attempt: 2, maxAttempts: 5, delayMs: 3000 }}
        onCancel={() => {}}
      />,
    );
    expect(html).toContain("auto-retry");
    expect(html).toContain("auto-retry__cancel");
    expect(html).toContain("chat.retry.attempt");
  });

  it("hides the cancel button once cancelled", () => {
    const html = renderToStaticMarkup(
      <AutoRetryIndicator
        view={{ attempt: 2, maxAttempts: 5, delayMs: 3000, cancelled: true }}
        onCancel={() => {}}
      />,
    );
    expect(html).toContain("auto-retry--cancelled");
    expect(html).not.toContain("auto-retry__cancel");
  });
});
