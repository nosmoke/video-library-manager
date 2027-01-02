import type { ItemTarget } from "@vlm/core";
import { useEffect, useState, type ReactNode } from "react";
import { currentItem, useActions, useNoBrowserMenus, useShortcutKeys } from "./actions.ts";
import { useArrowKeys } from "./arrows.ts";
import { AutomaticDiscs } from "./automatic-discs.ts";
import { useAutomaticScans } from "./automatic-scans.ts";
import { useBackupLibrary } from "./backup.ts";
import { isBrowsing, isSection } from "./browsing.ts";
import { Logo } from "./logo.tsx";
import { GoToActions, UnlessHidden } from "./categories.tsx";
import { ChooseProfile } from "./choose-profile.tsx";
import { CommandBox } from "./command-box.tsx";
import { Correction, startCorrecting } from "./correct-title.tsx";
import { stopEditing, useEditing, useEditingEnds, whenEditing } from "./editing.ts";
import { toggleEditButtons } from "./editing-parts.tsx";
import { useLastOpened } from "./first-page.tsx";
import { services } from "./firebase.ts";
import { useIdentifier } from "./identify/identifier.ts";
import { useFolderFinder } from "./folder-finder.ts";
import { toggleFullScreen } from "./full-screen.ts";
import { toggleIgnored, useIgnored } from "./ignored.ts";
import { WholeLibraryContext, useLibraryIndex } from "./library-index.ts";
import { findPage } from "./navigation.tsx";
import { showOverlay, useOverlay } from "./overlay.ts";
import { can, platform } from "./platform.ts";
import { useChosenProfile } from "./profile-choice.ts";
import { ProfileButton } from "./profile-dialog.tsx";
import { RootsContext, useLibraryRoots } from "./roots.ts";
import { goBack, goForward, useCanGoBack, useCanGoForward, useRoute } from "./route.ts";
import { scanner, useScanner } from "./scanner.ts";
import { SEARCH_BOX } from "./search-box.tsx";
import { toggleTheme } from "./theme.ts";
import { toggleOnlyOwned } from "./only-owned.ts";
import { ScreenSaver } from "./screen-saver-view.tsx";
import { useSession } from "./session.ts";
import { Shell, Versions } from "./shell.tsx";
import { ShortcutHelp } from "./shortcut-list.tsx";
import { WatchingProvider } from "./watching-provider.tsx";

