/**
 * The rules of the offline grading format, in words (Markdown): borrowed from the canvas-quiz-stats
 * userscript's "Upload external grading" AI instructions (userscript/src/external/instructions.ts),
 * the part that doesn't depend on the assignment; only where rubric item ids are found is changed.
 */
import { SCAN_GROUP_TITLE } from "./offline-format";

export const OFFLINE_RULES = `- \`format\` and \`version\` must be as shown. \`grader\` (who or what graded) and \`about\` are optional and not uploaded. \`assignment\` is optional; if given, it must be this assignment.
- \`questions\`: one entry per question you grade, by its \`number\` as a string, as the grading site numbers it (\`"3"\`, \`"5.1"\`). Only questions without parts can be graded.
- A submission is named by its id on the grading site, \`submission\` (a number: \`submission_id\` in *-grading.json, **not** the blinded "Submission N").
- A rubric item is named by its id (a number: \`id\` in *-grading.json's \`questions[].rubric_items\`) or by its exact description (a string). Use ids.
- A grade may use a rubric item the question doesn't have yet, named by its exact description: list it in that question's \`new_rubric_items\`, with its \`points\`, the change to the score when it is applied (\`[{"description": "Units missing", "points": -1}]\`), and the uploader offers to add it to the rubric with those points. Items the rubric has are left as they are.
- Keys the format doesn't know are ignored, with a warning.

### Groups

\`groups\`: answers that are the same, graded together. Each has a \`title\` (what the answers have in common), the \`answers\` in it (\`submission\` and your \`confidence\` that it belongs, from 0 to 1), and optionally its \`grade\`, which every answer in the group gets. Groups are made on the grading site by title (a group with the same title is used if there is one); the uploader puts in only the answers you are sure enough of (it chooses the least confidence), so give low confidence where you doubt. An answer is in at most one group of a question.

### Scans that look wrong

A common problem is a bad scan: a page upside down or cut off, or the wrong page matched to the question, so that what is in the answer's region has nothing to do with the question (another question's work, a blank page, a cover sheet). **Don't grade these.** Put each in a group titled exactly \`"${SCAN_GROUP_TITLE}"\`, with no \`grade\`, so a person can check the scan; you may add a \`note\` annotation saying what looks wrong ("upside down", "this is question 4's work"). An answer that is simply blank or wrong is not a bad scan: grade it.

### Answers

\`answers\`: answers with a grade of their own or annotations. \`grade\` here is the answer's own grade (it is then graded by itself, not with its group). An answer in a group needs no grade here; give it one only if it differs from its group's.

### Grades

- \`rubric_items\`: the items that apply (by id). Under positive scoring an item adds its points; under negative scoring the points are taken off full marks. The score stays between 0 and the question's points, unless its question says otherwise. **An answer with no item applied counts as not graded** on the grading site (apply the item for "incorrect", if there is one).
- \`adjustment\`: points added to the score (negative to take points off), for what no item covers.
- \`comment\`: a comment the student sees. Each grade replaces the whole grade on the grading site, comment included.
- \`confidence\`: how sure you are of the grade, from 0 to 1. The uploader leaves out grades you aren't sure enough of, for a person to grade, and the annotations of an answer whose grade is left out (they explain a grade it doesn't get).

### Annotations

What you mark on an answer, as a comment on it (and a box, if you give one). Each has a \`kind\`:

- \`"achieved"\`: where the answer earns a rubric item it is given (\`rubric_item\` must be applied in its grade or its group's). The comment is linked to the item on the grading site; \`text\` may add to it.
- \`"missing"\`: where a rubric item that isn't applied should have been earned (\`rubric_item\`); \`text\` says what is missing (else "Missing: " and the item's description).
- \`"error"\`: a mistake in the answer; \`text\` (required) says what is wrong and why. \`rubric_item\` (optional): the item that takes points off for it, if the grade applies one.
- \`"note"\`: anything else, in \`text\`.

Where: \`at\` (a point) or \`box\` (a rectangle), in **fractions of the answer's region** (the rectangle \`where\` in *-grading.json), from its top left: \`at\` is \`[across, down]\`, \`box\` is \`[left, top, right, bottom]\`. \`[0, 0]\` is the region's top left corner, \`[1, 1]\` its bottom right; a little below 0 or above 1 is the margin around it. If the answer has several regions (on several pages), \`region\` says which (0, 1, … in the order of \`where\`; 0 if left out). Put the point at the start of what you comment on; for a comment, the grading site shows a marker there with your text beside it.

**Place annotations so that they cover neither the student's writing nor each other.** The grading site draws a comment as a small dot at its point with its text in a box to the right of it: the box starts just right of the dot and a little above it, is up to about 35% of the page's width wide (it wraps there), and each line of text is about 1.6% of the page's height tall. (A box annotation's comment starts at the box's top right corner.) So:

- put a comment's point in empty space just right of, or below, the writing it is about — not on it;
- leave room to its right for the text (the region's right part is often empty; mind work a student wrote there);
- stack several comments on the same answer one under another, each far enough below the last for its lines;
- draw a \`box\` around just the writing it is about, not the printed question.

Convert with the region's size: the region is \`x2 − x1\` percent of the page wide and \`y2 − y1\` percent tall (its \`where\`), so a line of text is about 1.6 / (y2 − y1) of the region's height, and a box up to 35 / (x2 − x1) of its width.

**Comment the same mistake the same way.** Answers with a common mistake — the answers of a group, or the same error made in answers in different groups — get the same annotations: the same \`kind\`, the same \`rubric_item\`, and the same \`text\`, in the same way (a point or a box); only where each one is placed differs, to suit each scan. Don't mark one answer with a box linked to an item and another with the same mistake with an unlinked note, or comment only some of them: students compare their papers. The same goes for what is earned (\`achieved\`): mark it on all the answers of a group or on none.

Text is the grading site's Markdown. **Write math as LaTeX in the grading site's delimiters — \`$$\\log_4(16) = 2$$\` in a line, \`$$$x^2$$$\` displayed — not with Unicode** (not "log₄(16)", "4²", "xⁿ"): in comments and annotation texts alike. The grading site typesets it; in JSON, write each backslash twice (\`"$$\\\\frac{1}{4}$$"\`). Not \`\\(…\\)\` or \`$…$\`, which the grading site doesn't render.

## What isn't done

Nothing is deleted: annotations already on the grading site stay. An annotation that looks like one the answer has already (the same text, or linked item, at about the same place) isn't added again, unless the person uploading asks for it. Groups are only added to. Answers you don't name are left as they are.`;
