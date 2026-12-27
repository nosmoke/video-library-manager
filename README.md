# VoLuMe

![The VoLuMe logo before a dark wall of blurred movie posters](brand/banner.jpg)

VoLuMe is short for Video Library Manager. It organizes a local collection of movies, series and other videos. A Windows app scans your folders,
and a website shows the same library from anywhere, including your phone.

Video files stay on your drives. Only information about them goes online, into your own Firebase
project, where one Google account has access. To identify videos, their file and folder names are sent
to Claude, movies are looked up in The Movie Database (TMDB), series in TVmaze, songs in Wikipedia and albums in MusicBrainz, and Claude helps to
choose the right one of the titles found.

This product uses the TMDB API but is not endorsed or certified by TMDB.
Episode lists can also come from [TheTVDB](https://thetvdb.com), with a key of your own.
Titles and dates of web series can come from [YouTube](https://www.youtube.com), with a key of your own.
Details of series come from [TVmaze](https://www.tvmaze.com), licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Texts about songs come from
[Wikipedia](https://www.wikipedia.org) under the same license, and facts from
[Wikidata](https://www.wikidata.org) and [MusicBrainz](https://musicbrainz.org).

- [ROADMAP.md](ROADMAP.md): what each version adds
- [docs/SETUP.md](docs/SETUP.md): connecting your own Firebase project, and developing
- [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md): how the library is stored
- [docs/RELEASING.md](docs/RELEASING.md): versions, tags and releases

Made by Guy Harel-Eilam and Claude.
