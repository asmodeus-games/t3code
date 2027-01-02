import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { readBrowserClientSettings } from "../../clientPersistenceStorage";
import { updateClientSettings } from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { ProviderLimits } from "./ThreadDetailsProviderLimits";
import { TokenTotals } from "./ThreadDetailsTokens";

function provider(id: string, displayName: string, used: number): ServerProvider {
  const checkedAt = "2026-01-01T00:00:00.000Z";
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(id),
    displayName,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [
        {
          id: "session",
          kind: "session",
          label: "Session",
          usedPercent: used,
          windowDurationMins: 300,
        },
        { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: used + 10 },
      ],
    },
  };
}

const card = (
  <RegistryContext.Provider value={appAtomRegistry}>
    <TokenTotals totals={{ inputTokens: 5_000, cachedInputTokens: 3_000, outputTokens: 400 }} />
    <ProviderLimits
      environmentId={EnvironmentId.make("environment")}
      providers={[provider("claudeAgent", "Claude", 20), provider("antigravity", "Gemini", 40)]}
      sources={[]}
    />
  </RegistryContext.Provider>
);

function renderCard() {
  updateClientSettings({
    threadDetailsCollapsed: {},
    threadDetailsHiddenLimits: [],
    usageLimitsShowUsed: false,
  });
  return render(card);
}

it("opens a provider's 5-hour and weekly limits and remembers it", async () => {
  await using screen = await renderCard();
  const claude = page.getByRole("button", { name: /^Claude/ });
  await expect.element(claude).toHaveAttribute("aria-expanded", "false");
  await expect.element(claude).toHaveTextContent("Claude5h 80%Weekly 70%Left");

  await claude.click();
  await expect.element(page.getByRole("link", { name: /^5h: 80% left/ })).toBeVisible();
  await expect.element(page.getByRole("link", { name: /^Weekly: 70% left/ })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /^Gemini/ }))
    .toHaveAttribute("aria-expanded", "false");
  await vi.waitFor(() =>
    expect(readBrowserClientSettings()?.threadDetailsCollapsed).toEqual({
      "limits:claudeAgent": false,
    }),
  );

  await screen.unmount();
  await using _again = await render(card);
  await expect.element(claude).toHaveAttribute("aria-expanded", "true");
});

it("hides a provider and brings it back", async () => {
  await using _screen = await renderCard();
  const gemini = page.getByRole("button", { name: /^Gemini/ });
  await expect.element(gemini).toBeVisible();

  const choose = page.getByRole("button", { name: "Choose providers" });
  await choose.click();
  const choice = page.getByRole("menuitemcheckbox", { name: "Gemini" });
  await choice.click();
  await expect.element(gemini).not.toBeInTheDocument();
  await vi.waitFor(() =>
    expect(readBrowserClientSettings()?.threadDetailsHiddenLimits).toEqual(["antigravity"]),
  );

  await choice.click();
  await expect.element(page.getByText("Gemini", { exact: true }).first()).toBeInTheDocument();
  await vi.waitFor(() =>
    expect(readBrowserClientSettings()?.threadDetailsHiddenLimits).toEqual([]),
  );
});

it("folds the token numbers and keeps the total", async () => {
  await using _screen = await renderCard();
  const tokens = page.getByRole("button", { name: /^Tokens/ });
  await expect.element(page.getByText("Cached input")).toBeVisible();
  await tokens.click();
  await expect.element(page.getByText("Cached input")).not.toBeInTheDocument();
  await expect.element(tokens).toHaveTextContent("Tokens5.40K");
});

it("can refresh again after a refresh that got no answer", async () => {
  await using _screen = await renderCard();
  // No server is connected here, so the request fails.
  const refresh = page.getByRole("button", { name: "Refresh limits" });
  await refresh.click();
  await expect.element(refresh).toBeEnabled();
  await expect.element(refresh).toHaveAttribute("aria-busy", "false");
  await expect.element(page.getByRole("button", { name: /^Claude/ })).toBeVisible();
});
