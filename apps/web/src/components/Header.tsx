"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "./Avatar";
import { getChatConversations, getNotifications } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useTranslation } from "@/lib/useTranslation";
import styles from "./Header.module.scss";

export function Header() {
  const { user, token, isLoggedIn, logout } = useAuth();
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const usernameSeed = String(user?.username ?? "").replace(/[^a-z0-9]/gi, "");
  const profileInitials = user
    ? usernameSeed.slice(0, 2).toUpperCase() || "MK"
    : "MK";

  const close = () => {
    setMenuOpen(false);
    setAccountMenuOpen(false);
  };

  useEffect(() => {
    if (!token || !isLoggedIn) {
      setUnreadCount(0);
      setUnreadChatCount(0);
      return;
    }

    const refreshUnreadCount = () => {
      getNotifications(token)
        .then((response) => setUnreadCount(response.unreadCount))
        .catch(() => setUnreadCount(0));
    };

    const refreshChatCount = () => {
      getChatConversations(token)
        .then((response) => setUnreadChatCount(response.totalUnread))
        .catch(() => setUnreadChatCount(0));
    };

    refreshUnreadCount();
    refreshChatCount();
    window.addEventListener("notifications:changed", refreshUnreadCount);
    window.addEventListener("chat:changed", refreshChatCount);
    return () => {
      window.removeEventListener("notifications:changed", refreshUnreadCount);
      window.removeEventListener("chat:changed", refreshChatCount);
    };
  }, [isLoggedIn, token]);

  useEffect(() => {
    if (!accountMenuOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) {
        setAccountMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAccountMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [accountMenuOpen]);

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <div className={styles.topRow}>
          <button
            className={styles.menuToggle}
            type="button"
            aria-label={t("toggleMenu")}
            aria-expanded={menuOpen}
            onClick={() => {
              setAccountMenuOpen(false);
              setMenuOpen((v) => !v);
            }}
          >
            <span />
            <span />
            <span />
          </button>
        </div>

        <div className={`${styles.navWrapper} ${menuOpen ? styles.open : ""}`}>
          <nav className={styles.nav}>
            <Link href="/" onClick={close}>{t("home")}</Link>
            <Link href="/recipes" onClick={close}>{t("recipes")}</Link>
            {isLoggedIn ? <Link href="/my-recipes" onClick={close}>{t("myRecipes")}</Link> : null}
            {isLoggedIn ? <Link href="/collections" onClick={close}>{t("collections")}</Link> : null}
            {isLoggedIn ? <Link href="/meal-planner" onClick={close}>{t("mealPlanner")}</Link> : null}
            {isLoggedIn ? <Link href="/find" onClick={close}>{t("findByIngredients")}</Link> : null}
            {isLoggedIn ? <Link href="/add-recipe" onClick={close}>{t("addRecipe")}</Link> : null}
            <Link href="/contact" onClick={close}>{t("contact")}</Link>
          </nav>

          <div className={styles.actions}>
            {isLoggedIn ? (
              <>
                <Link className={styles.notificationWrap} href="/notifications" title={t("notifications")} onClick={close}>
                  <span aria-hidden="true">🔔</span>
                  {unreadCount > 0 ? (
                    <span className={styles.notificationBadge}>{unreadCount > 9 ? "9+" : unreadCount}</span>
                  ) : null}
                </Link>
                <Link className={styles.notificationWrap} href="/chat" title={t("chatTitle")} onClick={close}>
                  <span aria-hidden="true">💬</span>
                  {unreadChatCount > 0 ? (
                    <span className={styles.notificationBadge}>{unreadChatCount > 9 ? "9+" : unreadChatCount}</span>
                  ) : null}
                </Link>
                <div className={styles.accountMenuWrap} ref={accountMenuRef}>
                  <button
                    className={styles.accountTrigger}
                    type="button"
                    title={t("profile")}
                    aria-label={t("profile")}
                    aria-haspopup="menu"
                    aria-expanded={accountMenuOpen}
                    onClick={() => setAccountMenuOpen((v) => !v)}
                  >
                    <Avatar
                      name={user?.username ?? "User"}
                      avatarUrl={user?.avatarUrl}
                      className={styles.profile}
                      imageClassName={styles.profileImage}
                      fallbackText={profileInitials}
                    />
                    <span className={styles.accountChevron} aria-hidden="true">▾</span>
                  </button>

                  <div
                    className={`${styles.accountMenu} ${accountMenuOpen ? styles.accountMenuOpen : ""}`}
                    role="menu"
                  >
                    <Link className={styles.accountMenuItem} href="/profile" role="menuitem" onClick={close}>
                      {t("profile")}
                    </Link>
                    {user?.isAdmin ? (
                      <Link className={styles.accountMenuItem} href="/admin/users" role="menuitem" onClick={close}>
                        {t("adminPanel")}
                      </Link>
                    ) : null}
                    <button
                      className={`${styles.accountMenuItem} ${styles.accountMenuLogout}`}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        logout();
                        close();
                      }}
                    >
                      {t("logout")}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <Link href="/login" onClick={close}>{t("login")}</Link>
                <Link className={styles.primary} href="/signup" onClick={close}>
                  {t("register")}
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
