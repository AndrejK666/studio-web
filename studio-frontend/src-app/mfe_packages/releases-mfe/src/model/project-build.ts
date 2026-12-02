/* How a project builds (ADR-0054 §7), as Releases' Build setup edits it:
 * on gears from its product description, or from the repository's own
 * Dockerfiles and Helm chart. The form's shape and the build it saves, kept
 * apart from the React for their tests. The server checks every rule again
 * (names, paths, build args, cache size) and says what it refused. */

import type { OwnBuildImage, ProjectBuild } from "../api/types";

/** Where a repository usually keeps its own build, offered to fill the form from. */
export const DEFAULT_BUILD_FILE = "deploy/glasshouse/studio/project-build.json";

/** The cache size a new cache starts with, in GiB (the server's default). */
export const DEFAULT_CACHE_GIB = "50";

/** One build arg as a row of the form. */
export interface ArgRow {
  key: string;
  value: string;
}

/** What of an image the form does not show: kept as it was and saved back. */
export type KeptImageFields = Omit<OwnBuildImage, "app" | "name" | "dockerfile" | "context" | "target" | "build_args">;

/** One image as the form edits it. */
export interface ImageForm {
  app: string;
  name: string;
  dockerfile: string;
  context: string;
  target: string;
  args: ArgRow[];
  kept: KeptImageFields;
}

/** The own build as the form edits it. */
export interface BuildForm {
  images: ImageForm[];
  chart: string;
  cache: boolean;
  /** Whole GiB, as typed. */
  cacheSize: string;
  storageClass: string;
}

/** Why the form cannot be saved yet: a dictionary key and its words. */
export interface FormProblem {
  key: string;
  params?: Record<string, string | number>;
}

/** Whether the project builds from its repository's own Dockerfiles. */
export function isOwnBuild(b: ProjectBuild | null | undefined): boolean {
  return b?.kind === "own" && (b.images?.length ?? 0) > 0;
}

export function emptyImage(): ImageForm {
  return { app: "", name: "", dockerfile: "Dockerfile", context: ".", target: "", args: [], kept: {} };
}

/** `20Gi` as the form shows it: `20`; anything else as written. */
export function gibOf(size: string | null | undefined): string {
  const s = (size ?? "").trim();
  const m = /^(\d+)\s*Gi$/i.exec(s);
  return m ? m[1] : s;
}

function imageForm(i: OwnBuildImage): ImageForm {
  const { app, name, dockerfile, context, target, build_args, ...kept } = i;
  return {
    app: app ?? "",
    name: name ?? "",
    dockerfile: dockerfile ?? "",
    context: context ?? ".",
    target: target ?? "",
    args: Object.entries(build_args ?? {}).map(([key, value]) => ({ key, value: String(value) })),
    kept,
  };
}

/** The form for a build: its own build's fields, or one empty image to start from. */
export function formOf(b: ProjectBuild | null | undefined): BuildForm {
  if (!b || b.kind !== "own" || !b.images?.length) {
    return { images: [emptyImage()], chart: "", cache: false, cacheSize: DEFAULT_CACHE_GIB, storageClass: "" };
  }
  return {
    images: b.images.map(imageForm),
    chart: b.chart ?? "",
    cache: !!b.cache,
    cacheSize: b.cache ? gibOf(b.cache.size) || DEFAULT_CACHE_GIB : DEFAULT_CACHE_GIB,
    storageClass: b.cache?.storage_class ?? "",
  };
}

/** The build the form saves, or the first thing missing from it. What the
 *  server alone can judge (a values key, an image name, a Dockerfile stage)
 *  it refuses with its own words. */
export function buildOf(form: BuildForm): { build: ProjectBuild; problem: null } | { build: null; problem: FormProblem } {
  if (form.images.length === 0) return { build: null, problem: { key: "build_setup_need_image" } };
  const images: OwnBuildImage[] = [];
  for (const [n, i] of form.images.entries()) {
    const at = { image: n + 1 };
    if (!i.app.trim()) return { build: null, problem: { key: "build_setup_need_app", params: at } };
    if (!i.name.trim()) return { build: null, problem: { key: "build_setup_need_name", params: at } };
    if (!i.dockerfile.trim()) return { build: null, problem: { key: "build_setup_need_dockerfile", params: at } };
    const args: Record<string, string> = {};
    for (const row of i.args) {
      const key = row.key.trim();
      if (!key && !row.value.trim()) continue;
      if (!key) return { build: null, problem: { key: "build_setup_arg_no_name", params: at } };
      if (key in args) return { build: null, problem: { key: "build_setup_arg_twice", params: { ...at, arg: key } } };
      args[key] = row.value;
    }
    images.push({
      ...i.kept,
      app: i.app.trim(),
      name: i.name.trim(),
      dockerfile: i.dockerfile.trim(),
      context: i.context.trim() || ".",
      build_args: args,
      target: i.target.trim() || null,
    });
  }
  const chart = form.chart.trim();
  if (!chart) return { build: null, problem: { key: "build_setup_need_chart" } };
  let cache: ProjectBuild["cache"] = null;
  if (form.cache) {
    const gib = form.cacheSize.trim();
    if (!/^\d+$/.test(gib)) return { build: null, problem: { key: "build_setup_cache_size_bad" } };
    cache = { size: `${Number(gib)}Gi`, storage_class: form.storageClass.trim() || null };
  }
  return { build: { kind: "own", images, chart, cache }, problem: null };
}
