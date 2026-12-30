export type FolderCorrections = Readonly<Record<string, string>>;

export type FolderCorrectionPlan =
  | { readonly status: "unchanged" }
  | { readonly status: "invalid"; readonly reason: "notAbsolute" | "removeFirst" }
  /** `null` removes an entry. */
  | { readonly status: "change"; readonly patch: Readonly<Record<string, string | null>> };

const trimSeparator = (path: string) => (path.length > 1 ? path.replace(/[\\/]+$/, "") : path);

function isInside(parent: string, path: string) {
  return (
    path.startsWith(/[\\/]$/.test(parent) ? parent : `${parent}/`) || path.startsWith(`${parent}\\`)
  );
}

/** Works out which corrections to store when someone changes the path of one usage row. */
export function planFolderCorrection(
  corrections: FolderCorrections,
  folder: string,
  typed: string,
): FolderCorrectionPlan {
  const path = trimSeparator(typed.trim());
  if (path === folder) return { status: "unchanged" };
  if (!/^(?:[\\/]|[a-z]:[\\/])/i.test(path) || /(?:^|[\\/])\.{1,2}(?:[\\/]|$)/.test(path)) {
    return { status: "invalid", reason: "notAbsolute" };
  }
  const patch: Record<string, string | null> = {};
  const movedHere = Object.entries(corrections).filter(
    ([from, to]) => to === folder && from !== folder,
  );
  const claimed = corrections[folder] === folder;
  if (isInside(folder, path)) {
    // Narrower: only the usage inside the typed folder leaves this row.
    if (claimed) patch[folder] = null;
    patch[path] = path;
  } else if (isInside(path, folder)) {
    if (claimed) patch[folder] = null;
    for (const [from] of movedHere) patch[from] = path;
    patch[path] = path;
  } else {
    // One entry per path: a row that claims its folder cannot move elsewhere as well.
    if (claimed) return { status: "invalid", reason: "removeFirst" };
    for (const [from] of movedHere) patch[from] = path === from ? null : path;
    patch[folder] = path;
  }
  return { status: "change", patch };
}
