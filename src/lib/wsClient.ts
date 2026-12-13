import { getAccessToken } from './api';

export type WsEvent =
  | { type: 'connected'; userId: number; onlineUsers: number[] }
  | { type: 'message:created'; exchangeId: number; message: { id: number; exchangeId: number; senderId: number; senderName: string; body: string; createdAt: string } }
  | { type: 'exchange:created'; exchangeId: number; fromName: string }
  | { type: 'exchange:updated'; exchangeId: number; status: string }
  | { type: 'session:scheduled'; exchangeId: number; scheduledAt: string }
  | { type: 'notification:new'; title: string }
  | { type: 'job:completed'; jobId: number; jobType: string };

type Listener = (event: WsEvent) => void;

class WsClient {
  private socket: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private reconnectTimer: number | null = null;
  private shouldConnect = false;

  connect(): void {
    const token = getAccessToken();
    if (!token) return;
    this.shouldConnect = true;
    this.openSocket(token);
  }

  private openSocket(token: string): void {
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(url);
    this.socket = ws;

    ws.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data as string) as WsEvent;
        for (const cb of this.listeners) {
          cb(data);
        }
      } catch {
        // Ignore non-JSON frames
      }
    };

    ws.onclose = () => {
      this.socket = null;
      if (this.shouldConnect) {
        this.reconnectTimer = window.setTimeout(() => {
          const latestToken = getAccessToken();
          if (latestToken && this.shouldConnect) {
            this.openSocket(latestToken);
          }
        }, 3000);
      }
    };
  }

  disconnect(): void {
    this.shouldConnect = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const wsClient = new WsClient();
