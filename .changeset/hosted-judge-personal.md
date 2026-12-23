---
"@ynm/model": minor
"@ynm/models": minor
"@ynm/service": minor
"@ynm/cli": minor
---

A hosted judge (TypeSafe) no longer sees personal memory: a personal memory is not judged on write (so it loses the judge's secret check and importance score), recall is not reranked when a personal memory is among the candidates, and `ynm dream` judges anything with a personal side with the judge built on the writer, else the heuristic (both only flag for review). The new setting `dream.hostedJudgePersonal`, off by default and ignored in a repository's committed config, turns the old behaviour back on. `ynm dream --json` reports the judge for each level in `full.judges`, and each personal memory is judged once more by its new judge (ynm #244).
