"use client";

import { CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import styles from "./notification.module.css";

type NotificationType = "success" | "info" | "warning" | "error";
type NotificationVariant = "default" | "quiz";

type NotificationInput = {
  type: NotificationType;
  title: string;
  message: string;
  critical?: boolean;
};

type NotificationItem = NotificationInput & {
  id: number;
  closing: boolean;
};

type NotificationContextValue = {
  notify: (notification: NotificationInput) => void;
  isProviderMounted: boolean;
};

const NotificationContext = createContext<NotificationContextValue>({ notify: () => undefined, isProviderMounted: false });
const NOTIFICATION_DURATION: Record<NotificationType, number> = {
  success: 10_000,
  info: 10_000,
  warning: 10_000,
  error: 30_000,
};
const QUIZ_NOTIFICATION_DURATION: Record<NotificationType, number> = {
  success: 2_000,
  info: 3_000,
  warning: 4_000,
  error: 5_000,
};
const NOTIFICATION_EXIT_DURATION = 180;
const MAX_NOTIFICATIONS = 4;

// 공통 Notification Context 접근
export function useNotification() {
  return useContext(NotificationContext);
}

// Notification Stack 렌더링
function NotificationCenter({
  notifications,
  onClose,
  variant,
}: {
  notifications: NotificationItem[];
  onClose: (id: number) => void;
  variant: NotificationVariant;
}) {
  return (
    <div className={styles.notificationCenter} data-presentation={variant} aria-label="알림">
      {notifications.map((notification) => (
        <section
          className={`${styles.notification} ${styles[`notification${notification.type[0].toUpperCase()}${notification.type.slice(1)}`]}`}
          data-closing={notification.closing || undefined}
          key={notification.id}
          role={notification.type === "error" ? "alert" : "status"}
          aria-live={notification.type === "error" ? "assertive" : "polite"}
        >
          <div className={styles.notificationIcon} aria-hidden="true">
            {notification.type === "success" ? <CircleCheck /> : null}
            {notification.type === "info" ? <Info /> : null}
            {notification.type === "warning" || notification.type === "error" ? <TriangleAlert /> : null}
          </div>
          <div className={styles.notificationCopy}>
            <strong className="type-body">{notification.title}</strong>
            <p className="type-small">{notification.message}</p>
          </div>
          <button className={styles.notificationClose} type="button" aria-label={`${notification.title} 알림 닫기`} onClick={() => onClose(notification.id)}>
            <X aria-hidden="true" />
          </button>
        </section>
      ))}
    </div>
  );
}

// Admin·Tools에서 재사용하는 알림 상태와 Timer 정책
export function NotificationProvider({
  children,
  topOffset,
  variant = "default",
}: {
  children: ReactNode;
  topOffset?: string;
  variant?: NotificationVariant;
}) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const notificationId = useRef(0);
  const notificationTimers = useRef(new Map<number, number>());
  const notificationsRef = useRef(notifications);

  const updateNotifications = useCallback((next: NotificationItem[]) => {
    notificationsRef.current = next;
    setNotifications(next);
  }, []);

  const beginExit = useCallback((id: number) => {
    const timer = notificationTimers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      notificationTimers.current.delete(id);
    }

    notificationTimers.current.set(id, window.setTimeout(() => {
      notificationTimers.current.delete(id);
      updateNotifications(notificationsRef.current.filter((notification) => notification.id !== id));
    }, NOTIFICATION_EXIT_DURATION));
  }, [updateNotifications]);

  const closeNotification = useCallback((id: number) => {
    const current = notificationsRef.current;
    if (!current.some((notification) => notification.id === id && !notification.closing)) return;
    updateNotifications(current.map((notification) => (
      notification.id === id ? { ...notification, closing: true } : notification
    )));
    beginExit(id);
  }, [beginExit, updateNotifications]);

  const notify = useCallback((notification: NotificationInput) => {
    const id = notificationId.current + 1;
    notificationId.current = id;
    const current = notificationsRef.current;
    const active = current.filter((item) => !item.closing);
    const oldestDismissible = active.length >= MAX_NOTIFICATIONS
      ? active.find((item) => !item.critical) ?? null
      : null;
    const next = [
      ...current.map((item) => item.id === oldestDismissible?.id ? { ...item, closing: true } : item),
      { ...notification, id, closing: false },
    ];
    updateNotifications(next);
    if (oldestDismissible) beginExit(oldestDismissible.id);

    const duration = variant === "quiz"
      ? notification.critical ? null : QUIZ_NOTIFICATION_DURATION[notification.type]
      : NOTIFICATION_DURATION[notification.type];
    if (duration !== null) {
      notificationTimers.current.set(id, window.setTimeout(() => closeNotification(id), duration));
    }
  }, [beginExit, closeNotification, updateNotifications, variant]);

  useEffect(() => () => {
    notificationTimers.current.forEach((timer) => window.clearTimeout(timer));
    notificationTimers.current.clear();
  }, []);

  return (
    <NotificationContext.Provider value={{ notify, isProviderMounted: true }}>
      <div style={topOffset ? { "--notification-top-offset": topOffset } as CSSProperties : undefined}>
      {children}
      <NotificationCenter notifications={notifications} onClose={closeNotification} variant={variant} />
      </div>
    </NotificationContext.Provider>
  );
}

export type { NotificationInput, NotificationType };
