// Omitting an unchanged day preserves the original timestamp on PUT.
export function orderDateForSave(isUpdate: boolean, openedDay: string | null, selectedDay: string | null) {
    if (isUpdate && selectedDay === openedDay) return {};
    return { order_date: selectedDay };
}
