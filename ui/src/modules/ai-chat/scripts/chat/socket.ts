// The chat's WebSocket, /api/ai-chat/ws. Protocol documented at the top of
// crate/src/features/ai_chat/chat/bridge.rs (this module's Rust mirror).
import { ModuleSocket } from '../../../../socket';

class ChatSocket extends ModuleSocket {
  /** A Pi command on an attached chat; resolves with the response data. */
  command(chatId: string, command: Record<string, unknown>): Promise<any> {
    return this.request({ type: 'pi', chat_id: chatId, command }).then(reply => reply.data);
  }
}

export const socket = new ChatSocket('/api/ai-chat/ws');
