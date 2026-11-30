import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Merge regression guard for integrate/2026-11-30: the PromptComposer
// `useSessions()` destructuring is the union of the compaction-budget side
// (`agentDirError`, used by AgentDirErrorNotice) and the UX/plugins side
// (`sessions`, used by onboarding and the composer's session list). Resolving
// the conflict by taking either side alone type-checks in isolation but
// silently drops a field, so pin both names and their consumers here.

const sourcePath = fileURLToPath(
  new URL("../components/chat/PromptComposer.tsx", import.meta.url),
);
const source = readFileSync(sourcePath, "utf8");
const sourceFile = ts.createSourceFile(
  sourcePath,
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);

function useSessionsBindings(): string[] {
  const names: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "useSessions"
    ) {
      const declaration = node.parent;
      if (!ts.isVariableDeclaration(declaration)) {
        throw new Error("useSessions() is not bound by a variable declaration");
      }
      const pattern = declaration.name;
      if (!ts.isObjectBindingPattern(pattern)) {
        throw new Error("useSessions() is not destructured");
      }
      for (const element of pattern.elements) {
        if (!ts.isIdentifier(element.name)) {
          throw new Error("useSessions() destructuring uses a non-identifier binding");
        }
        names.push(element.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return names;
}

describe("PromptComposer useSessions union", () => {
  it("binds both sessions and agentDirError exactly once", () => {
    const names = useSessionsBindings();
    expect(names.filter((name) => name === "sessions")).toHaveLength(1);
    expect(names.filter((name) => name === "agentDirError")).toHaveLength(1);
    // Every binding name is unique: a duplicate destructure key is a syntax
    // error, but an accidental repeated pair across two declarations is not.
    expect(new Set(names).size).toBe(names.length);
  });

  it("keeps both fields wired to their consumers", () => {
    // sessions feeds the onboarding "has a session or message" step…
    expect(source).toContain("hasSessionOrMessages: sessions.length > 0 || messages.length > 0");
    // …and agentDirError feeds the EPERM notice.
    expect(source).toContain("<AgentDirErrorNotice info={agentDirError}");
  });
});
