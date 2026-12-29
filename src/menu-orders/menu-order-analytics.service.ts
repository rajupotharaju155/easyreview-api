import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { todayInTimeZone } from '../common/utils/time-zone.util';
import { LocationAccessService } from '../locations/location-access.service';
import { MenuItem } from '../menu/entities/menu-item.entity';
import { MenuOrderAnalyticsQueryDto } from './dto/menu-order-analytics-query.dto';
import { MenuOrder } from './entities/menu-order.entity';
import { MenuOrderSource } from './enums/menu-order-source.enum';
import { MenuOrderStatus } from './enums/menu-order-status.enum';
import { MenuOrderType } from './enums/menu-order-type.enum';
import {
  ANALYTICS_MONTH_COUNT,
  ANALYTICS_TOP_ITEM_COUNT,
  ANALYTICS_UNSOLD_ITEM_LIMIT,
  analyticsLocale,
  analyticsMonthWindows,
  fillDailySeries,
  MenuAnalyticsBusyHour,
  MenuAnalyticsItem,
  MenuAnalyticsMonthWindow,
  MenuAnalyticsOrderType,
  MenuAnalyticsUnsoldItem,
  MenuOrderAnalyticsDto,
  monthTotals,
  topItems,
} from './menu-order-analytics.util';

/** Which location's orders, in which currency, between which dates (inclusive). */
type AnalyticsScope = {
  locationId: string;
  currency: string;
  timeZone: string;
  from: string;
  to: string;
};

type DailyRow = {
  date: string;
  sales: number;
  orders: number;
  cancelled: number;
};

/** Sales analytics for EasyMenu orders: completed orders only. */
@Injectable()
export class MenuOrderAnalyticsService {
  constructor(
    @InjectRepository(MenuOrder)
    private readonly orderRepository: Repository<MenuOrder>,
    @InjectRepository(MenuItem)
    private readonly menuItemRepository: Repository<MenuItem>,
    private readonly locationAccess: LocationAccessService,
  ) {}

  async getAnalytics(
    locationId: string,
    query: MenuOrderAnalyticsQueryDto,
  ): Promise<MenuOrderAnalyticsDto> {
    const location = await this.locationAccess
      .ownedQuery(locationId)
      .select(['location.id', 'location.currency', 'location.timezone'])
      .getOne();
    if (!location) throw this.locationAccess.notFound(locationId);

    const { currency, timeZone } = analyticsLocale(
      location.currency,
      location.timezone,
    );
    const today = todayInTimeZone(timeZone);
    const thisMonth = today.slice(0, 7);
    const month = query.month ?? thisMonth;
    if (month > thisMonth) {
      throw new BadRequestException("month can't be in the future");
    }

    const windows = analyticsMonthWindows(month, today, ANALYTICS_MONTH_COUNT);
    const selected = windows[0];
    const scope: AnalyticsScope = {
      locationId,
      currency,
      timeZone,
      from: selected.from,
      to: selected.to,
    };
    const [
      dailyRows,
      [todayRow],
      itemRows,
      orderTypes,
      busyHours,
      unsoldItems,
    ] = await Promise.all([
      this.dailyRows({ ...scope, from: windows[windows.length - 1].from }),
      this.dailyRows({ ...scope, from: today, to: today }),
      this.itemRows(scope),
      this.orderTypes(scope),
      this.busyHours(scope),
      this.unsoldItems(scope),
    ]);

    return {
      month,
      currency,
      timezone: timeZone,
      today: {
        date: today,
        sales: todayRow?.sales ?? 0,
        orders: todayRow?.orders ?? 0,
        cancelledOrders: todayRow?.cancelled ?? 0,
      },
      isMonthToDate: selected.to === today,
      months: windows.map((window) => this.toMonth(window, dailyRows)),
      topItemsByRevenue: topItems(
        itemRows,
        'revenue',
        ANALYTICS_TOP_ITEM_COUNT,
      ),
      topItemsByQuantity: topItems(
        itemRows,
        'quantity',
        ANALYTICS_TOP_ITEM_COUNT,
      ),
      orderTypes,
      busyHours,
      unsoldItems: unsoldItems.slice(0, ANALYTICS_UNSOLD_ITEM_LIMIT),
      unsoldItemCount: unsoldItems.length,
    };
  }

  private toMonth(window: MenuAnalyticsMonthWindow, rows: DailyRow[]) {
    const inWindow = rows.filter(
      (row) => row.date >= window.from && row.date <= window.to,
    );
    const daily = fillDailySeries(
      window,
      new Map(inWindow.map((row) => [row.date, row])),
    );
    const cancelled = inWindow.reduce((sum, row) => sum + row.cancelled, 0);
    return monthTotals(window, daily, cancelled);
  }

  /** Completed sales and orders, and cancelled orders, per day. */
  private async dailyRows(scope: AnalyticsScope): Promise<DailyRow[]> {
    const rows: Array<Record<keyof DailyRow, string>> = await this.ordersQuery(
      scope,
      [MenuOrderStatus.COMPLETED, MenuOrderStatus.CANCELLED],
    )
      .select(`to_char(o.orderDate, 'YYYY-MM-DD')`, 'date')
      .addSelect(
        'COALESCE(SUM(o.totalAmount) FILTER (WHERE o.status = :completed), 0)',
        'sales',
      )
      .addSelect('COUNT(*) FILTER (WHERE o.status = :completed)', 'orders')
      .addSelect('COUNT(*) FILTER (WHERE o.status = :cancelled)', 'cancelled')
      .setParameters({
        completed: MenuOrderStatus.COMPLETED,
        cancelled: MenuOrderStatus.CANCELLED,
      })
      .groupBy('o.orderDate')
      .getRawMany();
    return rows.map((row) => ({
      date: row.date,
      sales: Number(row.sales),
      orders: Number(row.orders),
      cancelled: Number(row.cancelled),
    }));
  }

