# The 50 checks

Categories and their points: Technical SEO 20, Content quality 20, GEO / AI readability 20, Structured data 15, Authority and trust 15, Performance and accessibility 10. A check passes when every page passes, warns at 90% or more, fails under 90%, and is N/A (left out of the score) without data.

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

Generated from src/audit.ts (`checksTable()`); each check's reason and fix are printed by the audit itself.
