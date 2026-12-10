import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { NewMessage } from 'telegram/events';

const SESSION_KEY = 'pixelgram_tg_session';
const CREDS_KEY = 'pixelgram_tg_creds';

export function getStoredCredentials() {
  const envId = import.meta.env?.VITE_TELEGRAM_API_ID || '';
  const envHash = import.meta.env?.VITE_TELEGRAM_API_HASH || '';
  if (envId && envHash) {
    return { apiId: String(envId).trim(), apiHash: String(envHash).trim(), source: 'env' };
  }
  try {
    const raw = localStorage.getItem(CREDS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.apiId && parsed.apiHash) {
        return { apiId: String(parsed.apiId).trim(), apiHash: String(parsed.apiHash).trim(), source: 'storage' };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { apiId: '', apiHash: '', source: 'none' };
}

export function saveCredentials(apiId, apiHash) {
  try {
    localStorage.setItem(CREDS_KEY, JSON.stringify({ apiId: String(apiId).trim(), apiHash: String(apiHash).trim() }));
  } catch {
    // ignore storage errors
  }
}

export function getStoredSession() {
  try {
    return localStorage.getItem(SESSION_KEY) || '';
  } catch {
    return '';
  }
}

export function saveStoredSession(sessionStr) {
  try {
    localStorage.setItem(SESSION_KEY, sessionStr || '');
  } catch {
    // ignore storage errors
  }
}

export function clearStoredSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

const AVATAR_COLORS = ['#1A73E8', '#386A20', '#6750A4', '#9C4128', '#006874', '#8C5000'];

function pickColor(idStr) {
  let hash = 0;
  for (let i = 0; i < idStr.length; i++) {
    hash = idStr.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function getInitials(name) {
  return (name || 'TG')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'TG';
}

export function formatMsgTime(unixSeconds) {
  if (!unixSeconds) return '';
  const d = new Date(unixSeconds * 1000);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export async function createAndConnectClient(apiId, apiHash, sessionString = '') {
  const stringSession = new StringSession(sessionString);
  const client = new TelegramClient(stringSession, Number(apiId), apiHash, {
    connectionRetries: 5,
  });
  await client.connect();
  return client;
}

export async function sendAuthCode(client, apiId, apiHash, phoneNumber) {
  const result = await client.sendCode(
    { apiId: Number(apiId), apiHash },
    phoneNumber
  );
  return result.phoneCodeHash;
}

export async function signInWithCode(client, apiId, apiHash, phoneNumber, phoneCodeHash, phoneCode) {
  try {
    await client.invoke(
      new Api.auth.SignIn({
        phoneNumber,
        phoneCodeHash,
        phoneCode,
      })
    );
    const sessionStr = client.session.save();
    saveStoredSession(sessionStr);
    return { ok: true, sessionStr };
  } catch (err) {
    if (err?.errorMessage === 'SESSION_PASSWORD_NEEDED') {
      return { ok: false, needs2FA: true };
    }
    throw err;
  }
}

export async function signInWith2FAPassword(client, apiId, apiHash, password) {
  await client.signInWithPassword(
    { apiId: Number(apiId), apiHash },
    {
      password: async () => password,
      onError: (err) => {
        throw err;
      },
    }
  );
  const sessionStr = client.session.save();
  saveStoredSession(sessionStr);
  return sessionStr;
}

export async function fetchMe(client) {
  const me = await client.getMe();
  return {
    id: me.id?.toString() || '',
    firstName: me.firstName || 'Telegram',
    lastName: me.lastName || 'User',
    username: me.username ? `@${me.username}` : '',
    phone: me.phone ? `+${me.phone}` : '',
  };
}

export async function fetchRealDialogs(client) {
  const dialogs = await client.getDialogs({ limit: 50 });
  return dialogs.map((d) => {
    const idStr = d.id?.toString() || String(Math.random());
    const entity = d.entity;
    const isBot = Boolean(entity?.bot);
    const type = isBot
      ? 'bot'
      : d.isChannel
      ? 'channel'
      : d.isGroup
      ? 'group'
      : 'personal';
    const name = d.title || d.name || 'Unnamed Chat';
    const isOnline = entity?.status?.className === 'UserStatusOnline';
    const lastMsg = d.message;
    const lastText = lastMsg?.message || (lastMsg?.media ? '[Media]' : '');

    return {
      id: idStr,
      entity,
      type,
      name,
      handle: entity?.username ? `@${entity.username}` : '',
      avatarText: getInitials(name),
      avatarColor: pickColor(idStr),
      online: isOnline,
      lastSeen: isOnline
        ? 'online'
        : type === 'channel'
        ? 'Channel'
        : type === 'group'
        ? 'Group'
        : type === 'bot'
        ? 'bot'
        : 'last seen recently',
      pinned: Boolean(d.pinned),
      muted: false,
      archived: Boolean(d.archived),
      unreadCount: d.unreadCount || 0,
      lastMessagePreview: lastText,
      lastMessageTime: formatMsgTime(lastMsg?.date),
      messages: [],
      loaded: false,
    };
  });
}

export function mapTelegramMessage(m, fallbackName = 'Contact') {
  const isMe = Boolean(m.out);
  let type = 'text';
  let fileName = null;
  let fileSize = null;

  if (m.fwdFrom) {
    type = 'forwarded';
  } else if (m.replyTo) {
    type = 'reply';
  } else if (m.media?.document) {
    const doc = m.media.document;
    const isVoice = doc.attributes?.some((a) => a.voice);
    if (isVoice) {
      type = 'voice';
    } else {
      type = 'file';
      const nameAttr = doc.attributes?.find((a) => a.fileName);
      fileName = nameAttr?.fileName || 'Document';
      fileSize = doc.size ? `${(Number(doc.size) / (1024 * 1024)).toFixed(2)} MB` : '';
    }
  }

  return {
    id: String(m.id),
    rawId: m.id,
    sender: isMe ? 'me' : 'them',
    senderName: isMe ? 'You' : fallbackName,
    type,
    text: m.message || (m.media && !fileName ? '[Media attachment]' : ''),
    fileName,
    fileSize,
    forwardedFrom: m.fwdFrom?.fromName || (m.fwdFrom ? 'Forwarded' : undefined),
    replyToId: m.replyTo?.replyToMsgId ? String(m.replyTo.replyToMsgId) : undefined,
    time: formatMsgTime(m.date),
    status: 'read',
    edited: Boolean(m.editDate),
    reactions: {},
  };
}

export async function fetchDialogMessages(client, entity, fallbackName) {
  const msgs = await client.getMessages(entity, { limit: 40 });
  return msgs
    .slice()
    .reverse()
    .map((m) => mapTelegramMessage(m, fallbackName));
}

export async function sendRealMessage(client, entity, text, replyToMsgId) {
  const sent = await client.sendMessage(entity, {
    message: text,
    replyTo: replyToMsgId ? Number(replyToMsgId) : undefined,
  });
  return mapTelegramMessage(sent, 'You');
}

export async function editRealMessage(client, entity, msgId, text) {
  await client.editMessage(entity, {
    message: Number(msgId),
    text,
  });
}

export async function deleteRealMessage(client, entity, msgId) {
  await client.deleteMessages(entity, [Number(msgId)], { revoke: true });
}

export function subscribeNewMessages(client, onMessage) {
  const handler = (event) => {
    if (event?.message) {
      onMessage(event.message);
    }
  };
  const eventBuilder = new NewMessage({});
  client.addEventHandler(handler, eventBuilder);
  return () => {
    try {
      client.removeEventHandler(handler, eventBuilder);
    } catch {
      // ignore cleanup errors
    }
  };
}

export async function logoutTelegram(client) {
  try {
    if (client) {
      await client.invoke(new Api.auth.LogOut());
    }
  } catch {
    // ignore network errors on logout
  }
  clearStoredSession();
}
