import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Select } from 'antd';
import api from '../../utils/api';
import {
    chunkProductIds,
    extractProductIds,
    formatProductLabel,
    getMissingProductIds,
    isLatestSearchResponse,
    mapProductsToSelectOptions,
    mergeProductOptions,
    type ProductLookupOptionItem,
    type ProductSelectOption,
} from './productSearchSelectHelpers';

export interface ProductSearchSelectProps {
    mode?: 'single' | 'multiple';
    value?: number | number[] | null;
    onChange?: (value: number | number[] | undefined) => void;
    placeholder?: string;
    allowClear?: boolean;
    disabled?: boolean;
    maxTagCount?: number | 'responsive';
    style?: React.CSSProperties;
    className?: string;
}

const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_LIMIT = 50;

/**
 * Ô chọn sản phẩm tìm kiếm phía máy chủ qua `/lookups/products`.
 * Tự động nạp nhãn cho các ID đã chọn (kể cả sản phẩm đã ngừng hoạt động) qua `?ids=`.
 */
const ProductSearchSelect: React.FC<ProductSearchSelectProps> = ({
    mode = 'single',
    value,
    onChange,
    placeholder = 'Gõ tên hoặc SKU để tìm sản phẩm...',
    allowClear = true,
    disabled = false,
    maxTagCount,
    style,
    className,
}) => {
    const [searchOptions, setSearchOptions] = useState<ProductSelectOption[]>([]);
    const [knownLabels, setKnownLabels] = useState<Map<number, string>>(() => new Map());
    const [searching, setSearching] = useState(false);
    const [hydrating, setHydrating] = useState(false);

    const searchSeqRef = useRef(0);
    const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const attemptedIdsRef = useRef<Set<number>>(new Set());
    const mountedRef = useRef(true);

    const rememberProducts = useCallback((items: ProductLookupOptionItem[]) => {
        if (!items.length) return;
        setKnownLabels((prev) => {
            let changed = false;
            const next = new Map(prev);
            for (const item of items) {
                const label = formatProductLabel(item);
                if (next.get(item.id) !== label) {
                    next.set(item.id, label);
                    changed = true;
                }
            }
            return changed ? next : prev;
        });
    }, []);

    const fetchSearch = useCallback(async (queryText: string, seq: number) => {
        setSearching(true);
        try {
            const trimmed = queryText.trim();
            const res = await api.get('/lookups/products', {
                params: {
                    ...(trimmed ? { q: trimmed } : {}),
                    limit: SEARCH_LIMIT,
                },
            });
            if (!mountedRef.current || !isLatestSearchResponse(seq, searchSeqRef.current)) return;
            const rows = Array.isArray(res.data) ? (res.data as ProductLookupOptionItem[]) : [];
            rememberProducts(rows);
            setSearchOptions(mapProductsToSelectOptions(rows));
        } catch {
            // Giữ nguyên danh sách hiện tại khi lỗi mạng tạm thời
        } finally {
            if (mountedRef.current && isLatestSearchResponse(seq, searchSeqRef.current)) {
                setSearching(false);
            }
        }
    }, [rememberProducts]);

    useEffect(() => {
        mountedRef.current = true;
        const seq = ++searchSeqRef.current;
        fetchSearch('', seq);
        return () => {
            mountedRef.current = false;
            if (debounceTimerRef.current) {
                clearTimeout(debounceTimerRef.current);
            }
        };
    }, [fetchSearch]);

    useEffect(() => {
        const missingIds = getMissingProductIds(value, knownLabels, attemptedIdsRef.current);
        if (!missingIds.length) return;

        for (const id of missingIds) {
            attemptedIdsRef.current.add(id);
        }

        let cancelled = false;
        const hydrateLabels = async () => {
            setHydrating(true);
            try {
                const batches = chunkProductIds(missingIds, 200);
                for (const batch of batches) {
                    const res = await api.get('/lookups/products', {
                        params: { ids: batch.join(',') },
                    });
                    if (cancelled || !mountedRef.current) return;
                    const rows = Array.isArray(res.data) ? (res.data as ProductLookupOptionItem[]) : [];
                    rememberProducts(rows);
                }
            } catch {
                // Không lặp vô hạn khi tải nhãn thất bại
            } finally {
                if (!cancelled && mountedRef.current) {
                    setHydrating(false);
                }
            }
        };

        hydrateLabels();
        return () => {
            cancelled = true;
        };
    }, [value, knownLabels, rememberProducts]);

    const handleSearch = useCallback((text: string) => {
        const seq = ++searchSeqRef.current;
        if (debounceTimerRef.current) {
            clearTimeout(debounceTimerRef.current);
        }
        debounceTimerRef.current = setTimeout(() => {
            fetchSearch(text, seq);
        }, SEARCH_DEBOUNCE_MS);
    }, [fetchSearch]);

    const selectedIds = useMemo(() => extractProductIds(value), [value]);
    const options = useMemo(
        () => mergeProductOptions(searchOptions, selectedIds, knownLabels),
        [searchOptions, selectedIds, knownLabels],
    );

    return (
        <Select<number | number[], ProductSelectOption>
            mode={mode === 'multiple' ? 'multiple' : undefined}
            showSearch
            filterOption={false}
            value={value ?? undefined}
            onChange={(nextVal) => onChange?.(nextVal)}
            onSearch={handleSearch}
            loading={searching || hydrating}
            options={options}
            placeholder={placeholder}
            allowClear={allowClear}
            disabled={disabled}
            maxTagCount={maxTagCount}
            style={{ width: '100%', ...style }}
            className={className}
            notFoundContent={searching ? 'Đang tìm...' : 'Không tìm thấy sản phẩm'}
        />
    );
};

export default ProductSearchSelect;
