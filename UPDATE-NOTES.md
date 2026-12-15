# BunkSafe v16: university table + fix totals (only files changed since v15)

Unzip over your repo root, keeping the folders. Then run supabase/migrations/007_subject_adjustments.sql in the Supabase SQL editor
(after 006; run once for web + Android). Until then the new table works, but saving a correction shows which migration is missing.

- Analytics > "University table": the same layout as the university portal (Subject | Total | Present | %), one table per
  Theory and Practical, with each Total row and the Overall figure, so you can compare line by line. Percentages below the
  minimum are red and underlined like on the portal.
- Pencil on a row: type the Total and Present the university shows, or tap "Class I attended" / "Class I missed" / "Remove a class"
  for a left-out or extra class. BunkSafe stores only the difference as a correction on top of your daily marks, so your marks are
  untouched and later marks keep working. "Remove correction" undoes it.
- Corrections count everywhere: cards, totals, Today, leave planner, alerts, CSV/PDF export and backups.
