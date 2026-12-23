import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  apiErrorResponseSchema,
  type ChatMessage,
  type ChatUnread,
  chatUnreadSchema,
  type Conversation,
  conversationSchema,
  type ConversationsPage,
  conversationsPageSchema,
  conversationsQuerySchema,
  markReadSchema,
  type MessagesPage,
  messageSchema,
  messagesPageSchema,
  messagesQuerySchema,
  sendMessageSchema,
  startConversationSchema,
} from '@bholtav/validation';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/decorators.js';
import { IdempotencyKey } from '../idempotency/idempotency.js';
import { ChatService } from './chat.service.js';

const errorDoc = { standardSchema: apiErrorResponseSchema };
const conversationIdSchema = z.uuid();
const noContentSchema = z.undefined();
/** Chat responses are personal and carry signed photo links: never stored by any cache. */
const NO_STORE = 'private, no-store';

/** Chat between a listing's buyer and its seller (Step 14). Members only. */
@ApiTags('chat')
@ApiBearerAuth()
@Controller('conversations')
@ApiUnauthorizedResponse({ description: 'Not signed in.', ...errorDoc })
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: conversationSchema })
  @ApiOperation({
    summary: 'Open your chat about a listing, as its buyer (created on first use)',
    description:
      'A new chat needs a live listing (active or reserved) that is not yours. Returns your ' +
      'existing chat about the listing if there is one (200), whatever the listing state. A chat ' +
      'without messages is not listed until the first message.',
  })
  @ApiOkResponse({ description: 'Your existing chat.', standardSchema: conversationSchema })
  @ApiCreatedResponse({ description: 'A new chat.', standardSchema: conversationSchema })
  @ApiNotFoundResponse({
    description: 'No such listing, or not public (`chat.listing_unavailable`).',
    ...errorDoc,
  })
  @ApiConflictResponse({
    description:
      'Your own listing (`chat.own_listing`) or a listing that is sold or otherwise closed ' +
      '(`chat.listing_unavailable`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit (new chats).', ...errorDoc })
  async start(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: startConversationSchema }) body: z.output<typeof startConversationSchema>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Conversation> {
    const result = await this.chat.start(auth.userId, body.listingId.toLowerCase());
    if (result.created) void reply.status(201);
    return result.conversation;
  }

  @Get()
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: conversationsPageSchema })
  @ApiOperation({
    summary: 'Your chats (buyer and seller), newest message first',
    description: 'Only chats with at least one message.',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: conversationsPageSchema })
  @ApiBadRequestResponse({ description: 'Invalid cursor or limit.', ...errorDoc })
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: conversationsQuerySchema }) query: z.output<typeof conversationsQuerySchema>,
  ): Promise<ConversationsPage> {
    return this.chat.list(auth.userId, query);
  }

  @Get('unread-count')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: chatUnreadSchema })
  @ApiOperation({ summary: 'Unread messages over all your chats (for the badge)' })
  @ApiOkResponse({ description: 'The count.', standardSchema: chatUnreadSchema })
  unreadCount(@CurrentAuth() auth: AuthContext): Promise<ChatUnread> {
    return this.chat.unreadCount(auth.userId);
  }

  @Get(':id')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: conversationSchema })
  @ApiOperation({ summary: 'One of your chats' })
  @ApiOkResponse({ description: 'The chat.', standardSchema: conversationSchema })
  @ApiNotFoundResponse({
    description: 'No such chat, or not yours (`chat.conversation_not_found`).',
    ...errorDoc,
  })
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: conversationIdSchema }) id: string,
  ): Promise<Conversation> {
    return this.chat.get(auth.userId, id.toLowerCase());
  }

  @Get(':id/messages')
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: messagesPageSchema })
  @ApiOperation({
    summary: 'Messages of a chat: newest first, or newer than `after` (oldest first)',
    description:
      'Without `after`: newest first, `cursor` pages to older messages. With `after` (an ISO ' +
      'time, e.g. the newest `createdAt` you have): the messages created after it, oldest first; ' +
      'ask again from the newest one while `nextCursor` is not null (resync after a reconnect). ' +
      'Photo links are signed and expire after an hour: do not store them.',
  })
  @ApiOkResponse({ description: 'One page.', standardSchema: messagesPageSchema })
  @ApiBadRequestResponse({
    description: 'Invalid cursor, limit or `after`, or both `cursor` and `after`.',
    ...errorDoc,
  })
  @ApiNotFoundResponse({
    description: 'No such chat, or not yours (`chat.conversation_not_found`).',
    ...errorDoc,
  })
  messages(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: conversationIdSchema }) id: string,
    @Query({ schema: messagesQuerySchema }) query: z.output<typeof messagesQuerySchema>,
  ): Promise<MessagesPage> {
    return this.chat.messages(auth.userId, id.toLowerCase(), query);
  }

  @Post(':id/messages')
  @HttpCode(201)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: messageSchema })
  @ApiOperation({
    summary: 'Send a text or a photo',
    description:
      'A photo is uploaded first (`POST /v1/media/uploads` with purpose `chat_image`) and sent ' +
      'once it is `ready`. Until a deal is accepted, text with a phone number, UPI ID or email ' +
      'address is refused (`chat.contact_details_blocked`) and nothing is saved. Retries with ' +
      'the same `Idempotency-Key` return the message already sent.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'A new value (e.g. a UUID) per message, reused for its retries. 1–255 characters.',
  })
  @ApiCreatedResponse({ description: 'The saved message.', standardSchema: messageSchema })
  @ApiBadRequestResponse({
    description:
      'Invalid message or missing `Idempotency-Key`, or contact details before a deal ' +
      '(`chat.contact_details_blocked`).',
    ...errorDoc,
  })
  @ApiNotFoundResponse({
    description: 'No such chat, or not yours (`chat.conversation_not_found`).',
    ...errorDoc,
  })
  @ApiConflictResponse({
    description:
      'The photo is not a processed chat photo of yours, or is already sent (`chat.media_not_ready`).',
    ...errorDoc,
  })
  @ApiUnprocessableEntityResponse({
    description:
      'The `Idempotency-Key` was used for a different message (`idempotency.key_reused`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  send(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: conversationIdSchema }) id: string,
    @Body({ schema: sendMessageSchema }) body: z.output<typeof sendMessageSchema>,
    @IdempotencyKey() idempotencyKey: string,
  ): Promise<ChatMessage> {
    return this.chat.send(auth.userId, id.toLowerCase(), body, idempotencyKey);
  }

  @Post(':id/read')
  @HttpCode(204)
  @Header('Cache-Control', NO_STORE)
  @SerializeOptions({ schema: noContentSchema })
  @ApiOperation({
    summary: 'Mark the chat read up to a message (read receipts, unread badge)',
    description: 'Your read time only moves forward. The other member gets a `chat:read` event.',
  })
  @ApiNoContentResponse({ description: 'Marked.' })
  @ApiBadRequestResponse({ description: 'Not a message of this chat.', ...errorDoc })
  @ApiNotFoundResponse({
    description: 'No such chat, or not yours (`chat.conversation_not_found`).',
    ...errorDoc,
  })
  @ApiTooManyRequestsResponse({ description: 'Rate limit.', ...errorDoc })
  async markRead(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: conversationIdSchema }) id: string,
    @Body({ schema: markReadSchema }) body: z.output<typeof markReadSchema>,
  ): Promise<void> {
    await this.chat.markRead(auth.userId, id.toLowerCase(), body.lastReadMessageId.toLowerCase());
  }
}
