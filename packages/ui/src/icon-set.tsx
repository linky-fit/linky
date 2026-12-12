import type { StyleProp, ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import { createLucideIcon } from "lucide-react-native";

export {
  ArrowDown,
  ArrowDownRight,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BadgePlus,
  Ban,
  Banknote,
  Bean,
  Bell,
  Bitcoin,
  BrushCleaning,
  Bug,
  Building,
  Calendar,
  Camera,
  Car,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CircleEllipsis,
  CirclePlus,
  ClipboardPaste,
  Clock,
  Cloud,
  Coins,
  Compass,
  Copy,
  Delete,
  Download,
  Ellipsis,
  EllipsisVertical,
  Eye,
  EyeOff,
  FileText,
  Flag,
  FlaskConical,
  FolderPlus,
  Gauge,
  HandCoins,
  Handshake,
  Hash,
  HeartHandshake,
  History,
  ImagePlus,
  Images,
  ImageUp,
  Info,
  Keyboard,
  KeyRound,
  Landmark,
  Languages,
  Lightbulb,
  Lock,
  LockOpen,
  LogOut,
  Maximize,
  Menu,
  MessageCircle,
  MessageCircleMore,
  Minimize,
  Minus,
  Monitor,
  Moon,
  Newspaper,
  Package,
  Palette,
  Pause,
  PawPrint,
  Pencil,
  PencilLine,
  PhoneOff,
  Pin,
  PinOff,
  Pizza,
  Play,
  Plus,
  QrCode,
  Radio,
  RadioTower,
  RefreshCcw,
  Repeat,
  Reply,
  RotateCw,
  Save,
  ScanLine,
  Search,
  Send,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Smile,
  SquarePlus,
  Store,
  Sun,
  SwitchCamera,
  Trash2,
  TriangleAlert,
  Upload,
  User,
  UserPlus,
  UserRound,
  Users,
  Volleyball,
  Wallet,
  X,
  Zap,
} from "lucide-react-native";

const NOSTRICH =
  "M3.69 22.94C3.62 22.87 3.6 22.79 3.58 22.57C3.55 22.26 3.61 22 3.81 21.58C3.95 21.27 3.96 21.22 3.91 20.98C3.83 20.59 3.83 20.48 3.95 20.32C4.03 20.2 4.16 20.15 4.5 20.09C4.82 20.03 4.97 19.97 5.11 19.82C5.16 19.77 5.47 19.34 5.8 18.87C6.13 18.4 6.61 17.71 6.86 17.35C7.34 16.66 7.4 16.57 7.45 16.32C7.55 15.91 7.77 15.64 8.17 15.44C8.55 15.25 10.21 13.78 10.25 13.59C10.29 13.44 10.16 13.36 9.61 13.2C8.49 12.89 7.99 12.69 7.53 12.39C7.18 12.16 7.1 12.13 6.67 12.14C6.09 12.14 5.67 12.26 5.19 12.57C4.89 12.76 4.76 12.82 4.6 12.86C4.39 12.9 4.32 12.89 4 12.71C3.21 12.28 2.82 11.98 2.67 11.69C2.57 11.47 2.6 11.01 2.74 10.65C3.04 9.91 3.47 9.52 4.28 9.27C4.85 9.09 5.21 9.04 6.81 8.93C7.55 8.87 8.07 8.79 8.55 8.65C8.9 8.55 9.1 8.47 9.67 8.16C11.04 7.42 12.01 7.1 13.34 6.94C13.79 6.88 14.6 6.89 14.91 6.95C15.3 7.02 15.99 7.24 16.94 7.59C17.97 7.98 18.23 8.03 18.8 8.02C19.44 8.01 19.7 7.92 20.05 7.58C20.43 7.23 20.64 6.32 20.49 5.78C20.4 5.5 20.08 5.13 19.42 4.56C18.69 3.94 18.45 3.65 18.26 3.21C18.12 2.89 18.09 2.71 18.09 2.35C18.09 1.74 18.3 1.28 18.69 1.09C18.81 1.03 18.85 1.03 19.05 1.02C19.47 1 19.64 1.07 20.18 1.51C20.41 1.7 20.54 1.77 20.81 1.84C21.09 1.92 21.16 1.95 21.26 2.02C21.41 2.14 21.43 2.25 21.32 2.33C21.19 2.41 21.11 2.42 20.56 2.42C19.65 2.43 19.4 2.49 19.28 2.77C19.13 3.09 19.3 3.34 20.11 4C20.76 4.53 20.95 4.73 21.14 5.1C21.36 5.53 21.42 5.82 21.42 6.35C21.42 6.78 21.39 6.98 21.27 7.36C20.97 8.28 20.16 9.2 19.05 9.87C18.69 10.09 18.64 10.13 18.58 10.21C18.5 10.31 18.48 10.44 18.48 10.69C18.48 11.57 18.16 12.43 17.68 12.87C17.35 13.16 16.38 13.47 14.79 13.79C14.09 13.93 13.9 14.02 13.58 14.33C13.21 14.69 12.02 16.28 12.12 16.28C12.14 16.28 12.81 16.08 13.63 15.83C15.81 15.17 15.75 15.18 15.93 15.17C16.19 15.15 16.42 15.22 16.59 15.36C16.7 15.46 17.54 16.73 17.64 16.94C17.81 17.32 17.41 17.48 17.05 17.18C16.88 17.04 16.81 17.02 16.57 17C16.18 16.97 16.04 16.9 15.93 16.68C15.89 16.6 15.86 16.52 15.86 16.5C15.86 16.37 15.73 16.29 15.58 16.31C15.51 16.33 14.14 16.74 12.97 17.11C12.39 17.29 12.26 17.34 11.94 17.5C11.55 17.69 11.51 17.7 11.34 17.7C11.13 17.7 10.93 17.56 10.83 17.34C10.76 17.21 10.76 16.94 10.81 16.7C10.87 16.41 11.35 15.53 11.94 14.59C12.03 14.45 12.1 14.33 12.09 14.33C12.07 14.31 11.05 14.74 10.91 14.84C10.71 14.97 9.4 16 9.3 16.11C9.28 16.14 9.23 16.23 9.2 16.32C9.1 16.63 8.94 16.8 8.6 16.97C8.27 17.13 8.21 17.2 7.22 18.56C6.07 20.15 5.14 21.39 4.99 21.58C4.92 21.66 4.77 21.83 4.67 21.95C4.4 22.25 4.34 22.33 4.18 22.64C4.03 22.94 4 22.98 3.85 22.99C3.76 23 3.74 22.99 3.69 22.94Z";

export function Nostr({
  size = 24,
  color = "currentColor",
  style,
  "aria-hidden": ariaHidden,
}: {
  size?: number | undefined;
  color?: string | undefined;
  strokeWidth?: number | undefined;
  style?: StyleProp<ViewStyle>;
  "aria-hidden"?: boolean | undefined;
}) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      style={style}
      aria-hidden={ariaHidden}
    >
      <Path fill={color} d={NOSTRICH} />
    </Svg>
  );
}

