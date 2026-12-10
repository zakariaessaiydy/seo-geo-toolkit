---
name: seo-geo
description: Audit and improve a website for Google search (SEO) and AI answers (GEO, generative engine optimization) with the free seo-geo-toolkit. Use when the user asks to audit SEO, improve ranking, get indexed, appear in ChatGPT/Perplexity/AI Overviews answers, fix Search Console problems, add structured data (JSON-LD), robots.txt or llms.txt, find thin or duplicate pages, or plan content that ranks.
---

# SEO and GEO for any site

The toolkit is https://github.com/zakariaessaiydy/seo-geo-toolkit (TypeScript, Node 22+, free).
It scores a site out of 100 on 47 checks in 6 categories and says which pages fail and why.
Its GUIDE.md is the user's manual; this skill is how to work with it.

## 1. Find or install the toolkit

Look for a `seo-geo-toolkit` folder next to the project or in the user's home. If there is none,
ask before cloning it next to the project:

```bash
git clone https://github.com/zakariaessaiydy/seo-geo-toolkit.git ../seo-geo-toolkit
cd ../seo-geo-toolkit && npm ci
```

All commands below run inside the toolkit folder.

## 2. Pick the mode

- **Build folder** (static site the project builds: Astro `dist`, Next.js export `out`, Hugo
  `public`, Eleventy `_site`): every page is read. Build the site first.
  `npm run audit -- --config <site>/seo-geo.config.json --dist <site>/dist`
- **Live** (any site, WordPress included, or when there is no build): pages sampled from the
  sitemap, links checked over HTTP. `npm run audit -- --url https://the-site.com`

If the site has no `seo-geo.config.json`, create one at the site's root from
`seo-geo.config.example.json`: siteUrl, siteName, a one-sentence description, the hubs (main
section pages), one regex per page template, the About and privacy paths, and `disclosure` (a
regex the footer must match) only if the site earns from affiliate links or ads. Ask the user for
what you cannot read from the code.

## 3. Fix in order

1. Read every FAIL and WARN. Fix `critical`, then `high`, then the rest. Each check prints its
   evidence, the first affected pages and a generic fix. The full list is in
   [references/checks.md](references/checks.md).
2. Fix the cause in the template, layout or data that generates the pages, never page by page
   when the pages are generated.
3. Re-run the audit after each change and check the score and the affected count moved.
4. N/A is not a failure: it means no data (Search Console, PageSpeed). Tell the user how to
   connect them (GUIDE.md step 6) instead of guessing those results.

Do not chase 100 by gaming a check (stuffing words, hiding text, fake dates, fake authors,
markup that says something the page does not). The checks measure signals of real quality;
satisfy them with real content. If a check does not apply, add it to `skipChecks` and say why.

## 4. Beyond the checks: content

A clean audit removes blockers; it does not make pages worth ranking. When the user wants more
traffic or Google is not indexing pages, follow [references/content-playbook.md](references/content-playbook.md):
measure which template is thin and repetitive, index only pages with enough data, add facts that
belong to each page, make list pages into summaries, and write text that changes with the facts.
For descriptions of real things (places, products, people), follow
[references/sourced-descriptions.md](references/sourced-descriptions.md): from sources only, in
your own words, never invented.

GEO, the short list: AI crawlers allowed in robots.txt (and at the CDN), one question per
section heading with the answer in the first sentence, facts in lists and tables, a visible and
machine-readable date, the source of every number, an About page, Organization JSON-LD with
`sameAs`, an llms.txt. Templates: `templates/robots.txt`, `templates/llms.txt`,
`templates/jsonld.md` in the toolkit.

## 5. Rules

- Ask before adding a dependency to the user's site, and before changing what is indexed
  (noindex, sitemap filters, redirects): those are hard to undo once Google has seen them.
- Never put API keys or the Search Console JSON key in the site's code or in a commit; they go
  in environment variables or GitHub secrets.
- Report results as measured: the score before and after, what still fails. Search results take
  weeks to move; do not promise rankings.
- Crawl politely: live mode already paces itself. Do not raise `maxPages` into the thousands on
  shared hosting without asking.

## 6. Automate

For a site on GitHub, offer the weekly workflow (GUIDE.md step 8): copy
`templates/seo-audit.yml` to the site's `.github/workflows/`. It records the score, keeps one
issue per failing check with an AI explanation (GitHub Models, free) and a pinned dashboard.
