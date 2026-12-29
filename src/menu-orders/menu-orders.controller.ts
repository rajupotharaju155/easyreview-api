import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CreateManualMenuOrderDto } from './dto/create-menu-order.dto';
import { MenuOrderAnalyticsQueryDto } from './dto/menu-order-analytics-query.dto';
import { MenuOrdersQueryDto } from './dto/menu-orders-query.dto';
import { UpdateMenuOrderSettingsDto } from './dto/update-menu-order-settings.dto';
import { UpdateMenuOrderStatusDto } from './dto/update-menu-order-status.dto';
import { MenuOrderAnalyticsService } from './menu-order-analytics.service';
import { MenuOrderPlacementService } from './menu-order-placement.service';
import { MenuOrdersService } from './menu-orders.service';

@Controller('locations/:locationId/menu-orders')
export class MenuOrdersController {
  constructor(
    private readonly menuOrdersService: MenuOrdersService,
    private readonly analyticsService: MenuOrderAnalyticsService,
    private readonly placementService: MenuOrderPlacementService,
  ) {}

  @Get()
  list(
    @Param('locationId') locationId: string,
    @Query() query: MenuOrdersQueryDto,
  ) {
    return this.menuOrdersService.list(locationId, query);
  }

  /** Records an order taken offline; completed unless another status is given. */
  @Post()
  create(
    @Param('locationId') locationId: string,
    @Body() dto: CreateManualMenuOrderDto,
  ) {
    return this.placementService.placeManual(locationId, dto);
  }

  @Get('summary')
  summary(@Param('locationId') locationId: string) {
    return this.menuOrdersService.summary(locationId);
  }

  @Get('analytics')
  analytics(
    @Param('locationId') locationId: string,
    @Query() query: MenuOrderAnalyticsQueryDto,
  ) {
    return this.analyticsService.getAnalytics(locationId, query);
  }

  @Get('settings')
  getSettings(@Param('locationId') locationId: string) {
    return this.menuOrdersService.getSettings(locationId);
  }

  @Patch('settings')
  updateSettings(
    @Param('locationId') locationId: string,
    @Body() dto: UpdateMenuOrderSettingsDto,
  ) {
    return this.menuOrdersService.updateSettings(locationId, dto);
  }

  @Get(':orderId')
  get(
    @Param('locationId') locationId: string,
    @Param('orderId') orderId: string,
  ) {
    return this.menuOrdersService.get(locationId, orderId);
  }

  @Patch(':orderId/status')
  updateStatus(
    @Param('locationId') locationId: string,
    @Param('orderId') orderId: string,
    @Body() dto: UpdateMenuOrderStatusDto,
  ) {
    return this.menuOrdersService.updateStatus(locationId, orderId, dto);
  }
}
