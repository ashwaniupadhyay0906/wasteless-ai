// v1.20: one set of thin line icons (Lucide, ISC licence) instead of emoji, as in the reference designs.
// Existing pages still pass the old emoji; this map turns each one into its line icon, so every panel changes together.
import {
  LuTrendingUp, LuCircleCheck, LuHandshake, LuPackage, LuCalendar, LuCalendarDays, LuUtensils, LuUtensilsCrossed, LuTriangleAlert, LuTruck, LuTrash2,
  LuChartColumn, LuDownload, LuMenu, LuReceipt, LuClipboardList, LuChefHat, LuShoppingBasket, LuShieldCheck, LuUsers, LuBuilding2, LuMedal, LuPlus,
  LuHourglass, LuHand, LuMapPin, LuPencil, LuLock, LuFilePenLine, LuSparkles, LuRecycle, LuTimer, LuFileText, LuMessageSquare, LuTag, LuTrophy,
  LuPartyPopper, LuCircleHelp, LuCircleX, LuPenLine, LuScale, LuShoppingCart, LuFolderOpen, LuPrinter, LuBell, LuPlug, LuMegaphone, LuSoup, LuGlobe,
  LuCompass, LuFlaskConical, LuSnowflake, LuKeyRound, LuPin, LuLaptop, LuCreditCard, LuWallet, LuLightbulb, LuStore, LuSettings, LuLayoutDashboard,
  LuBrain, LuSalad, LuCircle, LuSiren, LuRocket, LuMap, LuHistory, LuLink, LuRepeat, LuSend, LuBookOpen, LuNotebook, LuDroplet, LuUser, LuTicket,
  LuStar, LuMail, LuPause, LuAlarmClock, LuUpload, LuStethoscope, LuSprayCan, LuBrush, LuHandHeart, LuBike, LuRoute, LuMonitor, LuPaintbrush,
  LuPenTool, LuMicroscope, LuWrench, LuFlame, LuBellOff, LuSearch, LuCamera, LuInbox, LuMailOpen, LuRadio, LuFiles, LuChartLine, LuTrendingDown,
  LuContact, LuSave, LuCrown, LuEye, LuCode, LuHouse, LuLandmark, LuBuilding, LuFlag, LuTarget, LuPalette, LuHeadphones, LuSlidersHorizontal,
  LuGraduationCap, LuDonut, LuCloudSun, LuSun, LuCheck, LuBan, LuSkipForward, LuInfo, LuArrowDown, LuNut, LuLeaf, LuZap, LuBox, LuQrCode,
  LuArrowLeftRight, LuGauge, LuListChecks, LuMoon, LuExternalLink, LuHeartHandshake, LuActivity, LuArrowUp, LuFileSpreadsheet, LuClock, LuThermometer,
  LuSquare, LuX, LuRefreshCw, LuBot, LuChevronRight, LuMic, LuThumbsUp, LuThumbsDown, LuSendHorizontal, LuIdCard, LuVolume2, LuVolumeX, LuLifeBuoy, LuSunMoon, LuPower, LuCircleDot, LuTabletSmartphone, LuSmartphone, LuServer, LuCpu, LuHardDrive, LuClipboardCheck, LuLanguages, LuWand,
} from 'react-icons/lu';

