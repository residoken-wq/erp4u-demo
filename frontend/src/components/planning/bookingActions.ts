export function canRevertBooking(canUpdate: boolean, status: string): boolean {
    return canUpdate && status === 'CONFIRMED';
}
