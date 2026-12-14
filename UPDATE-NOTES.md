# BunkSafe v14: exclude a subject from the total attendance (only files changed since the last version)

Unzip over your repo root, keeping the folders. Then run supabase/migrations/006_exclude_from_total.sql in the Supabase SQL editor (after 005; run once for web + Android).

- Subject form (Manager tab): new "Count in total attendance" checkbox. Untick it for mentoring, self learning, etc.
- Such a subject is still tracked on its own (own card and percentage, tagged "not in total") but is left out of the
  Combined / Theory / Practical totals, the Today overall figure, exports and the PDF report.
- Backups keep the setting. Before migration 006 everything works as before; ticking the option shows a message naming the missing migration.
- Notifications and the leave planner still use each subject's own minimum, so set an excluded subject's Min % to 0 if you don't want alerts for it.