  /** Quantity and revenue per menu item or combo, under its current name. */
  private async itemRows(scope: AnalyticsScope): Promise<MenuAnalyticsItem[]> {
    const keyExpression = 'COALESCE(i.menuItemId, i.comboId, i.itemName)';
    const rows: Array<
      Pick<MenuAnalyticsItem, 'key' | 'itemType' | 'name'> & {
        quantity: string;
        revenue: string;
      }
    > = await this.ordersQuery(scope, [MenuOrderStatus.COMPLETED])
      .innerJoin('o.items', 'i')
      // Gone when the item was deleted; the name as ordered is used then.
      .leftJoin('i.menuItem', 'mi')
      .select('i.itemType', 'itemType')
      .addSelect(keyExpression, 'key')
      .addSelect('COALESCE(MAX(mi.name), MAX(i.itemName))', 'name')
      .addSelect('SUM(i.quantity)', 'quantity')
      .addSelect('SUM(i.lineTotal)', 'revenue')
      .groupBy('i.itemType')
      .addGroupBy(keyExpression)
      .getRawMany();
    return rows.map((row) => ({
      ...row,
      quantity: Number(row.quantity),
      revenue: Number(row.revenue),
    }));
  }

  private async orderTypes(
    scope: AnalyticsScope,
  ): Promise<MenuAnalyticsOrderType[]> {
    const rows: Array<{
      orderType: MenuOrderType;
      sales: string;
      orders: string;
    }> = await this.ordersQuery(scope, [MenuOrderStatus.COMPLETED])
      .select('o.orderType', 'orderType')
      .addSelect('SUM(o.totalAmount)', 'sales')
      .addSelect('COUNT(*)', 'orders')
      .groupBy('o.orderType')
      .getRawMany();
    return rows
      .map((row) => ({
        orderType: row.orderType,
        sales: Number(row.sales),
        orders: Number(row.orders),
      }))
      .sort((a, b) => b.sales - a.sales);
  }

  /**
   * Completed guest orders per weekday and hour, in the business's time zone.
   * Orders the owner recorded by hand are left out: their time is when they
   * were entered, not when the sale happened.
   */
  private async busyHours(
    scope: AnalyticsScope,
  ): Promise<MenuAnalyticsBusyHour[]> {
    const rows: Array<Record<keyof MenuAnalyticsBusyHour, string>> =
      await this.ordersQuery(scope, [MenuOrderStatus.COMPLETED])
        .select(
          'EXTRACT(ISODOW FROM o.createdAt AT TIME ZONE :timeZone)::int',
          'weekday',
        )
        .addSelect(
          'EXTRACT(HOUR FROM o.createdAt AT TIME ZONE :timeZone)::int',
          'hour',
        )
        .addSelect('COUNT(*)', 'orders')
        .andWhere('o.source = :source', { source: MenuOrderSource.MENU })
        .setParameter('timeZone', scope.timeZone)
        .groupBy('"weekday"')
        .addGroupBy('"hour"')
        .getRawMany();
    return rows.map((row) => ({
      weekday: Number(row.weekday),
      hour: Number(row.hour),
      orders: Number(row.orders),
    }));
  }

  /** Available menu items that were on the menu but had no completed order. */
  private async unsoldItems(
    scope: AnalyticsScope,
  ): Promise<MenuAnalyticsUnsoldItem[]> {
    return this.menuItemRepository
      .createQueryBuilder('mi')
      .innerJoin('mi.category', 'c')
      .select('mi.id', 'id')
      .addSelect('mi.name', 'name')
      .addSelect('c.name', 'categoryName')
      .where('mi.locationId = :locationId', { locationId: scope.locationId })
      .andWhere('mi.isNotAvailable = false')
      .andWhere('(mi.createdAt AT TIME ZONE :timeZone)::date <= :to', {
        timeZone: scope.timeZone,
        to: scope.to,
      })
      .andWhere(
        `NOT EXISTS (
          SELECT 1 FROM menu_order_items soldItem
          INNER JOIN menu_orders soldOrder ON soldOrder.id = soldItem."orderId"
          WHERE soldItem."menuItemId" = mi.id
            AND soldOrder."locationId" = :locationId
            AND soldOrder.status = :completed
            AND soldOrder."orderDate" BETWEEN :from AND :to
        )`,
        { completed: MenuOrderStatus.COMPLETED, from: scope.from },
      )
      .orderBy('c.sortOrder', 'ASC')
      .addOrderBy('mi.sortOrder', 'ASC')
      .getRawMany<MenuAnalyticsUnsoldItem>();
  }

  /** Orders of the scope's location, currency and dates, in the given statuses. */
  private ordersQuery(scope: AnalyticsScope, statuses: MenuOrderStatus[]) {
    return this.orderRepository
      .createQueryBuilder('o')
      .where('o.locationId = :locationId', { locationId: scope.locationId })
      .andWhere('o.currency = :currency', { currency: scope.currency })
      .andWhere('o.status IN (:...statuses)', { statuses })
      .andWhere('o.orderDate BETWEEN :from AND :to', {
        from: scope.from,
        to: scope.to,
      });
  }
}
