import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ChatService } from './chat.service.js';

@Controller('chat')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly jwtService: JwtService,
  ) {}

  @Post('messages')
  sendMessage(
    @Body() body: { recipientId?: string; text?: string },
    @Headers('authorization') authorization?: string,
  ) {
    const { userId } = this.getUser(authorization);
    return this.chatService.sendMessage(
      userId,
      String(body.recipientId ?? ''),
      String(body.text ?? ''),
    );
  }

  @Get('conversations')
  getConversations(@Headers('authorization') authorization?: string) {
    const { userId } = this.getUser(authorization);
    return this.chatService.getConversations(userId);
  }

  @Get('conversations/:userId')
  getConversation(
    @Param('userId') otherUserId: string,
    @Headers('authorization') authorization?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const { userId } = this.getUser(authorization);
    return this.chatService.getConversation(
      userId,
      otherUserId,
      page ? Number.parseInt(page, 10) : 1,
      limit ? Number.parseInt(limit, 10) : 50,
    );
  }

  private getUser(authorization?: string) {
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : undefined;

    if (!token) {
      throw new UnauthorizedException('Morate biti prijavljeni');
    }

    try {
      const payload = this.jwtService.verify(token);
      return { userId: String(payload.sub) };
    } catch (error) {
      throw new UnauthorizedException(
        error instanceof Error && error.name === 'TokenExpiredError'
          ? 'Token je istekao'
          : 'Neispravan token',
      );
    }
  }
}

