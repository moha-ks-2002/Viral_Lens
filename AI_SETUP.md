# AI setup

**Tools:** TODO: list what you actually used (e.g. Claude, Claude Code, Cursor).
**Project rules given to the AI:** [CLAUDE.md](CLAUDE.md).
**Main prompts:** TODO: paste the 3-5 prompts that shaped the design (e.g. the requirements-to-design mapping, the data-layer rules, the test plan).

## One place the AI was wrong, and how it was caught

TODO: replace this section with something from **your own** run. Two real examples from generating this codebase,
use one only if it matches what happened in your process, otherwise write your own:

1. **PDF tables.** The first parser used a fixed horizontal-gap threshold to split table cells. Running it on a real
   generated PDF produced `| Team | 25 | 500 GB 149 |`: two cells fused into one, which would have made the app confidently
   quote a wrong number. Caught by running the parser on an actual table PDF and reading the output (not by a unit test
   with hand-written input). Fixed by detecting columns from alignment across consecutive rows, and re-checking on the same PDF.
2. **Delete didn't mean delete.** Re-uploading a file flagged old chat answers as stale but left their quoted text
   behind, and deleting the document afterwards didn't remove those answers. Caught by an end-to-end test that deletes a
   document after replacing it and asserts the chat history is empty. Fixed by re-pointing stale answers at the new version
   so they are deleted with it.
