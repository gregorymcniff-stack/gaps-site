# House rules for this repo

Greg is not a developer. Claude makes every change to this site; Greg never edits HTML himself.

## Before you start
- Read STATUS.md if it exists. Keep it updated as you work (what changed, what's next), not just at the end.
- Pull the latest `main` first. Pushing to `main` publishes the live site through Netlify.

## How to work
1. Change only what Greg asked for. Keep the existing design, wording and layout otherwise.
2. Verify names, dates, titles and links against the source; never guess.
3. Check the page before pushing: it renders, links work, no console errors.
4. After pushing, confirm the Netlify deploy succeeded and the live site shows the change.
5. One file for each thing. Update existing files; never leave duplicate or stray files.
6. Never commit passwords, keys, personal contact details or private notes.
7. CLAUDE.md and STATUS.md must never be served on the live site (the `_redirects` rule or the publish folder keeps them off).

## How to talk to Greg
- Short and plain: key takeaways first, three steps or fewer, one question at a time.
- Do everything you can yourself; hand Greg only the steps you truly can't do.
- End with a short status: 🟢 done / 🟡 in progress / 🔴 needs Greg.
