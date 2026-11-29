/**
 * "Ask about this book" — the prompt for the reader's foot-bar question box.
 *
 * The reader asks in the middle of reading, so the answer has to be grounded in
 * what is actually on screen: the section they are in, and the sentence the
 * voice is on. That is the whole difference between this and a general chat box
 * — the user should never have to paste the passage they are asking about.
 *
 * Context is capped well below the summariser's budget (this runs per question,
 * interactively, and a whole 60k-character chapter would make every follow-up
 * slow) and the tail of a long section is kept as well as its head: a question
 * asked near the end of a section is more likely to be about the end of it.
 */

const MAX_CHARS = 24_000;

/** Head + tail of an over-long section, with the gap marked. */
function clip(text, limit = MAX_CHARS) {
    const s = String(text || '');
    if (s.length <= limit) return { text: s, clipped: false };
    const head = Math.floor(limit * 0.6);
    const tail = limit - head;
    return {
        text: `${s.slice(0, head)}\n\n[... middle of the section omitted ...]\n\n${s.slice(-tail)}`,
        clipped: true,
    };
}

/**
 * Earlier turns of this conversation, oldest first, as plain transcript lines.
 * Only the last few are kept: the point is follow-ups ("why?", "and the other
 * one?"), not an unbounded chat log re-sent on every question.
 */
function formatHistory(history, maxTurns = 6) {
    if (!Array.isArray(history) || !history.length) return '';
    return history
        .slice(-maxTurns)
        .filter(t => t && t.text)
        .map(t => `${t.role === 'assistant' ? 'You' : 'Reader'}: ${String(t.text).slice(0, 2000)}`)
        .join('\n\n');
}

function buildPrompt({
    question, bookTitle, author, chapterTitle, chapterIndex,
    text, clipped, excerpt, history,
}) {
    const transcript = formatHistory(history);
    return [
        `You are answering a reader's question about the book they are reading right now.`,
        ``,
        `Book: ${bookTitle || 'Untitled'}${author ? `\nAuthor: ${author}` : ''}`,
        `Section they are in: ${chapterTitle || `Section ${Number(chapterIndex) + 1}`}`,
        excerpt ? `The sentence in front of them: "${String(excerpt).slice(0, 600)}"` : '',
        ``,
        `Rules:`,
        `- Answer the question directly, in 1-3 short paragraphs. No preamble, no sign-off.`,
        `- Ground the answer in the section text below whenever it covers the question, and say which part it came from if that helps.`,
        `- You may use ordinary background knowledge to explain a term or an idea the text assumes, but say plainly when you are going beyond the book.`,
        `- If the section does not answer it and you do not know, say so. Never invent plot, names, numbers or citations.`,
        `- If they are asking about something later in the book, do not guess at it — say the text in front of you does not cover it yet, and avoid spoilers.`,
        `- Plain markdown only: **bold**, - bullets, ## headings. No tables, no code fences, no HTML.`,
        clipped
            ? `- NOTE: the section was too long to send in full; you have its opening and its ending, with the middle cut out.`
            : ``,
        ``,
        transcript ? `--- EARLIER IN THIS CONVERSATION ---\n${transcript}\n--- END ---\n` : '',
        `--- SECTION TEXT ---`,
        text,
        `--- END SECTION TEXT ---`,
        ``,
        `Reader's question: ${question}`,
    ].filter(Boolean).join('\n');
}

module.exports = { buildPrompt, clip, formatHistory, MAX_CHARS };
