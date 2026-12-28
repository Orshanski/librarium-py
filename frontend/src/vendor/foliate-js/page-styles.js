const bookStyles = new WeakMap()

/** Inline styles computed from the page size, which only the paginated flow has. */
export const setPageStyles = (el, styles, priority = '') => {
    const { style } = el
    if (!bookStyles.has(el)) bookStyles.set(el, new Map())
    const saved = bookStyles.get(el)
    for (const [name, value] of Object.entries(styles)) {
        if (!saved.has(name)) saved.set(name,
            [style.getPropertyValue(name), style.getPropertyPriority(name)])
        style.setProperty(name, value, priority)
    }
}

/** Gives back the book's own values of everything `setPageStyles` has set. */
export const restoreBookStyles = el => {
    for (const [name, [value, priority]] of bookStyles.get(el) ?? [])
        el.style.setProperty(name, value, priority)
    bookStyles.delete(el)
}
