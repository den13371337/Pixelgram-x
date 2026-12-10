import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { NewMessage } from 'telegram/events';
import { CustomFile } from 'telegram/client/uploads';
import {
  Search, Send, ArrowLeft, CheckCheck, Trash2, Edit3, Reply, X, Palette,
  Image as ImageIcon, MessageCircle, Sparkles, Upload, FileText, ChevronDown,
  Lock, LogOut, Loader2, Smile, Paperclip, Mic, Video, Play, Pause,
  Download, Pin, Copy, RefreshCw, Square, Camera
} from 'lucide-react';

// ============================================================================
// 1. TELEGRAM API CREDENTIALS & LOCAL STORAGE
// ============================================================================

const DEFAULT_API_ID = import.meta.env?.VITE_TELEGRAM_API_ID || '33290153';
const DEFAULT_API_HASH = import.meta.env?.VITE_TELEGRAM_API_HASH || '7cd70b1a3dc24351868d952a8b83cfa6';
const SESSION_KEY = 'pixelgram_tg_session';
const PREFS_KEY = 'pixelgram_ui_prefs';

function getStoredSession() {
  try { return localStorage.getItem(SESSION_KEY) || ''; } catch { return ''; }
}
function saveStoredSession(str) {
  try { localStorage.setItem(SESSION_KEY, str || ''); } catch {}
}
function clearStoredSession() {
  try { localStorage.removeItem(SESSION_KEY); } catch {}
}
function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch { return {}; }
}
function savePrefs(prefs) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
}

const AVATAR_COLORS = ['#1A73E8', '#386A20', '#6750A4', '#9C4128', '#006874', '#8C5000'];
function pickColor(idStr) {
  let hash = 0;
  for (let i = 0; i < idStr.length; i++) hash = idStr.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}
