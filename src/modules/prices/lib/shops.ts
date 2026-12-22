// The shop's short name for a watch ("Alza", "IKEA"): known Czech and
// international shops by domain, else the page's own site name, else the
// domain without "www.". Pure.

const KNOWN: [RegExp, string][] = [
  [/(^|\.)alza\.(cz|sk|de|at|hu|co\.uk)$/, "Alza"],
  [/(^|\.)mall\.(cz|sk)$/, "Mall"],
  [/(^|\.)czc\.cz$/, "CZC"],
  [/(^|\.)datart\.(cz|sk)$/, "Datart"],
  [/(^|\.)ikea\.com$/, "IKEA"],
  [/(^|\.)rohlik\.cz$/, "Rohlík"],
  [/(^|\.)kosik\.cz$/, "Košík"],
  [/(^|\.)notino\.(cz|sk|de)$/, "Notino"],
  [/(^|\.)electroworld\.cz$/, "Electro World"],
  [/(^|\.)okay\.cz$/, "OKAY"],
  [/(^|\.)tsbohemia\.cz$/, "TS Bohemia"],
  [/(^|\.)kasa\.cz$/, "Kasa"],
  [/(^|\.)lidl\.(cz|de)$/, "Lidl"],
  [/(^|\.)decathlon\.(cz|com|de)$/, "Decathlon"],
  [/(^|\.)sportisimo\.cz$/, "Sportisimo"],
  [/(^|\.)knihydobrovsky\.cz$/, "Knihy Dobrovský"],
  [/(^|\.)luxor\.cz$/, "Luxor"],
  [/(^|\.)apple\.com$/, "Apple"],
  [/(^|\.)amazon\.(com|de|co\.uk|fr|it|es|pl)$/, "Amazon"],
  [/(^|\.)ebay\.(com|de|co\.uk)$/, "eBay"],
  [/(^|\.)aliexpress\.(com|us|ru)$/, "AliExpress"],
  [/(^|\.)zalando\.(cz|de|com)$/, "Zalando"],
  [/(^|\.)about-you\.cz$|(^|\.)aboutyou\.(cz|de)$/, "About You"],
]

/** Tracking parameters that make the same page look like another one. */
const TRACKING = /^(utm_[a-z_]+|gclid|gbraid|wbraid|fbclid|msclkid|yclid|mc_[a-z]+|srsltid|_ga|_gl|igshid|ref_src)$/i

/** The link to watch: no #fragment and no tracking parameters, so one product is one watch. */
export function canonicalUrl(raw: string): string {
  try {
    const url = new URL(raw.trim())
    url.hash = ""
    for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key)
    return url.href
  } catch {
    return raw.trim()
  }
}

export function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase()
  } catch {
    return ""
  }
}

export function shopName(url: string, siteName = ""): string {
  const host = hostOf(url)
  for (const [re, name] of KNOWN) if (re.test(host)) return name
  const site = siteName.trim()
  if (site && site.length <= 40) return site
  return host
}
