# Grading review

**The page: <https://siefkenj.github.io/grading-review/>**

`dist/review.html` is a single-file page for reviewing grading that an AI agent did on a blinded
PDF of exam scans (one made by the canvas-quiz-stats userscript's *Blinded PDF* tool). It needs no
server and no network. Open it straight from disk.

## The loop

```
review folder/
  review.html               copied from dist/
  <blinded PDF>.pdf          (not needed if ai-grading.js embeds it, as pdf.data)
  ai-grading.js             the agent writes it; the page reloads it every 2 s
  grading-feedback.json     the page writes it; the agent reads it
```

Give the agent the instructions. They are at the top of `review.html` (the
`<script type="text/markdown" id="ai-instructions">` element), and *AI instructions* in the page's
⋯ menu shows them. Open `review.html`, and open the PDF once: the browser keeps it.

Each question has two parts, each there if the agent gave it: the sidebar shows them under the
selected question as steps, **1 Rubric → 2 Marking**, each with where it stands, and a click on a
step opens it. Neither waits for the other.

1. **Rubric.** The agent reads every answer, then proposes the rubric, or assesses the one there
   is. Each item comes with its reasoning and examples: boxes cut from real answers, often a near
   miss among them. The agent also lists:
   - a **grading style**: *groups only* (every answer in a group; one grade and one comment per
     group), *groups + tailored comments* (one grade per group; comments for each answer), or
     *individual grading* (no groups). A group's answers are always graded together: never a
     grade of their own, and in a group style no answer left out of one. The page checks the
     marking against the style;
   - the groups it proposes, each scored by the rubric (its card stacks a few of its answers; a
     click shows them all, the least sure first, in a dialog titled with the group's name, its description under that; then
     whether you reviewed it, and under that how many answers it has and how many are of low
     confidence (a click on that shows them, blinking), a
     *View* box (a zoom slider, and *Extracted text*: *On scan*, each piece of the text the AI
     extracted drawn over the writing it was read from, where the agent said it is, and under the
     scan where it didn't say; *Beside*, as written, beside the scan; or
     *Off*; kept for next time) to the left of the group's rubric; *Select all* and *Comment…* on
     the line over the answers; only the answers scroll; ‹ › (or ← →) in its header, left of ✕, go to the other groups);
   - **questions for you**: *General* ones (how lenient an item should be, say), answered by an
     option or in words, and *Check my conclusion* spot checks (an answer beside the grade it
     gave, answered Yes, or No with the grade it should get), and **borderline cases** the rubric
     doesn't settle, each with the grade it would give (*Agree with the AI*, or *Decide…*: pick
     items, comment, or both). A panel counts them; a click goes through them in a dialog.

   When the PDF has a rubric, it is shown beside the proposed one, line for line (Original rubric
   → Proposed rubric): *Use original* or *Use proposed* (each can be undone), then edit the proposed side
   line by line; lines left out can be put back. You edit the rubric in place (wording, points; add, remove, reorder). Choose the grading
   style (the three-way toggle; the AI's suggestion is marked under its option, ▲ AI Suggested ▲). Then **Approve rubric**. *Export rubric* (⋯ menu) gives `rubric.json` for the
   userscript's *Rubric JSON* tool.
2. **Marking.** The agent transcribes and grades every answer, following the approved rubric once
   there is one. For each
   answer you see:
   - the scan, with the agent's annotations drawn as the grading site will draw them (the eye button on it shows
     the whole page, with the answer's annotations and extracted text on it, each with a toggle,
     and *‹ Back*);
   - its transcription, typeset (as written / tidied / LaTeX);
   - its grade, its score and the agent's reasoning.

   Answers of low confidence are outlined in red. A group's name is shown the same way everywhere, as a tag. Wherever there is more to scroll, a blue glow along that edge says so. Approve answers, or comment on an answer, an annotation, a
   transcription, a group, a question or the whole grading. *⌖ Pin* puts a comment at a place on
   the scan. A comment can suggest a grade or a group. *Download grading* (top bar) gives
   `offline-grading.json` (all of it, or only the approved answers) for the userscript's *Upload
   external grading* tool.

*Send to agent* (Ctrl+S) hands your feedback over, the best way there is:

1. **Straight to the agent**, if the page is served by the agent's own server (or `npm run dev`), or
   names it in its address (`?agent=http://localhost:8765`, below): the page finds it at
   `agent/hello` and posts the feedback to `agent/feedback`. The AI instructions give the protocol
   and a short Python server an agent can run in the review folder.