export const Request = createLucideIcon("Request", [
  [
    "path",
    {
      d: "M12 3v11.8c0 1.7-.7 3.3-1.9 4.5L7 22.4 2.6 18l4.2-4.2L9.9 3.7A1.1 1.1 0 0 1 12 4Z",
      key: "left",
    },
  ],
  [
    "path",
    {
      d: "M12 3v11.8c0 1.7.7 3.3 1.9 4.5l3.1 3.1 4.4-4.4-4.2-4.2-3.1-10.1A1.1 1.1 0 0 0 12 4Z",
      key: "right",
    },
  ],
  ["path", { d: "m4.8 15.8 4.4 4.4M19.2 15.8l-4.4 4.4", key: "cuffs" }],
]);

export const MailOff = createLucideIcon("MailOff", [
  ["path", { d: "m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7", key: "flap" }],
  ["rect", { x: "2", y: "4", width: "20", height: "16", rx: "2", key: "body" }],
  ["path", { d: "M22 2 2 22", key: "slash" }],
]);

export const IdCardOff = createLucideIcon("IdCardOff", [
  ["path", { d: "M16 10h2M16 14h2", key: "lines" }],
  ["path", { d: "M6.17 15a3 3 0 0 1 5.66 0", key: "shoulders" }],
  ["circle", { cx: "9", cy: "11", r: "2", key: "head" }],
  ["rect", { x: "2", y: "5", width: "20", height: "14", rx: "2", key: "card" }],
  ["path", { d: "M22 2 2 22", key: "slash" }],
]);
