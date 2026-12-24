import { runtimeConfig } from "../../config";

export const path = import.meta.env.BASE_URL + "brain-lab/";
export type LabAccess = Readonly<{ local: true; events: boolean; lab: boolean }>;

// Never infer access from a login redirect or SPA fallback. Each resource
// still requires the same protected route on the hosted deployment.
export async function labAccess(signal: AbortSignal): Promise<LabAccess | null> {
  const url = path + "access.json";
  try {
    const response = await fetch(url, {
      method: "GET", mode: "same-origin", credentials: "same-origin", cache: "no-store",
      redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(7500)]),
    });
    if (response.status !== 200 || response.redirected || response.url !== location.origin + url ||
        !/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")) return null;
    const text = await response.text();
    if (text.length > 1024) return null;
    const grant: unknown = JSON.parse(text);
    if (!grant || typeof grant !== "object" || Object.keys(grant).length !== 3 ||
        !("local" in grant) || grant.local !== true ||
        !("lab" in grant) || typeof grant.lab !== "boolean" ||
        !("events" in grant) || typeof grant.events !== "boolean") return null;
    return { local: true, lab: !runtimeConfig.localMode && grant.lab, events: !runtimeConfig.localMode && grant.events };
  } catch {
    return null;
  }
}

export async function permitted(signal: AbortSignal, events = false) {
  const grant = await labAccess(signal);
  return grant !== null && (!events || grant.events);
}

export function labShell(doc: Document) {
  return !!doc.getElementById("root") && Array.from(doc.querySelectorAll('script[type="module"][src]')).some(
    el => /^\/app\/brain-lab\/assets\/index-[\w-]+\.js$/.test(el.getAttribute("src") ?? "")
  );
}

export async function mayOpenLab(signal: AbortSignal) {
  return (await labAccess(signal))?.lab === true;
}
