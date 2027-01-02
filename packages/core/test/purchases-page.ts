/** The source of the page on YouTube that lists purchases, in the form it had in January 2027. */
export interface Bought {
  id: string;
  name: string;
  /** "Drama • 1976" */
  more: string;
  length: string;
}

export function pageOf(
  movies: readonly Bought[],
  { params = "ogUCKAQ%3D", hasMore = false }: { params?: string; hasMore?: boolean } = {},
): string {
  const items = movies.map(({ id, name, more, length }) => ({
    gridMovieRenderer: {
      videoId: id,
      title: { runs: [{ text: name }] },
      lengthText: { simpleText: length },
      metadata: { simpleText: more },
      navigationEndpoint: { watchEndpoint: { videoId: id } },
    },
  }));
  const more = hasMore ? [{ continuationItemRenderer: {} }] : [];
  const tab = {
    endpoint: { browseEndpoint: { browseId: "FEstorefront", params } },
    title: "Library",
    selected: true,
    content: { shelfRenderer: { content: { gridRenderer: { items: [...items, ...more] } } } },
  };
  const data = { contents: { tabs: [{ tabRenderer: tab }] } };
  const json = JSON.stringify(data).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
  return `<!DOCTYPE html><html><head><script>var ytcfg = {"a":1};</script></head><body><script nonce="x">var ytInitialData = ${json};</script><script nonce="x">var after = {};</script></body></html>`;
}
