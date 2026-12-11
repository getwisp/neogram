import type {
  MatrixImagePack,
  MatrixImagePackItem,
  MatrixImagePackRoomsAccountData,
  RoomId,
} from '../types/matrix';

/**
 * Generates crisp, die-cut Telegram-style transparent SVG stickers (512×512).
 * In live Matrix mode, these URLs are standard `mxc://` URIs fetched via the homeserver media API.
 */
function makeStickerSvg({
  bg1,
  bg2,
  emoji,
  badge,
  badgeBg,
  badgeText = '#ffffff',
  shape = 'squircle',
  sparkle = '#ffffff',
}: {
  bg1: string;
  bg2: string;
  emoji: string;
  badge: string;
  badgeBg: string;
  badgeText?: string;
  shape?: 'squircle' | 'circle' | 'pill' | 'terminal';
  sparkle?: string;
}): string {
  const baseShape =
    shape === 'circle'
      ? `<circle cx="128" cy="118" r="88" fill="url(#g)" stroke="#ffffff" stroke-width="10"/>`
      : shape === 'terminal'
      ? `<rect x="26" y="34" width="204" height="168" rx="28" fill="url(#g)" stroke="#ffffff" stroke-width="10"/>
         <circle cx="56" cy="60" r="7" fill="#fb4934"/>
         <circle cx="78" cy="60" r="7" fill="#fabd2f"/>
         <circle cx="100" cy="60" r="7" fill="#b8bb26"/>`
      : shape === 'pill'
      ? `<rect x="22" y="42" width="212" height="156" rx="74" fill="url(#g)" stroke="#ffffff" stroke-width="10"/>`
      : `<rect x="34" y="28" width="188" height="180" rx="52" fill="url(#g)" stroke="#ffffff" stroke-width="10"/>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
      <filter id="sh" x="-15%" y="-15%" width="130%" height="140%">
        <feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="#000000" flood-opacity="0.28"/>
      </filter>
    </defs>
    <g filter="url(#sh)">
      ${baseShape}
      <circle cx="204" cy="48" r="9" fill="${sparkle}" opacity="0.85"/>
      <circle cx="48" cy="186" r="6" fill="${sparkle}" opacity="0.7"/>
      <text x="128" y="${shape === 'terminal' ? '138' : '136'}" text-anchor="middle" font-size="84" font-family="Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif">${emoji}</text>
      <rect x="44" y="186" width="168" height="44" rx="22" fill="${badgeBg}" stroke="#ffffff" stroke-width="6"/>
      <text x="128" y="215" text-anchor="middle" fill="${badgeText}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="21" font-weight="800" letter-spacing="0.02em">${badge}</text>
    </g>
  </svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function item(
  shortcode: string,
  body: string,
  url: string,
  keywords: string[]
): [string, MatrixImagePackItem] {
  return [
    shortcode,
    {
      shortcode,
      body,
      url,
      info: { w: 512, h: 512, mimetype: 'image/svg+xml', size: 1840 },
      usage: ['sticker'],
      keywords,
    },
  ];
}

export const PACK_ROOM_IDS = {
  matrixVibes: '!packs-matrix-vibes:matrix.org' as RoomId,
  cozyNeko: '!packs-cozy-neko:pixie.town' as RoomId,
  vimTerminal: '!packs-vim-terminal:kde.org' as RoomId,
  neogramHq: '!neogram-hq:matrix.org' as RoomId,
};

export const SEED_IMAGE_PACKS: MatrixImagePack[] = [
  {
    roomId: PACK_ROOM_IDS.matrixVibes,
    stateKey: 'org.neogram.matrix_vibes',
    eventType: 'm.room.image_pack',
    pack: {
      display_name: 'Matrix Vibes',
      attribution: 'Neogram Studio · Matrix v1.19',
      usage: ['sticker'],
      avatar_url: makeStickerSvg({
        bg1: '#38BDF8',
        bg2: '#6366F1',
        emoji: '🚀',
        badge: 'SHIP IT',
        badgeBg: '#0F172A',
      }),
    },
    images: Object.fromEntries([
      item(
        'ship_it',
        'Ship It Rocket',
        makeStickerSvg({ bg1: '#38BDF8', bg2: '#6366F1', emoji: '🚀', badge: 'SHIP IT', badgeBg: '#0F172A' }),
        ['🚀', 'ship', 'rocket', 'launch', 'deploy', 'release']
      ),
      item(
        'e2ee_locked',
        'End-to-End Encrypted',
        makeStickerSvg({ bg1: '#34D399', bg2: '#059669', emoji: '🔐', badge: 'E2EE ON', badgeBg: '#064E3B', shape: 'circle' }),
        ['🔐', '🔒', 'lock', 'crypto', 'e2ee', 'secure', 'matrix']
      ),
      item(
        'sync_fast',
        'Sliding Sync Fast',
        makeStickerSvg({ bg1: '#FBBF24', bg2: '#F97316', emoji: '⚡', badge: 'INSTANT', badgeBg: '#431407' }),
        ['⚡', 'fast', 'sync', 'lightning', 'speed']
      ),
      item(
        'lgtm_stamp',
        'LGTM Approved',
        makeStickerSvg({ bg1: '#A78BFA', bg2: '#7C3AED', emoji: '✅', badge: 'LGTM!', badgeBg: '#2E1065', shape: 'pill' }),
        ['✅', '👍', 'lgtm', 'approve', 'yes', 'check', 'ok']
      ),
      item(
        'coffee_sync',
        'Coffee Break',
        makeStickerSvg({ bg1: '#F59E0B', bg2: '#B45309', emoji: '☕', badge: 'AFK ☕', badgeBg: '#451A03', shape: 'circle' }),
        ['☕', 'coffee', 'afk', 'break', 'morning']
      ),
      item(
        'mind_blown',
        'Mind Blown',
        makeStickerSvg({ bg1: '#F472B6', bg2: '#DB2777', emoji: '🤯', badge: 'WHOA!', badgeBg: '#500724' }),
        ['🤯', '😮', 'whoa', 'wow', 'mind', 'blown', 'amazing']
      ),
      item(
        'cool_shades',
        'Smooth Operator',
        makeStickerSvg({ bg1: '#06B6D4', bg2: '#2563EB', emoji: '😎', badge: 'COOL', badgeBg: '#172554', shape: 'circle' }),
        ['😎', '🕶️', 'cool', 'smooth', 'nice', 'style']
      ),
      item(
        'eyes_watching',
        'Watching Closely',
        makeStickerSvg({ bg1: '#818CF8', bg2: '#4F46E5', emoji: '👀', badge: '👀 OOH', badgeBg: '#1E1B4B', shape: 'pill' }),
        ['👀', 'look', 'watching', 'ooh', 'curious', 'peek']
      ),
    ]),
  },
  {
    roomId: PACK_ROOM_IDS.cozyNeko,
    stateKey: 'cozy_neko_pack',
    eventType: 'im.ponies.room_emotes',
    pack: {
      display_name: 'Cozy Neko',
      attribution: 'Community Pack · im.ponies.room_emotes compat',
      usage: ['sticker'],
      avatar_url: makeStickerSvg({
        bg1: '#FB7185',
        bg2: '#F43F5E',
        emoji: '🐱',
        badge: 'HIYA!',
        badgeBg: '#881337',
        shape: 'circle',
      }),
    },
    images: Object.fromEntries([
      item(
        'neko_hi',
        'Neko Wave Hello',
        makeStickerSvg({ bg1: '#FB7185', bg2: '#F43F5E', emoji: '🐱', badge: 'HIYA!', badgeBg: '#881337', shape: 'circle' }),
        ['🐱', '👋', 'hi', 'hello', 'wave', 'cat', 'neko']
      ),
      item(
        'neko_love',
        'Sending Hearts',
        makeStickerSvg({ bg1: '#F472B6', bg2: '#EC4899', emoji: '😻', badge: 'LOVE IT', badgeBg: '#831843' }),
        ['😻', '❤️', '😍', 'love', 'heart', 'cat', 'cute']
      ),
      item(
        'neko_party',
        'Party Time',
        makeStickerSvg({ bg1: '#C084FC', bg2: '#9333EA', emoji: '🎉', badge: 'YAY!!', badgeBg: '#3B0764', shape: 'pill' }),
        ['🎉', '🥳', 'party', 'yay', 'celebrate', 'confetti']
      ),
      item(
        'neko_sleepy',
        'Sleepy Goodnight',
        makeStickerSvg({ bg1: '#60A5FA', bg2: '#3B82F6', emoji: '😴', badge: 'ZZZ...', badgeBg: '#1E3A8A', shape: 'circle' }),
        ['😴', '💤', 'sleep', 'night', 'tired', 'zzz']
      ),
      item(
        'neko_think',
        'Thinking Hard',
        makeStickerSvg({ bg1: '#2DD4BF', bg2: '#0D9488', emoji: '🤔', badge: 'HMMM', badgeBg: '#134E4A' }),
        ['🤔', 'think', 'hmm', 'question', 'wonder']
      ),
      item(
        'neko_thumbs',
        'Purrfect Approval',
        makeStickerSvg({ bg1: '#4ADE80', bg2: '#16A34A', emoji: '🙌', badge: 'NICE!', badgeBg: '#14532D', shape: 'pill' }),
        ['🙌', '👍', 'nice', 'thumbs', 'good', 'yes']
      ),
      item(
        'neko_lol',
        'Laughing Out Loud',
        makeStickerSvg({ bg1: '#FBBF24', bg2: '#F59E0B', emoji: '😂', badge: 'HAHAHA', badgeBg: '#78350F', shape: 'circle' }),
        ['😂', '🤣', '😀', '😊', 'lol', 'haha', 'laugh', 'funny']
      ),
      item(
        'neko_cry',
        'Big Sad Tears',
        makeStickerSvg({ bg1: '#38BDF8', bg2: '#0284C7', emoji: '😭', badge: 'OH NO', badgeBg: '#0C4A6E' }),
        ['😭', '😢', '🥹', '🥺', 'sad', 'cry', 'tears']
      ),
      item(
        'neko_thanks',
        'Thank You So Much',
        makeStickerSvg({ bg1: '#A78BFA', bg2: '#EC4899', emoji: '🙏', badge: 'THANKS!', badgeBg: '#4C1D95', shape: 'pill' }),
        ['🙏', '🫶', 'thanks', 'please', 'grateful', 'ty']
      ),
    ]),
  },
  {
    roomId: PACK_ROOM_IDS.vimTerminal,
    stateKey: 'neovim_classics',
    eventType: 'm.room.image_pack',
    pack: {
      display_name: 'Vim & Terminal',
      attribution: ':colorscheme gruvbox · MSC2545',
      usage: ['sticker'],
      avatar_url: makeStickerSvg({
        bg1: '#3C3836',
        bg2: '#1D2021',
        emoji: '⌨️',
        badge: ':wq',
        badgeBg: '#FE8019',
        badgeText: '#1D2021',
        shape: 'terminal',
      }),
    },
    images: Object.fromEntries([
      item(
        'vim_wq',
        'Save and Quit :wq',
        makeStickerSvg({
          bg1: '#3C3836',
          bg2: '#1D2021',
          emoji: '👋',
          badge: ':wq',
          badgeBg: '#FE8019',
          badgeText: '#1D2021',
          shape: 'terminal',
        }),
        ['👋', '⌨️', 'vim', 'neovim', 'bye', 'quit', 'wq']
      ),
      item(
        'gruvbox_fire',
        'Gruvbox Aesthetic',
        makeStickerSvg({
          bg1: '#504945',
          bg2: '#282828',
          emoji: '🔥',
          badge: 'GRUVBOX',
          badgeBg: '#D65D0E',
          shape: 'terminal',
        }),
        ['🔥', 'gruvbox', 'fire', 'theme', 'hot', 'neovim']
      ),
      item(
        'bug_squashed',
        'Bug Squashed',
        makeStickerSvg({
          bg1: '#073642',
          bg2: '#002B36',
          emoji: '🐛',
          badge: 'FIXED!',
          badgeBg: '#859900',
          shape: 'terminal',
        }),
        ['🐛', 'bug', 'fix', 'solarized', 'debug']
      ),
      item(
        'rust_wasm',
        'Blazing Fast Rust',
        makeStickerSvg({
          bg1: '#24283B',
          bg2: '#16161E',
          emoji: '🦀',
          badge: 'WASM',
          badgeBg: '#7AA2F7',
          badgeText: '#16161E',
          shape: 'terminal',
        }),
        ['🦀', 'rust', 'wasm', 'crab', 'crypto', 'tokyo']
      ),
      item(
        'merge_clean',
        'Clean Rebase',
        makeStickerSvg({
          bg1: '#313244',
          bg2: '#1E1E2E',
          emoji: '🌿',
          badge: 'MERGED',
          badgeBg: '#CBA6F7',
          badgeText: '#11111B',
          shape: 'terminal',
        }),
        ['🌿', 'git', 'merge', 'rebase', 'catppuccin']
      ),
      item(
        'it_compiles',
        'Works On My Machine',
        makeStickerSvg({
          bg1: '#3B4252',
          bg2: '#2E3440',
          emoji: '✨',
          badge: '0 ERRS',
          badgeBg: '#88C0D0',
          badgeText: '#242933',
          shape: 'terminal',
        }),
        ['✨', 'build', 'compile', 'nord', 'clean', 'pass']
      ),
    ]),
  },
  // Room-scoped pack living directly in !neogram-hq:matrix.org state (MSC2545 priority #2!)
  {
    roomId: PACK_ROOM_IDS.neogramHq,
    stateKey: 'neogram_hq_stickers',
    eventType: 'm.room.image_pack',
    pack: {
      display_name: 'Neogram HQ Pack',
      attribution: 'Room pack in #neogram-hq:matrix.org',
      usage: ['sticker'],
      avatar_url: makeStickerSvg({
        bg1: '#8774E1',
        bg2: '#5B4FCF',
        emoji: '✈️',
        badge: 'NEOGRAM',
        badgeBg: '#1E1B4B',
      }),
    },
    images: Object.fromEntries([
      item(
        'neogram_fly',
        'Neogram Paper Plane',
        makeStickerSvg({ bg1: '#8774E1', bg2: '#5B4FCF', emoji: '✈️', badge: 'NEOGRAM', badgeBg: '#1E1B4B' }),
        ['✈️', '🚀', 'neogram', 'telegram', 'matrix', 'plane']
      ),
      item(
        'pixel_perfect',
        'Pixel Perfect UX',
        makeStickerSvg({ bg1: '#2AABEE', bg2: '#229ED9', emoji: '🎨', badge: '1PX OK', badgeBg: '#0C4A6E', shape: 'circle' }),
        ['🎨', 'design', 'ui', 'ux', 'pixel', 'elena']
      ),
      item(
        'check_done',
        'Checklist Complete',
        makeStickerSvg({ bg1: '#22C55E', bg2: '#15803D', emoji: '☑️', badge: 'ALL DONE', badgeBg: '#052E16', shape: 'pill' }),
        ['☑️', '✅', 'checklist', 'done', 'tasks', 'complete']
      ),
      item(
        'voice_wave',
        'Voice Note Inbound',
        makeStickerSvg({ bg1: '#EC4899', bg2: '#BE185D', emoji: '🎙️', badge: 'LISTEN', badgeBg: '#500724', shape: 'circle' }),
        ['🎙️', '🎤', 'voice', 'audio', 'mic', 'note']
      ),
    ]),
  },
];

// Default enabled packs in `m.image_pack.rooms` account data
export const INITIAL_ENABLED_PACK_ROOMS: MatrixImagePackRoomsAccountData = {
  rooms: {
    [PACK_ROOM_IDS.matrixVibes]: {
      'org.neogram.matrix_vibes': {},
    },
    [PACK_ROOM_IDS.cozyNeko]: {
      cozy_neko_pack: {},
    },
  },
};

export function packKey(roomId: RoomId, stateKey: string): string {
  return `${roomId}::${stateKey}`;
}
