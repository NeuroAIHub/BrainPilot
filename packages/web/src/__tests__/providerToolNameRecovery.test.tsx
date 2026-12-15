import { act, create } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { SystemMessageBubble } from "../components/chat/SystemMessageBubble";
import { classifyProviderFailure } from "../contexts/errorRecovery";
import type { SystemMessageView } from "../contracts/backend";
import { translate } from "../i18n/translate";

const language = vi.hoisted(() => ({ current: "zh-CN" as "zh-CN" | "en-US" }));
vi.mock("../contexts/PreferencesContext", () => ({
  usePreferences: () => ({ language: language.current }),
}));

const reason = "The request parameter tools[0].***.name is invalid or missing.";
const payload = (message = reason, code: string | number = "400002") => ({
  type: "invalid_request_error", code, message,
});
const terminal: SystemMessageView = {
  level: "error", agent: "principal", terminal: true, recoverable: false,
  message: "⚠️ BrainPilot 遇到错误: 请求被拒绝（400）",
};
const prompt = "Compare the two synthetic ERP conditions.";

describe("provider tool-name recovery", () => {
  const cases: [string, Partial<SystemMessageView>][] = [
    ["flat diagnostic", { details: "400: " + JSON.stringify(payload()), hint: reason }],
    ["nested diagnostic", { code: "RUN_ERROR", details: "400 " + JSON.stringify({ error: payload() }) }],
    ["unmasked function", { details: "400 tools[3].function.name is invalid", recoverable: true }],
    ["hint only", { hint: reason }],
    ["structured code", { message: "Provider failure", code: "400002", details: "tools[1].name is required" }],
    ["quoted JSON code", { message: "Provider failure", details: JSON.stringify({ error: payload() }) }],
    ["numeric JSON code", { message: "Provider failure", details: JSON.stringify(payload(reason, 400002)) }],
  ];
  for (const locale of ["zh-CN", "en-US"] as const) {
    it.each(cases)(locale + " — %s only changes model on request", (_, fields) => {
      language.current = locale;
      const view = { ...terminal, ...fields };
      expect(classifyProviderFailure(view)).toBe("toolName");
      const change = vi.fn();
      const retry = vi.fn();
      const tree = create(
        <SystemMessageBubble view={view} failedPrompt={prompt} onChangeModel={change} onRetry={retry} />,
      );
      const title = tree.root.findByProps({ className: "system-message__text" }).children.join("");
      expect(title).toBe(translate(locale, "chat.errorRecovery.toolName"));
      expect(title).not.toContain("chat.errorRecovery.");
      expect(tree.root.findAllByProps({ className: "system-message__hint" })).toHaveLength(0);
      const details = tree.root.findByType("details");
      expect(details.props.open).toBeFalsy();
      if (view.details) expect(details.findByType("pre").children.join("")).toBe(view.details);
      const actions = tree.root.findAllByType("button");
      expect(actions).toHaveLength(1);
      expect(actions[0]!.findByType("span").children.join("")).toBe(translate(locale, "chat.errorRecovery.changeModel"));
      expect(change).not.toHaveBeenCalled();
      act(() => actions[0]!.props.onClick());
      expect(change).toHaveBeenCalledTimes(1);
      expect(change).toHaveBeenCalledWith(prompt);
      expect(retry).not.toHaveBeenCalled();
      tree.unmount();
    });
  }

  it.each([
    ["invalid field", "unknown"],
    ["tools[0].function.parameters is invalid", "unknown"],
    ["tools[0].function.name.description is missing", "unknown"],
    ["401 invalid API key. " + reason, "auth"],
    ["402 insufficient balance. " + reason, "balance"],
  ])("does not override %s", (error, category) => {
    const view = { ...terminal, code: "400002", details: JSON.stringify(payload(error)) };
    expect(classifyProviderFailure(view)).toBe(category);
  });
});
