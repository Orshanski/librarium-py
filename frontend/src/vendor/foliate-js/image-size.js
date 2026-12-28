/** The picture's own size in pixels, or null while it is unknown. */
export const naturalSize = el => {
    const [, , width, height] = el.localName === 'svg'
        ? el.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? []
        : [0, 0, el.naturalWidth || Number(el.getAttribute('width')),
            el.naturalHeight || Number(el.getAttribute('height'))]
    return width > 0 && height > 0 ? { width, height } : null
}

/**
 * Max sizes that keep a picture within the screen in the scrolled flow. "Block" is the
 * scrolling direction: height, or width in vertical writing.
 * `ownBlock`, `ownInline`: the book's own limits, computed; `screen`: pixels available.
 */
export const fitToScreen = (el, { vertical, ownBlock, ownInline, screen }) => {
    // the chapter has no definite height, so a percentage would limit nothing
    const block = ownBlock.endsWith('px') ? Math.min(parseFloat(ownBlock), screen) : screen
    const inline = ['100%']
    if (ownInline !== '100%') inline.push(ownInline)
    const size = naturalSize(el)
    if (size) {
        const [blockSize, inlineSize] = vertical ? [size.width, size.height] : [size.height, size.width]
        const limit = block * inlineSize / blockSize
        // a viewBox is in pixels only when it wraps a raster image
        const raster = el.localName === 'svg' && el.querySelector('image')
        inline.push(`${raster ? Math.min(limit, inlineSize) : limit}px`)
    }
    return { block: `${block}px`, inline: `min(${inline.join(', ')})` }
}
