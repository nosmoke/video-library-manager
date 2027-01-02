# Roadmap

Every version is usable on its own and is released only when its tests, and all earlier ones, pass.
Each bug fix comes with a test that fails without it.
Each change updates this file and the notes in `release-notes/`.

| Version                  | What you get                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Tests that must pass                                                                                                                                                                                                                                                | Status                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 0.1 Foundation           | Windows app and website that both sign in; About page with versions, credits and release notes; automatic tags and releases; the data format                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Only the allowed account can read or write; both apps start and show the right versions; the website works at phone size and shows no Windows-only features; a trial release is published, and a failing one is not                                                 | Released                                                                                  |
| 0.2 Scanning             | Choose folders, scan and refresh by hand, see the file list in both apps; Usage page for the Firebase limits; since 0.2.1, a new About page and updates from inside both apps; since 0.9.24, music files with surround sound; since 0.9.50, scans and identification also leave a part of the month’s downloads                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Added, changed, moved and deleted files; offline drive; long and non-English names; usage counts match the test database, reset at the right time and pause a scan before the limit                                                                                 | Released                                                                                  |
| 0.3 Identification       | Claude identifies videos and links trailers and extras to their movie or series; posters and details; still images for videos without a poster, and since 0.9.28 posters from the web, or the title on the screen, with a review of all that was found and, since 0.9.43, more pictures from the video with a click; review list, and since 0.9.22 a button to try it again; audio tracks and subtitles of each video; since 0.7.1, series from TVmaze, and the film series of a movie; since 0.8.1, directors, writers and actors; since 0.8.3, episodes by their title; since 0.8.4, details of songs; since 0.8.7, the length of each file on the review list, and a button to play it; since 0.8.10, web series, also those that no source has; since 0.8.11, the videos of web series from YouTube; since 0.8.14, Dolby Atmos, which is also a filter; since 0.8.17, scans and updates for new features go before new videos; since 0.9.27, episode lists from TheTVDB where the others fall short; since 0.9.32, the name of an episode before its number, also for videos in the library                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 248 difficult file names, 22 of them with a file name that says nothing, at least 95% right and at most 2% wrong without asking; corrections survive a rescan; a still from common video formats, the moment that shows the title, and a damaged file stops nothing | Released                                                                                  |
| 0.4 Browsing             | Poster grid, search, filters, sorting, movie and series pages with their extras, audio and subtitle languages on those pages and in the filters, phone layout, keyboard shortcuts and command box; since 0.4.1, a light theme, and any title can be corrected from its page; since 0.7.5, the movies of a film series share one poster and page; since 0.8.1, filters and search by person; since 0.8.5, pages take their colors from the posters; since 0.8.8, back and forward buttons; since 0.8.12, each page keeps its last sort; since 0.8.13, music videos by performer and album, with album covers; since 0.8.16, concerts with the music videos, and since 0.9.21 also operas; since 0.9.45, musicals on a stage in a section of their own; since 0.9.57, a page in Other can hold several videos, such as the sketches of one comedian; since 0.8.15, the light and dark switch is beside the version, in the menu since 0.9; since 0.8.18, the DVDs and Blu-rays from DVD Profiler, on a page of their own and on the page of each title, and since 0.9.37 updated by themselves; since 0.9.34, search leads to single episodes; since 0.9.35, videos with several copies are compared under Review, and since 0.9.36, the Windows app shows each in its folder; since 0.9.39, scores, awards and box office from OMDb; since 0.9.42, trailers from YouTube for titles without a trailer file                                                                                                                                                                                                                                                                                                                     | Search and filter results; every screen usable by keyboard alone and by touch at phone and tablet sizes; speed and database reads with 20,000 sample videos                                                                                                         | Released; since 0.9.60, HDR and Dolby Vision beside the resolution, and a filter for them |
| 0.5 Watching             | Play in your player, profiles, favorites, history, wishlist, next episode, and their shortcuts; since 0.9.38, viewing statistics under History; since 0.9.40, profiles that watch together; since 0.9.46, series that are not followed; since 0.9.48, a single season, and episodes on disc, can be marked as watched; since 0.9.53, Continue watching has series on disc too; since 1.0.22, thumbs up and down, and Watch again and Recommendations on Home, by what was watched and by the thumbs; since 1.0.23, favorite episodes, a surprise episode, and marks on what was skipped or came late                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Next episode across seasons and gaps; profiles stay separate; MPC launch with unusual paths; watched percentage, also when MPC is set to reuse its window                                                                                                           | Released                                                                                  |
| 0.6 Several PCs          | Library folders are found on other PCs, scans run by themselves while the app is open, and several PCs can scan at once; since 0.7.6, a DVD or Blu-ray folder is one video; since 0.8.6, they can be linked by hand, all at once from one common folder                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Two simulated PCs with different drive letters; both scanning at once; a PC that can only read the folders                                                                                                                                                          | Released                                                                                  |
| 0.7 Profile limits       | A filter per profile, age limit, kid-friendly mode, always show and always hide lists; since 0.7.3, videos and folders can be ignored; since 0.9.62, each profile chooses its categories, and since 1.0.26, its first page                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Hidden titles never appear on any screen or in search; list priority; unrated titles stay hidden in kid-friendly mode; ignored videos stay ignored after moves, renames and rescans                                                                                 | Released                                                                                  |
| 0.8 Missing and upcoming | What is missing from each series and film series, and when the next episodes and movies come out; since 0.8.2, a series page can show only the episodes that are here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Missing seasons and episodes, also inside files with several; ignored videos are not missing; dates move and new episodes appear; limited profiles see no unrated movies; many series stay within the free limits                                                   | Released                                                                                  |
| 0.9 Full screen          | Home and the sections fill the screen with the artwork of one title, with rows to flick through; a zoom to a wall of all posters, with jumps by letter, year or color; one menu for all pages; since 0.9.1, editing behind a PIN; since 0.9.2, marks that are on stand out; since 0.9.3, the media player is chosen in Settings; since 0.9.4, Back is on every page at phone size too; since 0.9.5, long names wrap; since 0.9.6, the whole poster at the width of a phone; since 0.9.7, Settings without the PIN; since 0.9.8, videos that were stopped are resumed, with a row on Home; since 0.9.9, Pick for me, three reels that stop at something new; since 0.9.10, backup and restore; since 0.9.11, the watched check of each video stands out; since 0.9.12, a watched mark for each file of a movie or an episode; since 0.9.13, the Windows app starts without its title bar and the taskbar, and can start with Windows; since 0.9.14, a scroll bar in the look of the app, which no longer shakes the page since 0.9.18; since 0.9.15, Shift+P plays from the beginning; since 0.9.16, the arrow keys reach everything on every page; since 0.9.17, a soft click when moving with the arrow keys, which can be turned off; since 0.9.19, a clock in full screen; since 0.9.20, players start in full screen and close at the end, and more of them are known; since 0.9.23, series show their English name first; since 0.9.25, the database version is only on the About page; since 0.9.29, a phone shows the poster also when there is a wide picture; since 0.9.31, the Windows app keeps album covers on the PC; since 0.9.58, titles in the languages on a list in Settings show their original name first | Keys, the wheel and swipes; the way between full screen, all posters and a title, also with filters; restore from a backup; speed and database reads with 20,000 sample videos                                                                                      | Released                                                                                  |
| 1.0 First full version   | A first-run guide on Home: the PIN, folders, the first scan, the TMDB key and Claude; folders are searched when choosing them for a profile                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | The guide from an empty library to the first titles; updates from the first version, the last one with the former name and the latest one, and a full run, all on a clean Windows machine                                                                           | Released                                                                                  |
| 1.1 More accounts        | Other Google addresses can be let in, each with its own separate library                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | No account can read or change another's library                                                                                                                                                                                                                     | Planned                                                                                   |
| 1.2 Demo files           | Audio and video demos that show off a screen or speakers, such as Dolby and DTS clips and test patterns, in a place of their own; see "Demo files"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | A demo is not taken for a movie, trailer or extra, or sent to Review; ordinary trailers and videos stay where they are; a correction survives a rescan                                                                                                              | Planned                                                                                   |

