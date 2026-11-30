"use client";

import Image from "next/image";
import Link from "next/link";

import { cn } from "cn";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { createClient } from "@/lib/supabase/client";
import { clearUserDetails, useUserDetails } from "@/lib/user-details";
import {
  getMyNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  type NotificationItem,
} from "@/lib/notifications/actions";
import { allowedModules, type ModuleKey } from "@/lib/access";

import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  Clock,
  Database,
  Dot,
  FileText,
  LayoutGrid,
  LucideIcon,
  LogOut,
  Menu,
  Receipt,
  RefreshCw,
  Send,
  UserPlus,
} from "lucide-react";

export interface NavbarPreset {
  selectedModuleIndex?: number;
  selectedTabIndex?: number;
  tabs?: TabItem[];
}

export interface TabItem {
  label: string;
  href: string;
  isActive?: boolean;
}

interface ListOption {
  label: string;
  href?: string;
  icon?: LucideIcon;
  action?: () => void;
  module?: ModuleKey;
}

interface NavbarProps {
  navbarPreset?: NavbarPreset;
}

interface UserProfile {
  displayName: string;
  username: string;
  email?: string;
  description?: string;
  iconLabel?: string;
}

// How often the bell checks for new notifications while the page is open.
const NOTIFICATION_POLL_MS = 60_000;

type DayGroup = "Today" | "Yesterday" | "Earlier";
const DAY_GROUPS: DayGroup[] = ["Today", "Yesterday", "Earlier"];

function dayGroup(createdAt: string, now: Date): DayGroup {
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const t = new Date(createdAt).getTime();
  if (t >= startOfToday) return "Today";
  if (t >= startOfToday - 86_400_000) return "Yesterday";
  return "Earlier";
}

