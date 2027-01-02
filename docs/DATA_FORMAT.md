# Data format 1

The exact fields and their defaults are in
[`packages/core/src/format.ts`](../packages/core/src/format.ts). This page explains the layout. Times
are milliseconds since 1970, UTC, except where noted.

| Record                         | Holds                                                                                               |
| ------------------------------ | --------------------------------------------------------------------------------------------------- |
| `libraries/{uid}`              | The format version. Everything below, except `usage`, is inside this record                         |
| `settings/shared`              | Settings for every device, such as the watched threshold                                            |
| `settings/ignored`             | The videos and folders that are ignored                                                             |
| `roots/{rootId}`               | A library folder's name and last scan                                                               |
| `files/{fileId}`               | One video file: where it is, what it is, and which title it belongs to                              |
| `titles/{titleId}`             | One page: a movie, a series, or a video that stands alone                                           |
| `episodes/{titleId}`           | All known episodes of a series, in one record                                                       |
| `youtube/{titleId}`            | The videos of a web series in YouTube, in one record                                                |
| `index/{00–31}`                | The compact index of all titles and files                                                           |
| `discs/{0-7}`                  | The DVDs and Blu-rays from DVD Profiler, and purchases on YouTube, in a few records                 |
| `thumbnails/{fileId}`          | A still image for a video without a poster: `image` (Firestore Bytes) and the fields in `format.ts` |
| `pictures/{titleId}`           | The pictures to choose from for a title without a poster, until a person has chosen                 |
| `profiles/{id}`                | A person's name, color, animal, limits, hidden categories and first page                            |
| `profiles/{id}/items/{target}` | Favorite, wishlist, not following, rating, favorite episodes, watched marks and stops for one title |
| `profiles/{id}/history/{id}`   | One viewing                                                                                         |
| `devices/{deviceId}`           | An installed app or a browser                                                                       |
| `usage/{Pacific day}_{device}` | What one device used of the Firebase limits that day                                                |

## Accounts and access

Each Google account has its own library, `libraries/{uid}`, named by its Firebase user ID. The table
leaves that beginning out, and `libraryPath` adds it. No account can see another's library.

For now the access rules let in one address. Letting in more only changes `isAllowed` in the
[rules](../firebase/firestore.rules); no records move.

`usage/` is outside the libraries because all accounts share the project's free limits. Every
allowed account can read these counts, so the rules refuse any field that is not one of them.

## Titles and files

- A title has any number of files. `role` is `main` for the video itself, including each copy or
  edition, and otherwise names the kind of extra.
- An extra's `season` and `episode` say what it belongs to: neither means the whole title.
- A title without files is on a wishlist, or on a disc or bought in `discs/`. A title with only extras is marked as not in the library.
- Pages list only files that exist in `files/`, never extras found online.
- `titleId` is null until a file is identified. A home video gets a title of its own.
- A value set by the user (`identifiedBy: "user"`, or a name in `userFields`) is never overwritten.

## Identification

- A file with no `titleId` that is not missing is waiting to be identified. That is the whole list of
  work, so identification can stop and go on at any time.
- IDs of titles follow from their content (`resolve.ts`), so two PCs that identify the same video
  make one title.
- Each file is read in the transaction that saves its result, and is left alone if it has a title by
  then. A correction therefore always wins.
- A person can send the review list to Claude again. `saveRetried` then changes only files that still
  need a review, and removes a guessed title that has no files left.
- `reviewReason` says why a file with `needsReview` is on the review list, and is null when only an
  older app or nothing knows why. The index stores its position in `REVIEW_REASONS`, so new reasons
  go at the end.
- The name of an episode decides its number, because sources number many series in different ways. The
  runner compares the names of all files of a series with `episodes/`, also of those that have numbers;
  see `placesByName`. It corrects `season` and `episode` unless a person set them. `reviewReason` is then
  `other-number`. It is `other-name` when the number stays, but the list has another name for it.
- When many names of a season differ, but the others fit their numbers, it is another translation. The
  numbers then count and no reason is set.
- A file with one number can name several episodes in a row. `episodeEnd` is then the last of them. A file
  without numbers can also have all chapters of a story; its name and its length decide.
