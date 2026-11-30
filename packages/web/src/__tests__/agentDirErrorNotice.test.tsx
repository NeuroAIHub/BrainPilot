import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { AgentDirErrorNotice, agentDirDiagnostics } from "../components/chat/AgentDirErrorNotice";
import { translate } from "../i18n/translate";
import type { Locale } from "../i18n/types";

const info = {
  path: "/tmp/bp-data/.runtime/pi-agent",
  reason: "EACCES: permission denied",
  detail: "BrainPilot cannot write its Pi agent config directory: /tmp/bp-data/.runtime/pi-agent (EACCES: permission denied)",
};

function renderNotice(locale: Locale, copy = vi.fn(async (_text: string) => ({ ok: true as const }))) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <AgentDirErrorNotice
        info={info}
        t={(key, vars) => translate(locale, key, vars)}
        copy={copy}
      />,
    );
  });
  return { renderer, copy, output: JSON.stringify(renderer.toJSON()) };
}

describe("agent dir error notice", () => {
  it("explains the permission problem and the concrete fix in Chinese", () => {
    const { renderer, output } = renderNotice("zh-CN");
    expect(output).toContain("/tmp/bp-data/.runtime/pi-agent");
    expect(output).toContain("无法写入配置目录");
    expect(output).toContain("检查目录权限或更换数据目录");
    expect(output).toContain("复制诊断");
    expect(output).not.toContain("Internal Server Error");
    act(() => renderer.unmount());
  });

  it("is localized in English", () => {
    const { renderer, output } = renderNotice("en-US");
    expect(output).toContain("Cannot write to the config directory");
    expect(output).toContain("Check the folder permissions or use another data directory");
    expect(output).toContain("Copy diagnostics");
    expect(output).not.toContain("Internal Server Error");
    act(() => renderer.unmount());
  });

  it("copies a key-free, actionable diagnostic payload", async () => {
    const copy = vi.fn(async (_text: string) => ({ ok: true as const }));
    const { renderer } = renderNotice("zh-CN", copy);

    await act(async () => {
      await renderer.root
        .findByProps({ "data-testid": "agent-dir-copy" })
        .props.onClick();
    });

    expect(copy).toHaveBeenCalledTimes(1);
    const payload = copy.mock.calls[0]![0] as string;
    expect(payload).toContain("PI_AGENT_DIR_NOT_WRITABLE");
    expect(payload).toContain("/tmp/bp-data/.runtime/pi-agent");
    expect(payload).toContain("EACCES: permission denied");
    expect(JSON.stringify(renderer.toJSON())).toContain("已复制");
    act(() => renderer.unmount());
  });

  it("builds diagnostics from path, reason, and code", () => {
    expect(agentDirDiagnostics(info)).toContain("PI_AGENT_DIR_NOT_WRITABLE");
    expect(agentDirDiagnostics(info)).toContain(info.path);
    expect(agentDirDiagnostics(info)).toContain(info.reason);
  });
});
