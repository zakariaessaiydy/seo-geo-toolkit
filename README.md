# seo-geo-toolkit

A free audit of any website for **Google search (SEO)** and **AI answers (GEO)**: ChatGPT
search, Perplexity, Google AI Overviews, Claude, Copilot. It scores the site out of 100 on 50
checks, lists the pages that fail each one and says how to fix them. Run it once from your
computer, or every week on GitHub with one issue per problem and a dashboard.

```bash
git clone https://github.com/zakariaessaiydy/seo-geo-toolkit.git && cd seo-geo-toolkit && npm ci
npm run audit -- --url https://your-site.com
```

```
Score: 84/100 (over 87.5 measured points)
  Technical SEO                    95%    Content quality                  71%
  GEO / AI readability             80%    Structured data                  93%
  Authority and trust              87%    Performance and accessibility    90%
FAIL [critical] robots.txt lets AI search crawlers in: 6 of 9 AI crawlers pass.
       GPTBot
       Fix: Remove the Disallow: / for these user agents (also check Cloudflare's AI bot settings).
```

**New here? Read [GUIDE.md](GUIDE.md)**: install, first audit, what each result means, how to fix
it on WordPress or a static site, free Google data, and the weekly automation.

## What it checks

| Category             | Points | Examples                                                                                                 |
| -------------------- | ------ | -------------------------------------------------------------------------------------------------------- |
| Technical SEO        | 20     | titles, canonical URLs, broken links, sitemap, robots.txt, Google indexing                               |
| Content quality      | 20     | thin pages, duplicate pages and titles, headings, click rate in Google                                   |
| GEO / AI readability | 20     | AI crawlers allowed, llms.txt, question headings, dates, lists and tables, descriptive links             |
| Structured data      | 15     | JSON-LD present and valid, WebSite/Organization, breadcrumbs, Open Graph                                 |
| Authority and trust  | 15     | About and privacy pages, publisher markup, sameAs profiles, author, disclosure                           |
| Performance          | 10     | mobile viewport, image alt and sizes, named buttons and fields, HTML weight, Lighthouse, Core Web Vitals |

Every check reports what it measured. A check without data (Search Console or PageSpeed not
connected yet) is N/A and left out of the score, instead of counting as a failure.

## Two ways to read a site

|               | Live (`--url`)                                    | Build folder (`--dist`)                                   |
| ------------- | ------------------------------------------------- | --------------------------------------------------------- |
| Works with    | any site: WordPress, Shopify, Webflow, static...  | sites you build: Astro, Next.js export, Hugo, Eleventy... |
| Pages read    | a sample spread over the sitemap (300 by default) | every page                                                |
| Links checked | over HTTP, the most linked first                  | against the files and `_redirects`                        |

## Free data sources

| Source                | What it adds                                                               | Needs                            |
| --------------------- | -------------------------------------------------------------------------- | -------------------------------- |
| Google Search Console | indexed or not, Google's canonical, clicks and impressions, sitemap errors | a service account (GUIDE step 6) |
| PageSpeed Insights    | Lighthouse scores and real-visitor Core Web Vitals on mobile               | a free API key                   |
| IndexNow              | tells Bing (behind ChatGPT search and Copilot) about new pages             | a key file on the site           |
| GitHub Models         | a plain-language explanation in each issue                                 | nothing: the workflow's token    |

## Commands

| Command                                 | Does                                                                               |
| --------------------------------------- | ---------------------------------------------------------------------------------- |
| `npm run audit`                         | the audit (`--url`, `--dist`, `--config`, `--out`, `--summary`, `--fail-under`...) |
| `npm run pagespeed`                     | PageSpeed Insights on the hubs and one page per template                           |
| `npm run search-console`                | Search Console data and URL Inspection of 40 pages                                 |
| `npm run indexnow`                      | send new sitemap URLs to IndexNow                                                  |
| `npm run record`, `issues`, `dashboard` | used by the weekly workflow ([templates/seo-audit.yml](templates/seo-audit.yml))   |
| `npm test`, `npm run check`             | tests (no network) and type and format checks                                      |

## Also in the box

- [templates/](templates/): the GitHub workflow, robots.txt, llms.txt and JSON-LD examples.
- [skill/seo-geo/](skill/seo-geo/): a Claude Code skill with the method, the checks, a content
  playbook (how to make generated pages worth indexing) and a method for sourced descriptions.

## Where it comes from

The checks, the Google integrations and the playbook were built and used on a live travel site
with thousands of generated pages, then made generic. Contributions and issues are welcome.

License: [MIT](LICENSE).
