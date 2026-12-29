export type LalamovePrecision = 'exact' | 'approximate' | 'default';
type Coordinates = { lat: string; lng: string; precision?: LalamovePrecision };

export function initializeLalamoveDropoff(address: string) {
    return { address, lat: '', lng: '', quotation: null };
}

export async function geocodeAndQuoteLalamove(
    address: string,
    geocode: (address: string) => Promise<Coordinates | undefined>,
    quote: (coordinates: Coordinates) => Promise<void>,
    realMode = false,
) {
    const coordinates = await geocode(address);
    if (!coordinates?.lat || !coordinates.lng) return false;
    // Toạ độ mặc định TP.HCM không phải nơi giao: chế độ thật coi như không tìm thấy.
    if (realMode && coordinates.precision === 'default') return false;

    await quote(coordinates);
    return true;
}