const MAP = {
  'ⓘ': LuInfo, '🎤': LuMic, '›': LuChevronRight, '🤖': LuBot, '👍': LuThumbsUp, '👎': LuThumbsDown, '➤': LuSendHorizontal,
  '🆔': LuIdCard, '🔊': LuVolume2, '🔇': LuVolumeX, '🛟': LuLifeBuoy, '🌗': LuSunMoon, '⏻': LuPower, '○': LuCircle, '●': LuCircleDot, '📲': LuTabletSmartphone, '📱': LuSmartphone,
  '⬜': LuSquare, '✕': LuX, '⟳': LuRefreshCw, '⚙️': LuCpu, '💽': LuHardDrive, '🔤': LuLanguages, '🪄': LuWand,
  '📈': LuTrendingUp, '✅': LuCircleCheck, '🤝': LuHandshake, '📦': LuPackage, '📅': LuCalendarDays, '🗓': LuCalendar, '🍱': LuUtensilsCrossed, '🍽': LuUtensils,
  '⚠': LuTriangleAlert, '🚚': LuTruck, '🗑': LuTrash2, '📊': LuChartColumn, '⬇': LuDownload, '☰': LuMenu, '🧾': LuReceipt, '📋': LuClipboardList,
  '🍳': LuChefHat, '🧑‍🍳': LuChefHat, '🧺': LuShoppingBasket, '🛡': LuShieldCheck, '👥': LuUsers, '🏢': LuBuilding2, '🏅': LuMedal, '➕': LuPlus, '+': LuPlus,
  '⏳': LuHourglass, '🙋': LuHand, '✋': LuHand, '📍': LuMapPin, '⌖': LuMapPin, '✎': LuPencil, '🔐': LuLock, '🔒': LuLock, '📝': LuFilePenLine, '✦': LuSparkles, '✨': LuSparkles,
  '♻': LuRecycle, '⏱': LuTimer, '📄': LuFileText, '📑': LuFiles, '💬': LuMessageSquare, '🏷': LuTag, '🏆': LuTrophy, '🎉': LuPartyPopper, '❓': LuCircleHelp, '?': LuCircleHelp,
  '✖': LuCircleX, '✍': LuPenLine, '🖋': LuPenTool, '⚖': LuScale, '🛒': LuShoppingCart, '🗂': LuFolderOpen, '🖨': LuPrinter, '🔔': LuBell, '🔕': LuBellOff, '🔌': LuPlug,
  '📣': LuMegaphone, '🍲': LuSoup, '🌍': LuGlobe, '🌐': LuGlobe, '🧭': LuCompass, '🧪': LuFlaskConical, '🧊': LuSnowflake, '❄': LuSnowflake, '🔑': LuKeyRound, '📌': LuPin,
  '💻': LuLaptop, '🖥': LuMonitor, '💳': LuCreditCard, '💰': LuWallet, '💡': LuLightbulb, '🏪': LuStore, '⚙': LuSettings, '◧': LuLayoutDashboard, '🧠': LuBrain,
  '🥗': LuSalad, '🟢': LuCircle, '🚨': LuSiren, '🚀': LuRocket, '🗺': LuMap, '🕘': LuHistory, '🔗': LuLink, '🔁': LuRepeat, '📨': LuSend, '📚': LuBookOpen,
  '📒': LuNotebook, '💧': LuDroplet, '👤': LuUser, '🎫': LuTicket, '⭐': LuStar, '★': LuStar, '✉': LuMail, '📬': LuMailOpen, '📥': LuInbox, '⏸': LuPause, '⏰': LuAlarmClock,
  '⇪': LuUpload, '🩺': LuStethoscope, '🧼': LuSprayCan, '🧹': LuBrush, '🤲': LuHandHeart, '🛵': LuBike, '🚴': LuBike, '🛣': LuRoute, '🖌': LuPaintbrush, '🎨': LuPalette,
  '🔬': LuMicroscope, '🔧': LuWrench, '🔥': LuFlame, '🔎': LuSearch, '🔍': LuSearch, '📷': LuCamera, '📡': LuRadio, '📟': LuRadio, '📉': LuTrendingDown, '📇': LuContact,
  '💾': LuSave, '👑': LuCrown, '👁': LuEye, '🐍': LuCode, '🏠': LuHouse, '🏛': LuLandmark, '🏙': LuBuilding, '🏁': LuFlag, '🎯': LuTarget, '🎧': LuHeadphones,
  '🎚': LuSlidersHorizontal, '🎓': LuGraduationCap, '🍩': LuDonut, '🌦': LuCloudSun, '🌤': LuCloudSun, '☀': LuSun, '✔': LuCheck, '✓': LuCheck, '⛔': LuBan, '⏭': LuSkipForward,
  'ℹ': LuInfo, '↓': LuArrowDown, '↑': LuArrowUp, '🥜': LuNut, '🌱': LuLeaf, '⚡': LuZap, '🌙': LuMoon, '↗': LuExternalLink, '💚': LuHeartHandshake, '📶': LuActivity,
  '🧮': LuGauge, '☑': LuListChecks, '📃': LuFileSpreadsheet, '🕒': LuClock, '🍎': LuLeaf, '🏪️': LuStore, '⚠️': LuTriangleAlert, '🖼': LuCamera, '📎': LuFileText, '🎁': LuHandHeart,
  '🌾': LuLeaf, '🥘': LuSoup, '🧯': LuFlame, '🚿': LuSprayCan, '🔄': LuRepeat, '📤': LuUpload, '🗒': LuNotebook, '🪪': LuContact, '🏬': LuStore, '🛍': LuShoppingBasket,
  '⛑': LuShieldCheck, '🧰': LuWrench, '🔖': LuTag, '⏲': LuTimer, '🗄': LuFolderOpen, '📞': LuHeadphones, '☎': LuHeadphones, '🧩': LuPlug, '📢': LuMegaphone, '🙏': LuHandHeart,
  '📍️': LuMapPin, '⊕': LuPlus, '🍚': LuSoup, '🌡': LuThermometer, '🫓': LuSoup, '🥛': LuDroplet, '🧈': LuBox, '🪣': LuBox, '🫙': LuBox, '🗃': LuFolderOpen, '📁': LuFolderOpen,
};
export const hasIcon = (g) => typeof g === 'string' && !!MAP[g.replace(/\uFE0F/g, '')];
export function Ic({ i, size = 18, className = '' }) {
  if (i === null || i === undefined || i === false) return null;
  if (typeof i !== 'string') return i;
  const C = MAP[i.trim().replace(/\uFE0F/g, '')];
  return C ? <C size={size} className={`lic ${className}`} aria-hidden="true" focusable="false" /> : <span className={className} aria-hidden="true">{i}</span>;
}
// "📦 Stock" → [icon, "Stock"]; plain text stays as it is
export function splitIcon(label) {
  if (typeof label !== 'string') return [null, label];
  const m = label.match(/^(\S{1,4})\s+(.*)$/s);
  if (m && hasIcon(m[1])) return [m[1], m[2]];
  return [null, label];
}
export const Lbl = ({ text, size = 16 }) => { const [i, l] = splitIcon(text); return i ? <><Ic i={i} size={size} /> {l}</> : text; };
