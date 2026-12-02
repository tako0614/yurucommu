import assert from "node:assert/strict";

const LOCAL_SEARCH = "/api/search/actors";
const REMOTE_SEARCH = "/api/search/remote";
const TIMEOUT = 10_000;

function fixtureActor(origin, username, name) {
  return { ap_id: `${origin}/ap/users/${username}`, username, name };
}

// Runs inside the bookmark/browser fixture, which rejects external requests
// from both Chromium and the disposable Worker. The remote HTTP response is
// synthetic, so no WebFinger or federation call is needed.
export async function qualifySearchRemoteLoading(page, origin, checks) {
  const remoteOrigin = "https://search-fixture.invalid";
  const local = fixtureActor(origin, "local-search-result", "Inward result");
  const fixtures = [
    {
      control: "toggle",
      handle: "search-toggle@search-fixture.invalid",
      inward: [local],
      remote: fixtureActor(remoteOrigin, "search-toggle", "Toggle result"),
      release: Promise.withResolvers(),
    },
    {
      control: "prompt",
      handle: "search-prompt@search-fixture.invalid",
      inward: [],
      remote: fixtureActor(remoteOrigin, "search-prompt", "Prompt result"),
      release: Promise.withResolvers(),
    },
  ];
  const calls = [];
  const routeResponses = [];
  const matchesSearch = (url) =>
    url.origin === origin &&
    [LOCAL_SEARCH, REMOTE_SEARCH].includes(url.pathname);
  const handleSearch = async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const method = request.method();
    calls.push({ method, pathname, params: Object.fromEntries(searchParams) });
    const fixture = fixtures.find(
      ({ handle }) => searchParams.get("q") === handle,
    );
    if (method !== "GET" || !fixture) return route.abort("blockedbyclient");
    if (pathname === LOCAL_SEARCH)
      return route.fulfill({
        json: { actors: fixture.inward, has_more: false },
      });
    if (!(await fixture.release.promise))
      return route.abort("aborted").catch(() => {});
    return route.fulfill({ json: { actors: [fixture.remote] } });
  };
  const answerSearch = (route) => {
    const response = handleSearch(route);
    routeResponses.push(response);
    return response;
  };

  await page.getByRole("link", { name: "検索", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/search" && !url.search, {
    timeout: TIMEOUT,
  });
  const input = page.getByRole("textbox", { name: "検索", exact: true });
  const toggle = page
    .getByRole("button", { name: /^他のサーバーを探す/u })
    .and(page.locator("[aria-pressed]"));
  const prompt = page.getByRole("button", {
    name: "他のサーバーを探す",
    exact: true,
  });
  const loading = page.getByText("他のサーバーを検索中...", { exact: true });
  const result = (actor) =>
    page.getByRole("link", { name: actor.name, exact: true });
  const observedChecks = [];

  await page.route(matchesSearch, answerSearch);
  try {
    for (const [index, fixture] of fixtures.entries()) {
      const { control, handle, inward, remote, release } = fixture;
      await input.fill(handle);
      await input.press("Enter");
      if (inward.length) {
        await result(local).waitFor({ state: "visible", timeout: TIMEOUT });
      } else {
        await prompt.waitFor({ state: "visible", timeout: TIMEOUT });
      }
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
      assert.equal(
        calls.length,
        index * 2 + 1,
        "search requested remote before opt-in",
      );

      const action = control === "toggle" ? toggle : prompt;
      const request = page.waitForRequest(
        (candidate) => {
          const url = new URL(candidate.url());
          return (
            matchesSearch(url) &&
            url.pathname === REMOTE_SEARCH &&
            url.searchParams.get("q") === handle
          );
        },
        { timeout: TIMEOUT },
      );
      request.catch(() => {});
      await action.click();
      assert.equal(
        await toggle.getAttribute("aria-pressed"),
        "true",
        `${control} did not enable remote search`,
      );
      await request;
      await loading.waitFor({ state: "visible", timeout: TIMEOUT });
      assert.equal(
        await result(remote).count(),
        0,
        "remote result appeared before response release",
      );
      if (inward.length)
        assert.ok(
          await result(local).isVisible(),
          "pending lookup hid the inward result",
        );

      release.resolve(true);
      await result(remote).waitFor({ state: "visible", timeout: TIMEOUT });
      await loading.waitFor({ state: "hidden", timeout: TIMEOUT });
      if (inward.length)
        assert.ok(
          await result(local).isVisible(),
          "remote merge replaced the inward result",
        );
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
      observedChecks.push(
        `search-remote-${control}-renders-pending-and-results`,
      );
    }

    assert.deepEqual(
      calls,
      fixtures.flatMap(({ handle }) => [
        {
          method: "GET",
          pathname: LOCAL_SEARCH,
          params: { q: handle, sort: "relevance", limit: "20" },
        },
        { method: "GET", pathname: REMOTE_SEARCH, params: { q: handle } },
      ]),
    );
    checks.push(...observedChecks);
    return { calls };
  } finally {
    for (const { release } of fixtures) release.resolve(false);
    await page.unroute(matchesSearch, answerSearch);
    await Promise.allSettled(routeResponses);
  }
}
