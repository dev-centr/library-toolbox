import type { LibraryRating, RatingTier } from "~/api";

export const PACKAGEHUB_ORIGIN = "https://packagehub.dev";

const VISUAL_KINDS = new Set(["component", "gui-engine", "visual", "theme"]);

export function resolveCatalogUrl(url: string | undefined | null, baseOrigin = PACKAGEHUB_ORIGIN): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("data:")) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (trimmed.startsWith("/")) return `${baseOrigin.replace(/\/$/, "")}${trimmed}`;
  return trimmed;
}

export function isVisualKind(kind: string | undefined): boolean {
  return VISUAL_KINDS.has((kind ?? "").toLowerCase());
}

export function tierLabel(tier: RatingTier | null | undefined): string {
  if (tier === "rising") return "New & Rising";
  if (tier === "solid") return "Solid Pick";
  return "";
}

export function ratingSummaryTitle(rating: LibraryRating): string {
  const parts = (rating.axes ?? []).map((a) => `${a.label} ${a.score.toFixed(1)}`);
  const tier = tierLabel(rating.tier);
  if (tier && parts.length) return `${tier} — ${parts.join(" · ")}`;
  return tier || parts.join(" · ") || `${rating.overall.toFixed(1)} out of 5`;
}

export type ForgeKind = "github" | "gitlab" | "codeberg" | "bitbucket" | "generic";

export function detectForge(repoUrl: string, sourceUrl = ""): ForgeKind {
  const s = `${repoUrl} ${sourceUrl}`.toLowerCase();
  if (s.includes("github.com")) return "github";
  if (s.includes("gitlab.com") || s.includes("/gitlab/")) return "gitlab";
  if (s.includes("codeberg.org")) return "codeberg";
  if (s.includes("bitbucket.org")) return "bitbucket";
  return "generic";
}

export function forgeDisplayName(forge: ForgeKind): string {
  switch (forge) {
    case "github":
      return "GitHub";
    case "gitlab":
      return "GitLab";
    case "codeberg":
      return "Codeberg";
    case "bitbucket":
      return "Bitbucket";
    default:
      return "Source";
  }
}

export const SORT_OPTIONS = [
  { id: "featured", label: "Featured" },
  { id: "rating", label: "Top rated" },
  { id: "rising", label: "New & Rising" },
  { id: "solid", label: "Solid Picks" },
  { id: "recent", label: "Recently updated" },
] as const;

export function formatEcosystemName(id: string, ecosystems: { id: string; name: string }[]): string {
  return ecosystems.find((e) => e.id === id)?.name ?? id;
}
