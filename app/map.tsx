import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Pressable,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Switch,
  Text,
  View,
  useWindowDimensions,
  type HostInstance,
  type ScrollViewInstance,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { WebView as NativeWebView, type WebViewMessageEvent } from "react-native-webview";
import { MaterialIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { checkAndPrompt, updateLabel } from "@/lib/updates";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Location from "expo-location";
import useThemeManager from "@/hooks/useThemeManager";
import { useAvatars } from "@/hooks/useAvatars";
import { useWebSocketContext } from "@/context/WebSocket";
import Avatar from "@/components/Avatar";
import StartScreen from "@/components/StartScreen";
import TimelinePanel from "@/components/TimelinePanel";
import TimelineSharingPanel from "@/components/TimelineSharingPanel";
import { panelSnaps } from "@/lib/sheetSnap";
import PasswordForm from "@/components/PasswordForm";
import HideSection from "@/components/HideSection";
import MyDevicesSection from "@/components/MyDevicesSection";
import DeveloperSection from "@/components/DeveloperSection";
import FindSheet from "@/components/FindSheet";
import PlaceSearch from "@/components/PlaceSearch";
import RideSheet from "@/components/RideSheet";
import { FIND_MESSAGES, reduceFind, type FindFix, type FindState } from "@/lib/find";
import { startNearby, type NearbyReading, type NearbyState } from "@/lib/nearby";
import { LiveUpdater, hideLive, liveAvailable, liveContent, onLiveStop, showLive } from "@/lib/live";
import ProfileForm from "@/components/ProfileForm";
import GroupsPanel from "@/components/GroupsPanel";
import InviteCodesPanel from "@/components/InviteCodesPanel";
import NotificationsPanel from "@/components/NotificationsPanel";
import AlertsPanel from "@/components/AlertsPanel";
import { takeFindRequest } from "@/lib/findInbox";
import { onSheetRequest, takeRequestedSheet } from "@/lib/sheetRequest";
import { onReviewRequest, takeRequestedReview, type ReviewTarget } from "@/lib/review";
import AvatarCropper from "@/components/AvatarCropper";
import { askPhotoChoice } from "@/lib/photoMenu";
import BatteryBadge, { batteryLabel } from "@/components/BatteryBadge";
import { logout as signOut } from "@/lib/logout";
import { onRide, takeRide } from "@/lib/rideInbox";
import { sendRideAnswer } from "@/lib/ridePush";
import { isStaleRide, type RideQuestion } from "@/lib/rides";
import { timeAgo } from "@/lib/time";
import { pinKinds } from "@/lib/mapPins";
import { pickPhoto, removeAvatar, renderAvatar, uploadAvatar, type Photo } from "@/lib/avatar";
import type { CropRect } from "@/lib/crop";
import {
  DEVICE_ICONS,
  STATE_COLORS,
  batteryOf,
  deviceKey,
  freshness,
  groupPeople,
  isOwnDevice,
  statusText,
  typeOf,
  type Device,
  type Person,
} from "@/lib/devices";
import { deviceAltitude, formatAltitude } from "@/lib/altitude";
import { buildMapHtml } from "@/lib/mapHtml";
import { readCredentials, socket, type StoredCredentials } from "@/lib/socket";
import { saveCredentials, updateStoredUser } from "@/lib/credentials";
import {
  fetchGroups,
  fetchInvites,
  fetchMe,
  getTimelineSharing,
  fetchNotifications,
  markNotificationsRead,
  fetchServerStatus,
  getAlerts,
  getReviewNotifications,
  setReviewNotifications,
  setPrimaryDeviceRequest,
  pingDeviceRequest,
  type AppNotification,
  type Group,
  type Invite,
  type User,
} from "@/lib/api";
import { knownNotifications, notificationPerson, unreadCount, unreadIds } from "@/lib/notifications";
import TourOverlay, { type TourRect } from "@/components/TourOverlay";
import SetupBanner from "@/components/SetupBanner";
import {
  accountKey,
  dashboardUrl,
  finishTour,
  loadLocalTour,
  onScreen,
  scrollToShow,
  showSetupBanner,
  tourInterrupted,
  tourMayOpen,
  tourSeen,
  tourSteps,
  type Rect,
  type TourTarget,
} from "@/lib/tour";
import {
  badgeText,
  filterByGroup,
  loadGroupFilter,
  pendingCount,
  resolveGroupFilter,
  saveGroupFilter,
  showGroupChips,
} from "@/lib/groups";
import {
  REPORTING_PRESETS,
  getMap3d,
  getReportingPreset,
  loadSettings,
  setMap3d,
  setReportingPreset,
  type ReportingPreset,
} from "@/lib/settings";

type MapWebViewHandle = { postMessage: (message: string) => void };
type MapWebViewProps = {
  ref?: React.Ref<MapWebViewHandle>;
  source: { html: string };
  style: StyleProp<ViewStyle>;
  onLoad: () => void;
  originWhitelist: string[];
  geolocationEnabled: boolean;
  onMessage: (event: WebViewMessageEvent) => void;
};

// The package's own props type collapses to never with this TypeScript version.
const WebView = NativeWebView as unknown as React.ComponentType<MapWebViewProps>;

// Controls of the tour that sit further down the settings, and the round ones.
const TOUR_SCROLLED: TourTarget[] = ["groupsEntry", "alertsEntry", "inviteCodesEntry", "presets", "reviewEntry", "sharingEntry"];
const ROUND_TARGETS: TourTarget[] = ["timelineButton", "settingsButton", "findButton", "refreshButton"];

type Sheet = "devices" | "settings" | "groups" | "inviteCodes" | "notifications" | "find" | "ride" | "timelineSharing" | "alerts" | null;

export default function MapScreen() {
  const theme = useThemeManager();
  const c = theme.colors;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { emit, addMessageListener, isConnected } = useWebSocketContext();

  const webviewRef = useRef<MapWebViewHandle>(null);
  const [webViewLoaded, setWebViewLoaded] = useState(false);
  const [minLoadingTimeFinished, setMinLoadingTimeFinished] = useState(false);
  const [devices, setDevices] = useState<Device[]>([]);
  const [creds, setCreds] = useState<StoredCredentials | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  // A tapped notification opens the sheet it is about, also when it started the app.
  useEffect(() => {
    const waiting = takeRequestedSheet();
    if (waiting) setSheet(waiting);
    return onSheetRequest((requested) => {
      takeRequestedSheet();
      setSheet(requested);
    });
  }, []);
  // A tapped review push opens its period over the map, also when it started the app.
  useEffect(() => {
    const waiting = takeRequestedReview();
    if (waiting) openReviewRef.current(waiting);
    return onReviewRequest(() => {
      const target = takeRequestedReview();
      if (target) openReviewRef.current(target);
    });
  }, []);
  // A find request that came in before this screen was mounted.
  useEffect(() => {
    const waiting = takeFindRequest();
    if (!waiting) return;
    setFind((current) => reduceFind(current, waiting));
    setSheet("find");
  }, []);
  // "Are you on Bus 10?": from the socket, a push or a tapped notification, also one that came before
  // this screen was mounted. It waits while another sheet is open (a search, the settings) and shows
  // once that one closes, unless it is too old by then. A newer question takes the place of a waiting one.
  const [ride, setRide] = useState<RideQuestion | null>(null);
  const [pendingRide, setPendingRide] = useState<RideQuestion | null>(null);
  useEffect(() => {
    const queue = (question: RideQuestion) => {
      takeRide();
      setPendingRide(question);
    };
    const waiting = takeRide();
    if (waiting) setPendingRide(waiting);
    return onRide(queue);
  }, []);
  // The first-login tour: wanted once the server's account says it was not seen yet, open while
  // nothing else is in front of the map. A ride question waits for it like for a sheet.
  const [tourWanted, setTourWanted] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourIndex, setTourIndex] = useState(0);
  const [setupDismissed, setSetupDismissed] = useState(false);
  useEffect(() => {
    if (sheet !== null || tourOpen || !pendingRide) return;
    setPendingRide(null);
    if (isStaleRide(pendingRide, Date.now())) return;
    setRide(pendingRide);
    setSheet("ride");
  }, [sheet, tourOpen, pendingRide]);
  // Another sheet that takes over from an unanswered question (a find request) hands it back to wait;
  // a question swiped away is gone.
  const previousSheet = useRef<Sheet>(null);
  useEffect(() => {
    const before = previousSheet.current;
    previousSheet.current = sheet;
    if (before !== "ride" || sheet === "ride") return;
    if (sheet !== null && ride) setPendingRide((current) => current ?? ride);
    setRide(null);
  }, [sheet, ride]);
  const [updateNote, setUpdateNote] = useState<string | null>(null);
  // "Server v1.4.0 · 21a136a", under the app version in the settings.
  const [serverLabel, setServerLabel] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  // The device being asked for a fresh position, and a short note under its row when it could not be.
  const [pinging, setPinging] = useState<string | null>(null);
  const [pingNote, setPingNote] = useState<{ key: string; text: string } | null>(null);
  const pingNoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (pingNoteTimer.current) clearTimeout(pingNoteTimer.current);
    },
    []
  );
  const [editingProfile, setEditingProfile] = useState(false);
  const [groups, setGroups] = useState<Group[]>([]);
  // Until the first answer groups is a placeholder, not "in no group".
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  // The ones that were unread when the sheet opened keep their dot while it stays open.
  const [freshNotes, setFreshNotes] = useState<number[]>([]);
  const [invitesEnabled, setInvitesEnabled] = useState(false);
  // Only servers with arrival alerts get the entry; an older one answers 404.
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  // The weekly review notification switch; null while the server has no reviews (404), which also
  // keeps the review entries away.
  const [reviewNotify, setReviewNotify] = useState<boolean | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [foundAvatars, setFoundAvatars] = useState<string[]>([]);
  const [groupFilter, setGroupFilter] = useState<number | null>(null);
  const [cropPhoto, setCropPhoto] = useState<Photo | null>(null);
  const [timelineOpen, setTimelineOpen] = useState(false);
  // Only servers that can share timelines get the entry; an older one answers 404.
  const [sharingEnabled, setSharingEnabled] = useState(false);
  const [panelRest, setPanelRest] = useState<number | null>(null);
  const [mapTap, setMapTap] = useState<{ index: number; n: number } | null>(null);
  const [preset, setPreset] = useState<ReportingPreset>(getReportingPreset());
  const [map3d, setMap3dShown] = useState(getMap3d());
  // "Find me": the running search, my own fix and where my phone points while it runs.
  const [find, setFind] = useState<FindState | null>(null);
  const [myFix, setMyFix] = useState<FindFix | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  // Bluetooth on the last metres: how strong the other phone comes in, and whether it can.
  const [nearby, setNearby] = useState<NearbyReading | null>(null);
  const [nearbyState, setNearbyState] = useState<NearbyState>("unavailable");
  // A search cancelled before the server named its session is ended as soon as it does.
  const abortNextPending = useRef(false);
  const serverFinds = isConnected && socket.features.includes("find");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [, setTick] = useState(0);
  const requestedOnce = useRef(false);
  const user = creds?.user ?? null;
  // The account picture is the one every device of it shows. It loads even before the own device is listed.
  const avatarSources = useMemo<Device[]>(() => {
    const extra: Device[] = [];
    const add = (avatarUrl?: string | null) => {
      if (avatarUrl) extra.push({ deviceId: "", position: null, lastPing: null, status: "offline", avatarUrl });
    };
    add(user?.avatarUrl);
    // Group members show their picture in the groups sheet even without a device.
    groups.forEach((group) => group.members.forEach((member) => add(member.avatarUrl)));
    foundAvatars.forEach(add);
    notifications.forEach((item) => add(notificationPerson(item)?.avatarUrl));
    return [...devices, ...extra];
  }, [devices, user?.avatarUrl, groups, foundAvatars, notifications]);
  const avatarFor = useAvatars(avatarSources, creds);
  // Built once, later theme changes go in as messages so the map does not reload.
  const mapHtml = useMemo(() => buildMapHtml(theme.isDark, insets.bottom), []); // eslint-disable-line react-hooks/exhaustive-deps

  const post = useCallback((payload: object) => {
    webviewRef.current?.postMessage(JSON.stringify(payload));
  }, []);

  useEffect(() => {
    readCredentials().then((stored) => {
      setCreds(stored);
      // The picture or name may have changed on the dashboard.
      if (stored) {
        fetchMe(stored)
          .then(async (fresh) => {
            setCreds((current) => (current ? { ...current, user: fresh } : current));
            updateStoredUser(fresh).catch(() => {});
            // Only the server's fresh answer knows the tours; offline it waits for the next start.
            if (!tourSeen(fresh, await loadLocalTour(), accountKey(stored, fresh.id))) setTourWanted(true);
          })
          .catch(() => {});
      }
    });
    const timer = setTimeout(() => setMinLoadingTimeFinished(true), 1200);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    // The tour asks too, so the entries it points at are there by the time it opens the settings.
    if ((sheet !== "settings" && !tourOpen) || !creds) return;
    getTimelineSharing(creds)
      .then((sharing) => setSharingEnabled(sharing !== null))
      .catch(() => {});
    fetchServerStatus(creds.serverIp)
      .then((status) => {
        setServerLabel(["Server v" + status.version, status.commit?.slice(0, 7)].filter(Boolean).join(" · "));
        setInvitesEnabled(status.invites === true);
      })
      .catch(() => setServerLabel(null));
    getAlerts(creds)
      .then((alerts) => setAlertsEnabled(alerts !== null))
      .catch(() => {});
    getReviewNotifications(creds)
      .then(setReviewNotify)
      .catch(() => {});
    // The main device may have been picked on another device or the dashboard meanwhile.
    fetchMe(creds)
      .then((fresh) => {
        setCreds((current) => (current ? { ...current, user: fresh } : current));
        updateStoredUser(fresh).catch(() => {});
      })
      .catch(() => {});
    // The settings open with the stored account; the server's copy may be newer only in these fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet === "settings" || tourOpen, creds?.serverIp, creds?.deviceId, creds?.token]);

  useEffect(() => {
    const ticker = setInterval(() => setTick((t) => t + 1), 15_000);
    return () => clearInterval(ticker);
  }, []);

  const credsRef = useRef(creds);
  credsRef.current = creds;

  // While a search runs, my position goes to the other side every second, with the compass
  // reading, so their arrow and mine have something to point with.
  const findActive = find?.phase === "active" ? find.session : null;
  useEffect(() => {
    if (!findActive) return;
    let cancelled = false;
    let position: Location.LocationSubscription | null = null;
    let compass: Location.LocationSubscription | null = null;
    let lastHeading: number | null = null;
    (async () => {
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status !== "granted" || cancelled) return;
      compass = await Location.watchHeadingAsync((h) => {
        const value = h.trueHeading >= 0 ? h.trueHeading : h.magHeading;
        if (value >= 0) {
          lastHeading = value % 360;
          setHeading(lastHeading);
        }
      }).catch(() => null);
      if (cancelled) {
        compass?.remove();
        return;
      }
      position = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 },
        (location) => {
          const raw = location.coords.accuracy;
          const accuracy = raw != null && raw >= 0 ? Math.min(raw, 100_000) : null;
          const fix: FindFix = { latitude: location.coords.latitude, longitude: location.coords.longitude, accuracy, heading: lastHeading, at: Date.now() };
          setMyFix(fix);
          emit({
            type: "findPosition",
            session: findActive,
            latitude: fix.latitude,
            longitude: fix.longitude,
            ...(accuracy !== null && { accuracy }),
            ...(lastHeading !== null && { heading: lastHeading }),
          });
        }
      );
      if (cancelled) position.remove();
    })().catch(() => {});
    return () => {
      cancelled = true;
      position?.remove();
      compass?.remove();
      // The next search starts without a stale fix or compass reading from this one.
      setMyFix(null);
      setHeading(null);
    };
  }, [findActive, emit]);

  // Bluetooth runs for the whole search, it costs little and is ready once the two get close.
  // Right next to each other for a few seconds ends the search as met.
  useEffect(() => {
    if (!findActive) return;
    let met = false;
    const stop = startNearby(
      findActive,
      (reading, metNow) => {
        setNearby(reading);
        if (metNow && !met) {
          met = true;
          emit({ type: "findEnd", session: findActive, reason: "met" });
        }
      },
      setNearbyState
    );
    return () => {
      stop();
      setNearby(null);
      setNearbyState("unavailable");
    };
  }, [findActive, emit]);

  // The lock screen shows the search too: an ongoing notification on Android, a Live Activity on
  // iOS. Both have the arrow, the metres and a Stop button, which ends the search like the one on
  // the sheet.
  const live = useRef(new LiveUpdater((content) => void showLive(content)));
  const stopFindRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!findActive || !liveAvailable()) return;
    const off = onLiveStop(() => stopFindRef.current());
    return () => {
      off();
      hideLive();
      live.current.reset();
    };
  }, [findActive]);
  useEffect(() => {
    if (find?.phase !== "active" || !liveAvailable()) return;
    live.current.update(liveContent(find, myFix, heading, nearby, Date.now()));
  }, [find, myFix, heading, nearby]);

  // Swiping the sheet away is a no to a question, or a stop.
  useEffect(() => {
    if (sheet !== null || !find || find.phase === "ended") return;
    if (find.phase === "asked") emit({ type: "findAnswer", session: find.session, accept: false });
    else if (find.session) emit({ type: "findEnd", session: find.session });
    else abortNextPending.current = true;
    setFind(null);
    setMyFix(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet]);

  const startFind = (person: Person) => {
    if (person.userId === undefined) return;
    abortNextPending.current = false;
    setFind({
      phase: "pending",
      session: "",
      peer: { id: person.userId, username: person.primary.owner?.username ?? person.name, displayName: person.name, avatarUrl: person.primary.avatarUrl ?? null },
      expiresAt: Date.now() + 2 * 60_000,
    });
    emit({ type: "findRequest", userId: person.userId });
    setSheet("find");
  };

  const stopFind = () => {
    if (find && find.phase !== "ended") {
      if (find.session) emit({ type: "findEnd", session: find.session });
      else abortNextPending.current = true;
    }
    setFind(null);
    setMyFix(null);
    closeSheet();
  };
  stopFindRef.current = stopFind;

  const answerFind = (accept: boolean) => {
    if (find?.phase !== "asked") return;
    emit({ type: "findAnswer", session: find.session, accept });
    if (!accept) {
      setFind(null);
      closeSheet();
    }
  };

  // Groups and invitations decide who is visible. A group that vanished drops the filter back to All.
  const loadGroups = useCallback(async () => {
    const auth = credsRef.current;
    if (!auth) return;
    try {
      const [nextGroups, nextInvites] = await Promise.all([fetchGroups(auth), fetchInvites(auth)]);
      setGroups(nextGroups);
      setGroupsLoaded(true);
      setInvites(nextInvites);
      setGroupFilter((current) => {
        const next = resolveGroupFilter(current, nextGroups);
        if (next !== current) saveGroupFilter(next);
        return next;
      });
    } catch {
      // keep what is shown
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    const auth = credsRef.current;
    if (!auth) return;
    try {
      setNotifications(knownNotifications(await fetchNotifications(auth)));
      setInvitesEnabled(true);
    } catch {
      // an older server has none, keep what is shown
    }
  }, []);

  useEffect(() => {
    loadGroupFilter().then(setGroupFilter);
    loadSettings().then((s) => setMap3dShown(s.map3d));
  }, []);

  useEffect(() => {
    if (creds?.token) loadNotifications();
  }, [creds?.serverIp, creds?.token, loadNotifications]);

  // Coming back to the app may have missed a message.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        loadGroups();
        loadNotifications();
        // Back from the dashboard in the browser: the setup may be done now.
        const auth = credsRef.current;
        if (auth?.user.setupNeeded) {
          fetchMe(auth)
            .then((fresh) => setCreds((current) => (current ? { ...current, user: fresh } : current)))
            .catch(() => {});
        }
      }
    });
    return () => subscription.remove();
  }, [loadGroups, loadNotifications]);

  // Looking at the list reads it. Items that arrive while it is open are read right away.
  useEffect(() => {
    const auth = credsRef.current;
    if (sheet !== "notifications" || !auth) return;
    const ids = unreadIds(notifications);
    if (ids.length === 0) return;
    setFreshNotes((current) => Array.from(new Set([...current, ...ids])));
    setNotifications((current) => current.map((item) => (ids.includes(item.id) ? { ...item, readAt: new Date().toISOString() } : item)));
    markNotificationsRead(auth, ids).catch(() => loadNotifications());
  }, [sheet, notifications, loadNotifications]);

  useEffect(() => {
    if (sheet !== "notifications") setFreshNotes([]);
  }, [sheet]);

  const markAllRead = () => {
    const auth = credsRef.current;
    setFreshNotes([]);
    if (auth) markNotificationsRead(auth).catch(() => loadNotifications());
  };

  useEffect(() => {
    if (creds?.token) loadGroups();
  }, [creds?.serverIp, creds?.token, loadGroups]);

  useEffect(
    () =>
      addMessageListener((data) => {
        if (data.type === "dataResponse" && Array.isArray(data.devices)) setDevices(data.devices);
        else if (data.type === "groupsChanged") loadGroups();
        else if (data.type === "notificationsChanged") loadNotifications();
        else if (FIND_MESSAGES.includes(data.type)) {
          if (data.type === "findPending" && abortNextPending.current) {
            abortNextPending.current = false;
            emit({ type: "findEnd", session: data.session });
            return;
          }
          if (data.type === "findRequest" || data.type === "findStarted") takeFindRequest();
          setFind((current) => reduceFind(current, data));
          if (data.type === "findRequest" || data.type === "findStarted") setSheet("find");
        }
      }),
    [addMessageListener, loadGroups, loadNotifications, emit]
  );

  const chooseGroup = (id: number | null) => {
    setGroupFilter(id);
    saveGroupFilter(id);
  };

  // The backdrop fades and the sheet slides on its own, so the dimming does not ride up with the sheet.
  const sheetProgress = useRef(new Animated.Value(0)).current;
  const sheetDrag = useRef(new Animated.Value(0)).current;
  const closeSheet = useRef(() => {
    Animated.parallel([
      Animated.timing(sheetProgress, { toValue: 0, duration: 200, useNativeDriver: true }),
      Animated.timing(sheetDrag, { toValue: 0, duration: 200, useNativeDriver: true }),
    ]).start(() => setSheet(null));
  }).current;
  const closeSheetFromDrag = useRef(() => {
    Animated.parallel([
      Animated.timing(sheetProgress, { toValue: 0, duration: 180, useNativeDriver: true }),
      Animated.timing(sheetDrag, { toValue: 700, duration: 180, useNativeDriver: true }),
    ]).start(() => {
      setSheet(null);
      sheetDrag.setValue(0);
    });
  }).current;
  const sheetOpen = sheet !== null;
  useEffect(() => {
    if (!sheetOpen) return;
    listAtTop.current = true;
    sheetDrag.setValue(0);
    sheetProgress.setValue(0);
    Animated.timing(sheetProgress, { toValue: 1, duration: 260, useNativeDriver: true }).start();
  }, [sheetOpen, sheetProgress, sheetDrag]);

  // Dragging the sheet down closes it. The grabber and the header take the drag at once; the
  // content takes it only while its list is scrolled to the top, so the list still scrolls.
  const sheetBack = useRef(() => Animated.spring(sheetDrag, { toValue: 0, useNativeDriver: true }).start()).current;
  const sheetRelease = useRef((dy: number, vy: number) => {
    if (dy > 80 || vy > 0.8) closeSheetFromDrag();
    else sheetBack();
  }).current;
  const sheetPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => g.dy > 4,
      onPanResponderMove: (_, g) => sheetDrag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_, g) => sheetRelease(g.dy, g.vy),
      onPanResponderTerminate: sheetBack,
    })
  ).current;
  const listAtTop = useRef(true);
  const trackListTop = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    listAtTop.current = e.nativeEvent.contentOffset.y <= 0;
    scrollOffset.current = e.nativeEvent.contentOffset.y;
  };
  // Takes the move before the list does, which also stops the list from scrolling along.
  const contentPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponderCapture: (_, g) => listAtTop.current && g.dy > 8 && Math.abs(g.dx) < g.dy,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => sheetDrag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_, g) => sheetRelease(g.dy, g.vy),
      onPanResponderTerminate: sheetBack,
    })
  ).current;

  // The map gets each device with its picture as a data URI, it cannot send the login headers itself.
  // This phone is the "you are here" dot already, so its own device gets no second pin.
  const visibleDevices = filterByGroup(devices, groupFilter, user?.id);
  // One avatar per person on the map; the rest of their devices are chips or stay off it.
  const pins = pinKinds(visibleDevices);
  const mapDevices = visibleDevices
    .filter((device) => !isOwnDevice(device, user?.id, creds?.deviceId))
    .map((device) => ({ ...device, key: deviceKey(device), avatar: avatarFor(device.avatarUrl), pin: pins.get(deviceKey(device)) ?? "avatar" }));
  const mapDevicesKey = JSON.stringify(mapDevices);
  useEffect(() => {
    if (webViewLoaded) post({ type: "devices", devices: JSON.parse(mapDevicesKey) });
  }, [webViewLoaded, mapDevicesKey, post]);

  useEffect(() => {
    if (webViewLoaded) post({ type: "theme", dark: theme.isDark });
  }, [webViewLoaded, theme.isDark, post]);

  // The first message only sets up the map as it was left: no tilt animation on opening.
  const map3dSent = useRef(false);
  useEffect(() => {
    if (!webViewLoaded) return;
    post({ type: "map3d", on: map3d, instant: !map3dSent.current });
    map3dSent.current = true;
  }, [webViewLoaded, map3d, post]);

  useEffect(() => {
    if (!webViewLoaded) return;
    let subscription: Location.LocationSubscription | null = null;
    (async () => {
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status !== "granted") return;
      const current = await Location.getCurrentPositionAsync({});
      post({ type: "self", latitude: current.coords.latitude, longitude: current.coords.longitude, center: true });
      subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 5 },
        (location) =>
          post({ type: "self", latitude: location.coords.latitude, longitude: location.coords.longitude })
      );
    })();
    return () => subscription?.remove();
  }, [webViewLoaded, post]);

  useEffect(() => {
    if (webViewLoaded && isConnected && !requestedOnce.current) {
      requestedOnce.current = true;
      emit({ type: "pingDevices" });
    }
  }, [webViewLoaded, isConnected, emit]);

  // The start screen covers the map until it is drawn, then docks its logo into it and leaves.
  const showLoader = !webViewLoaded || !minLoadingTimeFinished;
  const [startGone, setStartGone] = useState(false);
  const hideStart = useCallback(() => setStartGone(true), []);

  // A moment after the map is free, so the tour does not jump in with the start screen or right
  // after a sheet closed. Anything that comes in front meanwhile puts it off again.
  const tourFree = tourMayOpen({ mapReady: startGone, sheetOpen: sheet !== null, cropOpen: cropPhoto !== null, timelineOpen });
  useEffect(() => {
    if (!tourWanted || !tourFree) return;
    const timer = setTimeout(() => {
      setTourWanted(false);
      setTourIndex(0);
      setTourOpen(true);
    }, 700);
    return () => clearTimeout(timer);
  }, [tourWanted, tourFree]);

  const isAdmin = creds?.user.isAdmin === true;
  const steps = useMemo(() => tourSteps(isAdmin), [isAdmin]);
  const tourSheet = tourOpen ? (steps[tourIndex]?.sheet ?? null) : null;

  // The tour opens the sheet its step's control is on: the people list, then the settings. A sheet
  // it did not open (a find request) ends it for now, it comes back once the map is free again.
  useEffect(() => {
    if (!tourOpen) return;
    if (tourInterrupted(sheet)) {
      setTourOpen(false);
      setTourWanted(true);
      return;
    }
    if (tourSheet === sheet) return;
    if (tourSheet === null) closeSheet();
    else setSheet(tourSheet);
  }, [tourOpen, tourSheet, sheet, closeSheet]);

  // Done or skipped both count as seen, so it comes once. A sheet the tour opened closes with it.
  const sheetNow = useRef(sheet);
  sheetNow.current = sheet;
  const endTour = useCallback(() => {
    setTourOpen(false);
    if (sheetNow.current === "devices" || sheetNow.current === "settings") closeSheet();
    const auth = credsRef.current;
    if (auth) finishTour(auth, auth.user.id).catch(() => {});
  }, [closeSheet]);

  // What the steps point at. Each control has a ref and is measured where it really is; one that
  // is not there (no second group, nobody online to find) leaves the card in the middle.
  const tourRefs = useRef<Partial<Record<TourTarget, HostInstance | null>>>({}).current;
  const tourRef = (target: TourTarget) => (node: HostInstance | null) => {
    tourRefs[target] = node;
  };
  const settingsScroll = useRef<ScrollViewInstance>(null);
  const scrollOffset = useRef(0);
  useEffect(() => {
    scrollOffset.current = 0;
  }, [sheet]);
  const measureTarget = useCallback(
    async (target: TourTarget): Promise<TourRect | null> => {
      const inWindow = () =>
        new Promise<Rect | null>((resolve) => {
          const node = tourRefs[target];
          if (!node) return resolve(null);
          // A control that went away meanwhile never answers; the card then sits in the middle.
          const timer = setTimeout(() => resolve(null), 250);
          node.measureInWindow((x, y, width, height) => {
            clearTimeout(timer);
            resolve({ x, y, width, height });
          });
        });
      const screen = { x: 0, y: 0, width: windowWidth, height: windowHeight - insets.bottom };
      let rect = await inWindow();
      // Further down the settings: scroll it up into view first.
      if (rect && !onScreen(rect, screen) && TOUR_SCROLLED.includes(target) && settingsScroll.current) {
        settingsScroll.current.scrollTo({ y: scrollToShow(rect, windowHeight, scrollOffset.current), animated: true });
        await new Promise((resolve) => setTimeout(resolve, 380));
        rect = await inWindow();
      }
      if (!rect || !onScreen(rect, screen)) return null;
      // The bar has its own corners, the round buttons are circles, the rest are cards.
      const radius = target === "peopleBar" ? 22 : ROUND_TARGETS.includes(target) ? rect.height / 2 : 14;
      return { ...rect, radius };
    },
    [tourRefs, windowWidth, windowHeight, insets.bottom]
  );
  const tourOverlay = (delay: number) =>
    creds ? (
      <TourOverlay
        steps={steps}
        index={tourIndex}
        onIndex={setTourIndex}
        onFinish={endTour}
        measure={measureTarget}
        delay={delay}
        dashboard={dashboardUrl(creds.serverIp)}
      />
    ) : null;

  const refresh = () => emit({ type: "pingDevices" });

  const focusDevice = (device: Device, close = true) => {
    if (!device.position) return;
    post({ type: "focus", key: deviceKey(device) });
    if (close) closeSheet();
  };

  // An arrival in the notifications shows that person on the map. A group filter that hides them
  // goes back to All first.
  const focusPerson = (userId: number) => {
    const person = groupPeople(devices, user?.id).find((p) => p.userId === userId);
    const device = person?.primary.position ? person.primary : person?.devices.find((d) => d.position);
    if (!device) {
      closeSheet();
      return;
    }
    if (visibleDevices.some((d) => d.userId === userId)) {
      focusDevice(device);
      return;
    }
    // The pin reaches the map with the next render, the focus has to wait for it.
    chooseGroup(null);
    closeSheet();
    setTimeout(() => focusDevice(device, false), 300);
  };

  // Notifications about arrivals only name the person; the picture comes from the groups or the map.
  const avatarOfUser = (userId: number): string | null | undefined =>
    groups.flatMap((group) => group.members).find((member) => member.id === userId)?.avatarUrl ??
    devices.find((d) => d.userId === userId && d.avatarUrl)?.avatarUrl;

  const changeMap3d = (on: boolean) => {
    setMap3dShown(on);
    setMap3d(on).catch(() => {});
  };

  const changePreset = async (next: ReportingPreset) => {
    setPreset(next);
    await setReportingPreset(next);
  };

  const changeUser = (patch: Partial<User>) => {
    if (!creds) return;
    const next = { ...creds.user, ...patch };
    setCreds({ ...creds, user: next });
    updateStoredUser(next).catch(() => {});
  };

  // The old token is revoked. Switch the socket and the stored login to the fresh one.
  const passwordChanged = async (token: string) => {
    if (!creds) return;
    const renewed = { ...creds, token };
    setCreds(renewed);
    await saveCredentials(renewed).catch(() => {});
    socket.connect(renewed.serverIp, renewed.deviceId, token).catch(() => {});
    fetchMe(renewed)
      .then((fresh) => {
        setCreds((current) => (current ? { ...current, user: fresh } : current));
        updateStoredUser(fresh).catch(() => {});
      })
      .catch(() => {});
  };

  // The camera badge asks first (system menu), then picks a photo and cuts the square in the crop
  // view. The settings sheet closes meanwhile, two modals do not stack reliably on iOS.
  const changePhoto = async () => {
    if (!creds || photoBusy) return;
    const choice = await askPhotoChoice(Boolean(profileAvatar));
    if (choice === "remove") return deletePhoto();
    if (choice !== "pick") return;
    setPhotoError("");
    setPhotoBusy(true);
    try {
      const photo = await pickPhoto();
      if (photo) {
        setSheet(null);
        setCropPhoto(photo);
      }
    } catch (error: any) {
      setPhotoError(error?.message || "The photo could not be opened.");
    } finally {
      setPhotoBusy(false);
    }
  };

  const saveCrop = async (rect: CropRect) => {
    const photo = cropPhoto;
    setCropPhoto(null);
    setSheet("settings");
    if (!creds || !photo) return;
    setPhotoBusy(true);
    try {
      const jpeg = await renderAvatar(photo, rect);
      // The server sends the new avatarUrl to everyone, this screen included.
      changeUser({ avatarUrl: await uploadAvatar(creds, jpeg) });
    } catch (error: any) {
      setPhotoError(error?.message || "The photo could not be saved.");
    } finally {
      setPhotoBusy(false);
    }
  };

  const cancelCrop = () => {
    setCropPhoto(null);
    setSheet("settings");
  };

  const deletePhoto = async () => {
    if (!creds || photoBusy) return;
    setPhotoError("");
    setPhotoBusy(true);
    try {
      await removeAvatar(creds);
      changeUser({ avatarUrl: null });
    } catch (error: any) {
      setPhotoError(error?.message || "The photo could not be removed.");
    } finally {
      setPhotoBusy(false);
    }
  };

  // The review is a screen of its own over the map; a sheet would stay in front of it, so it goes first.
  const openReview = (target?: ReviewTarget) => {
    setSheet(null);
    router.push({ pathname: "/review", params: target?.date ? { period: target.period, date: target.date } : { period: target?.period ?? "week" } });
  };
  const openReviewRef = useRef(openReview);
  openReviewRef.current = openReview;

  // Asked once the login is known, so the timeline gets its review button without the settings.
  useEffect(() => {
    const auth = credsRef.current;
    if (!auth?.token) return;
    getReviewNotifications(auth)
      .then(setReviewNotify)
      .catch(() => {});
  }, [creds?.serverIp, creds?.token]);

  const changeReviewNotify = async (enabled: boolean) => {
    if (!creds || reviewNotify === null) return;
    const before = reviewNotify;
    setReviewNote("");
    setReviewNotify(enabled);
    try {
      await setReviewNotifications(creds, enabled);
    } catch (error: any) {
      setReviewNotify(before);
      setReviewNote(error?.message || "Could not save, try again.");
    }
  };

  const logout = async () => {
    setSheet(null);
    await signOut();
    router.replace("/login");
  };

  const isMine = (d: Device) => isOwnDevice(d, user?.id, creds?.deviceId);
  const me = devices.find(isMine);
  const myDevices = user ? devices.filter((d) => d.userId === user.id) : [];
  const profileAvatar = user?.avatarUrl ?? null;
  // The timeline panel opens at its middle rest and keeps the height the finger left it at,
  // within the rests of the current window.
  const panelSnapsNow = panelSnaps(windowHeight, insets.top, insets.bottom);
  const panelHeight = Math.min(panelRest ?? panelSnapsNow.mid, panelSnapsNow.high);
  const pending = pendingCount(invites);
  const unread = unreadCount(notifications);
  const people = groupPeople(visibleDevices, user?.id);
  const online = visibleDevices.filter((d) => d.status === "online").length;
  const summary = !isConnected
    ? "Reconnecting…"
    : visibleDevices.length === 0
      ? "Connected · nobody yet"
      : `${people.length} ${people.length === 1 ? "person" : "people"} · ${online} of ${visibleDevices.length} ${visibleDevices.length === 1 ? "device" : "devices"} online`;

  // One row per person. Tapping focuses their primary device and opens the list of their devices.
  const togglePerson = (person: Person) => {
    if (expanded === person.key) {
      setExpanded(null);
      return;
    }
    setExpanded(person.key);
    focusDevice(person.primary, false);
  };

  // One of your devices stands for you; null lets the server take one that is online.
  const pickPrimary = async (deviceId: string | null) => {
    if (!creds || deviceId === (creds.user.primaryDeviceId ?? null)) return;
    try {
      // The device list arrives over the socket; the account's choice comes back here.
      changeUser(await setPrimaryDeviceRequest(creds, deviceId));
    } catch (error: any) {
      Alert.alert("Main device", error?.message || "The main device could not be changed.");
    }
  };

  // Asks one device for a fresh position. The position itself comes over the socket and redraws
  // the row; only a device the server cannot reach leaves a note under it.
  const askDevice = async (device: Device) => {
    if (!creds || pinging) return;
    const key = deviceKey(device);
    const note = (text: string) => {
      setPingNote({ key, text });
      if (pingNoteTimer.current) clearTimeout(pingNoteTimer.current);
      pingNoteTimer.current = setTimeout(() => setPingNote(null), 3000);
    };
    // A retry starts clean: an earlier note under this row would outlive a successful ask.
    if (pingNoteTimer.current) clearTimeout(pingNoteTimer.current);
    setPingNote(null);
    setPinging(key);
    try {
      if (!(await pingDeviceRequest(creds, device.deviceId, device.userId))) note("Not connected right now");
    } catch (error: any) {
      note(error?.status === 404 ? "Not connected right now" : error?.message || "Could not ask the device.");
    } finally {
      setPinging(null);
    }
  };

  // A round button with a size of its own; a bare icon took no taps on Android.
  const askButton = (device: Device, who: string) => (
    <Pressable
      style={({ pressed }) => [styles.askButton, { backgroundColor: c.subtle, opacity: pressed ? 0.7 : 1 }]}
      onPress={() => askDevice(device)}
      disabled={pinging !== null}
      accessibilityRole="button"
      accessibilityLabel={`Ask ${who} for a fresh position`}
    >
      {pinging === deviceKey(device) ? (
        <ActivityIndicator size="small" color={c.primary} />
      ) : (
        <MaterialIcons name="refresh" size={18} color={c.primary} />
      )}
    </Pressable>
  );

  const noteUnder = (device: Device) =>
    pingNote?.key === deviceKey(device) ? <Text style={[styles.pingNote, { color: c.secondary }]}>{pingNote.text}</Text> : null;

  // The badge sits inside the row, so the row's label carries the reading too.
  const rowBattery = (device: Device) => {
    const battery = batteryOf(device);
    return battery ? `, ${batteryLabel(battery, device.status !== "online")}` : "";
  };

  // The ground height of the last position, " · 412 m" in the row and ", 412 m" in its label;
  // nothing from servers from before heights.
  const rowAltitude = (device: Device, separator = " · ") => {
    const altitude = deviceAltitude(device);
    return altitude === null ? "" : `${separator}${formatAltitude(altitude)}`;
  };

  // The row and its ask button are siblings, so a screen reader reaches both.
  const linkedDevice = (device: Device) => {
    const state = freshness(device);
    return (
      <View key={deviceKey(device)} style={styles.linkedRow}>
        <Pressable
          style={({ pressed }) => [styles.rowPress, pressed && { backgroundColor: c.subtle }]}
          onPress={() => focusDevice(device)}
          accessibilityLabel={`${device.deviceId}, ${statusText(device, timeAgo)}${rowAltitude(device, ", ")}${rowBattery(device)}`}
        >
          <MaterialIcons name={DEVICE_ICONS[typeOf(device)]} size={20} color={c.muted} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.linkedName, { color: c.primary }]} numberOfLines={1}>
              {device.deviceId}
              {isMine(device) ? <Text style={{ color: c.muted, fontWeight: "500" }}>  · You</Text> : null}
            </Text>
            <View style={styles.metaRow}>
              <View style={[styles.metaDot, { backgroundColor: STATE_COLORS[state] }]} />
              <Text style={[styles.deviceMeta, styles.metaText, { color: c.muted }]} numberOfLines={1}>
                {statusText(device, timeAgo)}
                {rowAltitude(device)}
              </Text>
              {batteryOf(device) ? <BatteryBadge battery={batteryOf(device)!} stale={device.status !== "online"} /> : null}
            </View>
            {noteUnder(device)}
          </View>
        </Pressable>
        {device.userId !== user?.id ? askButton(device, device.deviceId) : null}
        {device.position && <MaterialIcons name="near-me" size={18} color={c.muted} />}
      </View>
    );
  };

  // The tour points at the first Find button in the list.
  const canFind = (person: Person) => serverFinds && !person.isMe && person.online && person.userId !== undefined;
  const firstFindKey = people.find(canFind)?.key;

  const personRow = (person: Person) => {
    const { primary } = person;
    const open = expanded === person.key;
    return (
      <View key={person.key}>
        {/* The row, the buttons and the chevron are siblings, so a screen reader reaches each. */}
        <View ref={person.key === people[0]?.key ? tourRef("personRow") : undefined} style={styles.deviceRow}>
          <Pressable
            style={({ pressed }) => [styles.rowPress, pressed && { backgroundColor: c.subtle }]}
            onPress={() => togglePerson(person)}
            accessibilityLabel={`${person.name}, ${primary.deviceId}, ${statusText(primary, timeAgo)}${rowAltitude(primary, ", ")}${rowBattery(primary)}`}
            accessibilityState={{ expanded: open }}
          >
            <Avatar name={person.name} uri={avatarFor(primary.avatarUrl)} state={freshness(primary)} gapColor={c.raised} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.deviceName, { color: c.primary }]} numberOfLines={1}>
                {person.name}
                {person.isMe ? <Text style={{ color: c.muted, fontWeight: "500" }}>  · You</Text> : null}
              </Text>
              {/* The ring around the avatar already shows the status, so no dot here. */}
              <View style={styles.metaRow}>
                <Text style={[styles.deviceMeta, styles.metaText, { color: c.muted }]} numberOfLines={1}>
                  {primary.deviceId} · {statusText(primary, timeAgo)}
                  {rowAltitude(primary)}
                  {person.extra > 0 ? ` · +${person.extra} ${person.extra === 1 ? "device" : "devices"}` : ""}
                </Text>
                {batteryOf(primary) ? <BatteryBadge battery={batteryOf(primary)!} stale={primary.status !== "online"} /> : null}
              </View>
              {open ? null : noteUnder(primary)}
            </View>
          </Pressable>
          {!person.isMe ? askButton(primary, person.name) : null}
          {canFind(person) && (
            <Pressable
              ref={person.key === firstFindKey ? tourRef("findButton") : undefined}
              onPress={() => startFind(person)}
              hitSlop={8}
              style={[styles.findButton, { backgroundColor: c.subtle }]}
              accessibilityLabel={"Find " + person.name}
            >
              <MaterialIcons name="near-me" size={18} color={c.secondary} />
            </Pressable>
          )}
          <Pressable
            onPress={() => togglePerson(person)}
            hitSlop={8}
            style={styles.chevron}
            accessibilityLabel={open ? `Hide ${person.name}'s devices` : `Show ${person.name}'s devices`}
          >
            <MaterialIcons name={open ? "expand-less" : "expand-more"} size={22} color={c.muted} />
          </Pressable>
        </View>
        {open && (
          <View style={styles.linked}>
            {person.devices.map(linkedDevice)}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: c.surface }]}>
      {startGone ? null : <StartScreen ready={!showLoader} onHidden={hideStart} />}

      <WebView
        ref={webviewRef}
        source={{ html: mapHtml }}
        style={[styles.webview, { backgroundColor: c.surface }, showLoader && { opacity: 0 }]}
        onLoad={() => setWebViewLoaded(true)}
        originWhitelist={["*"]}
        geolocationEnabled
        onMessage={(event) => {
          try {
            const data = JSON.parse(event.nativeEvent.data);
            if (data.type === "error") console.warn("Map:", data.message);
            else if (data.type === "segment" && typeof data.index === "number") setMapTap({ index: data.index, n: Date.now() });
          } catch {
            // ignore
          }
        }}
      />

      {/* The 3D switch on the map, top right under the status bar (and under the setup banner):
          down by the bar or the timeline panel it slid under them while they moved. The settings
          have it too. */}
      {startGone && (
        <Pressable
          style={[
            styles.map3d,
            {
              top: insets.top + 12 + (creds && !tourOpen && showSetupBanner(creds.user, setupDismissed) ? 64 : 0),
              backgroundColor: map3d ? c.secondary : c.raised,
            },
          ]}
          onPress={() => changeMap3d(!map3d)}
          hitSlop={6}
          accessibilityRole="switch"
          accessibilityLabel="3D map"
          accessibilityState={{ checked: map3d }}
        >
          <Text style={[styles.map3dText, { color: map3d ? c.onSecondary : c.primary }]}>3D</Text>
        </Pressable>
      )}

      {/* The place search, top left across from the 3D switch. Open it lies over the switch. */}
      {startGone && !tourOpen && (
        <PlaceSearch
          top={insets.top + 12 + (creds && showSetupBanner(creds.user, setupDismissed) ? 64 : 0)}
          onPick={(place) => post({ type: "place", latitude: place.latitude, longitude: place.longitude, bounds: place.bounds })}
          onClear={() => post({ type: "placeClear" })}
        />
      )}

      {/* The device bar, like the one at the bottom of Apple's Find My. */}
      {!timelineOpen && (
      <Pressable
        ref={tourRef("peopleBar")}
        style={[styles.bar, { bottom: insets.bottom + 12, backgroundColor: c.raised }]}
        onPress={() => setSheet("devices")}
        accessibilityLabel={`People, ${summary}`}
      >
        <View style={{ flex: 1 }}>
          <Text style={[styles.barTitle, { color: c.primary }]}>People</Text>
          <View style={styles.metaRow}>
            <View style={[styles.metaDot, { backgroundColor: isConnected ? STATE_COLORS.online : STATE_COLORS.stale }]} />
            <Text style={[styles.deviceMeta, { color: c.muted }]}>{summary}</Text>
          </View>
        </View>
        <View style={styles.stack}>
          {people.slice(0, 4).map((person, index) => (
            <View key={person.key} style={{ marginLeft: index === 0 ? 0 : -10 }}>
              <Avatar name={person.name} uri={avatarFor(person.primary.avatarUrl)} state={freshness(person.primary)} size={26} gapColor={c.raised} />
            </View>
          ))}
        </View>
        <Pressable
          ref={tourRef("timelineButton")}
          style={[styles.gear, { backgroundColor: c.subtle }]}
          onPress={() => setTimelineOpen(true)}
          hitSlop={6}
          accessibilityLabel="Timeline"
        >
          <MaterialIcons name="timeline" size={20} color={c.primary} />
        </Pressable>
        <Pressable
          ref={tourRef("settingsButton")}
          style={[styles.gear, { backgroundColor: c.subtle }]}
          onPress={() => setSheet("settings")}
          hitSlop={6}
          accessibilityLabel={pending + unread > 0 ? `Settings, ${pending + unread} new` : "Settings"}
        >
          <MaterialIcons name="settings" size={20} color={c.primary} />
          {pending + unread > 0 && <View style={[styles.dot, { backgroundColor: c.secondary, borderColor: c.raised }]} />}
        </Pressable>
      </Pressable>
      )}

      {timelineOpen && creds && (
        <TimelinePanel
          creds={creds}
          devices={devices}
          avatarFor={avatarFor}
          post={post}
          height={panelHeight}
          snaps={panelSnapsNow}
          onHeightChange={setPanelRest}
          mapTap={mapTap}
          onReview={reviewNotify !== null ? () => openReview() : undefined}
          onClose={() => setTimelineOpen(false)}
        />
      )}

      {startGone && creds && !tourOpen && showSetupBanner(creds.user, setupDismissed) && (
        <SetupBanner top={insets.top + 10} dashboard={dashboardUrl(creds.serverIp)} onDismiss={() => setSetupDismissed(true)} />
      )}

      {/* Steps on the map itself; the ones on a sheet get their overlay inside the sheet's modal,
          so it is in the same window as the controls it measures. */}
      {tourOpen && tourSheet === null && sheet === null && tourOverlay(tourIndex === 0 ? 0 : 250)}

      <AvatarCropper photo={cropPhoto} onCancel={cancelCrop} onSave={saveCrop} />

      {/* Android's back on a sheet the tour opened leaves the tour, like Skip. */}
      <Modal visible={sheet !== null} transparent animationType="none" onRequestClose={tourOpen ? endTour : closeSheet}>
        <KeyboardAvoidingView style={styles.sheetHost} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Animated.View style={[styles.backdrop, { opacity: sheetProgress }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={closeSheet} accessibilityLabel="Close" />
        </Animated.View>
        <Animated.View
          {...contentPan.panHandlers}
          style={[styles.sheet, { backgroundColor: c.raised, paddingBottom: insets.bottom + 16, transform: [{ translateY: Animated.add(sheetProgress.interpolate({ inputRange: [0, 1], outputRange: [windowHeight, 0] }), sheetDrag) }] }]}
        >
          <View {...sheetPan.panHandlers} style={styles.grabArea}>
            <View style={[styles.grabber, { backgroundColor: c.muted }]} />
          </View>

          <View style={styles.sheetHeader} {...sheetPan.panHandlers}>
            <Text style={[styles.sheetTitle, { color: c.primary }]}>{sheet === "settings" ? "Settings" : sheet === "groups" ? "Groups" : sheet === "inviteCodes" ? "Invite codes" : sheet === "notifications" ? "Notifications" : sheet === "find" ? "Find me" : sheet === "ride" ? "Your ride" : sheet === "timelineSharing" ? "Share my timeline" : sheet === "alerts" ? "Arrival alerts" : "People"}</Text>
            <View style={styles.headerActions}>
              {sheet === "devices" && (
                <Pressable
                  ref={tourRef("refreshButton")}
                  style={[styles.headerButton, { backgroundColor: c.subtle }]}
                  onPress={refresh}
                  accessibilityLabel="Ask every device for a fresh position"
                >
                  <MaterialIcons name="refresh" size={20} color={c.primary} />
                </Pressable>
              )}
              {sheet !== "find" && sheet !== "ride" && (
              <Pressable
                style={[styles.headerButton, { backgroundColor: c.subtle }]}
                onPress={() => setSheet(sheet === "devices" ? "settings" : sheet === "settings" ? "devices" : "settings")}
                accessibilityLabel={sheet === "devices" ? "Settings" : sheet === "settings" ? "Back to people" : "Back to settings"}
              >
                <MaterialIcons
                  name={sheet === "devices" ? "settings" : sheet === "settings" ? "people-outline" : "arrow-back"}
                  size={20}
                  color={c.primary}
                />
              </Pressable>
              )}
            </View>
          </View>

          {sheet === "find" && find && (
            <FindSheet
              state={find}
              mine={myFix}
              heading={heading}
              nearby={nearby}
              nearbyState={nearbyState}
              avatarFor={avatarFor}
              onAccept={() => answerFind(true)}
              onDecline={() => answerFind(false)}
              onStop={stopFind}
              onClose={() => {
                setFind(null);
                closeSheet();
              }}
            />
          )}

          {sheet === "ride" && ride && (
            <RideSheet
              key={ride.rideId}
              question={ride}
              onAnswer={(answer) => sendRideAnswer(ride, answer)}
              onDone={() => {
                setRide(null);
                closeSheet();
              }}
            />
          )}

          {sheet === "devices" && (
            <>
              {showGroupChips(groups) && (
                <ScrollView ref={tourRef("groupChips")} horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chips}>
                  {[{ id: null as number | null, name: "All" }, ...groups].map((group) => {
                    const active = group.id === groupFilter;
                    return (
                      <Pressable
                        key={group.id ?? "all"}
                        onPress={() => chooseGroup(group.id)}
                        style={[styles.groupChip, { backgroundColor: active ? c.secondary : c.subtle }]}
                        accessibilityState={{ selected: active }}
                      >
                        <Text style={[styles.groupChipText, { color: active ? c.onSecondary : c.primary }]} numberOfLines={1}>
                          {group.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}
              <Text style={[styles.sheetMeta, { color: c.muted }]}>{summary}</Text>
              <ScrollView style={styles.deviceList} onScroll={trackListTop} scrollEventThrottle={16}>
                {people.length === 0 && (
                  <Text style={[styles.empty, { color: c.muted }]}>Nobody here yet.</Text>
                )}
                {people.map(personRow)}
              </ScrollView>
            </>
          )}

          {sheet === "groups" && creds && (
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} onScroll={trackListTop} scrollEventThrottle={16}>
              <GroupsPanel
                auth={creds}
                userId={creds.user.id}
                groups={groups}
                invites={invites}
                avatarFor={avatarFor}
                onChanged={loadGroups}
                onAvatarUrls={setFoundAvatars}
              />
            </ScrollView>
          )}

          {sheet === "inviteCodes" && creds && (
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} onScroll={trackListTop} scrollEventThrottle={16}>
              <InviteCodesPanel auth={creds} isAdmin={creds.user.isAdmin === true} groups={groups} />
            </ScrollView>
          )}

          {sheet === "timelineSharing" && creds && (
            <ScrollView showsVerticalScrollIndicator={false} onScroll={trackListTop} scrollEventThrottle={16}>
              <TimelineSharingPanel auth={creds} userId={creds.user.id} groups={groups} groupsLoaded={groupsLoaded} avatarFor={avatarFor} />
            </ScrollView>
          )}

          {sheet === "notifications" && creds && (
            <ScrollView showsVerticalScrollIndicator={false} onScroll={trackListTop} scrollEventThrottle={16}>
              <NotificationsPanel
                items={notifications}
                fresh={freshNotes}
                avatarFor={avatarFor}
                avatarOfUser={avatarOfUser}
                onOpenPerson={focusPerson}
                onOpenReview={openReview}
                onMarkAll={markAllRead}
              />
            </ScrollView>
          )}

          {sheet === "alerts" && creds && (
            <ScrollView showsVerticalScrollIndicator={false} onScroll={trackListTop} scrollEventThrottle={16}>
              <AlertsPanel auth={creds} userId={creds.user.id} groups={groups} groupsLoaded={groupsLoaded} avatarFor={avatarFor} />
            </ScrollView>
          )}

          {sheet === "settings" && creds && (
            <ScrollView ref={settingsScroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} onScroll={trackListTop} scrollEventThrottle={16}>
              {creds.user.mustChangePassword ? (
                <View style={[styles.notice, { backgroundColor: c.subtle }]}>
                  <MaterialIcons name="info-outline" size={18} color={c.secondary} />
                  <Text style={[styles.noticeText, { color: c.primary }]}>
                    This account still uses its generated password. Please change it below.
                  </Text>
                </View>
              ) : null}
              <View ref={tourRef("profile")} style={[styles.profile, { backgroundColor: c.subtle }]}>
                <Pressable onPress={changePhoto} accessibilityLabel="Change your profile photo" disabled={photoBusy}>
                  <Avatar
                    name={creds.user.displayName}
                    uri={avatarFor(profileAvatar)}
                    state={me ? freshness(me) : "offline"}
                    size={52}
                    gapColor={c.subtle}
                  />
                  <View style={[styles.cameraBadge, { backgroundColor: c.secondary, borderColor: c.subtle }]}>
                    {photoBusy ? (
                      <ActivityIndicator size="small" color={c.onSecondary} />
                    ) : (
                      <MaterialIcons name="photo-camera" size={13} color={c.onSecondary} />
                    )}
                  </View>
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.deviceName, { color: c.primary }]} numberOfLines={1}>
                    {creds.user.displayName}
                  </Text>
                  <Text style={[styles.deviceMeta, { color: c.muted }]} numberOfLines={1}>
                    @{creds.user.username} · {creds.deviceId}
                  </Text>
                  {/* A real button with a height of its own: a bare text link took no taps on Android.
                      The photo itself is changed or removed through the camera badge. */}
                  <View style={styles.profileActions}>
                    <Pressable
                      style={({ pressed }) => [styles.profileButton, { backgroundColor: c.raised, opacity: pressed ? 0.7 : 1 }]}
                      onPress={() => setEditingProfile((open) => !open)}
                      accessibilityRole="button"
                    >
                      <MaterialIcons name={editingProfile ? "expand-less" : "edit"} size={15} color={c.primary} />
                      <Text style={[styles.profileButtonText, { color: c.primary }]}>Edit profile</Text>
                    </Pressable>
                  </View>
                  {photoError ? <Text style={[styles.error, { color: c.secondary }]}>{photoError}</Text> : null}
                </View>
              </View>

              {editingProfile ? (
                <ProfileForm auth={creds} user={creds.user} onSaved={(saved) => changeUser(saved)} onClose={() => setEditingProfile(false)} />
              ) : null}

              <Pressable
                ref={tourRef("groupsEntry")}
                style={[styles.groupsEntry, { backgroundColor: c.subtle }]}
                onPress={() => setSheet("groups")}
                accessibilityLabel={pending > 0 ? `Groups, ${pending} pending invitations` : "Groups"}
              >
                <MaterialIcons name="group" size={20} color={c.primary} />
                <Text style={[styles.groupsEntryText, { color: c.primary }]}>Groups</Text>
                {pending > 0 && (
                  <View style={[styles.badge, { backgroundColor: c.secondary }]}>
                    <Text style={[styles.badgeText, { color: c.onSecondary }]}>{badgeText(pending)}</Text>
                  </View>
                )}
                <MaterialIcons name="chevron-right" size={22} color={c.muted} />
              </Pressable>

              {alertsEnabled && (
                <Pressable
                  ref={tourRef("alertsEntry")}
                  style={[styles.groupsEntry, { backgroundColor: c.subtle, marginTop: 10 }]}
                  onPress={() => setSheet("alerts")}
                  accessibilityLabel="Arrival alerts"
                >
                  <MaterialIcons name="where-to-vote" size={20} color={c.primary} />
                  <Text style={[styles.groupsEntryText, { color: c.primary }]}>Arrival alerts</Text>
                  <MaterialIcons name="chevron-right" size={22} color={c.muted} />
                </Pressable>
              )}

              {invitesEnabled && (
                <>
                  <Pressable
                    ref={tourRef("inviteCodesEntry")}
                    style={[styles.groupsEntry, { backgroundColor: c.subtle, marginTop: 10 }]}
                    onPress={() => setSheet("inviteCodes")}
                    accessibilityLabel="Invite codes"
                  >
                    <MaterialIcons name="vpn-key" size={20} color={c.primary} />
                    <Text style={[styles.groupsEntryText, { color: c.primary }]}>Invite codes</Text>
                    <MaterialIcons name="chevron-right" size={22} color={c.muted} />
                  </Pressable>
                  <Pressable
                    style={[styles.groupsEntry, { backgroundColor: c.subtle, marginTop: 10 }]}
                    onPress={() => setSheet("notifications")}
                    accessibilityLabel={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
                  >
                    <MaterialIcons name="notifications-none" size={20} color={c.primary} />
                    <Text style={[styles.groupsEntryText, { color: c.primary }]}>Notifications</Text>
                    {unread > 0 && (
                      <View style={[styles.badge, { backgroundColor: c.secondary }]}>
                        <Text style={[styles.badgeText, { color: c.onSecondary }]}>{badgeText(unread)}</Text>
                      </View>
                    )}
                    <MaterialIcons name="chevron-right" size={22} color={c.muted} />
                  </Pressable>
                </>
              )}

              <Text style={[styles.sectionTitle, { color: c.muted }]}>Position updates</Text>
              <View ref={tourRef("presets")} style={styles.presetRow}>
                {(Object.keys(REPORTING_PRESETS) as ReportingPreset[]).map((key) => {
                  const active = key === preset;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => changePreset(key)}
                      style={[styles.presetChip, { backgroundColor: active ? c.secondary : c.subtle }]}
                    >
                      <Text style={[styles.presetLabel, { color: active ? c.onSecondary : c.primary }]}>
                        {REPORTING_PRESETS[key].label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={[styles.presetHint, { color: c.muted }]}>{REPORTING_PRESETS[preset].description}</Text>

              <Text style={[styles.sectionTitle, { color: c.muted }]}>Map</Text>
              <Pressable
                style={[styles.switchRow, { backgroundColor: c.subtle, marginTop: 0 }]}
                onPress={() => changeMap3d(!map3d)}
                accessibilityRole="switch"
                accessibilityLabel="3D map"
                accessibilityState={{ checked: map3d }}
              >
                <MaterialIcons name="terrain" size={20} color={c.primary} />
                <Text style={[styles.groupsEntryText, { color: c.primary }]}>3D map</Text>
                <Switch
                  value={map3d}
                  onValueChange={changeMap3d}
                  trackColor={{ true: c.secondary, false: c.raised }}
                  thumbColor={map3d ? c.onSecondary : undefined}
                />
              </Pressable>
              <Text style={[styles.presetHint, { color: c.muted }]}>
                Mountains and buildings in 3D. Tilt with two fingers, turn by twisting. Loads more map data.
              </Text>

              {myDevices.length > 1 ? (
                <>
                  <Text style={[styles.sectionTitle, { color: c.muted }]}>Main device</Text>
                  <View style={styles.chipRow}>
                    {[null, ...myDevices.map((d) => d.deviceId)].map((id) => {
                      const active = id === (creds.user.primaryDeviceId ?? null);
                      return (
                        <Pressable
                          key={id ?? "auto"}
                          onPress={() => pickPrimary(id)}
                          style={[styles.deviceChip, { backgroundColor: active ? c.secondary : c.subtle }]}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                        >
                          <Text style={[styles.presetLabel, { color: active ? c.onSecondary : c.primary }]}>{id ?? "Automatic"}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text style={[styles.presetHint, { color: c.muted }]}>
                    The device that stands for you on the map and in the list. Automatic takes one that is online.
                  </Text>
                </>
              ) : null}

              <MyDevicesSection auth={creds} />

              <HideSection
                auth={creds}
                hiddenUntil={creds.user.hiddenUntil}
                onChange={(fresh) => {
                  setCreds((current) => (current ? { ...current, user: fresh } : current));
                  updateStoredUser(fresh).catch(() => {});
                }}
              />

              {reviewNotify !== null && (
                <>
                  <Text style={[styles.sectionTitle, { color: c.muted }]}>Review</Text>
                  <Pressable
                    ref={tourRef("reviewEntry")}
                    style={[styles.groupsEntry, { backgroundColor: c.subtle, marginTop: 0 }]}
                    onPress={() => openReview()}
                    accessibilityLabel="Review of your week or month"
                  >
                    <MaterialIcons name="insights" size={20} color={c.primary} />
                    <Text style={[styles.groupsEntryText, { color: c.primary }]}>Your week and month</Text>
                    <MaterialIcons name="chevron-right" size={22} color={c.muted} />
                  </Pressable>
                  {/* The whole row takes the tap, the switch alone is a small target. */}
                  <Pressable
                    style={[styles.switchRow, { backgroundColor: c.subtle }]}
                    onPress={() => changeReviewNotify(!reviewNotify)}
                    accessibilityRole="switch"
                    accessibilityLabel="Weekly review notification"
                    accessibilityState={{ checked: reviewNotify }}
                  >
                    <MaterialIcons name="notifications-none" size={20} color={c.primary} />
                    <Text style={[styles.groupsEntryText, { color: c.primary }]}>Weekly review notification</Text>
                    <Switch
                      value={reviewNotify}
                      onValueChange={changeReviewNotify}
                      trackColor={{ true: c.secondary, false: c.raised }}
                      thumbColor={reviewNotify ? c.onSecondary : undefined}
                    />
                  </Pressable>
                  <Text style={[styles.presetHint, { color: c.muted }]}>
                    {reviewNote || "Mondays for the week before, and on the first of the month for the month."}
                  </Text>
                </>
              )}

              {sharingEnabled && (
                <Pressable
                  ref={tourRef("sharingEntry")}
                  style={[styles.groupsEntry, { backgroundColor: c.subtle }]}
                  onPress={() => setSheet("timelineSharing")}
                  accessibilityLabel="Share my timeline"
                >
                  <MaterialIcons name="timeline" size={20} color={c.primary} />
                  <Text style={[styles.groupsEntryText, { color: c.primary }]}>Share my timeline</Text>
                  <MaterialIcons name="chevron-right" size={22} color={c.muted} />
                </Pressable>
              )}

              {/* Preview and development builds only, it renders nothing elsewhere. */}
              <DeveloperSection auth={creds} />

              <PasswordForm auth={creds} onChanged={passwordChanged} />

              <Pressable style={[styles.logout, { backgroundColor: c.subtle }]} onPress={logout}>
                <MaterialIcons name="logout" size={20} color={c.secondary} />
                <Text style={[styles.logoutText, { color: c.secondary }]}>Log out</Text>
              </Pressable>
              <Pressable
                style={[styles.versionRow]}
                onPress={async () => {
                  setUpdateNote("Checking…");
                  const result = await checkAndPrompt(true);
                  setUpdateNote(
                    result === "current" ? "You have the latest version." : result === "failed" ? "Could not check for updates." : result === "unavailable" ? "Updates are off in this build." : "A new version is ready."
                  );
                }}
                accessibilityLabel="Check for updates"
              >
                <Text style={[styles.versionText, { color: c.muted }]}>
                  {updateNote ?? `Check for updates${updateLabel() ? ` · ${updateLabel()}` : ""}`}
                </Text>
                {serverLabel && <Text style={[styles.versionText, { color: c.muted, marginTop: 4 }]}>{serverLabel}</Text>}
              </Pressable>
            </ScrollView>
          )}
        </Animated.View>
        {/* After the sheet has slid in, so what is on it is measured where it ends up. */}
        {tourOpen && tourSheet !== null && sheet === tourSheet && tourOverlay(450)}
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const shadow = {
  elevation: 6,
  shadowColor: "#000",
  shadowOpacity: 0.22,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 6 },
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  webview: { flex: 1 },
  bar: {
    position: "absolute",
    left: 12,
    right: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 68,
    paddingLeft: 18,
    paddingRight: 10,
    paddingVertical: 10,
    borderRadius: 22,
    ...shadow,
  },
  barTitle: { fontSize: 17, fontWeight: "700" },
  stack: { flexDirection: "row", alignItems: "center" },
  gear: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  map3d: { position: "absolute", right: 12, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", ...shadow },
  map3dText: { fontSize: 14, fontWeight: "800", letterSpacing: 0.3 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  metaDot: { width: 7, height: 7, borderRadius: 4 },
  sheetHost: { flex: 1, justifyContent: "flex-end" },
  backdrop: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.4)" },
  notice: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 12, marginTop: 14 },
  noticeText: { flex: 1, fontSize: 13.5 },
  sheet: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 18,
    paddingTop: 10,
    maxHeight: "85%",
  },
  grabArea: { paddingTop: 4, paddingBottom: 16, marginTop: -4 },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, opacity: 0.35 },
  sheetHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  dot: { position: "absolute", top: 5, right: 5, width: 11, height: 11, borderRadius: 6, borderWidth: 2 },
  chipScroll: { flexGrow: 0, marginTop: 10 },
  chips: { gap: 8, alignItems: "center" },
  groupChip: { height: 34, maxWidth: 180, paddingHorizontal: 14, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  groupChipText: { fontSize: 13.5, fontWeight: "600" },
  groupsEntry: { flexDirection: "row", alignItems: "center", gap: 12, height: 52, paddingHorizontal: 16, borderRadius: 14, marginTop: 14 },
  groupsEntryText: { flex: 1, fontSize: 15, fontWeight: "600" },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingLeft: 16, paddingRight: 10, borderRadius: 14, marginTop: 10 },
  badge: { minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  badgeText: { fontSize: 12, fontWeight: "800" },
  sheetTitle: { fontSize: 24, fontWeight: "800", letterSpacing: -0.3 },
  sheetMeta: { fontSize: 13, marginTop: 2, marginBottom: 8 },
  headerActions: { flexDirection: "row", gap: 8 },
  headerButton: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  deviceList: { maxHeight: 420 },
  empty: { paddingVertical: 14 },
  linked: { marginLeft: 22, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: "rgba(128,128,128,0.25)", marginBottom: 6 },
  linkedRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 2, paddingHorizontal: 6 },
  // The tappable part of a row, with the highlight; the buttons beside it are their own controls.
  rowPress: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6, paddingHorizontal: 6, borderRadius: 12 },
  chevron: { width: 30, height: 34, alignItems: "center", justifyContent: "center" },
  linkedName: { fontSize: 14.5, fontWeight: "600" },
  deviceRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 1 },
  deviceName: { fontSize: 15.5, fontWeight: "600" },
  findButton: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  askButton: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  pingNote: { fontSize: 12, marginTop: 2 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  deviceChip: { borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14 },
  deviceMeta: { fontSize: 12.5 },
  // The text gives way first, so a battery next to it stays on the line.
  metaText: { flexShrink: 1 },
  profile: { flexDirection: "row", alignItems: "center", gap: 14, padding: 14, borderRadius: 18, marginTop: 14 },
  cameraBadge: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  profileActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  profileButton: { flexDirection: "row", alignItems: "center", gap: 5, height: 34, paddingHorizontal: 12, borderRadius: 10 },
  profileButtonText: { fontSize: 13, fontWeight: "600" },
  error: { fontSize: 12, marginTop: 4 },
  sectionTitle: { fontSize: 13, fontWeight: "600", marginTop: 20, marginBottom: 8 },
  presetRow: { flexDirection: "row", gap: 8 },
  presetChip: { flex: 1, borderRadius: 12, paddingVertical: 11, alignItems: "center" },
  presetLabel: { fontSize: 13, fontWeight: "600" },
  presetHint: { fontSize: 12, marginTop: 8 },
  logout: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 22,
    height: 50,
    borderRadius: 14,
  },
  logoutText: { fontSize: 15, fontWeight: "600" },
  versionRow: { alignItems: "center", paddingVertical: 14 },
  versionText: { fontSize: 12 },
});
