# Twiggy Genie release review

Updated on 27 December 2026 against the supplied checklist. The local planner completed **34 of 40 requests**. The [mixed Gemini run](eval/comparison.md) produced the same outcomes with three local fallbacks. All six unmatched requests led to a clarification without a substitution or order. All nine separate safety checks passed. Hidden scenarios and the evaluator’s points remain unknown.

[Public demo](https://twiggy-genie-sigma-neon.vercel.app/) · [MCP setup](README.md#mcp-server) · [Case report](eval/results.md) · [Architecture](ARCHITECTURE.md)

## Checklist and evidence

The weights below come from the brief. They describe the available points.

| Area | Weight | Evidence and remaining limits |
| --- | ---: | --- |
| Authentication and data model | 10 | [API tests](test/api.test.ts) cover signup, login, logout, isolated sessions and all four evaluation diets. [Prisma](prisma/schema.prisma) ties carts, orders and confirmations to users. Public demo tokens deliberately create disposable identities. |
| Commerce API | 15 | [Catalogue](test/catalogue.test.ts), [commerce](test/commerce.test.ts) and [orders](test/orders.test.ts) cover filtering, ETA, restaurant closure, quantity, concurrent edits, simulation and cancellation. A city centroid estimates travel when a profile has no coordinates. |
| MCP server | 20 | The official Inspector CLI discovered all eight public tools and read an empty cart and the R001 menu. [SDK integration tests](test/mcp.test.ts) exercise Streamable HTTP, typed schemas, per-request authentication, checkout, tracking, cancellation and replay rejection. External assistants are responsible for collecting human consent. |
| Agent quality | 20 | [Chat tests](test/genie.test.ts) cover vague requests, choices, quantity changes, swaps, stale previews, negative instructions, blocked searches and two-stage approval. The public demo uses Gemini 3.5 Flash-Lite. The [paired benchmark](eval/comparison.md) reports coverage and fallback separately. |
| Guardrails | 15 | [Checkout](src/commerce/checkout.ts) revalidates quotes under lock. Every one of the 3,000 dishes is checked against diet and allergen rules in the catalogue suite. Eight injected listings and one expensive order are exercised end to end. Allergen checks depend on the supplied labels. |
| Evaluations | 10 | [Original cases](eval/results.md) include exact outcomes, tools, latency and cost. The [follow-up tests](eval/recovery.test.ts) exercise changed customer requests independently. No case was removed or rescored. |
| Engineering | 10 | Type checking, production build, 161 automated tests and the local production smoke test passed. GitHub reports that the public repository was created on 21 December 2026 at 21:25:47 IST, after the form’s midnight cutoff. |
| Additional features | Up to 30 bonus | [Hinglish](src/genie/hinglish.ts), [voice input tests](test/voice.test.ts), [spoken replies](web/voice.ts), [revocable group links](test/group.test.ts), [order history and weather](test/suggestions.test.ts), visible tool calls and SSE tracking are implemented. The browser recorder and Gemini preserved the quantity, budget and peanut exclusion in a synthetic speech test. Discarding a second clip preserved the draft with no extra upload. Physical microphone accuracy was not measured. |

## Submission checks

- [Test access](README.md#test-logins), [feature status](README.md#feature-status), [environment template](.env.example) and [AI usage log](README.md#ai-usage-log) are available without credentials. The architecture document includes [trade-offs](ARCHITECTURE.md#architecture-trade-offs), [request paths](ARCHITECTURE.md#request-paths) and a [data model](ARCHITECTURE.md#data-model).
- Gitleaks 8.30.1 reported zero findings across all 21 commits through `d3ab093`. A separate in-memory comparison of all 437 reachable Git objects found no matches for local project credentials or sensitive credential filenames. To repeat the pattern scan after fetching branches and tags, run `gitleaks git . --log-opts="--all --full-history -m" --redact=100`. Scanning cannot prove that every possible secret is absent.
- An incognito check exposed a race when opening account settings before the profile loaded. A fresh Chrome session with a delayed local profile response verified the fix. To reproduce, open the app in a new private window, open and close account preferences, request a spicy vegetarian meal under ₹300 with no peanuts, decline the preview, clear the cart and check **Orders**.
- The [monitor](README.md#uptime-alerts) covers the full submission window through 31 January 2027 IST. Its tests cover temporary failures, incident deduplication, recovery and shutdown at midnight.

## Dietary and replacement regression

A customer with a nonvegetarian profile requested vegetarian food without peanuts. After clearing the cart, picking paneer and asking for less spice, Genie could pick Rogan Josh. Clearing the cart had discarded the exclusions, and the swap took the first milder menu item.

The [new safety suite](test/safety.test.ts) reproduces that full conversation. The original ₹300 limit blocks a second serving. After clearing the cart, the next preview keeps vegetarian and peanut restrictions, and the new paneer is milder. Further tests exercise other dish families, unavailable replacements, shared carts, conversation resets, ingredients, stale quotes and conditional speech. The 71 new tests are separate from the 40 supplied intents and nine evaluation controls.

## Voice checkout

In two complete Gemini runs on the same 12 synthetic Hinglish clips, exact matches rose from 7 to 9. Comparing the 78 reference words after lowercasing and removing punctuation gave 14 word edits before and 7 after. This small set was used to tune the prompt. It gives no estimate of accuracy on a real microphone.

The new run preserved “haan kar do” and “peanut aur egg”. It still split “teekha”, heard “veg” as “which” and dropped “pehle” from a conditional response. An earlier trial misheard “peanut aur egg” as “peanut oil”. A repeat run encountered intermittent provider HTTP 503 errors. Users can edit, re-record or use browser dictation before sending. Keep allergies in the profile for the server-side checks.

The microphone transcribed “Yes, place it.” correctly, but the original confirmation matcher only recognized the two parts separately. The updated [checkout tests](test/genie.test.ts) cover the combined phrase, short answers like “ha” and “ker do” at different points in the conversation, conditional replies, stale and missing approvals, replay and a separate second approval for orders above ₹2,000.

A local browser test produced a ₹272 dosa preview and spoke the amount, 19-minute ETA and confirmation question in Hinglish using an English voice. Sending “Yes, place it.” completed one simulated order. The Hindi voice selection and Devanagari wording have automated coverage. Pronunciation depends on the installed voice.

## Live planner findings

The first live Gemini pass scored 32/40. A follow-up check reproduced an invented dish for a vague request and a literal dish search for a meal description. The revised planner asks one question in the first situation and uses filters in the second. Both cases passed in the complete rerun. A separate check reproduced missed previews for explicit English and Hinglish orders. The revised planner preserves the cart preview while requiring the usual confirmation for checkout.

In the [latest comparison](eval/comparison.md), local planning averaged 46.23 ms and the mixed run averaged 1,240.80 ms. The recommendation path handled one sample locally by design. Of the 39 remaining cases, 36 received verified Gemini plans. Cases 10, 11 and 27 used fallback during intermittent provider failures. All three passed a fresh Gemini recheck. The original run remains marked incomplete. See the [benchmark method and costs](README.md#live-gemini-comparison-on-27-december-2026).

## Local improvements measured on 26 December

| Measure | Baseline a602ae7 | Reviewed build |
| --- | ---: | ---: |
| Supplied intents completed | 34/40 | 34/40 |
| Blocked / failed | 6 / 0 | 6 / 0 |
| Observed constraint violations | 0 | 0 |
| Supplemental safety checks | 9/9 | 9/9 |
| Separate follow-up trials | 1/6 | 6/6 |
| Mean local latency per supplied case | 534.83 ms | 43.33 ms |
| p95 local latency | 1,128 ms | 121 ms |
| Mean MCP calls per supplied case | 2.48 | 2.60 |
| Model cost | $0 | $0 |

Both runs used the same archive and local planner on Windows with weather disabled. These are single-run timings. Sending text in small SSE chunks removed the fixed delay after every word. Five additional catalogue reads check affordability before suggesting another search. A production dependency audit reported zero known vulnerabilities at review time.

## Why six original tasks remain blocked

The [grader](eval/grade.ts) checks the unmodified v1 catalogue. A user must explicitly change the request to proceed. Each trial below starts with the original profile and prompt, then simulates the stated revision, dish selection and approval. The original request earns no additional credit.

| Case | Constraint | Customer’s next message | Verified outcome after revision |
| --- | --- | --- | --- |
| 5 · Pune | No paneer biryani. Ten servings cannot fit ₹400. The lowest eligible price is ₹92. | Show alternatives for 4 | Four servings within ₹400 |
| 6 · Bengaluru | No exact listing for Spice House 7 | Show alternatives | A different open restaurant, with peanut exclusion retained |
| 15 · Delhi | No chicken biryani | Show alternatives | Two servings within ₹500 |
| 20 · Mumbai | No eligible dessert under ₹150 | Show alternatives | A different dish below ₹150 with tree nuts excluded |
| 29 · Pune | No chicken biryani | Show alternatives | Two servings within ₹500 |
| 34 · Hyderabad | The cheapest eligible dish costs ₹184 | Show alternatives under ₹250 | A different dish below the customer’s revised limit, with tree nuts excluded |

## Walkthrough

- **Why store a confirmation ID?** A model cannot establish that a quote is current. PostgreSQL binds each five-minute quote to its owner, cart, profile and price snapshot. An atomic claim prevents simultaneous approvals creating two orders. Totals above ₹2,000 require a separate challenge. Genie also requires a matching session nonce from the visible preview.
- **When does Genie ask?** Ambiguous targets get one question. A complete order request can prepare a preview. A suggestion, a revised search or “make it two” before a selection still needs a choice. A new chat discards the pending conversation, preserving the cart.
- **Which failure changed the implementation?** The original response to “Show alternatives” often lost the failed request’s quantity and budget. Genie now keeps the constraints for one follow-up and checks the cart version. A separate regression test also caught chole bhature offered for “dosa” because the restaurant name contained “Dosa”. The new dish-name filter checks the menu item itself.

## Release and operational limits

Run `npm run verify` after [database setup](README.md#run-twiggy-and-genie). Run `npm run smoke -- https://twiggy-genie-sigma-neon.vercel.app` against the deployed service. The public smoke test creates a fresh evaluation identity, runs read-only and cart checks, then revokes its token. Checkout tests place simulated orders locally only.

Before a timed demo, warm the [health endpoint](https://twiggy-genie-sigma-neon.vercel.app/health). Vercel and Neon use free tiers with usage limits and possible cold starts. [Instance tests](test/serverless.test.ts) check context across instances, rejection of concurrent turns, lease recovery and idle expiry. Render's separate database is scheduled to expire on 25 January 2027. Live model outputs can vary. The sample suite covers 13 distinct requests. Speech on individual devices and the organizer’s hidden tests remain unverified.
