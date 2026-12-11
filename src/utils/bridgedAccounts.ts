import type {
  BridgedAccountMeta,
  MatrixRoom,
  MatrixUser,
  RoomBridgeInfo,
  UserId,
} from '../types/matrix';

interface ProtocolDef {
  id: string;
  name: string;
  color: string;
  prefixes: string[];
  displayTags: string[];
}

const KNOWN_PROTOCOLS: ProtocolDef[] = [
  {
    id: 'telegram',
    name: 'Telegram',
    color: '#2AABEE',
    prefixes: ['telegram_', '_telegram_', 'tg_', '_tg_', 'telegrambot'],
    displayTags: ['telegram', 'tg'],
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    color: '#25D366',
    prefixes: ['whatsapp_', '_whatsapp_', 'wa_', '_wa_'],
    displayTags: ['whatsapp', 'wa'],
  },
  {
    id: 'signal',
    name: 'Signal',
    color: '#3A76F0',
    prefixes: ['signal_', '_signal_'],
    displayTags: ['signal'],
  },
  {
    id: 'discord',
    name: 'Discord',
    color: '#5865F2',
    prefixes: ['discord_', '_discord_', '_discordpuppet_'],
    displayTags: ['discord'],
  },
  {
    id: 'slack',
    name: 'Slack',
    color: '#E01E5A',
    prefixes: ['slack_', '_slack_'],
    displayTags: ['slack'],
  },
  {
    id: 'instagram',
    name: 'Instagram',
    color: '#E1306C',
    prefixes: ['instagram_', '_instagram_', 'ig_', 'meta_ig_'],
    displayTags: ['instagram', 'ig'],
  },
  {
    id: 'messenger',
    name: 'Messenger',
    color: '#0084FF',
    prefixes: ['facebook_', '_facebook_', 'fb_', 'messenger_', 'meta_'],
    displayTags: ['messenger', 'facebook', 'fb'],
  },
  {
    id: 'imessage',
    name: 'iMessage',
    color: '#34C759',
    prefixes: ['imessage_', '_imessage_', 'imessagego_'],
    displayTags: ['imessage'],
  },
  {
    id: 'gmessages',
    name: 'Google Messages',
    color: '#1A73E8',
    prefixes: ['gmessages_', '_gmessages_', 'sms_'],
    displayTags: ['google messages', 'sms', 'rcs'],
  },
  {
    id: 'irc',
    name: 'IRC',
    color: '#F59E0B',
    prefixes: ['irc_', '_irc_', '_oftc_', '_libera_', 'libera_', 'freenode_', 'oftc_', 'heisenbridge_'],
    displayTags: ['irc', 'libera', 'oftc'],
  },
  {
    id: 'twitter',
    name: 'X / Twitter',
    color: '#64748B',
    prefixes: ['twitter_', '_twitter_'],
    displayTags: ['twitter', 'x'],
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    color: '#0A66C2',
    prefixes: ['linkedin_', '_linkedin_'],
    displayTags: ['linkedin'],
  },
  {
    id: 'googlechat',
    name: 'Google Chat',
    color: '#00AC47',
    prefixes: ['googlechat_', '_googlechat_', 'gchat_'],
    displayTags: ['google chat'],
  },
  {
    id: 'xmpp',
    name: 'XMPP',
    color: '#EC4899',
    prefixes: ['xmpp_', '_xmpp_', '_bifrost_'],
    displayTags: ['xmpp', 'jabber'],
  },
];

export function getBridgeProtocolColor(protocolId: string): string {
  const lower = protocolId.toLowerCase();
  const found = KNOWN_PROTOCOLS.find(
    (p) => p.id === lower || lower.includes(p.id) || p.displayTags.includes(lower)
  );
  return found?.color ?? '#F59E0B';
}

