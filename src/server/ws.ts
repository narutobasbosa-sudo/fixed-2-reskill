import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyAccessToken } from './security.js';

interface AuthedSocket extends WebSocket {
  userId?: number;
  isAlive?: boolean;
}

class RealtimeHub {
  private wss: WebSocketServer | null = null;
  private clientsByUser = new Map<number, Set<AuthedSocket>>();
  private heartbeatInterval: NodeJS.Timeout | null = null;

  attach(server: HttpServer): void {
    if (this.wss) return;

    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws: AuthedSocket, req) => {
      ws.isAlive = true;

      try {
        const url = new URL(req.url || '/ws', 'http://localhost');
        const token = url.searchParams.get('token');
        if (token) {
          const payload = verifyAccessToken(token);
          this.registerSocket(payload.sub, ws);
        }
      } catch {
        ws.close(1008, 'Invalid authentication token');
        return;
      }

      ws.on('pong', () => {
        ws.isAlive = true;
      });

      ws.on('message', (raw) => {
        try {
          const parsed = JSON.parse(raw.toString()) as { type?: string; token?: string };
          if (parsed.type === 'auth' && parsed.token) {
            const payload = verifyAccessToken(parsed.token);
            this.registerSocket(payload.sub, ws);
            ws.send(JSON.stringify({ type: 'auth:ok', userId: payload.sub }));
          }
        } catch {
          // Ignore malformed client frames safely
        }
      });

      ws.on('close', () => {
        if (ws.userId !== undefined) {
          const set = this.clientsByUser.get(ws.userId);
          if (set) {
            set.delete(ws);
            if (set.size === 0) {
              this.clientsByUser.delete(ws.userId);
            }
          }
        }
      });
    });

    this.heartbeatInterval = setInterval(() => {
      if (!this.wss) return;
      for (const client of this.wss.clients) {
        const authed = client as AuthedSocket;
        if (authed.isAlive === false) {
          authed.terminate();
          continue;
        }
        authed.isAlive = false;
        authed.ping();
      }
    }, 30000);
  }

  private registerSocket(userId: number, ws: AuthedSocket): void {
    ws.userId = userId;
    if (!this.clientsByUser.has(userId)) {
      this.clientsByUser.set(userId, new Set());
    }
    this.clientsByUser.get(userId)!.add(ws);
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'connected', userId, onlineUsers: this.getOnlineUserIds() }));
    }
  }

  getOnlineUserIds(): number[] {
    return Array.from(this.clientsByUser.keys());
  }

  sendToUser(userId: number, event: Record<string, unknown>): void {
    const sockets = this.clientsByUser.get(userId);
    if (!sockets) return;
    const payload = JSON.stringify(event);
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  broadcastToUsers(userIds: number[], event: Record<string, unknown>): void {
    const unique = new Set(userIds);
    for (const id of unique) {
      this.sendToUser(id, event);
    }
  }

  close(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
    this.clientsByUser.clear();
  }
}

export const realtimeHub = new RealtimeHub();
