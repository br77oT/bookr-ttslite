/** Copy text, with the execCommand fallback for contexts without the async clipboard. */
export async function copyText(text: string): Promise<void> {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand('copy');
        } catch {
            /* nothing to be done */
        }
        ta.remove();
    }
}
