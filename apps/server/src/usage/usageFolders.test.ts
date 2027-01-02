import { describe, expect, it } from "vite-plus/test";

import { makeUsageFolderResolver } from "./usageFolders.ts";

describe("makeUsageFolderResolver", () => {
  const {
    folderOf: resolve,
    isHolder,
    mainFolder,
  } = makeUsageFolderResolver(
    [
      {
        workspaceRoot: "/home/me",
        trackedFolders: ["/home/me/shop", "/home/me/Projects/clock", "/home/me/mod/plugin"],
      },
      { workspaceRoot: "/srv/site/", trackedFolders: [] },
    ],
    "/tmp",
  );

  it.each([
    ["a folder inside a repository", "/home/me/shop/web/src", "/home/me/shop"],
    ["a nested repository", "/home/me/Projects/clock", "/home/me/Projects/clock"],
    ["a worktree inside a repository", "/home/me/shop/.claude/worktrees/a/web", "/home/me/shop"],
    [
      "a plain folder next to repositories",
      "/home/me/Projects/family/app",
      "/home/me/Projects/family",
    ],
    ["a similar name", "/home/me/shop-old/web", "/home/me/shop-old"],
    ["a plain folder in the project", "/home/me/notes/2026", "/home/me/notes"],
    ["a folder that holds a repository", "/home/me/mod", "/home/me/mod"],
    ["its other folders", "/home/me/mod/movie/act", "/home/me/mod/movie"],
    ["the project itself", "/home/me", "/home/me"],
    ["a project without repositories inside", "/srv/site/public/css", "/srv/site"],
    ["temporary folders", "/tmp/title-abc", "/tmp"],
    ["a folder outside every project", "/opt/tool", "/opt/tool"],
  ])("counts %s", (_name, cwd, folder) => {
    expect(resolve(cwd)).toBe(folder);
  });

  it("reads Windows paths", () => {
    const { folderOf: windows } = makeUsageFolderResolver(
      [{ workspaceRoot: "C:\\code", trackedFolders: ["C:\\code\\shop"] }],
      "C:\\Temp",
    );
    expect(windows("C:\\code\\shop\\web")).toBe("C:\\code\\shop");
    expect(windows("C:\\code\\notes\\a")).toBe("C:\\code\\notes");
  });

  it("lets corrections win over the detected folder", () => {
    const { folderOf: corrected } = makeUsageFolderResolver(
      [{ workspaceRoot: "/home/me", trackedFolders: ["/home/me/shop", "/home/me/mod/plugin"] }],
      "/tmp",
      {
        "/home/me/mod/": "/home/me/mod",
        "/home/me/shop/api": "/home/me/shop/api",
        "/home/me/shop-tour": "/home/me/shop",
      },
    );
    // Broader: the repository inside now counts for the folder around it.
    expect(corrected("/home/me/mod/plugin/src")).toBe("/home/me/mod");
    expect(corrected("/home/me/mod/movie")).toBe("/home/me/mod");
    // Narrower: only that part leaves the repository.
    expect(corrected("/home/me/shop/api/src")).toBe("/home/me/shop/api");
    expect(corrected("/home/me/shop/web")).toBe("/home/me/shop");
    // Another folder altogether.
    expect(corrected("/home/me/shop-tour/web")).toBe("/home/me/shop");
    expect(corrected("/home/me/shop-old")).toBe("/home/me/shop-old");
  });

  it("finds where a session in a holding project did most of its work", () => {
    expect(["/home/me", "/home/me/mod", "/srv/site", "/home/me/shop"].filter(isHolder)).toEqual([
      "/home/me",
    ]);
    expect(
      mainFolder([
        ["/home/me", 900],
        ["/tmp/scratch", 800],
        ["/home/me/Projects/clock", 50],
        ["/home/me/shop/web", 30],
        ["/home/me/shop/api", 30],
      ]),
    ).toBe("/home/me/shop");
    expect(
      mainFolder([
        ["/home/me", 900],
        ["/tmp/scratch", 800],
      ]),
    ).toBeUndefined();
  });

  it("leaves usage in a holding project someone chose in a correction", () => {
    const projects = [{ workspaceRoot: "/home/me", trackedFolders: ["/home/me/shop"] }];
    const chosen = makeUsageFolderResolver(projects, "/tmp", { "/home/me/notes": "/home/me" });
    expect(chosen.isHolder("/home/me")).toBe(false);
  });
});