- The list can have another name for one of the episodes in such a file. The file still has all of them
  when they are all that came out on that day, and no other video is one of them, or when that name is
  only spelled in another way.
- Files with the parts of an episode that the list has as one, such as "4x23 The Mill, Part 1" and "4x24
  The Mill, Part 2", all get that episode. They are then parts of one copy, and not two copies.
- Each PC remembers which series it has compared (`vlm.comparedNames`), and compares one again when its
  list or its files have changed, or after 30 days. This reads only `episodes/`. A renamed file is
  compared soon after the scan that finds it, and leaves the review list when its name now fits.
- When a file gets other numbers, its marks in `watched` and `stopped` move along; see `marksAfterMove`.
- `isByHand` in the index says that `identifiedBy` of a file is `user`. Entries from before 0.9.32 lack
  it, and are corrected when the runner comes across such a file.
- Series come from TVmaze, and `tmdb` then holds what filled the gaps. `tvmaze.id` is null for a series
  that TVmaze lacks or numbers differently from its files. `tvmaze` itself is null when nobody looked
  there yet, and the runner then does so once.
- `filmSeries` works the same way for movies: null when nobody looked, and a null `name` when the movie
  is in none. Without a `tmdbId`, Claude or a person named it, so group film series by name.
- `people` is null when nobody looked, and the runner then does so once. A title without known people
  has empty lists. For a series, `writers` are its creators and `directors` is empty.
- `name` of a series is the English one when there is one, by what TMDB calls it; `englishFirst` decides.
  `listedName` is then what TVmaze lists it as. For a web series, Claude hears the listed name, because
  the other can be TMDB's.
- `knownLanguages` in `settings/shared` are the languages that the person knows. A title in one of them is
  shown under its original name. `shownName` decides this when showing it, so `name` stays the English one
  in `titles/` and in the index. Show a title by `name` of its item in the catalog, or with `shownName`.
- `namesCheckedAt` in `settings/shared` is null until the runner has looked for English names of the
  series that were identified before 0.9.23. Only those that change are written.
- `allPairsCheckedAt` in `settings/shared` is null until the runner has looked for videos that a person
  confirmed with one episode before 0.9.55, although they name several. They keep `identifiedBy: "user"`
  and get the other episodes. This happens once, so what a person decides later stays. Version 0.9.54
  found fewer of them, and wrote `pairsCheckedAt`, which nothing reads now.
  `numberedPairsCheckedAt` is the same for names with a number for each episode, such as
  "1x02 - The Mill - 1x03 - The Barn", which versions before 1.0.18 did not know.
- `season` is a whole number. Season 1.5, which holds what came out between seasons 1 and 2, is saved as 10015,
  also in the keys of marks; see `split-seasons.ts`. Show and sort seasons by `seasonNumber`. Only the folder
  can say so, as in "Season 1.5 - Shorts", and no list of episodes has such a season. The text in the name of
  the folder is not saved: pages read it from the path, also for "Season 0 - Shorts".
- Several videos that a person puts on one page of Other are different videos and not copies of one. Their
  `type` is `episode`, without numbers, although the `kind` of their title is `other`; see `isGroup`. They are
  watched under `f:{fileId}`, as those of a web series are. The ID of such a title follows from its name, and
  that of any other title of this kind from its only file.
- `isWeb` of a series puts it in Web series instead of TV series. It is a mark and not a kind of its
  own, because apps before 0.8.10 could not read a new kind. They show it under TV series, and the
  limits of a profile do not tell the two apart. When a person chose, `isWeb` is in `userFields`.
- `isConcert` of a movie puts it in Music videos instead of Movies, and is a mark for the same reason.
  `performer` says whose concert it is. The limits of a profile count it as a music video. When a person
  chose, `isConcert` is in `userFields`, and `isMusical` too since 0.9.45. The app may still fill in an empty
  `performer` then, but never replaces one.
- `isMusical` of a movie puts it in Staged musicals instead of Movies, and is a mark for the same reason. A
  movie is never this and a concert. The limits of a profile count it as a movie. Its `performer` can be left
  from when it was a concert, and is not shown. One of the two marks in `userFields` is enough: a person then
  decided where the movie is.
