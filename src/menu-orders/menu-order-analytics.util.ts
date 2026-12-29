import { toPaise, toRupees } from '../common/utils/money';
import { isValidTimeZone } from '../common/utils/time-zone.util';
import {
  addDaysToIsoDate,
  addMonthsToYearMonth,
  formatIsoDateParts,
  lastDayOfMonth,
} from '../subscriptions/utils/ist-date.util';
import { MenuOrderItemType } from './enums/menu-order-item-type.enum';
import { MenuOrderType } from './enums/menu-order-type.enum';

/** Used when a location has no valid currency or time zone of its own. */
export const ANALYTICS_FALLBACK_CURRENCY = 'INR';
export const ANALYTICS_FALLBACK_TIME_ZONE = 'Asia/Kolkata';

/** The selected month and the two before it. */
export const ANALYTICS_MONTH_COUNT = 3;
export const ANALYTICS_TOP_ITEM_COUNT = 10;
export const ANALYTICS_UNSOLD_ITEM_LIMIT = 50;

export type MenuAnalyticsDay = {
  /** YYYY-MM-DD */
  date: string;
  sales: number;
  orders: number;
};

export type MenuAnalyticsMonth = {
  /** YYYY-MM */
  month: string;
  /** First and last day counted, YYYY-MM-DD. `to` is today for the current month. */
  from: string;
  to: string;
  sales: number;
  orders: number;
  averageOrderValue: number;
  cancelledOrders: number;
  daily: MenuAnalyticsDay[];
};

export type MenuAnalyticsItem = {
  /** Menu item or combo id; the name for lines whose item was deleted. */
  key: string;
  itemType: MenuOrderItemType;
  name: string;
  quantity: number;
  revenue: number;
};

export type MenuAnalyticsOrderType = {
  orderType: MenuOrderType;
  sales: number;
  orders: number;
};

export type MenuAnalyticsBusyHour = {
  /** ISO weekday: 1 = Monday … 7 = Sunday. */
  weekday: number;
  /** 0–23 in the business's time zone. */
  hour: number;
  orders: number;
};

export type MenuAnalyticsUnsoldItem = {
  id: string;
  name: string;
  categoryName: string;
};

/**
 * Completed orders only. The selected month is compared with the whole
 * months before it; when it's the current month it runs to today.
 */
/** Today's figures in the business's time zone, whatever month is selected. */
export type MenuAnalyticsToday = {
  /** YYYY-MM-DD */
  date: string;
  sales: number;
  orders: number;
  cancelledOrders: number;
};

export type MenuOrderAnalyticsDto = {
  month: string;
  currency: string;
  timezone: string;
  today: MenuAnalyticsToday;
  isMonthToDate: boolean;
  /** Selected month first, then the months before it. */
  months: MenuAnalyticsMonth[];
  topItemsByRevenue: MenuAnalyticsItem[];
  topItemsByQuantity: MenuAnalyticsItem[];
  orderTypes: MenuAnalyticsOrderType[];
  busyHours: MenuAnalyticsBusyHour[];
  unsoldItems: MenuAnalyticsUnsoldItem[];
  unsoldItemCount: number;
};

export type MenuAnalyticsMonthWindow = {
  month: string;
  from: string;
  to: string;
};

/** The location's currency and time zone, or INR and IST when missing or invalid. */
export function analyticsLocale(
  currency: string | null | undefined,
  timeZone: string | null | undefined,
): { currency: string; timeZone: string } {
  return {
    currency: currency?.trim() || ANALYTICS_FALLBACK_CURRENCY,
    timeZone:
      timeZone && isValidTimeZone(timeZone)
        ? timeZone
        : ANALYTICS_FALLBACK_TIME_ZONE,
  };
}

/**
 * The selected month and the `count - 1` months before it, newest first.
 * A month that includes `today` ends today; the others are whole months.
 */
export function analyticsMonthWindows(
  month: string,
  today: string,
  count: number,
): MenuAnalyticsMonthWindow[] {
  const [year, monthNumber] = month.split('-').map(Number);
  return Array.from({ length: count }, (_, index) => {
    const ym = addMonthsToYearMonth(year, monthNumber, -index);
    const from = formatIsoDateParts(ym.year, ym.month, 1);
    const last = formatIsoDateParts(
      ym.year,
      ym.month,
      lastDayOfMonth(ym.year, ym.month),
    );
    return { month: from.slice(0, 7), from, to: last > today ? today : last };
  });
}

/** Every day from `from` to `to`, zero where nothing sold. */
export function fillDailySeries(
  window: MenuAnalyticsMonthWindow,
  byDate: Map<string, { sales: number; orders: number }>,
): MenuAnalyticsDay[] {
  const days: MenuAnalyticsDay[] = [];
  for (
    let date = window.from;
    date <= window.to;
    date = addDaysToIsoDate(date, 1)
  ) {
    const row = byDate.get(date);
    days.push({ date, sales: row?.sales ?? 0, orders: row?.orders ?? 0 });
  }
  return days;
}

/** Month totals from its daily series and cancelled count. */
export function monthTotals(
  window: MenuAnalyticsMonthWindow,
  daily: MenuAnalyticsDay[],
  cancelledOrders: number,
): MenuAnalyticsMonth {
  const sales = roundMoney(daily.reduce((sum, day) => sum + day.sales, 0));
  const orders = daily.reduce((sum, day) => sum + day.orders, 0);
  return {
    ...window,
    sales,
    orders,
    averageOrderValue: orders > 0 ? roundMoney(sales / orders) : 0,
    cancelledOrders,
    daily,
  };
}

/** The `limit` best sellers by revenue or by quantity, ties broken by the other. */
export function topItems(
  rows: MenuAnalyticsItem[],
  by: 'revenue' | 'quantity',
  limit: number,
): MenuAnalyticsItem[] {
  const other = by === 'revenue' ? 'quantity' : 'revenue';
  return [...rows]
    .sort((a, b) => b[by] - a[by] || b[other] - a[other])
    .slice(0, limit);
}

/** Rounds to cents, so float sums don't show as 1200.0000001. */
function roundMoney(amount: number): number {
  return toRupees(toPaise(amount));
}
