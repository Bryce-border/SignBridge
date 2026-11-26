import type { FastifyInstance } from 'fastify';
import { conversationMessageSchema } from '@signbridge/shared';
import type { ConversationMessageResponse } from '@signbridge/shared';
import type { RouteContext } from './types';

export async function registerConversationRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
): Promise<void> {
  app.post('/api/conversation/message', async (req): Promise<ConversationMessageResponse> => {
    const body = conversationMessageSchema.parse(req.body);
    return ctx.agent.confirmAnswer(body.sessionId, body.text, body.replyTo);
  });
}
