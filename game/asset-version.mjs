/** Resolve a frozen local asset. Plain offline packs and custom origins keep their own URLs. */
export function assetURL(input) {
  const versions = globalThis.__qingxiAssetVersions;
  if (!versions || !globalThis.location) return input;
  let url, path;
  try {
    url = new URL(input, globalThis.location.href);
    if (url.origin !== globalThis.location.origin || !['http:', 'https:'].includes(url.protocol)) return input;
    path = decodeURIComponent(url.pathname);
  } catch { return input; }
  const digest = versions[path];
  if (!digest || url.searchParams.get('v') === digest) return input;
  url.searchParams.set('v',digest);
  if (input instanceof URL) return url;
  return typeof input === 'string' && input.startsWith('/') && !input.startsWith('//')
    ? `${url.pathname}${url.search}${url.hash}` : url.href;
}
