import type { ContributorRole, ResearchProgress } from "../../contracts/researchProgress";
import { usePreferences } from "../../contexts/PreferencesContext";
import { ResearchProgressLine } from "./ResearchProgressLine";
import "./researchTeamProgress.css";

const names: Record<ContributorRole, [string, string]> = {
  principal: ["主助手", "Lead assistant"],
  engineer: ["代码助手", "Coding assistant"],
  experimentalist: ["实验助手", "Experiment assistant"],
  librarian: ["文献助手", "Literature assistant"],
  writer: ["写作助手", "Writing assistant"],
  auditor: ["核查助手", "Reviewer"],
  expert: ["专业助手", "Specialist"],
};
const areas = {
  data: ["数据", "Data"],
  methods: ["方法", "Methods"],
  sources: ["出处", "Sources"],
};

export function ResearchTeamProgress({ progress }: { progress: ResearchProgress }) {
  const { language } = usePreferences();
  const en = language !== "zh-CN";
  const index = en ? 1 : 0;
  const review = progress.review;
  const label = review?.target === "file" ? (en ? "Submitted file" : "交回的文件") : (en ? "Reply text" : "答复文字");
  if (!review && !progress.contributors.length) return null;
  return <div className="research-team-progress">
    <ResearchProgressLine
      key={JSON.stringify([progress.workId, progress.revision, review?.version])}
      en={en}
      people={progress.contributors.map(x => ({ label: names[x.role][index], state: x.state }))}
      review={review && {
        label,
        version: review.versionKnown ? review.version : undefined,
        state: review.state,
        producer: review.versionKnown && review.producer ? names[review.producer][index] : undefined,
        scopes: review.scopes.map(x => ({
          label: areas[x.scope][index], state: x.state, source: x.scope === "sources",
          reviewer: x.state === "pass" || x.state === "revise" ? (en ? "Independent reviewer" : "独立复核助手") : undefined,
        })),
      }}
    />
  </div>;
}
