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
