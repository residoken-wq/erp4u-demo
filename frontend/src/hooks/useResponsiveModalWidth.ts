import { Grid } from 'antd';

export function resolveModalWidth(width: number | string, isMobile: boolean) {
    return isMobile ? '100%' : width;
}

export default function useResponsiveModalWidth(width: number | string) {
    const screens = Grid.useBreakpoint();
    return resolveModalWidth(width, screens.md === false);
}
