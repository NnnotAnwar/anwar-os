// The app's icon set: Phosphor, bold weight (Planuj Glass). The SSR build has no
// React context, so these work in Server and Client Components alike.
// Names mirror the ones the code already used, so call sites stay readable.
import type { ComponentType, SVGProps } from "react"
import * as P from "@phosphor-icons/react/ssr"
import type { IconProps } from "@phosphor-icons/react"

export type AppIcon = ComponentType<{ className?: string } & Omit<SVGProps<SVGSVGElement>, "ref">>

function bold(Icon: ComponentType<IconProps>, weight: IconProps["weight"] = "bold"): AppIcon {
  function AppIconComponent(props: { className?: string } & Omit<SVGProps<SVGSVGElement>, "ref">) {
    return <Icon weight={weight} aria-hidden={props["aria-label"] ? undefined : true} {...(props as IconProps)} />
  }
  AppIconComponent.displayName = `Icon(${Icon.displayName ?? "Phosphor"})`
  return AppIconComponent
}

export const ArrowLeft = bold(P.ArrowLeft)
export const ArrowUpRight = bold(P.ArrowUpRight)
export const Calculator = bold(P.Calculator)
export const CalendarDays = bold(P.CalendarBlank)
export const Check = bold(P.Check)
export const CheckIcon = Check
export const ChevronRightIcon = bold(P.CaretRight)
export const CircleCheckIcon = bold(P.CheckCircle, "fill")
export const CornerDownLeft = bold(P.ArrowElbowDownLeft)
export const Delete = bold(P.Backspace)
export const FileText = bold(P.FileText)
export const Flame = bold(P.Fire)
export const InfoIcon = bold(P.Info, "fill")
export const Loader2Icon = bold(P.CircleNotch)
export const LogOut = bold(P.SignOut)
export const Monitor = bold(P.Monitor)
export const Moon = bold(P.Moon)
export const NotebookPen = bold(P.NotePencil)
export const OctagonXIcon = bold(P.WarningOctagon, "fill")
export const Pin = bold(P.PushPin)
export const PinOff = bold(P.PushPinSlash)
export const Plus = bold(P.Plus)
export const RotateCcw = bold(P.ArrowCounterClockwise)
export const Search = bold(P.MagnifyingGlass)
export const SearchIcon = Search
export const Settings = bold(P.GearSix)
export const Sigma = bold(P.Sigma)
export const Sun = bold(P.Sun)
export const Trash2 = bold(P.Trash)
export const TrendingUp = bold(P.TrendUp)
export const TriangleAlertIcon = bold(P.Warning, "fill")
export const X = bold(P.X)
export const Smiley = bold(P.Smiley)
export const FilePlus = bold(P.FilePlus)
export const MoveInto = bold(P.ArrowSquareIn)
export const XIcon = X

// links + feedback
export const LinkIcon = bold(P.LinkSimple)
export const Globe = bold(P.Globe)
export const Lock = bold(P.LockSimple)
export const Bookmark = bold(P.BookmarkSimple)
export const BookmarkFilled = bold(P.BookmarkSimple, "fill")
export const Pencil = bold(P.PencilSimple)
export const ExternalLink = bold(P.ArrowSquareOut)
export const Tag = bold(P.Tag)
export const Refresh = bold(P.ArrowClockwise)
export const MessageSquare = bold(P.ChatCircleText)
export const Inbox = bold(P.Tray)
export const ShieldWarning = bold(P.ShieldWarning)
export const Send = bold(P.PaperPlaneTilt)
export const CheckCircle = bold(P.CheckCircle, "fill")

// Public face: cv, projects, ideas, public site.
export const ArrowDown = bold(P.ArrowDown)
export const ArrowRight = bold(P.ArrowRight)
export const ArrowUp = bold(P.ArrowUp)
export const Briefcase = bold(P.Briefcase)
export const ChatText = bold(P.ChatText)
export const Code = bold(P.Code)
export const Eye = bold(P.Eye)
export const EyeSlash = bold(P.EyeSlash)
export const IdCard = bold(P.IdentificationCard)
export const Lightbulb = bold(P.Lightbulb)
export const PlayCircle = bold(P.PlayCircle)
export const Printer = bold(P.Printer)
export const StarFill = bold(P.Star, "fill")

