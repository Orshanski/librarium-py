/**
 * The picture's own size, or null while it is unknown. `inPixels` is false for a drawn svg:
 * its viewBox sets proportions and the units of the drawing, not the size on screen.
 */
export const naturalSize = el => {
    const svg = el.localName === 'svg'
    const [, , width, height] = svg
        ? el.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? []
        : [0, 0, el.naturalWidth || Number(el.getAttribute('width')),
            el.naturalHeight || Number(el.getAttribute('height'))]
    if (!(width > 0 && height > 0)) return null
    return { width, height, inPixels: !svg || Boolean(el.querySelector('image')) }
}

/** The book's own max size, given its computed value; null if the book sets none. */
export const ownLimit = value => value === 'none' || value === '0px' ? null : value

/**
 * Max sizes that keep a picture within the screen in the scrolled flow. "Block" is the
 * scrolling direction: height, or width in vertical writing.
 * `bookBlock`, `bookInline`: computed max sizes from the book; `screen`: pixels available.
 */
export const fitToScreen = (el, { vertical, bookBlock, bookInline, screen }) => {
    const ownBlock = ownLimit(bookBlock)
    // the chapter has no definite height, so a percentage would limit nothing
    const block = ownBlock?.endsWith('px') ? Math.min(parseFloat(ownBlock), screen) : screen
    const inline = ['100%', ownLimit(bookInline)]
    const size = naturalSize(el)
    if (size) {
        const [blockSize, inlineSize] = vertical ? [size.width, size.height] : [size.height, size.width]
        const limit = block * inlineSize / blockSize
        // unlike an img, an svg fills the whole column by default
        const stretches = el.localName === 'svg' && size.inPixels
        inline.push(`${stretches ? Math.min(limit, inlineSize) : limit}px`)
    }
    return { block: `${block}px`, inline: `min(${inline.filter(Boolean).join(', ')})` }
}
