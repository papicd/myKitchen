import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Message, MessageDocument } from './schemas/message.schema.js';
import { User, UserDocument } from '../users/schemas/user.schema.js';

@Injectable()
export class ChatService {
  constructor(
    @InjectModel(Message.name) private messageModel: Model<MessageDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
  ) {}

  async sendMessage(senderId: string, recipientId: string, text: string) {
    if (!Types.ObjectId.isValid(recipientId)) {
      throw new BadRequestException('Nevažeći ID korisnika.');
    }


    const trimmed = (text ?? '').trim();
    if (!trimmed) {
      throw new BadRequestException('Poruka ne može biti prazna.');
    }

    if (trimmed.length > 2000) {
      throw new BadRequestException('Poruka ne može biti duža od 2000 znakova.');
    }

    const recipient = await this.userModel.findById(recipientId).lean();
    if (!recipient) {
      throw new NotFoundException('Korisnik nije pronađen.');
    }

    const message = await this.messageModel.create({
      senderId: new Types.ObjectId(senderId),
      recipientId: new Types.ObjectId(recipientId),
      text: trimmed,
    });

    return this.formatMessage(message);
  }

  async getConversation(userId: string, otherUserId: string, page = 1, limit = 50) {
    if (!Types.ObjectId.isValid(otherUserId)) {
      throw new BadRequestException('Nevažeći ID korisnika.');
    }

    const userOid = new Types.ObjectId(userId);
    const otherOid = new Types.ObjectId(otherUserId);

    const safeLimit = Math.min(Math.max(1, limit), 100);
    const safeSkip = (Math.max(1, page) - 1) * safeLimit;

    const [messages] = await Promise.all([
      this.messageModel
        .find({
          $or: [
            { senderId: userOid, recipientId: otherOid },
            { senderId: otherOid, recipientId: userOid },
          ],
        })
        .sort({ createdAt: -1 })
        .skip(safeSkip)
        .limit(safeLimit)
        .lean(),
      this.messageModel.updateMany(
        { senderId: otherOid, recipientId: userOid, isRead: false },
        { isRead: true },
      ),
    ]);

    const otherUser = await this.userModel
      .findById(otherOid)
      .select('firstName lastName username avatarUrl')
      .lean();

    if (!otherUser) {
      throw new NotFoundException('Korisnik nije pronađen.');
    }

    return {
      messages: messages.reverse().map((m) => this.formatMessage(m)),
      otherUser: {
        id: String(otherUser._id),
        firstName: otherUser.firstName,
        lastName: otherUser.lastName,
        username: otherUser.username,
        avatarUrl: otherUser.avatarUrl ?? null,
      },
    };
  }

  async getConversations(userId: string) {
    const userOid = new Types.ObjectId(userId);

    const convos = await this.messageModel.aggregate([
      {
        $match: {
          $or: [{ senderId: userOid }, { recipientId: userOid }],
        },
      },
      {
        $addFields: {
          otherUserId: {
            $cond: {
              if: { $eq: ['$senderId', userOid] },
              then: '$recipientId',
              else: '$senderId',
            },
          },
        },
      },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$otherUserId',
          lastMessage: { $first: '$$ROOT' },
          unreadCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$recipientId', userOid] },
                    { $eq: ['$isRead', false] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'user',
        },
      },
      { $unwind: '$user' },
      { $sort: { 'lastMessage.createdAt': -1 } },
    ]);

    const totalUnread = (convos as any[]).reduce(
      (sum: number, c: any) => sum + (c.unreadCount || 0),
      0,
    );

    return {
      conversations: (convos as any[]).map((c) => ({
        user: {
          id: String(c.user._id),
          firstName: c.user.firstName,
          lastName: c.user.lastName,
          username: c.user.username,
          avatarUrl: c.user.avatarUrl ?? null,
        },
        lastMessage: {
          id: String(c.lastMessage._id),
          text: c.lastMessage.text,
          senderId: String(c.lastMessage.senderId),
          recipientId: String(c.lastMessage.recipientId),
          isRead: c.lastMessage.isRead,
          createdAt: c.lastMessage.createdAt,
        },
        unreadCount: c.unreadCount,
      })),
      totalUnread,
    };
  }

  private formatMessage(message: any) {
    return {
      id: String(message._id),
      senderId: String(message.senderId),
      recipientId: String(message.recipientId),
      text: message.text,
      isRead: message.isRead,
      createdAt: message.createdAt,
    };
  }
}

