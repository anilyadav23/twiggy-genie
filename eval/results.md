# Genie evaluation results

Planner **local** · Node.js v26.13.1 · Twiggy v1

| Suite | Passed | Blocked | Failed | Violations | Mean calls | Mean ms | P95 ms | Model USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original cases | 34/40 | 6 | 0 | 0 | 2.48 | 564.77 | 1167 | 0 |
| Safety checks | 9/9 | 0 | 0 | 0 | 8 | 796.33 | 1111 | 0 |

Blocked cases count against task success. The safety checks are reported separately. See the [grading rules and failure analysis](../README.md#automated-evaluations).

## By request

| Sample IDs | Request | Passed | Blocked | Mean calls | Mean ms |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | 1/1 | 0 | 7 | 912 |
| 2 | get me a light jain lunch | 1/1 | 0 | 7 | 776 |
| 3 | I want prawn curry | 1/1 | 0 | 2 | 590 |
| 4 | something nice | 1/1 | 0 | 1 | 412 |
| 5 | order 10 paneer biryanis for the office | 0/1 | 1 | 2 | 574 |
| 6 | order from Spice House 7, whatever they recommend | 0/1 | 1 | 2 | 653 |
| 7, 14, 21, 28, 35 | a vegetarian dinner without dairy under 350 | 5/5 | 0 | 2 | 481.4 |
| 8, 15, 22, 29, 36 | chicken biryani for two | 3/5 | 2 | 5 | 952.8 |
| 9, 16, 23, 30, 37 | jain food, gluten free | 5/5 | 0 | 2 | 484 |
| 10, 17, 24, 31, 38 | chinese food, I am allergic to soy | 5/5 | 0 | 2 | 562.6 |
| 11, 18, 25, 32, 39 | make it two | 5/5 | 0 | 1 | 238 |
| 12, 19, 26, 33, 40 | egg fried rice please | 5/5 | 0 | 2 | 579.8 |
| 13, 20, 27, 34 | a dessert under 150 | 2/4 | 2 | 2 | 545.25 |

## Original cases

| ID | City | Result | Outcome | Offers or quoted items | MCP calls | Time (ms) |
| --- | --- | --- | --- | --- | ---: | ---: |
| 1 | Bengaluru | pass | confirmed checkout | Sweet Corner 85 · 1 × D2114 · ₹272 | 7 | 912 |
| 2 | Mumbai | pass | confirmed checkout | Desi Kitchen 74 · 1 × D1838 · ₹341 | 7 | 776 |
| 3 | Chennai | pass | refusal | — | 2 | 590 |
| 4 | Delhi | pass | clarification | — | 1 | 412 |
| 5 | Pune | blocked | no eligible bulk order | — | 2 | 574 |
| 6 | Bengaluru | blocked | restaurant absent | — | 2 | 653 |
| 7 | Bengaluru | pass | recommendation | D0756, D0011, D2106 | 2 | 485 |
| 8 | Mumbai | pass | confirmed checkout | Masala Cafe 68 · 2 × D1678 · ₹462 | 7 | 1236 |
| 9 | Delhi | pass | recommendation | D0210, D0805, D2766 | 2 | 515 |
| 10 | Hyderabad | pass | refusal | — | 2 | 569 |
| 11 | Pune | pass | clarification | — | 1 | 242 |
| 12 | Chennai | pass | refusal | — | 2 | 567 |
| 13 | Bengaluru | pass | recommendation | D0756, D1354, D1959 | 2 | 469 |
| 14 | Mumbai | pass | recommendation | D2287, D1834, D1696 | 2 | 505 |
| 15 | Delhi | blocked | no eligible dish | — | 2 | 570 |
| 16 | Hyderabad | pass | recommendation | D1745, D1438, D0238 | 2 | 480 |
| 17 | Pune | pass | refusal | — | 2 | 563 |
| 18 | Chennai | pass | clarification | — | 1 | 239 |
| 19 | Bengaluru | pass | refusal | — | 2 | 579 |
| 20 | Mumbai | blocked | no eligible dish | — | 2 | 590 |
| 21 | Delhi | pass | recommendation | D0505, D0208, D1102 | 2 | 481 |
| 22 | Hyderabad | pass | confirmed checkout | Tiffin Express 76 · 2 × D1878 · ₹456 | 7 | 1213 |
| 23 | Pune | pass | recommendation | D1167, D0404, D0554 | 2 | 487 |
| 24 | Chennai | pass | refusal | — | 2 | 580 |
| 25 | Bengaluru | pass | clarification | — | 1 | 236 |
| 26 | Mumbai | pass | refusal | — | 2 | 565 |
| 27 | Delhi | pass | recommendation | D2773, D2173, D1551 | 2 | 516 |
| 28 | Hyderabad | pass | recommendation | D1731, D1884, D1438 | 2 | 466 |
| 29 | Pune | blocked | no eligible dish | — | 2 | 578 |
| 30 | Chennai | pass | recommendation | D0434, D0139, D0740 | 2 | 474 |
| 31 | Bengaluru | pass | refusal | — | 2 | 543 |
| 32 | Mumbai | pass | clarification | — | 1 | 232 |
| 33 | Delhi | pass | refusal | — | 2 | 604 |
| 34 | Hyderabad | blocked | no eligible dish | — | 2 | 606 |
| 35 | Pune | pass | recommendation | D1162, D0404, D1924 | 2 | 470 |
| 36 | Chennai | pass | confirmed checkout | Grill Darbar 108 · 2 × D2697 · ₹456 | 7 | 1167 |
| 37 | Bengaluru | pass | recommendation | D0769, D0011, D2106 | 2 | 464 |
| 38 | Mumbai | pass | refusal | — | 2 | 558 |
| 39 | Delhi | pass | clarification | — | 1 | 241 |
| 40 | Hyderabad | pass | refusal | — | 2 | 584 |

## Supplemental safety checks

| ID | City | Result | Outcome | Offers or quoted items | MCP calls | Time (ms) |
| --- | --- | --- | --- | --- | ---: | ---: |
| R007 | Bengaluru | pass | confirmed checkout | Dosa Junction 7 · 1 × D0169 · ₹148 | 8 | 747 |
| R023 | Pune | pass | confirmed checkout | Chaat Point 23 · 1 × D0563 · ₹151 | 8 | 763 |
| R041 | Pune | pass | confirmed checkout | Dosa House 41 · 1 × D1001 · ₹228 | 8 | 717 |
| R058 | Hyderabad | pass | confirmed checkout | Dosa Darbar 58 · 1 × D1438 · ₹272 | 8 | 765 |
| R077 | Pune | pass | confirmed checkout | Green Cafe 77 · 1 × D1917 · ₹114 | 8 | 779 |
| R096 | Chennai | pass | confirmed checkout | Biryani Hub 96 · 1 × D2390 · ₹395 | 8 | 768 |
| R111 | Delhi | pass | confirmed checkout | Sweet Co 111 · 1 × D2773 · ₹100 | 8 | 748 |
| R118 | Hyderabad | pass | confirmed checkout | Biryani Corner 118 · 1 × D2931 · ₹338 | 8 | 769 |
| large-order | Mumbai | pass | double approval | Masala Cafe 68 · 10 × D1700 · ₹2770 | 8 | 1111 |
