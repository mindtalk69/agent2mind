# Review (read-only): T20c Settings card and override UI

Range: `3b77bd2..c5e19c3` on `agent/agy/t20c-role-apply-settings-card-r2`. Brief under review: `tasks/t20c-role-apply-settings-card.md`. Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/` (same schema as earlier verdicts).

Check, with evidence:
1. Diff touches only public/roles.js, public/style.css, test/roles-ui.test.mjs, tasks/reports/t20c.md; no src/ change.
2. The override form appears ONLY when assignment, minClass and liveTest all passed and jev failed; it is removed on provider/model edit and on any other failure.
3. Server text (error, errors, warnings, override.reason, before) is escaped everywhere it reaches innerHTML; try an img-onerror payload through each field.
4. The page never sends a test result or an override.by; override carries only reason (trimmed, maxlength 500). The raw fetch replaces the api helper deliberately (it throws on 400): confirm no auth/header behaviour of the helper is lost.
5. Buttons disabled while a request runs and re-enabled in finally; a double submit cannot send two requests.
6. Caveat card present once, names the ungated paths; aria-live status, label tied to input.
7. Tests would fail without the change (mutate on a temp copy: show the form when liveTest fails; drop escaping) and no existing assertion was weakened.
Verify: node --check public/roles.js && node --test test/roles-ui.test.mjs test/settings-assembly-ui.test.mjs && bash -lc 'npm test' (expected 57 targeted, 2782 total). No browser here: say what you could not exercise.