export function App() {
  const { session, signIn, signOut, retry } = useSession();
  const route = useRoute();
  const page = findPage(route);
  const canGoBack = useCanGoBack();
  const canGoForward = useCanGoForward();
  const databaseVersion = "databaseVersion" in session ? session.databaseVersion : null;
  const uid = session.state === "ready" ? session.user.uid : null;
  const db = services?.db ?? null;
  const library = useIgnored(db, uid, useLibraryIndex(db, uid));
  const roots = useLibraryRoots(db, uid);
  useScanner(db, uid, library, roots);
  useFolderFinder(db, uid, library, roots);
  useAutomaticScans(roots);
  useBackupLibrary(library, uid);
  useIdentifier(library, uid);

  const overlay = useOverlay();
  const [commandTarget, setCommandTarget] = useState<ItemTarget | null>(null);
  const chosen = useChosenProfile(uid);
  const hasChosen = chosen !== null;
  useLastOpened(uid, chosen, page.id);
  const isOpen = uid !== null && hasChosen;
  const editing = useEditing();
  useEditingEnds();

  useShortcutKeys();
  useNoBrowserMenus();
  useArrowKeys();
  useActions([
    {
      id: "commands",
      label: "Open the command box",
      group: "Find",
      keys: ["ctrl+k"],
      available: isOpen,
      run: () => {
        setCommandTarget(currentItem());
        showOverlay("commands");
      },
    },
    {
      id: "search",
      label: "Search",
      group: "Find",
      keys: ["/"],
      available: isOpen,
      run: () => {
        const box = document.getElementById(SEARCH_BOX) as HTMLInputElement | null;
        box?.focus();
        box?.select();
      },
    },
    {
      id: "filters",
      label: "Show filters",
      group: "Find",
      keys: ["f"],
      available: isOpen && isBrowsing(page.id),
      run: () => showOverlay("filters"),
    },
    {
      id: "edit",
      label: "Show or hide the editing buttons",
      group: "Title",
      keys: ["e"],
      available: isOpen && ["title", "file", "disc"].includes(page.id),
      run: () => toggleEditButtons(route),
    },
    {
      id: "correct",
      label: "Change what this is",
      group: "Title",
      keys: ["c"],
      available: isOpen,
      onItem: true,
      run: (target) => whenEditing(() => startCorrecting(target, library)),
    },
    {
      id: "ignore",
      label: "Ignore, or stop ignoring",
      group: "Title",
      keys: ["x"],
      available: isOpen && library.ready,
      onItem: true,
      run: (target) => whenEditing(() => toggleIgnored(library, target)),
    },
    {
      id: "only-owned",
      label: "Show only the episodes you have, or all",
      group: "Title",
      keys: ["o"],
      available: page.id === "title",
      run: toggleOnlyOwned,
    },
    {
      id: "menu",
      label: "Open the menu",
      group: "Go to",
      keys: ["m"],
      available: isOpen,
      run: () => showOverlay("menu"),
    },
    {
      id: "view",
      label: "Switch between one title and all posters",
      group: "Find",
      keys: ["v"],
      available: isOpen && (isSection(page.id) || page.id === "home"),
      run: () => document.querySelector<HTMLElement>(".view-switch")?.click(),
    },
    {
      id: "back",
      label: "Go back",
      group: "Go to",
      keys: ["escape"],
      available: canGoBack,
      run: goBack,
    },
    {
      id: "forward",
      label: "Go forward",
      group: "Go to",
      available: canGoForward,
      run: goForward,
    },
    {
      id: "theme",
      label: "Switch between light and dark",
      group: "App",
      keys: ["t"],
      run: toggleTheme,
    },
    {
      id: "editing",
      label: editing ? "Turn off editing" : "Turn on editing",
      group: "App",
      available: isOpen,
      run: editing ? stopEditing : () => whenEditing(() => {}),
    },
    {
      id: "shortcuts",
      label: "Show all shortcuts",
      group: "App",
      keys: ["?"],
      run: () => showOverlay("shortcuts"),
    },
  ]);
  // A panel belongs to the page it was opened on.
  const place = `${page.id}/${route.id ?? ""}`;
  // oxlint-disable-next-line react/exhaustive-effect-dependencies
  useEffect(() => showOverlay(null), [place]);
  useActions([
    {
      id: "full-screen",
      label: "Turn full screen on or off",
      group: "App",
      keys: ["f11"],
      needs: "window",
      inDialogs: true,
      run: toggleFullScreen,
    },
    {
      id: "rescan",
      label: "Scan library folders",
      group: "App",
      keys: ["f5"],
      needs: "scan",
      available: editing,
      run: () => void scanner.scan(),
    },
  ]);

  if (session.state !== "ready" && page.id !== "about") {
    return (
      <Gate>
        {session.state === "loading" && <p role="status">Opening your library…</p>}
        {session.state === "not-configured" && (
          <Message title="Not connected yet">
            This build was made without Firebase settings, so it cannot open a library.
          </Message>
        )}
        {session.state === "signed-out" && (
          <>
            <p>Sign in with the Google account that owns this library.</p>
            <button className="primary" onClick={() => void signIn()}>
              {session.busy ? "Try again" : "Sign in with Google"}
            </button>
            {session.busy && <p role="status">Finish signing in in the window that opened.</p>}
            {session.error && <p role="alert">{session.error}</p>}
          </>
        )}
        {session.state === "not-allowed" && (
          <Message title="This account has no access">
            {session.user.email} cannot open this library. Sign in with the account that owns it.
            <button className="primary" onClick={() => void signOut()}>
              Use another account
            </button>
          </Message>
        )}
        {session.state === "update-app" && (
          <Message title="Update needed">
            Your library uses database format {session.databaseVersion}, which is newer than this
            version of the app.{" "}
            {platform === "web" ? (
              "Reload the page to get the latest version."
            ) : (
              <>
                Get the latest version from{" "}
                <span className="selectable">
                  github.com/nosmoke/video-library-manager/releases
                </span>
                .
              </>
            )}
          </Message>
        )}
        {session.state === "offline" && (
          <Message title="You are offline">
            Connect to the internet to open your library for the first time on this device.
            <button className="primary" onClick={retry}>
              Try again
            </button>
          </Message>
        )}
        {session.state === "failed" && (
          <Message title="The library could not be opened">
            {session.message}
            <button className="primary" onClick={retry}>
              Try again
            </button>
          </Message>
        )}
      </Gate>
    );
  }

  const account = {
    email: "user" in session ? session.user.email : null,
    signOut: () => void signOut(),
  };
  const isReady = session.state === "ready";
  // About shows nothing of the library, and is there before signing in too.
  const content =
    uid !== null && !hasChosen && page.id !== "about" ? (
      <ChooseProfile uid={uid} />
    ) : (
      <>
        <GoToActions />
        <Shell current={page.id} place={place} profile={isReady && <ProfileButton />}>
          <UnlessHidden page={page.id}>
            {page.render({ route, account, databaseVersion })}
          </UnlessHidden>
        </Shell>
        {overlay === "commands" && (
          <CommandBox target={commandTarget} onClose={() => showOverlay(null)} />
        )}
        <Correction route={route} />
        {overlay === "shortcuts" && <ShortcutHelp onClose={() => showOverlay(null)} />}
      </>
    );
  return (
    <WholeLibraryContext value={library}>
      <RootsContext value={roots}>
        <WatchingProvider
          db={isReady && services ? services.db : null}
          uid={isReady ? session.user.uid : null}
          ownerName={isReady ? session.user.displayName : null}
        >
          {content}
          {can("screen-saver") && isReady && <ScreenSaver />}
          {can("dvd-profiler") && isReady && <AutomaticDiscs />}
        </WatchingProvider>
      </RootsContext>
    </WholeLibraryContext>
  );
}

function Gate({ children }: { children: ReactNode }) {
  return (
    <div className="gate">
      <GoToActions />
      <main>
        <h1>
          <Logo />
        </h1>
        {children}
      </main>
      <Versions link />
    </div>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="message">
      <h2>{title}</h2>
      <div>{children}</div>
    </section>
  );
}