// "5m ago", then "3:14 PM" today, "Yesterday 3:14 PM", then "Nov 27".
function notificationTime(createdAt: string, now: Date): string {
  const dt = new Date(createdAt);
  const minutes = Math.floor((now.getTime() - dt.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const time = dt.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  const group = dayGroup(createdAt, now);
  if (group === "Today") return time;
  if (group === "Yesterday") return `Yesterday ${time}`;
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

const moduleOptions: ListOption[] = [
  {
    label: "Dashboard",
    href: "/dashboard",
    icon: LayoutGrid,
    module: "dashboard",
  },
  {
    label: "Donor Conversion",
    href: "/donor-conv/prospects",
    icon: UserPlus,
    module: "donor-conv",
  },
  {
    label: "Donor Retention",
    href: "/donor-retn/donors",
    icon: RefreshCw,
    module: "donor-retn",
  },
  {
    label: "Donor Care",
    href: "/donor-care/transactions",
    icon: Database,
    module: "donor-care",
  },
] as const;

const moduleOptionsPlaceholder: ListOption = {
  label: "Select Module",
  href: "#",
  icon: Menu,
} as const;

const UNITS = ["Donor Conversion", "Donor Retention", "Donor Care"] as const;

type UnitName = (typeof UNITS)[number];

const profileOptions: ListOption[] = [
  {
    label: "Logout",
    icon: LogOut,
    action: async () => {
      clearUserDetails();
      await createClient().auth.signOut();
      window.location.href = "/login";
    },
  },
] as const;

// "leon_pavino" gives "LP". A single word ("admin") gives its first two letters.
function initialsFrom(name: string): string {
  const words = name.split(/[._\-\s]+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}
function NotificationCard({
  notif,
  now,
  onOpen,
}: {
  notif: NotificationItem;
  now: Date;
  onOpen: () => void;
}) {
  const getIcon = () => {
    switch (notif.type) {
      case "assignment":
        return <UserPlus className="h-3 w-3 xl:h-3.5 xl:w-3.5" />;
      case "lapsed":
        return <AlertTriangle className="h-3 w-3 xl:h-3.5 xl:w-3.5" />;
      case "recommitted":
        return <RefreshCw className="h-3 w-3 xl:h-3.5 xl:w-3.5" />;
      case "prospect":
        return <UserPlus className="h-3 w-3 xl:h-3.5 xl:w-3.5" />;
      case "care_notice":
        return <Send className="h-3 w-3 xl:h-3.5 xl:w-3.5" />;
      case "receipt":
        return <Receipt className="h-3 w-3 xl:h-3.5 xl:w-3.5" />;
      case "proposal":
        return <FileText className="h-3 w-3 xl:h-3.5 xl:w-3.5" />;
      case "followup_due":
      case "overdue":
        return <Clock className="h-3 w-3 xl:h-3.5 xl:w-3.5" />;
      case "treasury":
        return <Database className="h-3 w-3 xl:h-3.5 xl:w-3.5" />;
      default:
        return <Bell className="h-3 w-3 xl:h-3.5 xl:w-3.5" />;
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        "group relative flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#f0eeee] bg-white px-3.5 py-3 transition hover:border-[#ded5d5] hover:bg-[#faf9f9] sm:gap-3 xl:px-4 xl:py-3.5",
        !notif.read && "shadow-2xs",
      )}
    >
      {/* Sleek compact icon container: reduced size & calibrated grey-red hue */}
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#ded5d5] bg-[#ede7e7] text-[#6e5856] shadow-2xs transition-colors group-hover:bg-[#e6dfdf] xl:h-7.5 xl:w-7.5">
        {getIcon()}
      </div>

      <div className="min-w-0 flex-1 pr-3">
        {/* Every card is exactly three lines: the title (one line), then the
            message (always two lines tall). Messages are one short sentence
            written to fit, so nothing important is cut. */}
        <div className="flex items-baseline justify-between gap-2">
          <h4
            className={cn(
              "truncate text-[12.5px] leading-snug xl:text-[13.5px]",
              notif.read
                ? "font-medium text-[#1b1c19]"
                : "font-semibold text-[#1b1c19]",
            )}
          >
            {notif.title}
          </h4>
          <span className="shrink-0 text-[10px] font-normal whitespace-nowrap text-[#8a8484] xl:text-[11px]">
            {notificationTime(notif.createdAt, now)}
          </span>
        </div>

        <p
          className="mt-1 line-clamp-2 min-h-[2lh] text-[11.5px] leading-snug break-words text-[#57423f] xl:text-[12.5px]"
          title={notif.message}
        >
          {notif.message}
        </p>
      </div>

      {/* Unread indicator red dot */}
      {!notif.read && (
        <span className="absolute top-3.5 right-3 h-1.5 w-1.5 shrink-0 rounded-full bg-[#6b0f0f]" />
      )}
    </div>
  );
}

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

export function Navbar({
  navbarPreset: {
    selectedModuleIndex = undefined,
    selectedTabIndex = 0,
    tabs = [],
  } = {},
}: NavbarProps) {
  const moduleRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  const [isModuleOpening, setIsModuleOpening] = useState(false);
  const [isModuleVisible, setIsModuleVisible] = useState(false);
  const [isProfileOpening, setIsProfileOpening] = useState(false);
  const [isProfileVisible, setIsProfileVisible] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isNotificationsExiting, setIsNotificationsExiting] = useState(false);
  const [activeTab, setActiveTab] = useState<"All" | "Unread" | "Alerts">(
    "All",
  );

  const [openUnits, setOpenUnits] = useState<Record<UnitName, boolean>>({
    "Donor Conversion": true,
    "Donor Retention": true,
    "Donor Care": true,
  });

  const toggleUnit = (unit: UnitName) => {
    setOpenUnits((prev) => ({ ...prev, [unit]: !prev[unit] }));
  };

  // Cached in the browser, so the profile is ready on the first render after a refresh.
  const { details: userDetails } = useUserDetails();
  const role = userDetails?.role ?? null;
  // Accounts with no officer_profiles row fall back to the part before the @.
  const profileName = userDetails
    ? userDetails.officerName || userDetails.email.split("@")[0]
    : null;
  const userProfile: UserProfile =
    userDetails && profileName
      ? {
          displayName: profileName,
          username: profileName,
          email: userDetails.email,
          description: userDetails.role,
          iconLabel: initialsFrom(profileName),
        }
      : {
          // Blank (not "Loading") while the details are unknown, so a refresh never
          // flashes placeholder text. The non-breaking space keeps the layout steady.
          displayName: " ",
          username: "",
          description: " ",
          iconLabel: " ",
        };

  const router = useRouter();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  // Set when notifications load: reading the clock during render breaks prerendering
  // (cacheComponents). The list is empty until then, so the placeholder is never shown.
  const [loadedAt, setNow] = useState<Date | null>(null);
  const now = loadedAt ?? new Date(0);

  // Each person's own notifications (the database returns only theirs). Loaded on
  // mount, when the panel opens, and every minute while the tab is visible.
  const loadNotifications = useCallback(() => {
    getMyNotifications()
      .then((mine) => {
        setNotifications(mine);
        setNow(new Date());
      })
      .catch((err) => console.error("Error loading notifications:", err));
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") loadNotifications();
    }, NOTIFICATION_POLL_MS);
    const first = setTimeout(loadNotifications, 0);
    const onVisible = () => {
      if (document.visibilityState === "visible") loadNotifications();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      clearTimeout(first);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadNotifications]);

  const isDivisionHead = role === "Division Head";

  const unreadCount = notifications.filter((n) => !n.read).length;

  const closeNotificationsPanel = useCallback(() => {
    setIsNotificationsExiting(true);
    setTimeout(() => {
      setIsNotificationsOpen(false);
      setIsNotificationsExiting(false);
    }, 240);
  }, []);

  const markAllAsRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    try {
      await markAllNotificationsRead();
    } catch (err) {
      console.error("Error marking all notifications read:", err);
    }
  };

  // Marks it read and goes to the record it is about.
  const openNotification = (notif: NotificationItem) => {
    if (!notif.read) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n)),
      );
      markNotificationRead(notif.id).catch((err) =>
        console.error("Error marking notification read:", err),
      );
    }
    if (notif.linkUrl) {
      closeNotificationsPanel();
      router.push(notif.linkUrl);
    }
  };

  const filteredNotifications = notifications.filter((n) => {
    if (activeTab === "Unread") return !n.read;
    if (activeTab === "Alerts") return n.isAlert;
    return true;
  });

  const byDay = (list: NotificationItem[]) =>
    DAY_GROUPS.map((label) => ({
      label,
      items: list.filter((n) => dayGroup(n.createdAt, now) === label),
    })).filter((group) => group.items.length > 0);

  useEffect(() => {
    if (!isNotificationsOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeNotificationsPanel();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isNotificationsOpen, closeNotificationsPanel]);

  // Only the modules this role may open. Cosmetic: the proxy is what enforces it.
  const visibleModules = role
    ? moduleOptions.filter(
        (option) =>
          option.module && allowedModules(role).includes(option.module),
      )
    : [];

  const selectedModule =
    selectedModuleIndex != undefined
      ? moduleOptions[selectedModuleIndex]
      : moduleOptionsPlaceholder;

  const SelectedModuleIcon = selectedModule.icon ?? Dot;

  const displayName = userProfile?.displayName
    ? userProfile.displayName
    : "Unknown Profile";

  const description = userProfile?.description
    ? userProfile.description
    : "No description";

  const iconLabel = userProfile?.iconLabel ? userProfile.iconLabel : "?";

  useEffect(() => {
    if (isModuleOpening) {
      const handlePointerDown = (event: MouseEvent) => {
        const target = event.target as Node;

        if (moduleRef.current && !moduleRef.current.contains(target))
          setIsModuleOpening(false);
      };

      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") setIsModuleOpening(false);
      };

      document.addEventListener("mousedown", handlePointerDown);
      window.addEventListener("keydown", handleKeyDown);

      return () => {
        document.removeEventListener("mousedown", handlePointerDown);
        window.removeEventListener("keydown", handleKeyDown);
      };
    }

    if (isModuleVisible) {
      const timer = setTimeout(() => {
        setIsModuleVisible(false);
      }, 160);

      return () => clearTimeout(timer);
    }
  }, [isModuleOpening, isModuleVisible]);

  useEffect(() => {
    if (isProfileOpening) {
      const handlePointerDown = (event: MouseEvent) => {
        const target = event.target as Node;

        if (profileRef.current && !profileRef.current.contains(target))
          setIsProfileOpening(false);
      };

      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") setIsProfileOpening(false);
      };

      document.addEventListener("mousedown", handlePointerDown);
      window.addEventListener("keydown", handleKeyDown);

      return () => {
        document.removeEventListener("mousedown", handlePointerDown);
        window.removeEventListener("keydown", handleKeyDown);
      };
    }

    if (isProfileVisible) {
      const timer = setTimeout(() => {
        setIsProfileVisible(false);
      }, 160);

      return () => clearTimeout(timer);
    }
  }, [isProfileOpening, isProfileVisible]);

  return (
    <header className="bg-surface-white">
      <div className="border-border-strong flex items-center gap-10 border-b px-4 py-2">
        <div
          onClick={() => {
            window.location.href = "/dashboard";
          }}
          className="flex cursor-pointer items-center gap-2.5"
        >
          {/* Maroon square with rounded corners and white Caritas Manila logo on top */}
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[#6B0F0F] p-1 shadow-sm">
            <Image
              src="/caritas_nav.png"
              alt="Caritas Manila Logo"
              width={24}
              height={24}
              className="h-6 w-6 object-contain"
              priority
              unoptimized
            />
          </div>
          <div className="flex flex-col justify-center leading-tight">
            <p className="text-text-primary text-[85%] leading-[1.25] font-semibold whitespace-nowrap xl:text-[87.5%]">
              Caritas Manila
            </p>
            <p className="text-text-secondary text-[72%] leading-[1.25] font-normal whitespace-nowrap xl:text-[75%]">
              FSD Donor System
            </p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              if (isNotificationsOpen) {
                closeNotificationsPanel();
              } else {
                setIsNotificationsOpen(true);
                loadNotifications();
              }
            }}
            className={cn(
              "hover:bg-surface-soft-hover text-text-primary relative flex h-9 w-9 cursor-pointer items-center justify-center self-center rounded-[6px] transition-colors",
              isNotificationsOpen && "bg-surface-soft text-[#6b0f0f]",
            )}
            aria-label="View notifications"
            aria-expanded={isNotificationsOpen}
          >
            <Bell className="text-text-secondary h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-[#6b0f0f]" />
            )}
          </button>
          <div
            className="bg-border-strong my-2 w-[1px] self-stretch"
            aria-hidden="true"
          />
          <div ref={profileRef} className="relative">
            <button
              type="button"
              onClick={() => {
                if (isProfileOpening) {
                  setIsProfileOpening(false);
                } else {
                  setIsProfileOpening(true);
                  setIsProfileVisible(true);
                }
              }}
              className="hover:bg-surface-soft-hover flex cursor-pointer items-center self-center rounded-[6px] px-2 py-1.5"
            >
              <p className="bg-brand-50 text-brand-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[0.75rem] font-bold">
                {iconLabel}
              </p>
              <div className="ml-1.5 flex flex-col items-start leading-[1.3]">
                <p className="text-text-primary max-w-40 truncate text-[0.75rem] font-medium whitespace-nowrap">
                  {displayName}
                </p>
                <p className="text-text-secondary max-w-40 truncate text-[0.7rem] whitespace-nowrap">
                  {userProfile.email ?? description}
                </p>
              </div>
              <ChevronDown
                className={cn(
                  "text-text-secondary ml-5 h-4 w-4 shrink-0 duration-150",
                  isProfileOpening && "rotate-180",
                )}
              />
            </button>
            {isProfileVisible && (
              <div
                className={cn(
                  "scrollbar-primary bg-surface-white overflow-0 border-border-soft absolute top-[calc(100%+1px)] right-0 z-20 max-h-100 w-64 overflow-hidden rounded-[6px] border shadow-lg",
                  isProfileOpening ? "popup-in-tr" : "popup-out-tr",
                )}
              >
                {profileOptions.map((option) => {
                  const Icon = option.icon ?? Dot;

                  return (
                    <div
                      key={option.label}
                      onClick={() => {
                        setIsProfileOpening(false);
                        option.action?.();
                      }}
                      className={cn(
                        "hover:bg-surface-soft-hover text-text-primary flex cursor-pointer items-center gap-2 px-3 py-1.5",
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <p className="truncate text-[0.85rem]">{option.label}</p>
                    </div>
                  );
                })}
                <div className="border-border-strong flex flex-col items-start border-t px-3 py-2">
                  <p className="text-text-primary text-[0.8rem] leading-[1.3] font-medium break-words">
                    {displayName}
                  </p>
                  {userProfile.email && (
                    <p className="text-text-muted pb-1 text-[0.75rem] break-all">
                      {userProfile.email}
                    </p>
                  )}
                  <p className="text-text-secondary text-[0.75rem] text-wrap">
                    {description}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="border-border-strong flex items-center border-b px-4 py-1.5">
        <div
          ref={moduleRef}
          className="border-border-strong relative flex items-center border-r pr-4"
        >
          <button
            type="button"
            onClick={() => {
              if (isModuleOpening) {
                setIsModuleOpening(false);
              } else {
                setIsModuleOpening(true);
                setIsModuleVisible(true);
              }
            }}
            className="hover:bg-surface-soft-hover text-text-primary flex max-w-60 cursor-pointer items-center gap-2 rounded-[6px] bg-transparent px-2 py-1 text-[80%] font-semibold xl:text-[84%] 2xl:text-[87.5%]"
          >
            <SelectedModuleIcon className="text-brand-primary h-4 w-4 shrink-0" />
            <p className="truncate">{selectedModule.label}</p>
            <ChevronDown
              className={cn(
                "text-text-secondary h-3.5 w-3.5 shrink-0 duration-150",
                isModuleOpening && "rotate-180",
              )}
            />
          </button>
          {isModuleVisible && (
            <div
              className={cn(
                "scrollbar-primary bg-surface-white border-border-soft absolute top-[calc(100%+1px)] left-0 z-20 max-h-100 max-w-75 overflow-auto rounded-[6px] border text-[80%] shadow-lg xl:text-[84%] 2xl:text-[87.5%]",
                isModuleOpening ? "popup-in" : "popup-out",
              )}
            >
              <div className="w-max">
                {visibleModules.map((option) => {
                  const Icon = option.icon ?? Dot;
                  const isSelected = option.label === selectedModule.label;

                  return (
                    <Link
                      key={option.label}
                      href={option.href ?? "#"}
                      onClick={() => setIsModuleOpening(false)}
                    >
                      <div
                        className={cn(
                          "text-text-primary flex items-center gap-2.5 px-3 py-2.5",
                          isSelected
                            ? "bg-brand-100 text-brand-primary"
                            : "hover:bg-surface-soft-hover",
                        )}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <p className="font-medium whitespace-nowrap">
                          {option.label}
                        </p>
                        {isSelected && (
                          <Check className="text-brand-primary ml-auto h-4 w-4 shrink-0" />
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        {tabs.length > 0 && (
          <nav className="ml-4 flex flex-1 items-center gap-1 whitespace-nowrap">
            {tabs.map((tab, index) => {
              const isActiveTab = index === selectedTabIndex;

              return (
                <Link
                  key={tab.label}
                  href={tab.href}
                  className={cn(
                    "relative flex max-w-[18.75rem] cursor-pointer rounded-[6px] px-3 py-1 text-[80%] font-medium xl:text-[84%] 2xl:text-[87.5%]",
                    isActiveTab
                      ? "text-brand-primary font-semibold"
                      : "text-text-primary hover:bg-surface-soft-hover",
                  )}
                >
                  <p className="truncate">{tab.label}</p>
                  {isActiveTab && (
                    <p className="bg-brand-primary absolute right-0 -bottom-[0.38rem] left-0 h-[2px]" />
                  )}
                </Link>
              );
            })}
          </nav>
        )}
      </div>

      {/* 13.1_NOTIFICATIONS PANEL - SLIDE-OVER FROM RIGHT */}
      {isNotificationsOpen && (
        <div className="fixed inset-0 z-50 overflow-hidden">
          {/* Backdrop overlay */}
          <div
            className={cn(
              "fixed inset-0 bg-black/40 backdrop-blur-xs transition-opacity duration-240",
              isNotificationsExiting
                ? "opacity-0"
                : "animate-in fade-in opacity-100 duration-200",
            )}
            onClick={closeNotificationsPanel}
          />

          {/* Right Slide-over Panel (25% screen width, protected min-width on narrow screens) */}
          <div
            className={cn(
              "fixed inset-y-0 right-0 z-50 flex flex-col border-l border-[#e3dfdf] bg-white shadow-2xl transition-transform duration-240 ease-out",
              "w-[25vw] max-w-full min-w-[320px] sm:min-w-[340px]",
              isNotificationsExiting
                ? "translate-x-full"
                : "animate-in slide-in-from-right translate-x-0 duration-240",
            )}
            style={{ fontFamily: "var(--font-poppins), sans-serif" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex h-[56px] shrink-0 items-center border-b border-[#e3dfdf] bg-white px-4 sm:px-5 xl:h-[62px] xl:px-6">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={closeNotificationsPanel}
                  className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[#5c5757] transition hover:bg-[#f0eeee] hover:text-[#1c1a1a] xl:h-8 xl:w-8"
                  aria-label="Close notifications panel"
                >
                  <ArrowRight className="h-4 w-4 xl:h-4.5 xl:w-4.5" />
                </button>
                <h2 className="truncate text-[15px] font-bold text-[#1b1c19] xl:text-[17px]">
                  Notifications
                </h2>
              </div>
            </div>

            {/* Filter Tabs */}
            <div className="flex h-[42px] shrink-0 items-center justify-between gap-2 border-b border-[#e3dfdf] bg-white px-4 sm:px-5 xl:h-[46px] xl:px-6">
              <div className="flex shrink-0 items-center gap-3.5 sm:gap-4.5">
                {(["All", "Unread", "Alerts"] as const).map((tab) => {
                  const isActive = activeTab === tab;
                  const count =
                    tab === "All"
                      ? notifications.length
                      : tab === "Unread"
                        ? unreadCount
                        : notifications.filter((n) => n.isAlert).length;

                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setActiveTab(tab)}
                      className={cn(
                        "relative flex cursor-pointer items-center gap-1.5 py-2 text-[12px] whitespace-nowrap transition-colors xl:text-[13px]",
                        isActive
                          ? "border-b-2 border-[#6b0f0f] font-semibold text-[#6b0f0f]"
                          : "border-b-2 border-transparent text-[#5f5e5e] hover:text-[#1b1c19]",
                      )}
                    >
                      <span>{tab}</span>
                      <span
                        className={cn(
                          "py-0.2 rounded-full px-1.5 text-[9.5px] xl:text-[10px]",
                          isActive
                            ? "bg-[#ede7e7] font-semibold text-[#6e5856]"
                            : "bg-[#f0eeee] text-[#5c5757]",
                        )}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllAsRead}
                  className="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] font-medium whitespace-nowrap text-[#6b0f0f] transition hover:text-[#520b0b] xl:text-[12px]"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  <span>Mark all read</span>
                </button>
              )}
            </div>

            {/* Scrollable Notifications List */}
            <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-4 sm:px-5 xl:px-6">
              {filteredNotifications.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 text-center text-[#5c5757]">
                  <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-[#ede7e7] text-[#6e5856]">
                    <Bell className="h-4 w-4" />
                  </div>
                  <p className="text-[13px] font-medium text-[#1b1c19] xl:text-[14px]">
                    No notifications
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#5c5757] xl:text-[12px]">
                    {activeTab === "Unread"
                      ? "You've read all your notifications."
                      : activeTab === "Alerts"
                        ? "Nothing needs urgent attention."
                        : "Hand-offs, reminders and alerts for your work appear here."}
                  </p>
                </div>
              ) : isDivisionHead ? (
                /* PLAIN TEXT UNIT HEADERS WITH DROPDOWN ICONS (FSD Division Head only) */
                <div className="space-y-4">
                  {UNITS.map((unit, index) => {
                    const unitNotifs = filteredNotifications.filter(
                      (n) => n.module === unit,
                    );
                    const unitUnreadCount = notifications.filter(
                      (n) => n.module === unit && !n.read,
                    ).length;
                    const isOpen = openUnits[unit];

                    return (
                      <div
                        key={unit}
                        className={cn(
                          "transition-all",
                          index < UNITS.length - 1 &&
                            "border-b border-[#f0eeee] pb-4",
                        )}
                      >
                        {/* Plain text header with dropdown icon */}
                        <button
                          type="button"
                          onClick={() => toggleUnit(unit)}
                          className="group flex w-full cursor-pointer items-center justify-between py-1 text-left transition select-none"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-[13.5px] font-bold tracking-tight text-[#1b1c19] transition-colors group-hover:text-[#6b0f0f] xl:text-[14.5px]">
                              {unit}
                            </span>
                            <ChevronDown
                              className={cn(
                                "h-4 w-4 shrink-0 text-[#5c5757] transition-transform duration-200 group-hover:text-[#6b0f0f]",
                                !isOpen && "-rotate-90",
                              )}
                            />
                          </div>

                          <div className="ml-2 flex shrink-0 items-center gap-1.5">
                            {unitUnreadCount > 0 && (
                              <span className="h-1.5 w-1.5 rounded-full bg-[#6b0f0f]" />
                            )}
                            <span className="text-[11px] font-normal text-[#8a8484] xl:text-[12px]">
                              ({unitNotifs.length})
                            </span>
                          </div>
                        </button>

                        {/* Unenclosed direct card list */}
                        {isOpen && (
                          <div className="space-y-3 pt-2.5">
                            {unitNotifs.length === 0 ? (
                              <p className="py-1 text-[11.5px] text-[#8a8484] italic">
                                No notifications in this unit.
                              </p>
                            ) : (
                              byDay(unitNotifs).map((group) => (
                                <div key={group.label}>
                                  <h4 className="mb-1.5 text-[9.5px] font-bold tracking-wider text-[#8a8484] uppercase xl:text-[10px]">
                                    {group.label}
                                  </h4>
                                  <div className="space-y-2">
                                    {group.items.map((notif) => (
                                      <NotificationCard
                                        key={notif.id}
                                        notif={notif}
                                        now={now}
                                        onOpen={() => openNotification(notif)}
                                      />
                                    ))}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* REGULAR UNIT OFFICER FEED (Single Unit Timeline) */
                byDay(filteredNotifications).map((group) => (
                  <div key={group.label}>
                    <h3 className="mb-2 text-[10px] font-bold tracking-wider text-[#57423f] uppercase xl:text-[11px]">
                      {group.label}
                    </h3>
                    <div className="space-y-2">
                      {group.items.map((notif) => (
                        <NotificationCard
                          key={notif.id}
                          notif={notif}
                          now={now}
                          onOpen={() => openNotification(notif)}
                        />
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
