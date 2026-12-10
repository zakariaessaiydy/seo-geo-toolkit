# Content playbook: from "crawled, not indexed" to pages worth ranking

Use it when the audit is clean but traffic is not coming, when Search Console shows many pages
"Crawled / Discovered - currently not indexed", or for any site that generates many pages from
data (products, places, routes, listings, comparisons). It was first applied to a travel site of
about 6,000 generated pages; the examples come from there, the method does not depend on them.

Work one step at a time: build, test, ship, and let Google recrawl before judging a step.

## Step 0. Measure the gap (a report, no change to the site)

For each kind of page (template), from a sample of 2 or 3 live pages each plus the sitemap:

| Measure                                          | How                                                                                                        |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Pages in the sitemap, and the share of the total | count sitemap URLs by path pattern                                                                         |
| Words of main text                               | the audit's word count, or the `<main>` text                                                               |
| Repeated sentences                               | split two sibling pages into sentences, replace every number with `#`, count sentences that appear on both |
| Facts that belong to this page alone             | list each number or statement and ask: is it the same on every page of a parent?                           |
| Empty or "no data" blocks                        | count them                                                                                                 |

Write it as a table and a short diagnosis: which template is the problem (usually the biggest
and most repetitive), why (little unique data, empty tables, template text), and what to add
per template, most useful first. Mark each item later as done, with the date and the numbers.

Typical finding: a template with 90% of the URLs, 400 words, more than half of its sentences
shared with every sibling, and the only unique fact one number. Google indexes a few of them and
judges the site by the rest.

## Step 1. Index only pages with enough data

Keep every page for visitors and for links, but give `noindex` (and leave out of the sitemap and
of internal links) to the pages under a data threshold: for example routes with prices for fewer
than 4 months, products without a description, places with no reviews. Pages come back on their
own when their data grows. Pick the threshold from the data's distribution, and say how many
pages stay indexed.

Why: crawl budget and site-wide quality. Fewer, better pages get indexed and rank; thousands of
thin ones pull the strong ones down. Risk is low when the thin pages are not indexed today
(check Search Console first).

Also shorten empty blocks: one line "no data yet for Feb to May" instead of four rows of
"No data".

## Step 2. Facts that belong to the page

Compute from data the site already has, in a pure, tested function, and show them in a short
"at a glance" section (a `<dl>` or a table, with a `data-testid` for tests):

- **Distance or size** between the things the page is about.
- **Rank among peers**: "the 3rd cheapest of 12 cities flying to Agadir", "cheaper per day than
  6 of the 9 cities in its region". Only rank when there are enough peers (3 or more).
- **The best option by two criteria at once**: the cheapest month that is also warm and dry, the
  lightest laptop under a budget.
- **What a total is made of**: shares of each part.
- **Comparison with the nearest alternatives**, linked, within a sensible radius (a cap avoids
  absurd "nearby" items for remote places).

Add one or two questions to the page's FAQ that these facts answer, number first.

## Step 3. Turn list pages into summaries

A hub that is only a list of links ("all trips from Bangkok") becomes useful with a summary
from the same data: the best item per period (season or quarter), per group (region, category),
and the closest or smallest ones. Tables with a header row; region names that wrap rather than
squeeze the numbers.

## Step 4. Text that changes with the facts

Templates that say the same sentence with other numbers read as duplicates. Branch the text on
the facts: a cheap route and an expensive one, one month of data and twelve, a place cheaper and
dearer than its neighbours. Lead with the conclusion ("one of the cheapest routes to X").

## Step 5. Researched content, from sources

Descriptions of real things (sights, products, people, places) need research, not generation.
Follow [sourced-descriptions.md](sourced-descriptions.md). Start with the pages that get the
most visits; leave things out rather than guess.

## Step 6. Check the effect

After each step, over 2 to 6 weeks, on the audit dashboard or in Search Console: the indexed
share of inspected pages (`gsc-indexed`), impressions, the number of pages seen in Google, and
click rate on first-page results (`gsc-ctr`). Change one thing at a time so the effect can be
read.

## Rules that kept it honest

- Every number shown has a source and a date ("prices found on 1 December").
- Ranks and comparisons only between comparable things, with the count ("of 12").
- No claims the data cannot support (no "best", no flight times without a source).
- Code that computes the facts is pure and tested; pages show "–" rather than invent a value.
- Every language or locale gets the same facts, or none.
