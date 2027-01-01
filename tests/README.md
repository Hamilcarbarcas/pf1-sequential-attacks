# Tests

```sh
node ../../tools/test-kit/run.mjs pf1-sequential-attacks                                             # Node tests, from this module's folder
cd ../../tools/quench && node run.mjs quench-tests.mod.pf1-sequential-attacks --modules ours --name pf1-sequential-attacks   # in a live world
```

| File | Covers |
| --- | --- |
| `sequence.test.mjs` | The capture, step and replay flow; preset conversion |
| `tools/quench/module/mods/pf1-sequential-attacks.mjs` | The attack dialog's box, and a full attack through the tracker: cards, bonuses, charges, scripts, targets, joining, routines, replacing an attack |
