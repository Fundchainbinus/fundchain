import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { ClientIp, CurrentUser, type CurrentUserPayload, Public, Roles } from '../../common/auth';
import { ReasonDto } from '../campaigns/campaigns.dto';
import { uploadInterceptor } from '../campaigns/campaigns.controller';
import { DisbursementsService } from './disbursements.service';

class CreateDisbursementDto {
  /** Diabaikan: nominal tahap (20/40/60/80/100%) dihitung backend. Tetap diterima demi klien lama. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Nominal harus bilangan bulat rupiah' })
  @Min(1)
  amount?: number;

  @IsString()
  @MaxLength(2000)
  description!: string;

  /** Bukti yang sudah diunggah langsung ke Supabase (BFD-15) — pengganti field multipart `proof`. */
  @IsOptional()
  @IsUUID('all', { message: 'fileId tidak valid' })
  fileId?: string;
}

@Controller()
export class DisbursementsController {
  constructor(private readonly disbursements: DisbursementsService) {}

  /** multipart/form-data: description, proof (PDF/PNG/JPG ≤4MB) — atau JSON dengan fileId (≤10MB, driver supabase). */
  @Post('campaigns/:id/disbursements')
  @UseInterceptors(uploadInterceptor('proof'))
  create(
    @Param('id', ParseUUIDPipe) campaignId: string,
    @Body() dto: CreateDisbursementDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() user: CurrentUserPayload,
    @ClientIp() ip: string | null,
  ) {
    return this.disbursements.create(campaignId, dto, file, user, ip);
  }

  @Public()
  @Get('campaigns/:id/disbursements')
  list(@Param('id', ParseUUIDPipe) campaignId: string, @CurrentUser() user?: CurrentUserPayload) {
    return this.disbursements.listForCampaign(campaignId, user);
  }

  @Public()
  @Get('campaigns/:id/milestones')
  milestones(@Param('id', ParseUUIDPipe) campaignId: string) {
    return this.disbursements.milestones(campaignId);
  }

  /** JSON { url }: signed URL Supabase (5 menit) atau URL API bertanda tangan untuk file di Postgres. */
  @Get('disbursements/:id/proof/link')
  proofLink(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: CurrentUserPayload) {
    return this.disbursements.proofLink(id, user);
  }

  @Get('disbursements/:id/proof')
  async proof(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { d, stream } = await this.disbursements.openProof(id, user);
    res.setHeader('Content-Type', d.proofType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(d.proofName)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(stream);
  }

  @Roles('ADMIN')
  @Get('admin/disbursements')
  listAdmin(@Query('status') status?: string) {
    return this.disbursements.listAdmin(status);
  }

  @Roles('ADMIN')
  @Post('admin/disbursements/:id/approve')
  @HttpCode(200)
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() admin: CurrentUserPayload, @ClientIp() ip: string | null) {
    return this.disbursements.decide(id, 'APPROVE', admin, null, ip);
  }

  @Roles('ADMIN')
  @Post('admin/disbursements/:id/reject')
  @HttpCode(200)
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() admin: CurrentUserPayload,
    @ClientIp() ip: string | null,
  ) {
    return this.disbursements.decide(id, 'REJECT', admin, dto.reason, ip);
  }

  @Roles('ADMIN')
  @Post('admin/disbursements/:id/mark-paid')
  @HttpCode(200)
  markPaid(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() admin: CurrentUserPayload, @ClientIp() ip: string | null) {
    return this.disbursements.decide(id, 'MARK_PAID', admin, null, ip);
  }

  /** BFD-125: batalkan pencairan APPROVED saat kampanye FROZEN (alasan wajib, audit log, tahap batal tidak dihitung). */
  @Roles('ADMIN')
  @Post('admin/disbursements/:id/cancel')
  @HttpCode(200)
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() admin: CurrentUserPayload,
    @ClientIp() ip: string | null,
  ) {
    return this.disbursements.decide(id, 'CANCEL', admin, dto.reason, ip);
  }
}
