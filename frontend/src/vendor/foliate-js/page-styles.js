const declarations = style => Array.from(style, name =>
    [name, style.getPropertyValue(name), style.getPropertyPriority(name)])

/** Inline styles the current layout has put over the book's own ones. */
export class PageStyles {
    #book = new Map()
    set(el, styles, priority = 'important') {
        const { style } = el
        if (!this.#book.has(el)) this.#book.set(el, declarations(style))
        for (const [name, value] of Object.entries(styles)) style.setProperty(name, value, priority)
    }
    /** Gives the book its own styles back, keeping the reader settings: they are CSS variables. */
    restore() {
        for (const [{ style }, book] of this.#book) {
            const settings = declarations(style).filter(([name]) => name.startsWith('--'))
            style.cssText = ''
            for (const [name, value, priority] of [...book, ...settings])
                style.setProperty(name, value, priority)
        }
    }
}
