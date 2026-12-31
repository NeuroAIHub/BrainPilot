import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KnowledgeBasePanel } from "../components/settings/KnowledgeBasePanel";

const kb = vi.hoisted(() => ({
  getApiConfig: vi.fn(), saveApiConfig: vi.fn(), build: vi.fn(),
  inventory: async () => ({ inventory: null }), status: async () => ({ active: false }),
  eventsUrl: () => "/synthetic/events",
}));
vi.mock("../utils/api", () => ({ api: { kb } }));
vi.mock("../config", () => ({ runtimeConfig: {} }));
vi.mock("../i18n/useT", () => ({ useT: () => (key: string) => key }));

let panel: ReactTestRenderer;
beforeEach(async () => {
  vi.stubGlobal("window", { setInterval, clearInterval });
  vi.stubGlobal("EventSource", class { close() {} });
  kb.getApiConfig.mockResolvedValueOnce({
    ocrPreset: " OpenAI ", ocrBaseUrl: "https://old.invalid", ocrModel: "old-model",
    ocrPrompt: "old-prompt", hasOcrApiKey: true, ocrApiKeyPreview: "...old",
  });
  await act(async () => { panel = create(<KnowledgeBasePanel />); });
});
afterEach(() => {
  act(() => panel.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const start = () => panel.root.findAllByType("button").find(b => b.children.includes("settings.kb.start"))!;

it("requires a fresh provider and a successful key save before replacing a retired OCR preset", async () => {
  const select = panel.root.findByType("select");
  expect(select.props.value).toBe("");
  expect(select.findAllByType("option").map(o => o.props.value)).not.toContain("openai");
  expect(JSON.stringify(panel.toJSON())).toContain("settings.kb.ocrPreset.reselect");
  expect(JSON.stringify(panel.toJSON())).not.toContain("...old");
  expect(start().props.disabled).toBe(true);
  act(() => select.props.onChange({ target: { value: "siliconflow" } }));
  expect(kb.saveApiConfig).not.toHaveBeenCalled();
  const input = panel.root.findByProps({ placeholder: "sk-..." });
  const event = { target: { value: "synthetic-key" } };
  act(() => input.props.onChange(event));
  expect(start().props.disabled).toBe(true);
  kb.saveApiConfig.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true });
  await act(async () => input.props.onBlur(event));
  expect(start().props.disabled).toBe(true);
  kb.getApiConfig.mockResolvedValueOnce({ ocrApiKeyPreview: "...new" });
  await act(async () => input.props.onBlur(event));
  expect(kb.saveApiConfig).toHaveBeenLastCalledWith({
    ocrPreset: "siliconflow", ocrBaseUrl: "https://api.siliconflow.cn/v1",
    ocrModel: "deepseek-ai/DeepSeek-OCR", ocrPrompt: undefined, ocrApiKey: "synthetic-key",
  });
  expect(start().props.disabled).toBe(false);
});

it("allows skipping OCR without rewriting the retired configuration or sending any OCR fields", async () => {
  const stage = panel.root.findByProps({ className: "kb-stages" }).findByProps({ children: "settings.kb.stage.ocr" }).parent!;
  act(() => stage.findByType("input").props.onChange({ target: { checked: false } }));
  expect(start().props.disabled).toBe(false);
  kb.build.mockResolvedValueOnce({ ok: true });
  await act(async () => start().props.onClick());
  expect(JSON.parse(JSON.stringify(kb.build.mock.calls[0][0]))).toEqual({ skip: ["ocr"] });
  expect(kb.saveApiConfig).not.toHaveBeenCalled();
});
