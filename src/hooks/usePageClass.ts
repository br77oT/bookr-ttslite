import { useLayoutEffect } from 'react';

/**
 * Puts a class on <body> for the lifetime of a page. The pages ported from
 * the vanilla app each carried an inline <style> block written against bare
 * element and class names; public/css/pages.css keeps those rules scoped
 * under `body.page-<name>` so they do not leak into the other pages.
 */
export function usePageClass(name: string) {
    useLayoutEffect(() => {
        const cls = `page-${name}`;
        document.body.classList.add(cls);
        return () => document.body.classList.remove(cls);
    }, [name]);
}
