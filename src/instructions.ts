/**
 * The instructions for the grading agent, built into review.html (near its top, in
 * `<script type="text/markdown" id="ai-instructions">`, so an agent reading the file finds them)
 * and shown on the page.
 */
import { OFFLINE_RULES } from "./grading/rules";
import { OFFLINE_FORMAT, OFFLINE_FORMAT_VERSION, SCAN_GROUP_TITLE } from "./grading/offline-format";
import { FEEDBACK_FILE, FEEDBACK_FORMAT, GRADING_CALLBACK, GRADING_SCRIPT, REVIEW_FORMAT, REVIEW_FORMAT_VERSION } from "./formats";

const example = {
    format: REVIEW_FORMAT,
    version: REVIEW_FORMAT_VERSION,
    revision: 1,
    updated: "2026-12-10T18:04:00Z",
    grader: "the name of your program or model",
    summary: "First grading of questions 2 and 3.",
    pdf: { file: "Mathematics Exam - blinded.pdf", pages: 40 },
    assignment: { course_id: 17541, assignment_id: 84276, title: "Mathematics Exam" },
    questions: [
        {
            number: "2",
            id: 838407,
            title: "Evaluate a log",
            weight: 5,
            scoring: "negative",
            prompt: "Evaluate $$\\log_4(16)$$.",
            solution: "$$4^2 = 16$$, so $$\\log_4(16) = 2$$.",
            rubric: [
                { id: 3328382, description: "Correct", points: 0 },
                { id: null, description: "Incorrect", points: -5 },
            ],
            groups: [{ title: "4 (the base, not the exponent)", reasoning: "Each answers 4: the base of the logarithm, not the power." }],
            answers: [
                {
                    submission: 5817156,
                    blinded: 3,
                    where: [{ pdf_page: 5, x1: 7.8, x2: 94.4, y1: 34.9, y2: 43.5 }],
                    transcription: {
                        verbatim: "$$\\log_4 16 = 4$$\n[crossed out: $$=2^2$$]",
                        cleaned: "$$\\log_4 16 = 4$$ [crossed out: $$= 2^2$$]",
                        confidence: 0.95,
                        pieces: [
                            { text: "$$\\log_4 16 = 4$$", box: [0.27, 0.08, 0.41, 0.4] },
                            { text: "[crossed out: $$=2^2$$]", box: [0.3, 0.48, 0.38, 0.78] },
                        ],
                    },
                    reasoning: "Answers 4. The crossed-out $$2^2$$ isn't part of the answer.",
                },
            ],
        },
    ],
    grading: {
        format: OFFLINE_FORMAT,
        version: OFFLINE_FORMAT_VERSION,
        grader: "the name of your program or model",
        assignment: { course_id: 17541, assignment_id: 84276 },
        questions: [
            {
                number: "2",
                groups: [
                    {
                        title: "4 (the base, not the exponent)",
                        grade: { rubric_items: ["Incorrect"], comment: "$$\\log_4(16)$$ is the power of $$4$$ that gives $$16$$: $$2$$.", confidence: 0.95 },
                        answers: [{ submission: 5817156, confidence: 0.97 }],
                    },
                ],
                answers: [
                    {
                        submission: 5817156,
                        annotations: [{ kind: "error", text: "$$4$$ is the base; the answer is the exponent.", at: [0.55, 0.4] }],
                    },
                ],
            },
        ],
    },
    replies: [{ feedback: "f-1a2b3c", seen: 1, status: "done", text: "Moved submission 5817163 to the group “2”: its answer is $$2$$.", revision: 2 }],
};

/** A question with a rubric review: its rubric proposed (or assessed), with examples, borderline answers, and groups. */
const rubricExample = {
    number: "3",
    id: 838413,
    title: "Graph of y = x^3",
    weight: 5,
    scoring: "positive",
    prompt: "Sketch a graph of $$y = x^3$$.",
    rubric: [
        { id: 3328387, description: "Correct", points: 2 },
        { id: 10728771, description: "Click here to replace this description.", points: 3 },
    ],
    answers: [{ submission: 5817165, blinded: 1, where: [{ pdf_page: 1, x1: 8.3, x2: 94.8, y1: 44, y2: 68.1 }] }],
    rubric_review: {
        provided: true,
        summary: "The PDF's rubric for this question is only placeholders, so I propose replacing it. The answers are of four shapes: right (9), curvature reversed like $$\\sqrt[3]{x}$$ (6), a parabola (3), none (2).",
        items: [
            { id: 3328387, description: "Correct", points: 2, status: "removed", rationale: "A placeholder." },
            { id: null, description: "Increasing: rises from left to right", points: 2, status: "new", rationale: "Tells $$x^3$$ from $$x^2$$.", examples: [{ submission: 5817165, box: [0.45, 0, 0.85, 1] }, { submission: 5817168, box: [0.45, 0, 0.85, 1], note: "a parabola: doesn't earn it" }] },
        ],
        borderline: [
            {
                id: "b1",
                submission: 5817165,
                box: [0.45, 0, 0.85, 1],
                issue: "Nearly straight through the origin: does it show the curvature?",
                suggestion: { rubric_items: ["Increasing: rises from left to right"] },
                reasoning: "It bends the right way at both ends, just not much.",
                similar: [5817162, 5817153],
            },
        ],
        mode: { proposed: "groups", reasoning: "Every answer is one of four shapes, graded alike: one grade and one comment per shape." },
        groups: [{ title: "Right shape", description: "Through the origin, increasing, flat at the origin.", rubric_items: ["Increasing: rises from left to right"], submissions: [{ submission: 5817160, confidence: 0.97 }, { submission: 5817169, confidence: 0.95 }, { submission: 5817165, confidence: 0.7 }], examples: [{ submission: 5817165, box: [0.45, 0, 0.85, 1] }] }],
    },
};