2. **Into the review's folder**, if you connected it (Chrome, Edge: ⋯ menu).
3. **As a file**: a dialog says where to put `grading-feedback.json` (beside `review.html`; it
   shows the folder's path) and has the download button.

When the page can reach the agent (ways 1 and 2), every change goes to it by itself, a moment
after you make it (after a pause, when typing in the rubric): the button says *Sending…* meanwhile,
and the comment buttons say *Send to agent*, not *Add feedback*. The agent waits for a quiet spell
before it reads, so it acts on whole batches. Otherwise feedback is sent when you click it. A
reload starts afresh, with no feedback; when the page is served by the agent, what you hadn't sent
goes to it as the page closes. Opened from disk, send it before you reload or close the page.

Every change you make — approvals, comments and replies, rubric choices and edits, loading a
feedback file — can be undone and redone, in order, from anywhere on the page (↶ ↷ in the header,
Ctrl+Z / Ctrl+Shift+Z); undoing takes you to where the change was. Typing in the rubric is one
change per pause; in a comment box you are still writing, Ctrl+Z is the browser's own. A change
that loses something (deleting a comment, *Use original* / *Use proposed*) says so, with *Undo*.

Ask the agent to act on it. It replies in `ai-grading.js`, and the page shows the new revision and
the replies. Approvals (of a rubric, or of an answer) that the agent's changes affect are marked
"changed since you approved".

The folder can be zipped and sent to a reviewer elsewhere. They extract it, review, and send back
`grading-feedback.json`.

## The published page

The page is also published on GitHub Pages (by CI, below), so a review folder needn't hold a copy
of it. Opened from there, it gets the review from:

- **the agent's server**, named in its address:
  `https://siefkenj.github.io/grading-review/review.html?agent=http://localhost:8765`. The agent runs
  `review-server.py` (in the AI instructions) with the page's address as its third argument
  (`python3 review-server.py 8765 127.0.0.1 https://siefkenj.github.io/grading-review/review.html`),
  which lets that page — and no other site — read the folder and send feedback, and prints that link
  for the reviewer. Browsers let a page on https reach `http://localhost`: Chrome asks once whether
  to allow it; Safari refuses (there, open the page from the agent's server).

  The page can't find the agent's port by itself (a public page may not go looking through this
  computer's ports): the link carries it, so the agent picks a free port and gives the link. Opened
  without one, the page says how to get one, with instructions to copy for the agent and a box for
  the port.
- **a saved copy**: *Download review.html* on the waiting page, into the review's folder, opened
  from there (as any copy of the page).
- **the review's folder** (Chrome, Edge): *Open the review's folder…* on the waiting page. The page
  reads `ai-grading.js` (every 2 seconds) and the PDF from it, and saves the feedback into it.
- **files opened by hand** (Firefox, Safari): *Open ai-grading.js…*, then the PDF; no reloading,
  and the feedback is downloaded.

The review never goes to GitHub: only the page's code comes from there.

## Why a script and not JSON

A page opened from `file://` may not `fetch` neighbouring files: Firefox and Chrome both refuse.
It may load them as `<script>`s, though, so `ai-grading.js` calls
`window.receiveAiGrading({...})`, and the page adds a fresh `<script src="ai-grading.js?t=…">`
every 2 seconds.

## Building

```
npm install
REVIEW_DIR=path/to/folder npm run dev   # http://localhost:5173/: the page with that review folder beside it
npm run build        # dist/review.html
npm test             # the tests in tests/ (Vitest's settings are in vite.config.ts)
npm run typecheck
```

The page is `src/review.html` (`src` is Vite's root); its build, `dist/review.html`, is what goes in
a review folder. `PAGES_URL=https://<owner>.github.io/grading-review/ npm run build` writes where it
is published into its AI instructions, for the link an agent gives the reviewer.

`.devcontainer/` is the environment to build and test in (Node.js 26). CI
(`.github/workflows/pages.yml`) type-checks, tests and builds in it on every push and pull request,
and publishes the page to GitHub Pages from `main` (with an `index.html` that opens it); the
repository's Pages must be set to deploy from GitHub Actions. Each run also keeps `review.html` to
download.

The dev server serves the page over HTTP rather than from disk, with the review folder's files
(`ai-grading.js`, the PDF, `grading-feedback*.json`) beside it, read afresh on each request.
`ai-grading.js` is polled just as it is from disk. Served over HTTP, the page fetches the PDF from
beside it instead of asking for it (from any web server, not only the dev server). Feedback is
sent straight to the dev server, which writes `grading-feedback.json` into the review folder (it
acts as the agent's server). It does so for the published page too
(`…/review.html?agent=http://localhost:5173`): it lets GitHub Pages' origin, or those in
`PAGE_ORIGIN` (comma-separated), read the folder and send feedback, as `review-server.py` does.

`src/grading/` holds what the page shares with the tools that make the blinded PDF and upload its
grading (in canvas-quiz-stats), copied from them, with each file's header saying from where:

- the offline-grading format and the checks the upload tool runs on it;
- its rendering of Markdown and math (Temml);
- its drawing of annotations;
- its wording of the format's rules;
- the rubric file's format.

pdf.js (its legacy build) is inlined, and its worker runs from a blob, as a classic script: Chrome
won't start a module worker for a `file://` page.
