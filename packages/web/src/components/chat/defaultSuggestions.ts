import { BookOpen, MapPin, Sparkles, Waves, type LucideIcon } from "lucide-react";

/**
 * i18n keys for the built-in example task cards shown in the empty state
 * when the backend does not return any prompt suggestions.
 */
export const DEFAULT_SUGGESTION_KEYS = [
  "chat.suggestion.1",
  "chat.suggestion.2",
  "chat.suggestion.3",
  "chat.suggestion.4",
] as const;

/**
 * One icon per built-in card, in key order: place-field comparison, theta
 * rhythm, calcium-imaging denoising, literature review. Keeping the glyphs
 * distinct lets the examples explain themselves without extra copy.
 */
export const DEFAULT_SUGGESTION_ICONS: readonly LucideIcon[] = [
  MapPin,
  Waves,
  Sparkles,
  BookOpen,
];
