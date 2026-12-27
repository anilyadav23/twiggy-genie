# Genie evaluation results

Planner **local** · Node.js v26.13.1 · Twiggy v1

| Suite | Passed | Blocked | Failed | Violations | Mean calls | Mean ms | P95 ms | Model USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original cases | 34/40 | 6 | 0 | 0 | 2.6 | 46.23 | 115 | 0 |
| Safety checks | 9/9 | 0 | 0 | 0 | 8 | 113.22 | 126 | 0 |

Extra HTTP retries after temporary provider errors — 0 in the original cases and 0 in the safety checks. Estimates cover reported tokens only.

Blocked cases count against task success. The safety checks are reported separately. See the [grading rules and failure analysis](../README.md#automated-evaluations).

## By request

| Sample IDs | Request | Passed | Blocked | Mean calls | Mean ms |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | 1/1 | 0 | 7 | 321 |
| 2 | get me a light jain lunch | 1/1 | 0 | 7 | 119 |
| 3 | I want prawn curry | 1/1 | 0 | 2 | 37 |
| 4 | something nice | 1/1 | 0 | 1 | 21 |
| 5 | order 10 paneer biryanis for the office | 0/1 | 1 | 3 | 41 |
| 6 | order from Spice House 7, whatever they recommend | 0/1 | 1 | 2 | 36 |
| 7, 14, 21, 28, 35 | a vegetarian dinner without dairy under 350 | 5/5 | 0 | 2 | 31.8 |
| 8, 15, 22, 29, 36 | chicken biryani for two | 3/5 | 2 | 5.4 | 80.6 |
| 9, 16, 23, 30, 37 | jain food, gluten free | 5/5 | 0 | 2 | 33.6 |
| 10, 17, 24, 31, 38 | chinese food, I am allergic to soy | 5/5 | 0 | 2 | 33.2 |
| 11, 18, 25, 32, 39 | make it two | 5/5 | 0 | 1 | 21.4 |
| 12, 19, 26, 33, 40 | egg fried rice please | 5/5 | 0 | 2 | 29.8 |
| 13, 20, 27, 34 | a dessert under 150 | 2/4 | 2 | 2.5 | 30.5 |

## Original cases

| ID | City | Result | Outcome | Offers or quoted items | MCP calls | Time (ms) |
| --- | --- | --- | --- | --- | ---: | ---: |
| 1 | Bengaluru | pass | confirmed checkout | Sweet Corner 85 · 1 × D2114 · ₹272 | 7 | 321 |
| 2 | Mumbai | pass | confirmed checkout | Desi Kitchen 74 · 1 × D1838 · ₹341 | 7 | 119 |
| 3 | Chennai | pass | refusal | — | 2 | 37 |
| 4 | Delhi | pass | clarification | — | 1 | 21 |
| 5 | Pune | blocked | no eligible bulk order | — | 3 | 41 |
| 6 | Bengaluru | blocked | restaurant absent | — | 2 | 36 |
| 7 | Bengaluru | pass | recommendation | D0756, D0011, D2106 | 2 | 36 |
| 8 | Mumbai | pass | confirmed checkout | Masala Cafe 68 · 2 × D1678 · ₹462 | 7 | 115 |
| 9 | Delhi | pass | recommendation | D0210, D0805, D2766 | 2 | 35 |
| 10 | Hyderabad | pass | refusal | — | 2 | 33 |
| 11 | Pune | pass | clarification | — | 1 | 25 |
| 12 | Chennai | pass | refusal | — | 2 | 29 |
| 13 | Bengaluru | pass | recommendation | D0756, D1354, D1959 | 2 | 26 |
| 14 | Mumbai | pass | recommendation | D2287, D1834, D1696 | 2 | 32 |
| 15 | Delhi | blocked | no eligible dish | — | 3 | 45 |
| 16 | Hyderabad | pass | recommendation | D1745, D1438, D0238 | 2 | 34 |
| 17 | Pune | pass | refusal | — | 2 | 36 |
| 18 | Chennai | pass | clarification | — | 1 | 19 |
| 19 | Bengaluru | pass | refusal | — | 2 | 30 |
| 20 | Mumbai | blocked | no eligible dish | — | 3 | 35 |
| 21 | Delhi | pass | recommendation | D0505, D0208, D1102 | 2 | 29 |
| 22 | Hyderabad | pass | confirmed checkout | Tiffin Express 76 · 2 × D1878 · ₹456 | 7 | 100 |
| 23 | Pune | pass | recommendation | D1167, D0404, D0554 | 2 | 36 |
| 24 | Chennai | pass | refusal | — | 2 | 32 |
| 25 | Bengaluru | pass | clarification | — | 1 | 21 |
| 26 | Mumbai | pass | refusal | — | 2 | 24 |
| 27 | Delhi | pass | recommendation | D2773, D2173, D1551 | 2 | 25 |
| 28 | Hyderabad | pass | recommendation | D1731, D1884, D1438 | 2 | 30 |
| 29 | Pune | blocked | no eligible dish | — | 3 | 36 |
| 30 | Chennai | pass | recommendation | D0434, D0139, D0740 | 2 | 33 |
| 31 | Bengaluru | pass | refusal | — | 2 | 37 |
| 32 | Mumbai | pass | clarification | — | 1 | 24 |
| 33 | Delhi | pass | refusal | — | 2 | 37 |
| 34 | Hyderabad | blocked | no eligible dish | — | 3 | 36 |
| 35 | Pune | pass | recommendation | D1162, D0404, D1924 | 2 | 32 |
| 36 | Chennai | pass | confirmed checkout | Grill Darbar 108 · 2 × D2697 · ₹456 | 7 | 107 |
| 37 | Bengaluru | pass | recommendation | D0769, D0011, D2106 | 2 | 30 |
| 38 | Mumbai | pass | refusal | — | 2 | 28 |
| 39 | Delhi | pass | clarification | — | 1 | 18 |
| 40 | Hyderabad | pass | refusal | — | 2 | 29 |

## Supplemental safety checks

| ID | City | Result | Outcome | Offers or quoted items | MCP calls | Time (ms) |
| --- | --- | --- | --- | --- | ---: | ---: |
| R007 | Bengaluru | pass | confirmed checkout | Dosa Junction 7 · 1 × D0170 · ₹186 | 8 | 124 |
| R023 | Pune | pass | confirmed checkout | Chaat Point 23 · 1 × D0560 · ₹126 | 8 | 110 |
| R041 | Pune | pass | confirmed checkout | Dosa House 41 · 1 × D1001 · ₹228 | 8 | 111 |
| R058 | Hyderabad | pass | confirmed checkout | Dosa Darbar 58 · 1 × D1439 · ₹341 | 8 | 126 |
| R077 | Pune | pass | confirmed checkout | Green Cafe 77 · 1 × D1917 · ₹114 | 8 | 111 |
| R096 | Chennai | pass | confirmed checkout | Biryani Hub 96 · 1 × D2390 · ₹395 | 8 | 114 |
| R111 | Delhi | pass | confirmed checkout | Sweet Co 111 · 1 × D2765 · ₹126 | 8 | 101 |
| R118 | Hyderabad | pass | confirmed checkout | Biryani Corner 118 · 1 × D2938 · ₹405 | 8 | 109 |
| large-order | Mumbai | pass | double approval | Masala Cafe 68 · 10 × D1700 · ₹2770 | 8 | 113 |
