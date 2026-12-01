// Count the exact detail href across the active feed as well as in articles
// with the expected body. A duplicate with different text must still count.
export function canonicalPostLinks(page, apId, content) {
  const feed = page.locator("div.relative.flex-1.overflow-y-auto:visible");
  const link = `a[href="/post/${encodeURIComponent(apId)}"]`;
  return {
    all: feed.locator(link),
    withContent: feed
      .locator("article")
      .filter({ has: page.getByText(content, { exact: true }) })
      .locator(link),
  };
}

export async function canonicalPostCounts(page, apId, content) {
  const links = canonicalPostLinks(page, apId, content);
  const [total, withContent] = await Promise.all([
    links.all.count(),
    links.withContent.count(),
  ]);
  return { total, withContent };
}

// Use one saved post through the three list surfaces. The content link and
// the canonical detail link have different destinations and must coexist.
export async function qualifyPostPreviewLinks(
  page,
  origin,
  post,
  marker,
  checks,
) {
  const detail = `/post/${encodeURIComponent(post.ap_id)}`;
  const tag = `#${marker}`;
  const routes = [
    ["bookmarks", "/bookmarks"],
    ["profile", `/profile/${encodeURIComponent(post.author.ap_id)}`],
    ["search", `/search?search=${encodeURIComponent(marker)}`],
  ];
  for (const [name, path] of routes) {
    const openList = async () => {
      await page.goto(origin + path, { waitUntil: "domcontentloaded" });
      if (name === "search")
        await page.getByRole("tab", { name: /^投稿/u }).click();
    };
    await openList();
    const card = page.locator("article").filter({ hasText: tag });
    const tagLink = card.getByRole("link", { name: tag, exact: true });
    await tagLink.waitFor({ state: "visible" });
    if (await card.locator("a a, a button").count())
      throw new Error(
        `${name} preview nests an interactive element inside a link`,
      );
    const detailLink = card.getByRole("link", { name: /^投稿を開く/u });
    if ((await detailLink.getAttribute("href")) !== detail)
      throw new Error(`${name} preview links to a different post`);
    await detailLink.press("Enter");
    await page.waitForURL((url) => url.pathname === detail);
    await openList();
    await tagLink.click();
    await page.waitForURL(
      (url) =>
        url.pathname === "/search" && url.searchParams.get("search") === tag,
    );
    await openList();
    await card.getByText(marker, { exact: true }).click();
    await page.waitForURL((url) => url.pathname === detail);
    checks.push(`post-preview-${name}-detail-and-hashtag-interactions`);
  }
}
