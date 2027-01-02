/** The pages of an album and of a performer, with their music videos. */
import {
  discography,
  isExtra,
  musicOf,
  preferredCopy,
  describeQuality,
  titleSchema,
  type Item,
  type MusicGroup,
  type Song,
} from "@vlm/core";
import { useMemo, type ReactNode } from "react";
import { PagePoster } from "./full-picture.tsx";
import { useCatalog, useRecord } from "./catalog.ts";
import { PageLink } from "./categories.tsx";
import { AUDIO_ONLY, Facts } from "./facts.tsx";
import { Grid } from "./grid.tsx";
import { useLibrary } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { usePosterColors } from "./page-colors.ts";
import { Poster, itemHref, musicHref, pictureOf } from "./poster.tsx";
import type { Route } from "./route.ts";
import { formatDuration, plural } from "./text.ts";
import { Article } from "./title-page.tsx";
import { FileActions } from "./watching-parts.tsx";

export function AlbumPage({ route }: { route: Route }) {
  const { albums, performerOf } = musicOf(useCatalog());
  const album = albums.get(route.id ?? "");
  if (!album) return <Gone what="album" />;
  const performers = new Set(album.videos.flatMap(({ key }) => performerOf.get(key) ?? []));
  return (
    <Page
      group={album}
      facts={["Album", album.year, plural(album.videos.length, "music video")]}
      aboutIn={(song) => (album.videos.some((video) => video.hasAlbumText) ? song.album : null)}
      links={[...performers]}
    >
      <Videos title="Music videos" videos={album.videos} withPerformer={performers.size > 1} />
    </Page>
  );
}

export function PerformerPage({ route }: { route: Route }) {
  const music = musicOf(useCatalog());
  const performer = music.performers.get(route.id ?? "");
  const found = useMemo(() => performer && discography(music, performer), [music, performer]);
  if (!performer || !found) return <Gone what="performer" />;
  const { albums, others, concerts } = found;
  const songs = performer.videos.length - concerts.length;
  return (
    <Page
      group={performer}
      facts={[
        "Performer",
        songs > 0 && plural(songs, "music video"),
        concerts.length > 0 && plural(concerts.length, "concert"),
        albums.length > 0 && plural(albums.length, "album"),
      ]}
      aboutIn={(song) => song.artist}
    >
      {albums.map(({ album, videos }) => (
        <section key={album.id} className="album shape-square">
          <a href={musicHref(album)} tabIndex={-1} aria-hidden="true">
            <Poster item={pictureOf(album)} />
          </a>
          <Videos
            title={
              <>
                <a href={musicHref(album)}>
                  <bdi>{album.name}</bdi>
                </a>{" "}
                {album.year && <small>{album.year}</small>}
              </>
            }
            videos={videos}
          />
        </section>
      ))}
      {others.length > 0 && (
        <section>
          <h2>{albums.length > 0 ? "Other music videos" : "Music videos"}</h2>
          <Grid items={others} shape="square" />
        </section>
      )}
      {concerts.length > 0 && (
        <section>
          <h2>Concerts</h2>
          <Grid items={concerts} />
        </section>
      )}
    </Page>
  );
}

function Page({
  group,
  facts,
  aboutIn,
  links = [],
  children,
}: {
  group: MusicGroup;
  facts: (string | number | false | null)[];
  aboutIn: (song: Song) => { text: string | null; page: string | null } | null;
  links?: MusicGroup[];
  children: ReactNode;
}) {
  // The record of one of its videos has the texts about the performer and the album.
  const { target } =
    group.videos.find(({ hasAlbumText }) => hasAlbumText) ??
    group.videos.find(({ isConcert }) => !isConcert) ??
    group.videos[0]!;
  const song = useRecord("titles", target.id, titleSchema)?.song;
  const about = song && aboutIn(song);
  usePosterColors(
    useMemo(() => [group], [group]),
    true,
  );
  return (
    <article className="title-page">
      <header className="hero shape-square">
        <PagePoster item={pictureOf(group)} />
        <div>
          <h1 dir="auto">{group.name}</h1>
          <Facts facts={facts} />
          {links.length > 0 && (
            <div className="chips">
              {links.map((link) => (
                <a key={link.id} href={musicHref(link)}>
                  <bdi>{link.name}</bdi>
                </a>
              ))}
            </div>
          )}
          {about?.text && <Article text={about.text} page={about.page} />}
        </div>
      </header>
      {children}
    </article>
  );
}

/** Music videos in a list, because those of one album share a cover. */
function Videos({
  title,
  videos,
  withPerformer = false,
}: {
  title: ReactNode;
  videos: Item[];
  withPerformer?: boolean;
}) {
  const { filesOf } = useCatalog();
  return (
    <section className="file-list">
      <h2>{title}</h2>
      <ul>
        {videos.map((video) => {
          const files = (filesOf.get(video.target.id) ?? []).filter(({ role }) => !isExtra(role));
          const best = preferredCopy(files);
          return (
            <li key={video.key}>
              <a className="file-name" href={itemHref(video)} data-target={video.key} dir="auto">
                {video.name}
              </a>
              <Facts
                facts={[
                  withPerformer && video.performer,
                  video.isAudioOnly && AUDIO_ONLY,
                  video.year,
                  video.durationSeconds && formatDuration(video.durationSeconds),
                  describeQuality(video),
                ]}
              />
              {best && <FileActions file={best} copies={files} name={video.name} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Gone({ what }: { what: MusicGroup["type"] }) {
  const { ready } = useLibrary();
  return (
    <>
      <LibraryStatus />
      {ready && (
        <section className="empty">
          <h1>Not in your library</h1>
          <p>
            You have no music videos of this {what}.{" "}
            <PageLink page="music">Go to Music videos</PageLink>
          </p>
        </section>
      )}
    </>
  );
}
