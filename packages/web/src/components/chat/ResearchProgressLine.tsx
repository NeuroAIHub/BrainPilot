import { AlertTriangle, Ban, Check, Circle, CircleDashed, Clock, RefreshCw, X, Users, ChevronDown } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

type PersonState = 'working' | 'returned' | 'partial' | 'blocked' | 'cancelled';
type ScopeState = 'pending' | 'pass' | 'revise' | 'blocked';
type ReviewState = 'draft' | 'checking' | 'reviewed' | 'revise' | 'blocked' | 'changed';
type Copy = [en: string, zh: string];

const PERSON_COPY: Record<PersonState, Copy> = {
  working: ['Working', '处理中'],
  returned: ['Returned', '已交回'],
  partial: ['Partial results', '部分交回'],
  blocked: ['Unavailable', '受阻'],
  cancelled: ['Cancelled', '已取消'],
};
const PERSON_ICON: Record<PersonState, LucideIcon> = {
  working: Clock, returned: Check, partial: CircleDashed, blocked: Ban, cancelled: X,
};
const SCOPE_COPY: Record<ScopeState, Copy> = {
  pending: ['Pending', '待核'],
  pass: ['Checked', '已核对'],
  revise: ['Needs revision', '需修改'],
  blocked: ['Blocked', '受阻'],
};
const SCOPE_ICON: Record<ScopeState, LucideIcon> = {
  pending: Circle, pass: Check, revise: AlertTriangle, blocked: Ban,
};
const REVIEW_COPY: Record<Exclude<ReviewState, 'reviewed'>, [string, string, LucideIcon]> = {
  draft: ['Draft · Pending review', '草稿 · 待核', CircleDashed],
  checking: ['Draft · Under review', '草稿 · 核对中', Clock],
  revise: ['Draft · Needs revision', '草稿 · 需修改', AlertTriangle],
  blocked: ['Draft · Review blocked', '草稿 · 复核受阻', Ban],
  changed: ['Updated draft · Recheck needed', '草稿已更新 · 待重新核对', RefreshCw],
};

type Props = {
  en: boolean;
  people: { label: string; state: PersonState }[];
  review?: {
    label: string;
    producer?: string;
    version?: string;
    state: ReviewState;
    scopes: { label: string; state: ScopeState; source: boolean; reviewer?: string }[];
  };
};

export function ResearchProgressLine({ en, people, review }: Props) {
  if (!review && !people.length) return null;
  const loc = (c: Copy) => (en ? c[0] : c[1]);
  const total = review?.scopes.length ?? 0;
  const count = review?.scopes.filter((s) => s.state === 'pass').length ?? 0;
  const reviewed = review?.state === 'reviewed' && total > 0 && count === total;
  const status = REVIEW_COPY[review && review.state !== 'reviewed' ? review.state : 'draft'];
  const StatusIcon = reviewed ? Check : !review ? Users : status[2];
  const sourceBlocked = review?.scopes.some(x => x.source && x.state === "blocked");
  const person = people.find(x => x.state === "working") ?? people[0];
  const team = person ? [person.label, loc(PERSON_COPY[person.state])].join(en ? " " : "") : "";
  const suffix = people.length > 1 ? (en ? ` · ${people.length} assignments` : ` · 共 ${people.length} 项分工`) : "";
  const stage = () => {
    if (!review) return team + suffix;
    if (reviewed) {
      if (count === 1) return en ? `Checked only · ${review.scopes[0].label}` : `仅核对了${review.scopes[0].label}`;
      return en ? `${count} areas checked` : `已核对 ${count} 项`;
    }
    if (sourceBlocked) return en ? "Draft · Sources pending" : "草稿 · 出处待核";
    return en ? status[0] : status[1];
  };
  const byline = review?.version ? (reviewed ? review.label : review.producer || review.label) : team + suffix;
  const title = review ? [stage(), byline].filter(Boolean).join(" · ") : stage();
  const versionLabel = review?.state === "changed" ? (en ? "Prior version ID" : "原版本标识") : (en ? "Version ID" : "版本标识");
  return (
    <details>
      <summary title={review?.version ? `${title} · ${versionLabel} ${review.version}` : title}>
        <ChevronDown size={13} aria-hidden="true" />
        <StatusIcon size={14} strokeWidth={2} aria-hidden="true" />
        <span aria-live="polite">{title}</span>
      </summary>
      <div className="research-team-progress__body">
        {people.length > 0 && <div>
          <strong>{en ? "Team" : "本次分工"}</strong>
          {people.map((p, i) => {
            const Icon = PERSON_ICON[p.state];
            return (
              <span key={i}>
                <Icon size={12} strokeWidth={2} aria-hidden="true" />
                {p.label} · {loc(PERSON_COPY[p.state])}
              </span>
            );
          })}
        </div>}
        {review && <div>
          <strong>{en ? "Review" : "复核范围"}</strong>
          {review.scopes.length === 0 && <span>{en ? "Pending" : "待核"}</span>}
          {review.scopes.map(s => {
            const Icon = SCOPE_ICON[s.state];
            return (
              <span key={s.label}>
                <Icon size={12} strokeWidth={2} aria-hidden="true" />
                {s.label} · {s.state === "blocked" && s.source
                  ? (en ? "External records not checked" : "尚未对照外部记录") : loc(SCOPE_COPY[s.state])}
              </span>
            );
          })}
        </div>}
        {review?.version && <div>
          <strong>{review.label}</strong>
          {review.producer && <span>{review.producer}</span>}
          <small title={review.version}>{versionLabel} {review.version.slice(0, 10)}</small>
          {review.scopes.some(x => x.reviewer) &&
            <small>{en ? "Independent review" : "由独立复核助手核对"}</small>}
        </div>}
      </div>
    </details>
  );
}
