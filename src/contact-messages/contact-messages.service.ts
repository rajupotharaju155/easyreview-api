import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PaginatedResponseDto } from '../common/dto/paginated-response.dto';
import { EmailService } from '../email/email.service';
import { formatDateTimeIst } from '../subscriptions/utils/ist-date.util';
import { CreateContactMessageDto } from './dto/create-contact-message.dto';
import { HqContactMessagesQueryDto } from './dto/hq-contact-messages-query.dto';
import { ContactMessage } from './entities/contact-message.entity';

@Injectable()
export class ContactMessagesService {
  private readonly logger = new Logger(ContactMessagesService.name);

  constructor(
    @InjectRepository(ContactMessage)
    private readonly contactMessageRepository: Repository<ContactMessage>,
    private readonly emailService: EmailService,
  ) {}

  async create(
    dto: CreateContactMessageDto,
    userId?: string | null,
  ): Promise<ContactMessage> {
    const contactMessage = this.contactMessageRepository.create({
      name: dto.name,
      email: dto.email,
      countryCode: dto.countryCode,
      phone: dto.phone,
      message: dto.message,
      submittedFrom: dto.submittedFrom,
      userId: userId ?? null,
    });
    const saved = await this.contactMessageRepository.save(contactMessage);
    this.notifyAdmin(saved);
    return saved;
  }

  /**
   * Sends the admin email without awaiting it, so the submit response
   * returns as soon as the message row is saved.
   */
  private notifyAdmin(contactMessage: ContactMessage): void {
    void this.emailService
      .sendAdminContactMessageReceived({
        name: contactMessage.name,
        email: contactMessage.email,
        phone: `${contactMessage.countryCode} ${contactMessage.phone}`.trim(),
        submittedFrom: contactMessage.submittedFrom,
        message: contactMessage.message,
        submittedAtIst: formatDateTimeIst(contactMessage.createdAt),
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Failed to send contact message email for ${contactMessage.id}: ${message}`,
        );
      });
  }

  async findAllForHq(
    query: HqContactMessagesQueryDto,
  ): Promise<PaginatedResponseDto<ContactMessage>> {
    const { page = 1, limit = 10, search, submittedFrom } = query;
    const qb = this.contactMessageRepository
      .createQueryBuilder('message')
      .leftJoinAndSelect('message.user', 'user')
      .orderBy('message.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    if (submittedFrom) {
      qb.andWhere('message.submittedFrom = :submittedFrom', { submittedFrom });
    }

    const term = search?.trim();
    if (term) {
      qb.andWhere(
        '(message.name ILIKE :term OR message.email ILIKE :term OR message.phone ILIKE :term OR message.message ILIKE :term)',
        { term: `%${term}%` },
      );
    }

    const [data, total] = await qb.getManyAndCount();
    return new PaginatedResponseDto(data, total, page, limit);
  }

  async findOneForHq(id: string): Promise<ContactMessage> {
    const contactMessage = await this.contactMessageRepository.findOne({
      where: { id },
      relations: { user: true },
    });
    if (!contactMessage) {
      throw new NotFoundException(`Contact message "${id}" not found`);
    }
    return contactMessage;
  }

  async removeForHq(id: string): Promise<ContactMessage> {
    const contactMessage = await this.findOneForHq(id);
    await this.contactMessageRepository.remove(contactMessage);
    return contactMessage;
  }
}
