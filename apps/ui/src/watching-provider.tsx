import {
  SECTIONS,
  buildCatalog,
  groupDiscs,
  onlyPurchases,
  physicalCopies,
  purchasedTitles,
  isLimited,
  limitLibrary,
  markCopies,
  readCategories,
  withoutCategories,
  targetKey,
  type DiscCollection,
  type ItemTarget,
  type ProfileItems,
  type SharedSettings,
  type UnclearCopy,
} from "@vlm/core";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DiscsContext, useDiscCollection } from "./discs.ts";
import { listNames } from "./text.ts";
import { useMarksOf } from "./marks-of.ts";
import { useTogether } from "./together.ts";
import { currentItem, useActions } from "./actions.ts";
import { browse, isBrowsing } from "./browsing.ts";
import { CatalogContext, ShownCatalogContext, usePageCatalog, useShownCatalog } from "./catalog.ts";
import { identifier } from "./identify/identifier.ts";
import {
  EMPTY_INDEX,
  LibraryContext,
  WholeLibraryContext,
  useLibrary,
  useWholeLibrary,
} from "./library-index.ts";
import { PinDialog } from "./editing-parts.tsx";
import { markUse } from "./idle.ts";
import { leaveToChoice, useIdleLogOut } from "./log-out.ts";
import type { Firestore } from "./metered.ts";
import { Notices, notify, reportFailure } from "./notices.tsx";
import { showOverlay, useOverlay } from "./overlay.ts";
import { itemHref } from "./poster.tsx";
import { chooseProfile, lastProfile, leaveProfile, useChosenProfile } from "./profile-choice.ts";
import { ProfileDialog, openProfiles } from "./profile-dialog.tsx";
import {
  createFirstProfile,
  followItems,
  followProfiles,
  settleCopies,
  type NamedProfile,
} from "./profiles.ts";
import { DEFAULT_SHARED_SETTINGS, followSharedSettings } from "./shared-settings.ts";
import { go, useRoute } from "./route.ts";
import {
  WatchingContext,
  commands,
  continueWatching,
  filesOf,
  isWatched,
  type Watching,
} from "./watching.ts";
import { useFacets } from "./watching-parts.tsx";

const EMPTY: ProfileItems = new Map();
const NOT_LOADED = "Your profiles could not be loaded. Restart the app or reload the page.";

/**
 * Loads the profiles and the marks of the chosen one, for everything inside,
 * and leaves out of the library what that profile may not see.
 * It is also there before a library is open, without giving anything, so that
 * the About page does not start again when the library opens.
 */