- `concertsCheckedAt` in `settings/shared` is null until the runner has looked for concerts among the
  movies that were identified before 0.8.16. It looks again when the time is before `CONCERT_CHANGED_AT`,
  because what counts as a concert or a staged musical has changed since. Only those that move are written,
  and a doubtful one stays where it is.
- The videos of a web series rarely have numbers, and need no review for that. They are listed by the
  date in the file name, or else by name, and are watched under `f:{fileId}`. The ID of a web series
  that no source has follows from its name alone, without the year.
- `webSeriesCheckedAt` in `settings/shared` is null until the runner has looked for web series among
  what was identified before 0.8.10. Only what belongs to one is written. Videos stay where they are
  when a person identified them, changed their title, or has it on a list of a profile's limits. The
  marks of the others move along, and their old titles are removed.
- `youtube` of a web series is null when nobody looked for it in YouTube. `listId` is a playlist, or a
  channel when it begins with "UC". It is null when there is none, and `videos` is then how many videos
  without a number there were, because with more it is worth another look. When a person chose, also
  that there is none, `youtube` is in `userFields`.
- All that YouTube says is in `youtube/{titleId}`, because it may be kept for only 30 days. Never copy
  it to files, titles or the index. Pages compare the titles with the file names when shown, so a
  refresh is one write, and removing the record leaves nothing behind. Ignore it when `isCurrent` says
  that it is too old.
- `tvdb` of a series is null when nobody looked for it in TheTVDB. With an `id`, `episodes/` and
  `outline` are from there, and so are the numbers of its files and marks. Never write a list from
  another source to it, because that one can number the episodes differently. With a null `id`, there was
  no better list, and `videos` is how many videos were in no list, because with more it is worth another
  look. The index holds the `id` as text, or else `videos` as a number. Show `TvdbCredit` with the list.
- A list from TheTVDB that was found by the name of the series alone needs more: the year of the series, or
  the title of an episode in the name of a video. `unprovenTvdb` finds lists that older versions took
  without it, and `dropTvdb` takes them back.
- `episodes/` of a series that came back can have the episodes of two shows in TVmaze; see `withRevival`.
  `tvmaze.id` is then the first one, and `isEnded` is about the second.
- Change the list of a series to another source only with `switchList`. It moves the numbers of files,
  also those that a person gave, and the keys in `watched` and `stopped`, or refuses.
- `song` of a music video is null when nobody looked, and the runner then does so once. The index holds
  the name of the album, "" when none is known. `overview` is then a text from Wikipedia, and must be
  shown with the link in `song.page`. With `isCover`, the article is about the original, so `song` has
  no date and no album. Song writers are in `people.writers`.
- `cover` in `song` is a picture in the Cover Art Archive, of the album or else of the single, by the
  number that Wikidata has for it in MusicBrainz. It is only saved when the picture is there, and is
  then the poster, so the video needs no still image. Songs are therefore looked up before stills are made.
- `coversCheckedAt` in `settings/shared` is null until the runner has looked for covers of the songs that
  were looked up before 0.8.13. Only what has a cover is written. It becomes null again when the archive
  was out of reach, so that songs without a cover get another look.
- Albums and performers have no records. `music.ts` works them out from the index: an album by the
  number in its cover, or else by its name and performer. For music files, the folder decides which album it
  is; see `album-folders.ts`. So `album` in the index can differ from what is shown.
- `albums` in the index is a map from a folder of music files, as the ID of its library folder and its path in
  lower case, to what MusicBrainz said about its songs; see `AlbumCheck`. Only the index has it, so saving any
  number of folders costs up to 32 writes. `of` is a stamp of the album and its songs. When it is not
  `albumStamp` of the folder any more, the folder is checked again.
- `outline` of a series holds its regular episodes in short, and `episodeOutline` explains how. It is
  also in the index, so that the page of missing episodes reads nothing else. Save it whenever
  `episodes/` is saved. Null means that nobody looked, and the runner then does so once.
