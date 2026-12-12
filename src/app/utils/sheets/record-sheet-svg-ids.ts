// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

/** Inline SVG fragments resolve across the whole document, including sheets hidden for print. */
export function namespaceRecordSheetIds(root: SVGElement, prefix: string, selector = '[id]'): void {
    const replacements = new Map<string, string>();
    root.querySelectorAll<SVGElement>(selector).forEach(element => {
        const original = element.id.trim();
        if (original.length === 0) return;
        const namespaced = `${prefix}-${original}`;
        replacements.set(original, namespaced);
        element.id = namespaced;
    });
    if (replacements.size === 0) return;

    root.querySelectorAll<SVGElement>('*').forEach(element => {
        rewriteFragmentReference(element, 'href', replacements);
        rewriteFragmentReference(element, 'xlink:href', replacements);
        for (const attribute of ['clip-path', 'filter', 'fill', 'mask', 'marker-start', 'marker-mid', 'marker-end']) {
            const value = element.getAttribute(attribute);
            if (value === null || !value.includes('url(#')) continue;
            element.setAttribute(attribute, value.replace(/url\(#([^\s)]+)\)/gu, (match, id: string) => {
                const replacement = replacements.get(id);
                return replacement === undefined ? match : `url(#${replacement})`;
            }));
        }
        for (const attribute of ['aria-labelledby', 'aria-describedby']) {
            const value = element.getAttribute(attribute);
            if (value === null) continue;
            element.setAttribute(attribute, value.split(/\s+/u)
                .map(id => replacements.get(id) ?? id)
                .join(' '));
        }
        const textElement = element.getAttribute('textElement');
        if (textElement !== null && replacements.has(textElement)) {
            element.setAttribute('textElement', replacements.get(textElement)!);
        }
    });
}

function rewriteFragmentReference(
    element: SVGElement,
    attribute: string,
    replacements: ReadonlyMap<string, string>,
): void {
    const value = element.getAttribute(attribute);
    if (value === null || !value.startsWith('#')) return;
    const replacement = replacements.get(value.slice(1));
    if (replacement !== undefined) element.setAttribute(attribute, `#${replacement}`);
}
