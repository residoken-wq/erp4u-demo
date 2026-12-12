type Coordinates = { lat: string; lng: string };

export function initializeLalamoveDropoff(address: string) {
    return { address, lat: '', lng: '', quotation: null };
}

export async function geocodeAndQuoteLalamove(
    address: string,
    geocode: (address: string) => Promise<Coordinates | undefined>,
    quote: (coordinates: Coordinates) => Promise<void>,
) {
    const coordinates = await geocode(address);
    if (!coordinates?.lat || !coordinates.lng) return false;

    await quote(coordinates);
    return true;
}
