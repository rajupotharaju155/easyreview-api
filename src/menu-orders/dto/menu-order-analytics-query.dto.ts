import { IsOptional, Matches } from 'class-validator';
import { YEAR_MONTH_PATTERN } from '../../cash/dto/cash-summary-query.dto';

export class MenuOrderAnalyticsQueryDto {
  /** YYYY-MM in the business's time zone. Defaults to the current month. */
  @IsOptional()
  @Matches(YEAR_MONTH_PATTERN, { message: 'month must be YYYY-MM' })
  month?: string;
}
