import { describe, expect, it } from "vite-plus/test";

import { planFolderCorrection } from "./usageFolderCorrections";

const change = (patch: Record<string, string | null>) => ({ status: "change", patch });

describe("planFolderCorrection", () => {
  it("claims a broader or a narrower folder", () => {
    expect(planFolderCorrection({}, "/me/mod/plugin", "/me/mod/")).toEqual(
      change({ "/me/mod": "/me/mod" }),
    );
    expect(planFolderCorrection({}, "/me/shop", " /me/shop/api ")).toEqual(
      change({ "/me/shop/api": "/me/shop/api" }),
    );
    expect(planFolderCorrection({}, "C:\\code\\shop", "C:\\code")).toEqual(
      change({ "C:\\code": "C:\\code" }),
    );
    expect(planFolderCorrection({}, "/me", "/")).toEqual(change({ "/": "/" }));
  });

  it("moves a row to an unrelated folder", () => {
    expect(planFolderCorrection({}, "/me/shop-tour", "/me/shop")).toEqual(
      change({ "/me/shop-tour": "/me/shop" }),
    );
  });

  it("replaces an earlier correction of the same row", () => {
    expect(planFolderCorrection({ "/me/mod": "/me/mod" }, "/me/mod", "/me/mod/plugin")).toEqual(
      change({ "/me/mod": null, "/me/mod/plugin": "/me/mod/plugin" }),
    );
    expect(planFolderCorrection({ "/me/tour": "/me/shop" }, "/me/shop", "/me/store")).toEqual(
      change({ "/me/tour": "/me/store", "/me/shop": "/me/store" }),
    );
    expect(planFolderCorrection({ "/me/tour": "/me/shop" }, "/me/shop", "/me/tour")).toEqual(
      change({ "/me/tour": null, "/me/shop": "/me/tour" }),
    );
  });

  it("asks to remove a claimed folder before moving it", () => {
    expect(planFolderCorrection({ "/me/mod": "/me/mod" }, "/me/mod", "/me/shop")).toEqual({
      status: "invalid",
      reason: "removeFirst",
    });
  });

  it("needs a full path", () => {
    for (const typed of ["", "shop", "~/shop", "/me/../shop"]) {
      expect(planFolderCorrection({}, "/me/shop", typed)).toEqual({
        status: "invalid",
        reason: "notAbsolute",
      });
    }
    expect(planFolderCorrection({}, "/me/shop", "/me/shop/")).toEqual({ status: "unchanged" });
  });
});