function normalizeProtocolName(rawId: string, rawDisplay?: string): { id: string; name: string } {
  const lower = rawId.toLowerCase();
  for (const p of KNOWN_PROTOCOLS) {
    if (lower === p.id || lower.includes(p.id)) {
      return { id: p.id, name: rawDisplay || p.name };
    }
  }
  const cleanId = lower.replace(/[^a-z0-9_-]/g, '') || 'bridge';
  const pretty =
    rawDisplay ||
    cleanId
      .split(/[_-]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  return { id: cleanId, name: pretty || 'Bridged' };
}

function formatExternalId(protocolId: string, raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return '';
  if (protocolId === 'whatsapp' && /^\d{7,15}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (protocolId === 'telegram' && /^\d{5,}$/.test(cleaned)) {
    return `ID ${cleaned}`;
  }
  if (protocolId === 'irc') {
    // e.g. libera_alice or _libera_alice
    return cleaned.replace(/^[^_]+_/, '');
  }
  return cleaned;
}

/**
 * Parses a Matrix `m.bridge` or `uk.half-shot.bridge` state event content into structured room bridge info.
 */
export function parseRoomBridgeEvent(content: Record<string, unknown> | undefined): RoomBridgeInfo | null {
  if (!content || typeof content !== 'object') return null;
  const proto = content.protocol as { id?: string; displayname?: string } | undefined;
  const network = content.network as { id?: string; displayname?: string } | undefined;
  const channel = content.channel as { id?: string; displayname?: string } | undefined;
  const bridgeBot = typeof content.bridgebot === 'string' ? content.bridgebot : undefined;

  const rawProtoId = proto?.id || (typeof content.protocol === 'string' ? content.protocol : '');
  if (!rawProtoId && !bridgeBot) return null;

  const norm = normalizeProtocolName(rawProtoId || 'bridge', proto?.displayname);
  return {
    protocolId: norm.id,
    protocolName: norm.name,
    networkName: network?.displayname || network?.id,
    bridgeBot,
    channelName: channel?.displayname || channel?.id,
  };
}

/**
 * Detects whether a Matrix user is actually a bridged / ghost / puppet account from an external
 * network (Telegram, WhatsApp, Signal, Discord, Slack, IRC, Beeper, etc.) and gathers all available
 * metadata from room bridge state, member event fields, MXID patterns, and display name tags.
 */
export function detectBridgedAccount(params: {
  userId: UserId;
  displayName?: string;
  currentUserId?: UserId;
  roomBridgeInfo?: RoomBridgeInfo;
  memberContent?: Record<string, unknown>;
}): BridgedAccountMeta | undefined {
  const { userId, displayName, currentUserId, roomBridgeInfo, memberContent } = params;
  // Never mark the signed-in user as a bridged ghost puppet
  if (currentUserId && userId === currentUserId) return undefined;

  const colonIdx = userId.indexOf(':');
  const localpart = (colonIdx > 0 ? userId.slice(1, colonIdx) : userId.slice(1)).toLowerCase();
  const domain = (colonIdx > 0 ? userId.slice(colonIdx + 1) : '').toLowerCase();

  // Extract any extra bridge fields attached to m.room.member content (Beeper / mautrix / custom)
  const extraFields: Record<string, string> = {};
  let metaProtocol: string | undefined;
  let metaExternalId: string | undefined;

  if (memberContent) {
    const beeperBridge = (memberContent['com.beeper.bridge'] ?? memberContent['fi.mau.bridge']) as
      | Record<string, unknown>
      | undefined;
    if (beeperBridge && typeof beeperBridge === 'object') {
      if (typeof beeperBridge.protocol === 'string') metaProtocol = beeperBridge.protocol;
      if (typeof beeperBridge.username === 'string') {
        metaExternalId = beeperBridge.username;
        extraFields['External Handle'] = beeperBridge.username;
      }
      if (typeof beeperBridge.phone === 'string') {
        metaExternalId = metaExternalId || beeperBridge.phone;
        extraFields['Phone'] = beeperBridge.phone;
      }
      if (typeof beeperBridge.remote_id === 'string') {
        metaExternalId = metaExternalId || beeperBridge.remote_id;
        extraFields['Remote ID'] = beeperBridge.remote_id;
      }
    }
    if (typeof memberContent['fi.mau.telegram.username'] === 'string') {
      metaProtocol = metaProtocol || 'telegram';
      metaExternalId = `@${memberContent['fi.mau.telegram.username'].replace(/^@/, '')}`;
      extraFields['Telegram Username'] = metaExternalId;
    }
    if (typeof memberContent['fi.mau.whatsapp.phone'] === 'string') {
      metaProtocol = metaProtocol || 'whatsapp';
      metaExternalId = memberContent['fi.mau.whatsapp.phone'];
      extraFields['Phone'] = metaExternalId;
    }
    if (typeof memberContent['fi.mau.signal.phone'] === 'string') {
      metaProtocol = metaProtocol || 'signal';
      metaExternalId = memberContent['fi.mau.signal.phone'];
      extraFields['Phone'] = metaExternalId;
    }
  }

  // 1. Check explicit member event bridge metadata
  if (metaProtocol) {
    const norm = normalizeProtocolName(metaProtocol);
    return {
      protocolId: norm.id,
      protocolName: norm.name,
      networkName: roomBridgeInfo?.networkName,
      externalId: metaExternalId,
      bridgeBot: roomBridgeInfo?.bridgeBot,
      channelName: roomBridgeInfo?.channelName,
      source: 'member_metadata',
      extraFields: Object.keys(extraFields).length > 0 ? extraFields : undefined,
    };
  }

  // 2. Check MXID localpart prefixes (standard across mautrix-*, matrix-appservice-*, Beeper)
  for (const proto of KNOWN_PROTOCOLS) {
    for (const prefix of proto.prefixes) {
      if (localpart.startsWith(prefix) && localpart.length > prefix.length) {
        const rawExt = localpart.slice(prefix.length);
        const ext = formatExternalId(proto.id, rawExt);
        return {
          protocolId: proto.id,
          protocolName: proto.name,
          networkName: roomBridgeInfo?.networkName,
          externalId: ext || undefined,
          bridgeBot: roomBridgeInfo?.bridgeBot,
          channelName: roomBridgeInfo?.channelName,
          source: roomBridgeInfo ? 'room_bridge_state' : 'mxid_pattern',
          extraFields: Object.keys(extraFields).length > 0 ? extraFields : undefined,
        };
      }
    }
  }

  // 3. Check Beeper local puppet domains (e.g. @sh_telegram_123:beeper.local or *:*.beeper.local)
  if (domain.endsWith('.local') || domain.includes('bridge.') || localpart.startsWith('_')) {
    // Check if the room itself has an m.bridge state event
    if (roomBridgeInfo && userId !== roomBridgeInfo.bridgeBot) {
      const stripped = localpart.replace(/^_+/, '');
      return {
        protocolId: roomBridgeInfo.protocolId,
        protocolName: roomBridgeInfo.protocolName,
        networkName: roomBridgeInfo.networkName,
        externalId: formatExternalId(roomBridgeInfo.protocolId, stripped) || undefined,
        bridgeBot: roomBridgeInfo.bridgeBot,
        channelName: roomBridgeInfo.channelName,
        source: 'room_bridge_state',
        extraFields: Object.keys(extraFields).length > 0 ? extraFields : undefined,
      };
    }
  }

  // 4. Check display name suffix tags common to Matrix bridges: "Name (Telegram)", "Name [IRC]", etc.
  if (displayName) {
    const tagMatch = /(?:\(([^()]{2,20})\)|\[([^\[\]]{2,20})\])\s*$/.exec(displayName.trim());
    const rawTag = (tagMatch?.[1] ?? tagMatch?.[2] ?? '').trim().toLowerCase();
    if (rawTag) {
      for (const proto of KNOWN_PROTOCOLS) {
        if (proto.displayTags.includes(rawTag) || rawTag === proto.id) {
          return {
            protocolId: proto.id,
            protocolName: proto.name,
            networkName: roomBridgeInfo?.networkName,
            externalId: metaExternalId,
            bridgeBot: roomBridgeInfo?.bridgeBot,
            channelName: roomBridgeInfo?.channelName,
            source: 'displayname_tag',
            extraFields: Object.keys(extraFields).length > 0 ? extraFields : undefined,
          };
        }
      }
    }
  }

  // 5. If this room is bridged (has `m.bridge` state) and this user is on the same bridge domain as the bridgebot
  if (roomBridgeInfo?.bridgeBot && userId !== roomBridgeInfo.bridgeBot) {
    const botDomain = roomBridgeInfo.bridgeBot.split(':')[1]?.toLowerCase();
    const myDomain = currentUserId?.split(':')[1]?.toLowerCase();
    // If bridgebot sits on a dedicated bridge domain (different from user's homeserver), members on that domain are puppets
    if (botDomain && botDomain !== myDomain && domain === botDomain) {
      return {
        protocolId: roomBridgeInfo.protocolId,
        protocolName: roomBridgeInfo.protocolName,
        networkName: roomBridgeInfo.networkName,
        externalId: formatExternalId(roomBridgeInfo.protocolId, localpart) || undefined,
        bridgeBot: roomBridgeInfo.bridgeBot,
        channelName: roomBridgeInfo.channelName,
        source: 'room_bridge_state',
        extraFields: Object.keys(extraFields).length > 0 ? extraFields : undefined,
      };
    }
  }

  return undefined;
}

/**
 * Returns the primary peer UserId for a DM room, skipping `currentUserId` and any known
 * `bridgeBot` (important for 3-member mautrix-* DM portals `[you, puppet, bridgebot]`).
 */
export function findDmPeerId(room: MatrixRoom, currentUserId: UserId): UserId | undefined {
  if (room.roomKind !== 'dm') return undefined;
  const botId = room.bridgeInfo?.bridgeBot;
  const nonSelf = room.memberIds.filter((id) => id !== currentUserId);
  if (botId) {
    const nonBot = nonSelf.find((id) => id !== botId);
    if (nonBot) return nonBot;
  }
  return nonSelf[0];
}

export type BridgedContactReachability =
  | 'bridged_dm'
  | 'group_only_with_bot'
  | 'group_only';

export interface BridgedContactClassification {
  kind: BridgedContactReachability;
  existingDmRoom?: MatrixRoom;
  bridgeBotRoom?: MatrixRoom;
  sharedGroupRooms: MatrixRoom[];
  isForeignBridgeDomain: boolean;
}

/**
 * Distinguishes a bridged contact with an active DM portal from a bridged user who only
 * participates via a bridged group (where creating a raw Matrix DM room won't reach them).
 */
export function classifyBridgedContact(params: {
  user: MatrixUser;
  rooms: MatrixRoom[];
  currentUserId: UserId;
}): BridgedContactClassification {
  const { user, rooms, currentUserId } = params;
  const uid = user.userId;

  // 1. Check if we already have an active DM portal with this bridged user
  const existingDmRoom = rooms.find((r) => {
    if (r.archived || r.roomKind === 'saved') return false;
    if (!r.memberIds.includes(uid) || !r.memberIds.includes(currentUserId)) return false;
    if (r.roomKind === 'dm') return true;
    // Also detect 3-member [you, puppet, bridgebot] portals even if tagged as group
    const botId = r.bridgeInfo?.bridgeBot;
    if (botId) {
      const humans = r.memberIds.filter((m) => m !== botId);
      if (humans.length === 2 && humans.includes(uid) && humans.includes(currentUserId)) {
        return true;
      }
    }
    return false;
  });

  // 2. Shared non-DM group/space/channel rooms containing this bridged user
  const sharedGroupRooms = rooms.filter(
    (r) =>
      r.roomKind !== 'dm' &&
      r.roomKind !== 'saved' &&
      !r.archived &&
      r.memberIds.includes(uid) &&
      r.roomId !== existingDmRoom?.roomId
  );

  // 3. Look for a management DM with the bridge bot (if known from user or shared bridged rooms)
  const candidateBots = new Set<string>();
  if (user.bridged?.bridgeBot) candidateBots.add(user.bridged.bridgeBot);
  for (const r of sharedGroupRooms) {
    if (r.bridgeInfo?.bridgeBot) candidateBots.add(r.bridgeInfo.bridgeBot);
  }

  let bridgeBotRoom: MatrixRoom | undefined;
  if (candidateBots.size > 0) {
    bridgeBotRoom = rooms.find(
      (r) =>
        !r.archived &&
        r.roomKind === 'dm' &&
        r.memberIds.some((m) => candidateBots.has(m))
    );
  }

  const myDomain = currentUserId.includes(':') ? currentUserId.split(':')[1].toLowerCase() : '';
  const userDomain = uid.includes(':') ? uid.split(':')[1].toLowerCase() : '';
  const isForeignBridgeDomain = Boolean(myDomain && userDomain && userDomain !== myDomain);

  const kind: BridgedContactReachability = existingDmRoom
    ? 'bridged_dm'
    : bridgeBotRoom
    ? 'group_only_with_bot'
    : 'group_only';

  return {
    kind,
    existingDmRoom,
    bridgeBotRoom,
    sharedGroupRooms,
    isForeignBridgeDomain,
  };
}

