# Sourced descriptions: one factual line per item, never invented

For pages that list real things (sights in an itinerary, products, venues, people), one short
line on what each is makes the page unique and useful, and gives AI answers something to quote.
It is also where generated text goes wrong: confident, plausible and false. This method keeps
every line true.

## 1. Collect evidence, saved as a file

For each item, find one source article and save its opening sentences with the URL in a
research file (a TSV in `data/research/`, dated): item id, name, source title, URL, how it was
matched, the extract. Commit it: it is the evidence for every line.

Wikipedia works well for places and well-known things: its API is free (send a User-Agent that
names your site, pause between requests). Find the article by coordinates (geosearch within
about 1 km) or by exact title near the item's coordinates, and score candidates by shared words.

## 2. Check every match by hand

Automatic matching is wrong often enough to matter (about 1 in 12 in practice): the station
instead of the square, the bridge instead of the tower, the institution instead of the building,
the ballet school instead of the opera house, a disambiguation page. Read each match, fix wrong
ones with a reviewed list (item id -> correct title), and mark items with no proper article as
"none". Re-run until every match is right.

## 3. Write each line yourself, from the evidence only

- One sentence, 20 to 200 characters, saying what the thing is. Plain words.
- Only facts the saved extract states. Nothing from memory, even when you are sure: if the
  extract does not say it, leave it out. When your memory and the extract disagree, leave the
  fact out.
- Your own words, never the source's sentence. Reorder, shorten, choose the one or two facts a
  visitor cares about (age, size, who built it, what it holds).
- No superlatives the source does not make; no opening hours, prices or "free on Sundays" (they
  change, and need the official site).
- No line for items without a matching source. An empty line is better than a guessed one.

## 4. Store it with its source, and enforce it

Store `about` and `about_source` (the URL) together in the data, and make the schema refuse one
without the other (and a source that is not the expected kind of URL). Show the line under the
item's name, and credit the source once on the page ("descriptions are our summaries of their
Wikipedia articles", linked). Show it only in the language it was written in.

## 5. Review before publishing

Read a sample of lines against their extracts, a few per page, before shipping. Thin lines
("a neighbourhood of the city") are acceptable when the source says no more; wrong lines are
not.