- `episodeNames` of a series holds the names of all its episodes, and `packEpisodeNames` explains how. It is
  also in the index, so that search finds episodes without reading `episodes/`. It is saved with `outline`,
  and null means the same. Names such as "Episode 3" are left out, and so is what goes over 40,000 letters.
  Titles from YouTube are never in it.
- `omdb` in the index is a map from the ID of a title to what OMDb says about it: scores, votes, awards and
  box office, and what the title lacked when it was asked; see `omdb-facts.ts`. Only the index has it, so
  1,000 titles cost about 160 writes. Nothing from OMDb is ever in `titles/`. `withOmdb` fills the gaps when
  the index is read, so what TMDB, TVmaze or a person says always wins, also later. Its age ratings are
  American, as are those that TMDB falls back to, and one that names no clear age is left out.
- `of` in such an entry is what was looked up. When it is not `omdbSource` of the title any more, the title
  was corrected: nothing of the entry is shown, and the runner looks again. Entries of titles that are gone
  are removed at the next lookup.
- `trailers` in the index is a map from the ID of a title to its trailers in YouTube; see `trailers.ts`. Only
  the index has it. `of` works as in `omdb`. Show them with `trailersFor`, which leaves out what is of another
  title, and what came from a search in YouTube more than 30 days ago, because its rules ask for that.
- A title with a trailer file has no entry, and loses the one it had at the next lookup.
- `broken` in such an entry holds the videos that did not play on some device. When none is left, `checkedAt`
  is 0, and the runner then looks for others soon.
- `isUnrated` in the index says that a person gave a title no age rating, so that OMDb fills none in.
- `tmdb.refreshAt` says when a title is fetched again, `tvmaze.refreshAt` when it is not in TMDB, or
  `tvdb.refreshAt` when it is in neither. The
  runner queries them once a day.
- `posterPath` is short: with a slash in front it is TMDB's, with a number TVmaze's, `imdb:` begins one that OMDb named, and `album:` or
  `single:` begins that of a cover, which only the index has. See `posterAddress`.
- `art` is the wide picture of a title, without words. Null means that nobody looked, and the runner then
  does so once. A `path` of null means that there is none. Its form is that of `posterPath`; see
  `artAddress`. The index holds the path, or `""` when there is none.
- `editingPin` in `settings/shared` is the PIN that turns on editing, as a salted hash. Null means that
  nobody has chosen one, and the app then asks for one before anything can be edited. It hides screens
  and protects no data: whoever is signed in can still write every record, also with an older app.
- `idleMinutes` in `settings/shared` is how long nobody uses the app before it leaves the profile and asks
  who is watching. 0 is never, and without it, it is 120.
- `ratingCountry` in `settings/shared` is the country of the age ratings. When it changes,
  `ratingCountryChangedAt` makes every title that was fetched earlier due once.
- A rating given by hand puts `minimumAge` and `ratingLabel` in `userFields`, also when it says that
  there is no rating.
- `settings/shared` holds the person's own TMDB key, so the website can look up titles too. The
  Claude API key, if any, stays in Windows Credential Manager. `tmdbForClaude` says whether Claude may
  see the titles and years that TMDB found. `youtubeKey` is there for the same reason, and
  so are `tvdbKey` and `omdbKey`, which only the Windows app uses.
- Only one file of a title without a poster gets a still image.
- `picture` of a title is null until the runner has looked for a good picture in place of a poster, on the
  web and in the video. The one that is shown is saved as the still image, `thumbnails/{fileId}`, so older
  apps show it too. Which file that is follows from the paths; the catalog and `wantPictures` must agree.
- With several pictures, `picture.state` is `review` and all of them are in `pictures/{titleId}`, up to
  250 KB in one record. It is removed when a person chooses. `none` means that nothing was found or that
  a person wants no picture. A person's choice is in `userFields` as `picture`.
- Devices keep still images. `picture.changedAt`, also in the index, tells that the one they have is old,
  so it changes with each new picture, by at least a second.
- A title whose picture is gone, for example after a backup was restored, is looked up again.

## Ignored videos

- `settings/ignored` holds all marks in one record, so ignoring thousands of videos is one write.
  `files/` and the index do not change, and `ignored.ts` works out which files are ignored.
