import { useCallback, useMemo } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import type { TableSort } from '../components/table/DataTable';

export interface TableParamsOptions<F extends string> {
  /** ชื่อ filter ที่หน้านี้ใช้ — ทุกตัวมีค่าเริ่มต้นเป็นสตริงว่าง */
  filters?: readonly F[];
  defaultPageSize?: number;
  /** แยกสถานะของหลายตารางที่อยู่ในหน้าเดียวกัน */
  prefix?: string;
}

export interface SetParamOptions {
  /** true = แทนที่รายการใน history แทนการเพิ่มใหม่ ใช้กับช่องที่พิมพ์รัว ๆ อย่างช่องค้นหา */
  replace?: boolean;
}

export interface TableParams<F extends string> {
  page: number;
  pageSize: number;
  sort: TableSort | null;
  filters: Record<F, string>;
  setPage: (page: number) => void;
  setPageSize: (pageSize: number) => void;
  setSort: (sort: TableSort | null) => void;
  setFilter: (key: F, value: string, options?: SetParamOptions) => void;
  setFilters: (values: Partial<Record<F, string>>, options?: SetParamOptions) => void;
  /** ล้าง filter/sort/page ของตาราง โดยไม่แตะ query param อื่นของหน้า (เช่น tab ที่เปิดอยู่) */
  reset: () => void;
}

const PAGE_KEY = 'page';
const SIZE_KEY = 'pageSize';
const SORT_KEY = 'sort';
const ORDER_KEY = 'order';

function readPositiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * ผูกสถานะของตาราง (หน้า ขนาดหน้า การเรียง และตัวกรอง) ไว้กับ query string
 *
 * ทำให้ refresh แล้วค่าไม่หาย ส่ง URL ให้คนอื่นเปิดได้หน้าเดียวกัน และปุ่ม Back ย้อนกลับได้จริง
 * ซึ่ง useState ทำไม่ได้เลยสักข้อ
 *
 * ทุก setter ที่เปลี่ยนชุดข้อมูล (filter, sort, pageSize) จะรีเซ็ตกลับหน้า 1 ให้อัตโนมัติ
 * เพราะเป็นจุดที่แต่ละหน้าเคยลืมบ่อยจนผู้ใช้เจอหน้าว่างทั้งที่มีข้อมูล
 *
 * ค่าที่เท่ากับค่าเริ่มต้นจะถูกลบออกจาก URL เพื่อไม่ให้ลิงก์รกไปด้วย page=1&pageSize=10
 */
export function useTableParams<F extends string = string>(
  { filters = [] as readonly F[], defaultPageSize = 10, prefix = '' }: TableParamsOptions<F> = {},
): TableParams<F> {
  const [searchParams, setSearchParams] = useSearchParams();
  const { pathname } = useLocation();

  const filterKeys = useMemo(() => filters.join(','), [filters]);
  const paramKey = useCallback((key: string) => prefix ? `${prefix}${key.charAt(0).toUpperCase()}${key.slice(1)}` : key, [prefix]);
  const pageKey = paramKey(PAGE_KEY);
  const sizeKey = paramKey(SIZE_KEY);
  const sortParam = paramKey(SORT_KEY);
  const orderParam = paramKey(ORDER_KEY);

  /**
   * ค่าตั้งต้นของการแก้ query ครั้งถัดไป
   *
   * React Router เปลี่ยน URL ของเบราว์เซอร์ทันทีที่ pushState แต่ค่าที่ hook นี้มองเห็นคือค่าของ
   * render ที่ commit ไปแล้ว ถ้าผู้ใช้กดสองอย่างติดกันเร็วกว่าที่ React จะ render เสร็จ (กดเรียง
   * แล้วเปลี่ยนตัวกรองทันที) การอ่านจากค่าที่ commit จะทำให้การเปลี่ยนครั้งก่อนหายไปจาก URL
   *
   * จึงอ่านจาก URL จริงเมื่อ router ตัวนี้เป็นเจ้าของ URL ของเบราว์เซอร์ ดูจาก pathname ที่ตรงกัน
   * (MemoryRouter ในเทสต์จะไม่ตรง จึงกลับไปใช้ค่าจาก router ตามเดิม)
   */
  const currentParams = useCallback(() => {
    if (typeof window !== 'undefined' && window.location.pathname === pathname) {
      return new URLSearchParams(window.location.search);
    }
    return new URLSearchParams(searchParams);
  }, [pathname, searchParams]);

  const patch = useCallback(
    (apply: (next: URLSearchParams) => void, options?: SetParamOptions) => {
      const next = currentParams();
      apply(next);
      // ค่าว่างไม่ต้องอยู่ใน URL — ถือว่ากลับไปใช้ค่าเริ่มต้น
      for (const [key, value] of [...next.entries()]) if (value === '') next.delete(key);
      setSearchParams(next, { replace: options?.replace });
    },
    [currentParams, setSearchParams],
  );

  const setPage = useCallback((page: number) => {
    patch((next) => { if (page <= 1) next.delete(pageKey); else next.set(pageKey, String(page)); });
  }, [patch, pageKey]);

  const setPageSize = useCallback((pageSize: number) => {
    patch((next) => {
      if (pageSize === defaultPageSize) next.delete(sizeKey);
      else next.set(sizeKey, String(pageSize));
      next.delete(pageKey);
    });
  }, [patch, defaultPageSize, pageKey, sizeKey]);

  const setSort = useCallback((sort: TableSort | null) => {
    patch((next) => {
      if (!sort) { next.delete(sortParam); next.delete(orderParam); }
      else { next.set(sortParam, sort.key); next.set(orderParam, sort.order); }
      next.delete(pageKey);
    });
  }, [patch, pageKey, sortParam, orderParam]);

  const setFilters = useCallback((values: Partial<Record<F, string>>, options?: SetParamOptions) => {
    patch((next) => {
      for (const [key, value] of Object.entries(values)) {
        if (value) next.set(paramKey(key), String(value));
        else next.delete(paramKey(key));
      }
      next.delete(pageKey);
    }, options);
  }, [patch, pageKey, paramKey]);

  const setFilter = useCallback((key: F, value: string, options?: SetParamOptions) => {
    setFilters({ [key]: value } as Partial<Record<F, string>>, options);
  }, [setFilters]);

  const reset = useCallback(() => {
    patch((next) => {
      for (const key of [PAGE_KEY, SIZE_KEY, SORT_KEY, ORDER_KEY, ...filterKeys.split(',')]) {
        if (key) next.delete(paramKey(key));
      }
    });
  }, [patch, filterKeys, paramKey]);

  const sortKey = searchParams.get(sortParam);
  const order = searchParams.get(orderParam) === 'desc' ? 'desc' : 'asc';

  const filterValues = useMemo(
    () => Object.fromEntries((filterKeys ? filterKeys.split(',') : []).map((key) => [key, searchParams.get(paramKey(key)) ?? ''])) as Record<F, string>,
    [filterKeys, searchParams, paramKey],
  );

  return {
    page: readPositiveInt(searchParams.get(pageKey), 1),
    pageSize: readPositiveInt(searchParams.get(sizeKey), defaultPageSize),
    sort: sortKey ? { key: sortKey, order } : null,
    filters: filterValues,
    setPage,
    setPageSize,
    setSort,
    setFilter,
    setFilters,
    reset,
  };
}
