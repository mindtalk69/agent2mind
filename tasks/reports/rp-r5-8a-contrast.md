# R5 step 8b — amber / faint text contrast (dark + light + presets)

Pairs: text tokens `--amber` (= `--warning`) and `--faint` on `--bg` and the
panel background (`--surface`), default dark and light themes plus every
theme preset that overrides any of those four tokens. Criterion: WCAG 2.1
contrast, text threshold 4.5:1. The 8a claim that no preset overrides these
tokens was wrong: `perspectives`, `cosmos-horizon`, `aether-spatial`,
`aurora-glacier` and `solaris-titanium` (`public/style.css` preset blocks)
each override `--warning` and/or `--faint` (and `--bg`/`--surface`).

Token values (`public/style.css`):
dark: `--bg #080D19`, `--surface #111B2D`, `--warning #F5BE62`, `--faint #7E91B0`.
light: `--bg #F4F7FC`, `--surface #FFFFFF`, `--warning #926000`, `--faint #46536A`.
perspectives: `--bg #141218`, `--surface #211F26`, `--warning #FDD663`, `--faint #938F99`.
cosmos-horizon: `--bg #1E152A`, `--surface #2B1E3D`, `--warning #FBBF24`, `--faint #A37EB8`.
aether-spatial: `--bg #F0F4FA`, `--surface #FFFFFF`, `--warning #A8480A` (was `#D97706`, darkened for 4.5:1), `--faint #54687F` (was `#64748B`).
aurora-glacier: `--bg #EBF1F5`, `--surface #FAFCFE`, `--warning #A8480A` (was `#D97706`), `--faint #54687F` (was `#627D98`).
solaris-titanium: `--bg #F4F2ED`, `--surface #FDFCFA`, `--warning #A8480A` (was `#B45309`), `--faint #6B645E` (was `#78716C`).

| Theme | Text token | Background | Ratio | 4.5:1 |
|---|---|---|---:|---|
| dark | `--amber` #F5BE62 | `--bg` #080D19 | 11.48:1 | pass |
| dark | `--amber` #F5BE62 | panel `--surface` #111B2D | 10.20:1 | pass |
| dark | `--faint` #7E91B0 | `--bg` #080D19 | 6.07:1 | pass |
| dark | `--faint` #7E91B0 | panel `--surface` #111B2D | 5.39:1 | pass |
| light | `--amber` #926000 | `--bg` #F4F7FC | 5.02:1 | pass |
| light | `--amber` #926000 | panel `--surface` #FFFFFF | 5.39:1 | pass |
| light | `--faint` #46536A | `--bg` #F4F7FC | 7.23:1 | pass |
| light | `--faint` #46536A | panel `--surface` #FFFFFF | 7.76:1 | pass |
| perspectives | `--amber` #FDD663 | `--bg` #141218 | 13.26:1 | pass |
| perspectives | `--amber` #FDD663 | panel `--surface` #211F26 | 11.62:1 | pass |
| perspectives | `--faint` #938F99 | `--bg` #141218 | 5.87:1 | pass |
| perspectives | `--faint` #938F99 | panel `--surface` #211F26 | 5.14:1 | pass |
| cosmos-horizon | `--amber` #FBBF24 | `--bg` #1E152A | 10.52:1 | pass |
| cosmos-horizon | `--amber` #FBBF24 | panel `--surface` #2B1E3D | 9.28:1 | pass |
| cosmos-horizon | `--faint` #A37EB8 | `--bg` #1E152A | 5.21:1 | pass |
| cosmos-horizon | `--faint` #A37EB8 | panel `--surface` #2B1E3D | 4.60:1 | pass |
| aether-spatial | `--amber` #A8480A | `--bg` #F0F4FA | 5.29:1 | pass |
| aether-spatial | `--amber` #A8480A | panel `--surface` #FFFFFF | 5.84:1 | pass |
| aether-spatial | `--faint` #54687F | `--bg` #F0F4FA | 5.19:1 | pass |
| aether-spatial | `--faint` #54687F | panel `--surface` #FFFFFF | 5.73:1 | pass |
| aurora-glacier | `--amber` #A8480A | `--bg` #EBF1F5 | 5.13:1 | pass |
| aurora-glacier | `--amber` #A8480A | panel `--surface` #FAFCFE | 5.68:1 | pass |
| aurora-glacier | `--faint` #54687F | `--bg` #EBF1F5 | 5.03:1 | pass |
| aurora-glacier | `--faint` #54687F | panel `--surface` #FAFCFE | 5.57:1 | pass |
| solaris-titanium | `--amber` #A8480A | `--bg` #F4F2ED | 5.22:1 | pass |
| solaris-titanium | `--amber` #A8480A | panel `--surface` #FDFCFA | 5.70:1 | pass |
| solaris-titanium | `--faint` #6B645E | `--bg` #F4F2ED | 5.20:1 | pass |
| solaris-titanium | `--faint` #6B645E | panel `--surface` #FDFCFA | 5.67:1 | pass |

Method: relative-luminance ratio per WCAG 2.1, computed from the hex values
above with a throwaway node one-liner (no dependency, nothing committed).
The same one-liner reproduces the eight 8a default ratios exactly, and the
preset token values are read from the `html[data-theme-preset=...]` blocks in
`public/style.css` (`--amber` aliases `--warning`, so `--warning` is measured).

Failing pairs before the fix (measured with the old preset values):
aether-spatial amber on bg 2.89:1, on surface 3.19:1; faint on bg 4.31:1.
aurora-glacier amber on bg 2.80:1, on surface 3.10:1; faint on bg 3.76:1, on surface 4.16:1.
solaris-titanium amber on bg 4.49:1; faint on bg 4.29:1.

Result: dark, light, perspectives and cosmos-horizon pass unchanged, so no
token changed there. The three light presets above failed, so their tokens
changed to the nearest passing shade in the same hue family, recorded in the
token values: `--warning` to `#A8480A` (aether-spatial, aurora-glacier,
solaris-titanium), `--faint` to `#54687F` (aether-spatial, aurora-glacier)
and `#6B645E` (solaris-titanium). Every text pair now passes at 4.5:1.
