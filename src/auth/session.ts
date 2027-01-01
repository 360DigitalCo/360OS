import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { OSUser } from "../os/types";

type AuthMode = "sign-in" | "sign-up";
type StatusTone = "neutral" | "success" | "error";

interface AuthCallbacks {
  onAuthenticated(user: OSUser): void;
  onSignedOut(): void;
  onStatus(message: string, tone: StatusTone): void;
  onBusy(busy: boolean): void;
}

interface SubmitCredentials {
  mode: AuthMode;
  email: string;
  password: string;
  username?: string;
  captchaToken: string;
}

interface ProfileRecord {
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  banned: boolean | null;
  account_deleted: boolean | null;
}

export function createAuthSession(callbacks: AuthCallbacks) {
  let activeUserId: string | null = null;
  let loadingUserId: string | null = null;

  async function loadUser(user: User): Promise<void> {
    if (activeUserId === user.id || loadingUserId === user.id) {
      return;
    }

    loadingUserId = user.id;
    callbacks.onStatus("Loading your 360 profile…", "neutral");

    try {
      const { data: profileData, error } = await supabase
        .from("profiles")
        .select("username, display_name, avatar_url, banned, account_deleted")
        .eq("id", user.id)
        .maybeSingle();

      const profile = profileData as ProfileRecord | null;

      if (error) {
        callbacks.onStatus(`Signed in, but your 360 profile could not be loaded: ${error.message}`, "error");
        return;
      }

      if (profile?.banned || profile?.account_deleted) {
        await supabase.auth.signOut();
        callbacks.onStatus("This 360 account is not available for sign-in.", "error");
        return;
      }

      const email = user.email ?? "";
      const metadataUsername = typeof user.user_metadata?.username === "string"
        ? user.user_metadata.username
        : "";
      const username = profile?.username || metadataUsername || email.split("@")[0] || "360user";
      const displayName = profile?.display_name || username || email || "360 user";

      activeUserId = user.id;
      callbacks.onStatus("", "neutral");
      callbacks.onAuthenticated({
        id: user.id,
        email,
        username,
        displayName,
        avatarUrl: profile?.avatar_url ?? null
      });
    } finally {
      if (loadingUserId === user.id) {
        loadingUserId = null;
      }
    }
  }

  const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
    queueMicrotask(() => {
      if (event === "SIGNED_OUT") {
        activeUserId = null;
        loadingUserId = null;
        callbacks.onSignedOut();
        return;
      }

      if (session && (
        event === "INITIAL_SESSION" ||
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "USER_UPDATED"
      )) {
        void loadUser(session.user);
      }
    });
  });

  async function restore(): Promise<void> {
    const { data, error } = await supabase.auth.getSession();

    if (error) {
      callbacks.onStatus(error.message, "error");
      return;
    }

    if (data.session) {
      await loadUser(data.session.user);
    }
  }

  async function submit(credentials: SubmitCredentials): Promise<void> {
    callbacks.onBusy(true);
    callbacks.onStatus(credentials.mode === "sign-up" ? "Creating your 360 account…" : "Signing in…", "neutral");

    try {
      if (credentials.mode === "sign-up") {
        const username = credentials.username?.trim() ?? "";
        if (!username) {
          callbacks.onStatus("Enter the username for your 360 account.", "error");
          return;
        }

        const { data, error } = await supabase.auth.signUp({
          email: credentials.email,
          password: credentials.password,
          options: {
            captchaToken: credentials.captchaToken,
            data: { username }
          }
        });

        if (error) {
          callbacks.onStatus(error.message, "error");
          return;
        }

        if (data.session && data.user) {
          await loadUser(data.user);
        } else {
          callbacks.onStatus("Your 360 account was created. Check your email to confirm it, then sign in here.", "success");
        }
        return;
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: credentials.email,
        password: credentials.password,
        options: {
          captchaToken: credentials.captchaToken
        }
      });

      if (error) {
        callbacks.onStatus(error.message, "error");
        return;
      }

      if (data.user) {
        await loadUser(data.user);
      }
    } catch (error) {
      callbacks.onStatus(error instanceof Error ? error.message : "The 360 account request failed.", "error");
    } finally {
      callbacks.onBusy(false);
    }
  }

  async function signOut(): Promise<void> {
    callbacks.onBusy(true);
    const { error } = await supabase.auth.signOut();
    callbacks.onBusy(false);

    if (error) {
      callbacks.onStatus(error.message, "error");
    }
  }

  function dispose(): void {
    authListener.subscription.unsubscribe();
  }

  return { restore, submit, signOut, dispose };
}