export function WatchingProvider({
  db,
  uid,
  ownerName,
  children,
}: {
  db: Firestore | null;
  uid: string | null;
  /** Names the first profile. */
  ownerName: string | null;
  children: ReactNode;
}) {
  const overlay = useOverlay();
  const [profiles, setProfiles] = useState<NamedProfile[]>([]);
  const chosen = useChosenProfile(uid);
  const [marks, setMarks] = useState<{ profileId: string; items: ProfileItems } | null>(null);
  /** Null until they are loaded. */
  const [loaded, setLoaded] = useState<SharedSettings | null>(null);
  const shared = loaded ?? DEFAULT_SHARED_SETTINGS;

  useEffect(() => {
    if (!db || !uid) return;
    const stop = followSharedSettings({ db, uid }, setLoaded);
    return () => {
      stop();
      setLoaded(null);
    };
  }, [db, uid]);
  useEffect(() => {
    if (!db || !uid) return;
    const stop = followProfiles(
      { db, uid },
      (all) => {
        setProfiles(all);
        if (all.length === 0) {
          const name = ownerName?.trim().split(/\s+/)[0] || "Me";
          createFirstProfile({ db, uid }, name.slice(0, 60)).catch(reportFailure(NOT_LOADED));
        }
      },
      reportFailure(NOT_LOADED),
    );
    return () => {
      stop();
      setProfiles([]);
    };
  }, [db, uid, ownerName]);

  // Titles are fetched again from TMDB when the country changes, on any device.
  const countryChangedAt = shared.ratingCountryChangedAt;
  useEffect(() => {
    if (countryChangedAt > 0) identifier.refreshSoon();
  }, [countryChangedAt]);

  const current = useMemo(
    () => profiles.find(({ id }) => id === chosen) ?? null,
    [profiles, chosen],
  );
  // It was deleted, here or on another device. Nobody else is chosen in its place.
  const isGone = chosen !== null && current === null && profiles.length > 0;
  useEffect(() => {
    if (isGone) leaveProfile();
  }, [isGone]);
  const profileId = current?.id ?? null;
  useEffect(() => {
    if (!db || !uid || profileId === null) return;
    return followItems(
      { db, uid, profileId },
      (items) => setMarks({ profileId, items }),
      reportFailure(NOT_LOADED),
    );
  }, [db, uid, profileId]);

  const { partners, setPartners } = useTogether(uid, profileId, profiles);
  const logOut = useCallback(() => {
    // Whoever watched along may be gone by the time that someone comes back.
    setPartners([]);
    leaveToChoice();
  }, [setPartners]);
  // Not with the default while the settings load, because the time in them may be longer.
  useIdleLogOut(chosen !== null && loaded ? loaded.idleMinutes : null, logOut);
  const partnerMarks = useMarksOf(
    db,
    uid,
    useMemo(() => partners.map(({ id }) => id), [partners]),
  );

  const stored = useWholeLibrary();
  // As text, because each change to any setting makes a new list, and this builds the catalog again.
  const tags = shared.knownLanguages.join(" ");
  const languages = useMemo(() => tags.split(" "), [tags]);
  const library = useMemo(() => ({ ...stored, languages }), [stored, languages]);
  const collection = useDiscCollection(db, uid);
  // It makes the pages of what is only on disc.
  useEffect(() => identifier.updateDiscs(collection), [collection]);
  const physical = useMemo(
    () => (collection ? physicalCopies(collection, library.titles) : undefined),
    [collection, library.titles],
  );
  const purchased = useMemo(
    () => (collection ? purchasedTitles(collection, library.titles) : undefined),
    [collection, library.titles],
  );
  const whole = useMemo(
    () =>
      buildCatalog(
        library.titles,
        library.files,
        library.ignored,
        library.films,
        physical,
        library.omdb,
        library.albums,
        library.trailers,
        library.languages,
        undefined,
        purchased,
      ),
    [library, physical, purchased],
  );
  // Each copy of a movie or an episode has its own mark, which older marks do not say.
  const { items: allMarks, unclear } = useMemo(
    () =>
      library.ready && marks
        ? markCopies(marks.items, (id) => filesOf(library, { type: "title", id }))
        : { items: marks?.items ?? EMPTY, unclear: [] },
    [library, marks],
  );
  const allPartners = useMemo(
    () =>
      db && uid
        ? partners.map((partner, index) => {
            const own = partnerMarks?.[index] ?? EMPTY;
            const { items } = library.ready
              ? markCopies(own, (id) => filesOf(library, { type: "title", id }))
              : { items: own };
            return { ...partner, ref: { db, uid, profileId: partner.id }, items };
          })
        : [],
    [db, uid, partners, partnerMarks, library],
  );
  const marksOwner = marks?.profileId ?? null;
  const settled = useRef(new Set<string>());
  useEffect(() => {
    if (!db || !uid || marksOwner === null) return;
    const idOf = ({ target, key }: UnclearCopy) => `${uid} ${marksOwner} ${target} ${key}`;
    // Once for each start of the app is enough, also when it fails.
    const open = unclear.filter((each) => !settled.current.has(idOf(each)));
    if (open.length === 0) return;
    for (const each of open) settled.current.add(idOf(each));
    settleCopies({ db, uid, profileId: marksOwner }, open).catch((error: unknown) =>
      console.error("The marks of the copies were not saved", error),
    );
  }, [db, uid, marksOwner, unclear]);

  const limits = current?.limits ?? null;
  const visible = useMemo(() => {
    // Until the profile is known, nothing may be shown that it should not see.
    if (profileId === null) return { ...EMPTY_INDEX, uid, problem: library.problem };
    return limitLibrary(library, limits);
  }, [library, limits, profileId, uid]);
  const catalog = useMemo(
    () =>
      visible === library
        ? whole
        : buildCatalog(
            visible.titles,
            visible.files,
            visible.ignored,
            visible.films,
            physical,
            visible.omdb,
            visible.albums,
            visible.trailers,
            visible.languages,
            undefined,
            purchased,
          ),
    [visible, library, whole, physical, purchased],
  );

  // As text, because each change to the profile makes a new list.
  const hiddenIds = (current?.hiddenCategories ?? []).join(" ");
  const hidden = useMemo(() => readCategories(hiddenIds.split(" ")), [hiddenIds]);
  const shownCatalog = useMemo(() => withoutCategories(catalog, hidden), [catalog, hidden]);

  const discs = useMemo(() => {
    // As with the library, nothing is shown until the profile is known.
    const group = (from: DiscCollection) =>
      profileId !== null ? groupDiscs(from, library.titles, catalog, isLimited(limits)) : null;
    return {
      collection,
      groups: collection && group(collection),
      purchases: collection && group(onlyPurchases(collection)),
    };
  }, [collection, library.titles, catalog, limits, profileId]);

  const watching = useMemo((): Watching | null => {
    if (!db || !uid) return null;
    // Never show the marks of one profile under the name of another.
    const isOwn = marks !== null && marks.profileId === profileId;
    return {
      profile: current && { ...current, ref: { db, uid, profileId: current.id } },
      profiles,
      choose: (id, partnerIds) => {
        if (partnerIds) setPartners(partnerIds, id);
        // Whoever comes back after a restart goes on with the same partners.
        else if (id !== (profileId ?? lastProfile(uid))) setPartners([]);
        markUse();
        chooseProfile(uid, id);
      },
      logOut,
      partners: allPartners,
      setPartners,
      items: isOwn ? allMarks : EMPTY,
      // What the partners have watched already must be known before anything is marked.
      ready: isOwn && partnerMarks !== null,
      shared,
      hidden,
      whole,
    };
  }, [
    db,
    uid,
    current,
    profileId,
    profiles,
    allPartners,
    partnerMarks,
    setPartners,
    logOut,
    marks,
    allMarks,
    shared,
    hidden,
    whole,
  ]);

  return (
    <WatchingContext value={watching}>
      <WholeLibraryContext value={library}>
        <LibraryContext value={visible}>
          <CatalogContext value={catalog}>
            <ShownCatalogContext value={shownCatalog}>
              <DiscsContext value={discs}>
                {watching && chosen !== null && <Shortcuts watching={watching} />}
                {children}
                {db && uid && current && overlay === "profiles" && (
                  <ProfileDialog library={{ db, uid }} onClose={() => showOverlay(null)} />
                )}
                {db && uid && <PinDialog store={{ db, uid }} />}
                <Notices />
              </DiscsContext>
            </ShownCatalogContext>
          </CatalogContext>
        </LibraryContext>
      </WholeLibraryContext>
    </WatchingContext>
  );
}

