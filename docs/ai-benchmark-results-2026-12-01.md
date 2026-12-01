# Live BGE-M3 evaluation — 2026-12-01

Evidence: owner-provided Supabase dashboard response HTTP 200 from nuglyan-ai-benchmark V2. Model @cf/baai/bge-m3, 1024 dimensions, 73 published cards, 40 cases, 7 provider requests, 24,108 input UTF-8 bytes.

| Suite | N | Local top-1 | Hybrid top-1 | Local top-5 | Hybrid top-5 | Semantic cases |
|---|---:|---:|---:|---:|---:|---:|
| Development | 30 | 28 | 29 | 30 | 30 | 29 |
| Additional | 10 | 7 | 8 | 8 | 8 | 10 |
| Total | 40 | 35 | 37 | 38 | 38 | 39 |

Top-5 regressions array empty. Top-1 improves by 5 percentage points overall, 10 on additional queries. The one non-semantic case is a clarification case, not a provider failure, consistent with the harness. Expected titles are manually authored examples, and correct empty outcomes also count. No exhaustive relevance labels; no statistically demonstrated improvement or production latency claim. Two additional cases remain top-5 misses; screenshot does not show their identities, so these are not inferred. No full response captured here. The owner previously showed Workers Free active without payment method; the benchmark input-byte count is not actual neuron usage. Public production AI endpoint and persistent budget/cache are not yet deployed. Previous CI 46674060441 passed browser fixtures; current revision CI pending at time of record. No production changes.
