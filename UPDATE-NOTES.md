# BunkSafe v15: Analytics tab now fits phone screens (only file changed since v14)

Unzip over your repo root.

Cause: a long subject name stretched the single-column list wider than the screen (the page scrolled sideways), so the cards were cut off.
- Cards now stay inside the screen width; names wrap to two lines instead of being cut off.
- The "Not in total" tag moved under the name; the "Count OD as attended" pill wraps under the title on narrow phones.
- Summary tiles use a slightly smaller number on small phones and say "1 subject" correctly.