function Shortcuts({ watching }: { watching: Watching }) {
  const library = useLibrary();
  const route = useRoute();
  const catalog = useShownCatalog();
  const pageCatalog = usePageCatalog(route.page);
  const facets = useFacets();
  const act = commands(library, watching);
  // Before the marks are loaded, W would mark what is already watched.
  const available = watching.ready;

  function surprise() {
    if (route.page === "pick") {
      document.querySelector<HTMLElement>(".spin")?.click();
      return;
    }
    // From what is on screen, or from all movies and series.
    const shown = isBrowsing(route.page) ? browse(pageCatalog, route, facets).items : [];
    const { movies, series } = SECTIONS;
    const pool = (
      shown.length > 0 ? shown : catalog.items.filter((item) => movies(item) || series(item))
    ).filter((item) => item.owned);
    const fresh = pool.filter((item) => !isWatched(library, watching.items, item.target));
    const from = fresh.length > 0 ? fresh : pool;
    const pick = from[Math.floor(Math.random() * from.length)];
    if (pick) go(itemHref(pick));
  }

  useActions([
    {
      id: "play",
      label: "Play or resume",
      group: "Title",
      keys: ["p"],
      needs: "play",
      onItem: true,
      available,
      run: (target) => act.playItem(target),
    },
    {
      id: "play-from-start",
      label: "Play from the beginning",
      group: "Title",
      keys: ["shift+p"],
      needs: "play",
      onItem: true,
      available,
      run: (target) => act.playItem(target, true),
    },
    {
      id: "play-next",
      label: "Play the next episode",
      group: "Title",
      keys: ["n"],
      needs: "play",
      available,
      run: () => {
        const target =
          currentItem() ??
          // What is on disc cannot be played.
          continueWatching(library, watching.items, watching.whole).find(
            ({ next, target: { id } }) =>
              next && catalog.byKey.has(targetKey({ type: "title", id })),
          )?.target;
        if (target) act.playNext(target);
        else notify({ text: "You have not started a series yet" });
      },
    },
    {
      id: "toggle-watched",
      label: "Mark as watched or unwatched",
      group: "Title",
      keys: ["w"],
      onItem: true,
      available,
      run: act.toggleWatched,
    },
    {
      id: "toggle-wishlist",
      label: "Add to or remove from the wishlist",
      group: "Title",
      keys: ["l"],
      onItem: true,
      available,
      run: act.toggleWishlist,
    },
    {
      id: "toggle-favorite",
      label: "Star or unstar",
      group: "Title",
      keys: ["s"],
      onItem: true,
      available,
      run: act.toggleFavorite,
    },
    ...(["up", "down"] as const).map((thumb) => ({
      id: `thumb-${thumb}`,
      label: `Give a thumbs ${thumb}, or take it back`,
      group: "Title" as const,
      onItem: true as const,
      available,
      run: (target: ItemTarget) => act.toggleThumb(target, thumb),
    })),
    {
      id: "toggle-not-following",
      label: "Follow or stop following a series",
      group: "Title",
      onItem: true,
      available,
      run: act.toggleNotFollowing,
    },
    {
      id: "surprise",
      label: "Surprise me",
      group: "Find",
      keys: ["r"],
      available: catalog.items.length > 0,
      run: surprise,
    },
    {
      id: "switch-profile",
      label: "Switch profile",
      group: "App",
      keys: ["u"],
      run: openProfiles,
    },
    {
      id: "log-out",
      label: "Log out of the profile",
      group: "App",
      run: watching.logOut,
    },
    {
      id: "watch-together",
      label: "Watch together or alone",
      group: "App",
      keys: ["shift+u"],
      available: watching.profiles.length > 1,
      run: () => {
        const { profile, profiles, partners } = watching;
        const others = profiles.filter(({ id }) => id !== profile?.id);
        // With several others, somebody has to choose.
        if (partners.length === 0 && others.length > 1) {
          openProfiles();
          return;
        }
        const next = partners.length > 0 ? [] : others;
        watching.setPartners(next.map(({ id }) => id));
        const names = listNames(next.map(({ name }) => name));
        notify({ text: names ? `Watching together with ${names}` : "Watching alone again" });
      },
    },
  ]);
  return null;
}