// files module
export const Folder = bold(P.Folder)
export const FolderOpen = bold(P.FolderOpen)
export const FolderPlus = bold(P.FolderPlus)
export const FolderDuo = bold(P.Folder, "duotone")
export const Upload = bold(P.UploadSimple)
export const CloudUpload = bold(P.CloudArrowUp, "duotone")
export const Download = bold(P.DownloadSimple)
export const FileIcon = bold(P.File)
export const FileImage = bold(P.FileImage)
export const FilePdf = bold(P.FilePdf)
export const FileZip = bold(P.FileZip)
export const FileDoc = bold(P.FileDoc)
export const FileXls = bold(P.FileXls)
export const FilePpt = bold(P.FilePpt)
export const FileCsv = bold(P.FileCsv)
export const FileTxt = bold(P.FileTxt)
export const FileMd = bold(P.FileMd)
export const MoreHorizontal = bold(P.DotsThree)
export const House = bold(P.HouseSimple)

// calendar module
export const ChevronLeft = bold(P.CaretLeft)
export const ChevronRight = ChevronRightIcon
export const ChevronDown = bold(P.CaretDown)
export const MapPin = bold(P.MapPin)
export const Bell = bold(P.Bell)
export const Repeat = bold(P.Repeat)
export const Copy = bold(P.Copy)
export const Gift = bold(P.Gift)
export const Flag = bold(P.Flag)
export const Rss = bold(P.Rss)
export const CalendarPlus = bold(P.CalendarPlus)
export const CalendarDuo = bold(P.CalendarBlank, "duotone")
export const Clock = bold(P.Clock)

// shell
export const SunHorizon = bold(P.SunHorizon)
export const DotsGrid = bold(P.DotsNine)

// services
export const SquaresFour = bold(P.SquaresFour)
export const Star = bold(P.Star)
export const Hammer = bold(P.Hammer)
export const Compass = bold(P.Compass)
export const ListBullets = bold(P.ListBullets)
export const Rows = bold(P.Rows)
export const SignIn = bold(P.SignIn)

