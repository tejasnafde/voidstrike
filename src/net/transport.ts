// How peers of one room reach each other. The lobby and the sessions only know
// this file; webrtc.ts and loopback.ts implement it.

export interface TransportListener {
  /** A direct link to this peer is open, whoever asked for it. */
  onJoin(peerId: string): void;
  /** The link is gone: the peer left, crashed or became unreachable. */
  onLeave(peerId: string): void;
  onMessage(peerId: string, data: Uint8Array): void;
}

/** What lets a peer back into its room after its game was restarted. */
export interface RoomPass {
  code: string;
  id: string;
  /** Never log it. */
  token: string;
}

export interface Transport {
  readonly selfId: string;
  readonly pass: RoomPass;
  /** Everyone else who is signed in to the room, linked to us or not. */
  readonly peers: readonly string[];
  /** False while the signaling server is out of reach. Open links keep working. */
  readonly online: boolean;
  /** Is this peer still signed in to the room, linked to us or not? */
  inRoom(peerId: string): boolean;
  linked(peerId: string): boolean;
  /** Reliable data not sent yet, on the link where most is waiting. */
  readonly waitingBytes: number;
  /** Open a link. Rejects with a message fit for the player. */
  connect(peerId: string): Promise<void>;
  disconnect(peerId: string): void;
  /**
   * Send to one peer, or to every linked peer with null. Reliable data arrives
   * once and in order; unreliable data may get lost, repeated or reordered.
   */
  send(to: string | null, data: Uint8Array<ArrayBuffer>, reliable: boolean): void;
  /** One listener at a time: the lobby hands over to the session. */
  listen(listener: TransportListener): void;
  /** Host only: let nobody new into the room. */
  lock(): void;
  /** Host only, before lock(): this peer loses its place in the room and may not come back. */
  kick(peerId: string): void;
  close(): void;
}

/** The room is closed, or has forgotten this peer. */
export class RoomGone extends Error {}

/** Finds rooms. All reject with a message fit for the player. */
export interface Rooms {
  create(): Promise<{ code: string; transport: Transport }>;
  join(code: string): Promise<{ code: string; hostId: string; transport: Transport }>;
  /** Takes a seat back. hostId is who opened the room, maybe not who hosts now. Rejects with RoomGone when there is no way back. */
  rejoin(pass: RoomPass): Promise<{ code: string; hostId: string; transport: Transport }>;
}