Ideas for later: albums and dates of music videos that Wikipedia lacks (from MusicBrainz), resuming in a DVD or
Blu-ray folder, images of Blu-rays, and those under "Optional ideas".

## Demo files (1.2)

Asked for in January 2027, not started: support for the audio and video demos in the library. They are taken
here to be clips that show off a screen or speakers, such as those of Dolby and DTS, HDR samples and test
patterns.

- Today there is no kind for them, so a demo can only be filed as something else, such as Other.
- They would have a place of their own, and not count as movies, or as trailers or extras of one. What the
  app reads already suits them: resolution, HDR and Dolby Vision, audio format, channels and Atmos.
- Of audio files without a picture, a scan finds only `.m4a` with surround sound. Demos in other formats, such as
  `.flac`, `.mka`, `.dts` or `.thd`, would need to be added without bringing in ordinary music.
- To find out: which formats the demos have, how they are named, and whether they are in folders of their own,
  which would be the surest way to recognize them.
- To decide: a section in the menu or a part of Other, and how to group them, such as by format or by maker.

## Optional ideas

Separate ideas, looked at in December 2026. None is planned for a version, and none is to be built until it
is asked for.

### Controlling a PC from the website

Play on a phone starts the video on a chosen PC, such as the one at
the TV, and the phone then has pause, skip and stop.

- The player on the PC still plays the file itself, so picture and sound stay as they are now.
- The Windows app must be open on that PC. The command could go through the database, so nothing on the home
  network has to be opened. Such messages count toward the daily limits, so the position cannot be sent
  every second.
- The app already talks to MPC to learn its position, and could send it commands the same way. Other players
  could perhaps only be started and closed.
- To decide: how to choose the PC, and which profile the viewing counts for.

### Streaming to the website

The video plays on the phone or in the browser itself. Jellyfin, Plex or Emby
would do that on a PC that is on and reaches the files; building a video server here is too much. The simplest
form is a button that opens the title there.

