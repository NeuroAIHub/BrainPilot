import {
  BookOpen,
  Database,
  Eye,
  LayoutDashboard,
  Package,
  Plug,
  Sparkles,
  Terminal,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { PluginCapabilityTag } from "./pluginCatalog";

/** One icon vocabulary shared by the card, the detail dialog and the filters. */
export function pluginKindIcon(kind: string): LucideIcon {
  if (kind === "skill-pack") return Sparkles;
  if (kind === "knowledge-base") return Database;
  if (kind === "literature-provider") return BookOpen;
  if (kind === "ui-panel") return LayoutDashboard;
  if (kind === "workflow") return Workflow;
  if (kind === "previewer") return Eye;
  return Package;
}

export function pluginCapabilityIcon(capability: PluginCapabilityTag): LucideIcon {
  if (capability === "skills") return Sparkles;
  if (capability === "mcp") return Plug;
  if (capability === "hooks") return Zap;
  if (capability === "runtime-tools") return Terminal;
  return Eye;
}
