# Guide: audit and improve your site for Google and AI answers

This guide takes you from zero to a weekly, automatic audit of your site, then shows what to
change on the site itself. Every tool it uses is free.

- **SEO** (search engine optimization): being found and clicked in Google and Bing.
- **GEO** (generative engine optimization): being read, trusted and cited by AI answers
  (ChatGPT search, Perplexity, Google's AI Overviews, Claude, Copilot).

The two overlap almost completely: a page that is crawlable, fast, unique, clearly structured
and backed by a known publisher does well in both. The audit checks all of it.

**Contents**

1. [Install](#1-install)
2. [Your first audit, in two minutes](#2-your-first-audit-in-two-minutes)
3. [Read the report](#3-read-the-report)
4. [Describe your site in seo-geo.config.json](#4-describe-your-site-in-seo-geoconfigjson)
5. [Fix what fails, most important first](#5-fix-what-fails-most-important-first)
6. [Add Google's own data (free)](#6-add-googles-own-data-free)
7. [Bing and IndexNow](#7-bing-and-indexnow)
8. [Run it every week on GitHub, with issues and a dashboard](#8-run-it-every-week-on-github)
9. [Beyond the checklist: content that ranks](#9-beyond-the-checklist-content-that-ranks)
10. [Use it with Claude Code](#10-use-it-with-claude-code)
11. [All the checks](#11-all-the-checks)
12. [Troubleshooting](#12-troubleshooting)

## 1. Install

You need [Node.js](https://nodejs.org) 22 or newer and [git](https://git-scm.com).

```bash
git clone https://github.com/zakariaessaiydy/seo-geo-toolkit.git
cd seo-geo-toolkit
npm ci
```

Keep this folder next to your site's folder. Nothing is installed into your site.

## 2. Your first audit, in two minutes

**Any site** (WordPress, Shopify, Wix, Webflow, a static site, anything with a URL):

```bash
npm run audit -- --url https://your-site.com
```

It reads robots.txt, llms.txt and your sitemap, fetches up to 300 pages spread over the sitemap
(a few a second, so your host is not stressed), checks the links those pages make, and prints a
score out of 100.

**A static site you build yourself** (Astro, Next.js with `output: "export"`, Hugo, Eleventy,
Jekyll, Gatsby...): build it, then audit the build folder. This reads every page, not a sample:

```bash
npm run audit -- --url https://your-site.com --dist ../my-site/dist
```

The build folder is `dist` for Astro and Vite, `out` for Next.js, `public` for Hugo, `_site` for
Eleventy and Jekyll. `--url` gives the live address, so the audit can tell your own links from
other sites'.

## 3. Read the report

```
Score: 84/100 (over 87.5 measured points)
Pages: 300 (296 indexable), read from the live site

  Technical SEO                    95%  14.3/15 pts
  Content quality                  71%  12.6/17.8 pts
  GEO / AI readability             80%  16/20 pts
  ...
FAIL [high] Pages have at least 150 words of main text: 210 of 296 indexable pages pass.
       /tag/soup (42 words)
       ...
       Fix: Add useful text (what the data means, tips, a short FAQ), or noindex the page.
```

- **PASS**: every page passes. **WARN**: at least 90% pass. **FAIL**: under 90%.
- **N/A**: there was no data (Search Console and PageSpeed until you set them up, step 6). N/A
  checks are left out of the score instead of counting as failures, which is why the score says
  "over 87.5 measured points".
- **Severity** (`critical`, `high`, `medium`, `low`) is how much the problem costs you. Fix in
  that order.
- Each failing check lists the first pages it affects and a generic fix. The categories weigh:
  technical 20, content 20, GEO 20, structured data 15, trust 15, performance 10.

Save the full report as JSON with `--out report.json`, or as Markdown with
`--summary report.md`.

## 4. Describe your site in seo-geo.config.json

The first audit used defaults. Copy the example and fill it in:

```bash
cp seo-geo.config.example.json seo-geo.config.json
```

| Field                       | What to put                                                                                                                                        | Default                        |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `siteUrl`                   | The live site's root: `https://your-site.com`                                                                                                      | required                       |
| `siteName`                  | Your brand, as written on the site                                                                                                                 | required                       |
| `description`               | One sentence on what the site is. The AI that explains failing checks reads it.                                                                    | "A website."                   |
| `hubs`                      | Your main section pages: `["/", "/blog", "/shop"]`. Always sampled and tested.                                                                     | `["/"]`                        |
| `templates`                 | One regular expression per kind of page: `["^/blog/[^/]+$", "^/product/[^/]+$"]`. PageSpeed tests one page of each.                                | `[]`                           |
| `aboutPath`, `privacyPath`  | Where those pages are, e.g. `"/qui-sommes-nous"`                                                                                                   | `/about`, `/privacy`           |
| `disclosure`                | If you earn from affiliate links or ads: words your footer must contain, as a regular expression (`"affiliate\|sponsored"`). `null` if you do not. | `null`                         |
| `skipChecks`                | Check ids to leave out (section 11), e.g. `["breadcrumbs"]`                                                                                        | `[]`                           |
| `assetFolders`              | Build mode: folders with no pages (images, scripts)                                                                                                | `_astro`, `_next`, `assets`... |
| `maxPages`, `maxLinkChecks` | Live mode: how many pages to fetch and links to check                                                                                              | 300, 300                       |
| `indexNowKey`               | Step 7                                                                                                                                             | none                           |

Then just run `npm run audit` (it reads `seo-geo.config.json`), or
`npm run audit -- --config ../my-site/seo-geo.config.json` to keep the file in your site's repo.

## 5. Fix what fails, most important first

Work through the failing checks by severity: all `critical`, then `high`. Re-run the audit after
each change. The ten problems that matter most, and where to fix them:

| Problem (check id)                                                                     | WordPress                                                                                                   | Static site / framework                                                                             |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| AI crawlers blocked (`ai-crawlers-allowed`)                                            | robots.txt from Settings > Reading or your SEO plugin; also your host or Cloudflare "Block AI bots" setting | `public/robots.txt` from [templates/robots.txt](templates/robots.txt); Cloudflare's AI bot settings |
| Broken internal links (`broken-internal-links`)                                        | Fix the link, or add a 301 with the Redirection plugin                                                      | Fix the link, or add a redirect (`_redirects` on Cloudflare/Netlify, `vercel.json` on Vercel)       |
| Pages not in the sitemap, or 404/noindex pages in it (`sitemap-*`)                     | Yoast or Rank Math sitemap settings: exclude tags, author archives, attachments                             | The sitemap plugin's filter (`@astrojs/sitemap` filter, `next-sitemap` exclude)                     |
| Missing or duplicate titles and descriptions (`title-*`, `*-description*`, `unique-*`) | The SEO plugin's title and description fields; set templates for categories and tags                        | Pass a unique title and description to the layout from each page's own data                         |
| Thin pages (`thin-content`)                                                            | Add text, merge, or set to noindex (tags with 1 post, empty categories)                                     | Add the page's own facts, or `noindex` pages without enough data (section 9)                        |
| Duplicate pages (`duplicate-content`)                                                  | Noindex tag and date archives; canonical on variants                                                        | Make templates differ by real data; canonicalize near-copies                                        |
| No JSON-LD (`jsonld-*`, `home-website-org`, `breadcrumbs`)                             | The SEO plugin does it: fill its Organization settings                                                      | Copy from [templates/jsonld.md](templates/jsonld.md) into the layout                                |
| No About or privacy page (`about-page`, `privacy-page`)                                | Create the pages, link them in the footer                                                                   | Same                                                                                                |
| No dates (`machine-readable-date`)                                                     | Show "last updated" in the theme; the SEO plugin adds `dateModified`                                        | `<time datetime="2026-12-01">` next to the content's date                                           |
| Slow pages (`lighthouse-*`, `lab-*`, `core-web-vitals`)                                | A cache plugin, image compression (WebP), fewer plugins and fonts                                           | Compress and size images, `defer` scripts, preload the main image                                   |

For GEO specifically (being quoted by AI answers), see section 9: question headings, facts in
lists and tables, a date, an llms.txt ([templates/llms.txt](templates/llms.txt)) and a named
publisher.

## 6. Add Google's own data (free)

Two groups of checks stay N/A until you connect them. Both are free.

### PageSpeed Insights: speed on mobile, lab and real visitors

1. Go to [Google Cloud console](https://console.cloud.google.com/), create a project (any name).
2. APIs & Services > Library > **PageSpeed Insights API** > Enable.
3. APIs & Services > Credentials > Create credentials > **API key**. Restrict it to the
   PageSpeed Insights API.
4. Run it (it tests the hubs and one page per template, on mobile, a few minutes):

```bash
PAGESPEED_API_KEY=your-key npm run pagespeed
npm run audit -- --pagespeed .seo-geo/pagespeed.json
```

On Windows PowerShell: `$env:PAGESPEED_API_KEY="your-key"; npm run pagespeed`.

### Search Console: indexing, clicks, canonical URLs

First, if you have not: add your site to [Google Search Console](https://search.google.com/search-console),
verify it (a DNS record is easiest), and submit your sitemap (Sitemaps > Add).

Then give the toolkit read-only access with a service account:

1. In the Google Cloud project from above: APIs & Services > Library > **Google Search Console
   API** > Enable.
2. IAM & Admin > Service accounts > Create service account (name: `seo-audit`, no role needed).
3. Open it > Keys > Add key > JSON. A `.json` file downloads. **Keep it secret, never commit it.**
4. Copy the service account's email (`seo-audit@your-project.iam.gserviceaccount.com`).
5. In Search Console > Settings > Users and permissions > Add user: paste that email,
   permission **Restricted** (read-only).
6. Run it (it reads 28 days of clicks and impressions, your sitemaps, and inspects 40 pages):

```bash
GSC_SERVICE_ACCOUNT="$(cat key.json)" npm run search-console
npm run audit -- --search-console .seo-geo/search-console.json \
  --pagespeed .seo-geo/pagespeed.json
```

On Windows PowerShell: `$env:GSC_SERVICE_ACCOUNT = Get-Content key.json -Raw; npm run search-console`.

The `gsc-indexed` check is the one to watch: the share of sampled pages Google has indexed.
"Discovered / Crawled - currently not indexed" means Google found the page and decided it is not
worth indexing yet: more links to it, and more content of its own (section 9).

## 7. Bing and IndexNow

Bing's index feeds ChatGPT search, Copilot and DuckDuckGo, so it matters more than its search
share suggests.

1. [Bing Webmaster Tools](https://www.bing.com/webmasters): sign in, **Import from Google Search
   Console** (one click: site, sitemap and verification).
2. IndexNow tells Bing (and Yandex, Seznam, Naver) the moment pages change:
   - Make a key: any 32 letters and digits, e.g. from `node -e "console.log(crypto.randomUUID().replaceAll('-',''))"`.
   - Serve it as a text file at `https://your-site.com/<key>.txt` containing only the key
     (WordPress: the IndexNow plugin does all of this for you; stop here).
   - Put it in the config as `"indexNowKey": "<key>"`, then after each deploy:

```bash
npm run indexnow                       # sends every URL of the sitemap
npm run indexnow -- --previous old.xml # sends only URLs that are new since old.xml
```

## 8. Run it every week on GitHub

If your site's code is on GitHub, the audit can run itself every Monday and keep a to-do list:

- one **GitHub issue per failing check**, with the affected pages and a plain-language
  explanation written by GitHub Models (free with the workflow's token). The issue closes by
  itself when the check passes. Close one as "not planned" to ignore that check.
- a pinned **Audit dashboard** issue: the score and Google clicks and impressions week by week,
  the categories, and the open problems.
- the history in an `audit-history` branch (`history.json`).

Setup:

1. Commit `seo-geo.config.json` at the root of your site's repository.
2. Copy [templates/seo-audit.yml](templates/seo-audit.yml) to `.github/workflows/seo-audit.yml`
   in your site's repository.
3. Optional secrets (repository Settings > Secrets and variables > Actions > New repository
   secret): `PAGESPEED_API_KEY` (step 6), `GSC_SERVICE_ACCOUNT` (paste the whole JSON key file).
4. Settings > Actions > General > Workflow permissions: **Read and write permissions**.
5. Actions > SEO and GEO audit > **Run workflow**. The run page shows the score; the issues and
   the dashboard appear in the Issues tab.

The workflow audits the live site. For a static site you can audit the build instead: uncomment
the build step in the workflow and add `--dist ../site/dist` to the audit command.

## 9. Beyond the checklist: content that ranks

A perfect score means nothing blocks you. It does not make Google want your pages. What does:
each page answers something better than the other results, with facts nobody else put together.
This is the method applied to a site of 6,000 generated pages that Google crawled but mostly
did not index. It is written as a playbook in
[skill/seo-geo/references/content-playbook.md](skill/seo-geo/references/content-playbook.md);
in short:

1. **Measure the gap.** For each kind of page: how many in the sitemap, how many words of main
   text, and how many sentences are the same on every page once numbers are removed. A template
   where most sentences repeat is the problem; fix the biggest template first.
2. **Index only pages with enough data.** Keep the weak pages for visitors, but `noindex` them and
   leave them out of the sitemap and internal links until they have enough data. Google judges the
   whole site by its average page.
3. **Give each page facts that belong to it alone**, computed from data you already have:
   distances, ranks among similar items ("the 3rd cheapest of 12"), the best option by two
   criteria at once, what a total is made of, comparisons with the nearest alternatives.
4. **Turn list pages into summaries**: the best item per group, per season, per region, plus the
   links.
5. **Write text that changes with the facts** (a cheap item and an expensive one get different
   sentences), and questions with their answers in the page, number first.
6. **Add researched descriptions only from sources**, written in your own words, each with its
   source, and none where no source exists
   ([skill/seo-geo/references/sourced-descriptions.md](skill/seo-geo/references/sourced-descriptions.md)).
7. **Check the effect** on the dashboard over the following weeks: the indexed share, impressions,
   and pages seen in Google.

GEO in one list: allow the AI crawlers; one clear question per section heading with the answer in
the first sentence under it; facts in lists and tables; a visible and machine-readable date; the
source of every number; an About page naming who runs the site; Organization markup with
`sameAs` links to your profiles; and an llms.txt. AI answers quote passages, so each section
should make sense on its own.

## 10. Use it with Claude Code

The `skill/seo-geo` folder is a [Claude Code skill](https://docs.claude.com/en/docs/claude-code/skills):
it teaches Claude this method, the checks and the playbook, so you can ask "audit my site and fix
what fails" in your site's project.

Install it for all your projects:

```bash
# macOS / Linux
mkdir -p ~/.claude/skills && cp -r skill/seo-geo ~/.claude/skills/
# Windows PowerShell
New-Item -ItemType Directory -Force "$HOME\.claude\skills"; Copy-Item -Recurse skill\seo-geo "$HOME\.claude\skills\"
```

Or for one site only: copy `skill/seo-geo` into that site's `.claude/skills/` folder and commit
it. Then, in Claude Code inside your site's folder, ask for example:

- "Run the SEO/GEO audit on this site and fix the critical and high problems."
- "Which page template is thinnest? Make a content gap report."
- "Add JSON-LD for the home page and the articles."

## 11. All the checks

Use the ids in `skipChecks`. The score weights each check inside its category.

| Check                      | Category                      | Severity | What passes                                               |
| -------------------------- | ----------------------------- | -------- | --------------------------------------------------------- |
| `title-present`            | Technical SEO                 | critical | Every indexable page has a `<title>`                      |
| `meta-description`         | Technical SEO                 | high     | Every indexable page has a meta description               |
| `canonical-self`           | Technical SEO                 | high     | Canonical URL is absolute and points to the page itself   |
| `html-lang`                | Technical SEO                 | medium   | `<html>` declares a language                              |
| `broken-internal-links`    | Technical SEO                 | critical | No broken internal links                                  |
| `sitemap-valid-urls`       | Technical SEO                 | critical | Sitemap lists only existing, indexable pages              |
| `sitemap-coverage`         | Technical SEO                 | medium   | Every indexable page is in the sitemap                    |
| `robots-txt`               | Technical SEO                 | medium   | robots.txt exists, allows crawling and names the sitemap  |
| `unique-titles`            | Content quality               | high     | Titles are unique                                         |
| `unique-descriptions`      | Content quality               | medium   | Meta descriptions are unique                              |
| `title-length`             | Content quality               | low      | Titles are 15 to 65 characters                            |
| `description-length`       | Content quality               | low      | Meta descriptions are 50 to 160 characters                |
| `thin-content`             | Content quality               | high     | Pages have at least 150 words of main text                |
| `duplicate-content`        | Content quality               | high     | No two pages have the same main text                      |
| `single-h1`                | Content quality               | medium   | Each page has exactly one `<h1>`                          |
| `heading-order`            | Content quality               | low      | Heading levels do not skip (h2 then h4)                   |
| `ai-crawlers-allowed`      | GEO / AI readability          | critical | robots.txt lets AI search crawlers in                     |
| `llms-txt`                 | GEO / AI readability          | low      | llms.txt describes the site for AI tools                  |
| `question-headings`        | GEO / AI readability          | medium   | Pages answer questions in headings or FAQ items           |
| `machine-readable-date`    | GEO / AI readability          | medium   | Pages carry a machine-readable date                       |
| `lists-or-tables`          | GEO / AI readability          | low      | Pages use lists or tables for facts                       |
| `descriptive-links`        | GEO / AI readability          | low      | Link texts say where they lead                            |
| `consistent-site-name`     | GEO / AI readability          | low      | The site name is the same on every page                   |
| `jsonld-present`           | Structured data               | high     | Indexable pages have JSON-LD                              |
| `jsonld-valid`             | Structured data               | critical | JSON-LD parses and declares schema.org and a @type        |
| `home-website-org`         | Structured data               | medium   | Home page declares WebSite or Organization                |
| `breadcrumbs`              | Structured data               | low      | Inner pages have BreadcrumbList markup                    |
| `open-graph`               | Structured data               | medium   | Pages have og:title and og:image                          |
| `about-page`               | Authority and trust           | high     | An About page explains who runs the site and how          |
| `privacy-page`             | Authority and trust           | medium   | A privacy page exists                                     |
| `disclosure`               | Authority and trust           | high     | Every page discloses affiliate links or ads in the footer |
| `organization-schema`      | Authority and trust           | medium   | Organization markup names the publisher                   |
| `same-as`                  | Authority and trust           | low      | Organization links its profiles (sameAs)                  |
| `author`                   | Authority and trust           | low      | Content names an author or editor                         |
| `gsc-indexed`              | Technical SEO                 | high     | Google has indexed the pages                              |
| `gsc-canonical`            | Technical SEO                 | medium   | Google keeps our canonical URL                            |
| `gsc-sitemap`              | Technical SEO                 | medium   | Sitemap submitted to Google and read without errors       |
| `gsc-ctr`                  | Content quality               | medium   | Pages on Google's first page get their share of clicks    |
| `viewport`                 | Performance and accessibility | high     | Pages set a mobile viewport                               |
| `image-alt`                | Performance and accessibility | medium   | Images have alt text                                      |
| `image-dimensions`         | Performance and accessibility | low      | Images have width and height                              |
| `accessible-names`         | Performance and accessibility | medium   | Links, buttons and form fields have a name                |
| `list-structure`           | Performance and accessibility | low      | Lists are well formed                                     |
| `html-size`                | Performance and accessibility | medium   | HTML is under 150 KB                                      |
| `blocking-scripts`         | Performance and accessibility | low      | No render-blocking scripts in `<head>`                    |
| `lighthouse-performance`   | Performance and accessibility | high     | Lighthouse mobile performance is 90 or more               |
| `lab-lcp`                  | Performance and accessibility | medium   | Main content shows within 2.5 s (lab, mobile)             |
| `lab-cls`                  | Performance and accessibility | medium   | Layout shift is under 0.1 (lab, mobile)                   |
| `lighthouse-accessibility` | Performance and accessibility | medium   | Lighthouse accessibility is 90 or more                    |
| `core-web-vitals`          | Performance and accessibility | high     | Real visitors get good Core Web Vitals                    |

## 12. Troubleshooting

| Symptom                                               | Cause and fix                                                                                                                                                                           |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seo-geo.config.json not found`                       | Pass `--url https://your-site.com`, or create the file (step 4), or point to it with `--config`.                                                                                        |
| Live audit finds "No sitemap"                         | Add a `Sitemap:` line to robots.txt. The audit also tries `/sitemap.xml`, `/sitemap-index.xml`, `/sitemap_index.xml` and `/wp-sitemap.xml`. Compressed `.xml.gz` sitemaps are not read. |
| Every page fails to fetch, or HTTP 403                | A firewall (Cloudflare, Wordfence, Sucuri) blocks unknown bots. Allow the user agent `seo-geo-toolkit`, or audit the build folder instead.                                              |
| `ai-crawlers-allowed` fails but robots.txt looks fine | Your CDN adds rules: in Cloudflare, Security > Bots and AI Crawl Control. With `--dist`, add `--live-robots` to read the live file.                                                     |
| `<dir>/index.html not found`                          | Build the site first, and point `--dist` at the folder that holds `index.html`.                                                                                                         |
| Search Console: "The service account cannot see ..."  | Add the service account's email as a user of the property (step 6.5), and wait a few minutes.                                                                                           |
| PageSpeed: HTTP 429                                   | No key, or the key's quota: set `PAGESPEED_API_KEY`.                                                                                                                                    |
| Issues are not created on GitHub                      | Workflow permissions must be "Read and write" (step 8.4).                                                                                                                               |
| A check does not apply to my site                     | Add its id to `skipChecks`.                                                                                                                                                             |