- A file's own mark wins over its folder: `false` shows one video of an ignored folder.
- Marks go by file ID, so they survive moves and renames. A PC that scans also marks the new videos of
  ignored folders by ID, or renaming the folder would bring them back.
- Write marks with `merge`, and leave `files` out when there is nothing to change: an empty map would
  replace all marks.
- `library.files` in the app has the ignored files too. Skip `library.ignored` wherever videos are
  shown, counted or identified. The catalog does so already.
- `kept` has nothing to do with ignoring. It holds the files that a person wants to keep beside other
  copies, each with the ID of its title, so that they are not listed as duplicates; see `duplicates.ts`.
  It is here because this record is loaded anyway. A video is listed again when a copy without a mark
  comes, or when a file gets another title.
- `dismissed` has the titles, by ID, whose page no longer mentions their ignored videos. It hides nothing
  by itself. Apps before 0.9.71 keep the field but still show the message.
- One mark takes about 22 bytes, so the 1 MiB limit is reached at about 45,000 ignored videos.

## Folders and paths

- `path` is relative to the library folder, with forward slashes and otherwise exactly as on disk.
  Compare paths with `pathKey`, because Windows ignores case.
- A DVD or Blu-ray disc is one video, although it is many files. Its `path` ends in `VIDEO_TS` or
  `BDMV`, which is a folder, or in `VIDEO_TS.IFO` when the files of a DVD lie directly in the folder of
  the film. `size` is that of all its files, and `modifiedAt` that of the newest. `fingerprint` is made
  from their names and sizes and the beginning of the film. Its name is that of the folder it is in:
  use `namedPath` and never the last part of `path`. A scan removes videos that are a part of a disc,
  which versions before 0.7.6 listed one by one.
- Since 0.9.68, an image of a DVD is one video too. Its `path` ends in `.iso`, and is also its name. The rest is
  the same as for the folder inside it, so an image that is unpacked counts as moved. An image of anything else
  is never listed. Older versions of the Windows app take a known image for missing.
- Where a folder is on each PC, the player, whether the app starts in full screen, and when its screen saver
  starts stay on that PC (`localSettingsSchema`).
- The marker file `.video-library-manager.json` in a library folder holds its `rootId`. A PC that
  cannot write there reads it, and works without it if it does not exist.
- A PC without a place for a library folder searches its drives, and the shares of servers it already
  uses. A marker is proof. Without one, names and sizes are compared and the person confirms. The
  person can also type where one or all of them are, which is checked in the same way.
- `removing` on a root tells other PCs not to scan it while its files are being removed.
- A file's ID is calculated once, by `newFileId`. A moved file is found by its size and fingerprint
  and keeps its ID. Never calculate the ID again.
- A scan opens only files whose size or time changed since this PC last saw them, which it remembers
  itself. Losing that memory costs time but almost no reads: an ID proves the content it was made from.
- A scan never writes the identification fields, not even empty ones.
- `audio` and `subtitles` are null when nothing is known, and an empty list when there are none. New
  videos get them from the scan. Identification reads them for older ones and saves them in the write
  it makes anyway. The scan does the rest, and follows subtitle files that come and go.
- `atmos` of an audio track is only told by the audio itself, so false can also mean that an older
  version read the file. Each PC opens those once more, and writes only where it finds Atmos.
- `hdr` of a file is `hdr` for HDR10, HDR10+ and HLG, or `dolby-vision`, since 0.9.60. Null can also mean
  that an older version read the file. Each PC opens those once more, except SD, and writes only where it
  finds HDR. The index stores the position in `HDR_KINDS`, so new kinds go at the end.
- The index holds them in short: `"en 5.1"` or `"en 7.1 Atmos"` for each audio track, and the subtitle languages, with
  `+` for one that is only in a separate file. Forced subtitles are only in the `files/` record.
- `files/` also has music without a picture, as `.m4a`, but only with Dolby Atmos or more than two channels.
  Nothing marks it but its path; see `isAudioFile`. A scan opens the others once, and only this PC
  remembers them. Its `type` is always `music-video`, and no subtitle file belongs to it. Apps before
  0.9.24 do not list these files, so a scan by one of them makes them `missing` until a newer app scans.