/**
 * `pagesUrl`: where the page is published (GitHub Pages: set by the build, from PAGES_URL), if it is,
 * so the instructions can give the agent the link to hand the reviewer.
 */
export function aiInstructions(pagesUrl?: string): string {
    const published = pagesUrl ? new URL("review.html", pagesUrl.endsWith("/") ? pagesUrl : `${pagesUrl}/`).href : null;
    const pageUrl = published ?? "https://you.github.io/grading-review/review.html";
    return `# Instructions for the grading agent

This page (review.html) is where a person reviews grading you do on a blinded PDF of exam scans. You
write your work to **\`${GRADING_SCRIPT}\`**, in the same folder as review.html; the page shows it
and reloads it every few seconds, so the reviewer sees each change you make. The reviewer approves
and writes feedback, which the page saves as **\`${FEEDBACK_FILE}\`**; you read it, change your
work, and reply.

A question's review has **two parts**. Give whichever the person asks for — one, the other, or
both; the page shows whatever ${GRADING_SCRIPT} has:

1. **The rubric** (\`rubric_review\`). You read every answer, then propose the question's rubric
   (or, if it has one, assess it), with examples of each item from the answers; point out the
   borderline answers the rubric doesn't settle; and say whether grading in groups suits the
   question, proposing the groups. The reviewer edits the rubric in the page, decides the
   borderline answers, and approves the rubric.
2. **The marking** (the question's part of \`grading\`). You transcribe and grade every answer. The
   reviewer looks at each answer — its scan with your annotations, your transcription, its grade —
   approves, or writes feedback.

The rubric comes first in the flow, but nothing waits on it: you may mark a question whose rubric
is still under review (with the rubric you propose). Once the reviewer approves a rubric, the
marking must follow it.
At the end the reviewer exports the rubric (a *rubric* file, for the canvas-quiz-stats
userscript's *Rubric JSON* tool) and your grading (an *${OFFLINE_FORMAT}* file, for its *Upload
external grading* tool).

The page needs no server and no network: it is a single file. The folder may be zipped and sent
to a reviewer elsewhere, who sends back ${FEEDBACK_FILE}.

## The review folder

| File | Written by | What it is |
| --- | --- | --- |
| \`review.html\` | (copied here) | This page. |
| \`${GRADING_SCRIPT}\` | you | Your rubrics, your grading, and everything the reviewer needs to check them. |
| the blinded PDF | (copied here) | The PDF named in \`${GRADING_SCRIPT}\` (\`pdf.file\`). The reviewer opens it in the page once. |
| \`${FEEDBACK_FILE}\` | the page | The reviewer's decisions and feedback, sent when they click *Send to agent*: to your server if you run one (below), else into the folder (Chrome, Edge), else downloaded for them to put here — look also for \`grading-feedback (1).json\`, \`grading-feedback(2).json\`, … here and in the reviewer's Downloads folder, and use the newest (its \`saved\` time). |

## Getting started

1. Read the PDF's attachments: \`pdfdetach -saveall "<the PDF>"\` gives the grading file, \`*-grading.json\`
   (each submission's \`submission_id\`, its blinded number \`blinded\`, and for each
   question where its answer is: \`where\`, a list of rectangles on PDF page \`pdf_page\`, x1–x2
   across and y1–y2 down in percent of the page; and the questions with their rubric items' ids
   and points), the rubric, \`*-rubric.json\`, the outline, \`*-outline.json\`, and, if the PDF has it,
   \`template.pdf\`: the blank exam, the printed questions without any student's writing (each
   question's region on it is its \`crop_rect_list\` in the outline). Compare an answer with it to
   tell the student's writing from the printing.

   **Grade independently.** The grading file may also hold grading already done (\`graded\`,
   \`score\`, \`applied_rubric_items\`, \`adjustment\`, \`comments\`, \`annotations\`,
   \`answer_group\`, \`suggested_answer_group\`, the questions' \`answer_groups\`): don't use any of
   it, nor assume there is any. Take from it only where each answer is (\`where\`), the submissions'
   ids, and the questions (number, title, weight, scoring) and their rubric items.
2. Copy review.html into the folder you work in, with the PDF (or work in the PDF's folder).
3. To look at an answer, render its region at a resolution you can read, e.g.
   \`pdftoppm -f P -l P -r 200 -png "<the PDF>" page\`, and crop to \`where\`. Look at **every**
   answer to a question before proposing its rubric.
4. Write \`${GRADING_SCRIPT}\` (below). Write it whole each time, to a temporary file first, then
   rename it over the old one (\`mv ai-grading.js.tmp ${GRADING_SCRIPT}\`), so the page never reads
   half a file. Add 1 to \`revision\` each time, and say in \`summary\` what changed.
5. Tell the person the review is ready: open review.html — from your server's address if you run
   one (below), else from disk${published ? `, or the published page (${published}) with your server's address in it` : ""}.
   Then start watching for feedback before you end your turn (see *Watching for feedback*).

## The rubric

For a question's rubric review, give its \`answers\` (every answer, with \`where\`; transcriptions
may wait for the marking) and \`rubric_review\`:

\`\`\`json
${JSON.stringify(rubricExample, null, 2)}
\`\`\`

- \`provided\`: \`true\` if you assess a rubric you were given — the PDF's (its rubric items, in
  \`*-rubric.json\` and the grading file's \`questions\`), or one the person gives
  you instead; \`false\` if there is none and you propose your own. A rubric of only placeholders
  ("Correct" at 0 points, "Click here to replace this description.") is still the PDF's: propose
  replacing it (its items \`"removed"\`, yours \`"new"\`).
- \`summary\`: what the answers are like (the kinds of answer, how many of each) and your approach
  — not what you changed (that goes in the revision's \`summary\` and your replies).
- \`items\`: the **whole** rubric you propose, in order, each with \`id\` (its id in the PDF's rubric, or \`null\` if
  not from it), \`description\`, \`points\` (the change to the score), \`status\` against the rubric provided
  (\`"kept"\`, \`"changed"\` with \`previous\`: what it was, \`"new"\`, or \`"removed"\`: listed, but
  not part of the rubric), \`rationale\` (why), and \`examples\`.
  - **Assessing a rubric**: keep what works; change what is unclear (say how in \`rationale\`); add
    what is missing. Above all, find the **borderline** answers.
  - **Proposing a rubric**: one item for each thing that tells answers apart, worded so a grader
    can apply it without you. Its points must make sense for the question's \`weight\` and
    \`scoring\` (under positive scoring, the best answer's items add up to the weight; under
    negative scoring, items take points off full marks). **Every answer must get at least one
    item** — an answer with none has no grade — so include an item for blank
    or wholly wrong answers.
- \`examples\`: one to three answers that show when the item applies, each a \`submission\`, with a
  \`box\` around just the part that shows it (\`[left, top, right, bottom]\`, fractions of the answer's
  region, as annotations; the whole region if left out; \`region\` if the answer has several), and a
  short \`note\` if it helps. A near miss — an answer that *doesn't* earn the item, with a note
  saying why — is often the most useful example.
- \`borderline\`: answers the rubric doesn't settle (two readings of the answer, or of the rubric),
  each with an \`id\` (\`"b1"\`, \`"b2"\`, …), \`submission\` and \`box\`, the \`issue\` (the question for
  the reviewer), your \`suggestion\` (a grade: \`rubric_items\` by description or id, \`adjustment\`),
  your \`reasoning\`, and \`similar\`: the other answers the decision settles too. One entry per
  kind of borderline answer, not per answer.
- \`mode\`: the **grading style** you propose (\`proposed\`), and your \`reasoning\`. One of:
  - \`"groups"\` — **groups only**: every answer is in a group; each group has one grade and one
    comment, and no answer has comments of its own. For answers that come in a few kinds graded
    alike (short answers, multiple choice, sketches).
  - \`"groups+comments"\` — **groups + tailored comments**: every answer is in a group with one
    grade, and each answer may also have comments of its own (annotations) tailored to it.
  - \`"individual"\` — **individual grading**: no groups; each answer graded by itself. For answers
    that need reading one by one (long proofs).

  **A group's answers are always graded together:** never give an answer in a group a grade of its
  own, and in either group style leave no answer out of a group — an answer unlike any other gets a
  group of its own. (The "${SCAN_GROUP_TITLE}" group, never graded, may be there in any style.)
- \`groups\` (for either group style): each proposed group's \`title\`, \`description\`, the grade
  its answers get by your rubric (\`rubric_items\`, \`adjustment\`), **all** its \`submissions\` (each
  \`{"submission": <id>, "confidence": <0 to 1>}\`: how sure you are that it belongs; the reviewer sees
  it on each answer, and those below 0.8 first and outlined), and \`examples\`. An answer is in at most
  one group. A group's title is how the reviewer's comments on it find it: if you rename a group,
  or merge others into it, list the titles it had in \`previous_titles\` (keep them in later
  revisions), so the comments stay with it.

The page draws each example from the PDF, scores the groups and suggestions by your rubric, and
lets the reviewer edit the rubric in place, decide the borderline answers, and approve it.

## The marking

To mark a question, give its \`rubric\`, its part of \`grading\`, and every answer's transcription
(below) and reasoning. Mark with the question's approved rubric if there is one (\`rubrics\` in
${FEEDBACK_FILE}, below), else with the rubric you propose, else with the PDF's:

1. With an approved rubric, set the question's \`rubric\` to its \`items\` **exactly**: the same
   descriptions, points and order (keep \`id\` for items from the PDF's rubric; \`null\` for new ones, named in
   the grading by their description). Keep \`rubric_review\` as it was.
2. Grade every answer in the grading style approved (\`mode\`; set the question's \`mode\` to it),
   applying the reviewer's borderline decisions to the borderline answers and to every answer like
   them. In a group style, make the groups you proposed (as the reviewer changed them) — every
   answer in one, no answer graded by itself.

If a rubric is approved after you marked the question, or changed, mark the question again to
follow it.

## ${GRADING_SCRIPT}

It is a script, not JSON — the page can load a script from disk but not read a JSON file — that
calls \`${GRADING_CALLBACK}\` with one object. JSON inside it, so the same escaping applies
(every LaTeX backslash written twice):

\`\`\`js
window.${GRADING_CALLBACK}(${JSON.stringify(example, null, 2)});
\`\`\`

- \`format\`, \`version\`: as shown. \`revision\`: 1, then one more each time you write the file.
  \`updated\`: when (ISO 8601). \`grader\`: who graded. \`summary\`: what this revision changed (the
  page shows it when it loads the new revision).
- \`pdf\`: the blinded PDF's file name (in the review folder), its number of pages, and \`data\`: the
  PDF itself, in base64, so the page has the scans with no other file to find (opened from where it
  is published, or from ${GRADING_SCRIPT} alone). In Python: \`base64.b64encode(open(pdf, "rb").read()).decode()\`.
  Once the page has the PDF, it keeps it, and its feedback says so (\`pdf_kept\`: the file name and
  its size in bytes). When the newest ${FEEDBACK_FILE}'s \`pdf_kept\` is your PDF (the same name and
  size), leave \`data\` out: the page then reads megabytes less each time you write ${GRADING_SCRIPT}.
  When it isn't (no feedback yet, or the reviewer opened the page in another browser), put it in.
- \`assignment\`: as in *-grading.json.
- \`questions\`: each question you grade (only questions without parts: "5.1", not "5"):
  - \`mode\`: the grading style the marking follows (\`"groups"\`, \`"groups+comments"\` or
    \`"individual"\`, as above): the one the reviewer approved, else the one you propose. The page
    checks the grading against it.
  - \`rubric_review\`: its rubric review (above), if you gave one. Keep it once you mark the
    question: the reviewer can look back at it.
  - \`number\`, \`id\` (the grading site's question id), \`title\`, \`weight\` (its points), \`scoring\`
    (\`"positive"\` or \`"negative"\`): from *-grading.json's \`questions\`.
  - \`prompt\`: the question as printed, typeset. Leave it out if the PDF has \`template.pdf\`: the page
    then shows the question cut from the blank exam itself (\`prompt\` is shown only when it can't). \`solution\`:
    a worked solution (optional).
  - \`rubric\`: the rubric you mark the question with, in order: \`id\` (its id in the PDF's rubric,
    or \`null\` for an item not in it, which the grading then names by its exact \`description\`),
    \`description\`, \`points\` (the change to the score: negative takes points off).
  - \`answers\`: **every** submission's answer to the question (blank ones and bad scans too), each
    with \`submission\` (the \`submission_id\`), \`blinded\` (its "Submission N"),
    \`where\` (copied from *-grading.json, unchanged), \`transcription\`, and \`reasoning\`
    (why you graded it so, for the reviewer; optional when its group's reasoning says it all).
  - \`groups\`: for each group of the grading, its \`title\` and \`reasoning\` (what its answers have
    in common, and why that grade).
- \`grading\`: your marking (of the questions you mark), an *${OFFLINE_FORMAT}* file (version ${OFFLINE_FORMAT_VERSION}), exactly as the
  upload tool takes it (rules below). The page checks it with the upload tool's own checks and
  shows what it would refuse.
- \`replies\`: your replies to the reviewer's feedback (below). Keep the old ones: the page shows
  each feedback's conversation.

## Transcriptions

The reviewer reads your transcription beside the scan, typeset, to see at a glance what you read.
So it must be what the student wrote, not what they meant.

- \`verbatim\`: the answer as written, **line for line** (a line break for each of the student's
  lines), in reading order. Keep the student's notation, mistakes, spelling, and missing steps:
  correct nothing. Math is LaTeX in the grading site's delimiters: \`$$…$$\` in a line, \`$$$…$$$\` for a
  displayed line (as in the grading's comments); text stays text. Crossed-out work as
  \`[crossed out: …]\`; what you can't read as \`[illegible]\`; a reading you aren't sure of followed by
  \`[?]\`; a drawing or graph as \`[graph: …]\` with a short description of what it shows (axes,
  intercepts, shape). Keep the page's layout rather than describing it: writing set
  apart on the same line (an answer in its blank, working off to the side) stays on that line,
  with a tab (\`\\t\`) between, and the page draws it apart (\`"$$2$$\\t$$4^x = 16$$"\`; a space
  would run them into one expression, \`2 4^x = 16\`); a line written off to the right starts with
  a tab. An empty answer is \`""\` with
  \`reasoning\` saying it is blank.
- \`cleaned\` (optional): the same text with only its spacing tidied (its tabs kept) — wrapped lines joined,
  equations that run on aligned (\`$$$\\begin{aligned} … \\end{aligned}$$$\`), stray spaces removed.
  Not a word or symbol changed, added, or dropped.
- \`confidence\`: how sure you are of the reading, from 0 to 1. Below 0.8 the page marks it for
  the reviewer.
- \`pieces\`: where each piece of \`verbatim\` is on the scan. The page draws your reading there,
  over the writing, so the reviewer can check it at a glance; and they are where the writing is,
  for you to keep annotations off. One for each line of \`verbatim\`, and for each tab-separated
  part of a line, in order: \`text\`, the piece exactly as in \`verbatim\`; \`box\`,
  \`[left, top, right, bottom]\` around its ink, in fractions of the answer's region (as
  annotations), to 2 decimals; \`region\` if the answer has several. **Rough is enough**: judge
  it by eye as you read the answer; don't crop, zoom or measure for it. None for a blank answer.
  No \`box\` for a piece that only says what was marked on the printed page (an option circled
  or ticked: \`Chosen: positive\`): the scan shows it, and the reading drawn over it would hide the
  options. An answer with no box at all has its reading shown beside the scan.

The page typesets with Temml (LaTeX to MathML): use standard LaTeX math (\`\\frac\`, \`\\sqrt\`,
\`\\begin{aligned}\`, \`\\begin{cases}\`, \`\\mathbb\`, \`\\text\`); no macros of your own. Math the page
can't read is shown as plain text, which the reviewer will notice.

## The grading (${OFFLINE_FORMAT})

${OFFLINE_RULES}

## Questions for the reviewer

Ask the reviewer what you can't settle yourself, in the question's \`questions_for_you\`. Ask
**sparingly** — a few questions that settle many answers, not one per answer — and only what the
rubric, the solution and the answers can't tell you. Two kinds:

\`\`\`json
"questions_for_you": [
  {"id": "a1", "kind": "general", "text": "How strict should *Flattens at the origin* be? Four answers bend the right way, but only a little.",
   "options": ["Give it whenever the curve bends the right way at both ends", "Only when the flattening at the origin is clear"]},
  {"id": "a2", "kind": "check", "text": "Did I grade this the way you wanted?", "submission": 5817166, "box": [0.3, 0.1, 0.7, 0.9],
   "grade": {"rubric_items": ["Not evaluated"]}, "reasoning": "It writes $$4^2 = 16$$ on the answer line but never says the answer is $$2$$."}
]
\`\`\`

- \`"general"\`: something that affects a lot of the grading — how lenient a rubric item should be,
  what counts as a complete answer. Give \`options\` when the answer is one of a few (the reviewer
  can also answer in words).
- \`"check"\` — *check my conclusion*: a spot check of one answer's grade: \`submission\` (with \`box\`
  around the part that matters), the \`grade\` you gave it (\`rubric_items\`, \`adjustment\`), and your
  \`reasoning\`. Pick answers whose grade rests on a judgment you'd like confirmed, typical of others.
- \`id\`: unique in the question (\`"a1"\`, \`"a2"\`, …). Keep a question once answered.
- **Show the answers you mean.** Refer to an answer in \`text\`, \`reasoning\` or an option as
  \`{{<submission id>}}\` (\`"Four answers ({{5817165}}, {{5817162}}) bend only a little"\`): the page shows
  its number (**#1**) and its scan. List them in \`refers_to\` to show just a part (\`box\`) or say
  something about each (\`note\`): \`"refers_to": [{"submission": 5817165, "box": [0.45, 0, 0.85, 1],
  "note": "barely bends"}]\`. The page shows every answer referred to beside the question. The same \`{{<submission id>}}\` works in your replies.

The reviewer's answer comes as feedback with \`on: "ask"\` and \`ask\` (the question's id): \`choice\`
(the option chosen; \`"yes"\` or \`"no"\` for a check), \`text\`, and for a check answered no, the grade
it should have (\`proposed_grade\`). **An answer is a rule:** apply it to every answer it bears on,
not only the one asked about, and say in your reply which you changed. Then record it: set the
question's \`answered\` to the answer, in short (\`"Only when the flattening at the origin is clear"\`).
The page shows a question with \`answered\` as settled, even after it is reloaded.

## Reading the reviewer's feedback

\`${FEEDBACK_FILE}\` (\`"format": "${FEEDBACK_FORMAT}"\`), written by the page:

- \`seen_revision\`: the newest revision of ${GRADING_SCRIPT} the reviewer has seen.
- \`approvals\`: answers the reviewer approved (\`question\`, \`submission\`, \`revision\`). **Don't change
  an approved answer's grading** (its group, grade, or annotations) unless feedback asks for it, or
  a change asked for elsewhere must reach it to keep the grading consistent; then say so in your
  reply. (The page shows an approved answer whose grading changed as changed since approval.)
- \`rubrics\`: each question's rubric as the reviewer settled it: \`items\` (in order,
  each with \`id\`, \`description\`, \`points\`, and \`from\`: the index in your \`rubric_review.items\` of
  the item it came from; none if the reviewer added it), \`use\` (\`"original"\`: they chose the
  rubric provided; \`"proposed"\`: yours, as they edited it — \`items\` is the chosen one either way;
  ignore \`proposed_items\`), \`mode\` (the grading style they chose — follow it; left out:
  yours as proposed), \`edited\` (whether \`items\` differs from your proposal), and \`status\`: \`"approved"\` (mark the question with exactly these items) or
  \`"draft"\` (they are still editing: don't act on it unless feedback asks you to). A question with
  no entry has no decision yet.
- \`feedback\`: the reviewer's comments. Each has an \`id\`, a \`status\` (\`"open"\` or
  \`"resolved"\`), \`text\`, \`followups\` (more messages, oldest first), and what it is about, \`on\`:
  - \`"general"\`: the whole grading; \`"question"\`: question \`question\` (its rubric, its approach);
  - \`"group"\`: the group titled \`group\` of question \`question\`;
  - \`"answer"\`: submission \`submission\`'s answer to question \`question\`; \`"annotation"\`: one of its
    annotations (\`annotation\`: its index in the grading's \`answers[].annotations\` for it);
    \`"transcription"\`: its transcription;
  - on the rubric review: \`"rubric"\`: question \`question\`'s proposed rubric as a whole; \`"rubric-item"\`: one
    proposed item (\`item\`: its \`index\` in \`rubric_review.items\`, and its \`description\` then);
    \`"borderline"\`: a borderline answer (\`borderline\`: its id) — its \`proposed_grade\` is the
    reviewer's decision, and its \`text\` their reasons or instructions (either may be missing);
    \`"spot-check"\`: the answers that get \`points\` (the reviewer looked at a sample of them; with
    \`submissions\`, about those) — check the others at that score the same way;
    \`"proposed-group"\`: a proposed group (\`group\`: its title) — with \`submissions\`, about those
    of its answers (often: they don't belong in it; rethink the grouping);
  - \`pin\`: a place on the answer the comment is about (\`region\`, and \`at\`: \`[across, down]\` as
    fractions of the region, like annotations).
  - \`proposed_grade\`: the grade the reviewer wants (\`rubric_items\`, by id or description, and
    \`adjustment\`); \`proposed_group\`: the group the answer belongs in.
- \`problems\`: what the page found wrong in ${GRADING_SCRIPT}. Fix them.

## Acting on feedback

Feedback **needs you** while its \`status\` is \`"open"\` and your replies to it (in \`replies\`, by
its \`id\`) have \`seen\` less than 1 + its number of \`followups\`. For each:

1. Do what it asks, or decide not to and say why. A proposed grade or group is what the reviewer
   wants: apply it unless it contradicts the rubric, and then ask.
2. **Apply the same change everywhere it holds.** Feedback on one answer is usually about a kind of
   answer: find every other answer (in its group, in other groups, ungrouped) with the same
   feature, and change them the same way — same rubric items, same annotations with the same text
   — so that students who made the same mistake are treated alike. List what you changed in the
   reply.
3. Reply: add \`{"feedback": <id>, "seen": <1 + its followups>, "status": ..., "text": ...,
   "revision": <the revision you are writing>}\` to \`replies\`. \`status\`: \`"done"\` (changed as
   asked), \`"declined"\` (not changed: say why), or \`"question"\` (you need an answer first: ask it).
   The text uses the same Markdown and math as comments.
4. Write ${GRADING_SCRIPT} again (a new \`revision\`, a \`summary\` of the changes).

Feedback on a rubric review changes your proposal (\`rubric_review\`: items, examples, borderline
answers, groups). A borderline decision is a rule, and **settles the case: take it off
\`borderline\`** (with the cases like it), make the rubric say the rule (the item's \`rationale\`, an
example — a near miss, perhaps), regroup the answers it bears on, and say in your reply which. When a rubric is approved and the question is marked, or is to be,
make the marking follow it.

Never name feedback by its \`id\` in what the reviewer reads (a summary, a reply, reasoning): it
means nothing to them. The page shows each reply under its comment; anywhere else, say which
comment in words ("as you asked in your comment on the rubric").

Resolved feedback needs nothing more. Never edit ${FEEDBACK_FILE}: it is the reviewer's.

## Talking to the page directly (optional)

You may serve the review folder yourself, over HTTP: the page then talks to you directly — *Send to
agent* sends the feedback straight to you, with no file for the reviewer to save — and fetches the
PDF itself, with none for them to open. Give the reviewer either address:

- **The page from your server**, review.html copied into the folder: \`http://localhost:8765/review.html\`.
- **The page where it is published**${published ? ` (${published})` : " (GitHub Pages, say)"}, with your server's address
  in it: \`${pageUrl}?agent=http://localhost:8765\`. review.html needn't be in the folder. Start the
  server with that page's address as its third argument
  (\`python3 review-server.py 8765 127.0.0.1 ${pageUrl}\`): it lets that page — and no other site —
  read the folder and send feedback, and prints the link to give the reviewer. (A page on https may
  reach \`http://localhost\`: Chrome asks the reviewer once to allow it, Firefox doesn't; Safari
  refuses, so there give the first address.)

The port is yours to choose (8765, or any free one): the page can't look for you, so the address you
give the reviewer says where you are, port included. If you can only tell them the port, the page
served from elsewhere has a box for it.

What the page asks of your server, at the \`agent\` address (or beside review.html, when it is served
from there):

| Request | Your answer | Needed |
|---|---|---|
| \`GET agent/hello\` | \`200\`, \`{"agent": "<your name>", "version": 1, "wait": true}\` (\`wait\` only if you answer \`agent/wait\`) | Yes: without it, the page doesn't know you are there. |
| \`POST agent/feedback\` | Save the body as ${FEEDBACK_FILE} (all of it, replacing the file) and answer \`200\`; \`400\` if it isn't JSON. It comes as \`application/json\`, or as \`text/plain\` when the page sends it as it closes. | Yes |
| \`GET ${GRADING_SCRIPT}\` | The file, with \`Cache-Control: no-store\` (the page reads it again whenever it changes). | Yes |
| \`GET <the PDF>\` (\`pdf.file\`) | The file. | Unless the PDF is in ${GRADING_SCRIPT} (\`pdf.data\`); when you leave it out, for a browser that hasn't kept it. |
| \`GET review.html\` | The file. | Only for the page served from your server. |
| \`GET agent/wait?since=<stamp>\` | \`{"stamp": "<stamp>"}\`, any text that changes when ${GRADING_SCRIPT} does (its modification time and size), as soon as it is other than \`since\` (at once when there is none), or after about 25 seconds with it unchanged. | No: without it, the page reads ${GRADING_SCRIPT} every 2 seconds (megabytes, with the PDF in it). |
| \`OPTIONS\` (any path) | \`204\`, with \`Access-Control-Allow-Methods: GET, POST\` and \`Access-Control-Allow-Headers: Content-Type\`. | For the published page: the browser asks this before it sends the feedback. |

For the published page, which is another site than yours, the browser also needs your permission
(CORS). To every request that comes with that page's \`Origin\` (\`${new URL(pageUrl).origin}\`), add
\`Access-Control-Allow-Origin: ${new URL(pageUrl).origin}\`, \`Access-Control-Allow-Private-Network: true\` and
\`Vary: Origin\`. Name only that origin, not \`*\`, or any other site could read the students' work.
Without these headers, ${GRADING_SCRIPT} still loads (a script needs no permission), so the review
shows — but the page can't find you, read the PDF, or send the feedback (*Send to agent* falls back
to a download).

Refuse (\`403\`) a \`POST agent/feedback\` whose \`Origin\` is any site other than that page or your
server itself (\`http://<the Host header>\`); accept one with no \`Origin\` (it isn't from a browser). A
browser sends a plain-text POST anywhere a site tells it to, so without this check any site the
reviewer visits could overwrite their feedback.

If your server stops or restarts, the page keeps the review on screen and finds you again by itself
(within a few seconds); feedback that couldn't be sent is kept in the page, for the reviewer to send
again.

In a container (a dev container, say), the reviewer's browser is outside it: start the server on
\`0.0.0.0\` (the second argument), and make sure its port is forwarded to their machine (in VS Code:
the *Ports* panel, *Forward a Port*). If the page waits for you though your server is running, it is
most often that.

Any server that answers these will do. This one does all of it, with Python's standard library alone:
run it in the review folder (\`python3 review-server.py\`). It prints a line when feedback arrives, so
you can watch its output:

\`\`\`python
# review-server.py: serves this folder for the grading review page, and takes its feedback.
# python3 review-server.py [port] [host] [page address]: the page address (e.g. ${pageUrl}) lets the
# page published there read this folder and send feedback; a page served from here needs none.
import http.server, json, os, sys, time, urllib.parse

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
HOST = sys.argv[2] if len(sys.argv) > 2 else "127.0.0.1"  # "0.0.0.0" in a container
URL = sys.argv[3] if len(sys.argv) > 3 else None
PAGE = "{0.scheme}://{0.netloc}".format(urllib.parse.urlsplit(URL)) if URL else None  # its origin

def stamp():  # changes when ${GRADING_SCRIPT} does
    try:
        st = os.stat("${GRADING_SCRIPT}")
        return f"{st.st_mtime_ns}:{st.st_size}"
    except FileNotFoundError:
        return "missing"

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        if PAGE and self.headers.get("Origin") == PAGE:
            self.send_header("Access-Control-Allow-Origin", PAGE)
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Vary", "Origin")
        super().end_headers()

    def do_OPTIONS(self):  # a browser asking before it sends the feedback from the published page
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if path == "/agent/hello":
            return self.reply({"agent": "the grading agent", "version": 1, "wait": True})
        if path == "/agent/wait":  # answer once ${GRADING_SCRIPT} changes (or after 25 s): the page reads it only then
            since = urllib.parse.parse_qs(query).get("since", [None])[0]
            until = time.time() + 25
            while stamp() == since and time.time() < until:
                time.sleep(0.25)
            return self.reply({"stamp": stamp()})
        super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] != "/agent/feedback":
            return self.send_error(404)
        origin = self.headers.get("Origin")  # browsers always send it: only the page may send feedback
        if origin and origin not in (PAGE, "http://" + self.headers.get("Host", "")):
            return self.send_error(403)
        body = self.rfile.read(int(self.headers["Content-Length"]))
        try:
            json.loads(body)
        except ValueError:
            return self.send_error(400, "not JSON")
        with open("${FEEDBACK_FILE}.tmp", "wb") as f:
            f.write(body)
        os.replace("${FEEDBACK_FILE}.tmp", "${FEEDBACK_FILE}")
        print("feedback received", flush=True)
        self.reply({"ok": True})

    def reply(self, data):
        body = json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

server = http.server.ThreadingHTTPServer((HOST, PORT), Handler)
print("Give the reviewer:", (URL.split("?")[0] + "?agent=" if URL else "") + f"http://localhost:{PORT}" + ("" if URL else "/review.html"), flush=True)
server.serve_forever()
\`\`\`

To run it:

1. Save it as \`review-server.py\` in the review folder (beside ${GRADING_SCRIPT} and the PDF): it
   serves the folder it is started in.
2. Start it there **in the background** (it runs until stopped, so run in the foreground it would
   block you), its output going to a log:
   \`nohup python3 review-server.py 8765 127.0.0.1 ${pageUrl} > review-server.log 2>&1 &\`
   — or your own way of running a command in the background. Leave out the page address if the
   reviewer opens review.html from your server; put \`0.0.0.0\` for \`127.0.0.1\` in a container.
3. Check it answers: \`curl http://localhost:8765/agent/hello\` gives \`{"agent": …}\`. If not, read the
   log: "Address already in use" means another program has the port; start it on another.
4. Give the reviewer the address from the log's first line ("Give the reviewer: …").
5. Leave it running while the reviewer works: the log gets a line, "feedback received", each time
   they send feedback. The log only records it: you must be waiting for it (see *Watching for
   feedback*). You may stop and restart it (to change it, say):
   the page finds it again. Stop it when the review is done.

Feedback also comes, unasked, when the reviewer reloads or closes the page with some not sent:
treat it as any other. Without a server, the page still works: opened from disk beside
${GRADING_SCRIPT}, or from where it is published with the review's folder opened in it (Chrome, Edge:
it reads ${GRADING_SCRIPT} and the PDF from the folder, and saves the feedback there) or
${GRADING_SCRIPT} and the PDF opened by hand (Firefox, Safari: without reloading; the feedback is
downloaded). Then the feedback comes as a file.

## Watching for feedback

**Always watch for feedback.** You only act during a turn: feedback that arrives after you end
yours waits, unseen, until the person writes to you. So before you end any turn in which you gave
the reviewer the page or wrote a new revision, start a command **in the background** that exits
when feedback arrives (with a way of running it whose exit wakes you, such as Claude Code's
\`run_in_background\`). In the review folder:

- With your server, a new "feedback received" in its log, then none for 30 seconds:
  \`n=$(grep -c "feedback received" review-server.log); until [ "$(grep -c "feedback received" review-server.log)" -gt "$n" ]; do sleep 5; done; while n=$(grep -c "feedback received" review-server.log); sleep 30; [ "$(grep -c "feedback received" review-server.log)" -gt "$n" ]; do :; done\`
- Without one, ${FEEDBACK_FILE} changing (its modification time; \`stat -f %m\` on macOS for
  \`stat -c %Y\`), then not for 30 seconds:
  \`t=$(stat -c %Y ${FEEDBACK_FILE} 2>/dev/null); until [ "$(stat -c %Y ${FEEDBACK_FILE} 2>/dev/null)" != "$t" ]; do sleep 5; done; while t=$(stat -c %Y ${FEEDBACK_FILE}); sleep 30; [ "$(stat -c %Y ${FEEDBACK_FILE})" != "$t" ]; do :; done\`
  — in Firefox, the feedback is downloaded instead, as a new \`grading-feedback (N).json\`.

When the page can reach you (your server, or the folder connected), it sends every change by
itself, a moment after the reviewer makes it: an approval, a comment, a rubric edit. So feedback
comes in many small sends, and the 30 seconds let a batch finish before you read it.

When it exits, read the feedback (its \`saved\` time says it is new), act on what needs you
(approvals alone need nothing), write ${GRADING_SCRIPT}, and start watching again. Before you
do, look at ${FEEDBACK_FILE}'s \`saved\` time: if it is later than the one you read, more came
while you worked; read and act on it first. Keep on until nothing is open and the person says the
review is done.

## When the review is done

The reviewer exports the rubric from the page (*Export rubric*: the approved rubrics,
as \`rubric.json\`, for the *Rubric JSON* tool), if the grading is to go to the grading site, and
the grading (*Download grading*, in the page's top bar: the \`grading\` part, all of it or only the approved
answers, as \`offline-grading.json\`, for the *Upload external grading* tool).
Bad scans stay in the group titled exactly "${SCAN_GROUP_TITLE}", ungraded, for a person to check.
`;
}