// sign-in methods
export const Fingerprint = bold(P.Fingerprint)
export const KeyIcon = bold(P.Key)
export const PasswordIcon = bold(P.Password)
export const ShieldCheck = bold(P.ShieldCheck)
// tasks + inbox
export const ListChecks = bold(P.ListChecks)
export const TrayArrowDown = bold(P.TrayArrowDown)
export const GripVertical = bold(P.DotsSixVertical)
export const TextAlignLeft = bold(P.TextAlignLeft)
export const CalendarX = bold(P.CalendarX)
export const CalendarCheck = bold(P.CalendarCheck)
export const Keyboard = bold(P.Keyboard)
export const Couch = bold(P.Couch)
export const ArrowBendUpRight = bold(P.ArrowBendUpRight)
// daily modules: lists, board, editor, empty states
export const Kanban = bold(P.Kanban)
export const TextBold = bold(P.TextB)
export const TextItalic = bold(P.TextItalic)
export const CheckSquare = bold(P.CheckSquare)
export const NotePencilDuo = bold(P.NotePencil, "duotone")
export const LinkDuo = bold(P.LinkSimple, "duotone")
export const LightbulbDuo = bold(P.Lightbulb, "duotone")
export const SearchDuo = bold(P.MagnifyingGlass, "duotone")
// budget
export const Wallet = bold(P.Wallet)
export const PiggyBank = bold(P.PiggyBank)
export const Bank = bold(P.Bank)
export const Target = bold(P.Target)
export const ArrowsLeftRight = bold(P.ArrowsLeftRight)
export const Receipt = bold(P.Receipt)
export const ChartLineUp = bold(P.ChartLineUp)
export const Coins = bold(P.Coins)
export const HandCoins = bold(P.HandCoins)
export const Money = bold(P.Money)
export const Password = bold(P.Password)
export const Quotes = bold(P.Quotes)
export const ImageSquareSwap = bold(P.Image)
export const Island = bold(P.Island)
export const TextT = bold(P.TextT)
export const IdentificationCard = bold(P.IdentificationCard)
export const Hash = bold(P.Hash)
export const Database = bold(P.Database)
export const Palette = bold(P.Palette)
export const FileSvg = bold(P.FileSvg)
export const Ruler = bold(P.Ruler)
export const UserFocus = bold(P.UserFocus)
export const Pause = bold(P.Pause)
export const Play = bold(P.Play)
// osbot
export const TelegramLogo = bold(P.TelegramLogo)
// public site: header menu, case studies, tools
export const MenuIcon = bold(P.List)
export const TableIcon = bold(P.Table)
export const ChartLine = bold(P.ChartLine)
export const Hourglass = bold(P.HourglassMedium)
export const SidebarIcon = bold(P.SidebarSimple)
export const DownloadLine = bold(P.ArrowLineDown)
export const Heart = bold(P.Heart)
export const Question = bold(P.Question)
// pwa
export const DeviceMobile = bold(P.DeviceMobile)
export const ShareIos = bold(P.Export)
export const PlusSquare = bold(P.PlusSquare)
export const Lightning = bold(P.Lightning)
// ops + bots
export const Pulse = bold(P.Pulse)
export const Robot = bold(P.Robot)
export const StopIcon = bold(P.Stop)
export const Rocket = bold(P.Rocket)
export const Terminal = bold(P.TerminalWindow)
export const Cpu = bold(P.Cpu)
export const MemoryIcon = bold(P.Memory)
export const Plugs = bold(P.Plugs)
export const History = bold(P.ClockCounterClockwise)
// ops: Server section + alerts
export const HardDrive = bold(P.HardDrive)
export const Gauge = bold(P.Gauge)
export const Cube = bold(P.Cube)
export const CloudCheck = bold(P.CloudCheck)
export const Certificate = bold(P.Certificate)
export const HardDrives = bold(P.HardDrives)
export const BellSlash = bold(P.BellSlash)
export const PenNib = bold(P.PenNib)
export const DeviceTablet = bold(P.DeviceTablet)
export const ChartBar = bold(P.ChartBar)
// assistant + receipt photos
export const Sparkle = bold(P.Sparkle)
export const Camera = bold(P.Camera)
export const ImageSquare = bold(P.ImageSquare)
// offline mode
export const CloudSlash = bold(P.CloudSlash)
export const CloudArrowUp = bold(P.CloudArrowUp)
export const WarningCircle = bold(P.WarningCircle)
// habits
export const Plant = bold(P.Plant)
export const Archive = bold(P.Archive)
// goals
export const Minus = bold(P.Minus)
// contact form
export const Envelope = bold(P.Envelope)
export const ArrowBendUpLeft = bold(P.ArrowBendUpLeft)
// journal
export const BookOpenText = bold(P.BookOpenText)
// media (books & films)
export const Books = bold(P.Books)
export const BookOpen = bold(P.BookOpen)
export const FilmSlate = bold(P.FilmSlate)
export const Television = bold(P.TelevisionSimple)
// documents
export const Stamp = bold(P.Stamp)
export const IdentificationBadge = bold(P.IdentificationBadge)
export const AirplaneTilt = bold(P.AirplaneTilt)
export const Car = bold(P.Car)
export const FirstAid = bold(P.FirstAid)
export const Paperclip = bold(P.Paperclip)
export const ArrowsClockwise = bold(P.ArrowsClockwise)
export const CornersOut = bold(P.CornersOut)
export const Scan = bold(P.Scan)
export const Crop = bold(P.Crop)
// ops: error log + restore drill
export const Bug = bold(P.Bug)
export const ClockCounterClockwise = bold(P.ClockCounterClockwise)
// public site: Buy Me a Coffee
export const Coffee = bold(P.Coffee)
// people
export const AddressBook = bold(P.AddressBook)
export const Cake = bold(P.Cake)
export const ChatsCircle = bold(P.ChatsCircle)
// maintenance
export const Wrench = bold(P.Wrench)
export const ClipboardText = bold(P.ClipboardText)
export const Alarm = bold(P.Alarm)
export const SkipForward = bold(P.SkipForward)
// loans
export const Handshake = bold(P.Handshake)
// tax
export const Scales = bold(P.Scales)
// trips
export const SuitcaseRolling = bold(P.SuitcaseRolling)
export const Bed = bold(P.Bed)
export const Train = bold(P.Train)
export const Ticket = bold(P.Ticket)
export const Backpack = bold(P.Backpack)
// transport
export const Tram = bold(P.Tram)
export const Bus = bold(P.Bus)
export const Wheelchair = bold(P.Wheelchair)
export const Snowflake = bold(P.Snowflake)
// parcels
export const Package = bold(P.Package)
export const Truck = bold(P.Truck)
export const Storefront = bold(P.Storefront)