- Several PCs may scan one folder at once. A scan plans its changes from the library as it was when it
  began, and `checkChange` compares each with the index again in the transaction that saves it. What
  another PC has done meanwhile is left alone.
- Automatic scans look at `lastScanAt` of the root, so one PC does the work for all that are open.
- A file that a scan does not find becomes `missing`. If the whole folder is unreachable, nothing
  changes.

## The compact index

Reading 20,000 records at every start would use 40% of a day's free reads. The app instead reads the
32 `index` records once, then only those with a newer `updatedAt`.

- `titles` and `files` are maps from an ID to a packed entry; `shardOf(id)` gives the record.
- Write an entry in the same batch as its title or file, with `setDoc(…, { merge: true })`. Devices
  can then change different entries at once.
- `updatedAt` here is Firestore's `serverTimestamp()`, unlike elsewhere. PC clocks differ, and a
  device with a slow clock would otherwise hide its changes from the others.
- With 20,000 files, a record is expected to stay below 350 KB of the 1 MiB limit. A test checks it.
- A device reads only what is newer than the last change it received from the server, so every write
  sets `updatedAt`, and no `index` record is ever deleted. To empty one, write empty maps.
- Each change to a record makes Firestore send all of it, about 200 KB, to every open app, also to the one
  that wrote it. So save many entries together. Until the downloads of December 2026 reset, an open app takes
  changes only every half hour; see `SLOW_UNTIL`. It takes them at once after a person's change on that
  device, and after each step of its own background work. Set `isBackground` in the `Store` of work that nobody waits for.
- `films` is a map from the number of a film series in TMDB to its movies; see `packFilms`. Only the
  index has these lists. The runner fetches them again after a week, going by the time inside, and
  removes those that no title needs.
- `modifiedAt` of a file is in its entry since 0.9.33. A scan adds it to older entries from the list of
  files on disk. That writes only the index, because the records in `files/` have it already. An older
  app drops it when it writes an entry, and the next scan adds it again.
- `size` of a file is in its entry since 0.9.35, to compare copies. It comes with the scan in the same way,
  in the same write.
- "New" and the order "File date" go by the earlier of `modifiedAt` and `addedAt`; see `cameAt`.
- Thumbnails never go into the index, only the `hasThumbnail` flag.

## Discs

- `discs` in each record of `discs/` holds the DVDs and Blu-rays by their ID in DVD Profiler, packed like
  an index entry; see `packDisc`. The ID decides the record. Unlike the index, nothing else holds them.
- They never hold prices, loans, notes or anything else that the app does not show.
- `answers` holds what a person said is on a disc. An update from DVD Profiler replaces only `discs`, so
  answers stay, and a disc that is removed there and comes back still has its answer.
- A disc names its movie or series by the ID in TMDB, or by `titleId` for a title that TMDB lacks. It
  never says whether that is also a video in the library: pages compare the two when they are shown.
- Since 0.9.30, the runner makes a record in `titles/` for each title that is only on disc. Nothing in the
  record says so: `physicalCopies` compares the discs with the titles. When no disc has the title any
  more, `removeUnusedTitles` removes it, unless it has files or marks.
- The app finds what is on a disc again after 150 days, when DVD Profiler changed it, and in each update
  while there is a doubt.
- `purchases` holds what was bought on YouTube, packed like a disc under "yt:" and the ID of the video; see
  `purchases.ts`. Its answers are in `answers` under the same ID. It is a field of its own, because an update
  from DVD Profiler removes the discs that it does not know. It needs no more reads or writes than the discs.
- `updatedAt` is `serverTimestamp()`, and devices read only the changed records.

## Limits of a profile

- `limits` in a profile says what it may see, and null means everything. `packages/core/src/limits.ts`
  has the rules: "always hide" wins over "always show", which wins over the filter and the age limit.
- The limits are applied once, to the index in memory, so no screen receives a hidden title. Managing
  the library, as on This PC and Usage, works with all of it.