function getInitials(name) {
  return (name || 'TG').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 2) || 'TG';
}
function formatMsgTime(unixSeconds) {
  if (!unixSeconds) return '';
  return new Date(unixSeconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}
function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function getMsgPreviewLabel(m) {
  if (!m) return '';
  if (m.message) return m.message;
  const doc = m.media?.document;
  if (m.photo || m.media?.className === 'MessageMediaPhoto') return '🖼️ Photo';
  if (doc) {
    const attrs = doc.attributes || [];
    if (attrs.some((a) => a.className === 'DocumentAttributeSticker') || m.sticker || doc.mimeType === 'image/webp') {
      const st = attrs.find((a) => a.className === 'DocumentAttributeSticker');
      return `${st?.alt || '✨'} Sticker`;
    }
    const vid = attrs.find((a) => a.className === 'DocumentAttributeVideo');
    if (vid?.roundMessage) return '🎥 Video message';
    if (vid) return '🎬 Video';
    const aud = attrs.find((a) => a.className === 'DocumentAttributeAudio');
    if (aud?.voice) return '🎤 Voice message';
    if (aud) return '🎵 Audio';
    const fn = attrs.find((a) => a.fileName)?.fileName;
    return fn ? `📎 ${fn}` : '📎 File';
  }
  return m.media ? '[Media]' : '';
}

function mapTelegramMessage(m, fallbackName = 'Contact') {
  const isMe = Boolean(m.out);
  let type = 'text';
  let fileName = null;
  let fileSize = null;
  let fileBytes = 0;
  let stickerEmoji = null;
  let duration = 0;
  let mediaMime = 'image/jpeg';

  const hasPhoto = Boolean(m.photo || m.media?.className === 'MessageMediaPhoto');
  const doc = m.media?.document;
  const attrs = doc?.attributes || [];
  const stickerAttr = attrs.find((a) => a.className === 'DocumentAttributeSticker');
  const videoAttr = attrs.find((a) => a.className === 'DocumentAttributeVideo');
  const audioAttr = attrs.find((a) => a.className === 'DocumentAttributeAudio');
  const nameAttr = attrs.find((a) => a.className === 'DocumentAttributeFilename' || a.fileName);

  const isSticker = Boolean(
    stickerAttr ||
    m.sticker ||
    doc?.mimeType === 'image/webp' ||
    (nameAttr?.fileName && /sticker\.webp$/i.test(nameAttr.fileName))
  );

  if (hasPhoto) {
    type = 'photo';
    mediaMime = 'image/jpeg';
  } else if (isSticker) {
    type = 'sticker';
    stickerEmoji = stickerAttr?.alt || '✨';
    mediaMime = doc?.mimeType || 'image/webp';
  } else if (videoAttr?.roundMessage) {
    type = 'video_note';
    duration = videoAttr.duration || 0;
    mediaMime = doc?.mimeType || 'video/mp4';
    fileBytes = Number(doc?.size || 0);
  } else if (audioAttr?.voice) {
    type = 'voice';
    duration = audioAttr.duration || 0;
    mediaMime = doc?.mimeType || 'audio/ogg';
    fileBytes = Number(doc?.size || 0);
  } else if (videoAttr) {
    type = 'video';
    duration = videoAttr.duration || 0;
    mediaMime = doc?.mimeType || 'video/mp4';
    fileName = nameAttr?.fileName || 'video.mp4';
    fileBytes = Number(doc?.size || 0);
    fileSize = formatBytes(fileBytes);
  } else if (audioAttr) {
    type = 'audio';
    duration = audioAttr.duration || 0;
    mediaMime = doc?.mimeType || 'audio/mpeg';
    fileName = nameAttr?.fileName || audioAttr.title || 'Audio';
    fileBytes = Number(doc?.size || 0);
    fileSize = formatBytes(fileBytes);
  } else if (doc) {
    type = 'file';
    mediaMime = doc?.mimeType || 'application/octet-stream';
    fileName = nameAttr?.fileName || 'Document';
    fileBytes = Number(doc?.size || 0);
    fileSize = formatBytes(fileBytes);
  }

  return {
    id: String(m.id),
    rawId: m.id,
    rawMsg: m,
    sender: isMe ? 'me' : 'them',
    senderName: isMe ? 'You' : fallbackName,
    type,
    text: m.message || '',
    fileName,
    fileSize,
    fileBytes,
    stickerEmoji,
    duration,
    mediaMime,
    mediaUrl: null,
    forwardedFrom: m.fwdFrom ? (m.fwdFrom.fromName || 'Forwarded message') : null,
    replyToId: m.replyTo?.replyToMsgId ? String(m.replyTo.replyToMsgId) : null,
    time: formatMsgTime(m.date),
    edited: Boolean(m.editDate),
  };
}

// ============================================================================
// 2. MATERIAL YOU (MD3) DYNAMIC COLOR ENGINE
// ============================================================================

function hexToHsl(hex) {
  let clean = hex.replace('#', '');
  if (clean.length === 3) clean = clean.split('').map((c) => c + c).join('');
  const r = parseInt(clean.substring(0, 2), 16) / 255;
  const g = parseInt(clean.substring(2, 4), 16) / 255;
  const b = parseInt(clean.substring(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    const l = (max + min) / 2;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return { h: Math.round(h * 360), s: Math.round(s * 100) };
}

function hsl(h, s, l) {
  return `hsl(${((h % 360) + 360) % 360}, ${Math.max(0, Math.min(100, s))}%, ${Math.max(0, Math.min(100, l))}%)`;
}

function generateMaterialYouPalette(seedHex, mode) {
  const { h, s } = hexToHsl(seedHex || '#1A73E8');
  const sat = Math.max(35, Math.min(82, s));
  const neuSat = Math.min(16, Math.max(6, Math.round(s * 0.2)));
  if (mode === 'light') {
    return {
      primary: hsl(h, sat, 40), onPrimary: '#FFFFFF',
      primaryContainer: hsl(h, Math.min(90, sat + 8), 90), onPrimaryContainer: hsl(h, sat, 14),
      secondaryContainer: hsl(h, Math.max(22, Math.round(sat * 0.5)), 90), onSecondaryContainer: hsl(h, Math.max(20, Math.round(sat * 0.45)), 16),
      surface: hsl(h, neuSat, 98), surfaceContainerLow: hsl(h, neuSat, 96),
      surfaceContainer: hsl(h, neuSat, 94), surfaceContainerHigh: hsl(h, neuSat, 91),
      surfaceContainerHighest: hsl(h, neuSat, 88), onSurface: hsl(h, 12, 11),
      onSurfaceVariant: hsl(h, 10, 32), outline: hsl(h, 10, 50), outlineVariant: hsl(h, 12, 82),
      bubbleIncoming: '#FFFFFF', bubbleIncomingText: hsl(h, 12, 12),
      bubbleOutgoingStart: hsl(h, sat, 43), bubbleOutgoingEnd: hsl(h, Math.min(90, sat + 10), 36),
      bubbleOutgoingSolid: hsl(h, sat, 41), bubbleOutgoingText: '#FFFFFF',
      error: '#B3261E', errorContainer: '#F9DEDC', onErrorContainer: '#410E0B',
    };
  }
  const isAmoled = mode === 'amoled';
  return {
    primary: hsl(h, Math.min(90, sat + 6), 76), onPrimary: hsl(h, sat, 16),
    primaryContainer: hsl(h, Math.max(28, sat - 6), 28), onPrimaryContainer: hsl(h, 90, 91),
    secondaryContainer: hsl(h, Math.max(18, Math.round(sat * 0.35)), isAmoled ? 18 : 26), onSecondaryContainer: hsl(h, Math.max(25, Math.round(sat * 0.5)), 90),
    surface: isAmoled ? '#000000' : hsl(h, neuSat, 8), surfaceContainerLow: isAmoled ? '#0B0C0F' : hsl(h, neuSat, 11),
    surfaceContainer: isAmoled ? '#121318' : hsl(h, neuSat, 14), surfaceContainerHigh: isAmoled ? '#1A1C22' : hsl(h, neuSat, 18),
    surfaceContainerHighest: isAmoled ? '#23262E' : hsl(h, neuSat, 22), onSurface: hsl(h, 10, 92),
    onSurfaceVariant: hsl(h, 10, 72), outline: hsl(h, 10, 56), outlineVariant: hsl(h, 12, isAmoled ? 22 : 28),
    bubbleIncoming: isAmoled ? '#16181E' : hsl(h, neuSat, 17), bubbleIncomingText: hsl(h, 10, 92),
    bubbleOutgoingStart: hsl(h, sat, 36), bubbleOutgoingEnd: hsl(h, Math.min(90, sat + 8), 28),
    bubbleOutgoingSolid: hsl(h, sat, 32), bubbleOutgoingText: hsl(h, 80, 95),
    error: '#F2B8B5', errorContainer: '#8C1D18', onErrorContainer: '#F9DEDC',
  };
}

const PIXEL_THEMES = [
  { id: 'pixel-blue', name: 'Pixel Blue', seed: '#1A73E8', accent: '#D2E3FC' },
  { id: 'sage-green', name: 'Sage Green', seed: '#386A20', accent: '#B8F397' },
  { id: 'lavender', name: 'Material Lavender', seed: '#6750A4', accent: '#EADDFF' },
  { id: 'terracotta', name: 'Terracotta', seed: '#9C4128', accent: '#FFDAD1' },
  { id: 'ocean-teal', name: 'Ocean Teal', seed: '#006874', accent: '#97F0FF' },
  { id: 'amber-gold', name: 'Amber Gold', seed: '#8C5000', accent: '#FFDCBE' },
];

const BUILTIN_WALLPAPERS = [
  { id: 'none', name: 'Tonal Surface', type: 'solid' },
  { id: 'monet-aurora', name: 'Monet Aurora', type: 'gradient', css: 'radial-gradient(circle at 18% 22%, rgba(103,80,164,0.34), transparent 55%), radial-gradient(circle at 84% 78%, rgba(26,115,232,0.28), transparent 55%)' },
  { id: 'terracotta-dunes', name: 'Terracotta Dunes', type: 'gradient', css: 'radial-gradient(circle at 75% 20%, rgba(156,65,40,0.30), transparent 52%), radial-gradient(circle at 20% 80%, rgba(140,80,0,0.24), transparent 55%)' },
  { id: 'pixel-ocean', name: 'Teal Horizon', type: 'gradient', css: 'radial-gradient(circle at 25% 30%, rgba(0,104,116,0.30), transparent 52%), radial-gradient(circle at 80% 75%, rgba(26,115,232,0.24), transparent 58%)' },
];

const COUNTRIES = [
  { code: 'UA', name: 'Ukraine', dial: '+380', flag: '🇺🇦' },
  { code: 'US', name: 'United States', dial: '+1', flag: '🇺🇸' },
  { code: 'GB', name: 'United Kingdom', dial: '+44', flag: '🇬🇧' },
  { code: 'DE', name: 'Germany', dial: '+49', flag: '🇩🇪' },
  { code: 'PL', name: 'Poland', dial: '+48', flag: '🇵🇱' },
  { code: 'FR', name: 'France', dial: '+33', flag: '🇫🇷' },
  { code: 'JP', name: 'Japan', dial: '+81', flag: '🇯🇵' },
];

const QUICK_EMOJIS = ['😂', '❤️', '🔥', '👍', '😭', '😍', '🙏', '🥳', '😎', '🤯', '🤝', '⚡', '✨', '👀', '💯', '🚀'];
const WAVE_BARS = [28, 52, 74, 42, 88, 65, 34, 92, 58, 44, 78, 96, 62, 38, 70, 84, 48, 66, 36, 54, 76, 42, 30, 58];

// ============================================================================
// 3. TELEGRAM X MEDIA PLAYERS (VOICE & VIDEO NOTE)
// ============================================================================

function VoicePlayer({ src, duration, isMe, palette }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDur, setTotalDur] = useState(duration || 0);
  const [rate, setRate] = useState(1);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onTime = () => {
      setCurrentTime(a.currentTime);
      const d = a.duration && isFinite(a.duration) ? a.duration : totalDur;
      if (d > 0) setProgress((a.currentTime / d) * 100);
    };
    const onMeta = () => {
      if (a.duration && isFinite(a.duration)) setTotalDur(a.duration);
    };
    const onEnd = () => { setPlaying(false); setProgress(0); setCurrentTime(0); };
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('loadedmetadata', onMeta);
    a.addEventListener('ended', onEnd);
    return () => {
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('loadedmetadata', onMeta);
      a.removeEventListener('ended', onEnd);
    };
  }, [totalDur]);

  const togglePlay = (e) => {
    e.stopPropagation();
    const a = audioRef.current;
    if (!a || !src) return;
    if (playing) {
      a.pause();
      setPlaying(false);
    } else {
      a.playbackRate = rate;
      a.play().then(() => setPlaying(true)).catch(() => {});
    }
  };

  const cycleRate = (e) => {
    e.stopPropagation();
    const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  const seek = (e, idx) => {
    e.stopPropagation();
    const a = audioRef.current;
    if (!a || !totalDur) return;
    a.currentTime = ((idx + 0.5) / WAVE_BARS.length) * totalDur;
  };

  const accentBg = isMe ? 'rgba(255,255,255,0.22)' : palette.primary;
  const accentFg = '#FFFFFF';
  const activeBar = isMe ? '#FFFFFF' : palette.primary;
  const idleBar = isMe ? 'rgba(255,255,255,0.38)' : palette.outlineVariant;

  return (
    <div className="flex items-center gap-2.5 min-w-[215px] py-0.5">
      {src && <audio ref={audioRef} src={src} preload="metadata" />}
      <button
        onClick={togglePlay}
        disabled={!src}
        className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 disabled:opacity-50"
        style={{ backgroundColor: accentBg, color: accentFg }}
      >
        {!src ? <Loader2 className="w-4 h-4 animate-spin" /> : playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
      </button>
      <div className="flex-1 flex flex-col gap-1">
        <div className="flex items-end gap-[2.5px] h-7 cursor-pointer">
          {WAVE_BARS.map((h, i) => {
            const pct = ((i + 1) / WAVE_BARS.length) * 100;
            const filled = pct <= progress;
            return (
              <div
                key={i}
                onClick={(e) => seek(e, i)}
                className="w-[3px] rounded-full transition-colors"
                style={{
                  height: `${Math.max(18, h)}%`,
                  backgroundColor: filled ? activeBar : idleBar,
                }}
              />
            );
          })}
        </div>
        <div className="flex items-center justify-between text-[10px] opacity-80 font-medium">
          <span>{playing ? formatDuration(currentTime) : formatDuration(totalDur)}</span>
          <button
            onClick={cycleRate}
            className="px-1.5 py-0.5 rounded-full text-[9px] font-bold"
            style={{ backgroundColor: isMe ? 'rgba(255,255,255,0.18)' : palette.surfaceContainerHigh }}
          >
            {rate}x
          </button>
        </div>
      </div>
    </div>
  );
}

function VideoNotePlayer({ src, duration, palette }) {
  const videoRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [rem, setRem] = useState(duration || 0);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onTime = () => {
      const d = v.duration && isFinite(v.duration) ? v.duration : duration || 1;
      setProgress((v.currentTime / d) * 100);
      setRem(Math.max(0, d - v.currentTime));
    };
    const onEnd = () => { setPlaying(false); setProgress(0); setRem(duration || 0); };
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('ended', onEnd);
    return () => {
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('ended', onEnd);
    };
  }, [duration]);

  const togglePlay = (e) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v || !src) return;
    if (playing) {
      v.pause();
      setPlaying(false);
    } else {
      v.muted = false;
      v.play().then(() => setPlaying(true)).catch(() => {});
    }
  };

  const radius = 104;
  const circ = 2 * Math.PI * radius;
  const dashOffset = circ - (progress / 100) * circ;

  return (
    <div onClick={togglePlay} className="relative w-52 h-52 rounded-full cursor-pointer select-none shadow-lg">
      <svg className="absolute -inset-1 w-[216px] h-[216px] -rotate-90 pointer-events-none z-20" viewBox="0 0 216 216">
        <circle cx="108" cy="108" r={radius} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="3.5" />
        <circle
          cx="108" cy="108" r={radius} fill="none"
          stroke={palette.primary} strokeWidth="3.5" strokeLinecap="round"
          strokeDasharray={circ} strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 0.1s linear' }}
        />
      </svg>
      <div className="w-full h-full rounded-full overflow-hidden bg-black flex items-center justify-center relative">
        {src ? (
          <video ref={videoRef} src={src} playsInline preload="metadata" className="w-full h-full object-cover" />
        ) : (
          <Loader2 className="w-7 h-7 text-white animate-spin" />
        )}
        {!playing && src && (
          <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
            <div className="w-12 h-12 rounded-full bg-black/55 backdrop-blur-sm flex items-center justify-center text-white">
              <Play className="w-5 h-5 ml-0.5" />
            </div>
          </div>
        )}
        <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-black/60 text-white text-[10px] font-medium">
          {formatDuration(rem)}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 4. MAIN APPLICATION
// ============================================================================

export default function App() {
  const savedPrefs = useMemo(() => loadPrefs(), []);
  const clientRef = useRef(null);

  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isConnecting, setIsConnecting] = useState(Boolean(getStoredSession()));
  const [userProfile, setUserProfile] = useState(null);

  const [authStep, setAuthStep] = useState(1);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [selectedCountry, setSelectedCountry] = useState(COUNTRIES[0]);
  const [countrySearch, setCountrySearch] = useState('');
  const [showCountryDropdown, setShowCountryDropdown] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneCodeHash, setPhoneCodeHash] = useState('');
  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '']);
  const [twoFaPassword, setTwoFaPassword] = useState('');
  const otpRefs = useRef([]);

  const [themeMode, setThemeMode] = useState(savedPrefs.themeMode || 'dark');
  const [seedColor, setSeedColor] = useState(savedPrefs.seedColor || '#1A73E8');
  const [wallpaperId, setWallpaperId] = useState(savedPrefs.wallpaperId || 'monet-aurora');
  const [customWallpaperUrl, setCustomWallpaperUrl] = useState(null);
  const [wallpaperBlur, setWallpaperBlur] = useState(savedPrefs.wallpaperBlur || 0);
  const [bubbleRadius, setBubbleRadius] = useState(savedPrefs.bubbleRadius || 20);
  const [bubbleStyle, setBubbleStyle] = useState(savedPrefs.bubbleStyle || 'gradient');
  const [fontSize, setFontSize] = useState(savedPrefs.fontSize || 15);
  const [compactList, setCompactList] = useState(Boolean(savedPrefs.compactList));

  useEffect(() => {
    savePrefs({ themeMode, seedColor, wallpaperId, wallpaperBlur, bubbleRadius, bubbleStyle, fontSize, compactList });
  }, [themeMode, seedColor, wallpaperId, wallpaperBlur, bubbleRadius, bubbleStyle, fontSize, compactList]);

  const palette = useMemo(() => generateMaterialYouPalette(seedColor, themeMode), [seedColor, themeMode]);

  const [chats, setChats] = useState([]);
  const [activeChatId, setActiveChatId] = useState(null);
  const [loadingDialogs, setLoadingDialogs] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [mobileView, setMobileView] = useState('list');
  const [activeFolder, setActiveFolder] = useState('all');
  const [chatSearchQuery, setChatSearchQuery] = useState('');

  const [composerText, setComposerText] = useState('');
  const [replyingTo, setReplyingTo] = useState(null);
  const [editingMsg, setEditingMsg] = useState(null);
  const [showInChatSearch, setShowInChatSearch] = useState(false);
  const [inChatQuery, setInChatQuery] = useState('');
  const [showAppearanceModal, setShowAppearanceModal] = useState(false);
  const [appearanceTab, setAppearanceTab] = useState('theme');
  const [toastMsg, setToastMsg] = useState(null);
  const [activeReactionMsgId, setActiveReactionMsgId] = useState(null);
  const [mediaPreview, setMediaPreview] = useState(null);
  const [downloadingIds, setDownloadingIds] = useState({});

  // Stickers & Emoji Drawer
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [drawerTab, setDrawerTab] = useState('stickers');
  const [stickerPacks, setStickerPacks] = useState([]);
  const [activePackIdx, setActivePackIdx] = useState(0);
  const [loadingStickers, setLoadingStickers] = useState(false);
  const [sendingMedia, setSendingMedia] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);

  // Voice & Video Note Recording
  const [recordingMode, setRecordingMode] = useState(null); // null | 'voice' | 'video_note'
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [facingMode, setFacingMode] = useState('user');
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const recordChunksRef = useRef([]);
  const recordTimerRef = useRef(null);
  const recordDurationRef = useRef(0);
  const liveVideoPreviewRef = useRef(null);

  const messagesEndRef = useRef(null);
  const wallpaperInputRef = useRef(null);
  const photoInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const showToast = useCallback((msg) => setToastMsg(msg), []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3000);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const activeChat = useMemo(() => chats.find((c) => c.id === activeChatId) || null, [chats, activeChatId]);
  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [activeChatId, activeChat?.messages?.length]);

  // Download inline media (photo, sticker, voice, video_note, small video)
  const hydrateMediaForMessages = useCallback(async (client, chatId, msgs) => {
    const playableTypes = new Set(['photo', 'sticker', 'voice', 'video_note', 'video', 'audio']);
    const mediaMsgs = msgs.filter((m) => playableTypes.has(m.type) && !m.mediaUrl && m.rawMsg);
    for (const m of mediaMsgs) {
      if (m.mediaMime === 'application/x-tgsticker') continue;
      if ((m.type === 'video' || m.type === 'audio') && m.fileBytes > 16 * 1024 * 1024) continue;
      try {
        const buf = await client.downloadMedia(m.rawMsg, {});
        if (!buf) continue;
        const url = URL.createObjectURL(new Blob([buf], { type: m.mediaMime }));
        setChats((prev) =>
          prev.map((c) =>
            c.id === chatId
              ? { ...c, messages: c.messages.map((x) => (x.id === m.id ? { ...x, mediaUrl: url } : x)) }
              : c
          )
        );
      } catch {}
    }
  }, []);

  const handleDownloadFile = async (msg) => {
    if (!clientRef.current || !msg.rawMsg) return;
    setDownloadingIds((p) => ({ ...p, [msg.id]: true }));
    try {
      let url = msg.mediaUrl;
      if (!url) {
        const buf = await clientRef.current.downloadMedia(msg.rawMsg, {});
        if (!buf) throw new Error('Empty file');
        url = URL.createObjectURL(new Blob([buf], { type: msg.mediaMime || 'application/octet-stream' }));
        setChats((prev) =>
          prev.map((c) => c.id === activeChatId ? { ...c, messages: c.messages.map((x) => (x.id === msg.id ? { ...x, mediaUrl: url } : x)) } : c)
        );
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = msg.fileName || `pixelgram_${msg.id}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      showToast(err?.message || 'Download failed');
    } finally {
      setDownloadingIds((p) => ({ ...p, [msg.id]: false }));
    }
  };

  const hydrateSession = useCallback(async (client) => {
    setLoadingDialogs(true);
    try {
      const [me, dialogsRaw] = await Promise.all([
        client.getMe(),
        client.getDialogs({ limit: 50 }),
      ]);
      setUserProfile({
        id: me.id?.toString() || '',
        firstName: me.firstName || 'Telegram',
        lastName: me.lastName || '',
        phone: me.phone ? `+${me.phone}` : '',
      });
      const mapped = dialogsRaw.map((d) => {
        const idStr = d.id?.toString() || String(Math.random());
        const entity = d.entity;
        const type = entity?.bot ? 'bot' : d.isChannel ? 'channel' : d.isGroup ? 'group' : 'personal';
        const name = d.title || d.name || 'Unnamed Chat';
        const isOnline = entity?.status?.className === 'UserStatusOnline';
        const lastMsg = d.message;
        return {
          id: idStr, entity, type, name,
          avatarText: getInitials(name), avatarColor: pickColor(idStr),
          isOnline,
          lastSeen: isOnline ? 'online' : type === 'channel' ? 'Channel' : type === 'group' ? 'Group' : type === 'bot' ? 'bot' : 'last seen recently',
          pinned: Boolean(d.pinned), archived: Boolean(d.archived), unreadCount: d.unreadCount || 0,
          lastMessagePreview: getMsgPreviewLabel(lastMsg),
          lastMessageTime: formatMsgTime(lastMsg?.date),
          messages: [], loaded: false,
        };
      });
      setChats(mapped);
      if (mapped.length > 0) setActiveChatId(mapped[0].id);
      setIsLoggedIn(true);
    } catch (err) {
      showToast(err?.message || 'Failed to load Telegram dialogs');
    } finally {
      setLoadingDialogs(false);
    }
  }, [showToast]);

  useEffect(() => {
    const saved = getStoredSession();
    if (!saved) { setIsConnecting(false); return; }
    let cancelled = false;
    (async () => {
      try {
        const client = new TelegramClient(new StringSession(saved), Number(DEFAULT_API_ID), DEFAULT_API_HASH, { connectionRetries: 5 });
        await client.connect();
        if (cancelled) return;
        clientRef.current = client;
        if (await client.isUserAuthorized()) await hydrateSession(client);
      } catch (err) {
        if (!cancelled) setAuthError(err?.message || 'Session expired. Please sign in again.');
      } finally {
        if (!cancelled) setIsConnecting(false);
      }
    })();
    return () => { cancelled = true; };
  }, [hydrateSession]);

  useEffect(() => {
    const client = clientRef.current;
    if (!client || !isLoggedIn) return;
    const handler = (event) => {
      const rawMsg = event?.message;
      if (!rawMsg) return;
      const chatId = rawMsg.chatId?.toString() || rawMsg.peerId?.userId?.toString();
      if (!chatId) return;
      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId) return c;
          const mapped = mapTelegramMessage(rawMsg, c.name);
          if (c.messages.some((m) => m.id === mapped.id)) return c;
          if (['photo', 'sticker', 'voice', 'video_note', 'video', 'audio'].includes(mapped.type)) {
            hydrateMediaForMessages(client, chatId, [mapped]);
          }
          return {
            ...c,
            lastMessagePreview: getMsgPreviewLabel(rawMsg),
            lastMessageTime: mapped.time,
            unreadCount: c.id === activeChatId ? 0 : c.unreadCount + 1,
            messages: [...c.messages, mapped],
          };
        })
      );
    };
    const ev = new NewMessage({});
    client.addEventHandler(handler, ev);
    return () => { try { client.removeEventHandler(handler, ev); } catch {} };
  }, [isLoggedIn, activeChatId, hydrateMediaForMessages]);

  const selectChat = async (chatId) => {
    setActiveChatId(chatId); setMobileView('chat'); setShowInChatSearch(false); setInChatQuery('');
    setReplyingTo(null); setEditingMsg(null); setShowStickerPicker(false); setShowAttachMenu(false);
    setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, unreadCount: 0 } : c)));
    const target = chats.find((c) => c.id === chatId);
    if (target && !target.loaded && clientRef.current) {
      setLoadingMessages(true);
      try {
        const rawMsgs = await clientRef.current.getMessages(target.entity, { limit: 35 });
        const msgs = rawMsgs.slice().reverse().map((m) => mapTelegramMessage(m, target.name));
        setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, messages: msgs, loaded: true } : c)));
        hydrateMediaForMessages(clientRef.current, chatId, msgs);
      } catch (err) {
        showToast(err?.message || 'Could not fetch messages');
      } finally {
        setLoadingMessages(false);
      }
    }
  };

  // Stickers Loader (up to 5 packs)
  const toggleStickerPicker = async () => {
    const next = !showStickerPicker;
    setShowStickerPicker(next);
    setShowAttachMenu(false);
    if (!next || stickerPacks.length > 0 || !clientRef.current) return;
    setLoadingStickers(true);
    try {
      const all = await clientRef.current.invoke(new Api.messages.GetAllStickers({ hash: BigInt(0) }));
      const sets = (all.sets || []).slice(0, 5);
      const packs = [];
      for (const s of sets) {
        const fullSet = await clientRef.current.invoke(
          new Api.messages.GetStickerSet({
            stickerset: new Api.InputStickerSetID({ id: s.id, accessHash: s.accessHash }),
            hash: 0,
          })
        );
        const items = [];
        for (const doc of (fullSet.documents || []).slice(0, 12)) {
          if (doc.mimeType === 'application/x-tgsticker') continue;
          try {
            const buf = await clientRef.current.downloadMedia(doc, {});
            if (buf) {
              const url = URL.createObjectURL(new Blob([buf], { type: doc.mimeType || 'image/webp' }));
              const attr = doc.attributes?.find((a) => a.className === 'DocumentAttributeSticker');
              items.push({ id: doc.id?.toString(), doc, url, mime: doc.mimeType, emoji: attr?.alt || '✨' });
            }
          } catch {}
        }
        if (items.length > 0) packs.push({ id: s.id?.toString(), title: s.title, items });
      }
      setStickerPacks(packs);
    } catch {
      showToast('Could not load stickers');
    } finally {
      setLoadingStickers(false);
    }
  };

  const handleSendSticker = async (item) => {
    if (!activeChat || !clientRef.current || sendingMedia) return;
    setShowStickerPicker(false);
    setSendingMedia(true);
    try {
      const sent = await clientRef.current.sendFile(activeChat.entity, { file: item.doc });
      const mapped = mapTelegramMessage(sent, 'You');
      mapped.mediaUrl = item.url;
      setChats((prev) =>
        prev.map((c) => c.id === activeChat.id ? { ...c, lastMessagePreview: `${item.emoji} Sticker`, lastMessageTime: mapped.time, messages: [...c.messages, mapped] } : c)
      );
    } catch (err) { showToast(err?.message || 'Failed to send sticker'); }
    finally { setSendingMedia(false); }
  };

  // Send Photo / Video / Document File
  const handleSendFileInput = async (e, forceDocument = false) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setShowAttachMenu(false);
    if (!file || !activeChat || !clientRef.current) return;
    setSendingMedia(true);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const custom = new CustomFile(file.name, file.size, '', buf);
      const sent = await clientRef.current.sendFile(activeChat.entity, {
        file: custom,
        forceDocument,
        caption: composerText.trim() || undefined,
      });
      setComposerText('');
      const mapped = mapTelegramMessage(sent, 'You');
      if (['photo', 'video', 'audio'].includes(mapped.type)) {
        mapped.mediaUrl = URL.createObjectURL(file);
      }
      setChats((prev) =>
        prev.map((c) => c.id === activeChat.id ? { ...c, lastMessagePreview: getMsgPreviewLabel(sent), lastMessageTime: mapped.time, messages: [...c.messages, mapped] } : c)
      );
    } catch (err) {
      showToast(err?.message || 'Failed to send file');
    } finally {
      setSendingMedia(false);
    }
  };

  // Voice & Video Note Recording
  const stopStream = () => {
    clearInterval(recordTimerRef.current);
    try { mediaStreamRef.current?.getTracks().forEach((t) => t.stop()); } catch {}
    mediaStreamRef.current = null;
    mediaRecorderRef.current = null;
  };

  const startRecording = async (mode, camFacing = facingMode) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Media recording is not supported in this browser');
      return;
    }
    setShowAttachMenu(false);
    setShowStickerPicker(false);
    try {
      const constraints = mode === 'video_note'
        ? { video: { facingMode: camFacing, width: { ideal: 480 }, height: { ideal: 480 } }, audio: true }
        : { audio: true };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      mediaStreamRef.current = stream;
      recordChunksRef.current = [];
      recordDurationRef.current = 0;
      setRecordSeconds(0);
      setRecordingMode(mode);

      const candidates = mode === 'video_note'
        ? ['video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm']
        : ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'];
      const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorder.ondataavailable = (ev) => { if (ev.data?.size > 0) recordChunksRef.current.push(ev.data); };
      recorder.start(250);
      mediaRecorderRef.current = recorder;

      recordTimerRef.current = setInterval(() => {
        recordDurationRef.current += 1;
        setRecordSeconds(recordDurationRef.current);
      }, 1000);
    } catch (err) {
      stopStream();
      setRecordingMode(null);
      showToast(err?.message || 'Microphone / Camera permission denied');
    }
  };

  useEffect(() => {
    if (recordingMode === 'video_note' && liveVideoPreviewRef.current && mediaStreamRef.current) {
      liveVideoPreviewRef.current.srcObject = mediaStreamRef.current;
    }
  }, [recordingMode]);

  const cancelRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    stopStream();
    setRecordingMode(null);
    setRecordSeconds(0);
  };

  const flipRecordingCamera = async () => {
    const next = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(next);
    cancelRecording();
    await startRecording('video_note', next);
  };

  const finishAndSendRecording = () => {
    const recorder = mediaRecorderRef.current;
    const mode = recordingMode;
    const dur = Math.max(1, recordDurationRef.current);
    if (!recorder || !activeChat || !clientRef.current) return;

    setSendingMedia(true);
    recorder.onstop = async () => {
      try {
        const mime = recorder.mimeType || (mode === 'video_note' ? 'video/mp4' : 'audio/ogg');
        const ext = mime.includes('mp4') ? 'mp4' : mime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(recordChunksRef.current, { type: mime });
        const buf = new Uint8Array(await blob.arrayBuffer());
        const fileName = mode === 'video_note' ? `round_${Date.now()}.${ext}` : `voice_${Date.now()}.${ext}`;
        const custom = new CustomFile(fileName, buf.byteLength, '', buf);

        const opts = mode === 'video_note'
          ? {
              file: custom,
              videoNote: true,
              attributes: [new Api.DocumentAttributeVideo({ duration: dur, w: 480, h: 480, roundMessage: true, supportsStreaming: true })],
            }
          : {
              file: custom,
              voiceNote: true,
              attributes: [new Api.DocumentAttributeAudio({ duration: dur, voice: true })],
            };

        const sent = await clientRef.current.sendFile(activeChat.entity, opts);
        const mapped = mapTelegramMessage(sent, 'You');
        mapped.mediaUrl = URL.createObjectURL(blob);
        mapped.duration = dur;
        setChats((prev) =>
          prev.map((c) => c.id === activeChat.id ? { ...c, lastMessagePreview: getMsgPreviewLabel(sent), lastMessageTime: mapped.time, messages: [...c.messages, mapped] } : c)
        );
      } catch (err) {
        showToast(err?.message || 'Failed to send recording');
      } finally {
        stopStream();
        setRecordingMode(null);
        setRecordSeconds(0);
        setSendingMedia(false);
      }
    };
    recorder.stop();
  };

  // Auth Handlers
  const handleSendTelegramCode = async () => {
    const cleanPhone = `${selectedCountry.dial}${phoneInput.replace(/[^\d]/g, '')}`;
    if (cleanPhone.length < 8) { setAuthError('Enter a valid phone number.'); return; }
    setAuthBusy(true); setAuthError('');
    try {
      let client = clientRef.current;
      if (!client) {
        client = new TelegramClient(new StringSession(''), Number(DEFAULT_API_ID), DEFAULT_API_HASH, { connectionRetries: 5 });
        await client.connect();
        clientRef.current = client;
      }
      const res = await client.sendCode({ apiId: Number(DEFAULT_API_ID), apiHash: DEFAULT_API_HASH }, cleanPhone);
      setPhoneCodeHash(res.phoneCodeHash);
      setOtpDigits(['', '', '', '', '']);
      setAuthStep(2);
    } catch (err) {
      setAuthError(err?.errorMessage || err?.message || 'Failed to send Telegram code');
    } finally { setAuthBusy(false); }
  };

  const handleVerifyTelegramCode = async () => {
    const code = otpDigits.join('');
    if (code.length < 5) { setAuthError('Enter the 5-digit code from your Telegram app.'); return; }
    const cleanPhone = `${selectedCountry.dial}${phoneInput.replace(/[^\d]/g, '')}`;
    setAuthBusy(true); setAuthError('');
    try {
      await clientRef.current.invoke(new Api.auth.SignIn({ phoneNumber: cleanPhone, phoneCodeHash, phoneCode: code }));
      saveStoredSession(clientRef.current.session.save());
      await hydrateSession(clientRef.current);
    } catch (err) {
      if (err?.errorMessage === 'SESSION_PASSWORD_NEEDED') { setAuthStep(3); }
      else { setAuthError(err?.errorMessage || err?.message || 'Invalid verification code'); }
    } finally { setAuthBusy(false); }
  };

  const handleVerify2FA = async () => {
    if (!twoFaPassword) { setAuthError('Enter your 2FA cloud password.'); return; }
    setAuthBusy(true); setAuthError('');
    try {
      await clientRef.current.signInWithPassword(
        { apiId: Number(DEFAULT_API_ID), apiHash: DEFAULT_API_HASH },
        { password: async () => twoFaPassword, onError: (e) => { throw e; } }
      );
      saveStoredSession(clientRef.current.session.save());
      await hydrateSession(clientRef.current);
      setTwoFaPassword('');
    } catch (err) {
      setAuthError(err?.errorMessage || err?.message || 'Incorrect 2FA password');
    } finally { setAuthBusy(false); }
  };

  const handleLogout = async () => {
    try { if (clientRef.current) await clientRef.current.invoke(new Api.auth.LogOut()); } catch {}
    clearStoredSession();
    clientRef.current = null;
    setIsLoggedIn(false); setUserProfile(null); setChats([]); setActiveChatId(null);
    setShowAppearanceModal(false); setAuthStep(1); setOtpDigits(['', '', '', '', '']); setTwoFaPassword('');
  };

  const handleSendMessage = async () => {
    const text = composerText.trim();
    if (!text || !activeChat || !clientRef.current) return;
    if (editingMsg) {
      try {
        await clientRef.current.editMessage(activeChat.entity, { message: Number(editingMsg.rawId), text });
        setChats((prev) => prev.map((c) => c.id === activeChat.id ? { ...c, messages: c.messages.map((m) => m.id === editingMsg.id ? { ...m, text, edited: true } : m) } : c));
        setEditingMsg(null); setComposerText('');
      } catch (err) { showToast(err?.message || 'Edit failed'); }
      return;
    }
    setComposerText('');
    const replyId = replyingTo?.rawId;
    setReplyingTo(null);
    try {
      const sent = await clientRef.current.sendMessage(activeChat.entity, { message: text, replyTo: replyId ? Number(replyId) : undefined });
      const sentMsg = mapTelegramMessage(sent, 'You');
      setChats((prev) => prev.map((c) => c.id === activeChat.id ? { ...c, lastMessagePreview: sentMsg.text, lastMessageTime: sentMsg.time, messages: c.messages.some((m) => m.id === sentMsg.id) ? c.messages : [...c.messages, sentMsg] } : c));
    } catch (err) { showToast(err?.message || 'Failed to send message'); }
  };

  const handleDeleteMessage = async (msg) => {
    if (!activeChat || !clientRef.current) return;
    try {
      await clientRef.current.deleteMessages(activeChat.entity, [Number(msg.rawId)], { revoke: true });
      setChats((prev) => prev.map((c) => c.id === activeChat.id ? { ...c, messages: c.messages.filter((m) => m.id !== msg.id) } : c));
      setActiveReactionMsgId(null);
    } catch (err) { showToast(err?.message || 'Delete failed'); }
  };

  const handleOtpChange = (index, val) => {
    const digit = val.replace(/\D/g, '').slice(-1);
    const next = [...otpDigits]; next[index] = digit; setOtpDigits(next); setAuthError('');
    if (digit && index < 4) otpRefs.current[index + 1]?.focus();
  };
  const handleOtpKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) otpRefs.current[index - 1]?.focus();
  };
  const handleOtpPaste = (e) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 5);
    if (pasted.length === 5) { setOtpDigits(pasted.split('')); otpRefs.current[4]?.focus(); }
  };

  const filteredChats = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    return chats
      .filter((c) => !c.archived)
      .filter((c) => {
        if (activeFolder === 'personal') return c.type === 'personal' || c.type === 'group';
        if (activeFolder === 'channels') return c.type === 'channel';
        if (activeFolder === 'bots') return c.type === 'bot';
        if (activeFolder === 'unread') return c.unreadCount > 0;
        return true;
      })
      .filter((c) => (!q ? true : c.name.toLowerCase().includes(q) || (c.lastMessagePreview || '').toLowerCase().includes(q)))
      .sort((a, b) => (a.pinned === b.pinned ? 0 : a.pinned ? -1 : 1));
  }, [chats, activeFolder, chatSearchQuery]);

  const activeWallpaper = useMemo(() => BUILTIN_WALLPAPERS.find((w) => w.id === wallpaperId) || BUILTIN_WALLPAPERS[0], [wallpaperId]);
  const wallpaperStyle = useMemo(() => {
    if (customWallpaperUrl) return { backgroundImage: `url(${customWallpaperUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' };
    if (activeWallpaper.type === 'gradient') return { backgroundImage: activeWallpaper.css };
    return { backgroundColor: palette.surfaceContainerLow };
  }, [customWallpaperUrl, activeWallpaper, palette.surfaceContainerLow]);

  if (isConnecting) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center gap-3" style={{ backgroundColor: palette.surface, color: palette.onSurface }}>
        <Loader2 className="w-8 h-8 animate-spin" style={{ color: palette.primary }} />
        <p className="text-sm font-medium">Connecting to Telegram...</p>
      </div>
    );
  }

  if (!isLoggedIn) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center p-4" style={{ backgroundColor: palette.surface, color: palette.onSurface }}>
        <div className="w-full max-w-md rounded-[28px] shadow-2xl p-6 sm:p-8 space-y-5 border" style={{ backgroundColor: palette.surfaceContainerLow, borderColor: palette.outlineVariant }}>
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-[16px] flex items-center justify-center shadow-sm" style={{ backgroundColor: palette.primary, color: palette.onPrimary }}>
              <MessageCircle className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-semibold text-lg leading-tight">PixelGram X</h1>
              <p className="text-xs" style={{ color: palette.onSurfaceVariant }}>Material You Telegram Client</p>
            </div>
          </div>

          {authStep === 1 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-semibold">Sign in to Telegram</h2>
                <p className="text-xs mt-1" style={{ color: palette.onSurfaceVariant }}>Your 5-digit login code will be sent directly to your official Telegram app.</p>
              </div>
              <div className="relative">
                <button onClick={() => setShowCountryDropdown(!showCountryDropdown)} className="w-full px-4 py-3 rounded-[18px] flex items-center justify-between border text-sm" style={{ backgroundColor: palette.surfaceContainer, borderColor: palette.outlineVariant }}>
                  <span className="flex items-center gap-2.5"><span className="text-lg">{selectedCountry.flag}</span><span className="font-medium">{selectedCountry.name}</span><span style={{ color: palette.onSurfaceVariant }}>({selectedCountry.dial})</span></span>
                  <ChevronDown className="w-4 h-4" />
                </button>
                {showCountryDropdown && (
                  <div className="absolute left-0 right-0 mt-1.5 rounded-[20px] shadow-xl border p-2 z-30 max-h-56 overflow-y-auto" style={{ backgroundColor: palette.surfaceContainerHighest, borderColor: palette.outlineVariant }}>
                    <input type="text" value={countrySearch} onChange={(e) => setCountrySearch(e.target.value)} placeholder="Search country..." className="w-full px-3 py-2 rounded-xl text-xs mb-1.5 outline-none" style={{ backgroundColor: palette.surfaceContainer }} />
                    {COUNTRIES.filter((c) => c.name.toLowerCase().includes(countrySearch.toLowerCase()) || c.dial.includes(countrySearch)).map((c) => (
                      <button key={c.code} onClick={() => { setSelectedCountry(c); setShowCountryDropdown(false); }} className="w-full px-3 py-2 rounded-xl flex items-center justify-between text-xs text-left">
                        <span>{c.flag} {c.name}</span><span className="font-mono opacity-75">{c.dial}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 px-4 py-3 rounded-[18px] border" style={{ backgroundColor: palette.surfaceContainer, borderColor: palette.outlineVariant }}>
                <span className="text-sm font-semibold" style={{ color: palette.primary }}>{selectedCountry.dial}</span>
                <input type="tel" value={phoneInput} onChange={(e) => setPhoneInput(e.target.value)} placeholder="Phone number" className="flex-1 bg-transparent outline-none text-sm" />
              </div>
              {authError && <p className="text-xs font-medium" style={{ color: palette.error }}>{authError}</p>}
              <button onClick={handleSendTelegramCode} disabled={authBusy} className="w-full py-3 rounded-full text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60" style={{ backgroundColor: palette.primary, color: palette.onPrimary }}>
                {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{authBusy ? 'Sending via MTProto...' : 'Send Code to Telegram'}</span>
              </button>
            </div>
          )}

          {authStep === 2 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-semibold">Check your Telegram app</h2>
                <p className="text-xs mt-1" style={{ color: palette.onSurfaceVariant }}>Enter the 5-digit code from your official Telegram chat.</p>
              </div>
              <div className="flex items-center justify-between gap-2" onPaste={handleOtpPaste}>
                {otpDigits.map((digit, idx) => (
                  <input key={idx} ref={(el) => (otpRefs.current[idx] = el)} type="text" inputMode="numeric" maxLength={1} value={digit} onChange={(e) => handleOtpChange(idx, e.target.value)} onKeyDown={(e) => handleOtpKeyDown(idx, e)} className="w-12 h-14 text-center text-xl font-bold rounded-[16px] border outline-none" style={{ backgroundColor: palette.surfaceContainer, borderColor: digit ? palette.primary : palette.outlineVariant }} />
                ))}
              </div>
              {authError && <p className="text-xs font-medium" style={{ color: palette.error }}>{authError}</p>}
              <div className="flex gap-2">
                <button onClick={() => { setAuthStep(1); setAuthError(''); }} className="px-5 py-3 rounded-full text-sm font-medium" style={{ backgroundColor: palette.surfaceContainer }}>Back</button>
                <button onClick={handleVerifyTelegramCode} disabled={authBusy} className="flex-1 py-3 rounded-full text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60" style={{ backgroundColor: palette.primary, color: palette.onPrimary }}>
                  {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Sign In</span>
                </button>
              </div>
            </div>
          )}

          {authStep === 3 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-semibold">Two-Step Verification</h2>
                <p className="text-xs mt-1" style={{ color: palette.onSurfaceVariant }}>Enter your Telegram 2FA cloud password.</p>
              </div>
              <div className="flex items-center gap-2.5 px-4 py-3 rounded-[18px] border" style={{ backgroundColor: palette.surfaceContainer, borderColor: palette.outlineVariant }}>
                <Lock className="w-4 h-4 opacity-70" />
                <input type="password" value={twoFaPassword} onChange={(e) => setTwoFaPassword(e.target.value)} placeholder="2FA password" className="flex-1 bg-transparent outline-none text-sm" />
              </div>
              {authError && <p className="text-xs font-medium" style={{ color: palette.error }}>{authError}</p>}
              <button onClick={handleVerify2FA} disabled={authBusy} className="w-full py-3 rounded-full text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60" style={{ backgroundColor: palette.primary, color: palette.onPrimary }}>
                {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Unlock Account</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-full overflow-hidden flex flex-col select-none" style={{ backgroundColor: palette.surface, color: palette.onSurface }}>
      <div className="flex-1 flex overflow-hidden relative">
        {/* SIDEBAR: TELEGRAM X CHAT LIST */}
        <aside className={`${mobileView === 'list' ? 'flex' : 'hidden md:flex'} flex-col w-full md:w-[360px] lg:w-[390px] shrink-0 h-full border-r`} style={{ backgroundColor: palette.surfaceContainerLow, borderColor: palette.outlineVariant }}>
          <div className="px-4 pt-3.5 pb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-[14px] flex items-center justify-center shadow-sm shrink-0 cursor-pointer" style={{ backgroundColor: palette.primary, color: palette.onPrimary }} onClick={() => setShowAppearanceModal(true)}>
                <MessageCircle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="font-semibold text-[17px] truncate">PixelGram X</h1>
                <p className="text-xs truncate" style={{ color: palette.onSurfaceVariant }}>{userProfile?.firstName} {userProfile?.lastName} • {userProfile?.phone}</p>
              </div>
            </div>
            <button onClick={() => setShowAppearanceModal(true)} className="p-2.5 rounded-full" style={{ backgroundColor: palette.secondaryContainer, color: palette.onSecondaryContainer }} title="Theme & Settings">
              <Palette className="w-5 h-5" />
            </button>
          </div>
          <div className="px-4 py-2">
            <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-full" style={{ backgroundColor: palette.surfaceContainerHigh }}>
              <Search className="w-4 h-4 shrink-0" style={{ color: palette.onSurfaceVariant }} />
              <input type="text" value={chatSearchQuery} onChange={(e) => setChatSearchQuery(e.target.value)} placeholder="Search chats..." className="bg-transparent outline-none text-sm w-full" />
            </div>
          </div>
          <div className="px-3 pb-2 flex items-center gap-1.5 overflow-x-auto">
            {[{ id: 'all', label: 'All' }, { id: 'personal', label: 'Chats' }, { id: 'channels', label: 'Channels' }, { id: 'bots', label: 'Bots' }, { id: 'unread', label: 'Unread' }].map((tab) => (
              <button key={tab.id} onClick={() => setActiveFolder(tab.id)} className="px-3.5 py-1.5 rounded-full text-xs font-medium shrink-0 transition-colors" style={{ backgroundColor: activeFolder === tab.id ? palette.primaryContainer : palette.surfaceContainer, color: activeFolder === tab.id ? palette.onPrimaryContainer : palette.onSurfaceVariant }}>{tab.label}</button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto px-2.5 pb-6 space-y-1">
            {loadingDialogs ? (
              <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" style={{ color: palette.primary }} /></div>
            ) : (
              filteredChats.map((chat) => (
                <div key={chat.id} onClick={() => selectChat(chat.id)} className={`flex items-center gap-3 rounded-[22px] cursor-pointer transition-colors ${compactList ? 'px-3 py-2' : 'px-3.5 py-3'}`} style={{ backgroundColor: chat.id === activeChatId ? palette.secondaryContainer : 'transparent', color: chat.id === activeChatId ? palette.onSecondaryContainer : palette.onSurface }}>
                  <div className="relative shrink-0">
                    <div className={`${compactList ? 'w-10 h-10 text-xs' : 'w-12 h-12 text-sm'} rounded-full flex items-center justify-center font-semibold text-white`} style={{ backgroundColor: chat.avatarColor }}>{chat.avatarText}</div>
                    {chat.isOnline && <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2" style={{ borderColor: palette.surfaceContainerLow }} />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm truncate">{chat.name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {chat.pinned && <Pin className="w-3 h-3 opacity-60" />}
                        <span className="text-[11px]" style={{ color: palette.onSurfaceVariant }}>{chat.lastMessageTime}</span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <p className="text-xs truncate" style={{ color: palette.onSurfaceVariant }}>{chat.lastMessagePreview || 'No messages'}</p>
                      {chat.unreadCount > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold flex items-center justify-center" style={{ backgroundColor: palette.primary, color: palette.onPrimary }}>{chat.unreadCount}</span>}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* MAIN CHAT VIEW */}
        <main className={`${mobileView === 'chat' ? 'flex' : 'hidden md:flex'} flex-1 flex-col h-full relative overflow-hidden`}>
          {activeChat ? (
            <>
              <header className="h-16 px-4 flex items-center justify-between gap-3 border-b shrink-0 z-20" style={{ backgroundColor: palette.surfaceContainerLow, borderColor: palette.outlineVariant }}>
                <div className="flex items-center gap-3 min-w-0">
                  <button onClick={() => setMobileView('list')} className="md:hidden p-2 -ml-2 rounded-full"><ArrowLeft className="w-5 h-5" /></button>
                  <div className="w-10 h-10 rounded-full flex items-center justify-center font-semibold text-sm text-white shrink-0" style={{ backgroundColor: activeChat.avatarColor }}>{activeChat.avatarText}</div>
                  <div className="min-w-0">
                    <h2 className="font-semibold text-[15px] truncate">{activeChat.name}</h2>
                    <p className="text-xs truncate" style={{ color: activeChat.isOnline ? palette.primary : palette.onSurfaceVariant }}>{activeChat.lastSeen}</p>
                  </div>
                </div>
                <button onClick={() => setShowInChatSearch(!showInChatSearch)} className="p-2.5 rounded-full"><Search className="w-5 h-5" /></button>
              </header>

              {showInChatSearch && (
                <div className="px-4 py-2.5 flex items-center gap-3 border-b z-20" style={{ backgroundColor: palette.surfaceContainer, borderColor: palette.outlineVariant }}>
                  <input type="text" value={inChatQuery} onChange={(e) => setInChatQuery(e.target.value)} placeholder="Search messages..." className="flex-1 bg-transparent outline-none text-sm" />
                  <button onClick={() => { setShowInChatSearch(false); setInChatQuery(''); }}><X className="w-4 h-4" /></button>
                </div>
              )}

              <div className="flex-1 relative overflow-hidden">
                <div className="absolute inset-0" style={{ ...wallpaperStyle, filter: wallpaperBlur > 0 ? `blur(${wallpaperBlur}px)` : 'none' }} />
                <div className="relative z-10 h-full overflow-y-auto px-3 md:px-8 py-5 space-y-2.5">
                  {loadingMessages ? (
                    <div className="h-full flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin" style={{ color: palette.primary }} /></div>
                  ) : (
                    activeChat.messages.filter((m) => (!inChatQuery.trim() ? true : (m.text || m.fileName || '').toLowerCase().includes(inChatQuery.toLowerCase()))).map((msg) => {
                      const isMe = msg.sender === 'me';
                      const isFloatingMedia = msg.type === 'sticker' || msg.type === 'video_note';
                      const repliedMsg = msg.replyToId ? activeChat.messages.find((x) => x.id === msg.replyToId) : null;
                      const bubbleBg = isFloatingMedia
                        ? 'transparent'
                        : isMe
                          ? (bubbleStyle === 'gradient' ? `linear-gradient(135deg, ${palette.bubbleOutgoingStart}, ${palette.bubbleOutgoingEnd})` : bubbleStyle === 'solid' ? palette.bubbleOutgoingSolid : 'transparent')
                          : (bubbleStyle === 'outlined' ? 'transparent' : palette.bubbleIncoming);

                      return (
                        <div key={msg.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                          <div
                            onClick={() => setActiveReactionMsgId(activeReactionMsgId === msg.id ? null : msg.id)}
                            className={`relative ${isFloatingMedia ? 'p-1' : 'px-3.5 py-2.5 shadow-sm'} max-w-[84%] md:max-w-[66%] cursor-pointer`}
                            style={{
                              background: bubbleBg,
                              border: !isFloatingMedia && bubbleStyle === 'outlined' ? `1.5px solid ${isMe ? palette.primary : palette.outline}` : 'none',
                              color: isMe ? (bubbleStyle === 'outlined' ? palette.onSurface : palette.bubbleOutgoingText) : palette.bubbleIncomingText,
                              borderRadius: `${bubbleRadius}px`,
                              borderBottomRightRadius: isMe ? '6px' : `${bubbleRadius}px`,
                              borderBottomLeftRadius: !isMe ? '6px' : `${bubbleRadius}px`,
                              fontSize: `${fontSize}px`,
                            }}
                          >
                            {activeReactionMsgId === msg.id && (
                              <div onClick={(e) => e.stopPropagation()} className={`absolute -top-11 ${isMe ? 'right-0' : 'left-0'} z-30 flex items-center gap-1 px-2.5 py-1 rounded-full shadow-xl border`} style={{ backgroundColor: palette.surfaceContainerHighest, borderColor: palette.outlineVariant, color: palette.onSurface }}>
                                <button onClick={() => { setReplyingTo(msg); setActiveReactionMsgId(null); }} className="p-1.5 rounded-full" title="Reply"><Reply className="w-3.5 h-3.5" /></button>
                                {msg.text && <button onClick={() => { navigator.clipboard?.writeText(msg.text); showToast('Copied'); setActiveReactionMsgId(null); }} className="p-1.5 rounded-full" title="Copy"><Copy className="w-3.5 h-3.5" /></button>}
                                {isMe && msg.type === 'text' && <button onClick={() => { setEditingMsg(msg); setComposerText(msg.text); setActiveReactionMsgId(null); }} className="p-1.5 rounded-full" title="Edit"><Edit3 className="w-3.5 h-3.5" /></button>}
                                <button onClick={() => handleDeleteMessage(msg)} className="p-1.5 rounded-full" style={{ color: palette.error }} title="Delete"><Trash2 className="w-3.5 h-3.5" /></button>
                              </div>
                            )}

                            {msg.forwardedFrom && (
                              <p className="text-[11px] font-medium opacity-75 mb-1">Forwarded from {msg.forwardedFrom}</p>
                            )}

                            {repliedMsg && (
                              <div className="mb-1.5 pl-2.5 border-l-2 text-xs opacity-85 truncate" style={{ borderColor: isMe ? 'rgba(255,255,255,0.6)' : palette.primary }}>
                                <span className="font-semibold block text-[11px]">{repliedMsg.senderName}</span>
                                <span className="truncate">{repliedMsg.text || repliedMsg.fileName || 'Media'}</span>
                              </div>
                            )}

                            {/* Photo */}
                            {msg.type === 'photo' && (
                              <div className="mb-1.5">
                                {msg.mediaUrl ? (
                                  <img src={msg.mediaUrl} alt="Photo" onClick={(e) => { e.stopPropagation(); setMediaPreview({ url: msg.mediaUrl, type: 'image', name: `photo_${msg.id}.jpg` }); }} className="rounded-2xl max-h-72 w-full object-cover cursor-zoom-in" />
                                ) : (
                                  <div className="w-52 h-36 rounded-2xl flex items-center justify-center opacity-70 text-xs gap-2"><Loader2 className="w-4 h-4 animate-spin" /><span>Loading photo...</span></div>
                                )}
                              </div>
                            )}

                            {/* Video */}
                            {msg.type === 'video' && (
                              <div className="mb-1.5">
                                {msg.mediaUrl ? (
                                  <video src={msg.mediaUrl} controls playsInline onClick={(e) => e.stopPropagation()} className="rounded-2xl max-h-72 w-full bg-black" />
                                ) : (
                                  <div onClick={(e) => { e.stopPropagation(); handleDownloadFile(msg); }} className="flex items-center gap-2.5 p-2 rounded-xl bg-black/15">
                                    {downloadingIds[msg.id] ? <Loader2 className="w-5 h-5 animate-spin" /> : <Download className="w-5 h-5" />}
                                    <div className="text-xs"><p className="font-semibold">{msg.fileName}</p><p className="opacity-75">{msg.fileSize}</p></div>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Video Note (Кружок) */}
                            {msg.type === 'video_note' && (
                              <VideoNotePlayer src={msg.mediaUrl} duration={msg.duration} palette={palette} />
                            )}

                            {/* Voice Message */}
                            {msg.type === 'voice' && (
                              <VoicePlayer src={msg.mediaUrl} duration={msg.duration} isMe={isMe} palette={palette} />
                            )}

                            {/* Audio File */}
                            {msg.type === 'audio' && (
                              <div className="space-y-1.5 mb-1">
                                <p className="text-xs font-semibold truncate">{msg.fileName}</p>
                                <VoicePlayer src={msg.mediaUrl} duration={msg.duration} isMe={isMe} palette={palette} />
                              </div>
                            )}

                            {/* Sticker */}
                            {msg.type === 'sticker' && (
                              <div className="w-36 h-36 flex items-center justify-center">
                                {msg.mediaUrl ? (
                                  msg.mediaMime === 'video/webm' ? (
                                    <video src={msg.mediaUrl} autoPlay loop muted playsInline className="w-36 h-36 object-contain" />
                                  ) : (
                                    <img src={msg.mediaUrl} alt={msg.stickerEmoji} className="w-36 h-36 object-contain" />
                                  )
                                ) : (
                                  <span className="text-5xl">{msg.stickerEmoji || '✨'}</span>
                                )}
                              </div>
                            )}

                            {/* Document / File */}
                            {msg.type === 'file' && (
                              <div onClick={(e) => { e.stopPropagation(); handleDownloadFile(msg); }} className="flex items-center gap-3 py-1 pr-2 cursor-pointer">
                                <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: isMe ? 'rgba(255,255,255,0.2)' : palette.primaryContainer, color: isMe ? '#fff' : palette.onPrimaryContainer }}>
                                  {downloadingIds[msg.id] ? <Loader2 className="w-5 h-5 animate-spin" /> : <FileText className="w-5 h-5" />}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-semibold truncate">{msg.fileName}</p>
                                  <p className="text-[11px] opacity-75">{msg.fileSize || 'Tap to download'}</p>
                                </div>
                                <Download className="w-4 h-4 opacity-75 shrink-0" />
                              </div>
                            )}

                            {msg.text && <p className="leading-relaxed whitespace-pre-wrap break-words">{msg.text}</p>}

                            <div className={`flex items-center justify-end gap-1 mt-1 text-[10px] opacity-75 ${isFloatingMedia ? 'px-2 py-0.5 rounded-full bg-black/40 text-white w-fit ml-auto' : ''}`}>
                              {msg.edited && <span>edited</span>}
                              <span>{msg.time}</span>
                              {isMe && <CheckCheck className="w-3.5 h-3.5" />}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Live Video Note Camera Preview Overlay */}
                {recordingMode === 'video_note' && (
                  <div className="absolute inset-0 z-30 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center gap-4 p-4">
                    <div className="relative w-64 h-64 rounded-full overflow-hidden border-4 shadow-2xl" style={{ borderColor: palette.primary }}>
                      <video ref={liveVideoPreviewRef} autoPlay muted playsInline className="w-full h-full object-cover" />
                    </div>
                    <div className="flex items-center gap-3 px-4 py-1.5 rounded-full bg-black/70 text-white text-sm font-semibold">
                      <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
                      <span>{formatDuration(recordSeconds)}</span>
                    </div>
                    <div className="flex items-center gap-4">
                      <button onClick={cancelRecording} className="w-12 h-12 rounded-full bg-white/15 text-white flex items-center justify-center"><Trash2 className="w-5 h-5" /></button>
                      <button onClick={flipRecordingCamera} className="w-12 h-12 rounded-full bg-white/15 text-white flex items-center justify-center"><RefreshCw className="w-5 h-5" /></button>
                      <button onClick={finishAndSendRecording} disabled={sendingMedia} className="w-14 h-14 rounded-full flex items-center justify-center shadow-xl" style={{ backgroundColor: palette.primary, color: palette.onPrimary }}>
                        {sendingMedia ? <Loader2 className="w-6 h-6 animate-spin" /> : <Send className="w-6 h-6" />}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Stickers & Emoji Drawer */}
              {showStickerPicker && (
                <div className="px-4 py-3 border-t max-h-64 flex flex-col z-20" style={{ backgroundColor: palette.surfaceContainer, borderColor: palette.outlineVariant }}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => setDrawerTab('stickers')} className="px-3 py-1 rounded-full text-xs font-semibold" style={{ backgroundColor: drawerTab === 'stickers' ? palette.primaryContainer : 'transparent', color: drawerTab === 'stickers' ? palette.onPrimaryContainer : palette.onSurfaceVariant }}>Stickers</button>
                      <button onClick={() => setDrawerTab('emoji')} className="px-3 py-1 rounded-full text-xs font-semibold" style={{ backgroundColor: drawerTab === 'emoji' ? palette.primaryContainer : 'transparent', color: drawerTab === 'emoji' ? palette.onPrimaryContainer : palette.onSurfaceVariant }}>Emoji</button>
                    </div>
                    <button onClick={() => setShowStickerPicker(false)}><X className="w-4 h-4" /></button>
                  </div>

                  {drawerTab === 'emoji' ? (
                    <div className="grid grid-cols-8 gap-2 py-2">
                      {QUICK_EMOJIS.map((em) => (
                        <button key={em} onClick={() => setComposerText((p) => p + em)} className="text-2xl p-1.5 rounded-xl hover:scale-110 transition-transform">{em}</button>
                      ))}
                    </div>
                  ) : loadingStickers ? (
                    <div className="py-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" style={{ color: palette.primary }} /></div>
                  ) : stickerPacks.length === 0 ? (
                    <p className="text-xs py-4 text-center opacity-70">No static/video stickers found in your packs.</p>
                  ) : (
                    <>
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-2">
                        {stickerPacks.map((pk, idx) => (
                          <button key={pk.id} onClick={() => setActivePackIdx(idx)} className="px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0" style={{ backgroundColor: activePackIdx === idx ? palette.secondaryContainer : palette.surfaceContainerHigh }}>
                            {pk.title}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-5 sm:grid-cols-8 gap-2 overflow-y-auto">
                        {(stickerPacks[activePackIdx]?.items || []).map((st) => (
                          <button key={st.id} onClick={() => handleSendSticker(st)} className="p-1.5 rounded-2xl hover:scale-110 transition-transform flex items-center justify-center">
                            {st.mime === 'video/webm' ? (
                              <video src={st.url} autoPlay loop muted playsInline className="w-12 h-12 object-contain" />
                            ) : (
                              <img src={st.url} alt={st.emoji} className="w-12 h-12 object-contain" />
                            )}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Attachment Sheet */}
              {showAttachMenu && (
                <div className="px-4 py-3 border-t z-20 grid grid-cols-4 gap-2" style={{ backgroundColor: palette.surfaceContainer, borderColor: palette.outlineVariant }}>
                  <button onClick={() => photoInputRef.current?.click()} className="flex flex-col items-center gap-1.5 p-2.5 rounded-2xl" style={{ backgroundColor: palette.surfaceContainerHigh }}>
                    <ImageIcon className="w-5 h-5" style={{ color: palette.primary }} />
                    <span className="text-[11px] font-medium">Photo/Video</span>
                  </button>
                  <button onClick={() => fileInputRef.current?.click()} className="flex flex-col items-center gap-1.5 p-2.5 rounded-2xl" style={{ backgroundColor: palette.surfaceContainerHigh }}>
                    <FileText className="w-5 h-5" style={{ color: palette.primary }} />
                    <span className="text-[11px] font-medium">File</span>
                  </button>
                  <button onClick={() => startRecording('video_note')} className="flex flex-col items-center gap-1.5 p-2.5 rounded-2xl" style={{ backgroundColor: palette.surfaceContainerHigh }}>
                    <Camera className="w-5 h-5" style={{ color: palette.primary }} />
                    <span className="text-[11px] font-medium">Video Note</span>
                  </button>
                  <button onClick={() => startRecording('voice')} className="flex flex-col items-center gap-1.5 p-2.5 rounded-2xl" style={{ backgroundColor: palette.surfaceContainerHigh }}>
                    <Mic className="w-5 h-5" style={{ color: palette.primary }} />
                    <span className="text-[11px] font-medium">Voice</span>
                  </button>
                </div>
              )}

              {(replyingTo || editingMsg) && (
                <div className="px-4 py-2 flex items-center justify-between border-t" style={{ backgroundColor: palette.surfaceContainer, borderColor: palette.outlineVariant }}>
                  <p className="text-xs truncate">{editingMsg ? `Editing: ${editingMsg.text}` : `Replying to: ${replyingTo.text || replyingTo.fileName || 'Media'}`}</p>
                  <button onClick={() => { setReplyingTo(null); setEditingMsg(null); setComposerText(''); }}><X className="w-4 h-4" /></button>
                </div>
              )}

              {/* Composer Bar */}
              <div className="px-3 md:px-5 py-3 border-t relative z-20" style={{ backgroundColor: palette.surfaceContainerLow, borderColor: palette.outlineVariant }}>
                <input ref={photoInputRef} type="file" accept="image/*,video/*" className="hidden" onChange={(e) => handleSendFileInput(e, false)} />
                <input ref={fileInputRef} type="file" accept="*/*" className="hidden" onChange={(e) => handleSendFileInput(e, true)} />

                {recordingMode === 'voice' ? (
                  <div className="flex items-center gap-2">
                    <div className="flex-1 flex items-center justify-between px-4 py-3 rounded-full" style={{ backgroundColor: palette.surfaceContainerHigh }}>
                      <div className="flex items-center gap-2.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
                        <span className="text-sm font-semibold">{formatDuration(recordSeconds)}</span>
                        <span className="text-xs opacity-70">Recording voice...</span>
                      </div>
                      <button onClick={cancelRecording} className="p-1.5 rounded-full" style={{ color: palette.error }}><Trash2 className="w-4 h-4" /></button>
                    </div>
                    <button onClick={finishAndSendRecording} disabled={sendingMedia} className="w-12 h-12 rounded-full flex items-center justify-center shadow-md" style={{ backgroundColor: palette.primary, color: palette.onPrimary }}>
                      {sendingMedia ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="flex-1 flex items-center gap-1 px-2.5 py-1.5 rounded-full" style={{ backgroundColor: palette.surfaceContainerHigh }}>
                      <button onClick={toggleStickerPicker} className="p-2 rounded-full" style={{ color: showStickerPicker ? palette.primary : palette.onSurfaceVariant }} title="Stickers & Emoji">
                        <Smile className="w-5 h-5" />
                      </button>
                      <input type="text" value={composerText} onChange={(e) => setComposerText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSendMessage(); } }} placeholder="Message..." className="flex-1 bg-transparent outline-none text-sm py-1.5 min-w-0" />
                      <button onClick={() => { setShowAttachMenu(!showAttachMenu); setShowStickerPicker(false); }} disabled={sendingMedia} className="p-2 rounded-full" style={{ color: showAttachMenu ? palette.primary : palette.onSurfaceVariant }} title="Attach">
                        {sendingMedia ? <Loader2 className="w-5 h-5 animate-spin" /> : <Paperclip className="w-5 h-5" />}
                      </button>
                    </div>
                    {composerText.trim() ? (
                      <button onClick={handleSendMessage} className="w-12 h-12 rounded-full flex items-center justify-center shadow-md shrink-0" style={{ backgroundColor: palette.primary, color: palette.onPrimary }}>
                        <Send className="w-5 h-5" />
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button onClick={() => startRecording('video_note')} disabled={sendingMedia} className="w-11 h-11 rounded-full flex items-center justify-center shadow-sm" style={{ backgroundColor: palette.secondaryContainer, color: palette.onSecondaryContainer }} title="Record Video Note">
                          <Video className="w-5 h-5" />
                        </button>
                        <button onClick={() => startRecording('voice')} disabled={sendingMedia} className="w-12 h-12 rounded-full flex items-center justify-center shadow-md" style={{ backgroundColor: palette.primary, color: palette.onPrimary }} title="Record Voice">
                          <Mic className="w-5 h-5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-6"><p className="text-sm" style={{ color: palette.onSurfaceVariant }}>Select a Telegram chat to start messaging.</p></div>
          )}
        </main>
      </div>

      {/* Appearance & Settings Modal */}
      {showAppearanceModal && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowAppearanceModal(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl max-h-[88vh] rounded-[28px] shadow-2xl flex flex-col overflow-hidden" style={{ backgroundColor: palette.surfaceContainerLow, color: palette.onSurface }}>
            <div className="px-6 py-4 flex items-center justify-between border-b" style={{ borderColor: palette.outlineVariant }}>
              <div className="flex items-center gap-2.5"><Sparkles className="w-5 h-5" style={{ color: palette.primary }} /><h2 className="font-semibold text-lg">Appearance & Settings</h2></div>
              <div className="flex items-center gap-2">
                <button onClick={handleLogout} className="px-3.5 py-2 rounded-full text-xs font-medium flex items-center gap-1.5" style={{ backgroundColor: palette.errorContainer, color: palette.onErrorContainer }}><LogOut className="w-3.5 h-3.5" /><span>Log Out</span></button>
                <button onClick={() => setShowAppearanceModal(false)} className="p-2 rounded-full" style={{ backgroundColor: palette.surfaceContainerHigh }}><X className="w-5 h-5" /></button>
              </div>
            </div>
            <div className="px-6 py-2.5 flex items-center gap-2 overflow-x-auto border-b" style={{ borderColor: palette.outlineVariant }}>
              {[{ id: 'theme', label: 'Theme & Colors' }, { id: 'wallpaper', label: 'Chat Backgrounds' }, { id: 'bubbles', label: 'Message Bubbles' }, { id: 'layout', label: 'Layout' }].map((t) => (
                <button key={t.id} onClick={() => setAppearanceTab(t.id)} className="px-4 py-2 rounded-full text-xs font-medium shrink-0" style={{ backgroundColor: appearanceTab === t.id ? palette.primaryContainer : palette.surfaceContainer, color: appearanceTab === t.id ? palette.onPrimaryContainer : palette.onSurfaceVariant }}>{t.label}</button>
              ))}
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {appearanceTab === 'theme' && (
                <>
                  <div className="grid grid-cols-3 gap-2.5">
                    {[{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }, { id: 'amoled', label: 'AMOLED Black' }].map((m) => (
                      <button key={m.id} onClick={() => setThemeMode(m.id)} className="p-3 rounded-[20px] text-xs font-medium border" style={{ backgroundColor: themeMode === m.id ? palette.primaryContainer : palette.surfaceContainer, color: themeMode === m.id ? palette.onPrimaryContainer : palette.onSurface, borderColor: themeMode === m.id ? palette.primary : 'transparent' }}>{m.label}</button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {PIXEL_THEMES.map((pt) => (
                      <button key={pt.id} onClick={() => setSeedColor(pt.seed)} className="p-3 rounded-[20px] flex items-center gap-3 border text-left" style={{ backgroundColor: palette.surfaceContainer, borderColor: seedColor === pt.seed ? palette.primary : 'transparent' }}>
                        <span className="w-8 h-8 rounded-full shrink-0" style={{ background: `linear-gradient(135deg, ${pt.seed} 50%, ${pt.accent} 50%)` }} />
                        <span className="text-xs font-medium">{pt.name}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {appearanceTab === 'wallpaper' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2.5">
                    {BUILTIN_WALLPAPERS.map((w) => (
                      <button key={w.id} onClick={() => { setCustomWallpaperUrl(null); setWallpaperId(w.id); }} className="p-3 rounded-2xl text-xs font-medium border text-left" style={{ backgroundColor: palette.surfaceContainer, borderColor: !customWallpaperUrl && wallpaperId === w.id ? palette.primary : 'transparent' }}>{w.name}</button>
                    ))}
                  </div>
                  <button onClick={() => wallpaperInputRef.current?.click()} className="px-3.5 py-2 rounded-full text-xs font-medium flex items-center gap-1.5" style={{ backgroundColor: palette.primaryContainer, color: palette.onPrimaryContainer }}><Upload className="w-3.5 h-3.5" /><span>Upload Custom Wallpaper</span></button>
                  <input ref={wallpaperInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => setCustomWallpaperUrl(reader.result); reader.readAsDataURL(file); }} />
                  <div>
                    <label className="text-xs opacity-75">Blur: {wallpaperBlur}px</label>
                    <input type="range" min={0} max={20} value={wallpaperBlur} onChange={(e) => setWallpaperBlur(Number(e.target.value))} className="w-full" />
                  </div>
                </div>
              )}
              {appearanceTab === 'bubbles' && (
                <div className="space-y-4">
                  <div>
                    <label className="text-xs opacity-75">Corner Radius: {bubbleRadius}px</label>
                    <input type="range" min={6} max={28} value={bubbleRadius} onChange={(e) => setBubbleRadius(Number(e.target.value))} className="w-full" />
                  </div>
                  <div>
                    <label className="text-xs opacity-75">Font Size: {fontSize}px</label>
                    <input type="range" min={12} max={22} value={fontSize} onChange={(e) => setFontSize(Number(e.target.value))} className="w-full" />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {['gradient', 'solid', 'outlined'].map((bs) => (
                      <button key={bs} onClick={() => setBubbleStyle(bs)} className="py-2 rounded-full text-xs font-medium capitalize" style={{ backgroundColor: bubbleStyle === bs ? palette.primaryContainer : palette.surfaceContainer }}>{bs}</button>
                    ))}
                  </div>
                </div>
              )}
              {appearanceTab === 'layout' && (
                <button onClick={() => setCompactList(!compactList)} className="px-4 py-2 rounded-full text-xs font-medium" style={{ backgroundColor: palette.surfaceContainer }}>Compact Chat List: {compactList ? 'On' : 'Off'}</button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Media Lightbox */}
      {mediaPreview && (
        <div className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-4" onClick={() => setMediaPreview(null)}>
          <div className="absolute top-4 right-4 flex items-center gap-2">
            <a href={mediaPreview.url} download={mediaPreview.name} onClick={(e) => e.stopPropagation()} className="p-2.5 rounded-full bg-white/15 text-white"><Download className="w-5 h-5" /></a>
            <button onClick={() => setMediaPreview(null)} className="p-2.5 rounded-full bg-white/15 text-white"><X className="w-5 h-5" /></button>
          </div>
          <img src={mediaPreview.url} alt="Preview" className="max-w-full max-h-[85vh] rounded-3xl" />
        </div>
      )}

      {toastMsg && <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-full shadow-xl text-xs font-medium" style={{ backgroundColor: palette.onSurface, color: palette.surface }}>{toastMsg}</div>}
    </div>
  );
}
