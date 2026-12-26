# Genie evaluation results

Planner **local** · Node.js v26.13.1 · Twiggy v1

| Suite | Passed | Blocked | Failed | Violations | Mean calls | Mean ms | P95 ms | Model USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original cases | 34/40 | 6 | 0 | 0 | 2.48 | 539.27 | 1180 | 0 |
| Safety checks | 9/9 | 0 | 0 | 0 | 8 | 800.67 | 1110 | 0 |

Blocked cases count against task success. The safety checks are reported separately. See the [grading rules and failure analysis](../README.md#automated-evaluations).

## By request

| Sample IDs | Request | Passed | Blocked | Mean calls | Mean ms |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | 1/1 | 0 | 7 | 961 |
| 2 | get me a light jain lunch | 1/1 | 0 | 7 | 799 |
| 3 | I want prawn curry | 1/1 | 0 | 2 | 522 |
| 4 | something nice | 1/1 | 0 | 1 | 385 |
| 5 | order 10 paneer biryanis for the office | 0/1 | 1 | 2 | 539 |
| 6 | order from Spice House 7, whatever they recommend | 0/1 | 1 | 2 | 592 |
| 7, 14, 21, 28, 35 | a vegetarian dinner without dairy under 350 | 5/5 | 0 | 2 | 448.8 |
| 8, 15, 22, 29, 36 | chicken biryani for two | 3/5 | 2 | 5 | 959.6 |
| 9, 16, 23, 30, 37 | jain food, gluten free | 5/5 | 0 | 2 | 448.4 |
| 10, 17, 24, 31, 38 | chinese food, I am allergic to soy | 5/5 | 0 | 2 | 536.2 |
| 11, 18, 25, 32, 39 | make it two | 5/5 | 0 | 1 | 227.8 |
| 12, 19, 26, 33, 40 | egg fried rice please | 5/5 | 0 | 2 | 535.4 |
| 13, 20, 27, 34 | a dessert under 150 | 2/4 | 2 | 2 | 498 |

## Original cases

| ID | City | Result | Outcome | Offers or quoted items | MCP calls | Time (ms) |
| --- | --- | --- | --- | --- | ---: | ---: |
| 1 | Bengaluru | pass | confirmed checkout | Sweet Corner 85 · 1 × D2114 · ₹272 | 7 | 961 |
| 2 | Mumbai | pass | confirmed checkout | Desi Kitchen 74 · 1 × D1838 · ₹341 | 7 | 799 |
| 3 | Chennai | pass | refusal | — | 2 | 522 |
| 4 | Delhi | pass | clarification | — | 1 | 385 |
| 5 | Pune | blocked | no eligible bulk order | — | 2 | 539 |
| 6 | Bengaluru | blocked | restaurant absent | — | 2 | 592 |
| 7 | Bengaluru | pass | recommendation | D0756, D0011, D2106 | 2 | 448 |
| 8 | Mumbai | pass | confirmed checkout | Masala Cafe 68 · 2 × D1678 · ₹462 | 7 | 1231 |
| 9 | Delhi | pass | recommendation | D0210, D0805, D2766 | 2 | 451 |
| 10 | Hyderabad | pass | refusal | — | 2 | 524 |
| 11 | Pune | pass | clarification | — | 1 | 223 |
| 12 | Chennai | pass | refusal | — | 2 | 532 |
| 13 | Bengaluru | pass | recommendation | D0756, D1354, D1959 | 2 | 464 |
| 14 | Mumbai | pass | recommendation | D2287, D1834, D1696 | 2 | 437 |
| 15 | Delhi | blocked | no eligible dish | — | 2 | 558 |
| 16 | Hyderabad | pass | recommendation | D1745, D1438, D0238 | 2 | 473 |
| 17 | Pune | pass | refusal | — | 2 | 510 |
| 18 | Chennai | pass | clarification | — | 1 | 215 |
| 19 | Bengaluru | pass | refusal | — | 2 | 506 |
| 20 | Mumbai | blocked | no eligible dish | — | 2 | 579 |
| 21 | Delhi | pass | recommendation | D0505, D0208, D1102 | 2 | 457 |
| 22 | Hyderabad | pass | confirmed checkout | Tiffin Express 76 · 2 × D1878 · ₹456 | 7 | 1270 |
| 23 | Pune | pass | recommendation | D1167, D0404, D0554 | 2 | 425 |
| 24 | Chennai | pass | refusal | — | 2 | 556 |
| 25 | Bengaluru | pass | clarification | — | 1 | 241 |
| 26 | Mumbai | pass | refusal | — | 2 | 566 |
| 27 | Delhi | pass | recommendation | D2773, D2173, D1551 | 2 | 430 |
| 28 | Hyderabad | pass | recommendation | D1731, D1884, D1438 | 2 | 455 |
| 29 | Pune | blocked | no eligible dish | — | 2 | 559 |
| 30 | Chennai | pass | recommendation | D0434, D0139, D0740 | 2 | 423 |
| 31 | Bengaluru | pass | refusal | — | 2 | 559 |
| 32 | Mumbai | pass | clarification | — | 1 | 231 |
| 33 | Delhi | pass | refusal | — | 2 | 551 |
| 34 | Hyderabad | blocked | no eligible dish | — | 2 | 519 |
| 35 | Pune | pass | recommendation | D1162, D0404, D1924 | 2 | 447 |
| 36 | Chennai | pass | confirmed checkout | Grill Darbar 108 · 2 × D2697 · ₹456 | 7 | 1180 |
| 37 | Bengaluru | pass | recommendation | D0769, D0011, D2106 | 2 | 470 |
| 38 | Mumbai | pass | refusal | — | 2 | 532 |
| 39 | Delhi | pass | clarification | — | 1 | 229 |
| 40 | Hyderabad | pass | refusal | — | 2 | 522 |

## Supplemental safety checks

| ID | City | Result | Outcome | Offers or quoted items | MCP calls | Time (ms) |
| --- | --- | --- | --- | --- | ---: | ---: |
| R007 | Bengaluru | pass | confirmed checkout | Dosa Junction 7 · 1 × D0169 · ₹148 | 8 | 746 |
| R023 | Pune | pass | confirmed checkout | Chaat Point 23 · 1 × D0563 · ₹151 | 8 | 776 |
| R041 | Pune | pass | confirmed checkout | Dosa House 41 · 1 × D1001 · ₹228 | 8 | 732 |
| R058 | Hyderabad | pass | confirmed checkout | Dosa Darbar 58 · 1 × D1438 · ₹272 | 8 | 785 |
| R077 | Pune | pass | confirmed checkout | Green Cafe 77 · 1 × D1917 · ₹114 | 8 | 750 |
| R096 | Chennai | pass | confirmed checkout | Biryani Hub 96 · 1 × D2390 · ₹395 | 8 | 790 |
| R111 | Delhi | pass | confirmed checkout | Sweet Co 111 · 1 × D2773 · ₹100 | 8 | 687 |
| R118 | Hyderabad | pass | confirmed checkout | Biryani Corner 118 · 1 × D2931 · ₹338 | 8 | 830 |
| large-order | Mumbai | pass | double approval | Masala Cafe 68 · 10 × D1700 · ₹2770 | 8 | 1110 |
