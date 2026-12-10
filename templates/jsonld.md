# JSON-LD blocks to copy

Structured data states facts about the page that search engines and AI assistants read directly.
Put each block in the page's `<head>` (or anywhere in `<body>`):

```html
<script type="application/ld+json">
  { ... }
</script>
```

Replace every `example.com` value with your own. Then test one page of each kind with
Google's [Rich Results Test](https://search.google.com/test/rich-results) and the
[Schema Markup Validator](https://validator.schema.org/). Both are free.

**WordPress:** Yoast SEO, Rank Math and All in One SEO already output WebSite, Organization and
BreadcrumbList. Fill in their "Organization" or "Knowledge Graph" settings (name, logo, social
profiles) and add FAQ blocks with their FAQ block in the editor, instead of pasting the code below.

## 1. Home page: WebSite and Organization

These checks need it: `home-website-org`, `organization-schema`, `same-as`.

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": "https://example.com/#website",
      "url": "https://example.com/",
      "name": "Example",
      "publisher": { "@id": "https://example.com/#organization" }
    },
    {
      "@type": "Organization",
      "@id": "https://example.com/#organization",
      "name": "Example",
      "url": "https://example.com/",
      "logo": "https://example.com/logo.png",
      "sameAs": [
        "https://www.pinterest.com/example/",
        "https://www.facebook.com/example",
        "https://www.linkedin.com/company/example"
      ]
    }
  ]
}
```

`sameAs` lists your public profiles. Only list profiles you own that link back to the site.

## 2. Every inner page: BreadcrumbList

Check: `breadcrumbs`. The trail should match the visible breadcrumb or menu path.

```json
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://example.com/" },
    {
      "@type": "ListItem",
      "position": 2,
      "name": "Recipes",
      "item": "https://example.com/recipes"
    },
    { "@type": "ListItem", "position": 3, "name": "Lentil soup" }
  ]
}
```

## 3. Articles and guides: Article with author and dates

Checks: `author`, `machine-readable-date`.

```json
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "How to cook lentils",
  "datePublished": "2026-03-01",
  "dateModified": "2026-12-01",
  "author": { "@type": "Person", "name": "Sam Example", "url": "https://example.com/about" },
  "publisher": { "@id": "https://example.com/#organization" },
  "image": "https://example.com/images/lentils.jpg"
}
```

Show the same update date on the page too: `<time datetime="2026-12-01">1 December 2026</time>`.

## 4. Questions and answers: FAQPage

Check: `question-headings` (the questions must also be visible on the page, as headings or a
`<dl>`). Google shows FAQ rich results only for a few authoritative sites now, but AI assistants
still read the questions and answers.

```json
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {
      "@type": "Question",
      "name": "How long do lentils take to cook?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Red lentils take 15 to 20 minutes; green and brown lentils 25 to 30."
      }
    }
  ]
}
```

Write answers from your own data, with the number first. The answer in the JSON-LD must say the
same thing as the answer on the page.

## Other types worth knowing

| Page                   | Type                                   | Notes                                                      |
| ---------------------- | -------------------------------------- | ---------------------------------------------------------- |
| A place, city or hotel | `Place`, `TouristDestination`, `Hotel` | `geo` with latitude and longitude                          |
| A product              | `Product` with `offers`                | price and `priceCurrency`; `priceValidUntil`               |
| A recipe               | `Recipe`                               | `recipeIngredient`, `totalTime` (ISO 8601: `PT30M`)        |
| A how-to               | `HowTo`                                | steps; no rich result on Google any more, still read by AI |
| A list of items        | `ItemList`                             | for hub pages that list other pages                        |
| An event               | `Event`                                | `startDate`, `location`                                    |
