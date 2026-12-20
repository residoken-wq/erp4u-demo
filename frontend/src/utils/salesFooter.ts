export function splitSalesFooter<T>(actions: T[], primaryCount: number, isMobile: boolean) {
    const visibleCount = isMobile ? 0
        : primaryCount + actions.length <= 4 ? actions.length
        : Math.max(0, 3 - primaryCount)

    return { visible: actions.slice(0, visibleCount), menu: actions.slice(visibleCount) }
}