- Browsers cannot play every format, so the server converts many files while they are watched.
  [No common browser plays DTS](https://jellyfin.org/docs/general/clients/codec-support/), for example. Atmos and
  HDR may be lost, and 4K needs a PC with a suitable graphics card.
- **Jellyfin** looks best so far: it is free, and
  [converts with the graphics card](https://jellyfin.org/docs/general/post-install/transcoding/hardware-acceleration)
  on Windows.
- **Plex** needs a [paid pass](https://support.plex.tv/articles/requirements-for-remote-playback-of-personal-media/)
  to watch away from home.
- **Emby** plays in a browser for free, but
  [needs Premiere](https://emby.media/support/articles/Premiere-Feature-Matrix.html) to convert with the graphics
  card, and for more than a minute in its phone apps.
- Away from home, a private network such as Tailscale is safer than opening the router. Jellyfin also
  [advises against](https://jellyfin.org/docs/general/post-install/networking/) forwarding a port to it.
- To find out: how to match titles here with those on the server, whether a link can start a video and not
  only open its page, and how what was watched there gets into the history here.

### Finding subtitles

A "Find subtitles" button on each video finds and downloads missing subtitles, and saves the file next to the
video, where a player should pick it up and the next scan finds it.

- The likely source is OpenSubtitles. It
  [allows](https://opensubtitles.tawk.help/article/about-the-api) 5 downloads a day without an account and 20
  with a free one, so a button for one video suits it better than filling in the whole library.
- The app now writes only its marker file into library folders. Subtitles would be a second kind of file, only
  from a PC that may write there, and never over a file that exists.
- To decide: which languages to look for.

### Mood search

Pick for me is for when you don't know what you want: it has fixed moods, which are really genres, and draws
three random titles. Mood search is for when you half know. You describe it in your own words, such as "a funny
movie under two hours that I haven't seen", "a murder mystery, but a light one" or "that movie where the
same day repeats", and Claude answers with a short list from the library and a reason for each.

- It would be a "Describe what you feel like" box inside Pick for me, not another page.
- Each search uses a little of the Claude plan.
- To find out: how it could work on the website, how to give Claude a large library without using much of the
  plan, and how to keep titles that a profile hides out of the answers.

### Sharing the library with another person

Someone else signs in with their own Google account and uses this library, not one of their own. That is the
difference from "More accounts" in 1.1, where each account gets a separate library and sees nothing of others.

- The owner connects the person to one or more profiles. The person sees the library as those profiles do, with
  their limits, and can switch only between these.
- For those profiles they can change the watched marks, favorites and wishlist, and their viewings go into
  the history.
- They cannot edit the library, the profiles or their limits, scan, identify, or see the keys and the PIN.
  The owner can end the sharing at any time.
- Hiding the buttons is not enough: the access rules of the database must refuse everything else. Today they
  let in one account, which may read and change its whole library. The TMDB key and the PIN are in the shared
  settings, so they would need a place that only the owner can read.
- The limits of a profile only tidy the screen today. The compact index has all titles together, so the rules
  cannot hide single ones from a person who reads the database directly.
- Everyone shares the free daily limits, so each person takes a part of them.
- Playing works only in the Windows app on a PC that reaches the video folders. Elsewhere they can look
  around and mark titles.
- To decide: how a person is invited, whether hidden titles must be impossible to read or only not shown, and
  whether they may rate titles.

## Lowest priority: a gamepad

Asked for in January 2027, to come after everything else here. It has no version yet, and is not started.
A gamepad would control the app from the sofa, as the arrow keys do now.

- The arrow keys already reach everything on every page, so the stick and the directional buttons can do what
  they do. Other buttons would choose, go back, open the menu and play.
- Browsers can [read a gamepad](https://www.w3.org/TR/gamepad/), so one solution may serve both the Windows app
  and the website.
- Its buttons are not keys, so they must also count as use, or the profile logs out while someone browses with one.
- To find out: whether it works in the window of the Windows app, and how to keep the app from reacting while a
  player is in front.
- To decide: which button does what, whether that can be changed as the shortcuts can, how to type in the search
  and the PIN, and whether it should also pause and skip in the player, which is a larger step.

## Open question: more sources for series

TVmaze lacks many web series, and TMDB often has only their older seasons. Since 0.8.11, YouTube
lists the videos of web series, and since 0.9.27, TheTVDB is a second list of episodes; see "Settled
choices". It has not been tried with a real key yet. Two others were looked up in December 2026:

- **Simkl** looks weaker. It credits TheTVDB for its data, and its [rules](https://api.simkl.org/api-rules) say that
  it is not a general source of metadata.
- **IMDb** looks weaker too. Its [free files](https://data.imdb.com/non-commercial-datasets) have seasons and
  episode numbers but no exact dates, and its
  [terms](https://help.imdb.com/article/imdb/general-information/can-i-use-imdb-data-in-my-software/G5JTRESSHJBBHTGX)
  are strict about movie databases.

## Open question: music documentaries

Documentaries about musicians, and feature films with music, are in Movies, while concerts are in Music
videos since 0.8.16. That is fine for now; whether the documentaries should move too is to be asked again.

## Settled choices

- Duplicates are copies of the same movie, episode or other video. Files with different editions are not,
  so naming the edition of a cut takes it off the list, and neither are the parts of a split movie. The app
  only shows them: a person deletes them in Windows,
  where a button opens the folder.
- An extra that is about one episode is listed under that episode, and not with those of the season. Since 0.9.69,
  it has a label that says what it is, because it looked like a copy of the episode.
- Since 0.9.70, at most three subtitles of a video are shown, those in the languages a person knows first. A
  button says how many more there are, and shows all of them when the mouse is over it or when it is pressed.
- The app never renames, moves or changes video files. It writes one hidden marker file into each
  library folder, and only from a PC that may write there.
- A DVD folder (`VIDEO_TS`) or Blu-ray folder (`BDMV`) is one video with the name of the folder it is
  in, and the player opens it as a disc. Since 0.9.68, so is an image of a DVD (`.iso`), under its own name. VLC
  opens it directly; for other players, Windows opens it as a drive until they close. Copy protection is never
  removed, and images of Blu-rays are left out. Recordings of a video camera in a `BDMV` folder stay separate.
- The interface is in English. File names and titles can be in any language, including right-to-left.
- The default player is MPC, and a video counts as watched after 85% of its running time. Both can be
  changed in Settings: the player for each PC, the percentage for every device.
- A player starts in full screen and closes at the end where it has options for that. They are filled in
  once under Extra options, where they can be deleted for good. `players.ts` lists the known players.
- Recommendations are only of what is in the library and has not been started, by likeness to what the profile
  liked or watched. Nothing is sent anywhere for it. Of a film series, only the next movie is recommended. A
  series with a next episode is in Continue watching, and never in Watch again at the same time.
- Home and the sections open in full screen, one title at a time. "All" zooms out to the wall of posters,
  which has the search, filters and sorting. An address with filters opens the wall. Every page is in
  one menu, and there is no bar at the side.
- Since 1.0.27, the menu fades in and out, and the name of a chosen page moves to its place in the top bar. The
  next page is drawn before the menu starts to leave, so that the movement does not wait for it. A phone
  without room for the name there only fades. Nothing moves for a person who wants less motion.
- Each section starts with what is in the library. Titles known only from a trailer or another extra are
  in Trailers and in search, marked as not in the library, and a filter shows them in Movies too.
- Several values of one filter show what fits any of them. Since 0.9.59, genres differ: a title must have
  all that are chosen. The numbers beside the genres count that way, and the buttons above the posters
  leave out genres that no result has.
- Pick for me draws from movies, series and stand-up that are in the library and that nobody who is
  watching has started. The one in the middle is the pick. What was drawn lately comes back only when
  nothing else fits. Choosing other people applies their limits too, and "Kids" is kid-friendly mode.
- Shortcuts can be changed, for each device separately.
- Since 1.0.25, Esc does nothing on the page where the app was opened, like the Back button. Before, it went
  to Home as a new step, so the next Esc came back, and so on.
- The theme is the same as the system until a person chooses light or dark, on each device separately.
- Since 0.9.58, a title whose original language is in the list in Settings is shown under its original name.
  The list starts with English and Hebrew, and applies to all profiles and devices. Which name is shown is
  worked out from the index when the library is opened, so a change writes only the setting. An English title
  keeps its usual name, because the original one is at most a British one. For Hebrew and other scripts, an
  original name that was only written in Latin letters does not count.
- Names and headings use Archivo, and Heebo for Hebrew since 0.9.51. Both come with the app, because Windows
  can mix two of its own fonts in one very bold Hebrew word.
- Since 1.0.20, pressing the poster on the page of a title fills the window with it, as large as it fits, and
  pressing again returns to the page. Esc and Back do that too. In a wide window most titles show a wide picture
  there and no poster, so that picture opens, without the words over it. Albums, performers, discs and film
  series have it too. Tab reaches the picture, and the arrow keys pass it by, so that they still start at the
  buttons.
- A page takes its colors from the posters or still images on it, worked out on the device and never
  saved. One in black and white, or that cannot be read, gets a color from its name. The sections of
  the menu have fixed colors, and the pages for managing the library stay gray there. Text always
  keeps enough contrast.
- MPC tells the app its real position, so pauses do not count and finishing a video another day does.
  Other players are measured by how long they were open.
- Where a video was stopped is saved when MPC closes, for each profile, and MPC or VLC starts there on any
  PC. Not for videos under 10 minutes, extras, DVDs and Blu-rays, or the first and last minute.
- "Resume watching" on Home has what was stopped in the middle, one entry for each title. "Continue
  watching" has the next episode in the library of each series, unless that episode is the one that was stopped.
  Watching a later episode, or the button on the page of a title, takes a video out of Resume watching.
- Since 1.0.23, watching an old episode again never changes what is next, because the place in a series goes by when
  each episode was watched first. Repeats from before are not known, so they count as before.
- An episode that came after later ones had been watched is offered in Continue watching, until it is watched or the
  person is not interested. If there is a next episode, that one stays first. One that was here and was skipped is
  only marked on the page of the series, because a person may have skipped it on purpose.
- There is no setting for watching in any order. Once a series is started, its page marks all that is not watched,
  and lists it from all seasons. "Surprise episode" chooses among the watched ones, rather favorites and those not
  seen for long.
- Closing the app during a video only hides it until the player closes, so the viewing is saved.
- Statistics count only time that was really played, so what was skipped, or marked as watched by hand, adds
  none. A video is finished when it was marked by playing it and at least half of it was played. Players other
  than MPC do not tell about pauses, so the time they were open counts, up to the length of the video.
- Favorite genres go by time, and actors and directors by how many titles they are in, or the cast of one
  long series would come first. Less than 5 minutes of a title says nothing about that.
- Profiles can watch together. What is played or marked as watched is then saved to each of them: history,
  statistics, watched marks and where a video was stopped. Favorites and the wishlist stay personal. It is
  chosen on each device, shows in the top bar, and ends after 12 hours or with a switch to another profile,
  so that nobody's history fills up by mistake. Who is watching counts when the video starts. Taking a mark
  away, or marking by hand, never changes what someone had watched before.
- Since 1.0.1, removing an entry from the history can be undone, from the message that says so. It comes back
  exactly as it was. Only the last removal can be undone, as with every such message.
- Since 1.0.6, an episode or a movie that is only on disc is in the history when it is marked as watched by itself,
  as one with a video is. It counts in the statistics as marked by hand, without time. What was marked before is
  not added, because its record does not say whether it was marked alone or with its season.
- Since 0.9.46, a series can be marked as "Not following", for one profile. "Just out and coming up" on Home then
  leaves it out. Its own page and "Missing and upcoming" still show what is new, because they are for looking
  something up, and Continue watching still offers the next episode that is in the library.
- Since 0.9.62, each profile chooses in the Settings which categories it shows, without the PIN. The titles of a
  hidden one are also left out of Home, Pick for me, Surprise me, Favorites, Wishlist, search and Missing. The
  history and its statistics keep them, because they say what was watched, and lead to their pages.
- Trailers and Discs show the titles of hidden categories too, because most of what they have are movies, and
  whoever hides Movies and keeps Discs wants to see the discs. What is only on disc needs its own category and
  Discs. Hiding Missing also hides "Just out and coming up" on Home.
- The shortcut of a hidden category does nothing, and is not in the list of shortcuts. The Settings keep it, so
  that its keys are not given to something else.
- Since 1.0.26, each profile chooses its first page in the Settings, without the PIN: any of the large pages in the
  menu, or "Last opened", which each device remembers for each profile. Home stays the default. It opens after
  choosing a profile at a start or after logging out, but a link to another page wins. Switching profiles within the app
  stays on the page, as before. Settings, single titles and filters do not count as last opened.
- Since 1.0.2, a full page asks who is watching at each start of the Windows app and each time the website is
  opened, also with a single profile, and nothing of the library is shown before. The last profile on the device
  is only where the keys start. Loading the page again keeps the profile, and so does moving between pages. Signing
  out, or deleting the profile in use, asks again. Scans go on while the page waits. Only About can be opened without choosing.
- Since 1.0.3, a profile can be logged out, from the panel that switches profiles or the command box, and logs out
  by itself after 2 hours without use. The Settings change that time, for all profiles and devices, or turn it off.
  A key, a click, a touch, scrolling and another page are use, and so is a video that plays, in a player that the
  app opened or as a trailer. Moving the mouse alone is not. Logging out leads to the page that asks who is watching,
  and from there to the first page of the profile. It also ends editing and watching together. The Google account stays signed in, and scans go on.
- Since 1.0.28, the Windows app has a screen saver: wide pictures of movies and series in the library, with the time
  and the name. It starts after 1 hour in which nobody touched the PC and no program played a video. The Settings
  change that time for each PC, turn it off, and show it at once. It covers the window of the app and not the whole
  PC, and does not keep the screen from turning off. Any key, click or move of the mouse ends it and does nothing else. Logging out goes
  on below it, and it has only what the profile may see, or what all profiles may see when none is chosen.
- Since 1.0.5, the wall behind that page has the posters of the profile under the keys or the mouse: what it is in
  the middle of, what it watched last, and titles of the same genres. Only movies and series with a poster from
  the web, and nothing that its limits or hidden categories leave out. A profile without enough of them has the
  drawn wall. The marks of a profile are read when it is highlighted, and later only what changed. On a phone,
  where nothing is highlighted before a tap, it is the last profile.
- Since 1.0.8, favorites and the wishlist are on that wall too, and lead to titles that are like them: by genres above
  all, and by film series, directors and actors. Any others that the profile may see fill what is left, so a profile
  that has watched nothing has a wall too. Only one with fewer than 4 posters in all has the drawn wall.
- Since 1.0.10, that wall is a little less blurred: 0.28% of the height of the window, and 0.42% before.
- Since 1.0.7, that page has a "Watching together" button, when there are several profiles. After it, a click adds
  a check mark, and Start enters with at least two. The first one picked is the main one, whose home page, favorites
  and limits count. Without the button, one click on a profile enters as before. Once someone is
  picked, the wall has the posters of the main one.
- Since 1.0.2, the arrow keys no longer pass by the poster under the mouse, which is drawn larger.
- Since 1.0.4, a profile has an animal silhouette as its icon, or the first letter of its name, which stays the
  default. The 34 animals are from Game-icons.net and Noto Emoji, except the giducat and, since
  1.0.9, the wolf, which are our own. They are part of the app, so they need no connection. Two profiles may have the same one.
- Profiles have no PIN, so anyone can switch. Adding and changing them, and their limits, is editing.
- Editing is off when the app starts, and one PIN for the whole library turns it on. Until then, the pages
  that manage the library or the app are not in the menu: Files, Ignored, Review, Identification with
  its keys, Backup, and This PC. Settings are always there, without the button to change the PIN. A title, a
  video or a disc keeps a small edit button, which asks for the PIN and then shows its editing buttons. Watched marks, favorites, the wishlist, not following and playing need no PIN.
- Editing goes off when the app or the browser tab is closed, by hand, or after half an hour without use.
  Scans and identification go on without it. A forgotten PIN is replaced after signing in with Google
  again. The PIN is for the people at home, and does not protect the data from who is signed in.
- A backup is a file that the person saves, without keys, the PIN or still images. Restoring shows what
  changes first. It brings back what the file holds, and keeps videos, marks and viewings from after it.
  Videos that were identified since stay so, unless the person asks to undo that.
- Each Google account has its own library. Nothing is shared between accounts.
- Claude gets file and folder names, and the few details below about the titles that were found. The app runs the Claude Code that the person installed and
  signed in to, unmodified, or uses their own API key. It never offers a Claude login of its own.
- Movies come from TMDB and series from TVmaze. TMDB adds the age rating and other gaps of a series, and
  is used alone for one that TVmaze lacks or numbers differently from the files.
- Web series, made for the internet, have a section of their own. One that no source has still gets a page
  with all its videos, and is not reviewed for that. A short that stands alone stays in Shorts. Claude finds
  what belongs together from the file and folder names, and a person can move a whole series or group
  videos by hand, which is never undone. Since 0.9.65, the dialog for grouping shows what the videos are
  identified as now, and still fills in nothing of it, because the series is usually another one.
- The name of an episode decides which one it is, because sources number many series in different ways.
  Its number in the file name counts only when the name says nothing or no episode has it. Small
  differences in a name do not matter. Every difference is on the Review page, for a person to confirm,
  and what a person decided is never changed. Names of specials that differ are not pointed out.
  Since 0.9.67, a file that is renamed so that both fit leaves the Review page soon after the next scan.
- Where many names of a season are only translated in another way, the numbers count and nobody is asked.
- A file that names several episodes in a row, such as two short ones, counts for each of them. Since 0.9.54,
  also when the list has another name for some of them: the names that fit must be at least half and in the
  right place, the episodes must be all that came out on one day, no other video may be one of them, and the
  file must not be as short as a single one. Like other differences, this goes to Review. Videos that a
  person had confirmed with one of the episodes got the others too, once, as the person chose. Since 0.9.55, a name beside
  one that fits may also be misspelled by up to a fifth of its letters, on any day, and a length that other
  such files of the series have is right whatever the list says. The parts of an episode that the list has
  as one belong to it, and are marked as watched together.
  Since 1.0.18, a number for each episode, as in "1x02 - The Mill - 1x03 - The Barn", counts too, when the
  numbers follow each other, whatever the names say. Confirmed videos with such names are widened once.
- Since 0.9.56, a part of the show's own name before the numbers, such as "Mills" for "The Old Mills", is never
  taken for the name of an episode, and a name that is only a number, such as ".380", counts when the list has
  it at the number in the file name. Files that earlier versions had moved for this go back by themselves.
- Since 0.9.52, a series that ended and came back as another show in TVmaze gets the episodes of both, with
  seasons that go on counting, when there are videos of those seasons. The other show must have the same
  name, language and country and begin later, and no second one may fit. Each refresh finds it again, so
  nothing about it is stored. An episode without a name in its list is shown with the one in its file.
- With a key for TheTVDB, the app looks there for series with videos that are not in their list of
  episodes. TheTVDB's list replaces the other one, and only when more of the videos are in it. Every
  video and every watched mark must then keep its episode, by its title or its date. When one of them
  cannot, or a number in a file name would mean another episode, the series keeps its list.
- Since 0.9.61, a series that was found in TheTVDB by its name alone must also have begun in the same year,
  or have a video with the title of an episode. Names in translation are often shared: a list of an
  American series had been taken for an Israeli one. Lists that were taken like that go away by themselves.
- TheTVDB's [terms](https://www.thetvdb.com/tos) and [API page](https://thetvdb.com/api-information), as
  read in December 2026, allow personal, non-commercial use and ask for a direct link wherever its data
  is shown. They do not limit how long data may be kept, also not after a key ends, and TheTVDB advises
  keeping a copy. They do not mention AI, so nothing from it goes to Claude. Its pictures are not used.
- TheTVDB's keys for "End-User Subscriptions" need a paid PIN, so the app does not support them. When a
  key stops working, the episodes that were found stay, and only the Identification page says so.
- With a YouTube key, the app finds the playlist or channel of each web series that has videos without
  numbers. The search only proposes: at least half of those videos must have titles from the list, and
  the list must be by whoever made its videos. A person can choose another one, or none. The page then
  shows all videos by year, unless another source has seasons. YouTube has no episode numbers, so none
  are made up, and nothing about the files changes.
- YouTube's [rules](https://developers.google.com/youtube/terms/developer-policies), as read in December
  2026: what it says is fetched again every 7 days, hidden after 30, and removed when it cannot be
  fetched. Data of different channels may not be combined into one, so each page shows one list, and
  YouTube's videos are in no search, count or list of missing episodes. The rules do not mention AI, so
  nothing from YouTube goes to Claude. View counts and pictures are not fetched.
- A search for each web series is one of the 100 that YouTube allows in a day. Reading a list costs 1 of
  10,000 units for every 50 videos.
- The app itself checks what is found: other titles, the year, the running time, and the seasons and
  episodes. If nothing fits, Claude reads the path once more. That second answer needs a fitting
  length or episodes, or else a review.
- An episode without numbers in its file name is found by its title in the show's list. Such a match wins
  over numbers from Claude, never over the file name's or a person's, and equal titles go to review. Since
  0.9.26, "Show in Title" is such a name too, and where seasons are years, the year that ends the file name
  limits the choice to its season. An ending of three words or more that at least five files of the show
  have after different titles is left out, unless a title in the list ends with it. Since 0.9.47, so is what
  follows the name of the show, as in "Title Show - A Remark", and a title can be a number, or only
  "Episode 3" or "Episode Three". Where only the beginning of a title is in the file name, before "and the",
  or one word more than a title with the same number, the video is placed and reviewed. A file with the name
  of a story whose chapters are listed one by one has all of them when it is nearer in length to the whole
  than to one chapter. When a length is not known or far too long, it is reviewed too.
  Since 1.0.11, a file is only taken for a teaser in the list when its name says so, and "The" in front
  tells two episodes apart when the list has both. Of two episodes with exactly one name, the video goes to
  the first that is not older than the film whose year it names, and is reviewed. So is one whose title
  begins with the whole name of an episode of three words or more.
  Since 1.0.13, a year in brackets and a season such as "(Season 2)" or "S2" tell films and seasons of one
  name apart. A name that differs only by the word "Movie", or by one year, is a guess and is reviewed.
  Since 1.0.15, "The", years and seasons also count in "The Title Show" and "Title (Season 2) Show - A Remark",
  and a video that was at the episode without "The" moves.
  Since 1.0.17, "Show - 8.13 - Title" is season 8, episode 13 in the folder of season 8. When Claude says that
  a series is in another language than the show that was found and that none of the choices is right, it gets a
  page of its own with the name from the files, and is reviewed.
  Since 1.0.12, a name that fits no episode follows the other videos of its folder: when the names of at
  least two of them lead to one other season of the list, in the order of their numbers and without counting
  the repeats, the video goes to its place in that season, and is reviewed.
  Since 1.0.14, all of this runs in a worker, because a series with hundreds of videos blocked the window for
  minutes, and names are prepared once per series instead of once per pair.
  Since 1.0.16, an extra whose whole name is that of one episode becomes that episode, when no other video has
  it. Trailers, specials, what a person decided, and names or folders that say "Featurettes" or the like stay.
  Since 1.0.19, "Show - 1.5x01 - Title" in a folder such as "Season 1.5 - Shorts" is season 1.5, between
  seasons 1 and 2, also for the next episode. A folder "Season 0 - Shorts" gives that set its name and puts it
  before season 1. Specials without such a name stay at the end.
  Since 1.0.21, videos called "Show Revisited" that are numbered by themselves go to the repeats that TVmaze
  lists among the episodes of "Show". The name, the years of the folder and the order tell which one each is;
  their numbers never do. What only the order or a place in an unmarked episode tells is reviewed. A page "Show
  Revisited" that no source knew joins "Show" by itself, unless a person confirmed, marked or watched it.
- Claude also sees what TVmaze has under the name of each series, and chooses the right show or none.
  If it does not agree with the app, the series is reviewed.
- The director, the writers and the first 15 actors of a movie come from TMDB. A series has its creators
  and main cast, from TVmaze where it knows them, and no directors, because they change with each
  episode. A person is known by name only, so two with the same name are one. Claude never sees them.
- Songs of music videos come from Wikipedia, in English or else in their own language, and from Wikidata.
  A song by somebody else that the performer covers gets the text, but not the date or the album of the
  original. Songs that Wikipedia lacks get only a text about the performer. Neither source needs a key,
  and only the song, the performer and the language are sent there. Their texts are shown with a link,
  as the license asks. Songs are looked up once, and again when a person corrects the video.
- Music videos are shown by performer, by album or one by one, and each device remembers which. Albums are
  not the main view, because many have only one video. A video "feat." a guest is with its performer.
- Since 0.9.44, the folder of a music file (`.m4a`) names its album, because Wikipedia knows the album of few
  songs besides the singles. A folder counts as an album when its name has a year, when it is inside one with
  the name of the performer, or when most of its files are numbered. Names such as "Singles" never do. The folder
  goes before Wikipedia, so that an album stays whole. Remarks such as "(Deluxe)" are left out of the name,
  which joins the music videos that Wikipedia puts on the same album. Videos do not get an album this way,
  because their folders are often mixed.
- The songs of each such folder are then compared with the album in
  [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API), in all of its editions. It needs no key and its
  facts are free to use. Only the names of the album, its songs and at times the performer are sent there.
  When at least half of the songs are on the album, the others are taken off it. When fewer are, and the
  performer has an album of that name, the folder is not that album. An album that it does not know stays as
  the folder says, because many are missing there. A folder that does not look like an album becomes one when
  its songs fit. MusicBrainz allows one question a second, so a large collection takes some minutes, once.
- Concerts are in Music videos, with a view of their own and on the page of their performer, and keep the
  poster and details of a movie. Operas and ballets on a stage count as concerts since 0.9.21, and so
  do films made mostly of a band performing or rehearsing. A feature film that tells a story stays in
  Movies, even one full of music. Claude tells them apart from the file and folder names, and a person can
  move any movie by hand, which is never undone.
- Since 0.9.66, a concert without a performer gets one, such as a movie that a person moved. Claude is asked
  once on each PC, from the names of the file and its folder, and the title when it may see that. It names none
  for a festival. Claude is not asked about discs, so for a concert that is only on disc, the app looks in the
  title for a performer of the library, somebody in the cast, or what is before "Live".
- Musicals on a stage have a section of their own since 0.9.45, Staged musicals. They were with the concerts from
  0.9.21 on, and the app looks through the movies and concerts once more to move them. A musical in a concert
  hall or live for television is one too. The movie version of a musical stays in Movies. The limits of a
  profile count staged musicals as movies, because apps before 0.9.45 could not read a new type.
- Since 0.9.60, HDR is shown beside the resolution, as "HDR" or "Dolby Vision". It is read from the video, and never
  guessed from its name. HDR10, HDR10+ and HLG are all "HDR". Dolby Vision is found only when the file lists it,
  which some old MKV files do not.
- Music without a picture (`.m4a`) is in the library since 0.9.24, because MPC plays its Dolby Atmos well. It
  needs Dolby Atmos or more than two channels, so an ordinary music collection stays out, and nothing is
  saved about that. Such a file is always a music video, and its page says "Audio only". With a video of
  the same song, it is another copy on one page, and the video is the one that plays first.
- The poster of a music video is the cover of its album, else that of the single, else a still image. Covers
  come from the [Cover Art Archive](https://musicbrainz.org/doc/Cover_Art_Archive), looked up in December
  2026: no key and no limit on requests, but the covers belong to their owners and are used at one's own
  risk. The app shows them from there, with a credit. Since 0.9.31, the Windows app keeps each cover on the PC
  after it was shown once, because the archive answers slowly and lets no browser keep its answers. The kept
  one is shown at once, and at most once a week the archive is asked whether it changed. The website keeps none. Wikidata links albums to it, so
  nothing is matched by name. Its servers may not let a page read a picture, which then gets no color.
- DVDs and Blu-rays come from DVD Profiler, on a PC that has it. Its database is
  encrypted, so the app never opens it. It starts DVD Profiler with a command file that exports the
  collection to a temporary folder and closes it again, and deletes the export afterwards. It never does
  so while DVD Profiler is open. DVD Profiler may save its own settings, as at every start. An exported
  file can also be chosen by hand.
- Only what is shown is stored: names, year, length, format, edition, seasons, number and box set. Prices,
  loans, notes and the wish list stay on the PC. Titles go to TMDB and TVmaze to be found, and never to Claude.
- The counts are shown before anything is saved. A disc that fits nothing for certain is under "To check",
  where a person says what is on it. No update changes that answer. Saving takes at most 8 writes, so it
  may use the part of the daily limit that is kept free of background work.
- Since 0.9.37, discs are updated without asking, on a PC where a person has done it once. The app looks at
  the date of `Collection.DAT` and `BoxSets.DAT`. Opening DVD Profiler or exporting left both alone when this
  was tried in December 2026, and changed only its settings and `PluginCustomDataDef.DAT`. A new date is only
  a hint, because a price or a note changes it too, so the export is compared with the saved discs, and
  nothing is saved when they are the same.
- Such an update runs at most once a day. It waits until DVD Profiler is closed, nobody has touched the PC for
  five minutes and no program keeps the screen on, as every player does, because the window of DVD Profiler
  shows for a minute. It asks a person before it removes more than 20 discs. When TMDB is out of reach, it
  saves nothing and tries again the next day.
- 3D Blu-ray is a format of its own, shown next to the others that a disc has. The page of a title lists
  its discs as "Physical copy", before the video files, and a filter with that name finds titles by them.
- DVD Profiler also calls a movie on several discs a box set. It counts as that movie when the name, the
  year and the length fit and the package names no more movies. A disc with only extras is under its own
  name in Discs. Another year is accepted when it is at most two away and the length is the same.
- A box set whose parts are listed counts as its parts.
- Since 1.0.24, movies that were bought on YouTube are in the library, with a button that opens them there.
  The [YouTube Data API](https://developers.google.com/youtube/v3/docs) has nothing about purchases, as read in
  January 2027, so the person pastes the source of the page that lists them, and again after buying
  something. Only names, years, lengths and the IDs of the videos are kept. That page has codes of the session,
  and it is read on the device alone.
- Only the page of purchases is read, because other pages of the store look the same and list what was not
  bought. YouTube puts rented movies on it too. What a new list lacks stays, unless the person ticks a box.
- A purchase finds its movie as a disc does, and has the same "To check". YouTube has the wrong year for some.
  A video file comes before a purchase, because YouTube plays
  [no HD in most browsers](https://support.google.com/youtube/answer/78358). The app cannot see what is watched
  there, so the message after opening one has a button to mark it. Series and a single link are not read yet.
- Since 1.0.33, the Windows app makes a purchase fill the screen: it opens the page in the browser and presses F
  there, which is [YouTube's key](https://support.google.com/youtube/answer/7631406) for it. It does so only
  while a browser shows that movie in front, and looks whether the screen is full before pressing again. A
  setting of each PC turns it off. The ways without a key, as looked up in January 2027, do not fit: no
  address asks YouTube for full screen, and a browser lets a page do it only after a real key or click. The
  [setting of Chrome](https://groups.google.com/a/chromium.org/g/blink-dev/c/WOch5LPq9RY) for that needs
  a page that asks. Starting the browser in full screen leaves the movie small in its page. An extension is
  one more thing to install. Pressing the button of YouTube through Windows' accessibility features depends on
  how its page is built, and was not tried. A website cannot press keys in another page, so there it is by hand.
- Movies Anywhere is left out: its [terms](https://moviesanywhere.com/terms-of-use) forbid collecting the list with
  a script, and it is only for people who live in the United States.
- Search lists the episodes that have the typed name above the titles, and each opens its series at that
  episode. Only what is here is listed, as a file or on a disc. The name of a series alone does not list its
  episodes. When a title has the typed name, fewer episodes are shown, so that its poster stays in view.
- Since 0.9.30, what is only on disc is in the library like everything else, because people want to find it
  while choosing what to watch. The Windows app makes a page for it from TMDB and TVmaze, in the
  background. "In your library" therefore includes discs, and "Video file" tells what can be played. A
  disc in doubt, or one that TMDB lacks, stays in Discs only.
- Since 0.9.33, New goes by the date of the file on disk, because the first scans found nearly everything at
  once. A file that was changed after a scan found it counts from when it was found. A copied file can
  keep an older date, and is then further back.
- All discs arrive at once, so they count as old in the order of file date and are never in the row New.
- A movie on disc whose only genre in TMDB is Music counts as a concert. Claude is not asked about discs.
- A season on disc is not missing. A disc that names no season says nothing about that.
- Videos on the review list are asked about again only when a person wants that. Only an answer that
  needs no review is saved, and never over what a person decided, marked or watched.
- Playing a video from the review list marks nothing as watched and stays out of the history, because its
  title may be wrong.
- A title without a poster in any source gets one from the web or from the video since 0.9.28. The best one
  is shown at once, and a person sees all of them under Posters on the Review page. A picture that a
  person chose, or that there is none, is never changed.
- Claude searches the web for pages about the title, with its own search, which a Claude plan includes. With
  an API key each search would cost money, so the web is then left out. Claude gets names, performers and
  years, but nothing of home videos and of titles that still need a review.
- The app opens those pages itself and takes the picture that each wants to be shown with, or asks Wikipedia
  for the one in an article. It keeps a small copy in the person's own library, with the address of the page,
  because such pictures come and go. It asks only public servers, and not YouTube or IMDb.
- Of the video, it looks at every 4 seconds of the first 8 minutes. The text recognition of Windows reads
  what is on the screen, on the PC itself, and finds the title among it.
- Since 0.9.49, ffmpeg reads the videos that Windows cannot decode, such as Indeo and Cinepak in AVI files from
  the 1990s, when it is installed on the PC. The app does not bring it along, because few videos need it and it is
  larger than the app.
- Since 0.9.43, "More from the video" on the Review page offers six other moments with each click, from
  anywhere in the video. They are saved only when one is chosen, because each title has room for few pictures.
- Since 0.9.43, "Change picture" in the edit mode of a title without a poster offers the same choice again. The
  options of the review are not kept, to save space, so the video and the web are looked through once more.
- A tall picture from the web wins, then a moment with the title, then other words on the screen, and last the
  still image of before.
- Posters are looked for after everything else, because that uses the most of the Claude plan: 10 titles in a
  question with one or two searches for each. A button on the Review page puts them first.
- An extra is never looked up by its own name, only the movie or series it belongs to.
- Scanning and identification share the free daily limit, and both stop at 90%. A scan goes first, then
  the updates that new features need for older titles, and then the identification of new videos. The
  routine refresh of titles comes last. A scan that failed, was stopped or hangs holds up nothing, and
  after an update of the app the first scan comes at once.
- Of TMDB's results, Claude sees only the title, the original title and the year, to choose the right
  one when the year and the running time do not settle it. Descriptions, reviews and images are never
  sent, and nothing is used to train a model. `choices.ts` is the only place that does this, and a
  switch on the Identification page turns it off.
- TMDB content is refreshed well within six months. Its notice is on the
  About page. Each account uses its own TMDB key.
- Scores of IMDb, Rotten Tomatoes and Metacritic, awards and box office come from
  [OMDb](https://www.omdbapi.com), looked up in December 2026. Its [terms](https://www.omdbapi.com/legal.htm)
  allow personal use, and its content is licensed under CC BY-NC 4.0, with a credit on the About page. A free
  key allows 1,000 lookups a day. One lookup has everything about a title, by its number in IMDb, which TMDB
  or TVmaze knows. So nothing is matched by name, and songs and web series without a source have no scores.
- Since 0.9.41, a logo stands beside each score. The logos are trademarks of their owners, drawn from Simple
  Icons, and only name where a score is from.
- In a check, a famous movie had all three scores, and a famous series had no Metacritic score.
- Since 0.9.41, scores are looked up first in each run, because they need few writes and no Claude. Before, a
  limit that another update reached could end the run before them. Those of titles from
  this year or the last come again every 30 days, and others every 180. When the lookups of a day are used,
  everything else goes on.
- OMDb fills in an age rating, plot, genres, directors, actors or poster only when TMDB and TVmaze have none,
  and never over what a person chose. Ratings such as "Approved" or "Not Rated" name no age, so those titles
  stay unrated, and hidden in kid-friendly mode. Its posters are shown from IMDb's picture server, which OMDb
  names, and no copy is kept.
- Since 0.9.42, a movie, series, short or stand-up show without a trailer file gets its trailer from YouTube.
  TMDB names it, so most need no YouTube key. With a key, YouTube is asked which videos still play in other
  apps, and is searched for what TMDB lacks. Such a result must have the name of the title and the word
  trailer or teaser, no other year, and be at most 8 minutes long.
- The official trailer comes first: from the channel of a company that made the title, by the names in TMDB,
  then from that of another known studio, then what TMDB calls official. Any other is only used when there is
  none of these. Without a YouTube key, only what TMDB says counts, because the channel is not known.
- Trailers take at most 70 of the 100 searches that YouTube allows in a day, so that some are left for web
  series. Links are checked every 21 days. A title without one is looked up again after 60 days, or 7 when it is
  from this year or the last.
- YouTube's own player shows the trailer, over the whole window. Its
  [rules](https://developers.google.com/youtube/terms/required-minimum-functionality), as read in December 2026,
  allow nothing on top of it, so the button to close is above it. The app sends it messages and runs none of
  its code. Links in it open nothing, so nobody leaves the app by mistake.
- A video that YouTube refuses is remembered, and the next one plays at once. A trailer from YouTube is in no
  history and has no watched mark.
- TVmaze needs no key. Its data is licensed under CC BY-SA 4.0, with a credit on the About page, and
  may be shown to Claude.
- Clearly numbered episodes are asked about once per series, and new episodes of a known series are
  not asked about at all.
- Ignoring applies to the whole library and not to one profile. Ignored videos stay in the database, so
  their identification, history and marks return with them. An ignored folder also covers new videos.
- Since 0.9.71, the message on the page of a title about its ignored videos can be dismissed for good, for every
  profile and without the PIN. After that the page has no trace of them, and a series does not list its ignored
  episodes. The Ignored page still has them all. Changing a title leaves its ignored videos where they are.
- Since 1.0.0, the folders for the limits of a profile can be searched. A folder on one of the three lists is not
  offered for any of them, and neither is what is inside a folder of the same list. A folder inside a folder of
  another list still is, such as one to hide inside one that is shown.
- Showing only the episodes that are here applies to every series, on each device separately.
- What is missing is worked out for series and film series with at least one full video in the library.
  Specials are left out, because every source numbers them differently. Ignored videos are not missing.
- Running series are looked up every 3 days, ended ones every 30, and film series every 7. The dates of
  movies are the first release anywhere, as TMDB lists it.
- A profile with limits does not see the missing movies of a film series, because their age ratings are
  not known.
- Movies of one film series share a poster in Movies and on Home while at least two of them are in the
  library. The page of a film series is there for a single movie too, when others are known. Search, filters and the other pages still find each movie by itself.
- Links to other folders inside a library folder are not followed, because they can form a circle.
- Since 1.0.0, Home of the Windows app leads through setting up a new library until its first titles are there.
  Once there are videos, the rest can be skipped. The website only says where to get the Windows app.
- Both apps look for a newer version by themselves and in About, and install or load it only when
  asked.
- Since 0.9.63, the app is called VoLuMe, short for Video Library Manager. What nobody sees keeps the former
  name, because installed apps depend on it: the program file, the data folder, the entry for starting with
  Windows, the saved Claude key and the marker file in library folders. An app that was installed before also
  stays in its folder. The repository and the address of the website stay the same too.
- Since 0.9.64, the icon is a clapperboard with volume bars and a play button. It is drawn from the shapes in
  `brand/`, and `scripts/render-icons.ts` makes every size of it. Up to 32 pixels, simpler drawings are used,
  because thin lines blur there. The logo has dark letters in the light theme.
- The website has a plain name as its `id` in `manifest.webmanifest`. Without one, pressing the
  music on the lock screen of an iPhone could open VoLuMe instead of the app that plays (WebKit bug 267810). An
  `id` with a slash does not help. Phones know the installed app by it, so it stays as it is.
- The posters behind the sign-in screen and in the banner are made up, and blurred until none can be taken for
  a real one, because the repository is public. That screen is dark in both themes.
