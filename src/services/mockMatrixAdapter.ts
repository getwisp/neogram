import type {
  ActiveVerificationState,
  CreatePollInput,
  CreateRoomInput,
  CreateSpaceInput,
  DirectoryUserResult,
  EventId,
  MatrixImagePack,
  MatrixImagePackItem,
  MatrixImagePackRoomsAccountData,
  MatrixRoom,
  MatrixRoomPreview,
  MatrixSpace,
  MatrixSpaceRoomPreview,
  MatrixTimelineEvent,
  MediaSourceDescriptor,
  MessageLinkPreview,
  RecoveryKeySetupResult,
  RoomId,
  RoomVersionInfo,
  SasEmojiItem,
  SaveImagePackInput,
  SendAttachmentInput,
  SendMessageInput,
  SendStickerInput,
  ServerMessageSearchResult,
  StartLiveLocationInput,
  UserId,
} from '../types/matrix';
import type { AdapterListener, MatrixClientAdapter, MatrixSnapshot } from './matrixAdapter';
import { createInitialSnapshot, ROOM_IDS, SEED_SPACE_ROOMS } from './seedData';
import { LOCAL_PACK_ROOM_ID, loadLocalSavedPacks, saveLocalPack } from './localPackStorage';
import { blobToDataUrl } from './telegramStickers';
import { compileTelegramMarkdownToMatrixHtml } from '../utils/markdownToMatrixHtml';

const NOTES_STORAGE_KEY = 'neogram:contactNotes:v1';
const PACK_ROOMS_STORAGE_KEY = 'neogram:imagePackRooms:v1';

const AUTO_REPLIES = [
  'That feels super snappy! The bubble transition and read checkmarks look right on the money.',
  'Ooh nice — love how clean the spacing is. Want to check the Night or Tinted Dark theme too?',
  'Confirmed on my end! Once we wire `matrix-js-sdk`, this exact timeline event will flow over E2EE.',
  'Try right-clicking this message to pin it or drop a quick reaction ✨',
];

function loadSavedNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(NOTES_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveNotes(notes: Record<string, string>) {
  try {
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // ignore storage errors
  }
}

function loadSavedPackRooms(): MatrixImagePackRoomsAccountData | null {
  try {
    const raw = localStorage.getItem(PACK_ROOMS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as MatrixImagePackRoomsAccountData) : null;
  } catch {
    return null;
  }
}

function savePackRooms(data: MatrixImagePackRoomsAccountData) {
  try {
    localStorage.setItem(PACK_ROOMS_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

const DEMO_SAS_POOL: SasEmojiItem[] = [
  { emoji: '🦄', name: 'Unicorn' },
  { emoji: '🚀', name: 'Rocket' },
  { emoji: '☕', name: 'Coffee' },
  { emoji: '🎸', name: 'Guitar' },
  { emoji: '🦋', name: 'Butterfly' },
  { emoji: '🌙', name: 'Moon' },
  { emoji: '🔑', name: 'Key' },
  { emoji: '🐙', name: 'Octopus' },
  { emoji: '🍕', name: 'Pizza' },
  { emoji: '🧭', name: 'Compass' },
  { emoji: '🌵', name: 'Cactus' },
  { emoji: '🎯', name: 'Target' },
];

function pickDemoSas(): { emojis: SasEmojiItem[]; decimals: [number, number, number] } {
  const shuffled = [...DEMO_SAS_POOL].sort(() => Math.random() - 0.5);
  return {
    emojis: shuffled.slice(0, 7),
    decimals: [
      1000 + Math.floor(Math.random() * 7000),
      1000 + Math.floor(Math.random() * 7000),
      1000 + Math.floor(Math.random() * 7000),
    ],
  };
}

function generateMockRecoveryKey(): string {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const groups: string[] = ['EsT4'];
  for (let g = 0; g < 11; g++) {
    let chunk = '';
    for (let i = 0; i < 4; i++) {
      chunk += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    groups.push(chunk);
  }
  return groups.join(' ');
}

let eventCounter = 1000;
const nextEventId = (): EventId => `$ev_${Date.now()}_${++eventCounter}`;

export class MockMatrixAdapter implements MatrixClientAdapter {
  readonly mode = 'mock' as const;
  private snapshot: MatrixSnapshot;
  private listeners = new Set<AdapterListener>();
  private replyIndex = 0;
  /** Rooms not joined yet, per space (the live adapter reads these from the space hierarchy) */
  private spaceRooms: Record<RoomId, MatrixSpaceRoomPreview[]> = structuredClone(SEED_SPACE_ROOMS);

  constructor() {
    this.snapshot = createInitialSnapshot();
    const savedNotes = loadSavedNotes();
    this.snapshot.rooms = this.snapshot.rooms.map((r) =>
      savedNotes[r.roomId] !== undefined ? { ...r, contactNote: savedNotes[r.roomId] } : r
    );
    const savedPacks = loadSavedPackRooms();
    if (savedPacks?.rooms) {
      this.snapshot.enabledPackRooms = savedPacks;
    }
    // Hydrate any locally imported Telegram/custom sticker packs from IndexedDB
    void loadLocalSavedPacks().then((localPacks) => {
      if (localPacks.length === 0) return;
      const merged = [...this.snapshot.imagePacks];
      const nextRooms = { ...this.snapshot.enabledPackRooms.rooms };
      for (const pack of localPacks) {
        const idx = merged.findIndex(
          (p) => p.roomId === pack.roomId && p.stateKey === pack.stateKey
        );
        if (idx >= 0) merged[idx] = pack;
        else merged.unshift(pack);
        nextRooms[pack.roomId] = {
          ...(nextRooms[pack.roomId] ?? {}),
          [pack.stateKey]: {},
        };
      }
      this.snapshot = {
        ...this.snapshot,
        imagePacks: merged,
        enabledPackRooms: { rooms: nextRooms },
      };
      this.emit();
    });
  }

  getSnapshot(): MatrixSnapshot {
    return this.snapshot;
  }

  subscribe(listener: AdapterListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    this.snapshot = {
      ...this.snapshot,
      rooms: [...this.snapshot.rooms],
      spaces: [...this.snapshot.spaces],
      timelines: { ...this.snapshot.timelines },
      imagePacks: [...this.snapshot.imagePacks],
      enabledPackRooms: { rooms: { ...this.snapshot.enabledPackRooms.rooms } },
    };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private updateRoom(roomId: RoomId, updater: (room: MatrixRoom) => MatrixRoom) {
    this.snapshot.rooms = this.snapshot.rooms.map((r) => (r.roomId === roomId ? updater(r) : r));
  }

  async sendMessage(input: SendMessageInput): Promise<MatrixTimelineEvent> {
    const tags =
      input.tags ??
      (input.roomId === ROOM_IDS.saved
        ? Array.from(new Set((input.content.body.match(/#[a-zA-Z0-9_-]+/g) ?? []).map((t) => t.toLowerCase())))
        : undefined);

    const event: MatrixTimelineEvent = {
      eventId: nextEventId(),
      roomId: input.roomId,
      senderId: this.snapshot.currentUserId,
      originServerTs: Date.now(),
      type: 'm.room.message',
      content: input.content,
      topicId: input.topicId,
      replyToEventId: input.replyToEventId ?? input.threadRootId,
      threadRootId: input.threadRootId,
      replyQuote: input.replyQuote,
      forwardedFrom: input.forwardedFrom,
      reactions: [],
      status: 'sending',
      tags: tags && tags.length > 0 ? tags : undefined,
    };

    const current = this.snapshot.timelines[input.roomId] ?? [];
    this.snapshot.timelines[input.roomId] = [...current, event];
    if (input.threadRootId) {
      this.patchEvent(input.roomId, input.threadRootId, (root) => ({
        ...root,
        threadReplyCount: (root.threadReplyCount ?? 0) + 1,
        threadParticipants: [
          event.senderId,
          ...(root.threadParticipants ?? []).filter((u) => u !== event.senderId),
        ],
        threadLastReplyTs: event.originServerTs,
      }));
    }
    this.updateRoom(input.roomId, (r) => ({ ...r, draft: '' }));
    this.emit();

    // Simulate Matrix server ack -> sent -> read
    window.setTimeout(() => {
      this.patchEvent(input.roomId, event.eventId, (e) => ({ ...e, status: 'sent' }));
      this.emit();
    }, 180);

    window.setTimeout(() => {
      this.patchEvent(input.roomId, event.eventId, (e) => ({ ...e, status: 'read' }));
      this.emit();
    }, 750);

    // Trigger natural live demo reply in Elena's DM
    if (input.roomId === ROOM_IDS.elena && input.content.msgtype !== 'm.notice') {
      this.scheduleDemoReply(ROOM_IDS.elena, '@elena:matrix.org');
    }

    return event;
  }

  async sendSticker(input: SendStickerInput): Promise<MatrixTimelineEvent> {
    const event: MatrixTimelineEvent = {
      eventId: nextEventId(),
      roomId: input.roomId,
      senderId: this.snapshot.currentUserId,
      originServerTs: Date.now(),
      type: 'm.sticker',
      content: {
        msgtype: 'm.text',
        body: input.sticker.body,
      },
      sticker: input.sticker,
      topicId: input.topicId,
      replyToEventId: input.replyToEventId ?? input.threadRootId,
      threadRootId: input.threadRootId,
      forwardedFrom: input.forwardedFrom,
      reactions: [],
      status: 'sending',
    };

    const current = this.snapshot.timelines[input.roomId] ?? [];
    this.snapshot.timelines[input.roomId] = [...current, event];
    if (input.threadRootId) {
      this.patchEvent(input.roomId, input.threadRootId, (root) => ({
        ...root,
        threadReplyCount: (root.threadReplyCount ?? 0) + 1,
        threadParticipants: [
          event.senderId,
          ...(root.threadParticipants ?? []).filter((u) => u !== event.senderId),
        ],
        threadLastReplyTs: event.originServerTs,
      }));
    }
    this.emit();

    window.setTimeout(() => {
      this.patchEvent(input.roomId, event.eventId, (e) => ({ ...e, status: 'sent' }));
      this.emit();
    }, 150);

    window.setTimeout(() => {
      this.patchEvent(input.roomId, event.eventId, (e) => ({ ...e, status: 'read' }));
      this.emit();
    }, 680);

    return event;
  }

  async sendAttachment(input: SendAttachmentInput): Promise<MatrixTimelineEvent> {
    const objectUrl = URL.createObjectURL(input.file);
    const thumbUrl = input.thumbnailBlob ? URL.createObjectURL(input.thumbnailBlob) : undefined;
    const msgtype =
      input.kind === 'image'
        ? 'm.image'
        : input.kind === 'video'
        ? 'm.video'
        : input.kind === 'audio'
        ? 'm.audio'
        : 'm.file';

    const effectiveMime = input.mimeType || input.file.type || 'application/octet-stream';
    const effectiveGif =
      input.isGif || (input.kind === 'image' && effectiveMime.toLowerCase() === 'image/gif');

    const roomMeta = this.snapshot.rooms.find((r) => r.roomId === input.roomId);
    const compiledCaption = input.caption
      ? compileTelegramMarkdownToMatrixHtml(
          input.caption,
          this.snapshot.users,
          roomMeta?.memberIds
        )
      : null;

    const sent = await this.sendMessage({
      roomId: input.roomId,
      replyToEventId: input.replyToEventId,
      replyQuote: input.replyQuote,
      threadRootId: input.threadRootId,
      forwardedFrom: input.forwardedFrom,
      topicId: input.topicId,
      content: {
        msgtype,
        body:
          compiledCaption?.body ||
          (input.kind === 'audio' && input.isVoice
            ? `Voice message (0:${String(input.durationSec ?? 1).padStart(2, '0')})`
            : input.kind === 'image' || input.kind === 'video' || input.kind === 'file' || input.kind === 'audio'
            ? ''
            : input.filename),
        format: compiledCaption?.format,
        formattedBody: compiledCaption?.formattedBody,
        mentionedUserIds: compiledCaption?.mentionedUserIds,
        mentionRoom: compiledCaption?.mentionRoom,
        media: {
          kind: input.kind,
          name: input.filename,
          mimeType: effectiveMime,
          sizeBytes: input.file.size,
          width: input.width,
          height: input.height,
          durationSec: input.durationSec,
          waveform: input.waveform,
          isVoice: input.kind === 'audio' ? Boolean(input.isVoice) : undefined,
          isGif: effectiveGif || undefined,
          isVideoNote: input.kind === 'video' && input.isVideoNote ? true : undefined,
          spoiler: input.spoiler || undefined,
          artist: input.artist,
          previewUrl: objectUrl,
          thumbnailPreviewUrl: thumbUrl,
          thumbnailMimeType: input.thumbnailMimeType,
        },
      },
    });
    if (input.mediaGroupId) {
      this.patchEvent(input.roomId, sent.eventId, (e) => ({
        ...e,
        mediaGroupId: input.mediaGroupId,
      }));
      this.emit();
    }
    return sent;
  }

  async fetchUrlPreview(_url: string): Promise<MessageLinkPreview | null> {
    return null;
  }

  async fetchRoomPreview(roomIdOrAlias: string): Promise<MatrixRoomPreview | null> {
    const clean = roomIdOrAlias.trim().toLowerCase();
    const match = this.snapshot.rooms.find(
      (r) => r.roomId.toLowerCase() === clean || r.canonicalAlias?.toLowerCase() === clean
    );
    if (match) {
      return {
        roomId: match.roomId,
        canonicalAlias: match.canonicalAlias,
        name: match.name,
        topic: match.description,
        avatarMxcUrl: match.avatarMxcUrl,
        numJoinedMembers: match.subscriberCount ?? match.memberIds.length,
      };
    }
    return null;
  }

  async resolveMediaUrl(source: MediaSourceDescriptor): Promise<string | null> {
    return source.previewUrl ?? source.mxcUrl ?? null;
  }

  async saveImagePack(input: SaveImagePackInput): Promise<MatrixImagePack> {
    const images: Record<string, MatrixImagePackItem> = {};
    const total = input.items.length;

    for (let i = 0; i < total; i += 1) {
      const it = input.items[i];
      const dataUrl = await blobToDataUrl(it.blob);
      images[it.shortcode] = {
        shortcode: it.shortcode,
        body: it.body,
        url: dataUrl,
        info: {
          w: it.width || 512,
          h: it.height || 512,
          mimetype: it.mimeType || 'image/webp',
          size: it.blob.size,
          ...(it.isAnimated ? { is_animated: true } : {}),
        },
        usage: ['sticker'],
        keywords: it.keywords ?? [it.shortcode],
      };
      input.onProgress?.(i + 1, total, `Saving locally (${i + 1} / ${total})…`);
    }

    const firstUrl = Object.values(images)[0]?.url;
    const pack: MatrixImagePack = {
      roomId: LOCAL_PACK_ROOM_ID,
      stateKey: input.stateKey,
      eventType: 'm.room.image_pack',
      pack: {
        display_name: input.displayName,
        avatar_url: firstUrl,
        usage: ['sticker'],
        attribution: input.attribution || 'Imported locally (Demo Mode)',
      },
      images,
    };

    await saveLocalPack(pack).catch(() => {});

    const existingIdx = this.snapshot.imagePacks.findIndex(
      (p) => p.roomId === pack.roomId && p.stateKey === pack.stateKey
    );
    const nextPacks =
      existingIdx >= 0
        ? this.snapshot.imagePacks.map((p, idx) => (idx === existingIdx ? pack : p))
        : [pack, ...this.snapshot.imagePacks];

    const nextRooms = {
      ...this.snapshot.enabledPackRooms.rooms,
      [pack.roomId]: {
        ...(this.snapshot.enabledPackRooms.rooms[pack.roomId] ?? {}),
        [pack.stateKey]: {},
      },
    };
    const nextEnabled: MatrixImagePackRoomsAccountData = { rooms: nextRooms };
    savePackRooms(nextEnabled);

    this.snapshot = {
      ...this.snapshot,
      imagePacks: nextPacks,
      enabledPackRooms: nextEnabled,
    };
    this.emit();
    return pack;
  }

  async startLiveLocation(input: StartLiveLocationInput): Promise<EventId> {
    const now = Date.now();
    const acc = input.uncertaintyMeters ? `;u=${Math.round(input.uncertaintyMeters)}` : '';
    const geoUri = `geo:${input.lat.toFixed(6)},${input.lon.toFixed(6)}${acc}`;

    // End any previous active live beacon by me in this room
    const existing = this.snapshot.timelines[input.roomId] ?? [];
    this.snapshot.timelines[input.roomId] = existing.map((e) =>
      e.senderId === this.snapshot.currentUserId && e.content.location?.isLive
        ? {
            ...e,
            content: {
              ...e.content,
              location: { ...e.content.location, isLive: false, ended: true },
            },
          }
        : e
    );

    const event = await this.sendMessage({
      roomId: input.roomId,
      content: {
        msgtype: 'm.location',
        body: input.description || 'Live Location',
        location: {
          lat: input.lat,
          lon: input.lon,
          uncertaintyMeters: input.uncertaintyMeters,
          geoUri,
          description: input.description || 'Live Location',
          isLive: true,
          expiresAt: now + input.durationMs,
          lastUpdatedTs: now,
          ended: false,
        },
      },
    });

    this.patchEvent(input.roomId, event.eventId, (e) => ({
      ...e,
      content: {
        ...e.content,
        location: e.content.location
          ? { ...e.content.location, beaconInfoEventId: event.eventId }
          : undefined,
      },
    }));
    this.emit();
    return event.eventId;
  }

  async updateLiveLocation(
    roomId: RoomId,
    beaconInfoEventId: EventId,
    lat: number,
    lon: number,
    uncertaintyMeters?: number
  ): Promise<void> {
    const acc = uncertaintyMeters ? `;u=${Math.round(uncertaintyMeters)}` : '';
    const geoUri = `geo:${lat.toFixed(6)},${lon.toFixed(6)}${acc}`;
    this.patchEvent(roomId, beaconInfoEventId, (e) => {
      if (!e.content.location) return e;
      return {
        ...e,
        content: {
          ...e.content,
          location: {
            ...e.content.location,
            lat,
            lon,
            uncertaintyMeters,
            geoUri,
            lastUpdatedTs: Date.now(),
          },
        },
      };
    });
    this.emit();
  }

  async stopLiveLocation(roomId: RoomId): Promise<void> {
    const list = this.snapshot.timelines[roomId] ?? [];
    this.snapshot.timelines[roomId] = list.map((e) =>
      e.senderId === this.snapshot.currentUserId && e.content.location?.isLive
        ? {
            ...e,
            content: {
              ...e.content,
              location: {
                ...e.content.location,
                isLive: false,
                ended: true,
                lastUpdatedTs: Date.now(),
              },
            },
          }
        : e
    );
    this.emit();
  }

  async toggleImagePackEnabled(packRoomId: RoomId, stateKey: string): Promise<boolean> {
    const roomsMap: Record<RoomId, Record<string, Record<string, never>>> = {
      ...this.snapshot.enabledPackRooms.rooms,
    };
    const existingForRoom = { ...(roomsMap[packRoomId] ?? {}) };
    let enabled = false;

    if (existingForRoom[stateKey]) {
      delete existingForRoom[stateKey];
      if (Object.keys(existingForRoom).length === 0) {
        delete roomsMap[packRoomId];
      } else {
        roomsMap[packRoomId] = existingForRoom;
      }
      enabled = false;
    } else {
      existingForRoom[stateKey] = {};
      roomsMap[packRoomId] = existingForRoom;
      enabled = true;
    }

    this.snapshot.enabledPackRooms = { rooms: roomsMap };
    savePackRooms(this.snapshot.enabledPackRooms);
    this.emit();
    return enabled;
  }

  private scheduleDemoReply(roomId: RoomId, peerId: UserId) {
    window.setTimeout(() => {
      this.updateRoom(roomId, (r) => ({
        ...r,
        typingUserIds: Array.from(new Set([...r.typingUserIds, peerId])),
      }));
      this.emit();
    }, 550);

    window.setTimeout(() => {
      const replyBody = AUTO_REPLIES[this.replyIndex % AUTO_REPLIES.length];
      this.replyIndex += 1;

      const replyEvent: MatrixTimelineEvent = {
        eventId: nextEventId(),
        roomId,
        senderId: peerId,
        originServerTs: Date.now(),
        type: 'm.room.message',
        content: {
          msgtype: 'm.text',
          body: replyBody,
        },
        reactions: [],
      };

      this.snapshot.timelines[roomId] = [...(this.snapshot.timelines[roomId] ?? []), replyEvent];
      this.updateRoom(roomId, (r) => ({
        ...r,
        typingUserIds: r.typingUserIds.filter((id) => id !== peerId),
      }));
      this.emit();
    }, 2100);
  }

  private patchEvent(
    roomId: RoomId,
    eventId: EventId,
    updater: (event: MatrixTimelineEvent) => MatrixTimelineEvent
  ) {
    const list = this.snapshot.timelines[roomId];
    if (!list) return;
    this.snapshot.timelines[roomId] = list.map((e) => (e.eventId === eventId ? updater(e) : e));
  }

  async createPoll(input: CreatePollInput): Promise<MatrixTimelineEvent> {
    const cleanAnswers = input.answers.map((a) => a.trim()).filter(Boolean);
    const maxSelections = Math.min(cleanAnswers.length, Math.max(1, input.maxSelections ?? 1));
    return this.sendMessage({
      roomId: input.roomId,
      replyToEventId: input.replyToEventId,
      topicId: input.topicId,
      content: {
        msgtype: 'm.poll',
        body: input.question.trim(),
        poll: {
          question: input.question.trim(),
          kind: input.kind,
          maxSelections,
          answers: cleanAnswers.map((text, idx) => ({
            id: `ans_${Date.now().toString(36)}_${idx}`,
            text,
            voters: [],
          })),
          ended: false,
          totalVoters: 0,
        },
      },
    });
  }

  async votePoll(roomId: RoomId, pollEventId: EventId, answerIds: string[]): Promise<void> {
    const me = this.snapshot.currentUserId;
    this.patchEvent(roomId, pollEventId, (e) => {
      const poll = e.content.poll;
      if (!poll || poll.ended) return e;
      const chosen = new Set(answerIds.slice(0, poll.maxSelections));
      const nextAnswers = poll.answers.map((ans) => {
        const withoutMe = ans.voters.filter((u) => u !== me);
        return {
          ...ans,
          voters: chosen.has(ans.id) ? [...withoutMe, me] : withoutMe,
        };
      });
      const allVoters = new Set<UserId>();
      for (const a of nextAnswers) {
        for (const u of a.voters) allVoters.add(u);
      }
      return {
        ...e,
        content: {
          ...e.content,
          poll: {
            ...poll,
            answers: nextAnswers,
            totalVoters: allVoters.size,
          },
        },
      };
    });
    this.emit();
  }

  async endPoll(roomId: RoomId, pollEventId: EventId): Promise<void> {
    this.patchEvent(roomId, pollEventId, (e) => {
      const poll = e.content.poll;
      if (!poll || poll.ended) return e;
      return {
        ...e,
        content: {
          ...e.content,
          poll: {
            ...poll,
            ended: true,
            endedAt: Date.now(),
          },
        },
      };
    });
    this.emit();
  }

  async editMessage(roomId: RoomId, eventId: EventId, newBody: string): Promise<void> {
    const room = this.snapshot.rooms.find((r) => r.roomId === roomId);
    const compiled = compileTelegramMarkdownToMatrixHtml(
      newBody,
      this.snapshot.users,
      room?.memberIds
    );
    this.patchEvent(roomId, eventId, (e) => ({
      ...e,
      content: {
        ...e.content,
        body: compiled.body,
        format: compiled.format,
        formattedBody: compiled.formattedBody,
        mentionedUserIds: compiled.mentionedUserIds,
      },
      editedAt: Date.now(),
    }));
    this.emit();
  }

  async redactMessage(roomId: RoomId, eventId: EventId): Promise<void> {
    const list = this.snapshot.timelines[roomId] ?? [];
    this.snapshot.timelines[roomId] = list.filter((e) => e.eventId !== eventId);
    this.updateRoom(roomId, (r) => ({
      ...r,
      pinnedEventIds: r.pinnedEventIds.filter((id) => id !== eventId),
    }));
    this.emit();
  }

  async toggleReaction(roomId: RoomId, eventId: EventId, emoji: string): Promise<void> {
    const me = this.snapshot.currentUserId;
    this.patchEvent(roomId, eventId, (e) => {
      const existing = e.reactions.find((r) => r.emoji === emoji);
      let nextReactions = e.reactions;
      if (existing) {
        const hasMine = existing.senders.includes(me);
        const nextSenders = hasMine
          ? existing.senders.filter((id) => id !== me)
          : [...existing.senders, me];
        nextReactions =
          nextSenders.length === 0
            ? e.reactions.filter((r) => r.emoji !== emoji)
            : e.reactions.map((r) => (r.emoji === emoji ? { ...r, senders: nextSenders } : r));
      } else {
        nextReactions = [...e.reactions, { emoji, senders: [me] }];
      }
      return { ...e, reactions: nextReactions };
    });
    this.emit();
  }

  async toggleChecklistItem(roomId: RoomId, eventId: EventId, itemId: string): Promise<void> {
    const me = this.snapshot.currentUserId;
    this.patchEvent(roomId, eventId, (e) => {
      if (!e.content.checklist) return e;
      return {
        ...e,
        content: {
          ...e.content,
          checklist: {
            ...e.content.checklist,
            items: e.content.checklist.items.map((item) =>
              item.id === itemId
                ? { ...item, checked: !item.checked, checkedBy: !item.checked ? me : undefined }
                : item
            ),
          },
        },
      };
    });
    this.emit();
  }

  async togglePinEvent(roomId: RoomId, eventId: EventId): Promise<boolean> {
    let pinned = false;
    this.updateRoom(roomId, (r) => {
      const exists = r.pinnedEventIds.includes(eventId);
      pinned = !exists;
      return {
        ...r,
        pinnedEventIds: exists
          ? r.pinnedEventIds.filter((id) => id !== eventId)
          : [...r.pinnedEventIds, eventId],
      };
    });
    this.emit();
    return pinned;
  }

  async markRoomAsRead(roomId: RoomId): Promise<void> {
    this.updateRoom(roomId, (r) => ({
      ...r,
      unreadCount: 0,
      mentionCount: 0,
      markedUnread: false,
      topics: r.topics?.map((t) => ({ ...t, unreadCount: 0 })),
    }));
    this.emit();
  }

  async markRoomAsUnread(roomId: RoomId): Promise<void> {
    this.updateRoom(roomId, (r) => ({
      ...r,
      markedUnread: true,
      unreadCount: Math.max(1, r.unreadCount),
    }));
    this.emit();
  }

  async toggleMuteRoom(roomId: RoomId): Promise<void> {
    this.updateRoom(roomId, (r) => ({ ...r, muted: !r.muted }));
    this.emit();
  }

  async togglePinRoom(roomId: RoomId): Promise<void> {
    const pinnedRooms = this.snapshot.rooms.filter((r) => r.pinnedOrder !== null);
    const maxOrder = pinnedRooms.reduce((acc, r) => Math.max(acc, r.pinnedOrder ?? 0), -1);
    this.updateRoom(roomId, (r) => ({
      ...r,
      pinnedOrder: r.pinnedOrder === null ? maxOrder + 1 : null,
    }));
    this.emit();
  }

  async toggleArchiveRoom(roomId: RoomId): Promise<void> {
    this.updateRoom(roomId, (r) => ({
      ...r,
      archived: !r.archived,
      pinnedOrder: !r.archived ? null : r.pinnedOrder,
    }));
    this.emit();
  }

  setRoomDraft(roomId: RoomId, draft: string): void {
    this.updateRoom(roomId, (r) => ({ ...r, draft }));
    this.emit();
  }

  setContactNote(roomId: RoomId, note: string): void {
    this.updateRoom(roomId, (r) => ({ ...r, contactNote: note }));
    const notes = loadSavedNotes();
    notes[roomId] = note;
    saveNotes(notes);
    this.emit();
  }

  async createRoom(input: CreateRoomInput): Promise<MatrixRoom> {
    const slug = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'room';
    const roomId: RoomId = `!${slug}-${Date.now().toString(36)}:matrix.org`;
    const color = Math.floor(Math.random() * 7);

    let memberIds: UserId[] = [this.snapshot.currentUserId];
    let roomKind: MatrixRoom['roomKind'] = input.roomKind;
    if (input.roomKind === 'dm') {
      const peerHandle = (input.handleOrAlias || `@${slug}`).replace(/^@?/, '@');
      const peerId: UserId = peerHandle.includes(':')
        ? (peerHandle as UserId)
        : (`${peerHandle}:matrix.org` as UserId);
      if (peerId === this.snapshot.currentUserId) {
        // A chat with yourself is Saved Messages
        roomKind = 'saved';
      } else {
        if (!this.snapshot.users[peerId]) {
          this.snapshot.users[peerId] = {
            userId: peerId,
            displayName: input.name,
            handle: peerHandle.split(':')[0],
            avatarColor: color,
            presence: 'online',
            verified: input.encrypted,
          };
        }
        memberIds = [this.snapshot.currentUserId, peerId];
      }
    }

    const room: MatrixRoom = {
      roomId,
      canonicalAlias: input.roomKind === 'group' ? `#${slug}:matrix.org` : undefined,
      name: input.name,
      roomKind,
      avatarColor: color,
      encrypted: input.encrypted,
      encryptionVerified: input.encrypted,
      description:
        input.roomKind === 'dm'
          ? `Direct encrypted chat with ${memberIds[1] ?? input.name}`
          : `New Matrix group room (#${slug}:matrix.org)`,
      memberIds,
      unreadCount: 0,
      mentionCount: 0,
      muted: false,
      pinnedOrder: null,
      archived: false,
      pinnedEventIds: [],
      typingUserIds: [],
    };

    const welcomeEvent: MatrixTimelineEvent = {
      eventId: nextEventId(),
      roomId,
      senderId: this.snapshot.currentUserId,
      originServerTs: Date.now(),
      type: 'm.room.message',
      content: {
        msgtype: 'm.notice',
        body: input.encrypted
          ? 'End-to-end encryption enabled (Megolm v1 AES-SHA2).'
          : 'Room created.',
      },
      reactions: [],
    };

    this.snapshot.rooms = [room, ...this.snapshot.rooms];
    this.snapshot.timelines[roomId] = [welcomeEvent];
    this.emit();
    return room;
  }

  async acceptInvite(roomId: RoomId): Promise<void> {
    const inv = this.snapshot.invites.find((i) => i.roomId === roomId);
    if (!inv) return;
    this.snapshot.invites = this.snapshot.invites.filter((i) => i.roomId !== roomId);
    // Space invites turn into a folder rather than a chat
    if (inv.isSpace) {
      this.snapshot.spaces = [
        ...this.snapshot.spaces,
        {
          roomId: inv.roomId,
          name: inv.name,
          avatarColor: inv.avatarColor,
          avatarMxcUrl: inv.avatarMxcUrl,
          topic: inv.topic,
          parentSpaceIds: inv.spaceIds ?? [],
          children: [],
          canEditChildren: false,
        },
      ];
      this.emit();
      return;
    }
    const joinedRoom: MatrixRoom = {
      roomId: inv.roomId,
      name: inv.name,
      roomKind: inv.isDirect ? 'dm' : 'group',
      avatarColor: inv.avatarColor,
      avatarMxcUrl: inv.avatarMxcUrl,
      encrypted: inv.encrypted,
      encryptionVerified: inv.encrypted,
      description: inv.topic || `Joined via invite from ${inv.inviterName ?? 'Matrix'}`,
      memberIds: inv.inviterId
        ? [this.snapshot.currentUserId, inv.inviterId]
        : [this.snapshot.currentUserId],
      unreadCount: 0,
      mentionCount: 0,
      muted: false,
      pinnedOrder: null,
      archived: false,
      pinnedEventIds: [],
      typingUserIds: [],
      spaceIds: inv.spaceIds,
    };
    this.snapshot.rooms = [joinedRoom, ...this.snapshot.rooms];
    this.snapshot.timelines[inv.roomId] = [
      {
        eventId: nextEventId(),
        roomId: inv.roomId,
        senderId: this.snapshot.currentUserId,
        originServerTs: Date.now(),
        type: 'm.room.message',
        content: { msgtype: 'm.notice', body: 'You joined the room' },
        reactions: [],
      },
    ];
    this.emit();
  }

  async declineInvite(roomId: RoomId): Promise<void> {
    this.snapshot.invites = this.snapshot.invites.filter((i) => i.roomId !== roomId);
    this.emit();
  }

  async joinRoom(roomIdOrAlias: string, _viaServers?: string[]): Promise<RoomId> {
    const clean = roomIdOrAlias.trim();
    const existing = this.snapshot.rooms.find(
      (r) => r.roomId === clean || r.canonicalAlias?.toLowerCase() === clean.toLowerCase()
    );
    if (existing) return existing.roomId;
    const room = await this.createRoom({
      name: clean.replace(/^[#!]/, '').split(':')[0] || clean,
      roomKind: 'group',
      encrypted: true,
      handleOrAlias: clean,
    });
    return room.roomId;
  }

  // ==================== Demo E2EE Security & SAS Verification ====================

  async refreshSecurityStatus(): Promise<void> {
    this.emit();
  }

  async unlockWithRecoveryKey(recoveryKeyOrPassphrase: string): Promise<{ restoredKeys: number }> {
    const trimmed = recoveryKeyOrPassphrase.trim();
    if (trimmed.length < 6) {
      throw new Error('Enter a valid Matrix Security Key (e.g. EsT4 …) or passphrase.');
    }
    const restoredKeys = 148;
    this.snapshot = {
      ...this.snapshot,
      security: {
        ...this.snapshot.security,
        deviceVerified: true,
        crossSigningReady: true,
        secretStorageReady: true,
        keyBackupEnabled: true,
        restoredKeyCount: restoredKeys,
        devices: this.snapshot.security.devices.map((d) =>
          d.isCurrentDevice ? { ...d, verified: true } : d
        ),
      },
    };
    this.emit();
    return { restoredKeys };
  }

  async setupRecoveryKey(_passphrase?: string): Promise<RecoveryKeySetupResult> {
    const encodedRecoveryKey = generateMockRecoveryKey();
    this.snapshot = {
      ...this.snapshot,
      security: {
        ...this.snapshot.security,
        deviceVerified: true,
        crossSigningReady: true,
        secretStorageReady: true,
        keyBackupEnabled: true,
        keyBackupVersion: String(Number(this.snapshot.security.keyBackupVersion ?? '3') + 1),
        devices: this.snapshot.security.devices.map((d) =>
          d.isCurrentDevice ? { ...d, verified: true } : d
        ),
      },
    };
    this.emit();
    return { encodedRecoveryKey };
  }

  private setDemoVerification(ver: ActiveVerificationState | null) {
    this.snapshot = { ...this.snapshot, activeVerification: ver };
    this.emit();
  }

  async startSelfVerification(): Promise<void> {
    const id = `ver_${Date.now()}`;
    this.setDemoVerification({
      id,
      targetUserId: this.snapshot.currentUserId,
      targetDisplayName: 'Element X iOS (Your other device)',
      isSelfVerification: true,
      stage: 'requested',
    });

    window.setTimeout(() => {
      if (this.snapshot.activeVerification?.id !== id) return;
      const sas = pickDemoSas();
      this.setDemoVerification({
        id,
        targetUserId: this.snapshot.currentUserId,
        targetDisplayName: 'Element X iOS (Your other device)',
        isSelfVerification: true,
        stage: 'show_sas',
        emojis: sas.emojis,
        decimals: sas.decimals,
      });
    }, 650);
  }

  async startUserVerification(userId: UserId, _roomId: RoomId): Promise<void> {
    const user = this.snapshot.users[userId];
    const displayName = user?.displayName ?? userId;
    const id = `ver_${Date.now()}`;

    this.setDemoVerification({
      id,
      targetUserId: userId,
      targetDisplayName: displayName,
      isSelfVerification: false,
      stage: 'requested',
    });

    window.setTimeout(() => {
      if (this.snapshot.activeVerification?.id !== id) return;
      const sas = pickDemoSas();
      this.setDemoVerification({
        id,
        targetUserId: userId,
        targetDisplayName: displayName,
        isSelfVerification: false,
        stage: 'show_sas',
        emojis: sas.emojis,
        decimals: sas.decimals,
      });
    }, 650);
  }

  async acceptVerification(): Promise<void> {
    const cur = this.snapshot.activeVerification;
    if (!cur) return;
    const sas = pickDemoSas();
    this.setDemoVerification({
      ...cur,
      stage: 'show_sas',
      emojis: sas.emojis,
      decimals: sas.decimals,
    });
  }

  async confirmSasMatch(): Promise<void> {
    const cur = this.snapshot.activeVerification;
    if (!cur) return;
    this.setDemoVerification({ ...cur, stage: 'waiting_confirm' });

    window.setTimeout(() => {
      if (this.snapshot.activeVerification?.id !== cur.id) return;
      if (cur.isSelfVerification) {
        this.snapshot = {
          ...this.snapshot,
          security: {
            ...this.snapshot.security,
            deviceVerified: true,
            devices: this.snapshot.security.devices.map((d) =>
              d.isCurrentDevice ? { ...d, verified: true } : d
            ),
          },
        };
      } else if (this.snapshot.users[cur.targetUserId]) {
        this.snapshot = {
          ...this.snapshot,
          users: {
            ...this.snapshot.users,
            [cur.targetUserId]: {
              ...this.snapshot.users[cur.targetUserId],
              verified: true,
            },
          },
        };
      }
      this.setDemoVerification({ ...cur, stage: 'done' });
    }, 450);
  }

  async mismatchSas(): Promise<void> {
    const cur = this.snapshot.activeVerification;
    if (!cur) return;
    this.setDemoVerification({
      ...cur,
      stage: 'cancelled',
      cancelReason: 'Emojis did not match (m.mismatched_sas).',
    });
  }

  async cancelVerification(): Promise<void> {
    const cur = this.snapshot.activeVerification;
    if (!cur) return;
    this.setDemoVerification({
      ...cur,
      stage: 'cancelled',
      cancelReason: 'Verification cancelled.',
    });
  }

  dismissVerification(): void {
    this.setDemoVerification(null);
  }

  async leaveRoom(roomId: RoomId): Promise<void> {
    this.snapshot = {
      ...this.snapshot,
      rooms: this.snapshot.rooms.filter((r) => r.roomId !== roomId),
      // Leaving a knocked room retracts the knock
      invites: this.snapshot.invites.filter((i) => i.roomId !== roomId),
    };
    this.emit();
  }

  // ==================== Spaces (Telegram-style folders) ====================

  private updateSpace(spaceId: RoomId, updater: (space: MatrixSpace) => MatrixSpace) {
    this.snapshot.spaces = this.snapshot.spaces.map((s) => (s.roomId === spaceId ? updater(s) : s));
  }

  async fetchSpaceRooms(spaceId: RoomId): Promise<MatrixSpaceRoomPreview[]> {
    await new Promise((resolve) => setTimeout(resolve, 450));
    const joined = new Set(this.snapshot.rooms.map((r) => r.roomId));
    // Rooms joined since the last hierarchy read are no longer "available"
    return (this.spaceRooms[spaceId] ?? []).filter((r) => !joined.has(r.roomId));
  }

  async joinSpaceRoom(spaceId: RoomId, roomId: RoomId): Promise<void> {
    const preview = (this.spaceRooms[spaceId] ?? []).find((r) => r.roomId === roomId);
    if (!preview) throw new Error('That room is no longer listed in this space.');
    if (preview.roomType === 'm.space') {
      this.joinNestedSpace(spaceId, preview);
      return;
    }
    const spaceName = this.snapshot.spaces.find((s) => s.roomId === spaceId)?.name ?? 'the space';
    const joinedRoom: MatrixRoom = {
      roomId: preview.roomId,
      canonicalAlias: preview.canonicalAlias,
      name: preview.name,
      roomKind: 'group',
      avatarColor: preview.avatarColor,
      avatarMxcUrl: preview.avatarMxcUrl,
      encrypted: true,
      encryptionVerified: true,
      description: preview.topic || `Joined through ${spaceName}`,
      memberIds: [this.snapshot.currentUserId],
      unreadCount: 0,
      mentionCount: 0,
      muted: false,
      pinnedOrder: null,
      archived: false,
      pinnedEventIds: [],
      typingUserIds: [],
      spaceIds: [spaceId],
    };
    // Accepting a pending invite for the same room consumes the invite
    this.snapshot.invites = this.snapshot.invites.filter((i) => i.roomId !== roomId);
    this.snapshot.rooms = [joinedRoom, ...this.snapshot.rooms];
    this.snapshot.timelines[roomId] = [
      {
        eventId: nextEventId(),
        roomId,
        senderId: this.snapshot.currentUserId,
        originServerTs: Date.now(),
        type: 'm.room.message',
        isSystemNotice: true,
        content: { msgtype: 'm.notice', body: 'You joined the room' },
        reactions: [],
      },
    ];
    this.emit();
  }

  /** Joining a nested space found in the hierarchy turns it into a folder of its own */
  private joinNestedSpace(parentSpaceId: RoomId, preview: MatrixSpaceRoomPreview): void {
    const nested: MatrixSpace = {
      roomId: preview.roomId,
      name: preview.name,
      avatarColor: preview.avatarColor,
      avatarMxcUrl: preview.avatarMxcUrl,
      topic: preview.topic,
      canonicalAlias: preview.canonicalAlias,
      parentSpaceIds: [parentSpaceId],
      children: [],
      canEditChildren: false,
    };
    this.snapshot.spaces = [...this.snapshot.spaces, nested];
    this.snapshot.invites = this.snapshot.invites.filter((i) => i.roomId !== preview.roomId);
    this.updateSpace(parentSpaceId, (s) => ({
      ...s,
      children: s.children.map((c) => (c.roomId === preview.roomId ? { ...c, isSpace: true } : c)),
    }));
    this.emit();
  }

  async leaveSpace(spaceId: RoomId): Promise<void> {
    this.snapshot.spaces = this.snapshot.spaces
      .filter((s) => s.roomId !== spaceId)
      .map((s) => ({ ...s, parentSpaceIds: s.parentSpaceIds.filter((id) => id !== spaceId) }));
    this.snapshot.rooms = this.snapshot.rooms.map((r) =>
      r.spaceIds?.includes(spaceId) ? { ...r, spaceIds: r.spaceIds.filter((id) => id !== spaceId) } : r,
    );
    this.snapshot.invites = this.snapshot.invites.map((i) =>
      i.spaceIds?.includes(spaceId) ? { ...i, spaceIds: i.spaceIds.filter((id) => id !== spaceId) } : i,
    );
    delete this.spaceRooms[spaceId];
    this.emit();
  }

  async addRoomToSpace(spaceId: RoomId, roomId: RoomId): Promise<void> {
    const space = this.snapshot.spaces.find((s) => s.roomId === spaceId);
    if (!space) throw new Error('This space no longer exists.');
    if (!space.canEditChildren) throw new Error('You are not allowed to add rooms to this space.');
    if (space.children.some((c) => c.roomId === roomId)) return;
    const entry = {
      roomId,
      via: ['matrix.org'],
      suggested: false,
      originServerTs: Date.now(),
      isSpace: this.snapshot.spaces.some((s) => s.roomId === roomId),
    };
    this.updateSpace(spaceId, (s) => ({ ...s, children: [...s.children, entry] }));
    this.snapshot.spaces = this.snapshot.spaces.map((s) =>
      s.roomId === roomId ? { ...s, parentSpaceIds: [...s.parentSpaceIds, spaceId] } : s,
    );
    this.snapshot.rooms = this.snapshot.rooms.map((r) =>
      r.roomId === roomId ? { ...r, spaceIds: [...(r.spaceIds ?? []), spaceId] } : r,
    );
    this.emit();
  }

  async removeRoomFromSpace(spaceId: RoomId, roomId: RoomId): Promise<void> {
    const space = this.snapshot.spaces.find((s) => s.roomId === spaceId);
    if (!space) throw new Error('This space no longer exists.');
    if (!space.canEditChildren) throw new Error('You are not allowed to remove rooms from this space.');
    this.updateSpace(spaceId, (s) => ({ ...s, children: s.children.filter((c) => c.roomId !== roomId) }));
    this.snapshot.spaces = this.snapshot.spaces.map((s) =>
      s.roomId === roomId ? { ...s, parentSpaceIds: s.parentSpaceIds.filter((id) => id !== spaceId) } : s
    );
    this.snapshot.rooms = this.snapshot.rooms.map((r) =>
      r.roomId === roomId ? { ...r, spaceIds: (r.spaceIds ?? []).filter((id) => id !== spaceId) } : r
    );
    this.emit();
  }

  async createSpace(input: CreateSpaceInput): Promise<MatrixSpace> {
    const slug = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'space';
    const space: MatrixSpace = {
      roomId: `!${slug}-${Date.now().toString(36)}:matrix.org` as RoomId,
      name: input.name,
      avatarColor: Math.floor(Math.random() * 7),
      topic: input.topic,
      parentSpaceIds: [],
      children: [],
      canEditChildren: true,
    };
    this.snapshot.spaces = [...this.snapshot.spaces, space];
    this.emit();
    return space;
  }

  async knockRoom(
    roomIdOrAlias: string,
    opts?: { reason?: string; viaServers?: string[] },
  ): Promise<void> {
    const clean = roomIdOrAlias.trim();
    let spaceId: RoomId | null = null;
    let preview: MatrixSpaceRoomPreview | undefined;
    for (const [id, previews] of Object.entries(this.spaceRooms)) {
      const hit = previews.find(
        (p) => p.roomId === clean || p.canonicalAlias?.toLowerCase() === clean.toLowerCase(),
      );
      if (hit) {
        spaceId = id as RoomId;
        preview = hit;
        break;
      }
    }
    if (!preview || !spaceId) {
      throw new Error('That room could not be found. Ask a member for an invite link.');
    }
    this.spaceRooms[spaceId] = this.spaceRooms[spaceId].filter((p) => p.roomId !== preview.roomId);
    // A knock is the user's own pending request; it waits like an invite that cannot be accepted yet
    this.snapshot.invites = [
      {
        roomId: preview.roomId,
        name: preview.name,
        avatarColor: preview.avatarColor,
        avatarMxcUrl: preview.avatarMxcUrl,
        isDirect: false,
        encrypted: true,
        topic: preview.topic,
        invitedAt: Date.now(),
        spaceIds: [spaceId],
        isKnock: true,
        reason: opts?.reason?.trim() || undefined,
      },
      ...this.snapshot.invites,
    ];
    // A demo admin lets the requester in a moment later; approval is an ordinary invite to accept
    const knockedRoomId = preview.roomId;
    window.setTimeout(() => this.approveDemoKnock(knockedRoomId), 8000);
    this.emit();
  }

  private approveDemoKnock(roomId: RoomId): void {
    if (!this.snapshot.invites.some((i) => i.roomId === roomId && i.isKnock)) return;
    this.snapshot.invites = this.snapshot.invites.map((i) =>
      i.roomId === roomId && i.isKnock
        ? {
            ...i,
            isKnock: undefined,
            inviterId: '@priya:element.io' as UserId,
            inviterName: 'Priya Natarajan',
            invitedAt: Date.now(),
          }
        : i,
    );
    this.emit();
  }

  async upgradeRoom(roomId: RoomId, newVersion: string): Promise<RoomId> {
    const old = this.snapshot.rooms.find((r) => r.roomId === roomId);
    if (!old) throw new Error('This room no longer exists.');
    if (old.tombstone) throw new Error('This room has already been upgraded.');
    const newRoomId =
      `!${old.roomId.slice(1).split(':')[0]}-v${newVersion}-${Date.now().toString(36)}:matrix.org` as RoomId;
    // The server copies name, topic, avatar, canonical alias and settings; history stays in the old room
    const relinkedSpaceIds = new Set(
      this.snapshot.spaces
        .filter((s) => s.children.some((c) => c.roomId === roomId))
        .map((s) => s.roomId),
    );
    const replacement: MatrixRoom = {
      ...structuredClone(old),
      roomId: newRoomId,
      roomVersion: newVersion,
      canUpgrade: true,
      readOnly: false,
      tombstone: undefined,
      knockRequests: undefined,
      unreadCount: 0,
      mentionCount: 0,
    };
    const tombstoneBody = `This room has been upgraded to version ${newVersion}`;
    this.snapshot.rooms = [
      replacement,
      ...this.snapshot.rooms.map((r) =>
        r.roomId === roomId
          ? {
              ...r,
              canonicalAlias: undefined,
              readOnly: true,
              spaceIds: r.spaceIds?.filter((id) => !relinkedSpaceIds.has(id)),
              tombstone: {
                replacementRoomId: newRoomId,
                body: tombstoneBody,
                viaServers: ['matrix.org'],
              },
              canUpgrade: false,
              knockRequests: undefined,
            }
          : r,
      ),
    ];
    this.snapshot.timelines[roomId] = [
      ...(this.snapshot.timelines[roomId] ?? []),
      {
        eventId: nextEventId(),
        roomId,
        senderId: this.snapshot.currentUserId,
        originServerTs: Date.now(),
        type: 'm.room.message',
        isSystemNotice: true,
        replacementRoomId: newRoomId,
        content: {
          msgtype: 'm.notice',
          body: `⚠️ ${tombstoneBody}`,
        },
        reactions: [],
      },
    ];
    this.snapshot.timelines[newRoomId] = [
      {
        eventId: nextEventId(),
        roomId: newRoomId,
        senderId: this.snapshot.currentUserId,
        originServerTs: Date.now(),
        type: 'm.room.message',
        isSystemNotice: true,
        content: {
          msgtype: 'm.notice',
          body: `Room upgraded to version ${newVersion} — the conversation continues here`,
        },
        reactions: [],
      },
    ];
    // Spaces that listed the old room now list the new one
    this.snapshot.spaces = this.snapshot.spaces.map((s) =>
      s.children.some((c) => c.roomId === roomId)
        ? {
            ...s,
            children: s.children.map((c) =>
              c.roomId === roomId ? { ...c, roomId: newRoomId, originServerTs: Date.now() } : c,
            ),
          }
        : s,
    );
    this.emit();
    return newRoomId;
  }

  async fetchRoomVersions(): Promise<{ default: string; available: RoomVersionInfo[] }> {
    return {
      default: '11',
      available: [
        { version: '12', stable: true },
        { version: '11', stable: true },
        { version: '10', stable: true },
      ],
    };
  }

  async inviteUser(roomId: RoomId, userId: UserId): Promise<void> {
    const clean = userId.trim() as UserId;
    if (!clean.startsWith('@') || !clean.includes(':')) {
      throw new Error('Enter a full Matrix user ID like @alice:matrix.org');
    }
    const existing = this.snapshot.users[clean];
    const nextUsers = existing
      ? this.snapshot.users
      : {
          ...this.snapshot.users,
          [clean]: {
            userId: clean,
            displayName: clean.split(':')[0].replace(/^@/, ''),
            handle: clean.split(':')[0],
            avatarColor: Math.abs(clean.length * 7) % 7,
            presence: 'online' as const,
            role: 'member' as const,
          },
        };
    this.snapshot = {
      ...this.snapshot,
      users: nextUsers,
      rooms: this.snapshot.rooms.map((r) => {
        if (r.roomId !== roomId) return r;
        const next: MatrixRoom = {
          ...r,
          memberIds: r.memberIds.includes(clean) ? r.memberIds : [...r.memberIds, clean],
        };
        // Inviting someone who knocked accepts their request
        if (r.knockRequests?.some((k) => k.userId === clean)) {
          next.knockRequests = r.knockRequests.filter((k) => k.userId !== clean);
        }
        return next;
      }),
    };
    this.emit();
  }

  async kickUser(roomId: RoomId, userId: UserId): Promise<void> {
    this.updateRoom(roomId, (r) => ({
      ...r,
      memberIds: r.memberIds.filter((id) => id !== userId),
      // Kicking someone who knocked declines their request
      knockRequests: r.knockRequests?.filter((k) => k.userId !== userId),
    }));
    this.emit();
  }

  async banUser(roomId: RoomId, userId: UserId): Promise<void> {
    await this.kickUser(roomId, userId);
  }

  async setRoomName(roomId: RoomId, name: string): Promise<void> {
    this.updateRoom(roomId, (r) => ({ ...r, name: name.trim() || r.name }));
    this.emit();
  }

  async setRoomTopic(roomId: RoomId, topic: string): Promise<void> {
    this.updateRoom(roomId, (r) => ({ ...r, description: topic.trim() }));
    this.emit();
  }

  async setMyProfile(input: { displayName?: string; avatarFile?: File }): Promise<void> {
    const myId = this.snapshot.currentUserId;
    const prev = this.snapshot.users[myId];
    if (!prev) return;
    const avatarUrl = input.avatarFile ? URL.createObjectURL(input.avatarFile) : prev.avatarUrl;
    this.snapshot = {
      ...this.snapshot,
      users: {
        ...this.snapshot.users,
        [myId]: {
          ...prev,
          displayName: input.displayName?.trim() || prev.displayName,
          avatarUrl,
        },
      },
    };
    this.emit();
  }

  async searchServerMessages(_opts: {
    term: string;
    roomId?: RoomId;
    nextBatch?: string;
    limit?: number;
  }): Promise<ServerMessageSearchResult> {
    // In Demo Mode all messages are already indexed locally
    return { events: [], count: 0 };
  }

  async searchDirectory(term: string): Promise<{
    users: DirectoryUserResult[];
    rooms: MatrixRoomPreview[];
  }> {
    const q = term.trim().toLowerCase();
    if (q.length < 2) return { users: [], rooms: [] };
    const joined = new Set(this.snapshot.rooms.map((r) => r.roomId));

    // Match unjoined space rooms as discoverable public rooms in Demo Mode
    const rooms: MatrixRoomPreview[] = [];
    const seenRooms = new Set<string>();
    for (const list of Object.values(this.spaceRooms)) {
      for (const r of list) {
        if (joined.has(r.roomId) || seenRooms.has(r.roomId)) continue;
        if (
          r.name.toLowerCase().includes(q) ||
          r.canonicalAlias?.toLowerCase().includes(q) ||
          r.topic?.toLowerCase().includes(q)
        ) {
          seenRooms.add(r.roomId);
          rooms.push({
            roomId: r.roomId,
            canonicalAlias: r.canonicalAlias,
            name: r.name,
            topic: r.topic,
            avatarMxcUrl: r.avatarMxcUrl,
            numJoinedMembers: r.numJoinedMembers,
            roomType: r.roomType,
            worldReadable: r.worldReadable,
          });
        }
      }
    }

    // Match known demo users who don't already have a direct DM chat
    const dmPeers = new Set<UserId>();
    for (const r of this.snapshot.rooms) {
      if (r.roomKind === 'dm') {
        for (const id of r.memberIds) {
          if (id !== this.snapshot.currentUserId) dmPeers.add(id);
        }
      }
    }
    const users: DirectoryUserResult[] = Object.values(this.snapshot.users)
      .filter(
        (u) =>
          u.userId !== this.snapshot.currentUserId &&
          !dmPeers.has(u.userId) &&
          (u.displayName.toLowerCase().includes(q) ||
            u.userId.toLowerCase().includes(q) ||
            u.handle.toLowerCase().includes(q)),
      )
      .slice(0, 6)
      .map((u) => ({
        userId: u.userId,
        displayName: u.displayName,
        avatarMxcUrl: u.avatarMxcUrl,
        avatarColor: u.avatarColor,
      }));

    return { users, rooms: rooms.slice(0, 6) };
  }
}

export const defaultMatrixAdapter: MatrixClientAdapter = new MockMatrixAdapter();