- They keep things tidy and lock nothing: anyone can switch profiles, and all profiles are read with
  the same account. Changing the limits needs editing, and so the PIN.
- Single titles are added to and removed from the lists with `arrayUnion` and `arrayRemove`, so that two
  devices do not undo each other's changes.

## Icon of a profile

- `animal` in a profile is the ID of a silhouette in `apps/ui/src/animals.ts`, shown on the color. Null, or
  no field, means the first letter of the name, and so does an unknown ID, which a newer version may have
  saved. Saving the profile keeps such an ID unless another icon is chosen. Apps before 1.0.4 keep the
  field but show the letter.

## Categories of a profile

- `hiddenCategories` in a profile lists the categories that it does not show, by the IDs in
  `packages/core/src/categories.ts`. Without the field, all are shown, so a new category appears by itself.
  An unknown ID is ignored.
- It only changes what is shown. Marks and history stay as they are, and apps before 0.9.62 keep the field
  but show everything.
- `ShownCatalogContext` has the titles that remain. What lists or suggests titles uses it. Pages of single
  titles, the history, Trailers and Discs use the whole catalog that the limits allow.
- Changing it needs no editing, because it is a matter of taste. The limits still decide what a profile may see.
- Each change is an `arrayUnion` or `arrayRemove`, as with the lists of the limits.

## First page of a profile

- `firstPage` in a profile is the ID of the page in the menu that opens once the profile is chosen, or `last`
  for the one it opened last. Without the field it is `home`. An ID that is unknown, or of a hidden category,
  opens Home. Apps before 1.0.26 keep the field but open Home.
- Which page was opened last is not in the database. Each device remembers it for each profile, in
  `vlm.lastPage.{uid}.{profileId}`. Only the pages that can be chosen count.

## Marks and history

- `items/` can grow to thousands of records, so a device reads only the changed ones, as with the
  index. Every write therefore sets `syncedAt` to `serverTimestamp()`, and a record is emptied, never
  deleted, unless its whole profile is.
- Write `watched` marks with `merge`, one key at a time, so that two devices can mark different
  episodes. A file with several episodes sets a key for each.
- Since 0.9.12, each file with a movie or an episode also has a mark of its own, `f:{fileId}`, beside
  the one of the video, `main` or `s1e2`. The video is watched while one of its files is, so write both
  with `changeWatched`. A mark of a file counts only together with that of its video, because older
  apps remove only the latter.
- An episode without a video, such as one on a disc, has only the mark of the episode, `s1e2`. The numbers in a
  web series by year are places in a list from YouTube, so never write a mark for them.
- What comes next in a series can be on a disc. `nextOf` in `watching.ts` works that out from `outline` and the
  seasons of its discs. A disc that names no season counts only for a series without videos.
- Older marks do not say which file was watched. `markCopies` chooses the first one, and
  `settleCopies` looks in the history once and saves the answer. Files that differ only in the number
  of a part, such as "cd1" and "cd2", are one version and are marked together.
- `notFollowingAt` in the item of a series only keeps it out of "Just out and coming up" on Home. The series
  is looked up as before. It says something about that very series, so correcting a title does not take it
  along, and it does not keep a title that lost its last file.
- `rating` in an item is a thumbs up, 10, or a thumbs down, 1, since 1.0.22. Read it with `thumbOf`, which also
  understands the numbers between them. It has nothing to do with age ratings.
- Watch again and Recommendations on Home have no records. `suggestions.ts` works them out from the marks, and
  `recommend.ts` compares genres, film series and people. What was watched is in neither list while it can be continued.
- `watched` has the last time of an episode. Since 1.0.23, `firstWatched` keeps the first one once it is watched
  again, because the place of a person in a series goes by first times; see `placeTimes`. Old repeats are not in it.
- `favoriteEpisodes` has the episodes that were starred, and `passedEpisodes` those that came late and that Home no
  longer offers. All three have the keys of `watched`, without those of copies, and move along when a video becomes
  another episode; see `EPISODE_MARKS`. Nothing records that an episode came late: `lateEpisodes` compares when its
  first video came with when later episodes were watched.
