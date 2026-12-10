# R5 step 8a — amber / faint text contrast (dark + light)

Pairs: text tokens `--amber` (= `--warning`) and `--faint` on `--bg` and the
panel background (`--panel` = `--surface`), default dark and light themes.
Criterion: WCAG 2.1 contrast, text threshold 4.5:1. No preset overrides these
six tokens, so the default palettes below cover all presets.

Token values (`public/style.css`):
dark: `--bg #080D19`, `--surface #111B2D`, `--warning #F5BE62`, `--faint #7E91B0`.
light: `--bg #F4F7FC`, `--surface #FFFFFF`, `--warning #926000`, `--faint #46536A`.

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

Method: relative-luminance ratio per WCAG 2.1, computed from the hex values
above with a throwaway node one-liner (no dependency, nothing committed).

Result: every text pair passes at 4.5:1, so no token changed.
