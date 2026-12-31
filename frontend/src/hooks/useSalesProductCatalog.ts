import { useCallback, useEffect, useRef, useState } from 'react';
import { message } from 'antd';
import api from '../utils/api';
import { mapSalesProductCatalog, type SalesProductOption } from '../utils/salesProductPicker';

export interface SalesProductCatalogSnapshot {
  products: SalesProductOption[];
  loading: boolean;
  error: boolean;
}

export interface SalesProductCatalogDeps {
  fetchProducts: () => Promise<{ data: unknown }>;
  onError: (text: string) => void;
  onChange: (snapshot: SalesProductCatalogSnapshot) => void;
}

export interface SalesProductCatalogController {
  ensureLoaded: () => Promise<SalesProductOption[] | null>;
  /** Đánh dấu danh mục hết hạn (vd. khi trang bấm Làm mới): lần mở chi tiết đơn kế tiếp tải lại. */
  invalidate: () => void;
  mount: () => void;
  dispose: () => void;
  getSnapshot: () => SalesProductCatalogSnapshot;
}

export interface UseSalesProductCatalogResult extends SalesProductCatalogSnapshot {
  ensureLoaded: () => Promise<SalesProductOption[] | null>;
  invalidate: () => void;
}

const CATALOG_LOAD_ERROR_MESSAGE = 'Không tải được danh mục sản phẩm';

/**
 * Stateful per-page controller for lazy-loading `/products` when opening SalesOrderDetail.
 * Deduplicates in-flight calls, caches a successful catalog for the page session,
 * ignores responses after unmount, and allows retrying after errors without caching `[]`.
 */
export function createSalesProductCatalogController(
  deps: SalesProductCatalogDeps,
): SalesProductCatalogController {
  let snapshot: SalesProductCatalogSnapshot = {
    products: [],
    loading: false,
    error: false,
  };
  let loaded = false;
  let unmounted = false;
  let inFlight: Promise<SalesProductOption[] | null> | null = null;

  const commit = (next: SalesProductCatalogSnapshot) => {
    if (unmounted) return;
    snapshot = next;
    deps.onChange(snapshot);
  };

  const ensureLoaded = (): Promise<SalesProductOption[] | null> => {
    if (unmounted) return Promise.resolve(null);
    if (loaded) return Promise.resolve(snapshot.products);
    if (inFlight) return inFlight;

    commit({ ...snapshot, loading: true, error: false });

    let request!: Promise<SalesProductOption[] | null>;
    request = (async () => {
      try {
        const res = await deps.fetchProducts();
        if (!Array.isArray(res?.data)) {
          throw new Error('Invalid product catalog response');
        }
        const mapped = mapSalesProductCatalog(res.data);
        if (inFlight === request) inFlight = null;
        if (unmounted) return null;
        loaded = mapped.length > 0;
        commit({ products: mapped, loading: false, error: false });
        return mapped;
      } catch {
        if (inFlight === request) inFlight = null;
        if (unmounted) return null;
        loaded = false;
        commit({ ...snapshot, loading: false, error: true });
        deps.onError(CATALOG_LOAD_ERROR_MESSAGE);
        return null;
      }
    })();

    inFlight = request;
    return request;
  };

  const invalidate = () => {
    // Đang tải thì dùng luôn kết quả sắp về (vừa mới gửi); không huỷ để chi tiết đơn đang mở không bị kẹt danh mục rỗng.
    if (inFlight) return;
    loaded = false;
  };

  return {
    ensureLoaded,
    invalidate,
    mount: () => {
      unmounted = false;
    },
    dispose: () => {
      unmounted = true;
    },
    getSnapshot: () => snapshot,
  };
}

/**
 * Page-scoped hook to load `/products` on demand for `SalesOrderDetail`.
 */
export function useSalesProductCatalog(): UseSalesProductCatalogResult {
  const [state, setState] = useState<SalesProductCatalogSnapshot>({
    products: [],
    loading: false,
    error: false,
  });
  const controllerRef = useRef<SalesProductCatalogController | null>(null);

  if (!controllerRef.current) {
    controllerRef.current = createSalesProductCatalogController({
      fetchProducts: () => api.get('/products'),
      onError: (text) => {
        message.error(text);
      },
      onChange: setState,
    });
  }

  useEffect(() => {
    const controller = controllerRef.current;
    controller?.mount();
    return () => {
      controller?.dispose();
    };
  }, []);

  const ensureLoaded = useCallback(() => {
    return controllerRef.current ? controllerRef.current.ensureLoaded() : Promise.resolve(null);
  }, []);

  const invalidate = useCallback(() => {
    controllerRef.current?.invalidate();
  }, []);

  return {
    products: state.products,
    loading: state.loading,
    error: state.error,
    ensureLoaded,
    invalidate,
  };
}

export default useSalesProductCatalog;
