import { initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  connectAuthEmulator,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signInWithCredential,
  signInWithPopup,
  type Auth,
} from "firebase/auth";
import {
  CACHE_SIZE_UNLIMITED,
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from "firebase/firestore";
import { native, platform } from "./platform.ts";

export interface Services {
  auth: Auth;
  db: Firestore;
}

function start(): Services | null {
  if (!__FIREBASE_CONFIG__) return null;
  const app = initializeApp(__FIREBASE_CONFIG__);
  // Pop-up support loads a script from Google, which the Windows app does not use.
  const auth =
    platform === "windows"
      ? initializeAuth(app, { persistence: indexedDBLocalPersistence })
      : getAuth(app);
  // The local copy keeps the library visible offline and saves reads.
  const db = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
      // Dropping old records to save space would mean reading them all again.
      cacheSizeBytes: CACHE_SIZE_UNLIMITED,
    }),
  });
  if (__EMULATORS__) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
    // Lets the end-to-end tests sign in. Released builds do not contain this.
    Object.assign(window, {
      signInForTest: (email: string) =>
        signInWithCredential(
          auth,
          GoogleAuthProvider.credential(
            JSON.stringify({ sub: email, email, email_verified: true }),
          ),
        ),
    });
  }
  return { auth, db };
}

/** Null when this build was made without Firebase settings. */
export const services = start();

export async function signIn(auth: Auth): Promise<void> {
  if (platform === "windows") {
    // Google refuses to sign in inside embedded windows.
    const idToken = await native.googleSignIn();
    await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
    return;
  }
  await signInWithPopup(auth, chooseAccount());
}

function chooseAccount(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}

/** Signs in again with the account that is signed in, and refuses any other. */
export async function confirmOwner({ currentUser }: Auth): Promise<void> {
  if (!currentUser) throw new Error("Nobody is signed in.");
  if (platform === "windows") {
    const credential = GoogleAuthProvider.credential(await native.googleSignIn());
    await reauthenticateWithCredential(currentUser, credential);
  } else await reauthenticateWithPopup(currentUser, chooseAccount());
}
