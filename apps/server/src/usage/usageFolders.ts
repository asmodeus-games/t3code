export interface UsageProjectFolders {
  readonly workspaceRoot: string;
  /** Repositories inside the project, and folders someone added to it. */
  readonly trackedFolders: readonly string[];
}

const trimSeparator = (path: string) => (path.length > 1 ? path.replace(/[\\/]+$/, "") : path);

function contains(parent: string, path: string): boolean {
  if (path === parent) return true;
  if (!path.startsWith(parent)) return false;
  return /[\\/]$/.test(parent) || /[\\/]/.test(path[parent.length] ?? "");
}

export interface UsageFolderResolver {
  readonly folderOf: (cwd: string) => string;
  /**
   * Picks the folder a session did most of its work in, by its tokens per working directory.
   * Undefined when it never left the temporary folder and the projects that only hold others.
   */
  readonly mainFolder: (tokensByCwd: Iterable<readonly [string, number]>) => string | undefined;
  /** Whether usage in this folder belongs to wherever its session did most of its work. */
  readonly isHolder: (folder: string) => boolean;
}

/**
 * Names the folder a working directory's usage counts for: the closest repository or project above
 * it, or each folder on its own in a project that only holds others, such as a home directory.
 * A correction mapping a path to itself claims everything inside; others move exactly that folder.
 */
export function makeUsageFolderResolver(
  projects: readonly UsageProjectFolders[],
  tempDir: string,
  corrections: Readonly<Record<string, string>> = {},
): UsageFolderResolver {
  const tracked = new Set<string>();
  const known = new Set<string>();
  for (const project of projects) {
    known.add(trimSeparator(project.workspaceRoot));
    for (const folder of project.trackedFolders) {
      tracked.add(trimSeparator(folder));
      known.add(trimSeparator(folder));
    }
  }
  const byDepth = [...known].sort((a, b) => b.length - a.length);
  const holdsProjects = (dir: string) =>
    byDepth.some((folder) => folder !== dir && contains(dir, folder));
  const temp = trimSeparator(tempDir);

  const claimed: string[] = [];
  const moved = new Map<string, string>();
  for (const [key, value] of Object.entries(corrections)) {
    const from = trimSeparator(key);
    const to = trimSeparator(value);
    if (from === to) claimed.push(from);
    else moved.set(from, to);
  }
  claimed.sort((a, b) => b.length - a.length);

  const detect = (cwd: string) => {
    const base = byDepth.find((folder) => contains(folder, cwd));
    if (base === undefined) return contains(temp, cwd) ? temp : cwd;
    if (tracked.has(base)) return base;
    let dir = base;
    while (dir !== cwd && holdsProjects(dir)) {
      const next = cwd.slice(dir.length + 1).search(/[\\/]/);
      dir = next === -1 ? cwd : cwd.slice(0, dir.length + 1 + next);
    }
    return dir;
  };

  // Folders named in a correction were chosen by hand, so their usage stays.
  const chosen = new Set(Object.values(corrections).map(trimSeparator));
  const holders = new Set(
    projects
      .map((project) => trimSeparator(project.workspaceRoot))
      .filter((root) => !tracked.has(root) && !chosen.has(root) && holdsProjects(root)),
  );

  const resolved = new Map<string, string>();
  const folderOf = (cwd: string) => {
    let folder = resolved.get(cwd);
    if (folder === undefined) {
      const path = trimSeparator(cwd);
      const own = claimed.find((claim) => contains(claim, path)) ?? detect(path);
      folder = moved.get(own) ?? own;
      resolved.set(cwd, folder);
    }
    return folder;
  };

  return {
    folderOf,
    isHolder: (folder) => holders.has(folder),
    mainFolder: (tokensByCwd) => {
      const tokensByFolder = new Map<string, number>();
      let main: string | undefined;
      let most = 0;
      for (const [cwd, tokens] of tokensByCwd) {
        const folder = folderOf(cwd);
        if (folder === temp || holders.has(folder)) continue;
        tokensByFolder.set(folder, (tokensByFolder.get(folder) ?? 0) + tokens);
      }
      for (const [folder, tokens] of tokensByFolder) {
        if (tokens > most) {
          main = folder;
          most = tokens;
        }
      }
      return main;
    },
  };
}
