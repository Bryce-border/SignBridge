import type { WsEvent } from '@signbridge/shared';

type Socket = {
  readyState: number;
  send: (data: string) => void;
  on: (event: string, cb: (...args: any[]) => void) => void;
};

export interface SessionHub {
  add(sessionId: string, socket: Socket): void;
  remove(sessionId: string, socket: Socket): void;
  broadcast(sessionId: string, event: WsEvent): void;
  size(sessionId: string): number;
}

/** 同一会话可多端订阅；推送失败不影响主流程 */
export function createSessionHub(): SessionHub {
  const rooms = new Map<string, Set<Socket>>();

  return {
    add(sessionId, socket) {
      const set = rooms.get(sessionId) ?? new Set<Socket>();
      set.add(socket);
      rooms.set(sessionId, set);
    },

    remove(sessionId, socket) {
      const set = rooms.get(sessionId);
      if (!set) return;
      set.delete(socket);
      if (set.size === 0) rooms.delete(sessionId);
    },

    broadcast(sessionId, event) {
      const set = rooms.get(sessionId);
      if (!set) return;
      const payload = JSON.stringify(event);
      for (const socket of set) {
        try {
          if (socket.readyState === 1) socket.send(payload);
        } catch {
          set.delete(socket);
        }
      }
    },

    size(sessionId) {
      return rooms.get(sessionId)?.size ?? 0;
    },
  };
}