- Leave a map out of a write with `merge` when nothing in it changes: an empty map would replace all that is there.
- Marks made before a file was identified stay under `file_{id}` and still count; see `watchedAt`.
- A viewing is added to `history/` when the player starts and completed when it closes. Marking by
  hand uses a fixed ID, `hand_{target}_{key}` with the key of the file, so that unmarking can remove
  it. Its `watchKey` is the one of the video. Since 1.0.6, what has no video here, such as an episode on a
  disc, gets an entry too, `hand_{target}_{watchKey}`. Its `fileId` is null, so take the episode from
  `watchKey`. Marks made before have no entry. Marking a season or a series adds none.
- Removing a viewing deletes its record, and Undo writes the same record again under the same ID. Neither
  changes a mark.
- `stopped` in an item says where a video was stopped, under `f:{fileId}`, or `main` for a file
  that is not identified. Before 0.9.12 it had the key of the video. It is saved in the
  batch that completes the viewing, so it costs one write at most. It counts only for its `fileId`, and
  only while it is later than the time in `watched`; read it with `stopOf`. Finishing removes it.
- Who is watching together is not in the database. Each device remembers it for 12 hours, in
  `vlm.together.{uid}`, whether chosen on the first page or later. The viewing, the marks and the stop are then written to every profile in one
  batch, with the same ID and the same times. An equal time is therefore how `watching.ts` knows that a
  mark was made together, and only then does taking it away change the other profiles too.
- Statistics have no records. `statistics.ts` works them out from `history/`, one year at a time. A device
  has most of it already, so `readViewings` asks only for newer viewings and for how many there are, and
  reads the year again when that number differs. A completed viewing can be short, when the person jumped
  to the end, so look at `watchedSeconds` too.
- MPC reports its real position, and that decides whether the watched threshold was reached. For
  other players, the time they were open does.

## Backup files

- A backup is JSON, packed with gzip, with the records as they are in the database.
  [`backup.ts`](../packages/core/src/backup.ts) makes and reads it. It has its own `version`.
- Settings are in it only when `BACKUP_SETTINGS` lists them, so that a new key or password is never in a
  file by mistake. Think of that list when adding a setting, and of `backup-records.ts` when adding a
  collection.
- Not in it: keys, the PIN, what is from OMDb and the trailers in YouTube (which are looked up again), `youtube/` (which may be kept for only 30 days), `thumbnails/`, `pictures/`, `devices/`,
  `usage/`, and the index, which is made again from the records.
- `planRestore` compares the backup with the index, so that only what differs is written. Running it
  again after an interruption therefore does only the rest. Keep it that way.
- A file that is in the library gets back only what identification and corrections write. Its place on
  disk, tracks and still image stay as the scan last found them.
- A title that is still there is only written when something differs that a person or identification
  decides. Newer facts from TMDB and the like stay.
- Marks are only added. In a map such as `watched`, only the missing keys are filled, each with its
  whole value.
- Reading and writing wait for the next day when 90% of a daily limit is used, and identification waits
  meanwhile.

## Changing the format

Unknown fields are kept, so adding an optional field with a default needs no new version. Anything
that would make an older app misread or damage data does: raise `database` in `versions.json` and
`FORMAT_VERSION`, add an upgrade in `apps/ui/src/library.ts`, and write the notes. Apps that only
know an older format then ask for an update instead of opening the library.

Index entries are positional: append fields, and never reorder them or the lists they refer to.
Image, map and other large fields, and those of `files/` that only the scanner uses, are excluded from
indexing in [`firestore.indexes.json`](../firebase/firestore.indexes.json). They cannot be used in a
query. The emulator does not enforce this, so a test would not notice.

## Counting what we use

All database calls go through [`metered.ts`](../apps/ui/src/metered.ts), which counts them; a lint
rule refuses `firebase/firestore` elsewhere. Each device keeps its own totals and writes them to
`usage/` every few minutes. Background work asks `usageMeter.room()` first and stops at 90% of a daily
limit. It asks `backgroundRoom()` when nobody waits for it, which also stops at 90% of the month's downloads. A scan goes first, then what new features need from older titles, and then the identification of
new videos: see `isScanNext` and `#work` in `runner.ts`.
