# Copyright and attribution notices

This branch (`feat/phase0-audit-fresh-shadow`, proposed as PR #3) is based on the
upstream `main` of <https://github.com/a1398394385/dsh-active-compression> at
`fafe2e04f54436d476afbd736036f11b33bcc852` (v0.6.0 line).

## dsh-active-compression upstream

- Copyright (c) 2026 帅麾 (GitHub: [a1398394385](https://github.com/a1398394385); commits also authored as Mr.XYS).
- License: MIT (as declared by the upstream `package.json`).
- All upstream code, fixes and documentation retained by this branch remain the
  work of their original authors. The Phase 0 changes in this branch are derived
  from and intended for that upstream codebase.

## dsh-context-compression-improved

- Copyright (c) 2026 WilliamShi666, original project
  [dsh-context-compression-selector](https://github.com/WilliamShi666/dsh-context-compression-selector).
- Fork additions and documentation: drscrewdriver,
  [dsh-context-compression-improved](https://github.com/drscrewdriver/dsh-context-compression-improved).
- License: MIT.
- Relationship to this branch: the comparison notes and the optional, default-off
  `src/fresh-shadow.ts` evaluator are informed by CCI's published research and
  reducer taxonomy (fresh tool-result reduction, content-aware deterministic
  rules, explicit recovery/audit). `fresh-shadow.ts` is an independent,
  read-only implementation; it does not copy CCI's tokenizer assets or enable
  any real replacement. No CCI code is bundled by this branch.

## dsh-prime-memory

- Copyright (c) 2026 drscrewdriver.
- License: MIT.
- Relationship to this branch: discussed only as an orthogonal long-term-memory
  system in the comparison notes; no code or assets are included.
